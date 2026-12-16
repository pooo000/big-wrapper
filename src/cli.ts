#!/usr/bin/env node
/**
 * bw — terminal front end for the big wrapper.
 *   bw doctor                         which subscription CLIs are installed
 *   bw run -p gemini "open notepad"   run a task with one of them driving the PC
 *   bw mcp-config                     print the computer server config for manual setup
 */
import { detectProviders } from "./core/detect";
import { computerServerSpec, startRun } from "./core/runner";
import { providerIds } from "./providers";
import type { ProviderId, RunEvent } from "./shared/events";

const USAGE = `bw — use your AI subscriptions to control your computer

  bw doctor
  bw run [--provider ${providerIds.join("|")}] [--model M] [--autopilot] "task"
  bw mcp-config

Kill switch: move the mouse to the top-left corner of the screen, or press Ctrl+C.`;

function fmt(e: RunEvent): string | undefined {
  switch (e.kind) {
    case "start":
      return `▶ ${e.provider}${e.model ? ` (${e.model})` : ""}`;
    case "text":
      return e.delta ? undefined : `💬 ${e.text}`;
    case "thinking":
      return `🤔 ${e.text.slice(0, 200)}`;
    case "tool_call":
      return `🔧 ${e.name} ${e.input ? JSON.stringify(e.input) : ""}`;
    case "tool_result":
      return `   ${e.ok ? "✓" : "✗"} ${(e.output ?? "").split("\n")[0].slice(0, 160)}`;
    case "log":
      return e.level === "info" ? `· ${e.text}` : `! ${e.text}`;
    case "done":
      return `${e.ok ? "✅ done" : "❌ failed"}${e.costUsd ? ` ($${e.costUsd.toFixed(4)})` : ""}${e.summary ? `\n${e.summary}` : ""}`;
  }
}

async function doctor() {
  const list = await detectProviders();
  for (const p of list) {
    console.log(
      `${p.installed ? "✓" : "✗"} ${p.name.padEnd(12)} ${p.subscription.padEnd(32)} ${p.installed ? p.version : `install: ${p.installHint}`}`,
    );
  }
  console.log("\nSign-in happens inside each CLI (we never touch your tokens):");
  for (const p of list) console.log(`  ${p.name}: ${p.loginHint}`);
}

async function run(argv: string[]) {
  let provider: ProviderId | undefined;
  let model: string | undefined;
  let autopilot = false;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--provider" || a === "-p") provider = argv[++i] as ProviderId;
    else if (a === "--model" || a === "-m") model = argv[++i];
    else if (a === "--autopilot") autopilot = true;
    else rest.push(a);
  }
  const prompt = rest.join(" ").trim();
  if (!prompt) throw new Error(USAGE);
  if (!provider) {
    const first = (await detectProviders()).find((p) => p.installed);
    if (!first) throw new Error("No subscription CLI found. Run `bw doctor` to see how to install one.");
    provider = first.id;
  }
  const r = startRun({ provider, prompt, model, autopilot });
  process.once("SIGINT", () => {
    console.log("\n⏹ stopping…");
    r.stop();
  });
  r.on("event", (e) => {
    const line = fmt(e);
    if (line) console.log(line);
  });
  const result = await r.done;
  process.exitCode = result.ok ? 0 : 1;
}

async function main() {
  const [cmd, ...argv] = process.argv.slice(2);
  if (cmd === "doctor") return doctor();
  if (cmd === "run") return run(argv);
  if (cmd === "mcp-config") return console.log(JSON.stringify({ mcpServers: { pc: computerServerSpec() } }, null, 2));
  console.log(USAGE);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
