import { ServeError, type Serve } from "./serve.ts";
import { parseEventLine } from "./event.ts";
import {
  chatResponse,
  flattenMessages,
  modelRef,
  type ApiError,
  type ApiErrorKind,
  BadRequestError,
  type ChatRequest,
  type ChatResponse,
} from "./openai.ts";

export async function createSession(serve: Serve, model: string): Promise<string> {
  const ref = modelRef(model);
  const created = await serve.postJson<unknown, { data: { id: string } }>("/api/session", { model: ref });
  return created.data.id;
}

function apiError(kind: ApiErrorKind): ApiError {
  return { kind, message: kind };
}

export async function collectDeltas(response: Response, sessionId: string): Promise<string[]> {
  const body = response.body;
  if (!body) return [];
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf("\n\n");
    while (index !== -1) {
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const line = frame.split("\n").find((part) => part.startsWith("data:"));
      if (line) {
        const kind = parseEventLine(line, sessionId);
        if (kind?.type === "delta") parts.push(kind.text);
        if (kind?.type === "done") {
          void reader.cancel();
          return parts;
        }
      }
      index = buffer.indexOf("\n\n");
    }
  }
  return parts;
}

export async function complete(serve: Serve, request: ChatRequest): Promise<ChatResponse> {
  let sessionId: string | undefined;
  try {
    const ref = modelRef(request.model);
    const created = await serve.postJson<unknown, { data: { id: string } }>("/api/session", { model: ref });
    sessionId = created.data.id;

    const rawTimeout = Number(process.env.ZEN_BRIDGE_TIMEOUT_MS ?? 120_000);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 120_000;
    const controller = new AbortController();
    const events = await serve.events(controller.signal);
    const deltas = collectDeltas(events, sessionId);
    void deltas.catch(() => {});
    await serve.postJson(`/api/session/${sessionId}/prompt`, {
      text: flattenMessages(request.messages),
    });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const parts = await deltas;
      return chatResponse(parts.join(""), ref.id);
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    if (error instanceof ServeError) {
      const kind: ApiErrorKind =
        error.status === 401
          ? "Unauthorized"
          : error.status === 403 || error.status === 429
            ? "FreeLimit"
            : "Upstream";
      throw apiError(kind);
    }
    if (error instanceof BadRequestError) throw apiError("BadRequest");
    throw apiError("Upstream");
  } finally {
    if (sessionId) {
      try {
        await serve.del(`/api/session/${sessionId}`);
      } catch {
        // session cleanup is best effort
      }
    }
  }
}
