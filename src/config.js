const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

function toInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

const config = {
  port: toInt(process.env.PORT, 3100),
  mongoUri: process.env.MONGO_URI || "",
  mongoDbName: process.env.MONGO_DB_NAME || "bubee_broadcast",
  bubee: {
    baseUrl: "https://api.bubeelive.com/v2",
    siteKey: String(process.env.BUBEE_SITE_KEY || "2"),
    loginId: process.env.BUBEE_LOGIN_ID || "",
    loginPassword: process.env.BUBEE_LOGIN_PASSWORD || "",
    phoneCountryNum: process.env.BUBEE_PHONE_COUNTRY_NUM || "KR_82",
    phone: process.env.BUBEE_PHONE || "",
    xUserAgent: "kpoplive_app/DESKTOP/PG/1.0.0/kr/ko/N/10",
    origin: "https://www.bubeelive.com",
    referer: "https://www.bubeelive.com/"
  },
  bot: {
    adminNicknames: toList(process.env.BOT_ADMIN_NICKNAMES || "gkflqh"),
    superUserIds: toList(process.env.BOT_SUPER_USER_IDS || "941572"),
    syncIntervalMs: toInt(process.env.BOT_SYNC_INTERVAL_MS, 15000),
    livePollIntervalMs: toInt(process.env.BOT_LIVE_POLL_INTERVAL_MS, 45000),
    noticeMinIntervalMinutes: Math.max(1, toInt(process.env.BOT_NOTICE_MIN_INTERVAL_MINUTES, 1))
  },
  ai: {
    provider: "openrouter",
    apiKey: process.env.OPEN_ROUTE_AI_KEY || process.env.OPENAI_API_KEY || "",
    model: process.env.OPENAI_MODEL || "openai/gpt-4o-mini",
    baseUrl: "https://openrouter.ai/api/v1/chat/completions",
    referer: process.env.OPENROUTER_HTTP_REFERER || "http://localhost:3100",
    title: process.env.OPENROUTER_APP_TITLE || "bubee-broadcast-live-chat"
  }
};

function validateConfig() {
  const missing = [];

  if (!config.mongoUri) missing.push("MONGO_URI");
  if (!config.bubee.loginId) missing.push("BUBEE_LOGIN_ID");
  if (!config.bubee.loginPassword) missing.push("BUBEE_LOGIN_PASSWORD");

  return missing;
}

module.exports = {
  config,
  validateConfig
};
