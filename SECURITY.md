# Security Policy

## Status

The ARL token, its vesting wallets and the treasury timelock are deployed on Base Mainnet and
source-verified; the addresses are in [README.md](README.md) and
[docs/mainnet-plan.md](docs/mainnet-plan.md). The verified jobs escrows and evaluators,
`ComputePayment` and `ARLStakingRewards` are also live on Base Mainnet. The ARL app at
https://arlcoin.io/app runs on Base Mainnet (chain 8453).

## Reporting a vulnerability

Report vulnerabilities privately by email to
[team@arlcoin.io](mailto:team@arlcoin.io) with "Security" in the subject.
Do not open a public issue.

Include the affected file or component, the commit, steps to reproduce and
the impact you expect. We aim to acknowledge reports within 3 business days.

Every confirmed finding so far, with its fix, is in
[docs/security-review.md](docs/security-review.md).

The bug bounty, funded from the Grants / Bug Bounty allocation, is described in
[docs/bug-bounty.md](docs/bug-bounty.md).

## Scope

- Code in this repository.
- The Base Mainnet contracts listed in [README.md](README.md) and
  [docs/mainnet-plan.md](docs/mainnet-plan.md).
- Out of scope: third-party components (report those upstream), and any
  contract or token that claims to be ARL at an address not listed in [README.md](README.md).

## Secrets

Never commit private keys, seed phrases, API keys or production credentials.
Signer addresses for production multisigs are configured only when those
multisigs are created.
