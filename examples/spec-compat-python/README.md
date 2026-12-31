# Independent Python spec compatibility check

An offline, spec-only check of `arl-task/1` and `arl-proof/1` v0.1.0.
It reads the repository's published JSON vectors directly, rather than copying
them or importing the ARL reference packages. No wallet, private data, chain,
network access, or execution of a described workload is used at runtime.

## Reproduce

From the repository root, with Python 3.12:

```sh
python -m venv .venv-spec-compat
. .venv-spec-compat/bin/activate
python -m pip install -r examples/spec-compat-python/requirements.txt
python -m pytest -q examples/spec-compat-python
python examples/spec-compat-python/report.py
```

Dependency installation requires access to PyPI (or the same pinned wheels);
the check itself is offline. The JSON report has an individual expected and
actual outcome for each published vector, and returns a nonzero exit status
on any difference. Pytest also exercises independent boundary cases.
PyCryptodome supplies Keccak-256, not NIST SHA3-256.

## Sources and results

Source snapshot: `d4541b3b57238a7848aecb2e11856b39f7e2db36`.
Text sources: both v0.1.0 specification READMEs under `spec/`, and
`docs/reexecution-spec.md` for the referenced result manifest and canonical
key ordering. No reference implementation was used.

| Group | Cases | Matched |
| --- | ---: | ---: |
| Task / valid | 3 | 3 |
| Task / invalid | 13 | 13 |
| Proof / valid | 2 | 2 |
| Proof / invalid | 6 | 6 |
| Proof / mismatched binding | 6 | 6 |
| **Total** | **30** | **30** |

Python 3.12, pytest 8.4.2: 43 total tests passed (30 published vectors,
13 independent cases). The vector error substring comparisons are diagnostic,
not assertions that a particular wording is mandated by the specification.

## Ambiguities and scope limits

No disagreement between the checked vectors and the stated rules was observed.
These are the interpretive choices identified from the text; observed vector
agreement is not proof that untested inputs behave the same across SDKs.

- Canonical keys are sorted by UTF-16 code unit, per the referenced reexecution
  text, not Python's default Unicode code point order. Strings preserve
  Unicode without normalization; unpaired surrogates are escaped. Safe
  integer range is ±(2^53−1). We reject parsed floating-point representations
  including `1.0` and duplicate JSON object keys; the task/proof texts do not
  explicitly say whether integral numeric tokens with a fractional/exponent
  spelling or duplicate input keys are accepted.
- The task text gives character bounds but does not define character counting
  or Unicode whitespace; this implementation uses UTF-16 units and Python
  whitespace trimming for nonblank checks. The vectors are ASCII at these
  boundaries.
- Task acceptance IDs are nonempty; decimal strings contain ASCII digits and
  may have leading zeros. Policy IDs are nonempty and contain no whitespace.
  Exact policy-ID grammar, decimal leading-zero policy, and maximum sizes of
  `bond_floor` and proof `job_id` are not specified. The explicit uint256
  bound is enforced for the budget.
- URI syntax is checked for the specified scheme and a nonempty non-whitespace
  remainder, without resolving it; the documents do not define URL/IPFS CID
  grammar or whether normalization is required. Media types are interpreted
  as a lowercase bare type/subtype (no parameters). Proof bytes are treated
  as nonnegative safe integers, and Base addresses as a 20-byte 0x hex
  string, without requiring checksums. Exact grammars and invalid-address
  semantics are not specified by the proof table.
- Proof evidence array may be empty if the bound task does not require an
  item supplied by evidence; only task evidence is explicitly nonempty and
  unique. Proof evidence duplicates are not prohibited in the text.
  Model name and runtime are nonblank strings; limits are unspecified.
- The proof refers to `arl-reexec-result/1`; the referenced reexecution
  document specifies sorted output paths and permits null digests for absent
  files. The check interprets sorted paths as UTF-16 ordered, rejects
  duplicates and non-relative paths, and applies the document's 64 output
  limit. Sorting collation, nested unknown-field policy and precise output
  path grammar are not fully enumerated; the sample covers a single output.
- This is format and binding compatibility, not validator execution, a
  contract check, payment verification, or validation of URI contents.
  The proof spec expressly assigns fetching and byte-integrity checking to
  validators; the sample digests are placeholders. No URI is accessed.

The independent extra tests cover encoding/order, safe integer and boolean
boundaries, budget bounds, duplicate keys, forbidden manifest, inclusive
size bound, chain ID, null output digest, and path order.


## Boundary vectors: measured reference behavior

The additional `boundary-vectors.json` contains 27 exact JSON inputs, the
alternative readings of v0.1.0, independently measured outputs and proposed
clarifications (not normative rules). Inputs are synthetic copies of published
test vectors, not live jobs; no URI is accessed, wallet used, transaction
signed, or workload executed.

The TypeScript source is the repository snapshot
`8a2e27b0b36bea0173d226506166a46417a174c0` (`@arl/protocol@0.1.0`),
with the repository's package-lock.json. The Python measurement runs the
published PyPI distribution `arl-protocol==0.7.11` with pinned dependencies
in boundary-requirements.txt, not the repository's Python source. Tested using
Python 3.12 and Node 24; the repository's supported Node 22.18+ also supports
native TypeScript stripping.

```sh
# From repository root (dependency setup needs registry access).
npm ci --ignore-scripts --workspace packages/protocol --include-workspace-root
python -m venv .venv-boundary
. .venv-boundary/bin/activate
python -m pip install -r examples/spec-compat-python/boundary-requirements.txt

# One offline command runs both actual references and the independent checker,
# compares every recorded observation and exits nonzero on drift.
python examples/spec-compat-python/boundary_report.py --check

# Existing Python CI also executes the independent snapshot tests offline.
python -m pytest -q examples/spec-compat-python
```

The TS measurement calls `JSON.parse`, the actual `canonicalHash`, and
`parseTask` / `parseProof` plus the appropriate hash API. The published Python
SDK calls ordinary `json.loads` and its actual task/proof hash APIs; these
are **hashing APIs, not schema validators**. The independent checker uses
its existing strict JSON loader and validators. Thus TS validation results
and Python hash status are displayed separately. Hash agreement compares
the same raw decoded document canonicalization stage, not schema acceptance.
A reference result is observational, not proof of a correct or safe
on-chain transaction; no chain interaction, binding or exploit testing was
performed in this comparison.

| Case | TS schema | Python hash | Raw hash comparison | Independent | Proposed rule |
| --- | --- | --- | --- | --- | --- |
| T01 — integer spelling | ok | rejected | differ | rejected | Define integer lexical grammar |
| T02 — integer spelling | ok | rejected | differ | rejected | Define integer lexical grammar |
| P01 — integer spelling | ok | rejected | differ | rejected | Define integer lexical grammar |
| P02 — integer spelling | ok | rejected | differ | rejected | Define integer lexical grammar |
| T03 — duplicate key | ok | ok | agree_hash | rejected | Reject duplicate JSON members |
| P03 — duplicate key | ok | ok | agree_hash | rejected | Reject duplicate JSON members |
| T04 — Unicode character count | ok | ok | agree_hash | ok | Count UTF-16 units explicitly |
| T05 — Unicode character count | rejected | ok | agree_hash | rejected | Count UTF-16 units explicitly |
| T06 — Unicode whitespace | rejected | ok | agree_hash | rejected | Define one whitespace set |
| T07 — Unicode whitespace | ok | ok | agree_hash | ok | Define one whitespace set |
| T08 — leading zeros | rejected | ok | agree_hash | ok | Canonical positive decimals |
| T09 — leading zeros | rejected | ok | agree_hash | ok | Canonical positive decimals |
| P04 — leading zeros | rejected | ok | agree_hash | ok | Canonical positive decimals |
| T10 — policy ID characters | rejected | ok | agree_hash | ok | Explicit ASCII ID grammar |
| T11 — policy ID characters | rejected | ok | agree_hash | ok | Explicit ASCII ID grammar |
| T12 — policy ID characters | rejected | ok | agree_hash | rejected | Explicit ASCII ID grammar |
| T13 — bond_floor size | ok | ok | agree_hash | ok | State uint96 ceiling |
| T14 — bond_floor size | rejected | ok | agree_hash | ok | State uint96 ceiling |
| P05 — job_id size | ok | ok | agree_hash | ok | State uint256 ceiling |
| P06 — job_id size | ok | ok | agree_hash | ok | State uint256 ceiling |
| T15 — media type parameters | rejected | ok | agree_hash | rejected | Define bare type/subtype or parameter rules |
| P07 — media type parameters | rejected | ok | agree_hash | rejected | Define bare type/subtype or parameter rules |
| P08 — address spelling | ok | ok | agree_hash | ok | Define checksum and spelling policy |
| P09 — address spelling | ok | ok | agree_hash | ok | Define checksum and spelling policy |
| P10 — duplicate evidence | ok | ok | agree_hash | ok | Define evidence uniqueness |
| P11 — output order | ok | ok | agree_hash | ok | Specify sorting and uniqueness |
| P12 — output order | ok | ok | agree_hash | rejected | Specify sorting and uniqueness |


Four integral-token spelling cases differ at the raw hash stage; the other
23 cases produce identical raw hashes. Agreement does not imply validation:
several TS schema rejections still hash in both SDKs. Duplicate *identical*
members collapse in ordinary host decoders; the independent strict loader
rejects them. All rows are format observations using synthetic values only,
not assertions of exploitability. The maintainers decide the final rules.
