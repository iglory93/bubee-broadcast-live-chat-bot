const express = require("express");
const {
  listChannels,
  deleteChannel,
  removeNotice
} = require("./channelStore");

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderPage(rows) {
  const cards = rows.map((row) => {
    const notices = (row.notices || []).map((notice) => `
      <li>
        <span>${escapeHtml(notice.intervalMinutes)}분</span>
        <span>${escapeHtml(notice.message)}</span>
        <button data-remove-notice="${escapeHtml(row.channelId)}:${escapeHtml(notice.id)}">삭제</button>
      </li>
    `).join("");

    const fanNicknames = (row.fanNicknames || []).join(", ");

    return `
      <article class="card">
        <div class="card-head">
          <div>
            <h3>${escapeHtml(row.label || row.channelId)}</h3>
            <p class="muted">채널ID ${escapeHtml(row.channelId)}</p>
          </div>
          <div class="status ${row.liveConnected ? "live" : "idle"}">
            ${row.liveConnected ? "LIVE 연결됨" : "대기중"}
          </div>
        </div>
        <p class="title">${escapeHtml(row.liveTitle || "현재 연결된 방송 없음")}</p>
        <p class="muted">팬 닉네임: ${escapeHtml(fanNicknames || "-")}</p>
        <p class="muted">AI: ${row.aiEnabled ? "사용" : "꺼짐"} / 웰컴: ${row.welcomeEnabled ? "사용" : "꺼짐"}</p>
        <ul class="notice-list">${notices || "<li class='muted'>등록된 공지 없음</li>"}</ul>
        <div class="actions">
          <button data-delete-channel="${escapeHtml(row.channelId)}">채널 삭제</button>
        </div>
      </article>
    `;
  }).join("");

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bubee Manager</title>
  <style>
    :root {
      --bg: #f5efe4;
      --panel: rgba(255,255,255,0.78);
      --ink: #1f2937;
      --muted: #6b7280;
      --line: rgba(31,41,55,0.14);
      --accent: #e85d3f;
      --accent-dark: #bb4026;
      --ok: #0e9f6e;
      --shadow: 0 24px 60px rgba(56, 36, 18, 0.16);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Pretendard", "Apple SD Gothic Neo", sans-serif;
      color: var(--ink);
      background:
        radial-gradient(circle at top left, rgba(232,93,63,0.16), transparent 28%),
        radial-gradient(circle at top right, rgba(14,159,110,0.14), transparent 22%),
        linear-gradient(180deg, #fbf6ee 0%, var(--bg) 100%);
      min-height: 100vh;
    }
    .shell {
      max-width: 1120px;
      margin: 0 auto;
      padding: 36px 20px 60px;
    }
    .hero {
      display: grid;
      gap: 14px;
      margin-bottom: 22px;
    }
    .eyebrow {
      letter-spacing: 0.16em;
      text-transform: uppercase;
      font-size: 12px;
      color: var(--accent);
      font-weight: 700;
    }
    h1 {
      margin: 0;
      font-size: clamp(32px, 5vw, 54px);
      line-height: 0.95;
    }
    .hero p {
      margin: 0;
      color: var(--muted);
      max-width: 720px;
    }
    .panel {
      background: var(--panel);
      backdrop-filter: blur(12px);
      border: 1px solid var(--line);
      border-radius: 24px;
      box-shadow: var(--shadow);
    }
    .form-panel {
      display: grid;
      gap: 14px;
      padding: 22px;
      margin-bottom: 24px;
    }
    .grid {
      display: grid;
      gap: 12px;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    }
    input, textarea {
      width: 100%;
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 12px 14px;
      font: inherit;
      background: rgba(255,255,255,0.85);
    }
    textarea { min-height: 90px; resize: vertical; }
    label {
      display: grid;
      gap: 8px;
      font-size: 14px;
      color: var(--muted);
    }
    .checks {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
    }
    .checks label {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--ink);
    }
    button {
      border: 0;
      border-radius: 999px;
      background: var(--accent);
      color: white;
      font: inherit;
      font-weight: 700;
      padding: 12px 16px;
      cursor: pointer;
    }
    button:hover { background: var(--accent-dark); }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 18px;
    }
    .card {
      padding: 20px;
      display: grid;
      gap: 14px;
    }
    .card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .card h3 {
      margin: 0;
      font-size: 22px;
    }
    .muted {
      color: var(--muted);
      margin: 0;
      font-size: 14px;
    }
    .title {
      margin: 0;
      font-weight: 600;
    }
    .status {
      white-space: nowrap;
      border-radius: 999px;
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 700;
      background: rgba(31,41,55,0.08);
    }
    .status.live {
      background: rgba(14,159,110,0.14);
      color: var(--ok);
    }
    .notice-list {
      list-style: none;
      padding: 0;
      margin: 0;
      display: grid;
      gap: 8px;
    }
    .notice-list li {
      display: flex;
      align-items: center;
      gap: 10px;
      justify-content: space-between;
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 10px 12px;
      background: rgba(255,255,255,0.72);
    }
    .notice-list button,
    .actions button {
      padding: 8px 12px;
      font-size: 13px;
    }
    @media (max-width: 720px) {
      .card-head,
      .notice-list li {
        flex-direction: column;
        align-items: stretch;
      }
    }
  </style>
</head>
<body>
  <main class="shell">
    <section class="hero">
      <span class="eyebrow">Bubee Broadcast Live Chat</span>
      <h1>매니저 프로그램</h1>
      <p>채널 등록, 팬 웰컴, 공지 주기, AI 멘션, 후원 감사 인사를 한 곳에서 관리합니다.</p>
    </section>

    <section class="panel form-panel">
      <form id="channel-form">
        <div class="grid">
          <label>채널 ID
            <input name="channelId" placeholder="예: 115662" required />
          </label>
          <label>표시 이름
            <input name="label" placeholder="예: 비비윤" />
          </label>
          <label>팬 닉네임 목록
            <input name="fanNicknames" placeholder="쉼표로 구분" />
          </label>
          <label>관리자 닉네임 목록
            <input name="adminNicknames" placeholder="쉼표로 구분" />
          </label>
        </div>
        <div class="grid">
          <label>웰컴 메시지
            <input name="welcomeMessage" value="{name}님 어서오세요!" />
          </label>
          <label>후원 감사 메시지
            <input name="donationThanksMessage" value="{name}님 후원 감사합니다!" />
          </label>
          <label>AI MBTI
            <input name="aiMbti" value="INTP" />
          </label>
        </div>
        <label>AI 추가 성격 지시문
          <textarea name="aiCustomPrompt" placeholder="예: 비꼬는 맛을 조금 더 세게, 하지만 선은 넘지 말 것"></textarea>
        </label>
        <div class="checks">
          <label><input type="checkbox" name="welcomeEnabled" checked /> 웰컴 사용</label>
          <label><input type="checkbox" name="aiEnabled" checked /> AI 사용</label>
          <label><input type="checkbox" name="donationThanksEnabled" checked /> 후원 감사 사용</label>
          <label><input type="checkbox" name="enabled" checked /> 채널 활성화</label>
        </div>
        <button type="submit">채널 저장</button>
      </form>
    </section>

    <section class="cards">${cards || "<div class='panel card'><p class='muted'>등록된 채널이 없습니다.</p></div>"}</section>
  </main>
  <script>
    const form = document.getElementById("channel-form");

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const body = {
        channelId: data.get("channelId"),
        label: data.get("label"),
        fanNicknames: String(data.get("fanNicknames") || "").split(",").map(v => v.trim()).filter(Boolean),
        adminNicknames: String(data.get("adminNicknames") || "").split(",").map(v => v.trim()).filter(Boolean),
        welcomeMessage: data.get("welcomeMessage"),
        donationThanksMessage: data.get("donationThanksMessage"),
        aiMbti: data.get("aiMbti"),
        aiCustomPrompt: data.get("aiCustomPrompt"),
        welcomeEnabled: data.get("welcomeEnabled") === "on",
        aiEnabled: data.get("aiEnabled") === "on",
        donationThanksEnabled: data.get("donationThanksEnabled") === "on",
        enabled: data.get("enabled") === "on"
      };
      await fetch("/api/channels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      location.reload();
    });

    document.addEventListener("click", async (event) => {
      const deleteChannelId = event.target?.getAttribute("data-delete-channel");
      const removeNotice = event.target?.getAttribute("data-remove-notice");

      if (deleteChannelId) {
        await fetch("/api/channels/" + encodeURIComponent(deleteChannelId), { method: "DELETE" });
        location.reload();
      }

      if (removeNotice) {
        const [channelId, noticeId] = removeNotice.split(":");
        await fetch("/api/channels/" + encodeURIComponent(channelId) + "/notices/" + encodeURIComponent(noticeId), { method: "DELETE" });
        location.reload();
      }
    });
  </script>
</body>
</html>`;
}

function createWebServer({ botManager }) {
  const app = express();
  app.use(express.json());

  app.get("/", async (req, res) => {
    const rows = await botManager.getDashboardState();
    res.type("html").send(renderPage(rows));
  });

  app.get("/api/channels", async (req, res) => {
    res.json(await listChannels());
  });

  app.post("/api/channels", async (req, res) => {
    const saved = await botManager.saveChannel(req.body || {});
    res.status(201).json(saved);
  });

  app.patch("/api/channels/:channelId", async (req, res) => {
    const saved = await botManager.updateChannel(req.params.channelId, req.body || {});
    res.json(saved);
  });

  app.delete("/api/channels/:channelId", async (req, res) => {
    await deleteChannel(req.params.channelId);
    await botManager.syncChannels();
    res.status(204).end();
  });

  app.delete("/api/channels/:channelId/notices/:noticeId", async (req, res) => {
    await removeNotice(req.params.channelId, req.params.noticeId);
    await botManager.syncChannels();
    res.status(204).end();
  });

  return app;
}

module.exports = {
  createWebServer
};
