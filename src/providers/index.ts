import type { ProviderId } from "../shared/events";
import type { Provider } from "./types";
import { claude } from "./claude";
import { codex } from "./codex";
import { gemini } from "./gemini";
import { qwen } from "./qwen";

export const providers: Record<ProviderId, Provider> = { claude, codex, gemini, qwen };
export const providerIds = Object.keys(providers) as ProviderId[];

export function getProvider(id: string): Provider {
  const p = (providers as Record<string, Provider>)[id];
  if (!p) throw new Error(`Unknown provider "${id}". Pick one of: ${providerIds.join(", ")}`);
  return p;
}

export type { Provider, McpServerSpec, RunOptions, LaunchPlan } from "./types";
