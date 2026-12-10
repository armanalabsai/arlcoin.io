// ERC-8021 attribution: ARL's Base Builder Code (the one the app and the reference validator use),
// appended to the calldata of the transactions ARL prepares for Base Mainnet, so that Base counts
// that activity as ARL's. Contracts ignore the trailing bytes; attribution only, nothing is paid
// on it.

import type { Hex } from "viem";

export const ARL_BUILDER_CODE = "bc_3h7lu5h0";

/** `Attribution.toDataSuffix({ codes: [ARL_BUILDER_CODE] })` from ox/erc8021, spelled out. */
export const ARL_BUILDER_SUFFIX: Hex =
  "0x62635f3368376c753568300b0080218021802180218021802180218021";

/** The calldata with ARL's Builder Code appended on Base Mainnet; unchanged on any other chain. */
export function withBuilderCode(data: Hex, chainId: number): Hex {
  return chainId === 8_453 ? `${data}${ARL_BUILDER_SUFFIX.slice(2)}` : data;
}
