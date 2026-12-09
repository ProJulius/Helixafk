#!/bin/sh
cd /home/ivan/updated || exit 1
while true; do
  echo "[tunnel] starting connector $(date -u +%FT%TZ)"
  TUNNEL_TOKEN=$(cat /home/ivan/.cloudflared/helix-afk.token) cloudflared tunnel run --protocol http2
  echo "[tunnel] connector exited ($?), restarting in 5s"
  sleep 5
done >> /home/ivan/updated/tunnel.out.log 2>&1
