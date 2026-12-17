import { BadRequestError } from "./openai.ts";
import type { ZenMessage } from "./zen-direct.ts";
import type { ZenToolCall } from "./zen-tools.ts";

// Content blocks (Anthropic Messages API, 2026 shape).
export interface AnthropicTextBlock {
  type: "text";
  text: string;
}
export interface AnthropicToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}
export interface AnthropicToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string | AnthropicTextBlock[];
  is_error?: boolean;
}
export interface AnthropicImageBlock {
  type: "image";
  source: { type: string; media_type?: string; data?: string; url?: string };
}
export type AnthropicContentBlock = AnthropicTextBlock | AnthropicToolUseBlock | AnthropicToolResultBlock | AnthropicImageBlock;

export interface AnthropicToolDef {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
}
export interface AnthropicRequest {
  model: string;
  messages: { role: string; content: string | AnthropicContentBlock[] }[];
  system?: string | AnthropicTextBlock[];
  max_tokens?: number;
  stream?: boolean;
  tools?: AnthropicToolDef[];
  tool_choice?: unknown;
}

export interface AnthropicToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BadRequestError("content blocks must be objects");
  }
  return value as Record<string, unknown>;
}

function textFromContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) throw new BadRequestError("content must be a string or an array of blocks");
  const parts: string[] = [];
  for (const item of value) {
    const block = asRecord(item);
    if (block.type === "text") {
      if (typeof block.text !== "string") throw new BadRequestError("text block needs a string text");
      parts.push(block.text);
    } else if (block.type === "tool_result") {
      parts.push(textFromContent(block.content));
    } else if (block.type === "thinking" || block.type === "redacted_thinking") {
      continue;
    } else if (block.type === "tool_use" || block.type === "image") {
      // Handled by anthropicToolMessages for the tool loop; no text contribution.
      continue;
    } else {
      throw new BadRequestError(`unsupported content block: ${String(block.type)}`);
    }
  }
  return parts.join("\n");
}

export function parseAnthropicRequest(raw: unknown): AnthropicRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BadRequestError("request body must be an object");
  }
  const body = raw as Record<string, unknown>;
  if (typeof body.model !== "string" || !body.model.trim()) throw new BadRequestError("model must be a string");
  if (!Array.isArray(body.messages)) throw new BadRequestError("messages must be an array");

  const messages = body.messages.map((item): { role: string; content: string | AnthropicContentBlock[] } => {
    const message = asRecord(item);
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "tool") {
      throw new BadRequestError("message role must be user, assistant, or tool");
    }
    if (typeof message.content !== "string" && !Array.isArray(message.content)) {
      throw new BadRequestError("message content must be a string or blocks");
    }
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        const b = asRecord(block);
        if (b.type === "tool_use") {
          if (typeof b.id !== "string" || typeof b.name !== "string") {
            throw new BadRequestError("tool_use needs string id and name");
          }
        } else if (b.type === "tool_result") {
          if (typeof b.tool_use_id !== "string") throw new BadRequestError("tool_result needs tool_use_id");
        } else if (
          b.type !== "text" &&
          b.type !== "image" &&
          b.type !== "thinking" &&
          b.type !== "redacted_thinking"
        ) {
          throw new BadRequestError(`unsupported content block: ${String(b.type)}`);
        }
      }
    }
    return { role: message.role, content: message.content as string | AnthropicContentBlock[] };
  });

  let tools: AnthropicToolDef[] | undefined;
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) throw new BadRequestError("tools must be an array");
    tools = body.tools.map((item) => {
      const t = asRecord(item);
      if (typeof t.name !== "string" || !t.name.trim()) throw new BadRequestError("tool needs a name");
      if (typeof t.input_schema !== "object" || t.input_schema === null || Array.isArray(t.input_schema)) {
        throw new BadRequestError("tool needs an input_schema object");
      }
      return {
        name: t.name,
        description: typeof t.description === "string" ? t.description : undefined,
        input_schema: t.input_schema as Record<string, unknown>,
      };
    });
  }

  const system = body.system === undefined ? undefined : (textFromContent(body.system) as string);
  return {
    model: body.model,
    messages,
    system,
    max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : undefined,
    stream: body.stream === true,
    tools,
    tool_choice: body.tool_choice,
  };
}

export function mapAnthropicModel(model: string): string {
  const value = model.trim();
  if (value.startsWith("opencode/")) return value.slice("opencode/".length);
  if (value.startsWith("claude-")) {
    const mapped = process.env.ZEN_BRIDGE_MODEL ?? "";
    if (!mapped) throw new BadRequestError("Set ZEN_BRIDGE_MODEL to a free model id for Claude Code");
    return mapped;
  }
  return value;
}

// Text-only path: flatten every block into text (unchanged behavior when the
// tool path is not enabled).
export function anthropicMessages(request: AnthropicRequest): { role: string; content: string }[] {
  const system = request.system ? [{ role: "system", content: textFromContent(request.system) }] : [];
  return [
    ...system,
    ...request.messages.map((m) => ({ role: m.role, content: textFromContent(m.content) })),
  ];
}

// Map Anthropic tool names to harness tool names (wireMessages then maps these
// to Zen tool names via mapHarnessCallToZen).
export function anthropicToolCallToHarness(
  name: string,
  input: Record<string, unknown>,
): { name: string; arguments: Record<string, unknown> } {
  const str = (key: string): string => (typeof input[key] === "string" ? (input[key] as string) : "");
  switch (name) {
    case "Bash":
      return { name: "exec_command", arguments: { cmd: str("command") } };
    case "Read":
      return {
        name: "read",
        arguments: {
          path: str("file_path") || str("path"),
          ...(typeof input.offset === "number" ? { offset: input.offset } : {}),
          ...(typeof input.limit === "number" ? { limit: input.limit } : {}),
        },
      };
    case "Edit": {
      const input2: Record<string, unknown> = {
        path: str("file_path") || str("path"),
        oldString: str("old_string") || str("oldString"),
        newString: str("new_string") || str("newString"),
      };
      if (input.replace_all === true || input.replaceAll === true) input2.replaceAll = true;
      return { name: "edit", arguments: input2 };
    }
    case "Write":
      return {
        name: "write",
        arguments: { path: str("file_path") || str("path"), content: str("content") },
      };
    case "Agent":
    case "Task": {
      const args: Record<string, unknown> = {
        agent: str("subagent_type") || str("agent") || "general",
        description: str("description"),
        prompt: str("prompt"),
      };
      if (str("model")) args.model = str("model");
      return { name: "subagent", arguments: args };
    }
    case "AskUserQuestion": {
      const questions = Array.isArray(input.questions) ? input.questions : [];
      return {
        name: "question",
        arguments: {
          questions: questions.map((item) => {
            const q = (item ?? {}) as Record<string, unknown>;
            const mapped: Record<string, unknown> = { ...q };
            if (q.multiSelect !== undefined && mapped.multiple === undefined) mapped.multiple = q.multiSelect;
            delete mapped.multiSelect;
            return mapped;
          }),
        },
      };
    }
    case "Skill":
      return { name: "skill", arguments: { id: str("skill") || str("id") } };
    case "Glob":
      return {
        name: "glob",
        arguments: {
          pattern: str("pattern"),
          ...(str("path") ? { path: str("path") } : {}),
        },
      };
    case "Grep":
      return {
        name: "grep",
        arguments: {
          pattern: str("pattern"),
          ...(str("path") ? { path: str("path") } : {}),
          ...(str("glob") ? { include: str("glob") } : {}),
        },
      };
    case "WebFetch":
      return { name: "webfetch", arguments: { url: str("url") } };
    case "WebSearch":
      return { name: "websearch", arguments: { query: str("query") } };
    default:
      // Preserve custom/MCP tool names verbatim — Claude Code matches by exact
      // name; lowercasing would break the round trip.
      return { name, arguments: input };
  }
}

// Map a Zen (or harness) tool name back to an Anthropic tool name Claude Code knows.
export function zenToolToAnthropicName(name: string): string {
  switch (name) {
    case "shell":
    case "execute":
    case "exec_command":
      return "Bash";
    case "read":
    case "view_image":
      return "Read";
    case "write":
    case "edit":
    case "apply_patch":
      return "Edit";
    case "glob":
      return "Glob";
    case "grep":
      return "Grep";
    default:
      return name;
  }
}

// Tool-aware path: preserve tool_use / tool_result blocks for the Zen loop.
export function anthropicToolMessages(request: AnthropicRequest): ZenMessage[] {
  const out: ZenMessage[] = [];
  if (request.system) out.push({ role: "system", content: textFromContent(request.system) });
  for (const message of request.messages) {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      continue;
    }
    // Only `text` blocks contribute to the message's own text. Folding
    // tool_result content in here would duplicate it into both the tool message
    // and a normal message, breaking tool loops.
    const text = message.content
      .filter((b): b is AnthropicTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const toolResults = message.content.filter(
      (b): b is AnthropicToolResultBlock => b.type === "tool_result",
    );
    const toolUses = message.content.filter(
      (b): b is AnthropicToolUseBlock => b.type === "tool_use",
    );
    for (const result of toolResults) {
      out.push({ role: "tool", tool_call_id: result.tool_use_id, content: textFromContent(result.content) });
    }
    if (toolUses.length > 0) {
      out.push({
        role: "assistant",
        content: text,
        tool_calls: toolUses.map((call) => {
          const mapped = anthropicToolCallToHarness(call.name, call.input);
          return {
            id: call.id,
            type: "function",
            function: { name: mapped.name, arguments: JSON.stringify(mapped.arguments) },
          };
        }),
      });
    } else if (toolResults.length > 0) {
      // Preserve any text accompanying tool results (Claude Code often appends
      // user text after tool_result blocks).
      if (text) out.push({ role: message.role, content: text });
    } else {
      out.push({ role: message.role, content: text });
    }
  }
  return out;
}

// Convert Anthropic tool definitions to OpenAI-function-shaped tools for Zen.
export function anthropicToolsToZen(tools: AnthropicToolDef[]): unknown[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: anthropicToolCallToHarness(tool.name, {}).name,
      description: tool.description ?? "",
      parameters: tool.input_schema,
    },
  }));
}

// True when a request carries tool definitions or tool content blocks. Used to
// preserve the legacy text-only 400 when ZEN_BRIDGE_ENABLE_TOOLS is unset.
export function requestUsesTools(request: AnthropicRequest): boolean {
  if (request.tools && request.tools.length > 0) return true;
  return request.messages.some(
    (m) => typeof m.content !== "string" && m.content.some((b) => b.type === "tool_use" || b.type === "tool_result"),
  );
}

// Map a parsed Zen tool call (template-shaped from the 12-tool fixture) to an
// Anthropic tool_use block Claude Code can execute.
export function zenToolUseToAnthropic(call: ZenToolCall): AnthropicToolUse {
  const str = (key: string): string => (typeof call.arguments[key] === "string" ? (call.arguments[key] as string) : "");
  const num = (key: string): number | undefined =>
    typeof call.arguments[key] === "number" ? (call.arguments[key] as number) : undefined;
  const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;
  switch (call.name) {
    case "shell": {
      const input: Record<string, unknown> = { command: str("command") || str("cmd") };
      if (call.arguments.background === true) input.run_in_background = true;
      if (num("timeout") !== undefined) input.timeout = num("timeout");
      return { id: call.id, name: "Bash", input };
    }
    case "execute":
      return {
        id: call.id,
        name: "Bash",
        input: { command: `bun -e ${shellQuote(str("code"))}` },
      };
    case "read": {
      const input: Record<string, unknown> = { file_path: str("path") || str("file") };
      if (num("offset") !== undefined) input.offset = num("offset");
      if (num("limit") !== undefined) input.limit = num("limit");
      return { id: call.id, name: "Read", input };
    }
    case "write":
      return {
        id: call.id,
        name: "Write",
        input: { file_path: str("path") || str("file_path"), content: str("content") },
      };
    case "edit": {
      const input: Record<string, unknown> = {
        file_path: str("path") || str("file_path"),
        old_string: str("oldString") || str("old_string"),
        new_string: str("newString") || str("new_string"),
      };
      if (call.arguments.replaceAll === true || call.arguments.replace_all === true) input.replace_all = true;
      return { id: call.id, name: "Edit", input };
    }
    case "question": {
      const questions = Array.isArray(call.arguments.questions) ? call.arguments.questions : [];
      return {
        id: call.id,
        name: "AskUserQuestion",
        input: {
          questions: questions.map((item) => {
            const q = (item ?? {}) as Record<string, unknown>;
            const mapped: Record<string, unknown> = { ...q };
            if (q.multiple !== undefined && mapped.multiSelect === undefined) mapped.multiSelect = q.multiple;
            delete mapped.multiple;
            return mapped;
          }),
        },
      };
    }
    case "subagent": {
      const input: Record<string, unknown> = {
        description: str("description"),
        prompt: str("prompt"),
        subagent_type: str("agent") || "general",
      };
      if (str("model")) input.model = str("model");
      return { id: call.id, name: "Agent", input };
    }
    case "skill":
      return {
        id: call.id,
        name: "Skill",
        input: { skill: str("id") || str("skill") },
      };
    case "glob": {
      const parts = ["find", shellQuote(str("path") || "."), "-type", "f", "-name", shellQuote(str("pattern"))];
      if (num("limit") !== undefined) parts.push("|", "head", "-n", String(num("limit")));
      return { id: call.id, name: "Bash", input: { command: parts.join(" ") } };
    }
    case "grep": {
      const flags: string[] = [];
      if (call.arguments.literal === true) flags.push("-F");
      if (call.arguments.caseSensitive === false) flags.push("-i");
      const parts = ["rg", ...flags];
      if (str("include")) parts.push("--glob", shellQuote(str("include")));
      parts.push("--", shellQuote(str("pattern")), shellQuote(str("path") || "."));
      return { id: call.id, name: "Bash", input: { command: parts.join(" ") } };
    }
    case "webfetch":
      return {
        id: call.id,
        name: "Bash",
        input: { command: `curl -sL ${shellQuote(str("url"))}` },
      };
    case "websearch":
      return {
        id: call.id,
        name: "Bash",
        input: {
          command: `curl -sL ${shellQuote(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(str("query"))}`)}`,
        },
      };
    default:
      return { id: call.id, name: zenToolToAnthropicName(call.name), input: call.arguments };
  }
}

export function anthropicResponse(text: string, model: string): object {
  return {
    id: `msg_${Date.now()}`,
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

export function anthropicToolResponse(text: string, tools: AnthropicToolUse[], model: string): object {
  const content: Record<string, unknown>[] = [];
  if (text) content.push({ type: "text", text });
  for (const tool of tools) {
    content.push({ type: "tool_use", id: tool.id, name: tool.name, input: tool.input });
  }
  return {
    id: `msg_${Date.now()}`,
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: tools.length > 0 ? "tool_use" : "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

export function anthropicStreamFrames(text: string, model: string): string[] {
  const id = `msg_${Date.now()}`;
  const frame = (event: string, data: object): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    frame("message_start", {
      type: "message_start",
      message: {
        id, type: "message", role: "assistant", model, content: [], stop_reason: null,
        stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
      },
    }),
    frame("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    frame("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }),
    frame("content_block_stop", { type: "content_block_stop", index: 0 }),
    frame("message_delta", {
      type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 0 },
    }),
    frame("message_stop", { type: "message_stop" }),
  ];
}

export function anthropicToolStreamFrames(text: string, tools: AnthropicToolUse[], model: string): string[] {
  const id = `msg_${Date.now()}`;
  const frame = (event: string, data: object): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const frames: string[] = [
    frame("message_start", {
      type: "message_start",
      message: {
        id, type: "message", role: "assistant", model, content: [], stop_reason: null,
        stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
      },
    }),
  ];
  let index = 0;
  if (text) {
    frames.push(frame("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }));
    frames.push(frame("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text } }));
    frames.push(frame("content_block_stop", { type: "content_block_stop", index }));
    index++;
  }
  for (const tool of tools) {
    frames.push(frame("content_block_start", {
      type: "content_block_start", index,
      content_block: { type: "tool_use", id: tool.id, name: tool.name, input: {} },
    }));
    frames.push(frame("content_block_delta", {
      type: "content_block_delta", index,
      delta: { type: "input_json_delta", partial_json: JSON.stringify(tool.input) },
    }));
    frames.push(frame("content_block_stop", { type: "content_block_stop", index }));
    index++;
  }
  frames.push(frame("message_delta", {
    type: "message_delta",
    delta: { stop_reason: tools.length > 0 ? "tool_use" : "end_turn", stop_sequence: null },
    usage: { output_tokens: 0 },
  }));
  frames.push(frame("message_stop", { type: "message_stop" }));
  return frames;
}
