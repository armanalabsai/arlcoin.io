// Wraps the x402 SDK upto facilitator with ARL's network gate, asset pin and settlement policy.
//
// The SDK (`@x402/evm/upto/facilitator`) verifies the payload and sends the settlement through
// the pinned x402UptoPermit2Proxy. This wrapper refuses anything that is not ARL on Base Sepolia,
// and applies `decideSettlement` before any settlement is sent. It records an authorization as
// used only after the SDK has verified the payload's signature. For a payee with a pinned receipt
// signer, it also settles only an amount backed by that payee's signed usage receipt
// (`receipt.ts`), passed in `requirements.extra.usageReceipt`.

import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  VerifyResponse,
} from "@x402/core/types";
import { getAddress } from "viem";

import { paymentNetwork, type PaymentNetwork } from "./networks.ts";
import {
  authorizationKey,
  decideSettlement,
  readAuthorization,
  type AuthorizationStore,
} from "./policy.ts";
import { checkUsageReceipt } from "./receipt.ts";

/** The two SDK facilitator methods ARL uses. */
export interface UptoScheme {
  verify(payload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>;
  settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>;
}

export interface ArlFacilitatorConfig {
  chainId: number;
  /** The deployed ARL token, from the deployment manifest. */
  arlToken: string;
  scheme: UptoScheme;
  store: AuthorizationStore;
  nowSeconds?: () => number;
  /**
   * Payee → the address that signs its usage receipts. A settlement to a listed payee needs a
   * valid receipt for exactly the amount settled; other payees settle without one.
   */
  receiptSigners?: Readonly<Record<string, string>>;
}

export class ArlUptoFacilitator {
  readonly #net: PaymentNetwork;
  readonly #arlToken: string;
  readonly #scheme: UptoScheme;
  readonly #store: AuthorizationStore;
  readonly #now: () => number;
  readonly #receiptSigners: ReadonlyMap<string, string>;

  constructor(config: ArlFacilitatorConfig) {
    this.#net = paymentNetwork(config.chainId);
    this.#arlToken = getAddress(config.arlToken);
    this.#scheme = config.scheme;
    this.#store = config.store;
    this.#now = config.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
    this.#receiptSigners = new Map(
      Object.entries(config.receiptSigners ?? {}).map(([payTo, signer]) => [
        getAddress(payTo),
        getAddress(signer),
      ]),
    );
  }

  #check(payload: PaymentPayload, requirements: PaymentRequirements): string | undefined {
    if (requirements.scheme !== "upto" || payload.accepted.scheme !== "upto") return "arl_scheme";
    if (
      requirements.network !== this.#net.network ||
      payload.accepted.network !== this.#net.network
    ) {
      return "arl_network";
    }
    if (getAddress(requirements.asset) !== this.#arlToken) return "arl_asset";
    const auth = readAuthorization(payload.payload);
    if (getAddress(auth.permitted.token) !== this.#arlToken) return "arl_asset";
    if (getAddress(auth.spender) !== getAddress(this.#net.uptoProxy)) return "arl_spender";
    return undefined;
  }

  async verify(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<VerifyResponse> {
    const reason = this.#check(payload, requirements);
    if (reason) return { isValid: false, invalidReason: reason };
    // A provider asks this before it runs the job. An authorization this facilitator has already
    // retired, settled or failed will be refused at settlement, so it does not verify either
    // (security report 2026-12-29).
    const auth = readAuthorization(payload.payload);
    const state = await this.#store.get(authorizationKey(this.#net.chainId, auth));
    if (state) {
      return { isValid: false, invalidReason: `arl_policy: authorization already ${state}` };
    }
    return this.#scheme.verify(payload, requirements);
  }

  /** `requirements.amount` is the metered amount to settle (at most the signed ceiling). */
  async settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    const failed = (errorReason: string): SettleResponse => ({
      success: false,
      errorReason,
      transaction: "",
      network: this.#net.network,
    });
    const reason = this.#check(payload, requirements);
    if (reason) return failed(reason);

    const auth = readAuthorization(payload.payload);
    const signer = this.#receiptSigners.get(getAddress(requirements.payTo));
    if (signer !== undefined) {
      const problems = await checkUsageReceipt({
        chainId: this.#net.chainId,
        signed: requirements.extra.usageReceipt,
        signer,
        auth,
        amount: BigInt(requirements.amount),
      });
      if (problems.length > 0) return failed(`arl_receipt: ${problems.join("; ")}`);
    }
    const decision = await decideSettlement({
      chainId: this.#net.chainId,
      auth,
      amount: BigInt(requirements.amount),
      nowSeconds: this.#now(),
      store: this.#store,
    });
    if (decision.action === "refuse") return failed(`arl_policy: ${decision.reason}`);
    // Nothing is recorded for a payload the scheme does not verify (security report 2026-12-29):
    // the record is keyed on the authorization's fields, which a forged signature can carry, so
    // a record written first would retire or fail the payer's real authorization. The scheme
    // compares the signed ceiling, not the metered amount.
    const verified = await this.#scheme.verify(payload, {
      ...requirements,
      amount: auth.permitted.amount,
    });
    if (!verified.isValid) return failed(`arl_verify: ${verified.invalidReason ?? "invalid"}`);
    if (decision.action === "retire") {
      await this.#store.claim(decision.key, "retired");
      return { success: true, transaction: "", network: this.#net.network, amount: "0" };
    }

    // Claim before sending, so two concurrent requests cannot both settle one authorization.
    await this.#store.claim(decision.key, "settling");
    let result: SettleResponse;
    try {
      result = await this.#scheme.settle(payload, requirements);
    } catch (error) {
      await this.#store.finish(decision.key, "failed");
      throw error;
    }
    await this.#store.finish(decision.key, result.success ? "settled" : "failed");
    return result;
  }
}
