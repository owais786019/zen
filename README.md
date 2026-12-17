# zen-bridge

**A local, loopback-only gateway that exposes OpenCode Zen models through OpenAI-, Anthropic-, and Codex-compatible endpoints — including full Claude Code tool calling.**

Zen-bridge lets Claude Code, OpenCode, and other harnesses talk to Zen's free models through one predictable local URL:

```
http://127.0.0.1:8080
```

It ships with a live local dashboard at `/` and zero npm dependencies.

> **Personal / local use.** OpenCode's free tier is intended for use from within OpenCode and is protected by a client-identity gate. This project is for personal local setups; you are responsible for complying with OpenCode's terms and quota limits.

---

## Highlights

- **OpenAI-compatible** — `POST /v1/chat/completions` with JSON or SSE streaming.
- **Anthropic-compatible** — `POST /v1/messages` with named SSE events, tool_use/tool_result blocks, `thinking` blocks, and `/v1/messages/count_tokens`.
- **Codex-compatible** — `POST /v1/responses` with tool calls.
- **Claude Code tool loop** — enabled by default (set `ZEN_BRIDGE_ENABLE_TOOLS=0` to disable); maps Zen tools (`shell`, `read`, `edit`, `write`, `subagent`, `question`, `skill`, …) to Claude Code tool names and schemas (`Bash`, `Read`, `Edit`, `Write`, `Agent`, `AskUserQuestion`, `Skill`, …) in both directions.
- **Local dashboard** — `GET /` lists every catalog model, marks free models, and provides copyable endpoint snippets.
- **Safe by default** — binds loopback only; API keys and credentials are never logged or returned in error bodies.

---

## Architecture

```text
Claude Code / Codex / OpenAI client
              │
              ▼
   zen-bridge (127.0.0.1:8080)
     ├── Text path ──────► opencode serve session API (real OpenCode process)
     └── Tool path ──────► OpenCode Zen inference endpoint directly,
                           using the captured v2.5.1 CLI request shape
                           (system preamble + 12 template tools), then
                           mapping returned tool calls back to the caller.
```

- **Text requests** are translated into `opencode serve` session prompts.
- **Tool requests** (enabled by default; set `ZEN_BRIDGE_ENABLE_TOOLS=0` to disable) use a direct streaming request to Zen with the exact client shape the free gate expects, preserving the model and `max_tokens` you send.
- The model catalog at `/` and `/v1/models` is read from upstream with no free-tier gate.

---

## Requirements

- The prebuilt `zen` binary embeds its own Bun runtime (required for the direct tool path: Bun's TLS fingerprint matches the CLI shape the free gate accepts). Running from source needs Bun >= 1.1.0.
- `opencode` v2 on `PATH` (or set `OPENCODE_BIN`), plus `OPENCODE_API_KEY`.
- No `npm install` needed — native TypeScript, zero dependencies.

---

## Quickstart

### Install

Prebuilt binary (Linux/macOS, x64/arm64):

```bash
curl -fsSL https://raw.githubusercontent.com/owais786019/zen/main/install.sh | bash
```

Installs `zen` to `~/.local/bin` (set `ZEN_INSTALL_DIR` to change it). Or install the Bun CLI globally from source (Bun required):

```bash
bun add -g github:owais786019/zen
# or from a local clone:
bun add -g .
```

### Run

Start the proxy (foreground; tools enabled by default):

```bash
zen start
```

`zen start` uses `OPENCODE_API_KEY` from your environment, or automatically reuses the `oc_sk_` key already in `~/.claude/settings.json`. If neither exists, set it first:

```bash
export OPENCODE_API_KEY=oc_sk_...
```

If a bridge is already healthy on the bind address, `zen start` reports it and exits instead of starting a second copy.

Or run it straight from a clone without installing:

```bash
bun src/cli.ts start          # or: bun src/main.ts
```

Open the local dashboard at **http://127.0.0.1:8080/**.

### CLI commands

```text
zen start [--bind host:port] [--enable-tools]   Start the proxy (default command)
zen status [--url url]                          Check a running proxy
zen models [--url url]                          List free models
zen init [--url url] [--model id]               Print a Claude Code settings snippet
zen help | version
```

Examples:

```bash
zen start --bind 127.0.0.1:8080
zen status
zen models
zen init --model big-pickle     # merge the printed "env" block into ~/.claude/settings.json
```

`zen init` prints a ready-to-paste JSON snippet; it does not edit your settings, so merging it keeps your existing keys and theme/model prefs. `zen-bridge` is kept as an alias of `zen`; `--enable-tools` forces the tool loop on (already the default). `--url` defaults to `$ZEN_BRIDGE_URL` or `http://127.0.0.1:8080`.

---

## Connect Claude Code

Add these environment variables to your Claude Code settings (`~/.claude/settings.json` → `env`) or shell:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8080",
    "ANTHROPIC_API_KEY": "local",
    "ANTHROPIC_MODEL": "big-pickle",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "big-pickle",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "big-pickle",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "big-pickle",
    "CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT": "1"
  }
}
```

Claude Code tool calls work by default; set `ZEN_BRIDGE_ENABLE_TOOLS=0` only to disable the tool loop.

---

## API Examples

### OpenAI chat completions

```bash
curl http://127.0.0.1:8080/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"hy4-flash-free","messages":[{"role":"user","content":"Say hi"}]}'
```

### Anthropic messages

```bash
curl http://127.0.0.1:8080/v1/messages \
  -H 'content-type: application/json' \
  -H 'anthropic-version: 2023-06-01' \
  -d '{"model":"big-pickle","max_tokens":1024,"messages":[{"role":"user","content":"Say hi"}]}'
```

### Health check

```bash
curl http://127.0.0.1:8080/health
# {"status":"ok"}
```

---

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Local dashboard with model catalog and copyable snippets |
| `GET` | `/health` | Liveness probe (`{"status":"ok"}`) |
| `GET` | `/v1/models` | Free catalog models (`cost.text.input.price === 0`) |
| `POST` | `/v1/chat/completions` | OpenAI chat completions (JSON or SSE) |
| `POST` | `/v1/messages` | Anthropic Messages API (JSON or named SSE; tool loop enabled by default) |
| `POST` | `/v1/messages/count_tokens` | Approximate input token count |
| `POST` | `/v1/responses` | Codex/OpenAI Responses-style endpoint |

---

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENCODE_API_KEY` | auto-loaded from `~/.claude/settings.json` if present; else **required** | Zen API key passed to OpenCode; never logged |
| `BIND_ADDR` | `127.0.0.1:8080` | Loopback listen address (only `127.0.0.1`/`localhost` allowed) |
| `ZEN_BRIDGE_ENABLE_TOOLS` | `1` (enabled) | Tool loop for `/v1/messages` and `/v1/responses`; set to `0` to disable |
| `OPENCODE_SERVE_URL` | unset | Reuse an existing `opencode serve` instead of spawning one |
| `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` | unset | Basic-auth password for an existing serve |
| `OPENCODE_BIN` | `opencode` | Path to the opencode binary |
| `ZEN_MODELS_URL` | `https://opencode.ai/inference/v1/models` | Upstream model catalog URL |
| `ZEN_BRIDGE_TIMEOUT_MS` | `120000` | Upstream timeout for tool requests |
| `ZEN_BRIDGE_MODEL` | unset | Target model used when a client sends an unknown `claude-*` model id |
| `ZEN_ORG_ID` | workspace id | Org header for the direct Zen tool request |
| `ZEN_PROJECT_HASH` | derived sha1 | Project header for the direct Zen request |
| `ZEN_UA` | `opencode/latest/2.5.1/cli` | Client user-agent for the direct Zen request |
| `ZEN_TEMPLATE_PATH` | `assets/zen-template-v251.json` | Captured system prompt + 12-tool template |

---

## Smoke check

```bash
zen status
curl http://127.0.0.1:8080/health
```

Build a standalone binary for your current platform with `bun run build` (`dist/zen`).

---

## Security Notes

- Listens on loopback only; refuses non-loopback `BIND_ADDR` values.
- API keys are read from the environment and never written to responses or logs.
- Error responses from upstream are sanitized before being returned to clients.
- Upstream model ids and the base URL are HTML-escaped in the local dashboard.
- Dashboard copy buttons degrade gracefully without the Clipboard API.

---

## Known Limits

- Streaming responses are buffered and emitted as SSE frames once generation completes.
- Free quota, region locks, and upstream model availability are controlled by Zen; exhaustion surfaces as HTTP `429`.
- Tool calling on `/v1/messages` is enabled by default; tool content is rejected with `400` only when `ZEN_BRIDGE_ENABLE_TOOLS=0`.
- The direct Zen tool path uses the captured v2.5.1 CLI request shape (12 template tools). Caller tools are mapped at the boundary rather than forwarded upstream, because the free gate validates the exact CLI body shape.
- Google wire formats are not supported.
- `opencode serve`'s internal `/api/...` surface is experimental and may change.
