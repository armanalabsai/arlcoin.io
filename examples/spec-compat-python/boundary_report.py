"""Compare real published Python and repository TS APIs, offline.

A Python hash is not a schema/semantic validation result: the published
package implements hashing only. Preserve raw JSON spellings and report both
TS schema validation and comparable raw canonical hash behavior.
"""
import argparse
import importlib.metadata
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from compat import (load_json, validate_task, validate_proof,
                    task_hash, proof_hash)

HERE = Path(__file__).resolve().parent
VECTORS = HERE / "boundary-vectors.json"


def attempt(fn):
    try:
        return {"status": "ok", **fn()}
    except (ValueError, TypeError) as exc:
        return {"status": "rejected", "error": type(exc).__name__, "message": str(exc)}


def independent(case):
    """Execute the existing spec-only loader, validator and digest."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "input.json"
        path.write_text(case["input_json"], encoding="utf-8")
        def run():
            obj = load_json(path)
            validate, digest = ((validate_task, task_hash) if case["format"] == "task"
                                else (validate_proof, proof_hash))
            validate(obj)
            return {"hash": digest(obj)}
        return attempt(run)


def published_python(case):
    from arl_protocol.task import task_hash as sdk_task_hash
    from arl_protocol.proof import proof_hash as sdk_proof_hash
    def run():
        obj = json.loads(case["input_json"])
        digest = sdk_task_hash if case["format"] == "task" else sdk_proof_hash
        return {"hash": digest(obj)}
    return {"raw_hash": attempt(run), "validation": "not_implemented_by_hash_api"}


def compare(ts, py):
    a, b = ts["raw_hash"], py["raw_hash"]
    if a["status"] != b["status"]:
        return "differ"
    if a["status"] == "rejected":
        return "agree_rejected"
    return "agree_hash" if a["hash"] == b["hash"] else "differ"


def observations(doc):
    expected_version = doc["python_package"].split("==", 1)[1]
    if importlib.metadata.version("arl-protocol") != expected_version:
        raise RuntimeError(f"install arl-protocol=={expected_version}")
    ts = json.loads(subprocess.check_output(
        ["node", str(HERE / "boundary-ts.mjs")], text=True, timeout=60))
    results = {}
    for case in doc["cases"]:
        c = case["id"]
        py = published_python(case)
        results[c] = {"typescript": ts[c], "python": py,
                      "independent": independent(case), "hash_agreement": compare(ts[c], py)}
    return results


def main():
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true", help="record fresh measured results")
    mode.add_argument("--check", action="store_true", help="verify entire recorded measurement")
    args = p.parse_args()
    doc = json.loads(VECTORS.read_text(encoding="utf-8"))
    measured = observations(doc)
    if args.write:
        for case in doc["cases"]:
            case["observed"] = measured[case["id"]]
        VECTORS.write_text(json.dumps(doc, ensure_ascii=True, indent=2) + "\n", encoding="utf-8")
        print(f"Recorded {len(measured)} cases")
        return 0
    expected = {case["id"]: case["observed"] for case in doc["cases"]}
    mismatch = [c for c in measured if measured[c] != expected[c]]
    print(json.dumps({"cases": len(measured), "matched": len(measured)-len(mismatch),
                      "mismatch": mismatch}, indent=2))
    return 1 if mismatch else 0


if __name__ == "__main__":
    sys.exit(main())
