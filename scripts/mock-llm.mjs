// A scripted fake "model" that speaks four wire formats: Anthropic Messages (Claude Code),
// OpenAI Responses (Codex), Gemini generateContent (Gemini CLI) and OpenAI Chat (Qwen Code).
// It plays the same script for every CLI: screenshot -> click -> type -> enter -> done,
// and records what each CLI sent (tool names, whether the screenshot image reached it).
// Used by scripts/verify-providers.mjs to prove the plumbing without real accounts.
import http from "node:http";

export const SCRIPT = (clickAt, text) => [
  ["screenshot", {}],
  ["click", { x: clickAt.x, y: clickAt.y }],
  ["type", { text }],
  ["key", { keys: "enter" }],
];

const find = (names, want) => names.find((n) => n === want || n.endsWith(`__${want}`) || n.endsWith(`.${want}`) || n.endsWith(`_${want}`));

export function startMock({ clickAt = { x: 300, y: 200 }, text = "hello from bw" } = {}) {
  const log = { requests: 0, toolRequests: 0, toolNames: [], sawImage: false, sawToolResult: false, paths: [] };
  const script = SCRIPT(clickAt, text);
  let id = 0;
  const nid = (p) => `${p}_${++id}`;

  /** Decide the next move from how many tool results the conversation already has. */
  function next(toolNames, toolResults) {
    if (!toolNames.length) return { text: "ok" };
    log.toolRequests++;
    log.toolNames = toolNames;
    if (toolResults >= script.length) return { text: `Done: typed "${text}".` };
    const [want, args] = script[toolResults];
    const name = find(toolNames, want);
    if (!name) return { text: `No ${want} tool. Tools: ${toolNames.join(", ")}` };
    return { tool: { name, args } };
  }

  const hasImage = (o) => {
    const s = JSON.stringify(o);
    // Our screenshots are base64 JPEG ("/9j/" prefix); also match common image part shapes.
    return /\/9j\//.test(s) || /"inlineData"|"input_image"|"image_url"|"type":"image"/.test(s);
  };

  function sse(res, events) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    for (const [event, data] of events) res.write(`${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`);
    res.end();
  }
  const json = (res, o) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(o));
  };

  // ---------- Anthropic Messages ----------
  function anthropic(body, res) {
    if (!body.messages) return json(res, { input_tokens: 1 }); // count_tokens and friends
    const tools = (body.tools ?? []).map((t) => t.name).filter(Boolean);
    let results = 0;
    for (const m of body.messages) if (Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result") results++;
    if (results) log.sawToolResult = true;
    if (hasImage(body.messages)) log.sawImage = true;
    const d = next(tools, results);
    const msg = { id: nid("msg"), type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const block = d.tool ? { type: "tool_use", id: nid("toolu"), name: d.tool.name, input: d.tool.args } : { type: "text", text: d.text };
    const stop = d.tool ? "tool_use" : "end_turn";
    if (!body.stream) return json(res, { ...msg, content: [block], stop_reason: stop });
    const start = d.tool ? { ...block, input: {} } : { type: "text", text: "" };
    const delta = d.tool ? { type: "input_json_delta", partial_json: JSON.stringify(d.tool.args) } : { type: "text_delta", text: d.text };
    sse(res, [
      ["message_start", { type: "message_start", message: msg }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: start }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }],
      ["message_stop", { type: "message_stop" }],
    ]);
  }

  // ---------- OpenAI Responses (Codex) ----------
  function responses(body, res) {
    const tools = (body.tools ?? []).flatMap((t) => (t.type === "namespace" ? (t.tools ?? []).map((x) => `${t.name}__${x.name}`) : [t.name])).filter(Boolean);
    const input = Array.isArray(body.input) ? body.input : [];
    const results = input.filter((i) => i.type === "function_call_output" || i.type === "custom_tool_call_output" || i.type === "mcp_tool_call_output").length;
    if (results) log.sawToolResult = true;
    if (hasImage(input)) log.sawImage = true;
    const d = next(tools, results);
    const rid = nid("resp");
    let item;
    if (d.tool) {
      // Namespaced tool: split back to namespace + name if that's how it was offered.
      const ns = (body.tools ?? []).find((t) => t.type === "namespace" && d.tool.name.startsWith(`${t.name}__`));
      item = { type: "function_call", id: nid("fc"), call_id: nid("call"), name: ns ? d.tool.name.slice(ns.name.length + 2) : d.tool.name, arguments: JSON.stringify(d.tool.args), status: "completed" };
      if (ns) item.namespace = ns.name;
    } else {
      item = { type: "message", id: nid("msg"), role: "assistant", status: "completed", content: [{ type: "output_text", text: d.text, annotations: [] }] };
    }
    const usage = { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 };
    sse(res, [
      ["response.created", { type: "response.created", response: { id: rid, status: "in_progress" } }],
      ["response.output_item.added", { type: "response.output_item.added", output_index: 0, item }],
      ["response.output_item.done", { type: "response.output_item.done", output_index: 0, item }],
      ["response.completed", { type: "response.completed", response: { id: rid, status: "completed", output: [item], usage } }],
    ]);
  }

  // ---------- Gemini generateContent ----------
  function gemini(body, url, res) {
    if (url.includes(":countTokens")) return json(res, { totalTokens: 1 });
    const tools = (body.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((f) => f.name));
    const contents = body.contents ?? [];
    let results = 0;
    for (const c of contents) for (const p of c.parts ?? []) if (p.functionResponse) results++;
    if (results) log.sawToolResult = true;
    if (hasImage(contents)) log.sawImage = true;
    const d = next(tools, results);
    const part = d.tool ? { functionCall: { name: d.tool.name, args: d.tool.args } } : { text: d.text };
    const chunk = { candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }, modelVersion: "mock" };
    if (url.includes("streamGenerateContent")) return sse(res, [[null, chunk]]);
    json(res, chunk);
  }

  // ---------- OpenAI Chat Completions (Qwen) ----------
  function chat(body, res) {
    const tools = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean);
    const msgs = body.messages ?? [];
    const results = msgs.filter((m) => m.role === "tool").length;
    if (results) log.sawToolResult = true;
    if (hasImage(msgs)) log.sawImage = true;
    const d = next(tools, results);
    const base = { id: nid("chatcmpl"), object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
    const tc = d.tool && [{ index: 0, id: nid("call"), type: "function", function: { name: d.tool.name, arguments: JSON.stringify(d.tool.args) } }];
    if (!body.stream) {
      return json(res, {
        ...base,
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: d.text ?? null, tool_calls: tc }, finish_reason: d.tool ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    }
    sse(res, [
      [null, { ...base, choices: [{ index: 0, delta: d.tool ? { role: "assistant", tool_calls: tc } : { role: "assistant", content: d.text }, finish_reason: null }] }],
      [null, { ...base, choices: [{ index: 0, delta: {}, finish_reason: d.tool ? "tool_calls" : "stop" }] }],
      [null, { ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }],
      [null, "[DONE]"],
    ]);
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      log.requests++;
      log.paths.push(`${req.method} ${req.url}`);
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      const url = req.url ?? "";
      try {
        if (url.includes("/messages")) return anthropic(body, res);
        if (url.includes("/responses")) return responses(body, res);
        if (url.includes("/chat/completions")) return chat(body, res);
        if (url.includes(":generateContent") || url.includes(":streamGenerateContent") || url.includes(":countTokens")) return gemini(body, url, res);
        if (url.includes("/models")) return json(res, { object: "list", data: [{ id: "mock-model", object: "model" }], models: [] });
        json(res, {});
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}`, log, close: () => server.close() })),
  );
}
