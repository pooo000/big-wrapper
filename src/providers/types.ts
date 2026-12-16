import type { ProviderId, RunEvent } from "../shared/events";

/** How to launch the local "computer" MCP server (stdio). */
export interface McpServerSpec {
  name: string; // tool namespace, e.g. "pc" -> mcp__pc__screenshot
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface RunOptions {
  prompt: string;
  /** Working dir the CLI runs in. Per-run scratch dir by default. */
  cwd: string;
  mcp: McpServerSpec;
  model?: string;
  /**
   * autopilot: the CLI may run its own built-in tools (shell, file edits)
   * without asking. Off by default: only the computer tools are pre-approved.
   */
  autopilot: boolean;
}

export interface LaunchPlan {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  /** Piped to the CLI's stdin. We send the prompt this way: no argv length or quoting limits. */
  stdin?: string;
  /** Files to write before launch (absolute path -> contents). */
  files?: Record<string, string>;
}

export interface Provider {
  id: ProviderId;
  name: string;
  /** Which sub this rides on, shown in the UI. */
  subscription: string;
  binary: string;
  installHint: string;
  loginHint: string;
  plan(opts: RunOptions): LaunchPlan;
  /** Parse one stdout line into zero or more normalized events. */
  parseLine(line: string): RunEvent[];
}
