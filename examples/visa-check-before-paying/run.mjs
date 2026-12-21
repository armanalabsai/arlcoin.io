// node run.mjs demo/offer.json          dry run: real ARL lookup, prints what would go to Visa
// node run.mjs demo/offer.json --live   also creates the purchase instruction in the Visa sandbox
//
// --live needs Visa's API client built from github.com/visa/ai (packages/api-client) and the
// VISA_* variables that client reads (see README). This program never prints or stores them.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { buildMandate, checkMerchant, orderProofMandate, withArlCheck } from "./check.mjs";

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error("usage: node run.mjs <offer.json> [--live]");
  process.exit(2);
}
const { offer, policy } = JSON.parse(readFileSync(file, "utf8"));
// The API host is not read from the file: an offer file must not choose where requests go.
delete policy.apiBase;
const mandateOptions = {
  mandateId: randomUUID(),
  effectiveUntilTime: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
};

if (flag !== "--live") {
  const decision = await checkMerchant(offer, policy);
  const out = { decision };
  if (decision.allow) {
    out.visaMandate = buildMandate(offer, decision, mandateOptions);
    out.orderProofMandate = orderProofMandate(offer);
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(decision.allow ? 0 : 1);
}

const need = ["VISA_AI_CLIENT", "VISA_INSTRUCTION_TEMPLATE"];
const missing = need.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`missing environment variables: ${missing.join(", ")} (see README)`);
  process.exit(2);
}
const { VicApiClient } = await import(pathToFileURL(process.env.VISA_AI_CLIENT).href);
const vic = new VicApiClient();
// The rest of the request (consumerId, tokenId, appInstance, assuranceData, clientReferenceId)
// comes from Visa's own enroll-card flow; ARL only adds the checked mandate.
const template = JSON.parse(readFileSync(process.env.VISA_INSTRUCTION_TEMPLATE, "utf8"));
const pay = withArlCheck((body) => vic.initiatePurchaseInstruction(body), policy);
const { decision, instruction } = await pay(offer, { ...template, mandateOptions });
console.log(JSON.stringify({ decision, instruction }, null, 2));
process.exit(decision.allow ? 0 : 1);
