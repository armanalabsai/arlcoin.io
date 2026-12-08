"""Self-check for audit.py on a made-up collection (no third-party files): a sound bundle passes,
a changed byte, a missing block, a non-IPFS tokenURI and wrong supply or royalty all fail.

  python test_audit.py
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile

import audit
from build import write_car

HERE = os.path.dirname(os.path.abspath(__file__))


def raw_cid(body):
    # CIDv1, raw codec, sha2-256: the form IPFS uses for small files added with raw leaves.
    return audit.Cid(bytes([1, audit.RAW, audit.SHA2_256, 32]) + hashlib.sha256(body).digest())


def make(tmp, tamper=None):
    blocks = {}
    tokens = []
    for tid in (1, 2, 3):
        image = f"image of token {tid}".encode() * 50
        icid = raw_cid(image)
        meta = json.dumps({"name": f"Token {tid}", "image": f"ipfs://{icid}"}).encode()
        mcid = raw_cid(meta)
        blocks[icid] = image
        blocks[mcid] = meta
        tokens.append({"id": tid, "token_uri": f"ipfs://{mcid}"})
    snap = {
        "chain_id": 8453,
        "contract": "0x0000000000000000000000000000000000000001",
        "block": 1,
        "total_supply": 3,
        "royalty_bps": 500,
        "expect": {"max_supply": 3, "royalty_bps": 500},
        "tokens": tokens,
    }
    if tamper == "uri":
        snap["tokens"][1]["token_uri"] = "https://example.com/2.json"
    if tamper == "royalty":
        snap["royalty_bps"] = 1000
    if tamper == "supply":
        snap["total_supply"] = 4
    if tamper == "missing":
        del blocks[next(iter(blocks))]
    json.dump(snap, open(os.path.join(tmp, "snapshot.json"), "w"))
    car = os.path.join(tmp, "bundle.car")
    write_car(blocks, list(blocks)[:1], car)
    if tamper == "byte":
        data = bytearray(open(car, "rb").read())
        data[-3] ^= 1
        open(car, "wb").write(bytes(data))


def run(tamper=None):
    with tempfile.TemporaryDirectory() as tmp:
        make(tmp, tamper)
        return subprocess.run(
            [
                sys.executable,
                os.path.join(HERE, "audit.py"),
                "--snapshot",
                os.path.join(tmp, "snapshot.json"),
                "--bundle",
                os.path.join(tmp, "bundle.car"),
                "--out",
                os.path.join(tmp, "verdict.json"),
            ],
            capture_output=True,
        ).returncode


def main():
    cases = {None: 0, "uri": 1, "royalty": 1, "supply": 1, "missing": 1, "byte": 2}
    bad = [f"{k or 'sound'}: exit {run(k)}, want {v}" for k, v in cases.items() if run(k) != v]
    for line in bad:
        print(line)
    print("ok" if not bad else "FAILED")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
