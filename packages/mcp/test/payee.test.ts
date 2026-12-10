import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { checkPayeeReceipt, payeeTool, receiptSignatureValid } from "../src/payee.ts";

// A real receipt Proof Rail issued on 4 Dec 2026 for the AIBORG provider wallet (record public at
// https://proofrail.me/v/RP-M2VUFJW24IPE), signed with rail-proof-prod-1.
const receipt = JSON.parse(
  readFileSync(new URL("./fixtures/proofrail-receipt.json", import.meta.url), "utf8"),
) as Record<string, unknown>;
const WALLET = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
const checked = Date.parse(receipt.checked_at as string);
const hours = (h: number) => checked + h * 3_600_000;

describe("Proof Rail payee check", () => {
  it("checks the signature of a real receipt and refuses one changed by a byte", async () => {
    assert.equal(await receiptSignatureValid(receipt), true);
    assert.equal(await receiptSignatureValid({ ...receipt, on_record: false }), false);
    assert.equal(
      await receiptSignatureValid({
        ...receipt,
        wallet: WALLET.toLowerCase().replace("4bf", "4be"),
      }),
      false,
    );
    const sig = receipt.signature as Record<string, unknown>;
    assert.equal(
      await receiptSignatureValid({ ...receipt, signature: { ...sig, signing_key_id: "other" } }),
      false,
    );
    assert.equal(await receiptSignatureValid({}), false);
  });

  it("accepts a fresh receipt for the wallet and returns it unchanged with the receipt time", async () => {
    const r = await checkPayeeReceipt(receipt, WALLET, 24, hours(2));
    assert.equal(r.accepted, true, r.problems.join("; "));
    assert.equal(r.check, "Proof Rail payee check");
    assert.equal(r.checkedAt, receipt.checked_at);
    assert.equal(r.recordUrl, "https://proofrail.me/v/RP-M2VUFJW24IPE");
    assert.equal(r.receipt, receipt);
    assert.match(r.scope, /checks the payee only/);
  });

  it("refuses an old receipt, another wallet and a tampered one", async () => {
    assert.match(
      (await checkPayeeReceipt(receipt, WALLET, 24, hours(30))).problems.join(),
      /last 24 hours/,
    );
    const other = await checkPayeeReceipt(
      receipt,
      "0x2907Ca4052d792c64f0a72c98E4d1d354DC7a871",
      24,
      hours(1),
    );
    assert.equal(other.accepted, false);
    assert.match(other.problems.join(), /not this wallet/);
    const t = await checkPayeeReceipt({ ...receipt, status: "revoked" }, WALLET, 24, hours(1));
    assert.equal(t.signatureValid, false);
    assert.equal(t.accepted, false);
  });

  it("answers bad input as the caller's mistake", async () => {
    const tool = payeeTool(() => hours(1));
    await assert.rejects(tool.run({ wallet: "nope", receipt }), { name: "ToolInputError" });
    await assert.rejects(tool.run({ wallet: WALLET, receipt: "x" }), { name: "ToolInputError" });
    const ok = (await tool.run({ wallet: WALLET, receipt })) as { accepted: boolean };
    assert.equal(ok.accepted, true);
  });
});
