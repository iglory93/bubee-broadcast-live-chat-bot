const crypto = require("crypto");
const { getDb } = require("./db");

const COLLECTION_NAME = "channels";

function normalizeNicknameList(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => String(item || "").trim())
    .filter(Boolean);
}

function normalizeNotices(notices) {
  if (!Array.isArray(notices)) {
    return [];
  }

  return notices
    .map((notice) => ({
      id: String(notice?.id || crypto.randomUUID()),
      enabled: notice?.enabled !== false,
      intervalMinutes: Math.max(1, Number.parseInt(String(notice?.intervalMinutes || 0), 10) || 0),
      message: String(notice?.message || "").trim()
    }))
    .filter((notice) => notice.intervalMinutes > 0 && notice.message);
}

function normalizeCustomCommands(commands) {
  if (!Array.isArray(commands)) {
    return [];
  }

  const map = new Map();

  for (const command of commands) {
    const keywordBody = String(command?.keyword || "").trim().replace(/^!+/, "");
    const response = String(command?.response || "").trim();

    if (!keywordBody || !response) {
      continue;
    }

    const normalizedKeyword = `!${keywordBody}`;

    map.set(normalizedKeyword, {
      id: String(command?.id || crypto.randomUUID()),
      keyword: normalizedKeyword,
      response
    });
  }

  return Array.from(map.values());
}

function buildChannelDocument(input) {
  const channelId = String(input?.channelId || "").trim();

  if (!channelId) {
    throw new Error("channel_id_required");
  }

  return {
    channelId,
    label: String(input?.label || "").trim(),
    enabled: input?.enabled !== false,
    welcomeEnabled: input?.welcomeEnabled !== false,
    welcomeMessage: String(input?.welcomeMessage || "{name}님 어서오세요!").trim(),
    fanNicknames: normalizeNicknameList(input?.fanNicknames),
    adminNicknames: normalizeNicknameList(input?.adminNicknames),
    aiEnabled: input?.aiEnabled !== false,
    aiPrefix: String(input?.aiPrefix || "@").trim() || "@",
    aiMbti: String(input?.aiMbti || "INTP").trim() || "INTP",
    aiCustomPrompt: String(input?.aiCustomPrompt || "").trim(),
    donationThanksEnabled: input?.donationThanksEnabled !== false,
    donationThanksMessage: String(input?.donationThanksMessage || "{name}님 후원 감사합니다!").trim(),
    customCommands: normalizeCustomCommands(input?.customCommands),
    notices: normalizeNotices(input?.notices),
    updatedAt: new Date()
  };
}

async function getCollection() {
  const db = await getDb();
  const collection = db.collection(COLLECTION_NAME);
  await collection.createIndex({ channelId: 1 }, { unique: true });
  return collection;
}

async function listChannels() {
  const collection = await getCollection();
  return collection.find({}).sort({ channelId: 1 }).toArray();
}

async function upsertChannel(input) {
  const collection = await getCollection();
  const doc = buildChannelDocument(input);

  await collection.updateOne(
    { channelId: doc.channelId },
    {
      $set: doc,
      $setOnInsert: {
        createdAt: new Date()
      }
    },
    { upsert: true }
  );

  return collection.findOne({ channelId: doc.channelId });
}

async function patchChannel(channelId, patch) {
  const collection = await getCollection();
  const current = await collection.findOne({ channelId: String(channelId) });

  if (!current) {
    throw new Error("channel_not_found");
  }

  const merged = {
    ...current,
    ...patch
  };

  return upsertChannel(merged);
}

async function deleteChannel(channelId) {
  const collection = await getCollection();
  await collection.deleteOne({ channelId: String(channelId) });
}

async function addNotice(channelId, noticeInput) {
  const current = await patchChannel(channelId, {});
  const notices = normalizeNotices([
    ...(current?.notices || []),
    {
      id: crypto.randomUUID(),
      enabled: true,
      intervalMinutes: noticeInput?.intervalMinutes,
      message: noticeInput?.message
    }
  ]);

  return patchChannel(channelId, { notices });
}

async function removeNotice(channelId, noticeId) {
  const current = await patchChannel(channelId, {});
  const notices = (current?.notices || []).filter((notice) => String(notice.id) !== String(noticeId));
  return patchChannel(channelId, { notices });
}

async function upsertCustomCommand(channelId, commandInput) {
  const current = await patchChannel(channelId, {});
  const commands = normalizeCustomCommands([
    ...(current?.customCommands || []),
    {
      id: crypto.randomUUID(),
      keyword: commandInput?.keyword,
      response: commandInput?.response
    }
  ]);

  return patchChannel(channelId, { customCommands: commands });
}

async function removeCustomCommand(channelId, keyword) {
  const current = await patchChannel(channelId, {});
  const normalizedKeyword = `!${String(keyword || "").trim().replace(/^!+/, "")}`;
  const commands = (current?.customCommands || []).filter((command) => {
    return String(command?.keyword || "").trim() !== normalizedKeyword;
  });

  return patchChannel(channelId, { customCommands: commands });
}

module.exports = {
  listChannels,
  upsertChannel,
  patchChannel,
  deleteChannel,
  addNotice,
  removeNotice,
  upsertCustomCommand,
  removeCustomCommand
};
