import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ServeError, type Serve } from "./serve.ts";
import type { Config } from "./config.ts";
import {
  catalogModels,
  errorResponse,
  modelRef,
  parseRequest,
  sseFrames,
  zenFreeModels,
  type ApiError,
  type ApiErrorKind,
} from "./openai.ts";
import { PAGE_CATALOG_NOTICE, renderModelsPage } from "./page.ts";
import { complete, createSession } from "./upstream.ts";
import {
  anthropicMessages,
  anthropicResponse,
  anthropicStreamFrames,
  anthropicToolMessages,
  anthropicToolResponse,
  anthropicToolStreamFrames,
  anthropicToolsToZen,
  mapAnthropicModel,
  parseAnthropicRequest,
  requestUsesTools,
  zenToolUseToAnthropic,
  type AnthropicRequest,
  type AnthropicToolUse,
} from "./anthropic.ts";
import { BadRequestError } from "./openai.ts";
import {
  parseResponsesRequest,
  responsesMessages,
  responsesResponse,
  responsesStreamFrames,
  responsesToolResponse,
} from "./responses.ts";
import { callZen, loadTemplate, type ZenMessage, type ZenTemplate } from "./zen-direct.ts";
import { mapHarnessCallToZen, parseZenStream } from "./zen-tools.ts";

function send(res: ServerResponse, status: number, body: object | string, contentType = "application/json"): void {
  res.writeHead(status, { "content-type": contentType });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function fetchCatalog(): Promise<Response> {
  const modelsUrl = process.env.ZEN_MODELS_URL ?? "https://opencode.ai/inference/v1/models";
  return fetch(modelsUrl, { signal: AbortSignal.timeout(10_000) });
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString());
}

function asApiError(error: unknown): ApiError {
  if (typeof error === "object" && error !== null && "kind" in error) return error as ApiError;
  if (error instanceof ServeError) {
    const kind: ApiErrorKind =
      error.status === 401
        ? "Unauthorized"
        : error.status === 403 || error.status === 429
          ? "FreeLimit"
          : "Upstream";
    return { kind, message: "" };
  }
  return { kind: "Upstream", message: "" };
}

function anthropicToolError(error: unknown): { status: number; type: string; message: string } {
  const message = error instanceof Error ? error.message : "";
  const match = /status (\d{3})/.exec(message);
  const kind = typeof error === "object" && error !== null && "kind" in error ? (error as { kind?: string }).kind : undefined;
  const status = match ? Number(match[1]) : error instanceof ServeError ? error.status : undefined;
  if (status === 429 || status === 403 || kind === "FreeLimit") {
    return { status: 429, type: "rate_limit_error", message: "Free model rate limit reached" };
  }
  if (status === 401 || kind === "Unauthorized") {
    return { status: 401, type: "authentication_error", message: "OpenCode authentication failed" };
  }
  if (status === 400 || kind === "BadRequest") {
    return { status: 400, type: "invalid_request_error", message: "Invalid tool request" };
  }
  return { status: 502, type: "api_error", message: "OpenCode serve request failed" };
}

let zenTemplate: ZenTemplate | undefined;
let zenSessionId: string | undefined;

const ZEN_ORG_ID = process.env.ZEN_ORG_ID ?? "wrk_01M0PSG1XXW6ZABCNMDSTKBNP1";

function unwrapCallId(id: string): string {
  return id.startsWith("zen_") ? id.slice(4) : id;
}

// Single direct-Zen round trip shared by the Anthropic and Responses tool
// paths. Enforces the same timeout as complete() and carries the upstream
// status in errors so 401/403/429/5xx stay distinguishable.
async function zenRound(
  serve: Serve,
  model: string,
  messages: ZenMessage[],
  tools?: unknown[],
  maxTokens?: number,
): Promise<{ text: string; calls: ReturnType<typeof parseZenStream>["calls"] }> {
  zenTemplate ??= loadTemplate();
  const modelId = modelRef(model).id;
  zenSessionId ??= await createSession(serve, modelId);
  const rawTimeout = Number(process.env.ZEN_BRIDGE_TIMEOUT_MS ?? 120_000);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 120_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstream = await callZen({
      template: zenTemplate,
      messages: wireMessages(messages),
      sessionId: zenSessionId,
      orgId: ZEN_ORG_ID,
      tools,
      maxTokens,
      model: modelId,
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const body = (await upstream.text().catch(() => "")).slice(0, 200);
      throw new Error(`zen upstream failed (status ${upstream.status})${body ? `: ${body}` : ""}`);
    }
    return parseZenStream(await upstream.text());
  } finally {
    clearTimeout(timer);
  }
}

// Anthropic tool path: one direct-Zen round trip, mapped to Anthropic blocks.
async function anthropicToolLoop(
  serve: Serve,
  request: AnthropicRequest,
  model: string,
): Promise<{ text: string; tools: AnthropicToolUse[] }> {
  const { text, calls } = await zenRound(
    serve,
    model,
    anthropicToolMessages(request),
    request.tools ? anthropicToolsToZen(request.tools) : undefined,
    request.max_tokens,
  );
  return { text, tools: calls.map(zenToolUseToAnthropic) };
}

function parseToolArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return (raw as Record<string, unknown>) ?? {};
}

function wireMessages(messages: ZenMessage[]): ZenMessage[] {
  return messages.map((message) => {
    const toolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((item) => {
          const call = item as Record<string, unknown>;
          const fn = call.function as Record<string, unknown> | undefined;
          const mapped = mapHarnessCallToZen(
            typeof fn?.name === "string" ? fn.name : "",
            parseToolArgs(fn?.arguments),
          );
          return {
            ...call,
            ...(typeof call.id === "string" ? { id: unwrapCallId(call.id) } : {}),
            function: {
              name: mapped.name,
              arguments: JSON.stringify(mapped.arguments),
            },
          };
        })
      : undefined;
    return {
      ...message,
      ...(message.tool_call_id ? { tool_call_id: unwrapCallId(message.tool_call_id) } : {}),
      ...(toolCalls ? { tool_calls: toolCalls } : {}),
    };
  });
}

export function createApiServer(serve: Serve, config: Config): Server {
  return createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "GET" && path === "/") {
        const baseUrl = `http://${config.bindAddr}/v1`;
        try {
          const response = await fetchCatalog();
          if (!response.ok) {
            return send(res, 502, renderModelsPage([], baseUrl, PAGE_CATALOG_NOTICE), "text/html; charset=utf-8");
          }
          send(res, 200, renderModelsPage(catalogModels(await response.json()), baseUrl), "text/html; charset=utf-8");
        } catch (error) {
          console.error("GET / catalog failed:", error);
          send(res, 502, renderModelsPage([], baseUrl, PAGE_CATALOG_NOTICE), "text/html; charset=utf-8");
        }
        return;
      }
      if (req.method === "GET" && path === "/health") {
        send(res, 200, { status: "ok" });
        return;
      }
      if (req.method === "GET" && path === "/v1/models") {
        const response = await fetchCatalog();
        if (!response.ok) return send(res, 502, { error: { message: "model catalog unavailable", type: "zen_bridge_error" } });
        send(res, 200, { object: "list", data: zenFreeModels(await response.json()) });
        return;
      }
      if (req.method === "POST" && path === "/v1/chat/completions") {
        let request: import("./openai.ts").ChatRequest;
        try {
          request = parseRequest(await readBody(req));
          modelRef(request.model);
        } catch (error) {
          const message = error instanceof BadRequestError ? error.message : "Invalid request";
          if (!(error instanceof BadRequestError)) console.error("chat request rejected:", error);
          return send(res, 400, { error: { message, type: "zen_bridge_error" } });
        }
        const response = await complete(serve, request);
        if (request.stream) {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          for (const frame of sseFrames([response.choices[0]?.message.content ?? ""])) res.write(frame);
          res.end();
          return;
        }
        send(res, 200, response);
        return;
      }
      if (req.method === "POST" && path === "/v1/messages/count_tokens") {
        try {
          const raw = await readBody(req);
          if (typeof raw !== "object" || raw === null) throw new BadRequestError("request body must be an object");
          // Rough Claude-compatible estimate; input_tokens only needs to be plausible.
          const inputTokens = Math.ceil(JSON.stringify(raw).length / 4);
          send(res, 200, { input_tokens: inputTokens });
        } catch {
          send(res, 400, {
            type: "error",
            error: { type: "invalid_request_error", message: "Invalid request" },
          });
        }
        return;
      }
      if (req.method === "POST" && path === "/v1/messages") {
        let request: AnthropicRequest;
        let model: string;
        try {
          request = parseAnthropicRequest(await readBody(req));
          model = mapAnthropicModel(request.model);
        } catch (error) {
          const message = error instanceof BadRequestError ? error.message : "Invalid request";
          return send(res, 400, { type: "error", error: { type: "invalid_request_error", message } });
        }
        // Backward compatibility: without the opt-in flag, tool requests keep
        // the legacy static 400 instead of silently dropping tool intent.
        const toolsEnabled = process.env.ZEN_BRIDGE_ENABLE_TOOLS !== "0" && requestUsesTools(request);
        if (requestUsesTools(request) && !toolsEnabled) {
          return send(res, 400, {
            type: "error",
            error: { type: "invalid_request_error", message: "zen-bridge supports text-only Anthropic messages" },
          });
        }
        try {
          let text: string;
          let tools: AnthropicToolUse[] = [];
          if (toolsEnabled) {
            const loop = await anthropicToolLoop(serve, request, model);
            text = loop.text;
            tools = loop.tools;
          } else {
            const response = await complete(serve, { model, messages: anthropicMessages(request) });
            text = response.choices[0]?.message.content ?? "";
          }
          if (request.stream) {
            const frames = tools.length > 0
              ? anthropicToolStreamFrames(text, tools, model)
              : anthropicStreamFrames(text, model);
            res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
            for (const frame of frames) res.write(frame);
            res.end();
            return;
          }
          send(res, 200, tools.length > 0
            ? anthropicToolResponse(text, tools, model)
            : anthropicResponse(text, model));
        } catch (error) {
          // Log the cause (may be a template/session/upstream/parse failure);
          // never echo upstream text back to the caller.
          console.error("/v1/messages failed:", error);
          if (toolsEnabled) {
            const mapped = anthropicToolError(error);
            send(res, mapped.status, {
              type: "error",
              error: { type: mapped.type, message: mapped.message },
            });
            return;
          }
          send(res, 502, {
            type: "error",
            error: { type: "api_error", message: "OpenCode serve request failed" },
          });
        }
        return;
      }
      if (req.method === "POST" && path === "/v1/responses") {
        let request: import("./responses.ts").ResponsesRequest;
        try {
          request = parseResponsesRequest(await readBody(req));
          modelRef(request.model);
        } catch (error) {
          const message = error instanceof BadRequestError ? error.message : "Invalid request";
          return send(res, 400, { error: { message, type: "invalid_request_error" } });
        }
        try {
          if (process.env.ZEN_BRIDGE_ENABLE_TOOLS !== "0" && (request.tools?.length ?? 0) > 0) {
            const { text, calls } = await zenRound(serve, request.model, responsesMessages(request));
            if (calls.length > 0) {
              const response = responsesToolResponse(text, calls, request.model);
              if (request.stream) {
                res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
                res.write(`event: response.completed\ndata: ${JSON.stringify(response)}\n\n`);
                res.end();
              } else {
                send(res, 200, response);
              }
              return;
            }
            if (request.stream) {
              res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
              for (const frame of responsesStreamFrames(text, request.model)) res.write(frame);
              res.end();
              return;
            }
            send(res, 200, responsesResponse(text, request.model));
            return;
          }
          const response = await complete(serve, {
            model: request.model,
            messages: responsesMessages(request),
          });
          const text = response.choices[0]?.message.content ?? "";
          if (request.stream) {
            res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
            for (const frame of responsesStreamFrames(text, request.model)) res.write(frame);
            res.end();
            return;
          }
          send(res, 200, responsesResponse(text, request.model));
        } catch (error) {
          console.error("/v1/responses failed:", error);
          send(res, 502, {
            error: { message: "OpenCode serve request failed", type: "server_error" },
          });
        }
        return;
      }
      send(res, 404, { error: { message: "not found" } });
    } catch (error) {
      const response = errorResponse(asApiError(error));
      send(res, response.status, response.body);
    }
  });
}
