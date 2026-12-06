# x402Pilot (x402 Data API) company lookup, checked by ARL validators

A sandbox run for the pilot with [x402Pilot (x402 Data API)](https://apix402data.com): one response
of its SEC EDGAR company-enrichment endpoint, saved byte for byte and pinned by its SHA-256, and a
small script that extracts three deterministic fields from it. ARL validators re-run the script on
the pinned file in a container with no network and sign the result.

| File               | What it is                                                                    |
| ------------------ | ----------------------------------------------------------------------------- |
| `response.raw`     | `POST https://apix402data.com/api/free/company` with `{"ticker":"UBER"}`, 2026-12-07, unchanged |
| `extract.mjs`      | Checks the SHA-256 and extracts `company_name`, `cik` and `sic_code` from `results[0]` |
| `extract.test.mjs` | The expected values, and a changed response refused                          |

SHA-256 of `response.raw`:
`9b616a0982e917383525c3ecd44d13f8e8e6c8fa01eb5f4e0d8963adbf3eeddb`

```sh
node extract.mjs        # prints the three fields
node --test             # what the validators run
```

The validators confirm that these values come from exactly this file. Whether the file is what the
API returned at that moment rests on the saved copy; a signed response from the API would let them
check that too.
