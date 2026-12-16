import type { ComputerBackend } from "./backend";

/** Map friendly key names ("ctrl", "enter", "pagedown", "a", "5") to nut-js Key names. */
const ALIASES: Record<string, string> = {
  ctrl: "LeftControl", control: "LeftControl",
  alt: "LeftAlt", option: "LeftAlt", opt: "LeftAlt",
  shift: "LeftShift",
  cmd: "LeftCmd", command: "LeftCmd", meta: "LeftMeta", super: "LeftSuper", win: "LeftWin", windows: "LeftWin",
  enter: "Enter", return: "Return",
  esc: "Escape", escape: "Escape",
  tab: "Tab", space: "Space", backspace: "Backspace", delete: "Delete", del: "Delete", insert: "Insert",
  up: "Up", down: "Down", left: "Left", right: "Right",
  home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", pgup: "PageUp", pgdn: "PageDown",
  capslock: "CapsLock", printscreen: "Print", menu: "Menu",
  minus: "Minus", "-": "Minus", equal: "Equal", "=": "Equal", plus: "Equal",
  comma: "Comma", ",": "Comma", period: "Period", ".": "Period", slash: "Slash", "/": "Slash",
  backslash: "Backslash", "\\": "Backslash", semicolon: "Semicolon", ";": "Semicolon",
  quote: "Quote", "'": "Quote", grave: "Grave", "`": "Grave", "[": "LeftBracket", "]": "RightBracket",
};

export function toNutKeyName(name: string): string {
  const k = name.trim().toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  if (/^[a-z]$/.test(k)) return k.toUpperCase();
  if (/^[0-9]$/.test(k)) return `Num${k}`;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(k)) return k.toUpperCase();
  throw new Error(`Unknown key "${name}"`);
}

/**
 * Real backend on top of nut.js (prebuilt native bindings for Windows, macOS, Linux/X11).
 * Loaded lazily so tests and the fake backend never need the native module.
 */
export async function createNutBackend(): Promise<ComputerBackend> {
  const nut = await import("@nut-tree-fork/nut-js");
  const { mouse, keyboard, screen, Button, Key, Point, straightTo } = nut;
  mouse.config.autoDelayMs = 30;
  mouse.config.mouseSpeed = 3000;
  keyboard.config.autoDelayMs = 8;

  const key = (n: string) => (Key as any)[toNutKeyName(n)] as number;
  const btn = (b: string) => (b === "right" ? Button.RIGHT : b === "middle" ? Button.MIDDLE : Button.LEFT);

  return {
    async screenSize() {
      return { width: await screen.width(), height: await screen.height() };
    },
    async capture() {
      const img = await (await screen.grab()).toRGB(); // RGBA byte order
      return { width: img.width, height: img.height, rgba: Buffer.from(img.data) };
    },
    async cursor() {
      const p = await mouse.getPosition();
      return { x: p.x, y: p.y };
    },
    async move(x, y) {
      await mouse.setPosition(new Point(x, y));
    },
    async click(x, y, button, count) {
      await mouse.setPosition(new Point(x, y));
      for (let i = 0; i < count; i++) await mouse.click(btn(button));
    },
    async drag(fx, fy, tx, ty) {
      await mouse.setPosition(new Point(fx, fy));
      await mouse.pressButton(Button.LEFT);
      await mouse.move(straightTo(new Point(tx, ty)));
      await mouse.releaseButton(Button.LEFT);
    },
    async scroll(direction, amount) {
      const fn = { up: mouse.scrollUp, down: mouse.scrollDown, left: mouse.scrollLeft, right: mouse.scrollRight }[direction];
      await fn.call(mouse, amount);
    },
    async type(text) {
      await keyboard.type(text);
    },
    async keys(combo) {
      const codes = combo.map(key);
      try {
        await keyboard.pressKey(...codes);
        await keyboard.releaseKey(...[...codes].reverse());
      } catch {
        // Some chords (macOS cmd+space) make nut.js reject the combined call with
        // "Invalid key flag specified". Hold each key in turn instead.
        for (const c of codes) await keyboard.pressKey(c);
        for (const c of [...codes].reverse()) await keyboard.releaseKey(c);
      }
    },
  };
}
