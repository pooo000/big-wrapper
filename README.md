# big wrapper

Use the AI subscriptions you already pay for to control your computer.

Pick Claude, ChatGPT (Codex), Gemini or Qwen, type a task, and that model
screenshots your screen, clicks, types and presses keys until it's done.

![big wrapper running a task](docs/screenshot.jpg)

## How it works (and why your account won't get banned)

Computer use is sold as a pay-per-token API feature everywhere. Subscriptions
only cover each company's own apps, including their official coding CLIs. So
big wrapper never touches your login tokens. Instead it:

1. Runs the **official CLI you're already signed into** (Claude Code, Codex CLI,
   Gemini CLI, Qwen Code) in headless mode.
2. Hands that CLI a local MCP server, `bw-computer`, with tools to see and drive
   the screen: `screenshot`, `click`, `move`, `drag`, `scroll`, `type`, `key`,
   `open`, `wait`, `cursor_position`.
3. Reads the CLI's JSON event stream and shows it in one unified activity log.

```
 big wrapper UI ──spawns──▶ claude / codex / gemini / qwen  (your sub, your login)
                                   │ MCP (stdio)
                                   ▼
                             bw-computer ──▶ screen, mouse, keyboard (nut.js)
```

Nothing is written to your CLI configs. Each run gets a scratch folder in
`~/.big-wrapper/runs/` holding a per-run MCP config (Claude/Qwen use
`--mcp-config`, Gemini uses project-scoped `.gemini/settings.json` in that
folder, Codex gets inline `-c mcp_servers.pc.*` overrides).

## Does every model actually control the PC?

Yes, checked with `scripts/verify-providers.mjs`. It runs each **real** CLI
(Claude Code 2.1.348, Codex 0.177.4, Gemini CLI 0.73.0, Qwen Code 0.30.3) on a
virtual screen with a scripted stand-in model, and checks that a terminal really
receives the typed text:

| CLI | Gets the pc tools | Screenshot reaches the model | Clicked + typed for real |
| --- | --- | --- | --- |
| Claude Code | ✅ | ✅ | ✅ |
| Codex CLI | ✅ | ✅ | ✅ |
| Gemini CLI | ✅ | ✅ | ✅ |
| Qwen Code | ✅ | ✅ with a vision model | ✅ |

The stand-in model doesn't test how *smart* each real model is at clicking the
right thing, only that the whole pipe works. **Qwen:** pick a vision model (for
example `qwen3.6-plus`) in the Model box; Qwen's text-only coding models can't
see screenshots.

| Sub | CLI | Install | Sign in |
| --- | --- | --- | --- |
| Claude Pro / Max | Claude Code | `npm i -g @anthropic-ai/claude-code` | run `claude`, pick Claude account |
| ChatGPT Plus / Pro | Codex CLI | `npm i -g @openai/codex` | `codex login` → Sign in with ChatGPT |
| Google AI Pro / Ultra | Gemini CLI | `npm i -g @google/gemini-cli` | run `gemini` → Sign in with Google |
| Qwen | Qwen Code | `npm i -g @qwen-code/qwen-code` | run `qwen` → Qwen OAuth |

## Download

Grab the latest build from the **Releases** page:

- **Mac:** `big-wrapper-<version>-mac-arm64.dmg` (Apple Silicon) or `-mac-x64.dmg` (Intel).
  Open the dmg, drag big wrapper into Applications. It isn't notarized by Apple yet, so the
  first launch says it "can't be opened": right-click the app, pick **Open**, then **Open**
  again (or run `xattr -cr "/Applications/big wrapper.app"`).
- **Windows:** `big-wrapper-<version>-win-x64.exe`. SmartScreen may warn because it isn't
  code-signed: click **More info → Run anyway**.

You still need at least one sub CLI installed and signed in (table above). The app finds
them on your normal PATH.

## Build installers

```sh
npm run dist:mac   # on a Mac: release/*.dmg
npm run dist:win   # on Windows: release/*.exe
```

Pushing a tag like `v0.2.8` runs `.github/workflows/release.yml`, which builds both on
GitHub's Mac and Windows machines and attaches them to a Release.

## Run from source

Needs Node 20+ and at least one CLI above, signed in.

```sh
npm install
npm start            # builds and opens the desktop app
```

Terminal only:

```sh
npm run build
node dist/cli.js doctor                                   # which subs are ready
node dist/cli.js run --provider gemini "open the calculator and do 17% of 2340"
node dist/cli.js mcp-config                               # plug bw-computer into any other MCP client
```

macOS: grant your terminal / the app **Screen Recording** and **Accessibility**
in System Settings → Privacy & Security, or screenshots come back blank and
clicks do nothing. Linux needs X11 (Wayland sessions block synthetic input).

## Safety

- **Panic stop:** `Ctrl+Shift+Esc` (`⌘⇧Esc` on Mac) from anywhere kills the run,
  or slam the mouse into the **top-left corner**: every action is refused while
  it's there.
- By default only the computer tools are pre-approved. The CLI's own shell and
  file tools follow each CLI's normal rules. **Autopilot** lifts that (Claude
  `bypassPermissions`, Codex no sandbox, Gemini/Qwen `yolo`). Use with care.
- The agent is told not to enter passwords, pay, or send messages unless the
  task says so. That's a prompt, not a guarantee: watch it work.

## Credits

Provider logos come from [@lobehub/icons](https://github.com/lobehub/lobe-icons)
(MIT). Claude, OpenAI/ChatGPT, Gemini and Qwen logos are trademarks of their
owners and are only used to show which subscription a run uses. UI font is IBM Plex Sans / Plex Mono (SIL OFL 1.1, via Fontsource), bundled
so it looks the same on every machine.

## Dev

```sh
npm test                          # unit + runner tests (runner test needs npm run build first)
node scripts/e2e-xvfb.mjs         # Linux: real clicks/typing on a virtual display (Xvfb + xterm)
node scripts/verify-providers.mjs # Linux: each real CLI drives the screen via a scripted fake model
python scripts/render-logo.py build/logo-render.png  # re-render the logo in Blender (pip install bpy)
```

Layout: `src/computer/` MCP server and input backends, `src/providers/` one
adapter per CLI (launch plan + stream parser), `src/core/` runner and detection,
`src/app/` Electron shell, `src/cli.ts` terminal front end.

## Known gaps (v0.1)

- Not yet run on a real signed-in subscription (only API-style sign-in against
  the stand-in model). Subscription sign-in uses the same code path.
- Installers aren't code-signed/notarized yet (needs an Apple Developer ID and a Windows cert).
- Single monitor: screenshots cover the primary display.
- Some plans throttle heavy use; a long computer-use task burns through limits
  faster than chat, because every step sends a screenshot.
