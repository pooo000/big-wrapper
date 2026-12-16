// Stands in for the real `claude` CLI in tests: reads --mcp-config, launches the
// computer server from it, drives two tools, and prints Claude-style stream-json.
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("0.0.0 (fake claude)");
  process.exit(0);
}
const cfg = JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8"));
const allowed = args[args.indexOf("--allowedTools") + 1];
const prompt = fs.readFileSync(0, "utf8");
const srv = cfg.mcpServers.pc;
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");

say({ type: "system", subtype: "init", model: "fake-opus", session_id: "s1" });
if (!prompt.includes("Task:")) throw new Error("prompt missing");
const client = new Client({ name: "fake-claude", version: "0" });
await client.connect(new StdioClientTransport({ command: srv.command, args: srv.args, env: { ...process.env, ...srv.env } }));
for (const [i, [name, input]] of [["screenshot", {}], ["type", { text: "hi" }]].entries()) {
  say({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: `mcp__pc__${name}`, input }] } });
  const r = await client.callTool({ name, arguments: input });
  say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content: r.content, is_error: !!r.isError }] } });
}
await client.close();
say({ type: "assistant", message: { content: [{ type: "text", text: `Typed hi. allowed=${allowed}` }] } });
say({ type: "result", subtype: "success", result: `Typed hi. allowed=${allowed}`, total_cost_usd: 0 });
