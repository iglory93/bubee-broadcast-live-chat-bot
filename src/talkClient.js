const { io } = require("socket.io-client");
const { parseEntityBundle } = require("./bubeeEntityParser");
const { decodeJwtPayload } = require("./bubeeApi");

class TalkClient {
  constructor({ api, channelId, logger = console }) {
    this.api = api;
    this.channelId = String(channelId);
    this.logger = logger;
    this.socket = null;
    this.handlers = {
      chat: new Set(),
      system: new Set(),
      donation: new Set(),
      disconnect: new Set(),
      debug: new Set()
    };
  }

  on(type, handler) {
    if (!this.handlers[type]) {
      throw new Error(`unsupported_handler:${type}`);
    }

    this.handlers[type].add(handler);
  }

  emit(type, payload) {
    for (const handler of this.handlers[type] || []) {
      Promise.resolve()
        .then(() => handler(payload))
        .catch((error) => {
          this.logger.error(`[talk:${this.channelId}] handler error`, type, error?.message || error);
        });
    }
  }

  async connect() {
    const socketInfo = await this.api.requestSocketToken();
    const socketToken = String(socketInfo?.token || "").trim();
    const socketHost = String(socketInfo?.socket_host || "").trim();
    const payload = decodeJwtPayload(socketToken);

    if (!socketToken || !socketHost || !payload?.iss) {
      throw new Error("socket_token_invalid");
    }

    const url = `${socketHost}/${payload.iss}`;

    this.socket = io(url, {
      path: "/mintalk/",
      auth: {
        token: socketToken
      },
      transports: ["websocket"],
      timeout: 10000,
      reconnection: false
    });

    await new Promise((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        this.socket.off("connect", onConnect);
        this.socket.off("connect_error", onError);
        this.socket.off("disconnect", onDisconnectBeforeJoin);
      };

      const onConnect = async () => {
        try {
          const ack = await this.socket.timeout(10000).emitWithAck("join", this.channelId);

          if (!String(ack || "").startsWith("ok|")) {
            throw new Error(`join_failed:${ack}`);
          }

          this.wireSocketEvents();
          cleanup();
          settled = true;
          resolve(parseEntityBundle(String(ack).slice(3)));
        } catch (error) {
          cleanup();
          settled = true;
          reject(error);
        }
      };

      const onError = (error) => {
        if (settled) {
          return;
        }

        cleanup();
        settled = true;
        reject(error);
      };

      const onDisconnectBeforeJoin = (reason) => {
        if (settled) {
          return;
        }

        cleanup();
        settled = true;
        reject(new Error(`socket_disconnected:${reason}`));
      };

      this.socket.once("connect", onConnect);
      this.socket.once("connect_error", onError);
      this.socket.once("disconnect", onDisconnectBeforeJoin);
    });
  }

  wireSocketEvents() {
    this.socket.on("talk", (messageId, raw, entityBundle) => {
      const separatorIndex = String(raw || "").indexOf("|");
      const channelId = separatorIndex >= 0 ? String(raw).slice(0, separatorIndex) : this.channelId;
      const message = separatorIndex >= 0 ? String(raw).slice(separatorIndex + 1) : String(raw || "");
      const entities = parseEntityBundle(String(entityBundle || ""));

      this.emit("chat", {
        messageId: Number(messageId),
        channelId,
        message,
        user: entities.user || null,
        userChannel: entities.user_channel || null,
        raw: {
          messageId,
          raw,
          entityBundle
        }
      });
    });

    this.socket.on("sys", (payload) => {
      const raw = String(payload || "");
      const separatorIndex = raw.indexOf("|");
      const code = separatorIndex >= 0 ? raw.slice(0, separatorIndex) : raw;
      const entityPayload = separatorIndex >= 0 ? raw.slice(separatorIndex + 1) : "";
      const entities = parseEntityBundle(entityPayload);

      this.emit("system", {
        code,
        entities,
        raw
      });
    });

    this.socket.on("dn", (...args) => {
      const donor = args.find((item) => typeof item === "string" && item.startsWith("G"));
      const entities = donor ? parseEntityBundle(donor) : {};

      this.emit("donation", {
        args,
        entities,
        raw: args.map((item) => String(item || ""))
      });
    });

    this.socket.onAny((eventName, ...args) => {
      if (["talk", "sys", "dn", "connect", "disconnect"].includes(eventName)) {
        return;
      }

      this.emit("debug", {
        eventName,
        args
      });
    });

    this.socket.on("disconnect", (reason) => {
      this.emit("disconnect", { reason });
    });
  }

  async send(message) {
    if (!this.socket?.connected) {
      throw new Error("socket_not_connected");
    }

    const ack = await this.socket.timeout(10000).emitWithAck("talk", `${this.channelId}|${message}`);

    if (!String(ack || "").startsWith("ok")) {
      throw new Error(`send_failed:${ack}`);
    }
  }

  async close() {
    if (!this.socket) {
      return;
    }

    this.socket.disconnect();
    this.socket = null;
  }
}

module.exports = {
  TalkClient
};
