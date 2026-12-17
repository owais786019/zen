import { createServer, type Server } from "node:http";
import { fromEnv, type Config } from "./config.ts";
import { createApiServer } from "./api.ts";
import { Serve } from "./serve.ts";

export interface StartedServer {
  server: Server;
  serve: Serve;
  url: string;
  close(): Promise<void>;
}

export async function startServer(
  config: Config = fromEnv(),
  log: (line: string) => void = console.log,
): Promise<StartedServer> {
  const serve = await Serve.connect(config);
  const separator = config.bindAddr.lastIndexOf(":");
  const host = config.bindAddr.slice(0, separator);
  const port = Number(config.bindAddr.slice(separator + 1));
  const server = createApiServer(serve, config);
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(port, host, () => {
        server.off("error", rejectListen);
        resolveListen();
      });
    });
  } catch (error) {
    serve.close();
    throw error;
  }
  const url = `http://${host}:${port}`;
  log(`zen-bridge listening on ${url}`);
  return {
    server,
    serve,
    url,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => {
          serve.close();
          resolveClose();
        });
      }),
  };
}
