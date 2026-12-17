export type EventKind = { type: "delta"; text: string } | { type: "done" } | { type: "ignore" };

const TERMINAL_TYPES = new Set(["session.idle", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]);

export function parseEventLine(line: string, sessionId: string): EventKind | undefined {
  if (!line.startsWith("data:")) return undefined;
  const payload = line.slice(5).trim();
  if (!payload) return undefined;

  let event: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    event = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }

  const payloadData: unknown = event.data;
  if (typeof payloadData !== "object" || payloadData === null) return undefined;
  const data = payloadData as Record<string, unknown>;
  if (data.sessionID !== sessionId) return { type: "ignore" };

  if (event.type === "session.text.delta" && typeof data.delta === "string") {
    return { type: "delta", text: data.delta };
  }
  if (typeof event.type === "string" && TERMINAL_TYPES.has(event.type)) return { type: "done" };
  return { type: "ignore" };
}
