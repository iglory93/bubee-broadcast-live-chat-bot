const {
  listChannels,
  upsertChannel,
  patchChannel,
  addNotice,
  upsertCustomCommand,
  removeNotice,
  removeCustomCommand
} = require("./channelStore");
const { config } = require("./config");
const { TalkClient } = require("./talkClient");

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;

  const parts = [];

  if (hours > 0) parts.push(`${hours}시간`);
  if (minutes > 0) parts.push(`${minutes}분`);
  if (remainingSeconds > 0 || parts.length === 0) parts.push(`${remainingSeconds}초`);

  return parts.join(" ");
}

function replaceTemplate(template, values) {
  return String(template || "").replace(/\{(\w+)\}/g, (_, key) => {
    return values?.[key] != null ? String(values[key]) : "";
  });
}

function decodeTypedRawString(raw) {
  const values = [];
  const input = String(raw || "");
  let index = 0;

  while (index < input.length) {
    const type = input[index];
    const lengthHex = input.slice(index + 1, index + 4);
    const length = Number.parseInt(lengthHex, 16);

    if (!["4", "6"].includes(type) || !Number.isFinite(length) || length < 0) {
      break;
    }

    const valueStart = index + 4;
    const valueEnd = valueStart + length;

    if (valueEnd > input.length) {
      break;
    }

    values.push({
      type,
      raw: input.slice(index, valueEnd),
      value: input.slice(valueStart, valueEnd)
    });

    index = valueEnd;
  }

  return values;
}

function extractDonationMeta(payload) {
  const rawParts = Array.isArray(payload?.raw) ? payload.raw : [];
  const detailRaw = rawParts.find((part) => /^4[0-9a-f]{3}/i.test(String(part || "")));

  if (!detailRaw) {
    return {
      amount: null,
      itemName: ""
    };
  }

  const decoded = decodeTypedRawString(detailRaw);
  const numberValues = decoded
    .filter((entry) => entry.type === "4")
    .map((entry) => Number.parseInt(entry.value, 10))
    .filter((value) => Number.isFinite(value));
  const stringValues = decoded
    .filter((entry) => entry.type === "6")
    .map((entry) => String(entry.value || "").trim())
    .filter(Boolean);

  return {
    amount: numberValues[0] || null,
    itemName: stringValues[0] || ""
  };
}

function formatNoticeRows(notices) {
  if (!Array.isArray(notices) || notices.length === 0) {
    return "등록된 공지: 없음";
  }

  return [
    "등록된 공지:",
    ...notices.map((notice, index) => `${index + 1}. ${notice.intervalMinutes}분 - ${notice.message}`)
  ].join("\n");
}

class ChannelRuntime {
  constructor({ api, aiService, channel, logger = console }) {
    this.api = api;
    this.aiService = aiService;
    this.channel = channel;
    this.logger = logger;
    this.talkClient = null;
    this.liveState = null;
    this.connecting = false;
    this.noticeTimers = [];
    this.lastWelcomeAtByName = new Map();
    this.recentDonationEventAt = new Map();
    this.recentChats = [];
    this.recentViewerNames = [];
    this.liveViewerCount = 0;
  }

  updateChannel(nextChannel) {
    this.channel = nextChannel;
    this.rebuildNotices();
  }

  get adminNicknames() {
    return new Set([
      ...config.bot.adminNicknames,
      ...(this.channel?.adminNicknames || [])
    ].map((item) => String(item || "").trim()).filter(Boolean));
  }

  get superUserIds() {
    return new Set(
      (config.bot.superUserIds || [])
        .map((item) => String(item || "").trim())
        .filter(Boolean)
    );
  }

  isAdmin({ name, userId }) {
    if (this.superUserIds.has(String(userId || "").trim())) {
      return true;
    }

    return this.adminNicknames.has(String(name || "").trim());
  }

  get customCommands() {
    return Array.isArray(this.channel?.customCommands) ? this.channel.customCommands : [];
  }

  findCustomCommand(message) {
    const normalizedMessage = String(message || "").trim();
    return this.customCommands.find((command) => String(command?.keyword || "").trim() === normalizedMessage) || null;
  }

  recordRecentChat(name, message) {
    const safeName = String(name || "").trim();
    const safeMessage = String(message || "").trim();

    if (!safeName || !safeMessage) {
      return;
    }

    this.recentChats.push(`${safeName}: ${safeMessage}`);

    if (this.recentChats.length > 30) {
      this.recentChats.splice(0, this.recentChats.length - 30);
    }

    const nextViewerNames = [
      safeName,
      ...this.recentViewerNames.filter((item) => item !== safeName)
    ];

    this.recentViewerNames = nextViewerNames.slice(0, 8);
  }

  async refreshViewerSnapshot() {
    const rows = await this.api.fetchStreamUsers(this.channel.channelId);

    if (!rows.length) {
      return;
    }

    this.liveViewerCount = rows.length;

    const names = rows
      .map((row) => String(row?.nick || row?.nickname || row?.name || "").trim())
      .filter(Boolean);

    if (names.length > 0) {
      this.recentViewerNames = [
        ...names,
        ...this.recentViewerNames.filter((item) => !names.includes(item))
      ].slice(0, 8);
    }
  }

  async poll() {
    if (this.connecting || this.talkClient) {
      return;
    }

    this.connecting = true;

    try {
      const probe = await this.api.probeLive(this.channel.channelId);

      if (!probe.live) {
        return;
      }

      const talkClient = new TalkClient({
        api: this.api,
        channelId: this.channel.channelId,
        logger: this.logger
      });

      talkClient.on("chat", (payload) => this.handleChat(payload));
      talkClient.on("system", (payload) => this.handleSystem(payload));
      talkClient.on("donation", (payload) => this.handleDonation(payload));
      talkClient.on("disconnect", ({ reason }) => this.handleDisconnect(reason));
      talkClient.on("debug", (payload) => {
        this.logger.log(`[channel:${this.channel.channelId}] debug event`, payload.eventName);
      });

      const joinInfo = await talkClient.connect();
      this.talkClient = talkClient;
      this.liveState = {
        title: probe?.data?.stream?.title || joinInfo?.channel?.name || "",
        startedAt: Number(probe?.data?.stream?.start_at || 0),
        ownerName: probe?.data?.stream?.nick || "",
        joinedAt: Date.now()
      };
      await this.refreshViewerSnapshot();

      this.logger.log(`[channel:${this.channel.channelId}] live connected`, this.liveState.title || "-");
      this.rebuildNotices();
    } catch (error) {
      this.logger.error(`[channel:${this.channel.channelId}] connect failed`, error?.message || error);
      await this.cleanup();
    } finally {
      this.connecting = false;
    }
  }

  async cleanup() {
    this.clearNotices();
    this.liveState = null;
    this.liveViewerCount = 0;

    if (this.talkClient) {
      await this.talkClient.close().catch(() => {});
      this.talkClient = null;
    }
  }

  async stop() {
    await this.cleanup();
  }

  clearNotices() {
    for (const timer of this.noticeTimers) {
      clearInterval(timer);
    }

    this.noticeTimers = [];
  }

  rebuildNotices() {
    this.clearNotices();

    if (!this.talkClient || !Array.isArray(this.channel?.notices)) {
      return;
    }

    for (const notice of this.channel.notices) {
      if (!notice?.enabled || !notice?.message) {
        continue;
      }

      const minutes = Math.max(config.bot.noticeMinIntervalMinutes, Number(notice.intervalMinutes || 0));

      if (!minutes) {
        continue;
      }

      const timer = setInterval(() => {
        this.sendSafe(notice.message);
      }, minutes * 60 * 1000);

      if (typeof timer.unref === "function") {
        timer.unref();
      }

      this.noticeTimers.push(timer);
    }
  }

  async sendSafe(message) {
    if (!this.talkClient) {
      return;
    }

    try {
      this.logger.log(`[channel:${this.channel.channelId}] send`, String(message || ""));
      await this.talkClient.send(String(message || "").trim());
      this.recordRecentChat(this.api.getLoginNickname() || "HARIBO AI", String(message || "").trim());
      this.logger.log(`[channel:${this.channel.channelId}] send ok`);
    } catch (error) {
      this.logger.error(`[channel:${this.channel.channelId}] send failed`, error?.message || error);
    }
  }

  async handleDisconnect(reason) {
    this.logger.log(`[channel:${this.channel.channelId}] disconnected`, reason);
    await this.cleanup();
  }

  async handleSystem(payload) {
    if (payload.code === "CCr") {
      const counter = payload?.entities?.counter || {};
      const userCount = Number(counter?.user || 0);
      const guestCount = Number(counter?.guest || 0);
      const socketCount = Number(counter?.user_socket || 0);
      this.liveViewerCount = Math.max(userCount + guestCount, socketCount, this.liveViewerCount || 0);
      this.logger.log(`[channel:${this.channel.channelId}] viewer count`, JSON.stringify({
        userCount,
        guestCount,
        socketCount,
        liveViewerCount: this.liveViewerCount
      }));
      return;
    }

    if (payload.code !== "CU1") {
      return;
    }

    const name = String(payload?.entities?.user?.name || "").trim();

    if (!name || !this.channel?.welcomeEnabled) {
      return;
    }

    const fanNicknames = new Set((this.channel?.fanNicknames || []).map((item) => String(item || "").trim()));

    if (fanNicknames.size > 0 && !fanNicknames.has(name)) {
      return;
    }

    const lastAt = this.lastWelcomeAtByName.get(name) || 0;

    if (Date.now() - lastAt < 5 * 60 * 1000) {
      return;
    }

    this.lastWelcomeAtByName.set(name, Date.now());

    const message = replaceTemplate(this.channel.welcomeMessage, {
      name,
      channelId: this.channel.channelId
    });

    await this.sendSafe(message);
  }

  async handleDonation(payload) {
    if (!this.channel?.donationThanksEnabled) {
      return;
    }

    const donorName = String(payload?.entities?.user?.name || "후원자").trim();
    const donationMeta = extractDonationMeta(payload);
    const donationKey = JSON.stringify({
      donorName,
      amount: donationMeta.amount,
      itemName: donationMeta.itemName,
      raw: Array.isArray(payload?.raw) ? payload.raw : [],
      args: Array.isArray(payload?.args) ? payload.args.map((item) => String(item || "")) : []
    });
    const now = Date.now();
    const lastSeenAt = this.recentDonationEventAt.get(donationKey) || 0;

    if (now - lastSeenAt < 5000) {
      this.logger.log(`[channel:${this.channel.channelId}] donation deduped`, donorName);
      return;
    }

    this.recentDonationEventAt.set(donationKey, now);

    if (this.recentDonationEventAt.size > 200) {
      for (const [key, seenAt] of this.recentDonationEventAt.entries()) {
        if (now - seenAt > 5 * 60 * 1000) {
          this.recentDonationEventAt.delete(key);
        }
      }
    }

    this.logger.log(`[channel:${this.channel.channelId}] donation`, JSON.stringify({
      donorName,
      amount: donationMeta.amount,
      itemName: donationMeta.itemName,
      raw: Array.isArray(payload?.raw) ? payload.raw : []
    }));
    const message = replaceTemplate(this.channel.donationThanksMessage, {
      name: donorName,
      channelId: this.channel.channelId
    });

    await this.sendSafe(message);
  }

  async handleChat(payload) {
    const userName = String(payload?.user?.name || "").trim();
    const userId = String(payload?.user?.id || "").trim();
    const message = String(payload?.message || "").trim();

    this.logger.log(`[channel:${this.channel.channelId}] recv`, JSON.stringify({
      userId,
      userName,
      message,
      messageId: payload?.messageId || null
    }));

    this.recordRecentChat(userName, message);

    if (!userName || !message) {
      return;
    }

    if (userName === this.api.getLoginNickname()) {
      return;
    }

    if (await this.handleAdminCommand({ userName, userId }, message)) {
      return;
    }

    if (message === "!업타임") {
      const uptimeSeconds = this.liveState?.startedAt
        ? Math.floor(Date.now() / 1000) - this.liveState.startedAt
        : 0;

      this.logger.log(`[channel:${this.channel.channelId}] command uptime`);
      await this.sendSafe(`⏱ 업타임: ${formatDuration(uptimeSeconds)}`);
      return;
    }

    if (message === "!명령어") {
      this.logger.log(`[channel:${this.channel.channelId}] command help`);
      const builtInCommands = ["!업타임", "!명령어", "!공지목록", "@질문"];
      const customKeywords = this.customCommands
        .map((command) => String(command?.keyword || "").trim())
        .filter(Boolean);
      const lines = [
        `기본 명령어: ${builtInCommands.join(", ")}`,
        "관리자 명령어: !명령추가 <키워드> <응답>, !명령삭제 <키워드>, !공지추가 <분> <메시지>, !공지삭제 <번호>",
        customKeywords.length > 0
          ? `등록 명령어: ${customKeywords.join(", ")}`
          : "등록 명령어: 없음"
      ];
      await this.sendSafe(lines.join("\n"));
      return;
    }

    if (message === "!공지목록") {
      this.logger.log(`[channel:${this.channel.channelId}] notice list`);
      await this.sendSafe(formatNoticeRows(this.channel?.notices || []));
      return;
    }

    const customCommand = this.findCustomCommand(message);

    if (customCommand) {
      this.logger.log(`[channel:${this.channel.channelId}] custom command`, customCommand.keyword);
      await this.sendSafe(customCommand.response);
      return;
    }

    if (this.channel?.aiEnabled !== false && message.startsWith(this.channel?.aiPrefix || "@")) {
      const prompt = message.slice((this.channel?.aiPrefix || "@").length).trim();

      if (!prompt) {
        this.logger.log(`[channel:${this.channel.channelId}] ai skipped empty prompt`);
        return;
      }

      this.logger.log(`[channel:${this.channel.channelId}] ai prompt`, prompt);
      const answer = await this.aiService.answer({
        channelLabel: this.channel?.label || this.channel?.channelId,
        userName,
        prompt,
        streamTitle: this.liveState?.title || "",
        bjName: this.liveState?.ownerName || this.channel?.label || "",
        viewerCount: this.liveViewerCount || this.recentViewerNames.length,
        viewerNames: this.recentViewerNames,
        recentChats: this.recentChats,
        customCommands: this.customCommands,
        aiMbti: this.channel?.aiMbti || "INTP",
        aiCustomPrompt: this.channel?.aiCustomPrompt || ""
      }).catch((error) => {
        this.logger.error(`[channel:${this.channel.channelId}] ai failed`, error?.message || error);
        return "지금은 AI 답변을 준비하지 못했어요.";
      });

      this.logger.log(`[channel:${this.channel.channelId}] ai answer`, answer);
      await this.sendSafe(answer);
    }
  }

  async handleAdminCommand({ userName, userId }, message) {
    if (!this.isAdmin({ name: userName, userId })) {
      return false;
    }

    if (message.startsWith("!공지추가 ")) {
      const match = message.match(/^!공지추가\s+(\d+)\s+(.+)$/);

      if (!match) {
        await this.sendSafe("사용법: !공지추가 <분> <메시지>");
        return true;
      }

      const [, intervalMinutesRaw, noticeMessage] = match;
      const intervalMinutes = Number.parseInt(intervalMinutesRaw, 10);
      const savedChannel = await addNotice(this.channel.channelId, {
        intervalMinutes,
        message: noticeMessage
      });
      this.updateChannel(savedChannel);
      await this.sendSafe(`📢 ${intervalMinutes}분 공지가 추가됐어요.`);
      return true;
    }

    if (message.startsWith("!공지삭제 ")) {
      const match = message.match(/^!공지삭제\s+(\d+)$/);

      if (!match) {
        await this.sendSafe("사용법: !공지삭제 <번호>");
        return true;
      }

      const noticeIndex = Number.parseInt(match[1], 10) - 1;
      const notices = Array.isArray(this.channel?.notices) ? this.channel.notices : [];
      const targetNotice = notices[noticeIndex];

      if (!targetNotice) {
        await this.sendSafe("해당 번호의 공지가 없어요.");
        return true;
      }

      const savedChannel = await removeNotice(this.channel.channelId, targetNotice.id);
      this.updateChannel(savedChannel);
      await this.sendSafe(`🗑 ${noticeIndex + 1}번 공지를 삭제했어요.`);
      return true;
    }

    if (message.startsWith("!명령삭제 ")) {
      const match = message.match(/^!명령삭제\s+(.+)$/);

      if (!match) {
        await this.sendSafe("사용법: !명령삭제 <키워드>");
        return true;
      }

      const keyword = String(match[1] || "").trim().replace(/^!+/, "");
      const normalizedKeyword = `!${keyword}`;
      const exists = this.customCommands.some((command) => {
        return String(command?.keyword || "").trim() === normalizedKeyword;
      });

      if (!exists) {
        await this.sendSafe(`해당 명령이 없어요: ${normalizedKeyword}`);
        return true;
      }

      const savedChannel = await removeCustomCommand(this.channel.channelId, keyword);
      this.updateChannel(savedChannel);
      await this.sendSafe(`🗑 ${normalizedKeyword} 명령을 삭제했어요.`);
      return true;
    }

    if (message.startsWith("!명령추가 ")) {
      const match = message.match(/^!명령추가\s+(\S+)\s+(.+)$/);

      if (!match) {
        await this.sendSafe("사용법: !명령추가 <키워드> <응답>");
        return true;
      }

      const [, keyword, response] = match;

      const savedChannel = await upsertCustomCommand(this.channel.channelId, {
        keyword: `!${String(keyword || "").replace(/^!+/, "").trim()}`,
        response
      });
      this.updateChannel(savedChannel);
      await this.sendSafe(`✅ !${String(keyword || "").replace(/^!+/, "").trim()} 명령을 등록했어요.`);
      return true;
    }

    return false;
  }
}

class BotManager {
  constructor({ api, aiService, logger = console }) {
    this.api = api;
    this.aiService = aiService;
    this.logger = logger;
    this.channelMap = new Map();
    this.syncTimer = null;
    this.pollTimer = null;
  }

  async syncChannels() {
    const channels = await listChannels();
    const enabledIds = new Set();

    for (const channel of channels) {
      if (!channel?.enabled) {
        continue;
      }

      enabledIds.add(String(channel.channelId));

      if (this.channelMap.has(channel.channelId)) {
        this.channelMap.get(channel.channelId).updateChannel(channel);
      } else {
        this.channelMap.set(channel.channelId, new ChannelRuntime({
          api: this.api,
          aiService: this.aiService,
          channel,
          logger: this.logger
        }));
      }
    }

    for (const [channelId, runtime] of this.channelMap.entries()) {
      if (enabledIds.has(channelId)) {
        continue;
      }

      await runtime.stop();
      this.channelMap.delete(channelId);
    }
  }

  async pollChannels() {
    for (const runtime of this.channelMap.values()) {
      await runtime.poll();

      if (runtime.talkClient) {
        await runtime.refreshViewerSnapshot();
      }
    }
  }

  async start() {
    await this.api.login();
    await this.syncChannels();
    await this.pollChannels();

    this.syncTimer = setInterval(() => {
      this.syncChannels().catch((error) => {
        this.logger.error("syncChannels failed", error?.message || error);
      });
    }, config.bot.syncIntervalMs);

    this.pollTimer = setInterval(() => {
      this.pollChannels().catch((error) => {
        this.logger.error("pollChannels failed", error?.message || error);
      });
    }, config.bot.livePollIntervalMs);
  }

  async stop() {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    for (const runtime of this.channelMap.values()) {
      await runtime.stop();
    }

    this.channelMap.clear();
  }

  async getDashboardState() {
    const channels = await listChannels();

    return channels.map((channel) => {
      const runtime = this.channelMap.get(channel.channelId);

      return {
        channelId: channel.channelId,
        label: channel.label || channel.channelId,
        enabled: channel.enabled !== false,
        notices: Array.isArray(channel.notices) ? channel.notices : [],
        fanNicknames: Array.isArray(channel.fanNicknames) ? channel.fanNicknames : [],
        welcomeEnabled: channel.welcomeEnabled !== false,
        aiEnabled: channel.aiEnabled !== false,
        liveConnected: !!runtime?.talkClient,
        liveTitle: runtime?.liveState?.title || "",
        liveStartedAt: runtime?.liveState?.startedAt || null
      };
    });
  }

  async saveChannel(input) {
    const saved = await upsertChannel(input);
    await this.syncChannels();
    return saved;
  }

  async updateChannel(channelId, patch) {
    const saved = await patchChannel(channelId, patch);
    await this.syncChannels();
    return saved;
  }
}

module.exports = {
  BotManager
};
