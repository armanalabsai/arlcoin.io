# Drawing proof

Proof that a file existed at a time and has not changed since. Made for drawings from
[ARLCAD](https://arlcoin.io/arlcad), and it works for any file.

Page: [arlcoin.io/arlcad/proof](https://arlcoin.io/arlcad/proof). The sender chooses a file and
records it; the receiver chooses the same file and sees the record.

## What is recorded

The device computes the SHA-256 digest of the file and sends only that, with a name the sender
writes. The file never leaves the device. A file changed by one byte has another digest and no
record.

| Field        | Meaning                                                        |
| ------------ | -------------------------------------------------------------- |
| `digest`     | SHA-256 of the file's bytes, `0x` and 64 hex digits            |
| `recordedAt` | when the digest was first recorded, in unix seconds            |
| `label`      | the name the sender wrote, at most 80 characters, may be empty |

The first record of a digest stands: posting it again changes neither the time nor the name.
The name is what the sender wrote; it is not a checked identity.

## API

```sh
# record (201 when new, 200 with the existing record when the digest is already there)
curl -X POST https://arlcoin.io/api/v1/drawings \
  -H "content-type: application/json" \
  -d '{"digest":"0x<64 hex digits>","label":"Parcel 12, North Survey Office"}'

# read (200 with the record, 404 when there is none)
curl https://arlcoin.io/api/v1/drawings/0x<64 hex digits>
```

No key and no wallet. One caller can add 50 new records in 24 hours; reading has no such limit.
Nothing is sent on chain.

Code: `packages/mcp/src/drawings.ts`, table `db/verification/0016_drawings.sql`, tests
`packages/mcp/test/drawings.test.ts`.
