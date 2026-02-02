#!/bin/bash
# Initialize the meme knowledge base

MEME_DIR="${HOME}/.clawdbot/memes"

mkdir -p "$MEME_DIR"

# Initialize memes.json if not exists
if [ ! -f "$MEME_DIR/memes.json" ]; then
  cat > "$MEME_DIR/memes.json" << 'EOF'
{
  "version": 1,
  "lastUpdated": null,
  "memes": []
}
EOF
  echo "Created $MEME_DIR/memes.json"
else
  echo "$MEME_DIR/memes.json already exists"
fi

# Initialize sources.json if not exists
if [ ! -f "$MEME_DIR/sources.json" ]; then
  cat > "$MEME_DIR/sources.json" << 'EOF'
{
  "sources": [
    {"id": "weibo", "name": "微博热搜", "type": "cn", "enabled": true},
    {"id": "zhihu", "name": "知乎", "type": "cn", "enabled": true},
    {"id": "bilibili", "name": "B站", "type": "cn", "enabled": true},
    {"id": "xiaohongshu", "name": "小红书", "type": "cn", "enabled": true},
    {"id": "douyin", "name": "抖音", "type": "cn", "enabled": true},
    {"id": "reddit", "name": "Reddit", "type": "en", "enabled": true},
    {"id": "urbandictionary", "name": "Urban Dictionary", "type": "en", "enabled": true},
    {"id": "knowyourmeme", "name": "Know Your Meme", "type": "en", "enabled": true}
  ]
}
EOF
  echo "Created $MEME_DIR/sources.json"
else
  echo "$MEME_DIR/sources.json already exists"
fi

# Initialize history.json if not exists
if [ ! -f "$MEME_DIR/history.json" ]; then
  cat > "$MEME_DIR/history.json" << 'EOF'
{
  "updates": []
}
EOF
  echo "Created $MEME_DIR/history.json"
else
  echo "$MEME_DIR/history.json already exists"
fi

echo "Meme knowledge base initialized at $MEME_DIR"
