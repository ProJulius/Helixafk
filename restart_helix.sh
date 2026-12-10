#!/bin/sh
set -u
cd /home/ivan/updated || exit 1

echo "--- stopping tmux helix ---"
tmux send-keys -t helix C-c 2>/dev/null || true
sleep 8

i=0
while pgrep -f 'node index.js' >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 15 ]; then
    break
  fi
  sleep 1
done
if pgrep -f 'node index.js' >/dev/null 2>&1; then
  echo "node still running, sending TERM"
  pkill -TERM -f 'node index.js' 2>/dev/null || true
  sleep 3
fi

tmux kill-session -t helix 2>/dev/null || true

echo "--- starting helix ---"
# Node 22 (installed in ~/node22) is faster than the system Node 18; rollback: NODE=node.
# A bigger young-generation space means fewer garbage-collection pauses.
NODE=/home/ivan/node22/bin/node
tmux new-session -d -s helix -c /home/ivan/updated "NODE_OPTIONS=--max-semi-space-size=32 $NODE index.js >> /home/ivan/updated/bot.out.log 2>&1"
sleep 10

PID=$(pgrep -f 'node index.js' | head -1)
if [ -n "$PID" ]; then
  echo "$PID" > bot.pid
  echo "started pid $PID"
else
  echo "FAILED to start"
fi

echo "--- sessions ---"
tmux list-sessions 2>&1
echo "--- log tail ---"
tail -15 bot.out.log
echo "--- health ---"
curl -s -o /dev/null -w 'health %{http_code}\n' http://127.0.0.1:3000/api/health
echo "--- url ---"
cat url.txt
