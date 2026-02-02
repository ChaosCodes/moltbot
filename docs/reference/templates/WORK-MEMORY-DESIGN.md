# Work Memory 设计方案

## 概述

Work Memory 是 Agent 的持久化工作状态系统，让 Agent 能够：

1. **知道自己在做什么** - 每次唤醒都能看到当前工作状态
2. **持续推进任务** - 跨多次对话、多天持续工作
3. **记录过程** - 尝试过什么、成功/失败、下一步
4. **与人类协作** - 遇到问题可以暂停等待人类输入

设计灵感来自 Claude Code 的 Skills 机制：全局 index 始终可见，具体内容按需加载。

---

## 结构

```
brain/
  _index.yaml              # 全局索引（注入 system prompt）
  tasks/
    <task-id>.md           # 任务详情（懒加载）
```

### _index.yaml

始终注入到 system prompt，让 Agent 一眼看到所有任务状态。

```yaml
version: 1
updated: 2025-02-01T10:00:00Z

tasks:
  - id: task-001
    summary: "分析 memory 系统架构"
    progress: 60
    status: in_progress
    next: "整理设计方案"

  - id: task-002
    summary: "重构 auth 模块"
    progress: 0
    status: waiting_human
    question: "用 JWT 还是 session-based？"

  - id: task-003
    summary: "写单元测试"
    progress: 100
    status: done
```

**字段说明：**

| 字段 | 说明 |
|------|------|
| `id` | 任务唯一标识 |
| `summary` | 一句话描述（始终可见） |
| `progress` | 进度百分比 (0-100) |
| `status` | 状态：`in_progress` / `waiting_human` / `blocked` / `done` |
| `next` | 下一步（可选） |
| `question` | 等待人类回答的问题（当 status=waiting_human） |

### tasks/<task-id>.md

具体任务的完整内容，只在 Agent 需要时通过 `work_read` 加载。

```markdown
---
id: task-001
summary: 分析 memory 系统架构
status: in_progress
progress: 60
created: 2025-02-01T08:00:00Z
updated: 2025-02-01T10:00:00Z
source: Peter
---

# 分析 memory 系统架构

## 目标
理解 Moltbot 的 memory 系统如何工作，特别是 Work Memory。

## 已完成
- [x] 读了 `src/memory/lazy-memory.ts` - LLM 摘要 + 关键词搜索
- [x] 读了 `src/memory/work-memory.ts` - 任务追踪系统
- [x] 读了 `src/memory/modules.ts` - 层级化知识模块
- [x] 发现 `goals_*` 工具在 intern-personality.ts 中引用但未实现

## 进行中
- [ ] 设计新的 Work Memory 机制

## 下一步
整理设计方案，写成 markdown 文档

## 尝试过的方法
| 方法 | 结果 | 原因 |
|------|------|------|
| 直接改 intern-personality.ts | 放弃 | 发现 goals 工具不存在，需要先设计 |
| 参考 MUSE 论文的三层 Memory | 部分采用 | 太复杂，简化为 index + details |

## 备注
- Peter 希望 Agent 能像人一样持续工作
- 类似 Claude Skills 的懒加载模式
```

---

## System Prompt 注入

每次 Agent 唤醒，自动在 system prompt 中看到：

```
## Work Memory

你有以下正在进行的工作：

| 任务 | 进度 | 状态 | 下一步 |
|------|------|------|--------|
| 分析 memory 系统架构 | 60% | 进行中 | 整理设计方案 |
| 重构 auth 模块 | 0% | 等待确认 | (等人类回答: JWT 还是 session?) |
| 写单元测试 | 100% | 完成 | - |

用 `work_read(id)` 查看任务详情，用 `work_update(id, ...)` 更新状态。
```

---

## Agent 循环

```
┌─────────────────────────────────────────────────────────┐
│                      Agent 唤醒                          │
│              (heartbeat / 消息 / cron)                   │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                  看 Work Memory Index                    │
│                                                         │
│  "我有 3 个任务：                                        │
│   - task-001 进行中 60%                                 │
│   - task-002 等人类确认                                  │
│   - task-003 已完成"                                    │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                     选择任务                             │
│                                                         │
│  "task-002 在等确认，先跳过"                             │
│  "task-001 进度 60%，我继续这个"                         │
│                                                         │
│  → work_read("task-001")                                │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                    思考方向                              │
│                                                         │
│  看完详情后，Agent 思考：                                │
│                                                         │
│  1. 继续之前的方法？                                     │
│  2. 搜索看看有没有更好的方案？                           │
│  3. 质疑当前思路，换个角度？                             │
│  4. 遇到阻塞，需要问人类？                               │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                      干活                                │
│                                                         │
│  执行具体工作：                                          │
│  - 读代码                                               │
│  - 搜索资料                                             │
│  - 写代码                                               │
│  - 测试验证                                             │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                    更新 Memory                           │
│                                                         │
│  有进展：                                                │
│  → work_update("task-001", {                            │
│       progress: 80,                                     │
│       completed: ["写完设计文档"],                       │
│       next: "和 Peter 确认方案"                          │
│     })                                                  │
│                                                         │
│  遇到问题：                                              │
│  → work_update("task-001", {                            │
│       status: "waiting_human",                          │
│       question: "要不要删掉 goals 系统？"                 │
│     })                                                  │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│                   等待下次唤醒                            │
└─────────────────────────────────────────────────────────┘
```

---

## 与人类交互

### 场景 1: Agent 遇到问题，主动问人类

```
Agent: 在分析 auth 模块时，发现可以用 JWT 或 session。
       你倾向哪种方案？

       [内部：标记 task-002 为 waiting_human，记录问题]
```

### 场景 2: 人类回答后，Agent 继续

```
Peter: 用 JWT，我们是无状态 API。

Agent: 收到，用 JWT。我继续推进。

       [内部：更新 task-002，status → in_progress，记录决定]
```

### 场景 3: 人类主动给新任务

```
Peter: 帮我看一下为什么测试跑不过

Agent: 好的，我来看看。

       [内部：创建新任务 task-004，开始排查]
```

### 场景 4: 人类提供反馈

```
Peter: 这个方案太复杂了，简化一下

Agent: 明白，我简化方案。

       [内部：更新当前任务，记录反馈，调整方向]
```

---

## 工具设计

### work_read

读取任务详情（懒加载）。

```typescript
work_read({ id: "task-001" })

// 返回完整的 task-001.md 内容
```

### work_update

更新任务状态和内容。

```typescript
work_update({
  id: "task-001",
  progress: 80,                          // 更新进度
  status: "in_progress",                 // 更新状态
  next: "写测试",                         // 更新下一步
  append_completed: ["完成了设计文档"],    // 追加已完成项
  append_tried: {                        // 追加尝试记录
    method: "用 fs.watch",
    result: "failed",
    reason: "macOS 不稳定"
  },
  append_notes: "Peter 说要简化"          // 追加备注
})
```

### work_create

创建新任务。

```typescript
work_create({
  summary: "排查测试失败问题",
  source: "Peter",                       // 来源
  context: "CI 上测试跑不过，本地正常"     // 背景
})

// 返回新任务 ID
```

### work_ask

标记需要人类输入（语法糖）。

```typescript
work_ask({
  id: "task-001",
  question: "用 JWT 还是 session？"
})

// 等同于 work_update({ id, status: "waiting_human", question })
```

---

## 与现有系统的关系

```
┌─────────────────────────────────────────────────────────────┐
│                      Memory 系统                            │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │ Work Memory │  │ Lazy Memory │  │ Memory Modules      │ │
│  │             │  │             │  │                     │ │
│  │ 主动维护    │  │ 被动索引    │  │ 知识库              │ │
│  │ 工作状态    │  │ 对话历史    │  │ reflections/        │ │
│  │ 推进任务    │  │ 搜索用      │  │ projects/           │ │
│  └─────────────┘  └─────────────┘  └─────────────────────┘ │
│        │                │                    │              │
│        ▼                ▼                    ▼              │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                   System Prompt                      │   │
│  │                                                      │   │
│  │  ## Work Memory                                      │   │
│  │  [当前任务列表]                                       │   │
│  │                                                      │   │
│  │  ## Your Memory                                      │   │
│  │  [Memory Modules 摘要]                               │   │
│  │                                                      │   │
│  │  用 lazy_memory_search 搜索对话历史                   │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

| 系统 | 用途 | 更新方式 | 注入方式 |
|------|------|---------|---------|
| **Work Memory** | 追踪当前工作 | Agent 主动更新 | Index 始终可见，详情懒加载 |
| **Lazy Memory** | 搜索历史对话 | 自动索引 | 按需搜索 |
| **Memory Modules** | 存储知识 | Agent 写入 | 摘要注入，详情懒加载 |

---

## 实现要点

### 1. 注入 Index 到 System Prompt

在 `attempt.ts` 中调用 `buildWorkMemoryPrompt()`，将 `_index.yaml` 格式化后注入。

### 2. 简化工具

现有的 `work_start`, `work_progress`, `work_done`, `work_attempt` 合并为：
- `work_read` - 读
- `work_update` - 写
- `work_create` - 创建

### 3. 引导 Agent 使用

在 system prompt 中添加简单指引：

```
每次唤醒时：
1. 看 Work Memory，了解当前工作状态
2. 选择一个任务继续，或响应用户消息
3. 有进展就更新，遇到问题就问

不需要为每个小事创建任务，只追踪需要跨多次对话的工作。
```

### 4. 状态流转

```
            ┌──────────────┐
            │   created    │
            └──────┬───────┘
                   │
                   ▼
            ┌──────────────┐
     ┌─────►│ in_progress  │◄─────┐
     │      └──────┬───────┘      │
     │             │              │
     │      ┌──────┴──────┐       │
     │      ▼             ▼       │
┌────┴─────────┐   ┌─────────────┴┐
│waiting_human │   │   blocked    │
└────┬─────────┘   └─────────────┬┘
     │                           │
     │ (人类回答)                 │ (解除阻塞)
     └───────────┬───────────────┘
                 │
                 ▼
          ┌──────────────┐
          │     done     │
          └──────────────┘
```

---

## 示例：完整工作流

### Day 1 上午

```
[Heartbeat 唤醒 Agent]

System Prompt 中：
## Work Memory
暂无任务

[Peter 发消息]
Peter: 帮我分析一下 memory 系统怎么实现的

Agent: 好的，我来分析。
       [work_create: "分析 memory 系统实现"]

       让我先看看代码结构...
       [读取文件，分析代码]

       目前看了 lazy-memory.ts 和 work-memory.ts，
       发现有三层 memory 系统...

       [work_update: progress=30, completed=["读了核心文件"]]
```

### Day 1 下午

```
[Heartbeat 唤醒 Agent]

System Prompt 中：
## Work Memory
- 分析 memory 系统实现 [30%] 进行中

Agent: 我继续分析 memory 系统。
       [work_read: 查看详情]

       上次读了核心文件，这次看看怎么集成的...
       [继续分析]

       发现 intern-personality.ts 引用了不存在的 goals 工具，
       这是个问题。要不要修复这个？

       [work_update: progress=60, question="要修复 goals 工具吗？"]

Peter: 先不管 goals，继续分析 work memory

Agent: 好的，我专注 work memory。
       [work_update: status=in_progress, append_notes="暂不处理 goals"]
```

### Day 2

```
[Heartbeat 唤醒 Agent]

System Prompt 中：
## Work Memory
- 分析 memory 系统实现 [60%] 进行中 | 下一步：深入 work memory

Agent: 继续昨天的分析...
       [work_read: 查看详情，看到昨天的进度]

       [完成分析，写总结]

       分析完成！我写了一份设计文档。

       [work_update: progress=100, status=done]
```

---

## 附录：与 MUSE/MemGPT 的对比

| 特性 | MUSE | MemGPT | 本设计 |
|------|------|--------|--------|
| 索引 | 三层 Memory | Core Memory Blocks | 单一 _index.yaml |
| 详情 | Procedural Memory | Archival Memory | tasks/*.md |
| 加载 | 按需检索 | OS 式换页 | 工具调用 |
| 更新 | Reflect Agent | Memory Tools | work_update |
| 复杂度 | 高 | 高 | 中 |

本设计取中间路线：比简单状态文件复杂，但比学术方案简单，适合实际使用。