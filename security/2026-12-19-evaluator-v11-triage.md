# Next evaluator revision: Aderyn results (2026-12-19)

`ARLVerifiedEvaluator.sol` and `ARLJobs.sol` changed to close the open bug bounty findings on
every path (the vote binds to the deliverable the escrow recorded at submission, feedback can be
retried, members who let a submitted job lapse are slashed, a refused client's refund on reject
is deferred to a claim). The baseline lines for both files are replaced by the new line numbers.
The verdicts in [2026-12-18-evaluator-v10-triage.md](2026-12-18-evaluator-v10-triage.md) and
the files before it stand for the code that moved; the results below are the ones this revision
adds or moves.

| Detector                      | Lines                                                                          | Verdict                     |
| ----------------------------- | ------------------------------------------------------------------------------ | --------------------------- |
| `reentrancy-state-change`     | evaluator 284, 336, 354, 404, 438, 485, 497, 539, 590, 630, 635, 670, 712, 730 | Not exploitable (see below) |
| `costly-loop`                 | evaluator 355, 853, 874                                                        | Bounded                     |
| `require-revert-in-loop`      | evaluator 355                                                                  | Intended                    |
| `large-numeric-literal`       | evaluator 148, 152, 451                                                        | Constants, readable         |
| `literal-instead-of-constant` | evaluator 955, 980, 992                                                        | Informational               |
| `unchecked-return`            | evaluator 589, 669                                                             | Intended                    |
| `unsafe-erc20-operation`      | `ARLJobs` 380                                                                  | Intended, moved             |

- `reentrancy-state-change`: every flagged line is a view on the escrow the evaluator is bound
  to at construction (`getJob`, `paymentToken`, and the new `deliverableOf` and `submittedAt`).
  That escrow is our own immutable `ARLJobs`; the calls cannot re-enter. The functions that move
  tokens are `nonReentrant`.
- `costly-loop` and `require-revert-in-loop`: the loops run over the committee, capped at
  `MAX_COMMITTEE` (7). Reverting inside the `configure` loop is how a bad member is refused.
- `literal-instead-of-constant`: `32` is one ABI word, checked after each `staticcall`.
- `unchecked-return`: `_unlock` returns the burned amount; `finalize` and `expireDispute` call it
  only to release the bonds.
- `unsafe-erc20-operation` (`ARLJobs` 380): the low-level `transfer` in `_tryPay`, moved from
  line 343. Its result is checked, and a refusal is recorded as an amount owed that the
  recipient claims to another address, which is the point of `_tryPay`.
