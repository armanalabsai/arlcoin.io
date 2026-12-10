"""ARL pilot check for a Crovia TACET silence proof, run offline by each validator.

Passes (exit 0, result.json "pass": true) only when:
  1. the proof file and the TACET trust root match the SHA-256 digests pinned in the job spec;
  2. the query is for the pinned model and the pinned epoch range;
  3. the outer Seal's issuer id and public key match `proof_issuer` in the pinned trust root;
  4. `tacet-operator verify --offline --operator-pubkey <operator.pubkey.key_hex>` exits 0 and
     reports ok: true with strength_verified >= 2.
The drand round bytes and the Bitcoin (OpenTimestamps) anchors need the network, so this offline
run does not check them; anyone can check them with Crovia's tools.

Usage: python check.py proof.json trust_root.json /out/result.json
Environment: PROOF_SHA256, ROOT_SHA256, TARGET_ID, FROM_EPOCH, TO_EPOCH, MIN_STRENGTH (default 2).
"""

import hashlib
import json
import os
import subprocess
import sys


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def find(obj, key):
    """First value stored under `key` anywhere in a JSON tree."""
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        for v in obj.values():
            r = find(v, key)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = find(v, key)
            if r is not None:
                return r
    return None


def main():
    proof_path, root_path, out_path = sys.argv[1:4]
    problems = []
    proof_digest, root_digest = sha256(proof_path), sha256(root_path)
    if proof_digest != os.environ["PROOF_SHA256"]:
        problems.append("proof digest " + proof_digest + " is not the pinned one")
    if root_digest != os.environ["ROOT_SHA256"]:
        problems.append("trust root digest " + root_digest + " is not the pinned one")

    proof = json.load(open(proof_path, encoding="utf-8"))
    root = json.load(open(root_path, encoding="utf-8"))
    q = proof.get("query", {})
    if q.get("target_id") != os.environ["TARGET_ID"]:
        problems.append("model is " + str(q.get("target_id")))
    if q.get("from_epoch") != int(os.environ["FROM_EPOCH"]) or q.get("to_epoch") != int(os.environ["TO_EPOCH"]):
        problems.append("epochs are " + str(q.get("from_epoch")) + "-" + str(q.get("to_epoch")))

    issuer = root.get("proof_issuer") or {}
    want_id = issuer.get("id")
    want_key = (issuer.get("pubkey") or {}).get("key_hex")
    seal_issuer = (proof.get("seal") or {}).get("issuer") or {}
    got_id = seal_issuer.get("id")
    got_key = (seal_issuer.get("pubkey") or {}).get("key_hex")
    if not want_id or got_id != want_id:
        problems.append("seal issuer id " + str(got_id) + " is not proof_issuer " + str(want_id))
    if not want_key or got_key != want_key:
        problems.append("seal issuer key does not match proof_issuer")

    operator_key = root["operator"]["pubkey"]["key_hex"]
    run = subprocess.run(
        [sys.executable, "-m", "tacet_operator.cli", "verify", proof_path, "--offline",
         "--operator-pubkey", operator_key],
        capture_output=True, text=True, timeout=240,
    )
    report = None
    try:
        report = json.loads(run.stdout)
    except ValueError:
        problems.append("tacet-operator printed no JSON report")
    strength = find(report, "strength_verified") if report is not None else None
    ok = find(report, "ok") if report is not None else None
    if run.returncode != 0:
        problems.append("tacet-operator exited " + str(run.returncode))
    if ok is not True:
        problems.append("tacet-operator ok is " + str(ok))
    if not isinstance(strength, int) or strength < int(os.environ.get("MIN_STRENGTH", "2")):
        problems.append("strength_verified is " + str(strength))

    result = {
        "pass": not problems,
        "problems": problems,
        "proof_sha256": proof_digest,
        "trust_root_sha256": root_digest,
        "target_id": q.get("target_id"),
        "epochs": [q.get("from_epoch"), q.get("to_epoch")],
        "seal_issuer": got_id,
        "tacet_operator": {"exit": run.returncode, "ok": ok, "strength_verified": strength},
        "not_checked_offline": ["drand round bytes", "Bitcoin (OpenTimestamps) anchors"],
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, sort_keys=True)
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
