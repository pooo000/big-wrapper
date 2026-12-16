import path from "node:path";
import { describe, expect, it } from "vitest";
import { providers } from "../src/providers";
import type { McpServerSpec } from "../src/providers";
import { quoteForCmd } from "../src/core/spawn";

const mcp: McpServerSpec = { name: "pc", command: "/usr/bin/node", args: ["/app/server.js"], env: { A: "1" } };
const base = { prompt: "open notepad", cwd: "/tmp/run", mcp, autopilot: false };

describe("launch plans", () => {
  it("claude: mcp config file, pre-approved pc tools, prompt on stdin", () => {
    const p = providers.claude.plan(base);
    expect(p.args).toContain("--mcp-config");
    expect(p.args.join(" ")).toContain("--allowedTools mcp__pc");
    expect(p.args).not.toContain("bypassPermissions");
    expect(p.stdin).toContain("Task: open notepad");
    const cfg = JSON.parse(Object.values(p.files!)[0]);
    expect(cfg.mcpServers.pc.command).toBe("/usr/bin/node");
  });

  it("claude autopilot bypasses permissions", () => {
    expect(providers.claude.plan({ ...base, autopilot: true }).args).toContain("bypassPermissions");
  });

  it("codex: inline -c mcp config and never touches config.toml", () => {
    const p = providers.codex.plan(base);
    expect(p.args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(p.args).toContain('mcp_servers.pc.command="/usr/bin/node"');
    expect(p.args).toContain('mcp_servers.pc.args=["/app/server.js"]');
    expect(p.args).toContain('mcp_servers.pc.env={"A" = "1"}');
    expect(p.args.at(-1)).toBe("-");
    expect(p.files).toBeUndefined();
  });

  it("gemini: project settings in the run dir, trusted via env, trusted pc server", () => {
    const p = providers.gemini.plan(base);
    const [file, contents] = Object.entries(p.files!)[0];
    expect(file).toBe(path.join("/tmp/run", ".gemini", "settings.json"));
    expect(p.env?.GEMINI_CLI_TRUST_WORKSPACE).toBe("true");
    expect(JSON.parse(contents).mcpServers.pc.trust).toBe(true);
    expect(p.args).toContain("stream-json");
  });

  it("qwen: --mcp-config file and approval mode", () => {
    const p = providers.qwen.plan(base);
    expect(p.args).toContain("--mcp-config");
    expect(p.args[p.args.indexOf("--approval-mode") + 1]).toBe("default");
    expect(p.args).toContain("mcp__pc__screenshot");
    expect(providers.qwen.plan({ ...base, autopilot: true }).args).toContain("yolo");
  });
});

describe("stream parsers", () => {
  it("claude stream-json", () => {
    const p = providers.claude;
    expect(p.parseLine('{"type":"system","subtype":"init","model":"opus","session_id":"s"}')).toEqual([
      { kind: "start", provider: "claude", model: "opus", sessionId: "s" },
    ]);
    expect(
      p.parseLine(
        '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"},{"type":"tool_use","id":"t1","name":"mcp__pc__screenshot","input":{}}]}}',
      ),
    ).toEqual([
      { kind: "text", text: "hi" },
      { kind: "tool_call", id: "t1", name: "mcp__pc__screenshot", input: {} },
    ]);
    expect(
      p.parseLine('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"image"},{"type":"text","text":"ok"}]}]}}'),
    ).toEqual([{ kind: "tool_result", id: "t1", ok: true, output: "[image]\nok" }]);
    expect(p.parseLine('{"type":"result","subtype":"success","result":"done","total_cost_usd":0.01}')[0]).toMatchObject({
      kind: "done",
      ok: true,
      summary: "done",
    });
  });

  it("codex --json", () => {
    const p = providers.codex;
    expect(p.parseLine('{"type":"thread.started","thread_id":"th"}')[0]).toMatchObject({ kind: "start", sessionId: "th" });
    expect(
      p.parseLine('{"type":"item.started","item":{"id":"i1","type":"mcp_tool_call","server":"pc","tool":"click","arguments":{"x":1,"y":2},"status":"in_progress"}}'),
    ).toEqual([{ kind: "tool_call", id: "i1", name: "pc.click", input: { x: 1, y: 2 } }]);
    expect(p.parseLine('{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"done"}}')).toEqual([
      { kind: "text", text: "done" },
    ]);
    expect(p.parseLine('{"type":"turn.failed","error":{"message":"usage limit"}}')[0]).toMatchObject({ ok: false, summary: "usage limit" });
  });

  it("gemini stream-json", () => {
    const p = providers.gemini;
    expect(p.parseLine('{"type":"message","role":"assistant","content":"yo","delta":true}')).toEqual([
      { kind: "text", text: "yo", delta: true },
    ]);
    expect(p.parseLine('{"type":"tool_use","tool_name":"screenshot","tool_id":"a","parameters":{}}')[0]).toMatchObject({
      kind: "tool_call",
      name: "screenshot",
    });
    expect(p.parseLine('{"type":"message","role":"user","content":"x"}')).toEqual([]);
  });

  it("qwen accepts claude-style and gemini-style events", () => {
    expect(providers.qwen.parseLine('{"type":"assistant","message":{"content":[{"type":"text","text":"a"}]}}')).toEqual([
      { kind: "text", text: "a" },
    ]);
    expect(providers.qwen.parseLine('{"type":"init","model":"qwen3-coder"}')[0]).toMatchObject({ kind: "start" });
  });

  it("non-JSON lines become logs, blank lines vanish", () => {
    expect(providers.gemini.parseLine("Loaded cached credentials.")).toEqual([
      { kind: "log", level: "info", text: "Loaded cached credentials." },
    ]);
    expect(providers.gemini.parseLine("   ")).toEqual([]);
  });
});

describe("windows quoting", () => {
  it("leaves simple args and quotes risky ones", () => {
    expect(quoteForCmd("--json")).toBe("--json");
    expect(quoteForCmd('a "b" & c')).toBe('^"a \\^"b\\^" ^& c^"');
  });
});

describe("qwen error results", () => {
  it("surfaces error.message when result is empty", () => {
    const ev = providers.qwen.parseLine(
      '{"type":"result","subtype":"error_during_execution","is_error":true,"error":{"message":"No auth type is selected."}}',
    );
    expect(ev[0]).toMatchObject({ kind: "done", ok: false, summary: "No auth type is selected." });
  });
});
