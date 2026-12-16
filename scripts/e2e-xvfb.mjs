// Real end-to-end check of the computer MCP server on a virtual X display (Linux only).
// Needs: Xvfb, xterm. Run after `npm run build`:  node scripts/e2e-xvfb.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const DISPLAY = ":99";
const out = path.join(os.tmpdir(), "bw-e2e-typed.txt");
fs.rmSync(out, { force: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const bg = (cmd, args) => {
  const p = spawn(cmd, args, { env: { ...process.env, DISPLAY }, stdio: "ignore" });
  procs.push(p);
  return p;
};

try {
  bg("Xvfb", [DISPLAY, "-screen", "0", "1280x800x24"]);
  await sleep(1000);
  // A terminal that writes whatever we type into a file.
  bg("xterm", ["-geometry", "80x20+100+100", "-e", "sh", "-c", `cat > ${out}`]);
  await sleep(1500);

  const client = new Client({ name: "e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve("dist/computer/server.js")],
      env: { ...process.env, DISPLAY },
      stderr: "inherit",
    }),
  );

  const shot = await client.callTool({ name: "screenshot", arguments: {} });
  const img = shot.content.find((c) => c.type === "image");
  fs.writeFileSync(path.join(os.tmpdir(), "bw-e2e-shot.jpg"), Buffer.from(img.data, "base64"));
  console.log("screenshot:", shot.content.find((c) => c.type === "text").text);

  // xterm sits at 100,100 on a 1280x800 screen; screenshot is 1366-capped so 1:1 here.
  console.log((await client.callTool({ name: "click", arguments: { x: 300, y: 200 } })).content[0].text);
  console.log((await client.callTool({ name: "type", arguments: { text: "hello from bw" } })).content[0].text);
  console.log((await client.callTool({ name: "key", arguments: { keys: "enter" } })).content[0].text);
  console.log((await client.callTool({ name: "cursor_position", arguments: {} })).content[0].text);
  await sleep(500);

  const typed = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  await client.close();
  if (typed.trim() === "hello from bw") {
    console.log("PASS: xterm received", JSON.stringify(typed.trim()));
  } else {
    console.log("FAIL: xterm received", JSON.stringify(typed));
    process.exitCode = 1;
  }
} finally {
  for (const p of procs.reverse()) p.kill();
}
