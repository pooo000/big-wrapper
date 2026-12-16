// Proves each real CLI (Claude Code, Codex, Gemini CLI, Qwen Code) can drive the computer
// through bw-computer, with a scripted fake model standing in for the paid one.
// Linux only (Xvfb + xterm). Needs `npm run build` and the CLIs on PATH.
//   node scripts/verify-providers.mjs [claude codex gemini qwen]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { startMock } from "./mock-llm.mjs";

const require = createRequire(import.meta.url);
const { startRun } = require("../dist/core/runner.js");

const DISPLAY = process.env.BW_VERIFY_DISPLAY ?? ":97";
const TEXT = "hello from bw";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv.slice(2);

function cliConfig(id, url, home) {
  switch (id) {
    case "claude":
      return { model: "mock-model", env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "mock", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" } };
    case "codex":
      fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
      return {
        model: "mock-model",
        env: { MOCK_KEY: "mock", CODEX_HOME: path.join(home, ".codex") },
        extraArgs: [
          "-c", 'model_provider="mock"',
          "-c", 'model_providers.mock.name="mock"',
          "-c", `model_providers.mock.base_url="${url}/v1"`,
          "-c", 'model_providers.mock.wire_api="responses"',
          "-c", 'model_providers.mock.env_key="MOCK_KEY"',
        ],
      };
    case "gemini":
      // Tell Gemini CLI to use an API key (the user's real setup uses "Sign in with Google").
      fs.mkdirSync(path.join(home, ".gemini"), { recursive: true });
      fs.writeFileSync(path.join(home, ".gemini", "settings.json"), JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } } }));
      return { model: "gemini-2.5-flash", env: { GEMINI_API_KEY: "mock", GOOGLE_GEMINI_BASE_URL: url } };
    case "qwen":
      return { model: process.env.BW_VERIFY_QWEN_MODEL ?? "qwen3-vl-plus", extraArgs: ["--auth-type", "openai", "--openai-api-key", "mock", "--openai-base-url", `${url}/v1`] };
  }
}

async function verify(id) {
  const home = fs.mkdtempSync(path.join(os.homedir(), `.bw-verify-${id}-`)); // fresh HOME: no personal config leaks in
  const typed = path.join(home, "typed.txt");
  const xterm = spawn("xterm", ["-geometry", "80x20+100+100", "-e", "sh", "-c", `cat > ${typed}`], { env: { ...process.env, DISPLAY }, stdio: "ignore" });
  await sleep(1500);
  const mock = await startMock({ clickAt: { x: 300, y: 200 }, text: TEXT });
  const cfg = cliConfig(id, mock.url, home);
  const events = [];
  const run = startRun({
    provider: id,
    prompt: `Click the terminal window and type "${TEXT}" then press enter.`,
    model: cfg.model,
    cwd: fs.mkdtempSync(path.join(home, "run-")), // not HOME itself: Gemini's project settings would clobber ~/.gemini
    env: { HOME: home, USERPROFILE: home, DISPLAY, ...cfg.env },
    extraArgs: cfg.extraArgs,
  });
  run.on("event", (e) => events.push(e));
  const timer = setTimeout(() => run.stop(), 120000);
  const done = await run.done;
  clearTimeout(timer);
  await sleep(500);
  xterm.kill();
  mock.close();
  const got = fs.existsSync(typed) ? fs.readFileSync(typed, "utf8").trim() : "";
  const calls = events.filter((e) => e.kind === "tool_call").map((e) => e.name);
  return {
    id,
    pass: got === TEXT,
    typed: got,
    exit: done.exitCode,
    toolCalls: calls,
    toolsOfferedToModel: mock.log.toolNames.filter((n) => /screenshot|click|type|key|move|drag|scroll|open|wait|cursor/.test(n)).length,
    screenshotReachedModel: mock.log.sawImage,
    modelRequests: mock.log.requests,
    summary: (done.summary ?? "").slice(0, 300),
    events: process.env.BW_VERIFY_DEBUG ? events : undefined,
    errors: events.filter((e) => e.kind === "log" && e.level !== "info").map((e) => e.text).slice(-6),
  };
}

const xvfb = spawn("Xvfb", [DISPLAY, "-screen", "0", "1280x800x24"], { stdio: "ignore" });
await sleep(1000);
const results = [];
try {
  for (const id of only.length ? only : ["claude", "codex", "gemini", "qwen"]) {
    process.stdout.write(`… ${id}\n`);
    results.push(await verify(id));
  }
} finally {
  xvfb.kill();
}
for (const r of results) {
  console.log(`\n${r.pass ? "PASS" : "FAIL"} ${r.id}: typed=${JSON.stringify(r.typed)} exit=${r.exit} image→model=${r.screenshotReachedModel} pcTools=${r.toolsOfferedToModel} requests=${r.modelRequests}`);
  console.log(`  calls: ${r.toolCalls.join(", ") || "(none)"}`);
  if (!r.pass) console.log(`  summary: ${r.summary}\n  errors: ${r.errors.join(" | ")}`);
}
fs.writeFileSync(path.join(os.tmpdir(), "bw-verify.json"), JSON.stringify(results, null, 2));
process.exitCode = results.every((r) => r.pass) ? 0 : 1;
