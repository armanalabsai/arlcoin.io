# NFT collection audit

ARL validators check, offline and by re-running the same container, that an NFT collection is what
it says it is:

- every sampled token's `tokenURI` points to IPFS, and its metadata resolves from the bundle;
- every image named in that metadata is on IPFS and resolves too;
- every IPFS block in the bundle hashes to its CID, so nothing can be swapped or forged;
- `totalSupply` is not above the declared maximum;
- the ERC-2981 royalty of every sampled token equals the declared royalty, and with
  `--royalty-receiver` it is paid to the declared address;
- every sampled token gave a `tokenURI`: one that gave none fails the audit.

The verdict (`verdict.json`) lists each token's metadata and image CIDs with their SHA-256, so
a buyer, marketplace or launchpad can cite one result instead of trusting a screenshot.

## Run it

```sh
# 1. Read the collection at one block and fetch its IPFS content as CAR files
python build.py --rpc https://mainnet.base.org --contract 0xYourCollection \
    --sample 10 --max-supply 10000 --royalty-bps 500 --royalty-receiver 0xCreator \
    --out audit-job

# 2. Check it offline in the container
docker run --rm --network none -v "$PWD/audit-job:/work:ro" -v "$PWD/out:/out" \
    ghcr.io/armanalabsai/arl-nftaudit:latest
cat out/verdict.json
```

`build.py` also writes `spec.json`, an `arl-reexec/1` job spec: put the two inputs at public URLs,
pin the image digest, and post it as a verified job so staked validators re-run it.

Exit codes: `0` pass, `1` a check failed (the reasons are in `problems`), `2` the inputs cannot be
read (for example a block that does not match its CID).

## What it does not check

- The on-chain values in `snapshot.json` (supply, royalty, token URIs) are read by `build.py`
  at a recorded block. The container does not re-read the chain, so anyone can re-read the same
  values at that block to confirm them.
- Only IPFS content counts as fixed. A `tokenURI` or image on an ordinary web server can change
  later, so the audit marks it as a problem rather than passing it.
- It samples tokens; `--sample` sets how many. A token outside the sample can carry another
  royalty.
- Without `--royalty-receiver` the receiver is recorded in the verdict but not compared.

## Self-check

```sh
python test_audit.py   # a made-up collection: sound passes, each kind of tampering fails
```
