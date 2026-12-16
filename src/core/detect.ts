import type { ProviderStatus } from "../shared/events";
import { providers } from "../providers";
import { spawnCli } from "./spawn";

function version(binary: string, timeoutMs = 15000): Promise<string | undefined> {
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = (v?: string) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    let child;
    try {
      child = spawnCli(binary, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      return done(undefined);
    }
    const timer = setTimeout(() => {
      child.kill();
      done(undefined);
    }, timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => done(undefined));
    child.on("close", (code) => {
      clearTimeout(timer);
      done(code === 0 ? out.trim().split("\n")[0] || "installed" : undefined);
    });
  });
}

/** Which subscription CLIs are installed on this machine. Login state is checked on first run. */
export async function detectProviders(): Promise<ProviderStatus[]> {
  return Promise.all(
    Object.values(providers).map(async (p) => {
      const v = await version(p.binary);
      return {
        id: p.id,
        name: p.name,
        subscription: p.subscription,
        binary: p.binary,
        installed: v !== undefined,
        version: v,
        installHint: p.installHint,
        loginHint: p.loginHint,
      };
    }),
  );
}
