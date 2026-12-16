/**
 * One normalized event stream for every provider CLI, so the UI and CLI
 * never care whether the run came from Claude Code, Codex, Gemini or Qwen.
 */
export type RunEvent =
  | { kind: "start"; provider: string; model?: string; sessionId?: string }
  | { kind: "text"; text: string; delta?: boolean }
  | { kind: "thinking"; text: string }
  | { kind: "tool_call"; id?: string; name: string; input?: unknown }
  | { kind: "tool_result"; id?: string; name?: string; ok: boolean; output?: string }
  | { kind: "log"; level: "info" | "warn" | "error"; text: string }
  | { kind: "done"; ok: boolean; summary?: string; costUsd?: number; exitCode?: number | null };

export type ProviderId = "claude" | "codex" | "gemini" | "qwen";

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  subscription: string;
  binary: string;
  installed: boolean;
  version?: string;
  installHint: string;
  loginHint: string;
}
