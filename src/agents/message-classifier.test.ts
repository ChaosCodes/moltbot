import { describe, expect, it } from "vitest";
import { classifyMessage, formatClassificationHint } from "./message-classifier.js";

describe("classifyMessage", () => {
  describe("task detection", () => {
    it("detects Chinese task requests", () => {
      const result = classifyMessage("帮我实现一个登录功能");
      expect(result.type).toBe("task");
      expect(result.shouldTrackGoal).toBe(true);
    });

    it("detects English task requests", () => {
      const result = classifyMessage("Can you help me implement a login feature?");
      expect(result.type).toBe("task");
      expect(result.shouldTrackGoal).toBe(true);
    });

    it("identifies small tasks that don't need tracking", () => {
      const result = classifyMessage("帮我改个 typo");
      expect(result.type).toBe("task");
      expect(result.shouldTrackGoal).toBe(false);
    });
  });

  describe("question detection", () => {
    it("detects Chinese questions", () => {
      const result = classifyMessage("什么是 React?");
      expect(result.type).toBe("question");
      expect(result.shouldTrackGoal).toBe(false);
    });

    it("detects questions ending with ?", () => {
      const result = classifyMessage("How does this work?");
      expect(result.type).toBe("question");
    });

    it("detects 是什么 questions", () => {
      const result = classifyMessage("这个函数是什么");
      expect(result.type).toBe("question");
    });
  });

  describe("feedback detection", () => {
    it("detects positive feedback", () => {
      const result = classifyMessage("做得不错");
      expect(result.type).toBe("feedback");
      expect(result.feedback?.sentiment).toBe("positive");
      expect(result.shouldTriggerReflection).toBe(true);
    });

    it("detects negative feedback", () => {
      const result = classifyMessage("不对，这样不行");
      expect(result.type).toBe("feedback");
      expect(result.feedback?.sentiment).toBe("negative");
      expect(result.shouldTriggerReflection).toBe(true);
      expect(result.shouldRecordLearning).toBe(true);
    });

    it("detects correction feedback", () => {
      const result = classifyMessage("改一下，应该用另一种方式");
      expect(result.type).toBe("feedback");
      expect(result.feedback?.sentiment).toBe("correction");
      expect(result.shouldRecordLearning).toBe(true);
    });

    it("detects English positive feedback", () => {
      const result = classifyMessage("Great job!");
      expect(result.type).toBe("feedback");
      expect(result.feedback?.sentiment).toBe("positive");
    });
  });

  describe("discussion detection", () => {
    it("detects opinion requests", () => {
      const result = classifyMessage("你觉得这个方案怎么样");
      expect(result.type).toBe("discussion");
      expect(result.shouldRecordLearning).toBe(true);
    });

    it("detects comparison requests", () => {
      const result = classifyMessage("比较一下 A 和 B 的优缺点");
      expect(result.type).toBe("discussion");
    });
  });

  describe("chat detection", () => {
    it("detects greetings", () => {
      expect(classifyMessage("你好").type).toBe("chat");
      expect(classifyMessage("hi").type).toBe("chat");
      expect(classifyMessage("Hello!").type).toBe("chat");
    });

    it("detects acknowledgments", () => {
      expect(classifyMessage("好的").type).toBe("chat");
      expect(classifyMessage("ok").type).toBe("chat");
      expect(classifyMessage("收到").type).toBe("chat");
    });
  });

  describe("command detection", () => {
    it("detects ! commands", () => {
      const result = classifyMessage("!status");
      expect(result.type).toBe("command");
    });

    it("detects / commands", () => {
      const result = classifyMessage("/help");
      expect(result.type).toBe("command");
    });
  });
});

describe("formatClassificationHint", () => {
  it("returns task tracking hint for tasks", () => {
    const classification = classifyMessage("帮我实现一个功能");
    const hint = formatClassificationHint(classification);
    expect(hint).toContain("work_create");
  });

  it("returns reflection hint for positive feedback", () => {
    const classification = classifyMessage("做得好");
    const hint = formatClassificationHint(classification);
    expect(hint).toContain("reflect_task");
  });

  it("returns empty for questions", () => {
    const classification = classifyMessage("这是什么?");
    const hint = formatClassificationHint(classification);
    expect(hint).toBe("");
  });
});
