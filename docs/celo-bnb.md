# Celo and BNB Chain

The jobs escrow (`ARLJobs`, ERC-8183) and the verified evaluator (`ARLVerifiedEvaluator`) that run
on Base Mainnet can also run on Celo and on BNB Smart Chain, with the same code. On those chains a
job is paid in the chain's USDC and validator bonds are in the same USDC; the ARL token stays on
Base.

|                     | Celo (42220)                                                           | BNB Smart Chain (56)                                                         |
| ------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Payment and bonds   | USDC `0xcebA9300f2b948710d2653dD7B07f33A8B32118C` (Circle, 6 decimals) | USDC `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` (Binance-Peg, 18 decimals) |
| Bond floor          | 20 USDC                                                                | 20 USDC                                                                      |
| Challenge window    | at least 24 hours                                                      | at least 24 hours                                                            |
| ERC-8004 registries | identity `0x8004A169…a432`, reputation `0x8004BAa1…9b63`               | the same addresses                                                           |
| Arbiter             | 2-of-3 Safe `0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f`               | the same Safe, same owners                                                   |

The arbiter is the Safe that rules on disputes on Base, created at the same address with the same
three owners and threshold. Neither contract has an owner; every parameter is fixed at deployment.

## Status

Prepared, not deployed yet. The run files are `apps/dapp/public/plans/42220-verified-jobs-usdc.json`
and `apps/dapp/public/plans/56-verified-jobs-usdc.json`: three transactions each from the deployer
`0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA` (the arbiter Safe, the escrow, the evaluator), signed
on the app's Deploy screen. Planned addresses on both chains: escrow
`0x9683B0DE06f52825E936367dCcf0A7f2aB2A005c`, evaluator
`0xF143953F828114cd0F96d1838976f359123b2A33`.

## Build and test

```sh
cd contracts
forge script script/DeployChainJobs.s.sol:DeployChainJobs --rpc-url https://forno.celo.org \
  --sender <deployer>                                  # dry run, writes the run file
FOUNDRY_PROFILE=fork ARL_CELO_RPC=https://forno.celo.org \
  ARL_BSC_RPC=https://bsc-dataseed.bnbchain.org \
  forge test --match-path test-fork/ChainJobsFork.t.sol   # real USDC, registries and Safe contracts
```

The fork tests run a paid job approved by two of three validators (provider paid in USDC, feedback
written to the real ERC-8004 reputation registry) and a job left undecided (absent validators'
bonds burned, client refunded), on both chains.
