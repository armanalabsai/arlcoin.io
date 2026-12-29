# Compute streaming: per-second payments in ARL

Status: **DEPLOYED on Base Mainnet** at `0x1bFE932896fdd32175836a7364dcaf53d49EE464`
(2026-11-12, [mainnet-services.md](mainnet-services.md)). Tested with Foundry unit, fuzz and
invariant tests and an Anvil end-to-end test of the SDK. The deployment steps below describe the
earlier Base Sepolia rehearsal.

A client pays a compute provider by the second. The client opens a stream at a fixed rate for at
most a fixed duration and escrows `rate × duration` ARL. The provider earns the rate every second
until the stream is stopped or the duration runs out; whatever was not earned goes back to the
client.

## How it works

| Step     | Who                                                 | What happens                                                              |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| Open     | Client                                              | `streamCompute(provider, ratePerSecond, maxDuration)` escrows the deposit |
| Accrue   | (time)                                              | The provider earns `ratePerSecond` per second, until the end time         |
| Withdraw | Provider                                            | Takes what it has earned so far, at any time                              |
| Stop     | Client or provider (any time); anyone after the end | Settles: the provider gets what it earned, the client gets the rest back  |

Accrual stops by itself at the end time (the timeout), so a stream never pays more than its
deposit. Settlement only ever pays the two parties of the stream, which is why anyone may trigger
it after the end time: escrow can never be locked by an absent party.

## Contract

`contracts/src/ComputePayment.sol` (Apache-2.0) is a simplified linear stream after Sablier V2
`SablierV2LockupLinear` (sablier-labs/v2-core): no cliff, no NFT, no broker fee. Design choices:

- One payment token fixed at deployment (ARL). No owner, no admin, no pause, no upgrade, no fee.
- OpenZeppelin `SafeERC20` and `ReentrancyGuardTransient` on every function that moves tokens;
  state is written before any transfer (checks-effects-interactions).
- The deposit must fit in `uint128` and the duration is at most 365 days, so the stream's
  bookkeeping (`withdrawn`, rate) fits three storage slots without truncation.
- The contract checks that it received exactly the deposit; a token that charges a transfer fee
  is refused (`UnexpectedDeposit`).

Events: `StreamStarted`, `Withdrawn`, `StreamStopped`, `PaymentSettled`.

Tests: `contracts/test/ComputePayment.t.sol` (normal flow, reentrancy through a hostile callback
token, insufficient balance and allowance, timeout, early stop and refund, input validation,
fee-on-transfer refusal, fuzzed settlement) and `contracts/test/invariant/ComputePaymentInvariant.t.sol`
(escrow balance equals live deposits minus withdrawals; no stream pays more than its deposit;
every token is escrowed, paid or refunded; supply conserved). Line, statement, branch and
function coverage of the contract is 100%.

## SDK

`packages/sdk` (`@arl/sdk`, viem):

```ts
import { streamComputePayment, stopComputeStream } from "@arl/sdk";

const stream = await streamComputePayment(
  { publicClient, walletClient },
  {
    chain: baseSepolia,
    contractAddress,
    providerAddress,
    tokenAddress,
    ratePerSecond: parseUnits("0.01", 18),
    maxDurationSeconds: 3600,
    maxCap: parseUnits("36", 18),
  },
);
await stopComputeStream(
  { publicClient, walletClient },
  { chain: baseSepolia, contractAddress, streamId: stream.streamId },
);
```

Before anything is signed, `streamComputePayment` checks the parameters (`maxCap` is the most the
client accepts to escrow), checks that both clients are on the expected
chain, that the contract streams the given token and that the balance covers the deposit. It
approves exactly the deposit (never an unlimited allowance) and simulates every transaction
first, so a contract revert is reported as a `StreamingError` with the custom error name.

Tests: `npm test -w @arl/sdk` (offline) and `npm run test:anvil -w @arl/sdk` (needs Foundry and
`forge build` in `contracts/`; deploys ARLToken and ComputePayment on Anvil, runs the SDK end to
end and fails if the SDK's ABI differs from the compiled contract).

## The provider side: serve while the stream pays

A provider reads a stream, takes what it has earned, and can put any HTTP handler behind a stream
with one wrapper:

```ts
import { serveOnStream, withdrawComputeStream, getComputeStream } from "arl-protocol-sdk";

export const POST = serveOnStream(
  { publicClient, chainId: 8453, provider, ratePerSecond: parseUnits("0.01", 18) },
  async (request, stream) => new Response(await infer(await request.text())),
);
```

- Without an `X-ARL-Stream` header the service answers `402` with its terms (scheme
  `arl-stream`: the contract, the provider and the rate per second).
- With one, the handler runs only when the stream exists on that contract, pays this provider at
  the asked rate or more, is still accruing and has time left. Otherwise the answer is `402`
  with the reason.
- Stream ids are public, so the caller proves the stream is its own. The client signs a short
  message with the account that opened the stream (`streamAuthHeaders(walletClient, { chainId,
streamId })` returns both headers) and the service checks that signature, and its age, on
  every request. Smart-contract accounts are checked through ERC-1271.
- A stream carries one request at a time: it pays one rate for its time, whatever is asked of it.
  A second request while the first is still being answered gets `429`; a streamed answer counts
  until its last byte. `maxConcurrent` raises the limit for a service that prices a stream for
  more. The count is kept in memory, per instance of the service.
- `getComputeStream(client, streamId)` returns the stream as the contract holds it: deposit,
  earned, withdrawable, whether it is live and the seconds left.
- `withdrawComputeStream(clients, { chain, contractAddress, streamId })` pays the provider what
  the stream has earned so far; the stream keeps running.

A runnable example shows the whole exchange on a local chain in under a second
([examples/compute-stream.ts](../packages/sdk/examples/compute-stream.ts)):

```sh
cd contracts && forge build && cd ..
npm run compute-stream -w @arl/sdk
```

The Python SDK has the same provider side (`ServeOnStream`, `ComputeStreams`,
`stream_auth_headers` in [packages/python-sdk](../packages/python-sdk/README.md)); the message
and the signature are identical, so a client in one language can pay a service in the other. It keeps
the same limit of one request of a stream at a time, with `max_concurrent` to raise it.

The Anvil test opens a stream, serves the sender, refuses another account that names the same
stream, withdraws after 100 seconds, stops at 250 seconds and checks that the provider holds
exactly 250 seconds of pay and that the service then answers `402`.

## Deployment

`contracts/script/DeployComputePayment.s.sol` deploys ComputePayment against an ARL token that is
already deployed. It runs on local Anvil (31337) and Base Sepolia (84532) only and refuses Base
Mainnet and every other chain. Before deploying it requires the token to be ARL (code at the
address, symbol `ARL`, 18 decimals, total supply exactly 21,000,000); after deploying it checks the
contract's `paymentToken` and empty state. It writes no record: after the broadcast,
`node packages/deploy/src/record-cli.ts compute-payment
broadcast/DeployComputePayment.s.sol/84532/run-latest.json https://sepolia.base.org
deploy/deployments/84532-compute-payment.json` checks the receipt, the code at the address
(ComputePayment build) and `paymentToken()`, and only then writes the record
([deployment.md](deployment.md#deployment-records)). The contract has no
owner, so the deployer keeps no role. Its creation and runtime hashes are in
`contracts/deploy/bytecode.json` (`npm run check:bytecode`).

Local rehearsal (no key; Anvil development accounts):

```sh
anvil &
cd contracts
forge script script/DevDapp.s.sol:DevDapp --rpc-url http://127.0.0.1:8545 --broadcast \
  --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
ARL_TOKEN=<token from deploy/deployments/31337-dapp.json> \
  forge script script/DeployComputePayment.s.sol:DeployComputePayment \
  --rpc-url http://127.0.0.1:8545 --broadcast --unlocked \
  --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
```

Base Sepolia. ARL is deployed there at `0x244312b619127B6458154F3467eFD7c87CD28500` (see
[deployment.md](deployment.md)). Simulate first (no `--broadcast`, no key),
then broadcast with the deployer's own keystore, then write the verified record (above):

```sh
ARL_TOKEN=0x244312b619127B6458154F3467eFD7c87CD28500 \
  forge script script/DeployComputePayment.s.sol:DeployComputePayment \
  --rpc-url https://sepolia.base.org --sender <deployer>
ARL_TOKEN=0x244312b619127B6458154F3467eFD7c87CD28500 \
  forge script script/DeployComputePayment.s.sol:DeployComputePayment \
  --rpc-url https://sepolia.base.org --broadcast --account <keystore> --sender <deployer>
```

Prerequisites: a deployer keystore funded with Base Sepolia ETH (faucet; the simulation estimates
about 0.000014 ETH); optionally a Basescan API key in `ETHERSCAN_API_KEY` for `--verify`
(Blockscout verification needs no key). The phone **Deploy** screen accepts only the ARL system's
own creations, so ComputePayment is broadcast from the command line.

## Limits

- ComputePayment runs on Base Mainnet (address above). The `DeployComputePayment` script in this
  section is the Base Sepolia rehearsal and refuses Base Mainnet; the mainnet contract was
  created by `DeployMainnetServices`.
- A stream pushes the provider's share to the provider at settlement. With ARL (a plain ERC-20,
  no hooks) that transfer cannot be blocked by the recipient.
- Outside the first review scope (see [review-scope.md](review-scope.md)).
