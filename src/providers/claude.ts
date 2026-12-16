import path from "node:path";
import type { Provider } from "./types";
import { parseClaudeStyle, parseJsonLine } from "./parse";
import { withComputerPreamble } from "./preamble";

/** Claude Code, signed in with a Claude Pro/Max plan (or an API key). */
export const claude: Provider = {
  id: "claude",
  name: "Claude Code",
  subscription: "Claude Pro / Max",
  binary: "claude",
  installHint: "npm i -g @anthropic-ai/claude-code",
  loginHint: "Run `claude` once and pick “Claude account”.",
  plan({ prompt, cwd, mcp, model, autopilot }) {
    const cfgPath = path.join(cwd, ".bw-mcp.json");
    // alwaysLoad: keep the computer tools in the prompt instead of hiding them behind tool search.
    const cfg = {
      mcpServers: { [mcp.name]: { type: "stdio", command: mcp.command, args: mcp.args, env: mcp.env, alwaysLoad: true } },
    };
    const args = [
      "-p", // prompt arrives on stdin
      "--output-format",
      "stream-json",
      "--verbose",
      "--mcp-config",
      cfgPath,
      // Pre-approve every tool on our server; everything else follows the user's settings.
      "--allowedTools",
      `mcp__${mcp.name}`,
    ];
    if (autopilot) args.push("--permission-mode", "bypassPermissions");
    if (model) args.push("--model", model);
    return { command: "claude", args, cwd, stdin: withComputerPreamble(prompt, mcp.name), files: { [cfgPath]: JSON.stringify(cfg, null, 2) } };
  },
  parseLine(line) {
    const { json, events } = parseJsonLine(line);
    return events ?? parseClaudeStyle(json, "claude");
  },
};
