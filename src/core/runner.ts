import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, type ChildProcess } from "node:child_process";
import type { ProviderId, RunEvent } from "../shared/events";
import { getProvider, type McpServerSpec } from "../providers";
import { killTree, spawnCli } from "./spawn";

export interface StartRunOptions {
  provider: ProviderId;
  prompt: string;
  model?: string;
  autopilot?: boolean;
  /** Where the CLI runs. Defaults to a fresh scratch dir per run. */
  cwd?: string;
  /** Override how the computer server is launched (tests, fake backend). */
  mcp?: Partial<McpServerSpec>;
  /** Extra env for the CLI, e.g. an API key instead of a subscription sign-in. */
  env?: Record<string, string>;
  /** Extra CLI flags appended to the launch plan. */
  extraArgs?: string[];
}

/** How to start our computer MCP server from whatever runtime we're in (node or Electron). */
export function computerServerSpec(extraEnv: Record<string, string> = {}): McpServerSpec {
  const script = path.join(__dirname, "..", "computer", "server.js");
  const env: Record<string, string> = { ...extraEnv };
  let command = process.execPath;
  if (process.versions.electron && /app\.asar/.test(script)) {
    // Packaged app: the server lives inside app.asar and its native modules (sharp, nut.js)
    // are built for Electron, so only Electron itself (in node mode) can run it.
    env.ELECTRON_RUN_AS_NODE = "1";
  } else if (process.versions.electron) {
    // Prefer the system node (every sub CLI is an npm install, so it's there): native
    // modules like sharp are built for it. Fall back to Electron acting as node.
    if (hasSystemNode()) command = "node";
    else env.ELECTRON_RUN_AS_NODE = "1";
  }
  return { name: "pc", command, args: [script], env };
}

let systemNode: boolean | undefined;
function hasSystemNode(): boolean {
  if (systemNode === undefined) {
    const r = spawnSync("node", ["--version"], { stdio: "ignore", shell: process.platform === "win32", timeout: 5000 });
    systemNode = r.status === 0;
  }
  return systemNode;
}

export interface Run extends EventEmitter {
  on(event: "event", fn: (e: RunEvent) => void): this;
  readonly id: string;
  readonly cwd: string;
  /** Latest screenshot the agent took (written by the computer server). */
  readonly shotFile: string;
  stop(): void;
  done: Promise<RunEvent & { kind: "done" }>;
}

/** Env the computer server needs to reach the screen (Linux X11/Wayland). */
const DISPLAY_VARS = ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE"];

/** stderr chatter that only clutters the activity log (still kept for error summaries). */
const STDERR_NOISE = /^\[bw-computer\] (?!fatal)|GLib-|Gtk-|dbus|^\(process:\d+\)|DeprecationWarning|ExperimentalWarning/;

export function startRun(opts: StartRunOptions): Run {
  const provider = getProvider(opts.provider);
  const id = `${Date.now().toString(36)}-${provider.id}`;
  const cwd = opts.cwd ?? fs.mkdtempSync(path.join(ensureRunsDir(), `${id}-`));
  // Some CLIs (Codex) start MCP servers with a scrubbed env; the server needs to find the display.
  const runEnv = { ...process.env, ...opts.env };
  const displayEnv = Object.fromEntries(
    DISPLAY_VARS.filter((k) => runEnv[k]).map((k) => [k, runEnv[k] as string]),
  );
  const shotFile = path.join(cwd, "last-screenshot.jpg");
  const base = computerServerSpec({ ...displayEnv, BW_SHOT_FILE: shotFile });
  const mcp: McpServerSpec = {
    ...base,
    ...opts.mcp,
    env: { ...base.env, ...(opts.mcp?.env ?? {}) },
  };

  const plan = provider.plan({ prompt: opts.prompt, cwd, mcp, model: opts.model, autopilot: !!opts.autopilot });
  for (const [file, contents] of Object.entries(plan.files ?? {})) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }

  const emitter = new EventEmitter() as Run;
  let child: ChildProcess | undefined;
  let finished = false;
  let sawDone: (RunEvent & { kind: "done" }) | undefined;
  let lastText = "";
  const stderrTail: string[] = [];

  const emit = (e: RunEvent) => {
    if (e.kind === "text") lastText = e.delta ? lastText + e.text : e.text;
    if (e.kind === "done") {
      sawDone = e;
      return; // emitted once, on process exit, with the exit code attached
    }
    emitter.emit("event", e);
  };

  const done = new Promise<RunEvent & { kind: "done" }>((resolve) => {
    const finish = (code: number | null, err?: Error) => {
      if (finished) return;
      finished = true;
      const ok = !err && code === 0 && (sawDone?.ok ?? true);
      const failure = err?.message || stderrTail.slice(-5).join("\n") || `exited with code ${code}`;
      const final: RunEvent & { kind: "done" } = {
        kind: "done",
        ok,
        exitCode: code,
        costUsd: sawDone?.costUsd,
        summary: sawDone?.summary || lastText || (ok ? undefined : failure),
      };
      if (!ok && /not logged in|auth|sign.?in|log.?in|credential|api key/i.test(final.summary ?? ""))
        final.summary += `\n\nLooks like ${provider.name} isn't signed in. ${provider.loginHint}`;
      emitter.emit("event", final);
      resolve(final);
    };

    setImmediate(() => {
      emitter.emit("event", { kind: "log", level: "info", text: `${provider.name} starting in ${cwd}` });
      try {
        child = spawnCli(plan.command, [...plan.args, ...(opts.extraArgs ?? [])], {
          cwd: plan.cwd,
          env: { ...process.env, ...plan.env, ...opts.env, NO_COLOR: "1" },
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (e: any) {
        return finish(null, e);
      }
      child.on("error", (e: any) =>
        finish(
          null,
          e?.code === "ENOENT" ? new Error(`${provider.binary} isn't installed. ${provider.installHint}`) : e,
        ),
      );
      child.stdin?.end(plan.stdin ?? "");

      let buf = "";
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          for (const e of provider.parseLine(line)) emit(e);
        }
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        for (const line of chunk.split("\n").map((l) => l.trim()).filter(Boolean)) {
          stderrTail.push(line);
          if (stderrTail.length > 20) stderrTail.shift();
          if (!STDERR_NOISE.test(line)) emitter.emit("event", { kind: "log", level: "warn", text: line });
        }
      });
      child.on("close", (code) => {
        if (buf.trim()) for (const e of provider.parseLine(buf)) emit(e);
        finish(code);
      });
    });
  });

  Object.assign(emitter, {
    id,
    cwd,
    shotFile,
    done,
    stop() {
      if (child) killTree(child);
    },
  });
  return emitter;
}

/** ~/.big-wrapper/runs: one scratch dir per run, holding the per-run MCP config. */
export function ensureRunsDir(): string {
  const dir = path.join(os.homedir(), ".big-wrapper", "runs");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
