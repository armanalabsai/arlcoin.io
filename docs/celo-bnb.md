# Other chains: Celo, BNB Chain, Arbitrum, Optimism, Polygon and Ethereum

The jobs escrow (`ARLJobs`, ERC-8183) and the verified evaluator (`ARLVerifiedEvaluator`) that run
on Base Mainnet can also run on Celo, BNB Smart Chain, Arbitrum One, OP Mainnet, Polygon PoS and Ethereum,
with the same code. On those chains a job is paid in the chain's USDC and validator bonds are in
the same USDC; the ARL token stays on Base.

| Chain                | Payment and bonds (USDC)                                          |
| -------------------- | ----------------------------------------------------------------- |
| Celo (42220)         | `0xcebA9300f2b948710d2653dD7B07f33A8B32118C` (Circle, 6 decimals) |
| BNB Smart Chain (56) | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` (Binance-Peg, 18)    |
| Arbitrum One (42161) | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` (Circle, 6 decimals) |
| OP Mainnet (10)      | `0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85` (Circle, 6 decimals) |
| Polygon PoS (137)    | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` (Circle, 6 decimals) |
| Ethereum (1)         | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` (Circle, 6 decimals) |

On every chain:

- Bond floor 20 USDC, challenge window at least 24 hours.
- ERC-8004 registries at the canonical addresses: identity
  `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`, reputation
  `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`.
- Arbiter: the 2-of-3 Safe `0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f` that rules on disputes on
  Base, created at the same address with the same three owners and threshold.
- Neither contract has an owner; every parameter is fixed at deployment.

## Status

Prepared, not deployed yet. The run files are `apps/dapp/public/plans/<chain id>-verified-jobs-usdc.json`
(42220, 56, 42161, 10, 137, 1): three transactions each from the deployer
`0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA` (the arbiter Safe, the escrow, the evaluator), signed
on the app's Deploy screen. Planned addresses on every chain: escrow
`0x9683B0DE06f52825E936367dCcf0A7f2aB2A005c`, evaluator
`0xF143953F828114cd0F96d1838976f359123b2A33`.

## SDK

`taskDeployment(chainId, "USDC")` in `@arl-protocol/protocol` returns the escrow and evaluator
above for each of these chains, and `openTask` in the SDK accepts them. Before it sends anything it
checks that the escrow, the evaluator and the token have code on the chain, so on a chain not
deployed yet it stops with "has no code on this chain". ARL tasks stay on Base.

## Clients and validators

- MCP: `arl_get_job` takes `chain` (`celo`, `bnb`, `arbitrum`, `optimism`, `polygon`, `ethereum`) with
  `token: "USDC"`.
- n8n: the node runs on the chain of the credential's RPC URL; off Base only the USDC escrow.
- Validator: the same program, with `ARL_RPC` set to the chain's RPC and `ARL_EVALUATOR` to
  `0xF143953F828114cd0F96d1838976f359123b2A33`. Its account needs the chain's gas token and at
  least the 20 USDC bond floor in USDC on that chain; it stakes the USDC itself.

Every client checks that the escrow has code on the chain before it sends anything, so on a chain
not deployed yet it stops with a plain message.

## Build and test

```sh
cd contracts
forge script script/DeployChainJobs.s.sol:DeployChainJobs --rpc-url https://forno.celo.org \
  --sender <deployer>                                  # dry run, writes the run file
FOUNDRY_PROFILE=fork ARL_CELO_RPC=https://forno.celo.org \
  ARL_BSC_RPC=https://bsc-dataseed.bnbchain.org \
  ARL_ARBITRUM_RPC=https://arb1.arbitrum.io/rpc \
  ARL_OPTIMISM_RPC=https://mainnet.optimism.io \
  ARL_POLYGON_RPC=https://polygon-bor-rpc.publicnode.com \
  ARL_ETHEREUM_RPC=https://ethereum-rpc.publicnode.com \
  forge test --match-path test-fork/ChainJobsFork.t.sol   # real USDC, registries and Safe contracts
```

The fork tests run a paid job approved by two of three validators (provider paid in USDC, feedback
written to the real ERC-8004 reputation registry) and a job left undecided (absent validators'
bonds burned, client refunded), on every chain.
