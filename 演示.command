#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .run

PORT=5173
PID_FILE=".run/dev.pid"
DEMO_URL="http://127.0.0.1:${PORT}/?demo=1"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "正在打开 data-mask 虚构演示模式（不覆盖你的真实本地项目字典）：${DEMO_URL}"
  open "$DEMO_URL"
  exit 0
fi

if [ ! -d "node_modules" ]; then
  echo "首次运行，正在安装本地依赖..."
  pnpm install
fi

echo "正在启动 data-mask 虚构演示模式..."
nohup pnpm dev > .run/server.log 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

for _ in $(seq 1 30); do
  if curl -s "http://127.0.0.1:${PORT}" >/dev/null 2>&1; then
    echo "演示模式已就绪：${DEMO_URL}"
    open "$DEMO_URL"
    exit 0
  fi
  sleep 0.5
done

echo "启动超时，请查看日志：.run/server.log"
exit 1
