// Who a fee payment belongs to.
//
// A fee is paid by a plain ERC-20 transfer to the fee recipient, and the caller names the
// transfer by its transaction hash. The hash is public the moment the transfer is mined, so the
// hash alone proves that somebody paid, not that the caller did: anyone watching the recipient
// could present another payer's transfer first (security report 2026-12-27). The caller therefore
// signs a short message with the wallet that sent the transfer. An account's key does not stand
// in for the signature: the key says who claims, and a partner's key earns a share of what its
// checks bring in. So a fee is paid from a wallet that can sign a message (not a Safe or an
// exchange withdrawal).

import { verifyMessage, type Address, type Hex } from "viem";

/** The text the sending wallet signs (EIP-191, `personal_sign`) to claim its transfer. */
export const paymentClaimMessage = (tx: Hex): string => `ARL fee payment ${tx.toLowerCase()}`;

/** Whether `signature` is the claim for `tx` signed by `sender`. */
export async function signedBySender(
  tx: Hex,
  sender: Address,
  signature: unknown,
): Promise<boolean> {
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  try {
    return await verifyMessage({
      address: sender,
      message: paymentClaimMessage(tx),
      signature: signature as Hex,
    });
  } catch {
    return false;
  }
}

export const CLAIM_HOW =
  "Sign the text in `sign` with the wallet that sent the transfer (personal_sign) and send the signature as paymentSig.";

/**
 * SQL: no paid x402 route settled with this transaction. Those routes are paid to the same
 * recipient, so the transfer behind an x402 purchase is not a fee as well (security report
 * 2026-12-27). One parameter: the transaction hash.
 */
export const X402_UNSETTLED =
  "NOT EXISTS (SELECT 1 FROM x402_payments WHERE settlement IS NOT NULL AND lower(json_extract(settlement, '$.transaction')) = lower(?))";
