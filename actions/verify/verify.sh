#!/usr/bin/env bash
# Opens an ARL verification of "the tests pass at this commit" and waits for the validators.
# Reads ARL_API, ARL_REPOSITORY, ARL_COMMIT, ARL_RUNTIME, ARL_DIRECTORY, ARL_TIMEOUT, ARL_FAIL.
# ARL_POLL (seconds between two looks, 15 unless set) is for tests.
set -euo pipefail

body=$(jq -n --arg r "$ARL_REPOSITORY" --arg c "$ARL_COMMIT" --arg t "$ARL_RUNTIME" --arg d "${ARL_DIRECTORY:-}" \
  '{repository: $r, commit: $c, runtime: $t} + (if $d == "" then {} else {directory: $d} end)')

opened=$(curl -sS --max-time 30 -X POST "$ARL_API/verifications" -H 'content-type: application/json' --data "$body")
id=$(jq -r '.requestId // empty' <<<"$opened")
if [[ ! "$id" =~ ^0x[0-9a-f]{64}$ ]]; then
  echo "::error::ARL did not open the request: $(jq -r '.error // .status // "no answer"' <<<"$opened")"
  exit 1
fi
proof="https://arlcoin.io/verify/?id=$id"
badge="$ARL_API/verifications/$id/badge.svg"
echo "Request $id opened: $proof"

status=pending
deadline=$(( $(date +%s) + ${ARL_TIMEOUT:-10} * 60 ))
while [[ "$status" == pending && $(date +%s) -lt $deadline ]]; do
  sleep "${ARL_POLL:-15}"
  got=$(curl -sS --max-time 30 "$ARL_API/verifications/$id" || echo '{}')
  status=$(jq -r '.status // "pending"' <<<"$got" 2>/dev/null || echo pending)
done

case "$status" in
  approved | rejected | pending | undecided) ;;
  *) status=undecided ;;
esac

{
  echo "request-id=$id"
  echo "status=$status"
  echo "proof=$proof"
  echo "badge=$badge"
} >>"$GITHUB_OUTPUT"

{
  echo "### ARL check: $status"
  echo
  echo "Commit \`$ARL_COMMIT\`, re-run by staked validators."
  echo
  echo "[Proof page]($proof)"
  echo
  echo "Badge for your README:"
  echo
  echo '```markdown'
  echo "[![ARL check]($badge)]($proof)"
  echo '```'
} >>"$GITHUB_STEP_SUMMARY"

# "undecided" is final as well: the request closed without a validator majority for a passing run.
# An answer this script does not know was set to "undecided" above, so it never passes either.
if [[ "${ARL_FAIL:-true}" == true ]]; then
  if [[ "$status" == rejected ]]; then
    echo "::error::The validators did not get a passing run at $ARL_COMMIT. $proof"
    exit 1
  fi
  if [[ "$status" == undecided ]]; then
    echo "::error::The check closed without a validator majority for a passing run at $ARL_COMMIT. $proof"
    exit 1
  fi
fi
if [[ "$status" == pending ]]; then
  echo "::warning::No result within ${ARL_TIMEOUT:-10} minutes. The request stays open: $proof"
fi
