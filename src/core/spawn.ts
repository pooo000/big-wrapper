import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

/**
 * Quote one argument for cmd.exe. npm-installed CLIs are .cmd shims on Windows,
 * and Node refuses to spawn .cmd files without a shell.
 */
export function quoteForCmd(arg: string): string {
  if (/^[\w.\-\/\\:=@]+$/.test(arg)) return arg;
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`.replace(/[()%!^"<>&|]/g, "^$&");
}

/** Spawn a CLI by name the same way on every OS. */
export function spawnCli(command: string, args: string[], opts: SpawnOptions): ChildProcess {
  if (process.platform === "win32") {
    const line = [command, ...args].map(quoteForCmd).join(" ");
    return spawn(line, [], { ...opts, shell: true, windowsHide: true });
  }
  // Own process group so stop() can kill the CLI *and* the MCP server it started.
  return spawn(command, args, { ...opts, detached: true });
}

export function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
    }, 3000).unref();
  }
}
