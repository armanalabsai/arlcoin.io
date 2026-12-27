# Bug bounty

Status: **live since 2026-10-05**, with the public repository
(https://github.com/armanalabsai/arlcoin.io). The scope is the contracts deployed on Base Mainnet.
Their addresses are in `contracts/deploy/` (escrows, evaluators, services), in the address table of
[mainnet-plan.md](mainnet-plan.md) (token, vesting wallets, timelock) and on
[arlcoin.io/build](https://arlcoin.io/build/); the review commit of each is named under Rules. The amounts below are paid only when a valid report
is accepted; nothing is paid up front.

Every confirmed finding so far, with its fix: [external independent security review report](security-review.md).

## Coverage

The contracts are covered by the checks in [review-scope.md](review-scope.md) (tests at 100% line
and function coverage, fuzzing, invariants, Halmos proofs, Slither, Aderyn, Mythril) and this bounty.

## Funding

Rewards are paid in ARL from the **Grants / Bug Bounty** allocation (400,000 ARL), held by its own
Safe. A reward is a transfer from that Safe after the owners sign it. No other allocation pays
bounties.

## Rewards (approved 2026-10-05)

| Severity | Example                                                                                                                                        | Reward     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Critical | Minting beyond 21,000,000 ARL; moving tokens without the holder's approval; draining a vesting wallet, the distributor or the staking contract | 40,000 ARL |
| High     | Releasing vested tokens early; bypassing the 48-hour timelock floor; claiming twice from the distributor                                       | 15,000 ARL |
| Medium   | Locking funds so they can only be recovered by the owners; incorrect accounting that does not lose funds                                       | 4,000 ARL  |
| Low      | A deviation from the documented behaviour without loss or lock of funds                                                                        | 500 ARL    |

The total paid in one program period is capped at 200,000 ARL. Rewards from the Grants / Bug
Bounty allocation never exceed its 400,000 ARL.

## Rules

- In scope: the contracts in `contracts/src` as deployed on Base Mainnet, reviewed at the commit
  their deployed bytecode matches: `00d9056` for the token, the two vesting wallets and the timelock;
  `99d41b4` for `ComputePayment` and `ARLStakingRewards` (deployed 12 November 2026); `42e4a56` for
  the current `ARLJobs` escrows and `ARLVerifiedEvaluator` v11
  (deployed 19 December 2026): ARL
  escrow `0xb1Ce4aad231F35fEDa052a0baBD997153B8E69D1` with evaluator
  `0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0`, USDC escrow
  `0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f` with evaluator
  `0xE139D5822Ef69be67427b0AA60C1572f3A0a909b`. Retired escrows and evaluators (v2 to v10) are
  out of scope. Contracts not listed here (for example `ARLAnonymousSignal`) are out of scope.
  `ARLMerkleDistributor` is not deployed and is out of scope until it is.
- Out of scope: third-party code (OpenZeppelin, Safe, forge-std; report those upstream), the
  website, the dApp front end, social engineering, and denial of service against RPC providers.
- Tools around the contracts (the SDKs, the MCP server, the payment guard, the verifier, the
  agents and the examples in this repository) are outside the reward table. Reports on them are
  welcome and are read and answered like any other. A reward for one is decided by the team case
  by case, is smaller than the table's amounts, and is at most 2,000 ARL per reporter in a
  calendar month.
- Report privately to team@arlcoin.io (see `SECURITY.md`); do not disclose publicly before a fix is deployed or 90 days have passed.
- Testing on Base Mainnet must not touch other users' funds. Use a local fork.
- The first valid report of an issue is rewarded; duplicates are not.
- Reporters must not be on a sanctions list, and must be able to receive ARL on Base.

## How fixes are released (approved 2026-12-19)

The escrows and evaluators cannot be changed after deployment, so every fix needs a new
deployment and new addresses for integrators. Fixes are therefore released on a schedule:

- A finding rated Medium or higher that puts users' funds at risk is fixed and redeployed as soon
  as the fix is tested.
- Every other valid finding is rewarded as usual and fixed in the next planned release, together
  with the others. The report stays private until that release is deployed (see the rules above).
- A planned release is published as a release candidate first: the commit is named here and is in
  scope for this program for 14 days before it is deployed.
- The current release stays deployed for at least 30 days unless the first rule applies.

## Open items (owner)

- None. The program is open; it is listed on arlcoin.io.
