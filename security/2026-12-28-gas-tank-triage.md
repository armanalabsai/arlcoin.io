# ARLGasTank static analysis triage (2026-12-28)

Aderyn results for `src/ARLGasTank.sol`, the contract that keeps the gas of listed wallets up
from stablecoin income. Two results were fixed in the code (the constructor's limits no longer
carry the names of the stored limits, and the basis-point constant is written `1e4`). The rest
need no code change.

| Result                                   | Verdict   | Reason                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `centralization-risk` lines 62, 148, 155 | By design | The owner is the Safe. It lists and unlists wallets (`setListed`) and takes stablecoin back out (`withdraw`). It cannot change a limit, send ether anywhere, or fill a wallet that is not listed: the marks, the slippage bound and the price age are immutable. Tests: `testOnlyTheOwnerListsWallets`, `testOnlyTheOwnerWithdrawsTheStablecoin`. |
| `eth-send-unchecked-address` line 174    | By design | `refill` sends ether only to `wallet`, and only when the owner has listed it, it is under the low mark, and a day has passed since its last refill. The caller chooses nothing but which listed wallet is topped up. Tests: `testRevertWhenWalletIsNotListed`, `testRevertWhenWalletIsUnlisted`, `testRevertWhenRefilledAgainWithinADay`.         |
