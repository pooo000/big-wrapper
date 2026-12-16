import type { RunEvent } from "../shared/events";
import type { Provider } from "./types";
import { parseJsonLine, stringifyOutput } from "./parse";
import { withComputerPreamble } from "./preamble";

const tomlStr = (s: string) => JSON.stringify(s); // JSON strings are valid TOML basic strings
const tomlArr = (a: string[]) => `[${a.map(tomlStr).join(", ")}]`;
const tomlTable = (o: Record<string, string>) =>
  `{${Object.entries(o).map(([k, v]) => `${tomlStr(k)} = ${tomlStr(v)}`).join(", ")}}`;

function item(json: any, phase: "started" | "completed"): RunEvent[] {
  const it = json.item ?? {};
  switch (it.type) {
    case "agent_message":
      return phase === "completed" && it.text ? [{ kind: "text", text: it.text }] : [];
    case "reasoning":
      return phase === "completed" && it.text ? [{ kind: "thinking", text: it.text }] : [];
    case "mcp_tool_call": {
      const name = `${it.server}.${it.tool}`;
      if (phase === "started") return [{ kind: "tool_call", id: it.id, name, input: it.arguments }];
      return [
        {
          kind: "tool_result",
          id: it.id,
          name,
          ok: it.status !== "failed" && !it.error,
          output: stringifyOutput(it.result?.content ?? it.error?.message ?? it.result ?? ""),
        },
      ];
    }
    case "command_execution":
      if (phase === "started") return [{ kind: "tool_call", id: it.id, name: "shell", input: { command: it.command } }];
      return [
        { kind: "tool_result", id: it.id, name: "shell", ok: it.exit_code === 0, output: stringifyOutput(it.aggregated_output ?? "") },
      ];
    case "file_change":
      return phase === "completed"
        ? [{ kind: "tool_result", id: it.id, name: "edit", ok: it.status !== "failed", output: stringifyOutput(it.changes ?? "") }]
        : [];
    case "error":
      return [{ kind: "log", level: "error", text: String(it.message ?? "") }];
    default:
      return [];
  }
}

/** Codex CLI, signed in with “Sign in with ChatGPT” (Plus / Pro / Business). */
export const codex: Provider = {
  id: "codex",
  name: "Codex CLI",
  subscription: "ChatGPT Plus / Pro",
  binary: "codex",
  installHint: "npm i -g @openai/codex",
  loginHint: "Run `codex login` and choose “Sign in with ChatGPT”.",
  plan({ prompt, cwd, mcp, model, autopilot }) {
    const key = `mcp_servers.${mcp.name}`;
    const args = [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "-C",
      cwd,
      // Inline MCP server config: nothing is written to ~/.codex/config.toml.
      "-c",
      `${key}.command=${tomlStr(mcp.command)}`,
      "-c",
      `${key}.args=${tomlArr(mcp.args)}`,
      "-c",
      `${key}.env=${tomlTable(mcp.env)}`,
      "-c",
      `${key}.default_tools_approval_mode="approve"`,
      "-c",
      'approval_policy="never"',
    ];
    if (autopilot) args.push("--dangerously-bypass-approvals-and-sandbox");
    else args.push("--sandbox", "workspace-write");
    if (model) args.push("--model", model);
    args.push("-"); // read the prompt from stdin
    return { command: "codex", args, cwd, stdin: withComputerPreamble(prompt, mcp.name) };
  },
  parseLine(line) {
    const { json, events } = parseJsonLine(line);
    if (events) return events;
    switch (json?.type) {
      case "thread.started":
        return [{ kind: "start", provider: "codex", sessionId: json.thread_id }];
      case "item.started":
        return item(json, "started");
      case "item.completed":
        return item(json, "completed");
      case "turn.completed":
        return [{ kind: "done", ok: true }];
      case "turn.failed":
        return [{ kind: "done", ok: false, summary: json.error?.message }];
      case "error":
        return [{ kind: "log", level: "error", text: String(json.message ?? "") }];
      default:
        return [];
    }
  },
};
