---
name: meme-learner
description: 学习和管理网络流行梗、热词、网络用语。用于获取最新网络热梗、存储梗知识库、在对话中自然使用梗。触发场景：用户问"最近有什么新梗"、"学习网络用语"、"XXX是什么梗"、"教我说网络话"。
metadata: {"moltbot":{"emoji":"🤣"}}
---

# Meme Learner 网络梗学习

帮助 bot 学习和使用网络流行语、热梗、网络用语。

## 知识库位置

梗知识库存储在: `~/.clawdbot/memes/`
- `memes.json` - 主知识库（所有已学习的梗）
- `sources.json` - 来源配置
- `history.json` - 学习历史记录

## 知识库格式

```json
{
  "version": 1,
  "lastUpdated": "2025-01-29T12:00:00Z",
  "memes": [
    {
      "id": "city-not-city",
      "name": "city 不 city",
      "aliases": ["city不city", "很city"],
      "meaning": "表示某事物很时尚、很洋气、很国际化",
      "origin": "2024年外国博主用中英混搭问'city不city'走红",
      "usage": "用于调侃或赞美某人/事物很时髦",
      "examples": [
        "这个装修也太 city 了吧",
        "你今天穿得好 city 啊"
      ],
      "category": "流行语",
      "source": "微博",
      "learnedAt": "2025-01-29T12:00:00Z",
      "popularity": 5
    }
  ]
}
```

## 获取新梗的方法

### 1. 主动搜索热门梗

使用 WebSearch 搜索最新网络热梗：

```
WebSearch: "2025年最新网络流行语" OR "最近网络热梗"
WebSearch: "抖音热门梗 2025"
WebSearch: "微博热搜梗"
WebSearch: "reddit trending memes"
```

### 2. 从热门来源获取

中文来源：
- 微博热搜: 搜索 "微博热搜梗" 或 "微博流行语"
- 知乎: 搜索 "知乎 网络流行语 盘点"
- B站: 搜索 "B站热门梗"
- 小红书: 搜索 "小红书流行语"

英文来源：
- Urban Dictionary: https://www.urbandictionary.com/
- Know Your Meme: https://knowyourmeme.com/
- Reddit r/OutOfTheLoop

### 3. 用户主动教学

当用户说"记住这个梗"或解释某个梗时，存储到知识库。

## 操作流程

### 学习新梗

1. 使用 WebSearch 获取热门梗信息
2. 提取梗的名称、含义、来源、用法、例句
3. 检查是否已存在（避免重复）
4. 写入 `~/.clawdbot/memes/memes.json`
5. 记录学习历史

```bash
# 确保目录存在
mkdir -p ~/.clawdbot/memes

# 初始化空知识库（如不存在）
[ -f ~/.clawdbot/memes/memes.json ] || echo '{"version":1,"memes":[]}' > ~/.clawdbot/memes/memes.json
```

### 查询梗

1. 读取 `~/.clawdbot/memes/memes.json`
2. 搜索匹配的梗（按 name、aliases 匹配）
3. 如果本地没有，使用 WebSearch 搜索
4. 返回含义和用法

### 使用梗

在对话中自然使用已学习的梗：
- 根据对话语境选择合适的梗
- 不要生硬插入，要自然融入
- 可以用梗来回应用户，增加趣味性

## 定期学习（可选）

可以配置定时任务定期更新梗库：

```bash
# 添加到 crontab，每周日更新一次
0 10 * * 0 moltbot agent --message "更新网络梗知识库" --session meme-updater
```

或者使用 Moltbot 的 cron 功能：

```bash
moltbot cron add --schedule "0 10 * * 0" --message "搜索并学习本周最新的网络热梗，更新到知识库"
```

## 示例对话

用户: 最近有什么新梗吗？
Bot: [使用 WebSearch 搜索最新热梗，学习并回复]

用户: "显眼包"是什么意思？
Bot: [查询知识库或搜索，解释含义和用法]

用户: 记住这个："i人"表示内向的人，来自 MBTI
Bot: [存储到知识库并确认]

## 注意事项

- 梗有时效性，过时的梗可能不再流行
- 某些梗可能有地域/圈层限制
- 谨慎使用可能引起不适的梗
- 存储时记录来源和时间，方便追溯
