export class BadRequestError extends Error {}

export interface Message {
  role: string;
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: Message[];
  stream?: boolean;
}

export interface ModelRef {
  id: string;
  providerID: string;
}

export interface UpstreamModel {
  id?: string;
  modelID?: string;
  providerID: string;
  cost?: { input: number }[];
}

export interface OpenAIModel {
  id: string;
  object: "model";
  created: number;
  owned_by: string;
}

export interface CatalogModel {
  id: string;
  free: boolean;
}

export interface ChatResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: {
    index: number;
    message: { role: "assistant"; content: string };
    finish_reason: "stop";
  }[];
}

export type ApiErrorKind = "FreeLimit" | "Unauthorized" | "BadRequest" | "Upstream";

export interface ApiError {
  kind: ApiErrorKind;
  message: string;
}

export function modelRef(model: string): ModelRef {
  const value = model.trim();
  if (!value) throw new BadRequestError("model must not be empty");
  const id = value.startsWith("opencode/") ? value.slice("opencode/".length) : value;
  if (id.includes("/")) throw new BadRequestError("unsupported model provider");
  if (!id) throw new BadRequestError("model must not be empty");
  return { id, providerID: "opencode" };
}

export function flattenMessages(messages: Message[]): string {
  return messages.map((message) => `${message.role}: ${message.content}`).join("\n");
}

export function freeModels(models: UpstreamModel[]): OpenAIModel[] {
  return models
    .filter((model) => model.cost?.some((cost) => cost.input === 0) ?? false)
    .map((model) => ({
      id: model.id ?? model.modelID ?? "",
      object: "model",
      created: 0,
      owned_by: "opencode",
    }));
}

export function isFreeModel(item: Record<string, unknown>): boolean {
  const cost = item.cost as { text?: { input?: { price?: number } } } | undefined;
  return cost?.text?.input?.price === 0;
}

function catalogData(raw: unknown): Record<string, unknown>[] {
  if (typeof raw !== "object" || raw === null) return [];
  const data = (raw as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  return data.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
}

export function zenFreeModels(raw: unknown): OpenAIModel[] {
  return catalogData(raw)
    .filter(isFreeModel)
    .map((item) => ({
      id: String(item.id ?? ""),
      object: "model",
      created: 0,
      owned_by: "opencode",
    }));
}

export function catalogModels(raw: unknown): CatalogModel[] {
  const result: CatalogModel[] = [];
  for (const item of catalogData(raw)) {
    const id = item.id ?? item.modelID;
    if (typeof id !== "string" || !id.trim()) continue;
    result.push({ id, free: isFreeModel(item) });
  }
  return result;
}

const ERROR_STATUS: Record<ApiErrorKind, number> = {
  FreeLimit: 429,
  Unauthorized: 401,
  BadRequest: 400,
  Upstream: 502,
};

const ERROR_TEXT: Record<ApiErrorKind, string> = {
  FreeLimit: "Free usage limit reached or model unavailable; check your OpenCode account quota",
  Unauthorized: "OpenCode serve rejected the request; check OPENCODE_API_KEY and Console login",
  BadRequest: "Invalid request",
  Upstream: "OpenCode serve request failed",
};

export function errorResponse(error: ApiError): { status: number; body: object } {
  return {
    status: ERROR_STATUS[error.kind],
    body: { error: { message: ERROR_TEXT[error.kind], type: "zen_bridge_error" } },
  };
}

export function parseRequest(raw: unknown): ChatRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BadRequestError("request body must be an object");
  }
  const body = raw as Record<string, unknown>;
  if (typeof body.model !== "string" || !body.model.trim()) throw new BadRequestError("model must be a string");
  if (!Array.isArray(body.messages)) throw new BadRequestError("messages must be an array");
  const messages = body.messages.map((item): Message => {
    if (typeof item !== "object" || item === null) throw new BadRequestError("messages must contain objects");
    const message = item as Record<string, unknown>;
    if (typeof message.role !== "string" || typeof message.content !== "string") {
      throw new BadRequestError("each message needs string role and content");
    }
    return { role: message.role, content: message.content };
  });
  if (body.stream !== undefined && typeof body.stream !== "boolean") {
    throw new BadRequestError("stream must be a boolean");
  }
  return { model: body.model, messages, stream: body.stream ?? false };
}

export function chatResponse(text: string, model: string): ChatResponse {
  return {
    id: `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
  };
}

export function sseFrames(parts: string[]): string[] {
  const created = Math.floor(Date.now() / 1000);
  const frames = parts.map((part) =>
    `data: ${JSON.stringify({
      id: `chatcmpl-${created}`,
      object: "chat.completion.chunk",
      created,
      model: "",
      choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
    })}\n\n`,
  );
  frames.push("data: [DONE]\n\n");
  return frames;
}
