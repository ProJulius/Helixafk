#!/bin/sh
# Prepare the local Cloudflare WARP egresses used by the EXPERIMENTAL proxy.
#
# One free WARP device per egress, each exposed as its own SOCKS5 listener:
#   127.0.0.1:1080 ... 127.0.0.1:1085
#
# Idempotent: existing devices/profiles are kept. Run it on the bot host:
#   sh egress-setup.sh [dir] [count] [base-port]
set -eu

DIR="${1:-$(cd "$(dirname "$0")" && pwd)/egress}"
COUNT="${2:-6}"
BASE_PORT="${3:-1080}"

WGCF_URL="https://github.com/ViRb3/wgcf/releases/download/v2.3.1/wgcf_2.3.1_linux_arm64"
WIREPROXY_URL="https://github.com/pufferffish/wireproxy/releases/download/v1.1.3/wireproxy_linux_arm64.tar.gz"

mkdir -p "$DIR/bin" "$DIR/profiles" "$DIR/run"

if [ ! -x "$DIR/bin/wgcf" ]; then
  echo "downloading wgcf..."
  curl -fsSL --max-time 300 -o "$DIR/bin/wgcf" "$WGCF_URL"
  chmod +x "$DIR/bin/wgcf"
fi

if [ ! -x "$DIR/bin/wireproxy" ]; then
  echo "downloading wireproxy..."
  tmp="$(mktemp -d)"
  curl -fsSL --max-time 300 -o "$tmp/wireproxy.tar.gz" "$WIREPROXY_URL"
  tar -xzf "$tmp/wireproxy.tar.gz" -C "$DIR/bin"
  chmod +x "$DIR/bin/wireproxy"
  rm -rf "$tmp"
fi

i=1
while [ "$i" -le "$COUNT" ]; do
  profile="$DIR/profiles/warp$i"
  mkdir -p "$profile"
  port=$((BASE_PORT + i - 1))

  if [ ! -f "$profile/wgcf-account.toml" ]; then
    echo "registering WARP device $i..."
    "$DIR/bin/wgcf" --config "$profile/wgcf-account.toml" register \
      --accept-tos --name "helix-egress-$i"
  fi

  if [ ! -f "$profile/wgcf-profile.conf" ]; then
    echo "generating WireGuard profile $i..."
    "$DIR/bin/wgcf" --config "$profile/wgcf-account.toml" generate \
      -p "$profile/wgcf-profile.conf"
  fi

  cat > "$profile/wireproxy.conf" <<EOF
WGConfig = $profile/wgcf-profile.conf

[Socks5]
BindAddress = 127.0.0.1:$port

[Resolve]
ResolveStrategy = ipv6
EOF

  echo "egress $i ready on 127.0.0.1:$port"
  i=$((i + 1))
done

echo "done: $DIR"
