#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

PID_FILE=".run/dev.pid"
PORT=5173

if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill -TERM "$PID" 2>/dev/null || true
    sleep 0.5
    kill -KILL "$PID" 2>/dev/null || true
    echo "已停止 data-mask 本地服务（PID: ${PID}）。"
  fi
  rm -f "$PID_FILE"
fi

# 清理可能残留的同端口 vite 子进程
PORT_PIDS="$(lsof -ti tcp:${PORT} 2>/dev/null || true)"
if [ -n "$PORT_PIDS" ]; then
  echo "$PORT_PIDS" | xargs kill -TERM 2>/dev/null || true
  echo "已清理占用端口 ${PORT} 的残留进程。"
fi

echo "data-mask 服务已完全停止。"
