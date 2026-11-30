# Evaluator v8: Aderyn results (2026-11-26)

`ARLVerifiedEvaluator.sol` changed for evaluator v8 (`resolve` checks the upheld hash against the
recorded approvals; `release` frees the bonds once no vote can fit before the deadline). Six
baseline lines moved to new line numbers; the code on each of those lines is unchanged, so every
verdict in [2026-11-19-evaluator-v7-triage.md](2026-11-19-evaluator-v7-triage.md) and the earlier
triage files stands.

| Detector                  | Before | After |
| ------------------------- | ------ | ----- |
| `reentrancy-state-change` | 565    | 571   |
| `reentrancy-state-change` | 600    | 606   |
| `reentrancy-state-change` | 625    | 635   |
| `costly-loop`             | 727    | 750   |
| `costly-loop`             | 748    | 771   |
| `unchecked-return`        | 599    | 605   |

Line 635 is now the `jobs.getJob` call that `release` makes before deciding: it reads the escrow
(a view), before any state is written, under `nonReentrant`, as the call it replaces did.
