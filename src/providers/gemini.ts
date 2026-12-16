import path from "node:path";
import type { RunEvent } from "../shared/events";
import type { Provider } from "./types";
import { parseJsonLine, stringifyOutput } from "./parse";
import { withComputerPreamble } from "./preamble";

/** Gemini CLI stream-json: init, message, tool_use, tool_result, error, result. */
export function parseGeminiStyle(json: any, provider: string): RunEvent[] {
  switch (json?.type) {
    case "init":
      return [{ kind: "start", provider, model: json.model, sessionId: json.session_id }];
    case "message":
      if (json.role === "assistant" && json.content)
        return [{ kind: "text", text: String(json.content), delta: !!json.delta }];
      return [];
    case "tool_use":
      return [{ kind: "tool_call", id: json.tool_id, name: json.tool_name, input: json.parameters }];
    case "tool_result":
      return [
        {
          kind: "tool_result",
          id: json.tool_id,
          ok: json.status !== "error",
          output: stringifyOutput(json.output ?? json.error?.message ?? ""),
        },
      ];
    case "error":
      return [{ kind: "log", level: json.severity === "warning" ? "warn" : "error", text: String(json.message ?? "") }];
    case "result":
      return [{ kind: "done", ok: json.status !== "error", summary: json.error?.message }];
    default:
      return [];
  }
}

/** Gemini CLI, signed in with a Google account (Google AI Pro/Ultra or free tier). */
export const gemini: Provider = {
  id: "gemini",
  name: "Gemini CLI",
  subscription: "Google AI Pro / Ultra",
  binary: "gemini",
  installHint: "npm i -g @google/gemini-cli",
  loginHint: "Run `gemini` once and choose “Sign in with Google”.",
  plan({ prompt, cwd, mcp, model, autopilot }) {
    // Gemini has no --mcp-config flag, so the server goes in project-scoped settings in
    // the run's scratch dir (~/.gemini is never touched). Gemini drops all MCP servers in
    // untrusted folders and --skip-trust doesn't undo that; GEMINI_CLI_TRUST_WORKSPACE does,
    // and it only trusts this throwaway dir.
    const settingsPath = path.join(cwd, ".gemini", "settings.json");
    const settings = { mcpServers: { [mcp.name]: { command: mcp.command, args: mcp.args, env: mcp.env, trust: true } } };
    const args = [
      // -p is appended to stdin, where the real prompt goes.
      "-p",
      "Do the task described above.",
      "--output-format",
      "stream-json",
      "--skip-trust",
      "--approval-mode",
      autopilot ? "yolo" : "default",
    ];
    if (model) args.push("--model", model);
    return {
      command: "gemini",
      args,
      cwd,
      stdin: withComputerPreamble(prompt, mcp.name),
      env: { GEMINI_CLI_TRUST_WORKSPACE: "true" },
      files: { [settingsPath]: JSON.stringify(settings, null, 2) },
    };
  },
  parseLine(line) {
    const { json, events } = parseJsonLine(line);
    return events ?? parseGeminiStyle(json, "gemini");
  },
};
