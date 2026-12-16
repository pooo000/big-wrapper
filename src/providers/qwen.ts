import path from "node:path";
import type { Provider } from "./types";
import { parseClaudeStyle, parseJsonLine } from "./parse";
import { parseGeminiStyle } from "./gemini";
import { withComputerPreamble } from "./preamble";
import { COMPUTER_TOOLS } from "../shared/tools";

/** Qwen Code, signed in with Qwen OAuth / a Qwen subscription. */
export const qwen: Provider = {
  id: "qwen",
  name: "Qwen Code",
  subscription: "Qwen OAuth / Coding Plan",
  binary: "qwen",
  installHint: "npm i -g @qwen-code/qwen-code",
  loginHint: "Run `qwen` once and sign in with Qwen OAuth.",
  plan({ prompt, cwd, mcp, model, autopilot }) {
    const cfgPath = path.join(cwd, ".bw-mcp.json");
    // alwaysLoadTools: keep the computer tools in the prompt instead of hiding them behind tool search.
    const cfg = {
      mcpServers: { [mcp.name]: { command: mcp.command, args: mcp.args, env: mcp.env, trust: true, alwaysLoadTools: true } },
    };
    const args = [
      "--output-format",
      "stream-json",
      "--mcp-config",
      cfgPath,
      "--allowed-mcp-server-names",
      mcp.name,
      // Headless Qwen declines any tool needing confirmation, and server `trust` isn't
      // honored for --mcp-config servers, so pre-approve each computer tool by name.
      "--allowed-tools",
      ...COMPUTER_TOOLS.map((t) => `mcp__${mcp.name}__${t}`),
      "--approval-mode",
      // Headless runs can't answer prompts: in "default" anything not pre-approved is
      // declined (safe). "auto" is no good here, its LLM classifier also vetoes our tools.
      autopilot ? "yolo" : "default",
    ];
    if (model) args.push("--model", model);
    // The positional prompt is appended to stdin, where the real prompt goes.
    args.push("Do the task described above.");
    return {
      command: "qwen",
      args,
      cwd,
      stdin: withComputerPreamble(prompt, mcp.name),
      files: { [cfgPath]: JSON.stringify(cfg, null, 2) },
    };
  },
  parseLine(line) {
    const { json, events } = parseJsonLine(line);
    if (events) return events;
    // Qwen follows Claude's stream-json; fall back to Gemini's shape (its upstream) just in case.
    const ev = parseClaudeStyle(json, "qwen");
    return ev.length ? ev : parseGeminiStyle(json, "qwen");
  },
};
