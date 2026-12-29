"""ARL NFT collection audit: checks, offline, that each sampled token's metadata and image are
exactly the IPFS content its tokenURI names, and that supply and royalty match what was declared.

Inputs (read-only, no network):
  snapshot.json  the collection as read on chain at one block (contract, block, totalSupply,
                 royaltyInfo, tokenURI of each sampled token) and the declared expectations
  bundle.car     a CARv1 file with the IPFS blocks of every metadata file and image

Every block in the CAR is hashed and must match its CID, so the bundle cannot be forged: a path
resolves only if every block on the way from the tokenURI's root CID is present and genuine.

Writes /out/verdict.json (sorted keys, no timestamps) and exits 0 when the collection passes,
1 when a check fails, 2 when the inputs cannot be read.
"""

import argparse
import hashlib
import json
import sys

# ---------------------------------------------------------------- encodings

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
B32 = "abcdefghijklmnopqrstuvwxyz234567"


def b58decode(s):
    n = 0
    for ch in s:
        n = n * 58 + B58.index(ch)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\x00" * pad + raw


def b58encode(b):
    n = int.from_bytes(b, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(b) - len(b.lstrip(b"\x00"))) + out


def b32decode(s):
    bits = 0
    val = 0
    out = bytearray()
    for ch in s:
        val = (val << 5) | B32.index(ch)
        bits += 5
        if bits >= 8:
            bits -= 8
            out.append((val >> bits) & 0xFF)
    return bytes(out)


def b32encode(b):
    bits = 0
    val = 0
    out = ""
    for byte in b:
        val = (val << 8) | byte
        bits += 8
        while bits >= 5:
            bits -= 5
            out += B32[(val >> bits) & 31]
    if bits:
        out += B32[(val << (5 - bits)) & 31]
    return out


def varint(buf, i):
    shift = 0
    n = 0
    while True:
        b = buf[i]
        i += 1
        n |= (b & 0x7F) << shift
        if not b & 0x80:
            return n, i
        shift += 7


DAG_PB = 0x70
RAW = 0x55
SHA2_256 = 0x12
IDENTITY = 0x00


class Cid:
    """A parsed CID: version, codec and multihash, compared by its binary form."""

    def __init__(self, raw):
        self.raw = bytes(raw)
        if len(raw) == 34 and raw[0] == SHA2_256 and raw[1] == 32:
            self.version, self.codec, mh = 0, DAG_PB, raw
        else:
            self.version, i = varint(raw, 0)
            self.codec, i = varint(raw, i)
            mh = raw[i:]
        self.hash_code, j = varint(mh, 0)
        length, j = varint(mh, j)
        self.digest = mh[j : j + length]

    @classmethod
    def parse(cls, text):
        if text.startswith("Qm"):
            return cls(b58decode(text))
        if text.startswith("b"):
            return cls(b32decode(text[1:]))
        raise ValueError(f"unsupported CID encoding: {text[:12]}")

    def __str__(self):
        if self.version == 0:
            return b58encode(self.raw)
        return "b" + b32encode(self.raw)

    def __eq__(self, other):
        return self.raw == other.raw

    def __hash__(self):
        return hash(self.raw)


# ---------------------------------------------------------------- CAR and blocks


def read_car(path):
    """All blocks of a CARv1 file, each checked against its CID."""
    data = open(path, "rb").read()
    hlen, i = varint(data, 0)
    i += hlen
    blocks = {}
    while i < len(data):
        n, i = varint(data, i)
        end = i + n
        sec = data[i:end]
        i = end
        if sec[:2] == bytes([SHA2_256, 32]):
            cid_len = 34
        else:
            _, k = varint(sec, 0)
            _, k = varint(sec, k)
            _, k2 = varint(sec, k)
            mlen, k2 = varint(sec, k2)
            cid_len = k2 + mlen
        cid = Cid(sec[:cid_len])
        body = sec[cid_len:]
        if cid.hash_code == SHA2_256:
            ok = hashlib.sha256(body).digest() == cid.digest
        elif cid.hash_code == IDENTITY:
            ok = body == cid.digest
        else:
            raise ValueError(f"block {cid}: unsupported hash function {cid.hash_code:#x}")
        if not ok:
            raise ValueError(f"block {cid}: content does not match its CID")
        blocks[cid] = body
    return blocks


def pb_fields(buf):
    """Protobuf fields as (number, value) pairs: ints for varints, bytes for length-delimited."""
    i = 0
    out = []
    while i < len(buf):
        key, i = varint(buf, i)
        num, wt = key >> 3, key & 7
        if wt == 0:
            v, i = varint(buf, i)
        elif wt == 2:
            n, i = varint(buf, i)
            v = buf[i : i + n]
            i += n
        else:
            raise ValueError("unsupported protobuf wire type")
        out.append((num, v))
    return out


def dag_pb(body):
    links = []
    data = b""
    for num, v in pb_fields(body):
        if num == 2:
            link = {"hash": None, "name": "", "tsize": 0}
            for n2, v2 in pb_fields(v):
                if n2 == 1:
                    link["hash"] = Cid(v2)
                elif n2 == 2:
                    link["name"] = v2.decode("utf-8")
                elif n2 == 3:
                    link["tsize"] = v2
            links.append(link)
        elif num == 1:
            data = v
    unixfs = {"type": None, "data": b"", "fanout": 0}
    for num, v in pb_fields(data):
        if num == 1:
            unixfs["type"] = v
        elif num == 2:
            unixfs["data"] = v
        elif num == 6:
            unixfs["fanout"] = v
    return links, unixfs


DIRECTORY, FILE, RAW_NODE, HAMT = 1, 2, 0, 5


class Missing(Exception):
    pass


class Store:
    def __init__(self, blocks):
        self.blocks = blocks

    def get(self, cid):
        if cid.hash_code == IDENTITY:
            return cid.digest
        if cid not in self.blocks:
            raise Missing(f"block {cid} is not in the bundle")
        return self.blocks[cid]

    def child(self, cid, name):
        """The CID of entry `name` in the directory (plain or HAMT-sharded) at `cid`."""
        links, ufs = dag_pb(self.get(cid))
        if ufs["type"] == DIRECTORY:
            for link in links:
                if link["name"] == name:
                    return link["hash"]
            raise Missing(f"{name} is not in directory {cid}")
        if ufs["type"] == HAMT:
            width = len(format(ufs["fanout"] - 1, "X"))
            for link in links:
                if len(link["name"]) > width and link["name"][width:] == name:
                    return link["hash"]
            for link in links:
                if len(link["name"]) == width and link["hash"] in self.blocks:
                    try:
                        return self.child(link["hash"], name)
                    except Missing:
                        continue
            raise Missing(f"{name} is not in sharded directory {cid}")
        raise Missing(f"{cid} is not a directory")

    def resolve(self, root, path):
        cid = root
        for part in [p for p in path.split("/") if p]:
            cid = self.child(cid, part)
        return cid

    def read(self, cid):
        """The bytes of the file at `cid`."""
        body = self.get(cid)
        if cid.codec == RAW:
            return body
        if cid.codec != DAG_PB:
            raise Missing(f"{cid}: unsupported codec {cid.codec:#x}")
        links, ufs = dag_pb(body)
        if ufs["type"] not in (FILE, RAW_NODE):
            raise Missing(f"{cid} is not a file")
        return ufs["data"] + b"".join(self.read(link["hash"]) for link in links)


# ---------------------------------------------------------------- the audit


def ipfs_ref(uri):
    """(root CID, path) for ipfs://… and gateway …/ipfs/… URIs, None for anything else."""
    if uri.startswith("ipfs://"):
        rest = uri[len("ipfs://") :]
        if rest.startswith("ipfs/"):
            rest = rest[len("ipfs/") :]
    elif "/ipfs/" in uri:
        rest = uri.split("/ipfs/", 1)[1]
    else:
        return None
    rest = rest.split("?", 1)[0].split("#", 1)[0]
    root, _, path = rest.partition("/")
    return Cid.parse(root), path


def check_royalty(first_bps, royalties, expect):
    """The declared ERC-2981 royalty against every sampled token: the amount and who receives it.

    `royalties` holds one {"id", "receiver", "bps"} per sampled token. A snapshot written before
    they were read per token has only the first token's amount, and no receiver.
    """
    problems = []
    rows = royalties if isinstance(royalties, list) else []
    if "royalty_bps" in expect:
        want = expect["royalty_bps"]
        for row in rows:
            if row.get("bps") != want:
                problems.append(
                    f"token {row.get('id')}: royalty is {row.get('bps')} bps, declared {want} bps"
                )
        # The snapshot's own first-token amount, where no row already speaks for it.
        if first_bps != want and (not rows or first_bps != rows[0].get("bps")):
            problems.append(f"royalty is {first_bps} bps, declared {want} bps")
    if "royalty_receiver" in expect:
        want = str(expect["royalty_receiver"]).lower()
        if not rows:
            problems.append(f"the royalty receiver was not read, declared {want}")
        for row in rows:
            got = row.get("receiver")
            if not isinstance(got, str) or got.lower() != want:
                problems.append(f"token {row.get('id')}: royalty goes to {got}, declared {want}")
    return problems


def check_token(store, token):
    out = {"id": token["id"], "token_uri": token["token_uri"]}
    if not isinstance(token["token_uri"], str):
        out["problem"] = "the contract gave no tokenURI"
        return out
    ref = ipfs_ref(token["token_uri"])
    if ref is None:
        out["problem"] = "tokenURI is not on IPFS, so its content can change"
        return out
    try:
        meta_cid = store.resolve(*ref)
        meta_bytes = store.read(meta_cid)
        out["metadata_cid"] = str(meta_cid)
        out["metadata_sha256"] = hashlib.sha256(meta_bytes).hexdigest()
        meta = json.loads(meta_bytes)
        image = meta.get("image") or meta.get("image_url")
        if not isinstance(image, str):
            out["problem"] = "metadata has no image"
            return out
        out["image_uri"] = image
        iref = ipfs_ref(image)
        if iref is None:
            out["problem"] = "image is not on IPFS, so it can change"
            return out
        image_cid = store.resolve(*iref)
        out["image_cid"] = str(image_cid)
        out["image_sha256"] = hashlib.sha256(store.read(image_cid)).hexdigest()
    except (Missing, ValueError) as error:
        out["problem"] = str(error)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", default="/work/snapshot.json")
    ap.add_argument("--bundle", default="/work/bundle.car")
    ap.add_argument("--out", default="/out/verdict.json")
    args = ap.parse_args()
    try:
        snap = json.load(open(args.snapshot, encoding="utf-8"))
        store = Store(read_car(args.bundle))
    except (OSError, ValueError, KeyError) as error:
        print(f"cannot read the inputs: {error}", file=sys.stderr)
        return 2

    expect = snap.get("expect", {})
    tokens = [check_token(store, t) for t in snap["tokens"]]
    problems = [f"token {t['id']}: {t['problem']}" for t in tokens if "problem" in t]
    supply = snap.get("total_supply")
    if "max_supply" in expect and (supply is None or supply > expect["max_supply"]):
        problems.append(f"total supply {supply} is above the declared maximum {expect['max_supply']}")
    royalty = snap.get("royalty_bps")
    royalties = snap.get("royalties")
    problems += check_royalty(royalty, royalties, expect)
    if not tokens:
        problems.append("no tokens were sampled")

    verdict = {
        "version": "arl-nft-audit/1",
        "chain_id": snap.get("chain_id"),
        "contract": snap.get("contract"),
        "block": snap.get("block"),
        "total_supply": supply,
        "royalty_bps": royalty,
        "royalties": royalties,
        "expect": expect,
        "tokens": tokens,
        "problems": problems,
        "pass": not problems,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(verdict, f, sort_keys=True, indent=1)
    for line in problems:
        print(line)
    print(f"{len(tokens)} tokens checked, {'pass' if not problems else 'fail'}")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
