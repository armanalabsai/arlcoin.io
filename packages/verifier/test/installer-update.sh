#!/bin/sh
# The validator's own update, end to end, against a stand-in for GitHub made of files:
#   sh packages/verifier/test/installer-update.sh <repository root>
# It installs into ARL_VALIDATOR_HOME (default ~/.arl-validator), so point that at a scratch
# folder unless the machine is a throwaway one.
set -eu

repo="$(cd "$1" && pwd)"
ROOT="${ARL_VALIDATOR_HOME:-$HOME/.arl-validator}"
export ARL_VALIDATOR_HOME="$ROOT"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
R=armanalabsai/arlcoin.io
fake="$work/github"
mkdir -p "$fake/repos/$R/commits" "$fake/$R/tar.gz"
# curl reads the stand-in with file:// URLs; on Windows that needs a drive path.
base="file://$fake"
command -v cygpath >/dev/null 2>&1 && base="file:///$(cygpath -m "$fake")"
export ARL_VALIDATOR_API="$base" ARL_VALIDATOR_CODELOAD="$base"

A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc

# pack <commit> [broken]: this checkout as the archive GitHub would serve for that commit.
pack() {
  d="$work/src-$1/arlcoin.io-$1"
  mkdir -p "$d/packages/verifier" "$d/packages/protocol" "$d/apps/web/public"
  cp -R "$repo/packages/verifier/src" "$repo/packages/verifier/install" "$repo/packages/verifier/package.json" "$d/packages/verifier/"
  cp -R "$repo/packages/protocol/src" "$repo/packages/protocol/package.json" "$d/packages/protocol/"
  cp "$repo/apps/web/public/validator.sh" "$d/apps/web/public/"
  [ "${2:-}" = broken ] && printf 'process.exit(1);\n' >"$d/packages/verifier/src/cli.ts"
  tar -czf "$fake/$R/tar.gz/$1" -C "$work/src-$1" "arlcoin.io-$1"
}
head_is() { printf '%s' "$1" >"$fake/repos/$R/commits/main"; }
# follows <from> <to> <ahead> <behind>: what GitHub's compare says about the two commits.
mkdir -p "$fake/repos/$R/compare"
follows() {
  printf '{"status": "x", "ahead_by": %s, "behind_by": %s, "total_commits": %s}\n' "$3" "$4" "$3" \
    >"$fake/repos/$R/compare/$1...$2"
}
D=dddddddddddddddddddddddddddddddddddddddd
E=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
commit() { cat "$ROOT/app/COMMIT"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
v="$ROOT/arl-validator"

pack "$A"; pack "$B"; pack "$C" broken; pack "$D"; pack "$E"
follows "$A" "$B" 3 0
follows "$B" "$C" 1 0
# D is an ancestor of B that this machine never saw as the head; E is on another line.
follows "$B" "$D" 0 5
follows "$B" "$E" 2 1

# Report 2026-12-31: the one-line install passes no commit, so nothing was recorded and the first
# update had nothing to compare with. The archive GitHub serves names its commit, like this one.
echo "== the one-line install records the commit the archive names"
git -C "$repo" archive --format=tar.gz --prefix=arlcoin.io-main/ -o "$work/main.tar.gz" HEAD \
  packages/verifier packages/protocol apps/web/public
ARL_VALIDATOR_TARBALL="$work/main.tar.gz" sh "$repo/apps/web/public/validator.sh" >"$work/install.log" 2>&1 ||
  { cat "$work/install.log"; fail "the install failed"; }
[ "$(cat "$ROOT/app/COMMIT" 2>/dev/null)" = "$(git -C "$repo" rev-parse HEAD)" ] || fail "the archive's commit is not recorded"

echo "== install commit A"
ARL_VALIDATOR_TARBALL="$fake/$R/tar.gz/$A" ARL_VALIDATOR_COMMIT="$A" sh "$repo/apps/web/public/validator.sh" >"$work/install.log" 2>&1 ||
  { cat "$work/install.log"; fail "the install failed"; }
[ "$(commit)" = "$A" ] || fail "the installed commit is not recorded"
key="$(cksum <"$ROOT/key")"

echo "== nothing newer: up to date"
head_is "$A"
"$v" update | tee "$work/out"
grep -q "Up to date" "$work/out" || fail "it did not say it is up to date"

echo "== newer code waits out its delay"
head_is "$B"
"$v" update | tee "$work/out"
grep -q "waiting" "$work/out" || fail "it did not wait"
[ "$(commit)" = "$A" ] || fail "it moved before the delay passed"

echo "== after the delay it moves, and keeps the key"
awk -v back=$((49 * 3600)) '{ print $1 - back, $2 }' "$ROOT/seen" >"$ROOT/seen.t" && mv "$ROOT/seen.t" "$ROOT/seen"
"$v" update >"$work/out" 2>&1 || { cat "$work/out"; fail "the update failed"; }
[ "$(commit)" = "$B" ] || fail "it did not move to B"
[ "$(cksum <"$ROOT/key")" = "$key" ] || fail "the key changed"

echo "== code that cannot read its status is put back"
head_is "$C"
if "$v" update now >"$work/out" 2>&1; then cat "$work/out"; fail "the broken update reported success"; fi
grep -q "earlier code is back" "$work/out" || { cat "$work/out"; fail "it did not say the earlier code is back"; }
[ "$(commit)" = "$B" ] || fail "the broken code stayed"
"$v" status >/dev/null || fail "the validator cannot read its status after the roll-back"

echo "== an older commit is never put back over a newer one"
head_is "$A"
"$v" update now >"$work/out" 2>&1 || true
[ "$(commit)" = "$B" ] || fail "it went back to A"

# Security report 2026-12-28: the order of sight alone let a main branch reset to an older commit
# the machine had never seen put that commit over newer code.
echo "== an ancestor never seen before is not installed, even at once"
head_is "$D"
if "$v" update now >"$work/out" 2>&1; then cat "$work/out"; fail "the ancestor was accepted"; fi
grep -q "does not continue" "$work/out" || { cat "$work/out"; fail "it did not say why"; }
[ "$(commit)" = "$B" ] || fail "it went back to the ancestor D"

echo "== a commit on another line is not installed"
head_is "$E"
if "$v" update now >"$work/out" 2>&1; then cat "$work/out"; fail "the other line was accepted"; fi
[ "$(commit)" = "$B" ] || fail "it moved to the other line"

echo "== a commit whose relation cannot be read is not installed"
rm "$fake/repos/$R/compare/$B...$E"
if "$v" update now >"$work/out" 2>&1; then cat "$work/out"; fail "an unread relation was accepted"; fi
[ "$(commit)" = "$B" ] || fail "it moved without knowing the relation"

echo "ok"
