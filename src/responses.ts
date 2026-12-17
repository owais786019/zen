import { BadRequestError } from "./openai.ts";
import { mapZenCall, type ZenToolCall } from "./zen-tools.ts";

export interface ResponsesRequest {
  model: string;
  messages: {
    role: string;
    content: string;
    tool_calls?: unknown[];
    tool_call_id?: string;
  }[];
  stream: boolean;
  tools?: unknown[];
  toolOutputs?: { callId: string; output: string }[];
  previousResponseId?: string;
}

function textFromContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part === "object" && part !== null) {
          const block = part as Record<string, unknown>;
          if (typeof block.text === "string") return block.text;
        }
        throw new BadRequestError("unsupported input content block");
      })
      .join("\n");
  }
  throw new BadRequestError("input content must be a string or array");
}

export function parseResponsesRequest(raw: unknown): ResponsesRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BadRequestError("request body must be an object");
  }
  const body = raw as Record<string, unknown>;
  if (typeof body.model !== "string" || !body.model.trim()) {
    throw new BadRequestError("model must be a string");
  }

  const messages: { role: string; content: string }[] = [];
  if (typeof body.instructions === "string" && body.instructions.trim()) {
    messages.push({ role: "system", content: body.instructions });
  }

  const toolOutputs: { callId: string; output: string }[] = [];
  const input = body.input;
  if (typeof input === "string") {
    messages.push({ role: "user", content: input });
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item !== "object" || item === null) throw new BadRequestError("input items must be objects");
      const entry = item as Record<string, unknown>;
      if (entry.type === "function_call") {
        if (typeof entry.call_id !== "string" || typeof entry.name !== "string") {
          throw new BadRequestError("invalid function_call");
        }
        messages.push({
          role: "assistant",
          content: "",
          tool_calls: [{
            id: entry.call_id,
            type: "function",
            function: { name: entry.name, arguments: typeof entry.arguments === "string" ? entry.arguments : "{}" },
          }],
        });
        continue;
      }
      if (entry.type === "function_call_output") {
        if (typeof entry.call_id !== "string" || typeof entry.output !== "string") {
          throw new BadRequestError("invalid function_call_output");
        }
        toolOutputs.push({ callId: entry.call_id, output: entry.output });
        messages.push({ role: "tool", content: entry.output, tool_call_id: entry.call_id });
        continue;
      }
      const role = entry.role === "developer" || entry.role === "system" ? "system" : entry.role;
      if (role !== "user" && role !== "assistant" && role !== "system") {
        throw new BadRequestError("unsupported input role");
      }
      messages.push({ role, content: textFromContent(entry.content) });
    }
  } else {
    throw new BadRequestError("input must be a string or array");
  }

  return {
    model: body.model,
    messages,
    stream: body.stream === true,
    tools: Array.isArray(body.tools) ? body.tools : undefined,
    toolOutputs,
    previousResponseId: typeof body.previous_response_id === "string" ? body.previous_response_id : undefined,
  };
}

export function responsesMessages(request: ResponsesRequest): { role: string; content: string }[] {
  return request.messages;
}

function messageItem(id: string, text: string, status: "completed" | "in_progress") {
  return {
    id,
    type: "message",
    status,
    role: "assistant",
    content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
  };
}

function responseObject(id: string, model: string, text: string, status: "completed" | "in_progress") {
  return {
    id,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status,
    model,
    output: status === "completed" ? [messageItem(`msg_${id}`, text, "completed")] : [],
    output_text: text,
    parallel_tool_calls: true,
    tool_choice: "auto",
    usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  };
}

export function responsesResponse(text: string, model: string): object {
  return responseObject(`resp_${Date.now()}`, model, text, "completed");
}

export function responsesToolResponse(text: string, calls: ZenToolCall[], model: string): object {
  const output: object[] = [];
  if (text) {
    output.push({
      id: `msg_${Date.now()}`,
      type: "message",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text, annotations: [] }],
    });
  }
  calls.forEach((call, index) => {
    const mapped = mapZenCall(call);
    output.push({
      id: `fc_${Date.now()}_${index}`,
      type: "function_call",
      status: "in_progress",
      call_id: `zen_${call.id}`,
      name: mapped.name,
      arguments: JSON.stringify(mapped.arguments),
    });
  });
  return {
    id: `resp_${Date.now()}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "in_progress",
    model,
    output,
    output_text: text,
    parallel_tool_calls: true,
    tool_choice: "auto",
    usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  };
}

export function responsesStreamFrames(text: string, model: string): string[] {
  const id = `resp_${Date.now()}`;
  const itemId = `msg_${id}`;
  const frame = (type: string, data: object): string => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const final = responseObject(id, model, text, "completed");
  return [
    frame("response.created", { type: "response.created", response: responseObject(id, model, "", "in_progress") }),
    frame("response.in_progress", { type: "response.in_progress", response: responseObject(id, model, "", "in_progress") }),
    frame("response.output_item.added", {
      type: "response.output_item.added",
      output_index: 0,
      item: messageItem(itemId, "", "in_progress"),
    }),
    frame("response.content_part.added", {
      type: "response.content_part.added",
      item_id: itemId,
      output_index: 0,
      content_index: 0,
      part: { type: "output_text", text: "", annotations: [] },
    }),
    frame("response.output_text.delta", {
      type: "response.output_text.delta",
      item_id: itemId,
      output_index: 0,
      content_index: 0,
      delta: text,
    }),
    frame("response.output_text.done", {
      type: "response.output_text.done",
      item_id: itemId,
      output_index: 0,
      content_index: 0,
      text,
    }),
    frame("response.content_part.done", {
      type: "response.content_part.done",
      item_id: itemId,
      output_index: 0,
      content_index: 0,
      part: { type: "output_text", text, annotations: [] },
    }),
    frame("response.output_item.done", {
      type: "response.output_item.done",
      output_index: 0,
      item: messageItem(itemId, text, "completed"),
    }),
    frame("response.completed", { type: "response.completed", response: final }),
  ];
}
