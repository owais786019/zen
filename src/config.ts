export interface Config {
  bindAddr: string;
  serveUrl?: string;
  apiKey: string;
  password?: string;
}

export function fromEnv(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.OPENCODE_API_KEY;
  if (!apiKey) throw new Error("OPENCODE_API_KEY is required");
  const bindAddr = env.BIND_ADDR ?? "127.0.0.1:8080";
  const separator = bindAddr.lastIndexOf(":");
  const host = bindAddr.slice(0, separator);
  const port = Number(bindAddr.slice(separator + 1));
  if (!["127.0.0.1", "localhost"].includes(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("BIND_ADDR must be a loopback address like 127.0.0.1:8080");
  }
  return {
    bindAddr,
    serveUrl: env.OPENCODE_SERVE_URL,
    apiKey,
    password: env.OPENCODE_PASSWORD ?? env.OPENCODE_SERVER_PASSWORD,
  };
}
