# ARLWorkCertificate static analysis triage (2026-12-08)

Aderyn results for `src/ARLWorkCertificate.sol`, the soulbound certificate of verified jobs.
None needs a code change.

| Result                                    | Verdict        | Reason                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reentrancy-state-change` line 74         | False positive | `getJob` is a `view` call to an escrow fixed at deployment (an `ARLJobs` contract we deployed), so it cannot re-enter. The certificate is written after the check and minted with `_mint`, which makes no call to the receiver. |
| `unsafe-casting` line 82                  | Accepted       | `jobId` is the escrow's sequential job counter; it cannot reach 2^64 jobs. The full id is also checked against the escrow by `getJob` before the cast.                                                                          |
| `state-variable-could-be-immutable` 40,42 | False positive | `_escrows` and `_evaluators` are dynamic arrays, which Solidity cannot declare `immutable`. They are only written in the constructor and have no setter.                                                                        |
| `unchecked-return` lines 94, 100          | By design      | `_requireOwned` is called for its revert on an unknown token; its return value (the owner) is not needed there. Tests: `test_unknownTokenReverts`.                                                                              |
| `unsafe-oz-erc721-mint` line 88           | By design      | `_safeMint` would call the provider; a provider contract that refuses ERC-721 could then block its own record, and the call would add a re-entry point. The certificate is soulbound and needs no receiver hook.                |
