import React from "react";
import { sanitizeBriefingMarkdown } from "../../utils/markdownHelpers.js";

export default function MarkdownViewer({ content, isStreaming = false }) {
  if (!content) return null;
  const { cleanedText, isReceivingControlJson } = sanitizeBriefingMarkdown(content, isStreaming);
  if (!cleanedText && !isReceivingControlJson) return null;

  const lines = cleanedText.split("\n");
  const elements = [];
  let currentList = [];
  let inCodeBlock = false;
  let codeBlockLines = [];

  const flushList = () => {
    if (currentList.length > 0) {
      elements.push(
        <ul key={`ul-${elements.length}`} style={{ margin: "8px 0 12px 20px", paddingLeft: "10px", lineHeight: "1.7" }}>
          {currentList.map((item, idx) => (
            <li key={idx} style={{ marginBottom: "4px", color: "#e2e8f0" }}>{renderFormattedText(item)}</li>
          ))}
        </ul>
      );
      currentList = [];
    }
  };

  const flushCodeBlock = () => {
    if (codeBlockLines.length > 0) {
      elements.push(
        <pre
          key={`pre-${elements.length}`}
          style={{
            margin: "8px 0 12px",
            padding: "10px 12px",
            borderRadius: "6px",
            background: "rgba(15, 23, 42, 0.85)",
            border: "1px solid rgba(148, 163, 184, 0.2)",
            overflowX: "auto",
            fontSize: "12px",
            lineHeight: "1.55",
            color: "#cbd5e1",
          }}
        >
          <code>{codeBlockLines.join("\n")}</code>
        </pre>
      );
      codeBlockLines = [];
    }
  };

  const renderFormattedText = (text) => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={i} style={{ color: "#38bdf8", fontWeight: 700 }}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={i}
            style={{
              background: "rgba(99, 102, 241, 0.16)",
              color: "#e0e7ff",
              padding: "1px 5px",
              borderRadius: "4px",
              fontSize: "12px",
              fontFamily: "monospace",
            }}
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      flushList();
      if (inCodeBlock) {
        flushCodeBlock();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      return;
    }

    if (inCodeBlock) {
      codeBlockLines.push(rawLine);
      return;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      currentList.push(line.replace(/^\s*[-*]\s+/, ""));
      return;
    }
    flushList();

    if (trimmed === "---" || trimmed === "***") {
      elements.push(
        <hr
          key={index}
          style={{ border: "none", borderTop: "1px solid rgba(255, 255, 255, 0.08)", margin: "12px 0" }}
        />
      );
    } else if (trimmed.startsWith("### ")) {
      elements.push(
        <h4 key={index} style={{ fontSize: "15px", fontWeight: 700, color: "#cbd5e1", margin: "14px 0 6px" }}>
          {renderFormattedText(trimmed.slice(4))}
        </h4>
      );
    } else if (trimmed.startsWith("## ")) {
      elements.push(
        <h3 key={index} style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", margin: "18px 0 8px", borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: "6px" }}>
          {renderFormattedText(trimmed.slice(3))}
        </h3>
      );
    } else if (trimmed.startsWith("# ")) {
      elements.push(
        <h2 key={index} style={{ fontSize: "18px", fontWeight: 800, color: "#38bdf8", margin: "20px 0 10px" }}>
          {renderFormattedText(trimmed.slice(2))}
        </h2>
      );
    } else if (trimmed.length === 0) {
      elements.push(<div key={index} style={{ height: "6px" }} />);
    } else {
      elements.push(
        <p key={index} style={{ margin: "4px 0", lineHeight: "1.65", color: "#cbd5e1" }}>
          {renderFormattedText(line)}
        </p>
      );
    }
  });

  flushList();
  flushCodeBlock();
  return (
    <div style={{ fontSize: "13.5px", color: "#e2e8f0" }}>
      {elements}
      {isStreaming && isReceivingControlJson && (
        <div style={{ marginTop: "8px", fontSize: "12px", color: "#94a3b8" }}>
          ⚙️ 10대 봇 AI 게이트웨이 제어 파라미터 반영 중...
        </div>
      )}
      {isStreaming && (
        <span
          style={{
            display: "inline-block",
            width: "3px",
            height: "14px",
            backgroundColor: "#38bdf8",
            marginLeft: "4px",
            verticalAlign: "middle",
            animation: "cursorBlink 0.8s infinite",
          }}
        />
      )}
    </div>
  );
}

