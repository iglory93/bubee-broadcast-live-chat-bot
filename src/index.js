const { config, validateConfig } = require("./config");
const { closeDb } = require("./db");
const { BubeeApi } = require("./bubeeApi");
const { AiService } = require("./aiService");
const { BotManager } = require("./botManager");
const { createWebServer } = require("./web");

async function main() {
  const missing = validateConfig();

  if (missing.length > 0) {
    throw new Error(`missing_env:${missing.join(",")}`);
  }

  const api = new BubeeApi();
  const aiService = new AiService();
  const botManager = new BotManager({
    api,
    aiService,
    logger: console
  });

  await botManager.start();

  const app = createWebServer({ botManager });
  const server = app.listen(config.port, () => {
    console.log(`bubee manager listening on http://localhost:${config.port}`);
  });

  async function shutdown(signal) {
    console.log(`shutdown start: ${signal}`);
    server.close();
    await botManager.stop().catch(() => {});
    await closeDb().catch(() => {});
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("startup failed", error);
  process.exit(1);
});
