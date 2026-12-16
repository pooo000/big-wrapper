import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { startRun } from "../src/core/runner";
import type { RunEvent } from "../src/shared/events";

// The runner launches dist/computer/server.js, so this needs `npm run build` first.
const built = fs.existsSync(path.join(__dirname, "..", "dist", "computer", "server.js"));

describe.skipIf(process.platform === "win32" || !built)("runner end to end (fake claude CLI, fake screen)", () => {
  it("wires the MCP server through the CLI and normalizes the stream", async () => {
    const bin = path.join(__dirname, "fixtures", "bin");
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "bw-run-"));
    const run = startRun({
      provider: "claude",
      prompt: "type hi",
      cwd,
      mcp: { args: [path.join(__dirname, "..", "dist", "computer", "server.js")], env: { BW_BACKEND: "fake" } },
    });
    const events: RunEvent[] = [];
    run.on("event", (e) => events.push(e));
    const done = await run.done;
    expect(done).toMatchObject({ kind: "done", ok: true, exitCode: 0, summary: "Typed hi. allowed=mcp__pc" });
    const calls = events.filter((e) => e.kind === "tool_call").map((e: any) => e.name);
    expect(calls).toEqual(["mcp__pc__screenshot", "mcp__pc__type"]);
    const results = events.filter((e) => e.kind === "tool_result") as any[];
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results[0].output).toContain("[image]");
    expect(fs.existsSync(path.join(cwd, ".bw-mcp.json"))).toBe(true);
  }, 30000);

  it("reports a missing CLI with its install hint", async () => {
    const savedPath = process.env.PATH;
    process.env.PATH = path.join(__dirname, "fixtures", "empty-path");
    try {
      const done = await startRun({ provider: "qwen", prompt: "x", cwd: os.tmpdir() }).done;
      expect(done.ok).toBe(false);
      expect(done.summary).toContain("npm i -g @qwen-code/qwen-code");
    } finally {
      process.env.PATH = savedPath;
    }
  });
});
