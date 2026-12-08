"""Prepares an ARL NFT collection audit: reads the collection on chain at one block, samples tokens,
fetches the IPFS blocks of their metadata and images as CAR files, and writes the two inputs the
audit container checks offline (snapshot.json, bundle.car) plus an arl-reexec/1 spec.

  python build.py --rpc https://mainnet.base.org --contract 0x… --sample 10 \
      --max-supply 10000 --royalty-bps 500 --out ./audit-job

Nothing here needs to be trusted: the container hashes every block against its CID, and the
snapshot names the block, so anyone can read the same values on chain again.
"""

import argparse
import hashlib
import json
import os
import sys
import urllib.request

import audit

GATEWAYS = [
    "https://gateway.pinata.cloud",
    "https://ipfs.filebase.io",
    "https://4everland.io",
    "https://ipfs.io",
]
UA = {"User-Agent": "arl-nft-audit/1"}


def rpc(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, body, {"content-type": "application/json", **UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.load(r)
    if "error" in res:
        raise RuntimeError(res["error"])
    return res["result"]


def call(url, to, data, block):
    try:
        return rpc(url, "eth_call", [{"to": to, "data": data}, block])
    except RuntimeError:
        return None


def word(n):
    return format(n, "064x")


def decode_string(hexdata):
    b = bytes.fromhex(hexdata[2:])
    off = int.from_bytes(b[:32], "big")
    n = int.from_bytes(b[off : off + 32], "big")
    return b[off + 32 : off + 32 + n].decode("utf-8")


def fetch_car(root, path):
    url_path = f"/ipfs/{root}/{path}" if path else f"/ipfs/{root}"
    last = None
    for gw in GATEWAYS:
        req = urllib.request.Request(
            f"{gw}{url_path}?format=car&dag-scope=entity",
            headers={"Accept": "application/vnd.ipld.car", **UA},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            car_blocks(data)  # raises unless every block matches its CID
            return data
        except Exception as error:  # noqa: BLE001 - any gateway failure moves on
            last = error
    raise RuntimeError(f"no gateway served {url_path} as CAR: {last}")


def car_blocks(data):
    path = "_tmp.car"
    open(path, "wb").write(data)
    try:
        return audit.read_car(path)
    finally:
        os.remove(path)


def write_car(blocks, roots, path):
    def uvarint(n):
        out = bytearray()
        while True:
            b = n & 0x7F
            n >>= 7
            out.append(b | (0x80 if n else 0))
            if not n:
                return bytes(out)

    # Header: DAG-CBOR {"roots": [CID…], "version": 1}, CIDs as tag 42 byte strings.
    def cbor_bytes(b):
        n = len(b)
        head = bytes([0x40 | n]) if n < 24 else bytes([0x58, n])
        return head + b

    roots_cbor = bytes([0x80 | len(roots)]) + b"".join(
        b"\xd8\x2a" + cbor_bytes(b"\x00" + r.raw) for r in roots
    )
    header = b"\xa2" + b"\x65roots" + roots_cbor + b"\x67version" + b"\x01"
    with open(path, "wb") as f:
        f.write(uvarint(len(header)) + header)
        for cid in sorted(blocks, key=lambda c: c.raw):
            body = blocks[cid]
            f.write(uvarint(len(cid.raw) + len(body)) + cid.raw + body)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rpc", required=True)
    ap.add_argument("--contract", required=True)
    ap.add_argument("--chain-id", type=int, default=8453)
    ap.add_argument("--sample", type=int, default=10)
    ap.add_argument("--first-id", type=int, default=1)
    ap.add_argument("--max-supply", type=int)
    ap.add_argument("--royalty-bps", type=int)
    ap.add_argument("--image", default="ghcr.io/armanalabsai/arl-nftaudit@sha256:REPLACE")
    ap.add_argument("--out", default="audit-job")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    block = rpc(args.rpc, "eth_blockNumber", [])
    supply_hex = call(args.rpc, args.contract, "0x18160ddd", block)
    supply = int(supply_hex, 16) if supply_hex and supply_hex != "0x" else None
    count = args.sample if supply is None else min(args.sample, supply)
    # Evenly spread ids from first-id over the supply, so the sample is not just the first few.
    span = supply or count
    ids = sorted({args.first_id + (i * span) // count for i in range(count)})

    royalty = call(args.rpc, args.contract, "0x2a55205a" + word(ids[0]) + word(10_000), block)
    royalty_bps = int(royalty[66:130], 16) if royalty and len(royalty) >= 130 else None

    blocks = {}
    roots = []
    tokens = []
    for tid in ids:
        res = call(args.rpc, args.contract, "0xc87b56dd" + word(tid), block)
        if not res:
            print(f"token {tid}: no tokenURI, skipped", file=sys.stderr)
            continue
        uri = decode_string(res)
        tokens.append({"id": tid, "token_uri": uri})
        ref = audit.ipfs_ref(uri)
        if ref is None:
            continue
        got = car_blocks(fetch_car(str(ref[0]), ref[1]))
        blocks.update(got)
        roots.append(ref[0])
        try:
            meta = json.loads(audit.Store(blocks).read(audit.Store(blocks).resolve(*ref)))
            iref = audit.ipfs_ref(meta.get("image") or meta.get("image_url") or "")
        except Exception:  # noqa: BLE001 - the container reports it
            iref = None
        if iref:
            blocks.update(car_blocks(fetch_car(str(iref[0]), iref[1])))
            roots.append(iref[0])
        print(f"token {tid}: {uri}")

    expect = {}
    if args.max_supply is not None:
        expect["max_supply"] = args.max_supply
    if args.royalty_bps is not None:
        expect["royalty_bps"] = args.royalty_bps
    snapshot = {
        "chain_id": args.chain_id,
        "contract": args.contract,
        "block": int(block, 16),
        "total_supply": supply,
        "royalty_bps": royalty_bps,
        "expect": expect,
        "tokens": tokens,
    }
    snap_path = os.path.join(args.out, "snapshot.json")
    with open(snap_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(snapshot, f, sort_keys=True, indent=1)
    car_path = os.path.join(args.out, "bundle.car")
    write_car(blocks, list(dict.fromkeys(roots)), car_path)

    def sha(p):
        return hashlib.sha256(open(p, "rb").read()).hexdigest()

    spec = {
        "version": "arl-reexec/1",
        "container_digest": args.image,
        "inputs": [
            {"kind": "file", "path": "snapshot.json", "url": "REPLACE_WITH_PUBLIC_URL", "sha256": sha(snap_path)},
            {"kind": "file", "path": "bundle.car", "url": "REPLACE_WITH_PUBLIC_URL", "sha256": sha(car_path)},
        ],
        "command": ["python", "/app/audit.py"],
        "outputs": ["verdict.json"],
        "limits": {"seconds": 600, "memory_mb": 1024, "cpus": 1},
        "expected_exit_code": 0,
    }
    with open(os.path.join(args.out, "spec.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(spec, f, indent=2)
    print(f"{len(tokens)} tokens, {len(blocks)} blocks, {os.path.getsize(car_path)} bytes in bundle.car")


if __name__ == "__main__":
    main()
