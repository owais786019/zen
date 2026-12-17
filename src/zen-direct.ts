import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import templateV251 from "../assets/zen-template-v251.json" with { type: "json" };
import type { Serve } from "./serve.ts";

export interface ZenTemplate {
  system: string;
  tools: unknown[];
}

export interface ZenMessage {
  role: string;
  content: string;
  tool_call_id?: string;
  tool_calls?: unknown[];
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Test seam: a harness can substitute the upstream fetch without touching the
// network. Production always uses the global fetch.
let zenFetchOverride: typeof fetch | undefined;
export function setZenFetchImpl(fn: typeof fetch | undefined): void {
  zenFetchOverride = fn;
}

export function loadTemplate(path?: string): ZenTemplate {
  // v2.5.1 capture (matched prompt + 12 tools) is the gate-validated default.
  // It is imported so `bun build --compile` embeds it in the standalone binary.
  // ZEN_TEMPLATE_PATH can point at another capture (e.g. the legacy v2.4.0
  // assets/zen-template.json) for A/B testing.
  const chosen = path ?? process.env.ZEN_TEMPLATE_PATH;
  if (!chosen) return templateV251 as ZenTemplate;
  return JSON.parse(readFileSync(resolve(repoRoot, chosen), "utf8"));
}

let traceSeq = 0;

function traceIds(): { b3: string; traceparent: string } {
  const traceId = randomBytes(16).toString("hex");
  const spanId = randomBytes(8).toString("hex");
  const parent = randomBytes(8).toString("hex");
  return {
    // W3C b3 multi header: traceId-spanId-1-parentId (matches the real CLI capture).
    b3: `${traceId}-${spanId}-1-${parent}`,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
}

// Project id mirrors OpenCode's Project.resolve derivation for a one-off
// workspace: sha1("directory:<path>"). Never send the literal `global` — the
// free gate rejects it (live bisection in 9router PR #2178).
const PROJECT_HASH = process.env.ZEN_PROJECT_HASH
  ?? createHash("sha1").update(`directory:${process.cwd()}`).digest("hex");

export function cloneHeaders(sessionId: string, orgId?: string): Record<string, string> {
  const trace = traceIds();
  const headers: Record<string, string> = {
    Authorization: "Bearer public",
    "user-agent": process.env.ZEN_UA ?? "opencode/latest/2.5.1/cli",
    "x-opencode-client": "cli",
    // Gate 2: `x-opencode-session` is the load-bearing header; sending both
    // names is safe, but `-id` alone returns 403.
    "x-opencode-session": sessionId,
    "x-opencode-session-id": sessionId,
    "x-session-affinity": sessionId,
    "x-session-id": sessionId,
    "x-opencode-project": PROJECT_HASH,
    "TypeSafe-Danger-Zone-Images": "true",
    "Content-Type": "application/json",
    Accept: "*/*",
    b3: trace.b3,
    traceparent: trace.traceparent,
  };
  if (orgId) headers["x-opencode-org-id"] = orgId;
  return headers;
}

export function buildZenBody(
  template: ZenTemplate,
  messages: ZenMessage[],
  sessionId: string,
  options?: { maxTokens?: number; tools?: unknown[]; model?: string },
): object {
  // The session id belongs in headers only; the body carries no identity.
  void sessionId;
  // Gate 3 requires a tool named exactly `read`. ONLY send the captured v2.5.1
  // CLI tool set — the gate validates the exact body shape. Merging caller tools
  // (e.g. Claude Code's 14 tools) produces a mixed 24-tool body that does NOT
  // match the real CLI shape and is refused with FreeUsageLimitError 429.
  // Caller tool intent is still honored: returned Zen tool calls are mapped back
  // to the caller's Anthropic tool names in zenToolUseToAnthropic().
  void options?.tools; // intentionally ignored upstream
  const tools: unknown[] = template.tools;
  return {
    model: options?.model || "hy4-flash-free",
    messages: [{ role: "system", content: template.system }, ...messages],
    tools,
    stream: true,
    stream_options: { include_usage: true },
    max_completion_tokens: options?.maxTokens ?? 256,
  };
}

export async function callZen(input: {
  template: ZenTemplate;
  messages: ZenMessage[];
  sessionId: string;
  fetchImpl?: typeof fetch;
  orgId?: string;
  tools?: unknown[];
  maxTokens?: number;
  model?: string;
  signal?: AbortSignal;
}): Promise<Response> {
  const fetchImpl = input.fetchImpl ?? zenFetchOverride ?? fetch;
  const headers = cloneHeaders(input.sessionId, input.orgId);
  const body = JSON.stringify(buildZenBody(input.template, input.messages, input.sessionId, {
    tools: input.tools,
    maxTokens: input.maxTokens,
    model: input.model,
  }));
  return fetchImpl("https://opencode.ai/inference/openai/v1/chat/completions", {
    method: "POST",
    signal: input.signal,
    headers,
    body,
  });
}
