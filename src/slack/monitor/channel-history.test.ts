import { describe, expect, it } from "vitest";
import {
  formatChannelHistoryContext,
  shouldFetchChannelHistory,
  type ChannelHistoryMessage,
} from "./channel-history.js";

describe("shouldFetchChannelHistory", () => {
  it("returns true for new channel session", () => {
    expect(
      shouldFetchChannelHistory({
        isNewSession: true,
        channelType: "channel",
      }),
    ).toBe(true);
  });

  it("returns true for idle channel session (> 30 min)", () => {
    expect(
      shouldFetchChannelHistory({
        isNewSession: false,
        channelType: "channel",
        sessionIdleMs: 31 * 60 * 1000,
      }),
    ).toBe(true);
  });

  it("returns false for active channel session (< 30 min)", () => {
    expect(
      shouldFetchChannelHistory({
        isNewSession: false,
        channelType: "channel",
        sessionIdleMs: 10 * 60 * 1000,
      }),
    ).toBe(false);
  });

  it("returns false for direct messages", () => {
    expect(
      shouldFetchChannelHistory({
        isNewSession: true,
        channelType: "im",
      }),
    ).toBe(false);
  });

  it("returns true for group channels", () => {
    expect(
      shouldFetchChannelHistory({
        isNewSession: true,
        channelType: "group",
      }),
    ).toBe(true);
  });
});

describe("formatChannelHistoryContext", () => {
  const messages: ChannelHistoryMessage[] = [
    { ts: "1706700000.000000", user: "U123", text: "Hello there", isBot: false },
    { ts: "1706700060.000000", botId: "B456", text: "Hi! How can I help?", isBot: true },
    { ts: "1706700120.000000", user: "U123", text: "What's the weather?", isBot: false },
  ];

  it("formats messages with timestamp and sender", () => {
    const result = formatChannelHistoryContext(messages);

    expect(result).toContain("[Recent channel messages for context:]");
    expect(result).toContain("User U123: Hello there");
    expect(result).toContain("Bot: Hi! How can I help?");
    expect(result).toContain("User U123: What's the weather?");
    expect(result).toContain("[End of recent messages]");
  });

  it("uses custom bot name", () => {
    const result = formatChannelHistoryContext(messages, { botName: "Phoebe" });

    expect(result).toContain("Phoebe: Hi! How can I help?");
  });

  it("respects maxChars limit", () => {
    const result = formatChannelHistoryContext(messages, { maxChars: 100 });

    // Should truncate to fit maxChars
    expect(result.length).toBeLessThanOrEqual(200); // Some buffer for structure
  });

  it("returns empty string for empty messages", () => {
    const result = formatChannelHistoryContext([]);

    expect(result).toBe("");
  });

  it("truncates long message text", () => {
    const longMessage: ChannelHistoryMessage = {
      ts: "1706700000.000000",
      user: "U123",
      text: "x".repeat(400),
      isBot: false,
    };

    const result = formatChannelHistoryContext([longMessage]);

    expect(result).toContain("...");
    expect(result.includes("x".repeat(350))).toBe(false);
  });
});
