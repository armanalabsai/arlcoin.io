#!/bin/sh
# ARL validator for Linux and macOS. One line installs it; after that it runs as a service of
# your user (systemd on Linux, launchd on a Mac), starts by itself and restarts itself.
#
#   curl -fsSL https://arlcoin.io/validator.sh | sh
#
# Everything lives in ~/.arl-validator. The validator key is a file only your user can read and
# never leaves the machine. Afterwards:
#
#   ~/.arl-validator/arl-validator status | logs | stop | start | withdraw <address> | uninstall
#
# Source: https://github.com/armanalabsai/arlcoin.io (apps/web/public/validator.sh)

set -eu
umask 077

ROOT="${ARL_VALIDATOR_HOME:-$HOME/.arl-validator}"
REF="${ARL_VALIDATOR_REF:-refs/heads/main}"
REPO="armanalabsai/arlcoin.io"
UNIT="$HOME/.config/systemd/user/arl-validator.service"
PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.plist"
MAC=""
[ "$(uname -s)" = Darwin ] && MAC=1

say() { printf '%s\n' "$*"; }

missing=""
for tool in node npm docker tar curl; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  say "Install these first, then run the same line again:$missing"
  if [ -n "$MAC" ]; then
    say "Node.js 24: https://nodejs.org   Docker Desktop: https://www.docker.com/products/docker-desktop"
  else
    say "Node.js 24: https://nodejs.org   Docker: https://docs.docker.com/engine/install/"
  fi
  exit 1
fi
if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)'; then
  say "Node.js 22.18 or newer is needed (24 recommended): https://nodejs.org"
  exit 1
fi

say "Downloading the validator..."
mkdir -p "$ROOT"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ -n "${ARL_VALIDATOR_TARBALL:-}" ]; then
  # A copy of the repository archive already on disk, instead of the download.
  cp "$ARL_VALIDATOR_TARBALL" "$tmp/code.tar.gz"
else
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$tmp/code.tar.gz"
fi
mkdir "$tmp/code"
tar -xzf "$tmp/code.tar.gz" -C "$tmp/code" --strip-components 1
[ -f "$tmp/code/packages/verifier/src/cli.ts" ] || { say "The download could not be unpacked. Nothing was changed."; exit 1; }

app="$ROOT/app"
rm -rf "$app.new"
mkdir -p "$app.new/packages/verifier" "$app.new/packages/protocol"
cp -R "$tmp/code/packages/verifier/src" "$tmp/code/packages/verifier/package.json" "$app.new/packages/verifier/"
cp -R "$tmp/code/packages/protocol/src" "$tmp/code/packages/protocol/package.json" "$app.new/packages/protocol/"
printf '%s\n' '{ "name": "arl-validator", "private": true, "type": "module" }' >"$app.new/package.json"
# The dependencies, at the versions the verifier is tested with: viem, and the ML-DSA library of
# the post-quantum verdict signatures (docs/post-quantum.md).
viem="$(node -p "require('$app.new/packages/verifier/package.json').dependencies.viem")"
pq="$(node -p "require('$app.new/packages/protocol/package.json').dependencies['@noble/post-quantum']")"
(cd "$app.new" && npm install "viem@$viem" "@noble/post-quantum@$pq" --save-exact --no-audit --no-fund --loglevel=error)
mkdir -p "$app.new/node_modules/@arl"
ln -s ../../packages/protocol "$app.new/node_modules/@arl/protocol"

# The command for everything afterwards.
cat >"$ROOT/arl-validator" <<'EOF'
#!/bin/sh
# ARL validator: run | start | stop | status | logs | withdraw <address> | uninstall
set -eu
ROOT="$(cd "$(dirname "$0")" && pwd)"
UNIT="$HOME/.config/systemd/user/arl-validator.service"
PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.plist"
AGENT="gui/$(id -u)/io.arlcoin.validator"
mac() { [ "$(uname -s)" = Darwin ]; }
verifier() {
  ARL_VALIDATOR_KEY="$(cat "$ROOT/key")" ARL_STATE_DIR="$ROOT/state" ARL_MODE="$(cat "$ROOT/mode" 2>/dev/null || true)" \
    exec node "$ROOT/app/packages/verifier/src/cli.ts" "$@"
}
case "${1:-status}" in
  run) verifier start ;;
  status) verifier status ;;
  withdraw) verifier withdraw "${2:-}" ;;
  start) if mac; then launchctl bootstrap "gui/$(id -u)" "$PLIST"; else systemctl --user start arl-validator; fi ;;
  stop) if mac; then launchctl bootout "$AGENT"; else systemctl --user stop arl-validator; fi ;;
  logs) if mac; then tail -n 60 "$ROOT/validator.log"; else journalctl --user -u arl-validator -n 60 --no-pager; fi ;;
  uninstall)
    echo "Withdraw the ARL first: after the key is deleted nobody can reach the stake."
    printf 'Remove the validator from this machine? Type YES: '
    read -r answer
    [ "$answer" = "YES" ] || { echo "Nothing was removed."; exit 0; }
    if mac; then launchctl bootout "$AGENT" 2>/dev/null || true; else systemctl --user disable --now arl-validator 2>/dev/null || true; fi
    rm -f "$UNIT" "$PLIST"
    rm -rf "$ROOT/app" "$ROOT/state"
    echo "Removed. The key is kept in $ROOT/key; delete that file yourself once it is empty of funds."
    ;;
  *) echo "arl-validator: run | start | stop | status | logs | withdraw <address> | uninstall"; exit 2 ;;
esac
EOF
chmod 700 "$ROOT/arl-validator"

# The validator's account: an existing key in ARL_VALIDATOR_KEY, or a new one made here.
if [ ! -f "$ROOT/key" ]; then
  if [ -n "${ARL_VALIDATOR_KEY:-}" ]; then
    printf '%s' "$ARL_VALIDATOR_KEY" >"$ROOT/key"
  else
    node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' >"$ROOT/key"
    say "A new validator account was created. Its key is in $ROOT/key; keep a copy offline."
  fi
  chmod 600 "$ROOT/key"
fi

# ARL_VALIDATOR_MODE=queue: verification requests only; no job is accepted, so no bond is ever
# locked. `full` sits on job committees too: the machine must stay on while a job runs, or that
# job's bond is lost. A Mac starts in queue mode, a Linux machine in full mode. Change it later
# by editing the file `mode`.
default_mode=full
[ -n "$MAC" ] && default_mode=queue
[ -f "$ROOT/mode" ] || printf '%s\n' "${ARL_VALIDATOR_MODE:-$default_mode}" >"$ROOT/mode"

# Swap the new code in only now that it is complete.
if [ -n "$MAC" ]; then
  launchctl bootout "gui/$(id -u)/io.arlcoin.validator" 2>/dev/null || true
else
  systemctl --user stop arl-validator 2>/dev/null || true
fi
rm -rf "$app"
mv "$app.new" "$app"

if ! "$ROOT/arl-validator" status; then
  say "The validator could not read its status. Check the key in $ROOT/key and the connection."
  exit 1
fi

if [ -n "$MAC" ]; then
  mkdir -p "$(dirname "$PLIST")"
  # caffeinate keeps the Mac from sleeping on idle while the validator runs.
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>io.arlcoin.validator</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-i</string>
    <string>$ROOT/arl-validator</string>
    <string>run</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$ROOT/validator.log</string>
  <key>StandardErrorPath</key><string>$ROOT/validator.log</string>
</dict>
</plist>
EOF
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  say ""
  say "DONE. The validator runs in the background and starts when you sign in to this Mac."
  if [ "$(cat "$ROOT/mode")" = queue ]; then
    say "Mode: safe. It answers verification requests only, so nothing is lost when the Mac is off."
  fi
elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$(dirname "$UNIT")"
  cat >"$UNIT" <<EOF
[Unit]
Description=ARL validator
After=network-online.target docker.service
Wants=network-online.target

[Service]
# The service finds node and docker where this shell found them.
Environment="PATH=$PATH"
ExecStart=$ROOT/arl-validator run
Restart=always
RestartSec=30

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now arl-validator
  # Keep the service running when you are logged out.
  loginctl enable-linger "$(id -un)" 2>/dev/null ||
    say "Run once as root so the validator keeps running after you log out:  loginctl enable-linger $(id -un)"
  say ""
  say "DONE. The validator runs as a service and starts with the machine."
else
  say ""
  say "DONE. No user systemd here, so start it yourself and keep it running:"
  say "  $ROOT/arl-validator run"
fi
say ""
say "It needs 100 ARL or more as stake and a little ETH for gas, both on Base."
say "Send them to the validator address above. The ARL is staked for you; there is nothing else to do."
say "See it any time:  $ROOT/arl-validator status"
