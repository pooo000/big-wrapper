// UI logic. Talks to the main process only through window.bw (see preload.ts).
const $ = (id) => document.getElementById(id);
const els = {
  providers: $("providers"),
  hint: $("provider-hint"),
  prompt: $("prompt"),
  examples: $("examples"),
  model: $("model"),
  autopilot: $("autopilot"),
  run: $("run"),
  stop: $("stop"),
  timeline: $("timeline"),
  status: $("status"),
  steps: $("steps"),
  elapsed: $("elapsed"),
  refresh: $("refresh"),
  shot: $("shot"),
  view: $("view"),
  viewCaption: $("view-caption"),
};

/** Per-provider logo and tips. Logos from @lobehub/icons (MIT); marks belong to their owners. */
const LOOK = {
  claude: { logo: "logos/claude.png", model: "e.g. sonnet, opus" },
  codex: { logo: "logos/codex.png", model: "e.g. gpt-5.5" },
  gemini: { logo: "logos/gemini.png", model: "e.g. gemini-3-pro" },
  qwen: {
    logo: "logos/qwen.png",
    model: "a vision model, e.g. qwen3.6-plus",
    tip: "Pick a vision model (like qwen3.6-plus) so Qwen can see screenshots.",
  },
};

const EXAMPLES = [
  "Open the calculator and work out 17% of 2,340",
  "Open a text editor and write a haiku about Mondays",
  "Search the web for tomorrow's weather and tell me",
  "Make a new folder on the desktop called screenshots",
];

/** Monochrome line icons (static markup, 24x24, stroke = currentColor). */
const ICONS = {
  screenshot: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/>',
  click: '<path d="M5 4l6.5 16 2.3-6.7L20.5 11z"/>',
  move: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  drag: '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
  scroll: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
  type: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  key: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
  open: '<path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  wait: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  cursor_position: '<circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  builtin: '<path d="M4 17l6-5-6-5M12 19h8"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  alert: '<path d="M12 6v8M12 18h.01"/>',
  empty: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
};

function icon(name) {
  const span = document.createElement("span");
  span.style.display = "contents";
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

const TOOL_VIEW = {
  screenshot: { label: () => "Looked at the screen" },
  click: {
    label: (a) => `${a.clicks === 2 ? "Double-clicked" : a.button === "right" ? "Right-clicked" : "Clicked"}`,
    detail: (a) => `${a.x}, ${a.y}`,
  },
  move: { label: () => "Hovered", detail: (a) => `${a.x}, ${a.y}` },
  drag: { label: () => "Dragged", detail: (a) => `${a.from_x}, ${a.from_y} → ${a.to_x}, ${a.to_y}` },
  scroll: { label: (a) => `Scrolled ${a.direction ?? ""}`, detail: (a) => (a.amount ? `${a.amount} steps` : "") },
  type: { label: () => "Typed", detail: (a) => (a.text ? `“${a.text}”` : "") },
  key: { label: () => "Pressed", keys: (a) => String(a.keys ?? "").split("+") },
  open: { label: () => "Opened", detail: (a) => a.target ?? "" },
  wait: { label: () => "Waited", detail: (a) => (a.seconds ? `${a.seconds}s` : "") },
  cursor_position: { label: () => "Checked the mouse position" },
};

let providers = [];
let selected = localStorage.getItem("bw.provider") || "";
let currentRun = null;
let lastRunId = null; // agent view keeps showing the last run's final screenshot
let early = []; // events that beat the start() reply
let streamingEl = null; // for providers that stream text in deltas
let stepCount = 0;
let startedAt = 0;
let tick = null;
const pendingSteps = new Map(); // tool call id -> row

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** "Run `codex login`" -> text with <code> for the backticked bits. */
function withCode(s) {
  const frag = document.createDocumentFragment();
  s.split("`").forEach((part, i) => frag.append(i % 2 ? el("code", "", part) : document.createTextNode(part)));
  return frag;
}

function kbds(keys) {
  const frag = document.createDocumentFragment();
  keys.forEach((k, i) => {
    if (i) frag.append(" + ");
    frag.append(el("kbd", "", k));
  });
  return frag;
}

function setStatus(kind, label) {
  els.status.className = `status ${kind}`;
  els.status.textContent = label;
}

/* ---------- providers ---------- */

function renderProviders() {
  els.providers.replaceChildren();
  for (const p of providers) {
    const look = LOOK[p.id] ?? {};
    const b = el("button", `provider ${p.installed ? "installed" : "missing"}`);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(p.id === selected));
    const mono = el("span", "mono");
    if (look.logo) {
      const img = el("img");
      img.src = look.logo;
      img.alt = "";
      mono.append(img);
    } else mono.textContent = p.name[0];
    const text = el("span", "");
    text.append(el("div", "name", p.name), el("div", "sub", p.subscription));
    b.append(mono, text, el("span", `state ${p.installed ? "ready" : "missing"}`, p.installed ? "ready" : "not installed"));
    b.onclick = () => {
      selected = p.id;
      localStorage.setItem("bw.provider", p.id);
      renderProviders();
    };
    els.providers.append(b);
  }
  const p = providers.find((x) => x.id === selected);
  els.hint.replaceChildren();
  if (!p) return;
  const look = LOOK[p.id] ?? {};
  els.model.placeholder = look.model ?? "default";
  if (!p.installed) {
    els.hint.append("Install with ", el("code", "", p.installHint), ", then sign in. ", withCode(p.loginHint));
  } else {
    els.hint.append(`${p.version} · uses your ${p.subscription} sign-in. `, withCode(p.loginHint.replace(/^Run/, "First time? Run")));
  }
  if (look.tip) els.hint.append(el("span", "tip", look.tip));
  els.run.disabled = !p.installed || !!currentRun;
}

async function loadProviders() {
  els.refresh.classList.add("spin");
  try {
    providers = await window.bw.listProviders();
  } finally {
    els.refresh.classList.remove("spin");
  }
  if (!providers.some((p) => p.id === selected)) selected = (providers.find((p) => p.installed) || providers[0]).id;
  renderProviders();
}

/* ---------- timeline ---------- */

function add(node) {
  els.timeline.append(node);
  els.timeline.scrollTop = els.timeline.scrollHeight;
  return node;
}

function short(v, n = 140) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > n ? s.slice(0, n) + "…" : s || "";
}

/** mcp__pc__click / mcp_pc_click / pc.click -> "click"; anything else is the CLI's own tool. */
function computerTool(name) {
  const m = /^(?:mcp__pc__|mcp_pc_|pc\.)(.+)$/.exec(name);
  return m ? m[1] : null;
}

function stepRow(e) {
  const tool = computerTool(e.name);
  const view = tool && TOOL_VIEW[tool];
  const input = e.input && typeof e.input === "object" ? e.input : {};
  const row = el("li", `step pending ${view ? "" : "builtin"}`);
  const what = el("div", "what");
  const label = el("div", "label");
  if (view) {
    label.append(view.label(input));
    if (view.keys) label.append(" ", kbds(view.keys(input)));
  } else {
    label.textContent = e.name;
  }
  what.append(label);
  const detail = view ? view.detail?.(input) : Object.keys(input).length ? short(input) : "";
  if (detail) what.append(el("div", "detail", detail));
  const ico = el("div", "ico");
  ico.append(icon(view ? tool : "builtin"));
  row.append(ico, what, el("div", "res"));
  return row;
}

function finishStep(e) {
  let key = e.id && pendingSteps.has(e.id) ? e.id : [...pendingSteps.keys()][0]; // some CLIs don't echo ids
  const row = key !== undefined && pendingSteps.get(key);
  if (!row) return;
  pendingSteps.delete(key);
  row.classList.remove("pending");
  row.classList.add(e.ok ? "ok" : "bad");
  row.querySelector(".res").replaceChildren(icon(e.ok ? "check" : "alert"));
  if (!e.ok && e.output) {
    let d = row.querySelector(".detail");
    if (!d) row.querySelector(".what").append((d = el("div", "detail")));
    d.textContent = short(e.output.split("\n").filter(Boolean).slice(-1)[0] ?? e.output, 200);
  }
}

function onEvent(runId, e) {
  if (currentRun && currentRun.id === null) return void early.push([runId, e]);
  if (!currentRun || runId !== currentRun.id) return;
  if (e.kind !== "text" || !e.delta) streamingEl = null;
  switch (e.kind) {
    case "start":
      add(el("li", "sys", `${e.provider}${e.model ? ` · ${e.model}` : ""} connected`));
      break;
    case "text":
      if (e.delta) {
        if (!streamingEl) streamingEl = add(el("li", "msg", ""));
        streamingEl.textContent += e.text;
      } else add(el("li", "msg", e.text));
      break;
    case "thinking":
      add(el("li", "thinking", short(e.text, 400)));
      break;
    case "tool_call": {
      const row = add(stepRow(e));
      pendingSteps.set(e.id ?? `anon-${stepCount}`, row);
      stepCount++;
      els.steps.hidden = false;
      els.steps.textContent = `${stepCount} step${stepCount === 1 ? "" : "s"}`;
      break;
    }
    case "tool_result":
      finishStep(e);
      break;
    case "log":
      if (!(e.level === "info" && /starting in/.test(e.text))) add(el("li", `sys ${e.level}`, e.text));
      break;
    case "done": {
      for (const row of pendingSteps.values()) row.classList.replace("pending", "bad");
      pendingSteps.clear();
      const box = el("li", `done ${e.ok ? "ok" : "bad"}`);
      box.append(el("div", "head", e.ok ? "Done" : "Didn't finish"));
      // No cost line: on a subscription the CLI's "cost" is notional, not a charge.
      if (!e.ok && e.summary) box.append(el("div", "body", e.summary));
      add(box);
      setStatus(e.ok ? "ok" : "bad", e.ok ? "Done" : "Failed");
      finishRun();
      break;
    }
  }
}

function onShot(runId, url) {
  if (runId !== (currentRun?.id ?? lastRunId)) return;
  els.view.querySelector(".view-empty")?.remove();
  els.shot.hidden = false;
  els.shot.src = url;
  els.shot.classList.remove("fresh");
  void els.shot.offsetWidth; // restart the flash animation
  els.shot.classList.add("fresh");
  els.viewCaption.hidden = false;
  els.viewCaption.textContent = `updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`;
}

function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

function finishRun() {
  lastRunId = currentRun?.id ?? lastRunId;
  currentRun = null;
  clearInterval(tick);
  els.stop.hidden = true;
  els.run.hidden = false;
  renderProviders();
}

async function run() {
  const prompt = els.prompt.value.trim();
  if (!prompt || currentRun || els.run.disabled) return;
  els.timeline.replaceChildren();
  pendingSteps.clear();
  stepCount = 0;
  els.steps.hidden = true;
  add(el("li", "task", prompt));
  setStatus("running", "Running");
  startedAt = Date.now();
  els.elapsed.hidden = false;
  els.elapsed.textContent = "0s";
  tick = setInterval(() => (els.elapsed.textContent = fmtElapsed(Date.now() - startedAt)), 1000);
  els.run.hidden = true;
  els.stop.hidden = false;
  currentRun = { id: null };
  try {
    const res = await window.bw.start({
      provider: selected,
      prompt,
      model: els.model.value.trim(),
      autopilot: els.autopilot.checked,
    });
    currentRun.id = res.id;
  } catch (err) {
    add(el("li", "sys error", String(err?.message ?? err)));
    setStatus("bad", "Failed");
    finishRun();
    return;
  }
  const queued = early;
  early = [];
  for (const [id, e] of queued) onEvent(id, e);
}

function emptyState() {
  const li = el("li", "empty");
  const glyph = el("div", "");
  glyph.append(icon("empty"));
  glyph.querySelector("svg").setAttribute("width", "28");
  glyph.querySelector("svg").setAttribute("height", "28");
  li.append(glyph, el("strong", "", "Nothing running"));
  li.append("Pick a sub on the left, tell it what to do, and watch it screenshot, click and type on this computer.");
  els.timeline.replaceChildren(li);
}

/* ---------- wiring ---------- */

for (const ex of EXAMPLES) {
  const c = el("button", "chip", ex);
  c.onclick = () => {
    els.prompt.value = ex;
    els.prompt.focus();
  };
  els.examples.append(c);
}

els.run.onclick = run;
els.stop.onclick = () => currentRun?.id && window.bw.stop(currentRun.id);
els.refresh.onclick = loadProviders;
els.prompt.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run();
});
window.bw.onEvent(onEvent);
window.bw.onShot(onShot);
window.bw.onPanic(() => add(el("li", "sys error", "Stopped by the panic shortcut.")));

(async () => {
  const info = await window.bw.info();
  const mac = info.platform === "darwin";
  const keys = info.stopShortcut.replace("CommandOrControl", mac ? "⌘" : "Ctrl").replace("Escape", "Esc").split("+");
  $("panic-keys").append(kbds(keys));
  $("run-shortcut").append(kbds([mac ? "⌘" : "Ctrl", "Enter"]));
  emptyState();
  await loadProviders();
})();
