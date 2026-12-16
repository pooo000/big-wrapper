import type { RunEvent } from "../shared/events";

/** Parse a JSONL line; non-JSON lines become log events instead of crashing. */
export function parseJsonLine(line: string): { json?: any; events?: RunEvent[] } {
  const trimmed = line.trim();
  if (!trimmed) return { events: [] };
  try {
    return { json: JSON.parse(trimmed) };
  } catch {
    return { events: [{ kind: "log", level: "info", text: trimmed }] };
  }
}

export function stringifyOutput(v: unknown, max = 2000): string {
  let s: string;
  if (typeof v === "string") s = v;
  else if (Array.isArray(v)) {
    // MCP-style content blocks: keep text, summarize images.
    s = v
      .map((b: any) =>
        b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : JSON.stringify(b),
      )
      .join("\n");
  } else s = JSON.stringify(v);
  return s && s.length > max ? s.slice(0, max) + "…" : s ?? "";
}

/**
 * Claude Code stream-json (Qwen Code emits the same shape):
 * system/init, assistant{message.content[]}, user{tool_result}, result.
 */
export function parseClaudeStyle(json: any, provider: string): RunEvent[] {
  switch (json?.type) {
    case "system":
      if (json.subtype === "init")
        return [{ kind: "start", provider, model: json.model, sessionId: json.session_id }];
      return [];
    case "assistant": {
      const out: RunEvent[] = [];
      for (const b of json.message?.content ?? []) {
        if (b.type === "text" && b.text) out.push({ kind: "text", text: b.text });
        else if (b.type === "thinking" && b.thinking) out.push({ kind: "thinking", text: b.thinking });
        else if (b.type === "tool_use") out.push({ kind: "tool_call", id: b.id, name: b.name, input: b.input });
      }
      return out;
    }
    case "user": {
      const out: RunEvent[] = [];
      const content = json.message?.content;
      if (Array.isArray(content))
        for (const b of content)
          if (b.type === "tool_result")
            out.push({ kind: "tool_result", id: b.tool_use_id, ok: !b.is_error, output: stringifyOutput(b.content) });
      return out;
    }
    case "result":
      return [
        {
          kind: "done",
          ok: !json.is_error && (json.subtype ?? "success") === "success",
          summary: typeof json.result === "string" && json.result ? json.result : json.error?.message,
          costUsd: json.total_cost_usd,
        },
      ];
    case "stream_event":
      return [];
    default:
      return [];
  }
}
