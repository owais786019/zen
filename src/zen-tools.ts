export interface ZenToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface PartialCall {
  id?: string;
  name?: string;
  args: string;
}

export function parseZenStream(raw: string): { text: string; calls: ZenToolCall[] } {
  let text = "";
  const partial = new Map<number, PartialCall>();

  for (const line of raw.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    let event: { choices?: { delta?: Record<string, unknown> }[] };
    try {
      event = JSON.parse(payload);
    } catch {
      continue;
    }
    for (const choice of event.choices ?? []) {
      const delta = choice.delta ?? {};
      if (typeof delta.content === "string") text += delta.content;
      const calls = delta.tool_calls;
      if (!Array.isArray(calls)) continue;
      for (const call of calls) {
        const item = call as Record<string, unknown>;
        const index = typeof item.index === "number" ? item.index : 0;
        const current = partial.get(index) ?? { args: "" };
        if (typeof item.id === "string") current.id = item.id;
        const fn = item.function as Record<string, unknown> | undefined;
        if (typeof fn?.name === "string") current.name = fn.name;
        if (typeof fn?.arguments === "string") current.args += fn.arguments;
        partial.set(index, current);
      }
    }
  }

  const calls: ZenToolCall[] = [];
  for (const item of partial.values()) {
    if (!item.id || !item.name) continue;
    let args: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(item.args || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
    } catch {
      args = {};
    }
    calls.push({ id: item.id, name: item.name, arguments: args });
  }
  return { text, calls };
}

export function mapZenCall(call: ZenToolCall): { name: string; arguments: Record<string, unknown> } {
  const string = (key: string): string =>
    typeof call.arguments[key] === "string" ? (call.arguments[key] as string) : "";

  if (call.name === "shell" || call.name === "execute" || call.name === "glob" || call.name === "grep") {
    return { name: "exec_command", arguments: { cmd: string("command") || string("cmd") || string("query") || "" } };
  }
  if (call.name === "read") {
    const path = string("path") || string("file") || "";
    if (/\.(png|jpg|jpeg|gif|webp)$/i.test(path)) return { name: "view_image", arguments: { path } };
    return { name: "exec_command", arguments: { cmd: `cat ${path}` } };
  }
  if (call.name === "write" || call.name === "edit") {
    return { name: "apply_patch", arguments: { input: JSON.stringify(call.arguments) } };
  }
  return { name: call.name, arguments: call.arguments };
}

export function mapHarnessCallToZen(
  name: string,
  args: Record<string, unknown>,
): { name: string; arguments: Record<string, unknown> } {
  if (name === "exec_command") {
    const cmd = typeof args.cmd === "string" ? args.cmd : typeof args.command === "string" ? args.command : "";
    return { name: "shell", arguments: { command: cmd } };
  }
  if (name === "view_image") {
    return { name: "read", arguments: { path: typeof args.path === "string" ? args.path : "" } };
  }
  if (name === "apply_patch") {
    return { name: "write", arguments: { patch: typeof args.input === "string" ? args.input : "" } };
  }
  return { name, arguments: args };
}

export function toolResultMessage(call: ZenToolCall, output: string): {
  role: "tool";
  tool_call_id: string;
  content: string;
} {
  return { role: "tool", tool_call_id: call.id, content: output };
}
