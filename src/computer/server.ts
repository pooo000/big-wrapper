#!/usr/bin/env node
/**
 * bw-computer: a local stdio MCP server that lets any MCP-capable CLI
 * (Claude Code, Codex, Gemini CLI, Qwen Code) see and drive this computer.
 *
 * Coordinates the model uses are pixels in the last screenshot; we map them to
 * real screen coordinates, so HiDPI and downscaling are invisible to the model.
 *
 * Failsafe: shove the mouse into the top-left corner and every action is refused
 * until it moves away.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import sharp from "sharp";
import { z } from "zod";
import type { ComputerBackend } from "./backend";
import { toNutKeyName } from "./nut-backend";

export interface ComputerServerOptions {
  /** Longest side of screenshots sent to the model. Smaller = cheaper + faster. */
  maxShotSide?: number;
  log?: (line: string) => void;
  /** If set, every screenshot is also written here so the app can show what the agent sees. */
  shotFile?: string;
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const text = (t: string): { content: Content[] } => ({ content: [{ type: "text", text: t }] });
const fail = (t: string) => ({ ...text(t), isError: true });

export function openTarget(target: string): Promise<void> {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [target]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", '""', target]]
        : ["xdg-open", [target]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export function createComputerServer(backend: ComputerBackend, opts: ComputerServerOptions = {}) {
  const maxSide = opts.maxShotSide ?? 1366;
  const log = opts.log ?? ((l: string) => process.stderr.write(`[bw-computer] ${l}\n`));

  const server = new McpServer({ name: "bw-computer", version: "0.2.7" });

  /** Screenshot size is derived from the logical screen size, so mapping is stable even before the first screenshot. */
  async function geometry() {
    const screen = await backend.screenSize();
    const f = Math.min(1, maxSide / Math.max(screen.width, screen.height));
    return { screen, shot: { width: Math.round(screen.width * f), height: Math.round(screen.height * f) } };
  }

  async function toScreen(x: number, y: number) {
    const { screen, shot } = await geometry();
    if (x < 0 || y < 0 || x >= shot.width || y >= shot.height)
      throw new Error(`(${x}, ${y}) is outside the screenshot (${shot.width}x${shot.height}).`);
    return {
      x: Math.round((x * screen.width) / shot.width),
      y: Math.round((y * screen.height) / shot.height),
    };
  }

  async function guard() {
    const p = await backend.cursor();
    if (p.x <= 1 && p.y <= 1)
      throw new Error("Failsafe is on: the user moved the mouse to the top-left corner. Stop and report back.");
  }

  /** Wrap an action: failsafe check, logging, and errors returned to the model instead of crashing. */
  function act<A>(name: string, fn: (a: A) => Promise<string>) {
    return async (a: A) => {
      try {
        await guard();
        const msg = await fn(a);
        log(`${name} ${JSON.stringify(a)}`);
        return text(msg);
      } catch (e: any) {
        log(`${name} FAILED ${e?.message ?? e}`);
        return fail(String(e?.message ?? e));
      }
    };
  }

  const xy = { x: z.number().int().describe("X in screenshot pixels"), y: z.number().int().describe("Y in screenshot pixels") };

  server.registerTool(
    "screenshot",
    { description: "Capture the whole screen. Returns an image; all coordinates you pass to other tools are pixels in this image." },
    async () => {
      try {
        const { shot } = await geometry();
        const cap = await backend.capture();
        const jpeg = await sharp(cap.rgba, { raw: { width: cap.width, height: cap.height, channels: 4 } })
          .removeAlpha() // X11/Windows grabs often carry alpha=0, which JPEG would flatten to black
          .resize(shot.width, shot.height, { fit: "fill" })
          .jpeg({ quality: 75 })
          .toBuffer();
        log(`screenshot ${shot.width}x${shot.height}`);
        if (opts.shotFile) fs.writeFile(opts.shotFile, jpeg, () => {}); // live "agent view" in the app
        return {
          content: [
            { type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" },
            { type: "text", text: `Screenshot is ${shot.width}x${shot.height}.` },
          ],
        };
      } catch (e: any) {
        return fail(`Screenshot failed: ${e?.message ?? e}`);
      }
    },
  );

  server.registerTool(
    "click",
    {
      description: "Move to (x, y) and click.",
      inputSchema: {
        ...xy,
        button: z.enum(["left", "right", "middle"]).default("left"),
        clicks: z.number().int().min(1).max(3).default(1).describe("2 for double-click"),
      },
    },
    act("click", async ({ x, y, button, clicks }: { x: number; y: number; button: "left" | "right" | "middle"; clicks: number }) => {
      const p = await toScreen(x, y);
      await backend.click(p.x, p.y, button, clicks);
      return `Clicked ${button} x${clicks} at (${x}, ${y}).`;
    }),
  );

  server.registerTool(
    "move",
    { description: "Move the mouse to (x, y) without clicking (hover).", inputSchema: xy },
    act("move", async ({ x, y }: { x: number; y: number }) => {
      const p = await toScreen(x, y);
      await backend.move(p.x, p.y);
      return `Moved to (${x}, ${y}).`;
    }),
  );

  server.registerTool(
    "drag",
    {
      description: "Press the left button at (from_x, from_y), drag to (to_x, to_y), release.",
      inputSchema: { from_x: z.number().int(), from_y: z.number().int(), to_x: z.number().int(), to_y: z.number().int() },
    },
    act("drag", async (a: { from_x: number; from_y: number; to_x: number; to_y: number }) => {
      const f = await toScreen(a.from_x, a.from_y);
      const t = await toScreen(a.to_x, a.to_y);
      await backend.drag(f.x, f.y, t.x, t.y);
      return `Dragged (${a.from_x}, ${a.from_y}) -> (${a.to_x}, ${a.to_y}).`;
    }),
  );

  server.registerTool(
    "scroll",
    {
      description: "Scroll. If x/y are given, the mouse moves there first.",
      inputSchema: {
        direction: z.enum(["up", "down", "left", "right"]),
        amount: z.number().int().min(1).max(50).default(5).describe("Wheel steps"),
        x: z.number().int().optional(),
        y: z.number().int().optional(),
      },
    },
    act("scroll", async (a: { direction: "up" | "down" | "left" | "right"; amount: number; x?: number; y?: number }) => {
      if (a.x !== undefined && a.y !== undefined) {
        const p = await toScreen(a.x, a.y);
        await backend.move(p.x, p.y);
      }
      await backend.scroll(a.direction, a.amount);
      return `Scrolled ${a.direction} ${a.amount}.`;
    }),
  );

  server.registerTool(
    "type",
    { description: "Type text at the current focus, like a keyboard.", inputSchema: { text: z.string().min(1).max(5000) } },
    act("type", async ({ text: t }: { text: string }) => {
      await backend.type(t);
      return `Typed ${t.length} characters.`;
    }),
  );

  server.registerTool(
    "key",
    {
      description: 'Press a key or chord, e.g. "enter", "ctrl+l", "cmd+shift+4", "alt+tab".',
      inputSchema: { keys: z.string().min(1) },
    },
    act("key", async ({ keys }: { keys: string }) => {
      const combo = keys.split("+").map((k) => k.trim()).filter(Boolean);
      // Validate up front so a typo doesn't leave modifiers held down.
      combo.forEach(toNutKeyName);
      await backend.keys(combo);
      return `Pressed ${combo.join("+")}.`;
    }),
  );

  server.registerTool(
    "open",
    {
      description: "Open a URL, file or folder with the system default app (like double-clicking it).",
      inputSchema: { target: z.string().min(1) },
    },
    act("open", async ({ target }: { target: string }) => {
      await openTarget(target);
      return `Opened ${target}. Take a screenshot to see it.`;
    }),
  );

  server.registerTool(
    "wait",
    { description: "Wait for the UI to settle (page loads, animations).", inputSchema: { seconds: z.number().min(0.1).max(30).default(1) } },
    async ({ seconds }: { seconds: number }) => {
      await new Promise((r) => setTimeout(r, seconds * 1000));
      return text(`Waited ${seconds}s.`);
    },
  );

  server.registerTool(
    "cursor_position",
    { description: "Where the mouse is, in screenshot pixels." },
    async () => {
      const { screen, shot } = await geometry();
      const p = await backend.cursor();
      return text(
        `Mouse at (${Math.round((p.x * shot.width) / screen.width)}, ${Math.round((p.y * shot.height) / screen.height)}).`,
      );
    },
  );

  return server;
}

async function main() {
  let backend: ComputerBackend;
  if (process.env.BW_BACKEND === "fake") {
    const { FakeBackend } = await import("./backend.js");
    backend = new FakeBackend();
  } else {
    const { createNutBackend } = await import("./nut-backend.js");
    try {
      backend = await createNutBackend();
    } catch (e: any) {
      // Stay up and explain on every call, instead of dying with "transport closed".
      const msg = `Can't reach the screen/mouse/keyboard: ${e?.message ?? e}`;
      process.stderr.write(`[bw-computer] fatal: ${msg}\n`);
      const broken = async (): Promise<never> => {
        throw new Error(msg);
      };
      backend = { screenSize: broken, capture: broken, cursor: broken, move: broken, click: broken, drag: broken, scroll: broken, type: broken, keys: broken };
    }
  }
  const server = createComputerServer(backend, {
    maxShotSide: process.env.BW_MAX_SHOT ? Number(process.env.BW_MAX_SHOT) : undefined,
    shotFile: process.env.BW_SHOT_FILE || undefined,
  });
  await server.connect(new StdioServerTransport());
}

if (require.main === module) {
  main().catch((e) => {
    process.stderr.write(`[bw-computer] fatal: ${e?.stack ?? e}\n`);
    process.exit(1);
  });
}
