# Moltbot 项目开发指南

用于开发、调试和维护 moltbot 核心功能，特别是后台任务通知系统、session 管理、heartbeat runner。

## 关键文件

### Cron 系统
- `src/cron/service/timer.ts` - Cron job 执行逻辑
- `src/cron/service/ops.ts` - Cron 操作（add/update/remove/run）
- `src/cron/service/jobs.ts` - Job 调度计算
- `src/cron/isolated-agent/run.ts` - Isolated agent job 执行
- `src/cron/isolated-agent/delivery-target.ts` - 投递目标解析

### Heartbeat 系统
- `src/infra/heartbeat-runner.ts` - Heartbeat 执行逻辑
- `src/infra/heartbeat-wake.ts` - Heartbeat 唤醒调度
- `src/infra/system-events.ts` - 系统事件队列（内存中，重启会丢失）

### Session 管理
- `src/config/sessions.ts` - Session store 加载/保存
- `~/.clawdbot/agents/main/sessions/sessions.json` - Session 存储文件
- `~/.clawdbot/agents/main/sessions/*.jsonl` - Session 日志文件

### 投递系统
- `src/infra/outbound/targets.ts` - 投递目标解析
- `src/infra/outbound/deliver.ts` - 消息投递
- `src/slack/targets.ts` - Slack 目标格式解析

## Cron 提醒调试经验

### 问题1：Cron add 超时（30秒+）

**症状**：用户设置提醒时出现 "cron 服务连接超时"

**排查步骤**：
1. 检查 gateway 日志：`tail -100 /tmp/moltbot-gateway.log`
2. 查看 cron job 列表：`pnpm moltbot cron list --all`
3. 检查是否有 job 卡在执行中（`state.runningAtMs` 有值）

**常见原因**：One-shot job (`schedule.kind: "at"`) 配合 `wakeMode: "now"` 遇到非暂态错误（如 `empty-heartbeat-file`）时，会无限重试，持有 cron lock。

**解决方案**：`timer.ts` 中对 one-shot job 的非暂态 skip 当作 error 处理，禁用 job 避免无限重试。

### 问题2：提醒创建成功但未收到

**症状**：Bot 说设好了提醒，但到时间没收到消息

**排查步骤**：
1. 检查 job 状态：`pnpm moltbot cron list --all --json | grep <job-id>`
2. 看 `lastStatus` 是否为 `ok`
3. 检查 session 日志看 agent 输出了什么

**常见原因**：
- `sessionTarget: main` + `systemEvent` 只注入到 heartbeat context，不会主动发消息
- Heartbeat 对空的 HEARTBEAT.md 文件直接返回 `HEARTBEAT_OK`，不转发系统事件

**解决方案**：
- 对需要发送到频道的提醒，使用 `sessionTarget: isolated` + `agentTurn` + `deliver: true`
- `heartbeat-runner.ts` 中识别 `cron:*` 原因，即使 HEARTBEAT.md 为空也处理系统事件

### 问题3：提醒发到 DM 而不是频道

**症状**：在 Slack 频道设置的提醒，消息却发到了用户的私聊

**排查步骤**：
1. 检查 job 的 payload：`channel` 和 `to` 字段
2. 查看 `--to` 格式是否正确

**常见原因**：
- 使用 `slack:C...` 格式会被当作 user 处理（见 `slack/targets.ts` 第34-37行）
- `channel: "last"` 从 main session 获取 lastChannel（可能是 DM）
- `delivery-target.ts` 没有从 Slack 特定的 `to` 格式推断 channel

**正确格式**：
- 发到 Slack 频道：`--to channel:C0AB5NK8VH8`
- 发到 Slack 用户：`--to user:U0AB5M8D1JN`
- 错误格式：`--to slack:C...`（会被当作 user）

**解决方案**：`delivery-target.ts` 中添加 `inferChannelFromSlackTo` 函数，从 `to` 格式推断 channel。

### 问题4：Agent 手动发送消息失败

**症状**：Job 执行时出现 `channel_not_found` 或 `Slack channels require a channel id`

**排查步骤**：
1. 查看 session 日志看 agent 使用了什么工具
2. 检查 agent 传给 message tool 的参数

**常见原因**：
- Job 的 `message` 包含 "发到 Slack #频道名" 等投递指令
- Agent 会尝试手动使用 message tool 发送
- message tool 的 `target` 参数只接受 `channel:C...` 格式，不接受频道名

**解决方案**：
- 不要在 prompt 中包含投递指令（"发到...", "发送到..."）
- 让 `deliver: true` 自动处理投递
- 如果必须在 prompt 中提及频道，使用 channel ID 而不是频道名

**错误示例**：
```
"message": "提醒喝水！发到 Slack #测 频道。"
```

**正确示例**：
```
"message": "提醒喝水！",
"deliver": true,
"to": "channel:C0AB5NK8VH8"
```

## Cron Job 配置指南

### 需要发送到频道的提醒
```json
{
  "sessionTarget": "isolated",
  "wakeMode": "now",
  "payload": {
    "kind": "agentTurn",
    "message": "提醒内容",
    "deliver": true,
    "to": "channel:C0AB5NK8VH8"
  }
}
```

### 只需注入 heartbeat context 的后台任务
```json
{
  "sessionTarget": "main",
  "wakeMode": "next-heartbeat",
  "payload": {
    "kind": "systemEvent",
    "text": "任务内容"
  }
}
```

## 常用调试命令

```bash
# 查看 gateway 日志
tail -100 /tmp/moltbot-gateway.log

# 查看详细日志
tail -500 /tmp/moltbot/moltbot-$(date +%Y-%m-%d).log | grep -E "cron|deliver|heartbeat"

# 查看所有 cron job
pnpm moltbot cron list --all

# 查看特定 job 详情
pnpm moltbot cron list --all --json | grep -A 30 "<job-id>"

# 查看最新 session 日志
ls -lt ~/.clawdbot/agents/main/sessions/*.jsonl | head -3

# 查看投递日志
grep "delivered" /tmp/moltbot/moltbot-$(date +%Y-%m-%d).log | tail -10

# 重启 gateway（开发模式）
pkill -9 -f moltbot-gateway || true
pnpm build && nohup pnpm moltbot gateway run --bind loopback --port 18789 --force > /tmp/moltbot-gateway.log 2>&1 &
```

## 系统事件生命周期

1. Cron job 触发 → `enqueueSystemEvent()` 将事件加入内存队列
2. 如果 `wakeMode: "now"` → 立即调用 `requestHeartbeatNow()`
3. Heartbeat 运行 → 从队列取出系统事件，注入到 agent prompt
4. Agent 处理后 → 如果是 isolated job，根据 `deliver` 配置决定是否投递
5. 投递 → `deliverOutboundPayloads()` 发送到目标频道

**注意**：系统事件在内存中，gateway 重启会丢失！
