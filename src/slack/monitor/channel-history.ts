/**
 * Slack Channel History Backfill
 *
 * Fetches recent messages from a Slack channel to provide context
 * for conversations that may have started from cron jobs or other sessions.
 */

import type { WebClient } from "@slack/web-api";
import { logVerbose } from "../../globals.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";

const log = createSubsystemLogger("slack/history");

export interface ChannelHistoryMessage {
  ts: string;
  user?: string;
  botId?: string;
  text: string;
  isBot: boolean;
}

export interface ChannelHistoryOptions {
  /** Slack WebClient */
  client: WebClient;
  /** Channel ID to fetch from */
  channelId: string;
  /** Maximum number of messages to fetch (default: 10) */
  limit?: number;
  /** Don't fetch messages older than this timestamp */
  oldestTs?: string;
  /** Exclude messages with this timestamp (usually the incoming message) */
  excludeTs?: string;
  /** Bot user ID to identify own messages */
  botUserId?: string;
  /** User ID resolver (user ID -> display name) */
  resolveUserName?: (userId: string) => Promise<string | undefined>;
}

/**
 * Fetch recent messages from a Slack channel
 */
export async function fetchChannelHistory(
  options: ChannelHistoryOptions,
): Promise<ChannelHistoryMessage[]> {
  const { client, channelId, limit = 10, excludeTs, botUserId, resolveUserName } = options;

  try {
    const result = await client.conversations.history({
      channel: channelId,
      limit: limit + 5, // Fetch a few extra in case we need to filter
      inclusive: false,
    });

    if (!result.ok || !result.messages) {
      log.warn(`Failed to fetch channel history: ${result.error ?? "unknown error"}`);
      return [];
    }

    const messages: ChannelHistoryMessage[] = [];

    for (const msg of result.messages) {
      // Skip the message we're responding to
      if (msg.ts === excludeTs) continue;

      // Skip subtypes we don't care about
      const subtype = (msg as { subtype?: string }).subtype;
      if (subtype && !["bot_message"].includes(subtype)) continue;

      const text = msg.text?.trim();
      if (!text) continue;

      const isBot = Boolean(msg.bot_id);
      const isSelf = Boolean(botUserId && msg.user === botUserId);

      messages.push({
        ts: msg.ts ?? "",
        user: msg.user,
        botId: msg.bot_id as string | undefined,
        text,
        isBot: isBot || isSelf,
      });

      if (messages.length >= limit) break;
    }

    // Messages come newest first, reverse to get chronological order
    messages.reverse();

    log.info(`Fetched ${messages.length} messages from channel ${channelId}`);
    return messages;
  } catch (err) {
    log.warn(`Error fetching channel history: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

/**
 * Format channel history for injection into agent context
 */
export function formatChannelHistoryContext(
  messages: ChannelHistoryMessage[],
  options?: {
    botName?: string;
    maxChars?: number;
  },
): string {
  if (messages.length === 0) return "";

  const botName = options?.botName ?? "Bot";
  const maxChars = options?.maxChars ?? 2000;

  const lines: string[] = [];
  lines.push("[Recent channel messages for context:]");

  let totalChars = lines[0].length;

  for (const msg of messages) {
    const sender = msg.isBot ? botName : `User ${msg.user ?? "unknown"}`;
    const timestamp = formatSlackTs(msg.ts);
    const text = msg.text.length > 300 ? msg.text.slice(0, 300) + "..." : msg.text;
    const line = `[${timestamp}] ${sender}: ${text}`;

    if (totalChars + line.length + 1 > maxChars) break;

    lines.push(line);
    totalChars += line.length + 1;
  }

  lines.push("[End of recent messages]");
  lines.push("");

  return lines.join("\n");
}

/**
 * Format Slack timestamp to readable time
 */
function formatSlackTs(ts: string): string {
  try {
    const seconds = parseFloat(ts);
    const date = new Date(seconds * 1000);
    return date.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return ts;
  }
}

/**
 * Check if channel history should be fetched for this session
 */
export function shouldFetchChannelHistory(options: {
  /** Is this a new session (no prior messages)? */
  isNewSession?: boolean;
  /** Channel type */
  channelType?: string;
  /** Time since last session activity (ms) */
  sessionIdleMs?: number;
}): boolean {
  const { isNewSession, channelType, sessionIdleMs } = options;

  // Always fetch for channels and groups
  if (channelType === "channel" || channelType === "group") {
    // Fetch if session is new or idle for more than 30 minutes
    if (isNewSession) return true;
    if (sessionIdleMs && sessionIdleMs > 30 * 60 * 1000) return true;
  }

  return false;
}
