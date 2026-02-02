/**
 * Message Classifier for Intern Agent
 *
 * Classifies incoming messages to help the agent decide how to respond.
 * Uses heuristic rules for fast classification without LLM calls.
 */

/**
 * Message classification types
 */
export type MessageType =
  | "task" // Has deliverable, needs tracking
  | "question" // Asking for information
  | "discussion" // Exploring ideas, analyzing
  | "feedback" // Evaluating agent's work
  | "chat" // Casual conversation
  | "command"; // Control command (!status, etc.)

/**
 * Feedback sentiment
 */
export type FeedbackSentiment = "positive" | "negative" | "neutral" | "correction";

/**
 * Classification result
 */
export interface MessageClassification {
  type: MessageType;
  confidence: number; // 0-1
  feedback?: {
    sentiment: FeedbackSentiment;
    keywords: string[];
  };
  taskIndicators?: string[];
  shouldTrackGoal: boolean;
  shouldTriggerReflection: boolean;
  shouldRecordLearning: boolean;
}

// Task indicator patterns
const TASK_PATTERNS = [
  /帮我(实现|写|做|创建|添加|修改|删除|分析|研究|调查|改|看|查|检查|测试)/,
  /请(实现|写|做|创建|添加|修改|删除|分析|研究|调查|改|检查|测试)/,
  /(实现|写|做|创建|添加)一个/,
  /need you to (implement|write|create|add|build|make|fix|change|check)/i,
  /please (implement|write|create|add|build|make|fix|change|check)/i,
  /(implement|write|create|add|build|fix) (a|an|the)/i,
  /can you (help me )?(implement|write|create|add|build|make|fix|change|check)/i,
];

// Question patterns
const QUESTION_PATTERNS = [
  /^(什么|怎么|如何|为什么|哪个|哪些|是不是|能不能|可以吗)/,
  /是什么[？?]?$/,
  /怎么[办做]?[？?]?$/,
  /^(what|how|why|when|where|which|who|is|are|can|could|would|should)/i,
  /\?$/,
];

// Feedback patterns
const POSITIVE_FEEDBACK = [
  /做得(好|不错|很好|漂亮)/,
  /很(好|棒|不错)/,
  /(good|great|nice|well done|excellent|perfect|awesome)/i,
  /谢谢/,
  /thanks/i,
  /对[的了]/,
  /没问题/,
  /可以/,
];

const NEGATIVE_FEEDBACK = [
  /不对/,
  /错了/,
  /不行/,
  /不好/,
  /(wrong|incorrect|bad|no good)/i,
  /重新/,
  /再来/,
];

const CORRECTION_FEEDBACK = [
  /改[一成]/,
  /修[改正]/,
  /调整/,
  /换[一成]/,
  /(fix|change|update|modify|adjust)/i,
  /不要.*要/,
  /应该/,
  /下次/,
];

// Discussion patterns
const DISCUSSION_PATTERNS = [
  /你觉得/,
  /你认为/,
  /你怎么看/,
  /分析[一下]/,
  /比较[一下]/,
  /(what do you think|in your opinion|would you say)/i,
  /pros and cons/i,
  /利弊/,
  /优缺点/,
];

// Chat patterns (greetings, casual)
const CHAT_PATTERNS = [
  /^(hi|hello|hey|嗨|你好|早|晚安)[!！。]?$/i,
  /^(ok|okay|好的|收到|知道了|明白)[!！。]?$/i,
  /^(嗯|哦|啊)[!！。]?$/,
  /^(bye|再见|拜拜)[!！。]?$/i,
];

// Command patterns
const COMMAND_PATTERNS = [/^!/, /^\/[a-z]/i];

// Small task indicators (don't need goal tracking)
const SMALL_TASK_PATTERNS = [/typo/i, /错字/, /拼写/, /改[个一]字/, /小改/, /微调/];

/**
 * Classify a message
 */
export function classifyMessage(text: string): MessageClassification {
  const trimmed = text.trim();

  // Check for commands first
  if (COMMAND_PATTERNS.some((p) => p.test(trimmed))) {
    return {
      type: "command",
      confidence: 0.95,
      shouldTrackGoal: false,
      shouldTriggerReflection: false,
      shouldRecordLearning: false,
    };
  }

  // Check for pure chat
  if (CHAT_PATTERNS.some((p) => p.test(trimmed))) {
    return {
      type: "chat",
      confidence: 0.9,
      shouldTrackGoal: false,
      shouldTriggerReflection: false,
      shouldRecordLearning: false,
    };
  }

  // Check for feedback
  const feedbackResult = detectFeedback(trimmed);
  if (feedbackResult) {
    return {
      type: "feedback",
      confidence: feedbackResult.confidence,
      feedback: feedbackResult,
      shouldTrackGoal: false,
      shouldTriggerReflection: feedbackResult.sentiment !== "neutral",
      shouldRecordLearning:
        feedbackResult.sentiment === "negative" || feedbackResult.sentiment === "correction",
    };
  }

  // Check for discussion
  if (DISCUSSION_PATTERNS.some((p) => p.test(trimmed))) {
    return {
      type: "discussion",
      confidence: 0.75,
      shouldTrackGoal: false,
      shouldTriggerReflection: false,
      shouldRecordLearning: true, // Discussions often contain learnings
    };
  }

  // Check for task
  const taskIndicators = TASK_PATTERNS.filter((p) => p.test(trimmed)).map((p) => p.source);

  if (taskIndicators.length > 0) {
    // Check if it's a small task
    const isSmallTask = SMALL_TASK_PATTERNS.some((p) => p.test(trimmed));

    return {
      type: "task",
      confidence: Math.min(0.6 + taskIndicators.length * 0.1, 0.9),
      taskIndicators,
      shouldTrackGoal: !isSmallTask,
      shouldTriggerReflection: false,
      shouldRecordLearning: false,
    };
  }

  // Check for question
  if (QUESTION_PATTERNS.some((p) => p.test(trimmed))) {
    return {
      type: "question",
      confidence: 0.7,
      shouldTrackGoal: false,
      shouldTriggerReflection: false,
      shouldRecordLearning: false,
    };
  }

  // Default to question for short messages, discussion for longer ones
  const defaultType = trimmed.length < 50 ? "question" : "discussion";
  return {
    type: defaultType,
    confidence: 0.4,
    shouldTrackGoal: false,
    shouldTriggerReflection: false,
    shouldRecordLearning: trimmed.length > 100, // Longer messages might have learnings
  };
}

/**
 * Detect feedback sentiment
 */
function detectFeedback(
  text: string,
): { sentiment: FeedbackSentiment; confidence: number; keywords: string[] } | null {
  const keywords: string[] = [];
  let sentiment: FeedbackSentiment | null = null;
  let confidence = 0;

  // Check positive
  for (const pattern of POSITIVE_FEEDBACK) {
    const match = text.match(pattern);
    if (match) {
      keywords.push(match[0]);
      sentiment = "positive";
      confidence = Math.max(confidence, 0.7);
    }
  }

  // Check negative (overrides positive)
  for (const pattern of NEGATIVE_FEEDBACK) {
    const match = text.match(pattern);
    if (match) {
      keywords.push(match[0]);
      sentiment = "negative";
      confidence = Math.max(confidence, 0.8);
    }
  }

  // Check correction (can coexist)
  for (const pattern of CORRECTION_FEEDBACK) {
    const match = text.match(pattern);
    if (match) {
      keywords.push(match[0]);
      if (sentiment !== "negative") {
        sentiment = "correction";
      }
      confidence = Math.max(confidence, 0.75);
    }
  }

  if (!sentiment) return null;

  return { sentiment, confidence, keywords };
}

/**
 * Format classification for agent context injection
 */
export function formatClassificationHint(classification: MessageClassification): string {
  const hints: string[] = [];

  switch (classification.type) {
    case "task":
      if (classification.shouldTrackGoal) {
        hints.push("[系统提示: 这看起来是一个任务，考虑用 work_create 跟踪]");
      } else {
        hints.push("[系统提示: 这是一个小任务，直接完成即可]");
      }
      break;
    case "feedback":
      if (classification.feedback?.sentiment === "positive") {
        hints.push("[系统提示: mentor 给了正面反馈，用 reflect_task 记录]");
      } else if (classification.feedback?.sentiment === "negative") {
        hints.push("[系统提示: mentor 指出问题，用 reflect_task 记录学习点，并写入 memory]");
      } else if (classification.feedback?.sentiment === "correction") {
        hints.push("[系统提示: mentor 给了改进建议，记录到 memory]");
      }
      break;
    case "discussion":
      hints.push("[系统提示: 这是讨论，参与后记录重要结论]");
      break;
    default:
      // No hint needed for question, chat, command
      break;
  }

  return hints.join("\n");
}
