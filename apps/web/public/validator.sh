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
# It keeps itself up to date: once a day it looks at the main branch and moves to code that it
# first saw at least 48 hours earlier and that continues from the code it runs, checks that the
# new code reads its status, and puts the earlier code back if it does not. `arl-validator auto-update off` turns that off,
# `arl-validator update now` takes the newest code at once. ARL_VALIDATOR_AUTO_UPDATE=0 installs
# with it off.
#
# Source: https://github.com/armanalabsai/arlcoin.io (apps/web/public/validator.sh)

set -eu
umask 077

ROOT="${ARL_VALIDATOR_HOME:-$HOME/.arl-validator}"
REF="${ARL_VALIDATOR_REF:-refs/heads/main}"
REPO="armanalabsai/arlcoin.io"
UNIT="$HOME/.config/systemd/user/arl-validator.service"
PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.plist"
UPDATE_UNIT="$HOME/.config/systemd/user/arl-validator-update"
UPDATE_PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.update.plist"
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
# The commit this code is: the update compares against it. An update passes it in; for the first
# install it is read from the archive, whose header names the commit GitHub (`git archive`) packed.
commit="${ARL_VALIDATOR_COMMIT:-}"
[ -n "$commit" ] || commit="$(gzip -dc "$tmp/code.tar.gz" 2>/dev/null | dd bs=512 count=2 2>/dev/null |
  LC_ALL=C tr -d '\000' | LC_ALL=C sed -n 's/.*comment=\([0-9a-f]\{40\}\).*/\1/p' | head -n 1)"
[ -z "$commit" ] || printf '%s\n' "$commit" >"$app.new/COMMIT"

# The command for everything afterwards. It is written beside the old one and moved into place,
# because an update runs this installer from the old command while that is still being read.
cat >"$ROOT/arl-validator.new" <<'EOF'
#!/bin/sh
# ARL validator: run | start | stop | status | logs | update [now] | auto-update on|off |
# withdraw <address> | uninstall
set -eu
ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="armanalabsai/arlcoin.io"
UNIT="$HOME/.config/systemd/user/arl-validator.service"
PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.plist"
UPDATE_UNIT="$HOME/.config/systemd/user/arl-validator-update"
UPDATE_PLIST="$HOME/Library/LaunchAgents/io.arlcoin.validator.update.plist"
AGENT="gui/$(id -u)/io.arlcoin.validator"
mac() { [ "$(uname -s)" = Darwin ]; }
# The daily update, on or off.
schedule() {
  if mac; then
    launchctl bootout "$AGENT.update" 2>/dev/null || true
    [ "$1" = off ] || [ ! -f "$UPDATE_PLIST" ] || launchctl bootstrap "gui/$(id -u)" "$UPDATE_PLIST"
  elif [ -f "$UPDATE_UNIT.timer" ]; then
    if [ "$1" = off ]; then
      systemctl --user disable --now arl-validator-update.timer
    else
      systemctl --user enable --now arl-validator-update.timer
    fi
  fi
}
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
  update)
    # Moves to the newest code of the main branch that this machine first saw at least
    # `update-delay-hours` ago (48 unless that file says otherwise). The delay leaves time to
    # notice a bad change before any validator runs it. `update now` takes the newest at once.
    api="${ARL_VALIDATOR_API:-https://api.github.com}"
    codeload="${ARL_VALIDATOR_CODELOAD:-https://codeload.github.com}"
    head="$(curl -fsSL -H "Accept: application/vnd.github.sha" "$api/repos/$REPO/commits/main" | tr -d '\r\n')"
    if [ "${#head}" != 40 ] || [ -n "$(printf '%s' "$head" | tr -d '0-9a-f')" ]; then
      echo "The newest commit could not be read. Nothing was changed."
      exit 1
    fi
    now="$(date +%s)"
    touch "$ROOT/seen"
    grep -q " $head\$" "$ROOT/seen" || echo "$now $head" >>"$ROOT/seen"
    tail -n 60 "$ROOT/seen" >"$ROOT/seen.new" && mv "$ROOT/seen.new" "$ROOT/seen"
    have="$(cat "$ROOT/app/COMMIT" 2>/dev/null || true)"
    if [ "${2:-}" = now ]; then
      before="$now"
    else
      hours="$(cat "$ROOT/update-delay-hours" 2>/dev/null || echo 48)"
      before="$((now - hours * 3600))"
    fi
    # The newest commit seen early enough, and only if it was seen after the one that runs now:
    # an older commit is never put back over a newer one.
    want="$(awk -v t="$before" -v have="$have" '
      $2 == have { at = NR }
      $1 <= t { pick = $2; line = NR }
      END { if (pick != "" && pick != have && line > at) print pick }' "$ROOT/seen")"
    if [ -z "$want" ]; then
      if [ "$head" = "$have" ]; then
        echo "Up to date ($have)."
      else
        echo "Newer code is waiting out its delay, or is older than what runs; nothing to do yet."
      fi
      exit 0
    fi
    # The order of sight is not enough: a main branch moved back to an older commit that this
    # machine never saw would pass it. The new commit must continue from the one that runs,
    # with nothing of it left behind; when that cannot be read, nothing is changed.
    if [ -n "$have" ]; then
      relation="$(curl -fsSL "$api/repos/$REPO/compare/$have...$want" || true)"
      ahead="$(printf '%s' "$relation" | sed -n 's/.*"ahead_by": *\([0-9][0-9]*\).*/\1/p' | head -n 1)"
      behind="$(printf '%s' "$relation" | sed -n 's/.*"behind_by": *\([0-9][0-9]*\).*/\1/p' | head -n 1)"
      if [ "${behind:-unread}" != 0 ] || [ "${ahead:-0}" = 0 ]; then
        echo "$want does not continue from the code that runs ($have). Nothing was changed."
        exit 1
      fi
    fi
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    curl -fsSL "$codeload/$REPO/tar.gz/$want" -o "$tmp/code.tar.gz"
    mkdir "$tmp/code"
    tar -xzf "$tmp/code.tar.gz" -C "$tmp/code" --strip-components 1
    [ -f "$tmp/code/apps/web/public/validator.sh" ] || {
      echo "The download could not be unpacked. Nothing was changed."
      exit 1
    }
    echo "Updating to $want..."
    ARL_VALIDATOR_HOME="$ROOT" ARL_VALIDATOR_TARBALL="$tmp/code.tar.gz" ARL_VALIDATOR_COMMIT="$want" \
      sh "$tmp/code/apps/web/public/validator.sh"
    ;;
  auto-update)
    case "${2:-}" in
      on | off)
        printf '%s\n' "$2" >"$ROOT/auto-update"
        schedule "$2"
        echo "The daily update is $2."
        ;;
      *) echo "The daily update is $(cat "$ROOT/auto-update" 2>/dev/null || echo on).  arl-validator auto-update on|off" ;;
    esac
    ;;
  uninstall)
    echo "Withdraw the ARL first: after the key is deleted nobody can reach the stake."
    printf 'Remove the validator from this machine? Type YES: '
    read -r answer
    [ "$answer" = "YES" ] || { echo "Nothing was removed."; exit 0; }
    schedule off 2>/dev/null || true
    if mac; then launchctl bootout "$AGENT" 2>/dev/null || true; else systemctl --user disable --now arl-validator 2>/dev/null || true; fi
    rm -f "$UNIT" "$PLIST" "$UPDATE_UNIT.service" "$UPDATE_UNIT.timer" "$UPDATE_PLIST"
    rm -rf "$ROOT/app" "$ROOT/state"
    echo "Removed. The key is kept in $ROOT/key; delete that file yourself once it is empty of funds."
    ;;
  *) echo "arl-validator: run | start | stop | status | logs | update [now] | auto-update on|off | withdraw <address> | uninstall"; exit 2 ;;
esac
EOF
chmod 700 "$ROOT/arl-validator.new"
mv "$ROOT/arl-validator.new" "$ROOT/arl-validator"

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
# The daily update: on, unless ARL_VALIDATOR_AUTO_UPDATE=0 at the first install. Change it later
# with `arl-validator auto-update on|off`.
if [ ! -f "$ROOT/auto-update" ]; then
  if [ "${ARL_VALIDATOR_AUTO_UPDATE:-1}" = 0 ]; then echo off >"$ROOT/auto-update"; else echo on >"$ROOT/auto-update"; fi
fi

# Swap the new code in only now that it is complete.
if [ -n "$MAC" ]; then
  launchctl bootout "gui/$(id -u)/io.arlcoin.validator" 2>/dev/null || true
else
  systemctl --user stop arl-validator 2>/dev/null || true
fi
earlier=""
if [ -d "$app" ]; then
  rm -rf "$app.old"
  mv "$app" "$app.old"
  earlier=1
fi
mv "$app.new" "$app"

if ! "$ROOT/arl-validator" status; then
  if [ -n "$earlier" ]; then
    # An update that cannot read its status does not stay: the code that ran before is put back
    # and started again.
    rm -rf "$app"
    mv "$app.old" "$app"
    if [ -n "$MAC" ]; then
      [ ! -f "$PLIST" ] || launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || true
    else
      systemctl --user start arl-validator 2>/dev/null || true
    fi
    say "The new code could not read its status, so the earlier code is back and running."
  else
    say "The validator could not read its status. Check the key in $ROOT/key and the connection."
  fi
  exit 1
fi
rm -rf "$app.old"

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
  # The daily update, at a minute of its own so that validators do not all ask at once.
  cat >"$UPDATE_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>io.arlcoin.validator.update</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ROOT/arl-validator</string>
    <string>update</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$PATH</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>$(($(date +%s) / 60 % 6))</integer><key>Minute</key><integer>$(($(date +%s) % 60))</integer></dict>
  <key>StandardOutPath</key><string>$ROOT/update.log</string>
  <key>StandardErrorPath</key><string>$ROOT/update.log</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/io.arlcoin.validator.update" 2>/dev/null || true
  [ "$(cat "$ROOT/auto-update")" = off ] || launchctl bootstrap "gui/$(id -u)" "$UPDATE_PLIST"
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
  # The daily update, at a time of its own so that validators do not all ask at once.
  cat >"$UPDATE_UNIT.service" <<EOF
[Unit]
Description=ARL validator update

[Service]
Type=oneshot
Environment="PATH=$PATH"
ExecStart=$ROOT/arl-validator update
EOF
  cat >"$UPDATE_UNIT.timer" <<EOF
[Unit]
Description=ARL validator update, once a day

[Timer]
OnCalendar=daily
RandomizedDelaySec=6h
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now arl-validator
  if [ "$(cat "$ROOT/auto-update")" = off ]; then
    systemctl --user disable --now arl-validator-update.timer 2>/dev/null || true
  else
    systemctl --user enable --now arl-validator-update.timer
  fi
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
