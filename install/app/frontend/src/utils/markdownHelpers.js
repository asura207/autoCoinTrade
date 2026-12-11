export function isControlJsonSnippet(text) {
  if (!text || typeof text !== "string") return false;
  const hasBotOverrides = text.includes('"bot_overrides"') || text.includes("bot_overrides");
  const hasRegime = text.includes('"market_regime"');
  const hasAction = text.includes('"recommended_action"');
  const hasSentiment = text.includes('"sentiment_score"');
  const hasMult = text.includes('"position_size_multiplier"');
  const hasRisk = text.includes('"risk_alert"');
  const hitCount = [hasBotOverrides, hasRegime, hasAction, hasSentiment, hasMult, hasRisk].filter(Boolean).length;
  return hasBotOverrides || hitCount >= 2;
}

/**
 * [Antigravity-Doc] SSE 스트리밍/저장된 AI 브리핑 마크다운에서 시스템 제어용 JSON 블록을 제거해 사람 친화적 텍스트로 정제한다.
 * - 1단계: 닫힌 ```json ... ``` 제어 블록 제거
 * - 2단계: 스트리밍 도중 아직 닫히지 않은 미완성 제어 JSON 블록 숨김 처리 (`isReceivingControlJson = true`)
 * - 3단계: 코드 펜스 없이 본문 말미에 붙은 원시 JSON 객체 제거
 * - 4단계: 제어 JSON 직전의 안내 헤더 및 잔여 구분선(`---`) 정리
 * @param {string} content - 원본 AI 마크다운 문자열
 * @param {boolean} [isStreaming=false] - 현재 SSE 스트리밍 수신 중 여부
 * @returns {{cleanedText: string, isReceivingControlJson: boolean}} 정제된 마크다운과 제어 JSON 수신 상태
 */
export function sanitizeBriefingMarkdown(content, isStreaming = false) {
  if (!content || typeof content !== "string") {
    return { cleanedText: "", isReceivingControlJson: false };
  }
  let cleaned = content;
  let isReceivingControlJson = false;

  // 1) 닫힌 JSON 제어 코드 블록 제거
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, body) => {
    return isControlJsonSnippet(body) ? "" : full;
  });

  // 2) 미완성/잘린 JSON 제어 코드 블록 제거 (스트리밍 중 제어 JSON 출력 구간 포함)
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]*)$/i, (full, body) => {
    const trimmedBody = String(body || "").trim();
    if (
      !trimmedBody ||
      trimmedBody.startsWith("{") ||
      isControlJsonSnippet(trimmedBody) ||
      (isStreaming && /^```json/i.test(full.trim()))
    ) {
      isReceivingControlJson = true;
      return "";
    }
    return full;
  });

  // 3) 코드 펜스 없이 본문 끝에 붙은 원시 제어 JSON 객체 제거
  const trailingRawJsonMatch = cleaned.match(
    /\n\s*(\{\s*"(?:sentiment_score|market_regime|risk_alert|recommended_action|bot_overrides)"[\s\S]*)$/
  );
  if (trailingRawJsonMatch && isControlJsonSnippet(trailingRawJsonMatch[1])) {
    isReceivingControlJson = true;
    cleaned = cleaned.slice(0, trailingRawJsonMatch.index);
  }

  // 4) 제어 JSON 블록 앞의 안내 헤더 및 끝 구분선 정리
  cleaned = cleaned
    .replace(/###\s*\[?(?:구조화|JSON\s*제어).*$/gim, "")
    .replace(/(?:\r?\n\s*---\s*)+$/g, "")
    .trim();

  return { cleanedText: cleaned, isReceivingControlJson };
}

/**
 * [Antigravity-Doc] AI 시황/뉴스 브리핑 전용 경량 마크다운 렌더러 컴포넌트
 * - `sanitizeBriefingMarkdown`으로 제어 JSON을 실시간 필터링한 뒤 제목(#~###), 불릿 리스트, 코드블록, 인라인 강조(**bold**, `code`)를 렌더링한다.
 * - 스트리밍 중(`isStreaming=true`)에는 깜빡이는 커서와 제어 파라미터 반영 안내를 표시한다.
 * @param {{content: string, isStreaming?: boolean}} props
 */

/**
 * [Antigravity-Doc] 프로젝트 변경 이력(`history.md`) 모달용 경량 마크다운 → HTML 변환기
 * - HTML 이스케이프 후 테이블(`| ... |`), 제목(`#`~`###`), 인용구(`>`), 다단계 리스트, 인라인 볼드/코드/이탤릭을 변환한다.
 * @param {string} md - 원본 마크다운 문자열
 * @returns {string} 렌더링용 HTML 문자열
 */
export function renderSimpleMarkdown(md) {
  if (!md) return "";
  const lines = md.split(/\r?\n/);
  const out = [];
  let inTable = false;
  let tableHeader = [];
  let tableRows = [];

  const flushTable = () => {
    if (inTable) {
      out.push(
        `<table class="history-table"><thead><tr>${tableHeader
          .map((th) => `<th>${th}</th>`)
          .join("")}</tr></thead><tbody>${tableRows
          .map((row) => `<tr>${row.map((td) => `<td>${td}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
      inTable = false;
      tableHeader = [];
      tableRows = [];
    }
  };

  const inlineFormat = (text) => {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => inlineFormat(c.trim()));
      if (cells.every((c) => /^:?-+:?$/.test(c.replace(/&lt;|&gt;/g, "")))) {
        continue;
      }
      if (!inTable) {
        inTable = true;
        tableHeader = cells;
      } else {
        tableRows.push(cells);
      }
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      out.push("<div style='height: 8px;'></div>");
      continue;
    }

    if (trimmed.startsWith("### ")) {
      out.push(`<h3>${inlineFormat(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith("## ")) {
      out.push(`<h2>${inlineFormat(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith("# ")) {
      out.push(`<h1>${inlineFormat(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith("> ")) {
      out.push(`<blockquote>${inlineFormat(trimmed.slice(2))}</blockquote>`);
    } else if (trimmed.startsWith("---")) {
      out.push("<hr style='border:none; border-top:1px solid rgba(255,255,255,0.1); margin:16px 0;' />");
    } else if (/^ {4,}-\s/.test(rawLine)) {
      out.push(`<div style='padding-left:48px; margin:2px 0; color:#64748b;'>▪ ${inlineFormat(rawLine.replace(/^ {4,}-\s/, ""))}</div>`);
    } else if (/^ {2,3}-\s/.test(rawLine)) {
      out.push(`<div style='padding-left:32px; margin:2px 0; color:#94a3b8;'>◦ ${inlineFormat(rawLine.replace(/^ {2,3}-\s/, ""))}</div>`);
    } else if (trimmed.startsWith("- ")) {
      out.push(`<div style='padding-left:16px; margin:3px 0;'>• ${inlineFormat(trimmed.slice(2))}</div>`);
    } else {
      out.push(`<p style='margin: 4px 0;'>${inlineFormat(trimmed)}</p>`);
    }
  }
  flushTable();

  return out.join("\n");
}
