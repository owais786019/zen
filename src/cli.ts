#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { fromEnv, type Config } from "./config.ts";
import { startServer, type StartedServer } from "./server.ts";

const DEFAULT_URL = "http://127.0.0.1:8080";

// Reuse the Zen key already stored for Claude Code when OPENCODE_API_KEY is not
// exported. Only accept oc_sk_ keys; never log the key.
function withLocalKey(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.OPENCODE_API_KEY) return env;
  const home = env.HOME ?? (env === process.env ? homedir() : undefined);
  if (!home) return env;
  try {
    const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")) as {
      env?: Record<string, string>;
    };
    const key = settings.env?.ANTHROPIC_API_KEY ?? settings.env?.ANTHROPIC_AUTH_TOKEN;
    if (key && key !== "local" && key !== "public" && key.startsWith("oc_sk_")) {
      return { ...env, OPENCODE_API_KEY: key };
    }
  } catch {
    // No readable settings file; fall through to the required-key error.
  }
  return env;
}

export interface CliDeps {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  out?: (line: string) => void;
  err?: (line: string) => void;
  start?: (config: Config, log: (line: string) => void) => Promise<StartedServer>;
}

function version(): string {
  return String((pkg as { version?: string }).version ?? "0.0.0");
}

function usage(): string {
  return `zen — local gateway exposing OpenCode Zen models to OpenAI/Anthropic/Codex clients

Usage:
  zen <command> [options]

Commands:
  start [--bind host:port]                    Start the proxy server (default command)
  status [--url url]                          Check whether the proxy is healthy
  models [--url url]                          List free models from the proxy
  init [--url url] [--model id]               Print a Claude Code settings.json env snippet
  help                                        Show this help
  version                                     Show the version

Options:
  --url <url>       Proxy base URL (default: $ZEN_BRIDGE_URL or ${DEFAULT_URL})
  --bind <addr>     Loopback bind address for start (default: $BIND_ADDR or 127.0.0.1:8080)
  --enable-tools    Force tool loop on (default; same as ZEN_BRIDGE_ENABLE_TOOLS=1)
  --model <id>      Model id for init (default: big-pickle)
  -h, --help        Show help
  -v, --version     Show version

Environment:
  OPENCODE_API_KEY          Required for start (never commit or log it)
  ZEN_BRIDGE_ENABLE_TOOLS   Tool loop is on by default; set to 0 to disable`;
}

function parseArgs(argv: string[]): {
  positional: string[];
  options: Record<string, string | boolean>;
} {
  const positional: string[] = [];
  const options: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--enable-tools") options.enableTools = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version" || arg === "-v") options.version = true;
    else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (!["bind", "url", "base-url", "model"].includes(key)) {
        throw new Error(`unknown option: --${key}`);
      }
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (!value || value.startsWith("--")) throw new Error(`option --${key} needs a value`);
      options[key] = value;
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

export async function runCli(argv: string[], deps: CliDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const out = deps.out ?? ((line: string) => console.log(line));
  const err = deps.err ?? ((line: string) => console.error(line));
  const fetchImpl = deps.fetch ?? fetch;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    err(error instanceof Error ? error.message : String(error));
    return 1;
  }
  const { positional, options } = parsed;
  const command = positional[0] ?? "start";
  if (options.help || command === "help") {
    out(usage());
    return 0;
  }
  if (options.version || command === "version") {
    out(version());
    return 0;
  }
  const baseUrl = String(options.url ?? options["base-url"] ?? env.ZEN_BRIDGE_URL ?? DEFAULT_URL).replace(/\/+$/, "");

  if (command === "start") {
    const bind = typeof options.bind === "string" ? options.bind : (env.BIND_ADDR ?? "127.0.0.1:8080");
    if (options.enableTools) process.env.ZEN_BRIDGE_ENABLE_TOOLS = "1";
    try {
      const healthUrl = `http://${bind}/health`;
      try {
        const health = await fetchImpl(healthUrl, { signal: AbortSignal.timeout(1500) });
        if (health.ok) {
          out(`zen already running at http://${bind}`);
          return 0;
        }
      } catch {
        // Not running yet; start it below.
      }
      const config = fromEnv(withLocalKey(bind ? { ...env, BIND_ADDR: bind } : env));
      const starter = deps.start ?? startServer;
      const started = await starter(config, out);
      if (!deps.start) {
        const stop = (): void => {
          started.server.close();
          started.serve.close();
          process.exit(0);
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      }
      return 0;
    } catch (error) {
      err(error instanceof Error ? error.message : String(error));
      return 1;
    }
  }

  if (command === "status") {
    try {
      const response = await fetchImpl(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        err(`zen unhealthy at ${baseUrl} (HTTP ${response.status})`);
        return 1;
      }
      out(`zen is healthy at ${baseUrl}`);
      return 0;
    } catch {
      err(`zen is not reachable at ${baseUrl} (start it with: zen start)`);
      return 1;
    }
  }

  if (command === "models") {
    try {
      const response = await fetchImpl(`${baseUrl}/v1/models`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        err(`could not fetch models from ${baseUrl} (HTTP ${response.status})`);
        return 1;
      }
      const body = (await response.json()) as { data?: { id?: string }[] };
      const models = (body.data ?? []).map((model) => model.id).filter((id): id is string => Boolean(id));
      if (models.length === 0) {
        out("No models returned");
        return 0;
      }
      for (const id of models) out(id);
      return 0;
    } catch {
      err(`zen is not reachable at ${baseUrl} (start it with: zen start)`);
      return 1;
    }
  }

  if (command === "init") {
    const model = String(options.model ?? "big-pickle");
    const settings = {
      env: {
        ANTHROPIC_BASE_URL: baseUrl,
        ANTHROPIC_API_KEY: "local",
        ANTHROPIC_MODEL: model,
        ANTHROPIC_DEFAULT_OPUS_MODEL: model,
        ANTHROPIC_DEFAULT_SONNET_MODEL: model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
        CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT: "1",
      },
    };
    out(JSON.stringify(settings, null, 2));
    return 0;
  }

  err(`unknown command: ${command}\n\n${usage()}`);
  return 1;
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}
