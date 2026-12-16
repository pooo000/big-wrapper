/**
 * The thing that actually touches the screen, mouse and keyboard.
 * Coordinates here are in *logical* screen pixels (what the OS mouse uses).
 */
export interface ComputerBackend {
  screenSize(): Promise<{ width: number; height: number }>;
  /** Full-screen capture as raw RGBA, at whatever resolution the OS gives (may be HiDPI). */
  capture(): Promise<{ width: number; height: number; rgba: Buffer }>;
  cursor(): Promise<{ x: number; y: number }>;
  move(x: number, y: number): Promise<void>;
  click(x: number, y: number, button: "left" | "right" | "middle", count: number): Promise<void>;
  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void>;
  scroll(direction: "up" | "down" | "left" | "right", amount: number): Promise<void>;
  type(text: string): Promise<void>;
  /** e.g. ["ctrl","shift","t"] pressed together. */
  keys(combo: string[]): Promise<void>;
}

/** Records every call; used in tests and with BW_BACKEND=fake for safe dry runs. */
export class FakeBackend implements ComputerBackend {
  calls: Array<[string, ...unknown[]]> = [];
  pos: { x: number; y: number };
  constructor(public width = 1920, public height = 1080) {
    this.pos = { x: width / 2, y: height / 2 }; // not (0,0): that's the failsafe corner
  }
  async screenSize() {
    return { width: this.width, height: this.height };
  }
  async capture() {
    // 2x "HiDPI" capture so scaling logic gets exercised.
    const w = this.width * 2, h = this.height * 2;
    const rgba = Buffer.alloc(w * h * 4, 0x80);
    return { width: w, height: h, rgba };
  }
  async cursor() {
    return { ...this.pos };
  }
  async move(x: number, y: number) {
    this.pos = { x, y };
    this.calls.push(["move", x, y]);
  }
  async click(x: number, y: number, button: string, count: number) {
    this.pos = { x, y };
    this.calls.push(["click", x, y, button, count]);
  }
  async drag(a: number, b: number, c: number, d: number) {
    this.pos = { x: c, y: d };
    this.calls.push(["drag", a, b, c, d]);
  }
  async scroll(direction: string, amount: number) {
    this.calls.push(["scroll", direction, amount]);
  }
  async type(text: string) {
    this.calls.push(["type", text]);
  }
  async keys(combo: string[]) {
    this.calls.push(["keys", ...combo]);
  }
}
