#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .run

PORT=5173
PID_FILE=".run/dev.pid"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "data-mask 已在运行：http://127.0.0.1:${PORT}"
  open "http://127.0.0.1:${PORT}"
  exit 0
fi

if [ ! -d "node_modules" ]; then
  echo "首次运行，正在安装本地依赖..."
  pnpm install
fi

echo "正在启动 data-mask 本地工作台（纯浏览器本地运行，零上传）..."
nohup pnpm dev > .run/server.log 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

for _ in $(seq 1 30); do
  if curl -s "http://127.0.0.1:${PORT}" >/dev/null 2>&1; then
    echo "启动成功：http://127.0.0.1:${PORT}"
    open "http://127.0.0.1:${PORT}"
    exit 0
  fi
  sleep 0.5
done

echo "启动超时，请查看日志：.run/server.log"
exit 1
