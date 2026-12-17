import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type AddressInfo } from "node:net";
import type { Config } from "./config.ts";

export class ServeError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ServeError";
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("could not allocate a local port"));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

export class Serve {
  readonly baseUrl: string;
  readonly password: string;
  readonly child?: ChildProcess;
  private readonly attempts: number;

  constructor(baseUrl: string, password: string, child?: ChildProcess, attempts = 100) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.password = password;
    this.child = child;
    this.attempts = attempts;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.password) {
      const encoded = Buffer.from(`opencode:${this.password}`).toString("base64");
      headers.authorization = `Basic ${encoded}`;
    }
    return headers;
  }

  private async fail(response: Response): Promise<never> {
    const text = await response.text();
    throw new ServeError(response.status, `opencode serve returned ${response.status}: ${text}`);
  }

  static async connect(config: Config): Promise<Serve> {
    if (config.serveUrl) {
      const serve = new Serve(config.serveUrl, config.password ?? "", undefined, 10);
      await serve.ready();
      return serve;
    }

    const password = randomBytes(32).toString("base64url");
    const port = await freePort();
    const bin = process.env.OPENCODE_BIN ?? "opencode";
    const cwd = mkdtempSync(join(tmpdir(), "zen-bridge-"));
    const child = spawn(bin, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd,
      env: { ...process.env, OPENCODE_API_KEY: config.apiKey, OPENCODE_SERVER_PASSWORD: password },
      stdio: "ignore",
    });
    const serve = new Serve(`http://127.0.0.1:${port}`, password, child);
    await serve.ready();
    return serve;
  }

  private async ready(): Promise<void> {
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      if (this.child && this.child.exitCode !== null) {
        throw new Error("opencode serve exited during startup");
      }
      try {
        const response = await fetch(`${this.baseUrl}/api/info`, { headers: this.headers() });
        if (response.ok) return;
      } catch {
        // serve is not listening yet
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("opencode serve not ready");
  }

  async getJson<T>(path: string): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, { headers: this.headers() });
    if (!response.ok) await this.fail(response);
    return (await response.json()) as T;
  }

  async postJson<Body, Result>(path: string, body: Body): Promise<Result> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!response.ok) await this.fail(response);
    return (await response.json()) as Result;
  }

  async del(path: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "DELETE",
      headers: this.headers(),
    });
    if (!response.ok) await this.fail(response);
  }

  async events(signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`${this.baseUrl}/api/event`, { headers: this.headers(), signal });
    if (!response.ok) await this.fail(response);
    return response;
  }

  close(): void {
    this.child?.kill();
  }
}
