# Bug bounty

Status: **live since 2026-10-05**, with the public repository
(https://github.com/armanalabsai/arlcoin.io). The scope is the contracts deployed on Base Mainnet,
listed with their addresses in `contracts/deploy/` and on [arlcoin.io/build](https://arlcoin.io/build/);
the review commit of each is named under Rules. The amounts below are paid only when a valid report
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
  their deployed bytecode matches: `00d9056` for the token, vesting, distributor and timelock;
  `99d41b4` for `ComputePayment` and `ARLStakingRewards` (deployed 12 November 2026); `19a1f14` for
  the current `ARLJobs` escrows and `ARLVerifiedEvaluator` v9 (deployed 27 November 2026): ARL
  escrow `0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f` with evaluator
  `0x752B276908cBAd2646144d5363Af89690682Fc29`, USDC escrow
  `0xcF00D2Df276D179234A75582eCaa9185342A61B8` with evaluator
  `0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3`. Retired escrows and evaluators (v2 to v8) are
  out of scope. Contracts not listed here (for example `ARLAnonymousSignal`) are out of scope.
- Out of scope: third-party code (OpenZeppelin, Safe, forge-std; report those upstream), the
  website, the dApp front end, social engineering, and denial of service against RPC providers.
- Report privately to team@arlcoin.io (see `SECURITY.md`); do not disclose publicly before a fix is deployed or 90 days have passed.
- Testing on Base Mainnet must not touch other users' funds. Use a local fork.
- The first valid report of an issue is rewarded; duplicates are not.
- Reporters must not be on a sanctions list, and must be able to receive ARL on Base.

## Open items (owner)

- None. The program is open; it is listed on arlcoin.io.
