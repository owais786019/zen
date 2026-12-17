import { fromEnv } from "./config.ts";
import { startServer } from "./server.ts";

const started = await startServer(fromEnv());

function shutdown(): void {
  started.server.close();
  started.serve.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
