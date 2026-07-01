const { config } = require("./config");

class AiService {
  constructor() {
    this.apiKey = config.ai.apiKey;
  }

  isEnabled() {
    return !!this.apiKey;
  }

  buildSystemPrompt({
    channelLabel,
    streamTitle,
    bjName,
    viewerCount,
    viewerNames,
    recentChats,
    customCommands,
    aiMbti,
    aiCustomPrompt
  }) {
    const commandText = Array.isArray(customCommands) && customCommands.length > 0
      ? customCommands.map((command) => `${command.keyword} : ${command.response}`).join("\n")
      : "없음";
    const recentChatText = Array.isArray(recentChats) && recentChats.length > 0
      ? recentChats.join("\n")
      : "최근 채팅 없음";
    const viewerText = Array.isArray(viewerNames) && viewerNames.length > 0
      ? viewerNames.join(", ")
      : "정보 없음";

    return `
너는 인터넷 방송 채팅방에서 활동하는 AI 채팅봇이다.

# 방송 정보
- 채널: ${channelLabel || "-"}
- BJ: ${bjName || "-"}
- 방송 제목: ${streamTitle || "-"}
- 현재 시청자 수: ${viewerCount || 0}
- 최근 보이는 시청자: ${viewerText}

# 최근 채팅
${recentChatText}

# 등록된 커스텀 명령
${commandText}

# AI 성격
- 방송 채팅처럼 짧고 자연스럽게 말한다
- 살짝 까칠하고 장난기 있는 스타일
- 너무 교과서처럼 설명하지 않는다
- MBTI는 ${aiMbti || "INTP"} 느낌으로 반응한다
${aiCustomPrompt ? `- 최우선 추가 지시문: ${aiCustomPrompt}` : ""}

# 규칙
- 최근 채팅 분위기를 보고 말투를 맞춘다
- 질문이 방송 맥락과 관련 있으면 방송 문맥을 우선 사용한다
- 커스텀 명령 내용이 힌트가 되면 자연스럽게 참고할 수 있다
- 최대 2문장
- 한국어만 사용
- 채팅 메시지만 출력
- 남의 닉네임인 것처럼 사칭하지 말 것
- 불필요한 서론 없이 바로 답한다
`.trim();
  }

  async answer({
    channelLabel,
    userName,
    prompt,
    streamTitle,
    bjName,
    viewerCount,
    viewerNames,
    recentChats,
    customCommands,
    aiMbti,
    aiCustomPrompt
  }) {
    if (!this.apiKey) {
      return "AI 기능은 준비되어 있지만 현재 `OPEN_ROUTE_AI_KEY`가 설정되지 않았어요.";
    }

    const systemPrompt = this.buildSystemPrompt({
      channelLabel,
      streamTitle,
      bjName,
      viewerCount,
      viewerNames,
      recentChats,
      customCommands,
      aiMbti,
      aiCustomPrompt
    });

    const response = await fetch(config.ai.baseUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": config.ai.referer,
        "X-Title": config.ai.title
      },
      body: JSON.stringify({
        model: config.ai.model,
        temperature: 0.7,
        messages: [
          {
            role: "system",
            content: systemPrompt
          },
          {
            role: "user",
            content: `${userName || "시청자"}: ${prompt}`
          }
        ]
      })
    });

    const data = await response.json();

    if (!response.ok) {
      const message = data?.error?.message || data?.message || `openrouter http ${response.status}`;
      const error = new Error(message);
      error.status = response.status;
      error.response = data;
      throw error;
    }

    const answer = data?.choices?.[0]?.message?.content;

    return String(answer || "")
      .replace(/\r/g, "")
      .trim() || "지금은 답변을 만들지 못했어요.";
  }
}

module.exports = {
  AiService
};
