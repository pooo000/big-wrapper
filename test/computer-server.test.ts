import { describe, expect, it, beforeEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { FakeBackend } from "../src/computer/backend";
import { createComputerServer } from "../src/computer/server";
import { COMPUTER_TOOLS } from "../src/shared/tools";

async function connect(backend: FakeBackend) {
  const server = createComputerServer(backend, { maxShotSide: 1366, log: () => {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("computer MCP server", () => {
  let backend: FakeBackend;
  let client: Client;
  beforeEach(async () => {
    backend = new FakeBackend(1920, 1080);
    backend.pos = { x: 500, y: 500 };
    client = await connect(backend);
  });

  it("lists the computer tools", async () => {
    const { tools } = await client.listTools();
    // Adapters pre-approve tools by this list, so it must match exactly.
    expect(tools.map((t) => t.name).sort()).toEqual([...COMPUTER_TOOLS].sort());
  });

  it("returns a downscaled jpeg screenshot", async () => {
    const res: any = await client.callTool({ name: "screenshot", arguments: {} });
    expect(res.content[0].type).toBe("image");
    expect(res.content[0].mimeType).toBe("image/jpeg");
    expect(res.content[1].text).toBe("Screenshot is 1366x768.");
  });

  it("maps screenshot coords to real screen coords", async () => {
    await client.callTool({ name: "click", arguments: { x: 683, y: 384 } });
    expect(backend.calls.at(-1)).toEqual(["click", 960, 540, "left", 1]);
  });

  it("double clicks and right clicks", async () => {
    await client.callTool({ name: "click", arguments: { x: 10, y: 10, clicks: 2, button: "right" } });
    expect(backend.calls.at(-1)?.slice(3)).toEqual(["right", 2]);
  });

  it("rejects coords outside the screenshot", async () => {
    const res: any = await client.callTool({ name: "click", arguments: { x: 5000, y: 10 } });
    expect(res.isError).toBe(true);
    expect(backend.calls).toEqual([]);
  });

  it("presses key chords and rejects unknown keys before pressing anything", async () => {
    await client.callTool({ name: "key", arguments: { keys: "ctrl+shift+t" } });
    expect(backend.calls.at(-1)).toEqual(["keys", "ctrl", "shift", "t"]);
    const bad: any = await client.callTool({ name: "key", arguments: { keys: "ctrl+banana" } });
    expect(bad.isError).toBe(true);
    expect(backend.calls.length).toBe(1);
  });

  it("types text", async () => {
    await client.callTool({ name: "type", arguments: { text: "hello" } });
    expect(backend.calls.at(-1)).toEqual(["type", "hello"]);
  });

  it("refuses every action while the failsafe corner is hit", async () => {
    backend.pos = { x: 0, y: 0 };
    const res: any = await client.callTool({ name: "type", arguments: { text: "nope" } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/Failsafe/);
    expect(backend.calls).toEqual([]);
  });
});
