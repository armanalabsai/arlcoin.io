# Record checks for a customer: operations

How a company that pays for record checks (Order Proof, Handover Proof) is set up and run: its
account and keys, its monthly quota, what is kept of each check, the weekly report, the export,
deletion, backup and monitoring. Code: `packages/mcp/src/pilot.ts`, `packages/mcp/src/paidChecks.ts`.
Schema: `db/verification/0014_pilot.sql`. Tests: `packages/mcp/test/pilot.test.ts`,
`packages/mcp/test/pilotAcceptance.test.ts`.

## Set-up, once

Apply the schema to the hosted database (it adds tables and two columns; it changes no row):

```sh
npx wrangler d1 execute arl-verification --remote --file db/verification/0014_pilot.sql
```

Until it is applied, existing keys are served as before and `/api/v1/checks/health` answers 503.

## A customer and its keys

`scripts/pilot-admin.mjs` prints the SQL of each step and sends nothing; run the printed SQL with
`npx wrangler d1 execute arl-verification --remote --command "<sql>"`.

| Step                                    | Command                                                       |
| --------------------------------------- | ------------------------------------------------------------- |
| Open a customer, 10,000 records a month | `node scripts/pilot-admin.mjs customer acme "Acme Ltd" 10000` |
| Issue a key                             | `node scripts/pilot-admin.mjs key acme "Acme production"`     |
| Revoke a key                            | `node scripts/pilot-admin.mjs revoke <key>`                   |
| Revoke by the key's SHA-256             | `node scripts/pilot-admin.mjs revoke-hash <sha256>`           |
| Change the quota                        | `node scripts/pilot-admin.mjs quota acme 20000`               |

- A key is printed once. Only its SHA-256 is stored, so a lost key is replaced, not recovered.
- A customer can hold several keys (production, test, one per system). Every key counts against
  the customer's one quota. A revoked key answers 401 at once; the others keep working.
- A customer with a quota is billed by its agreement, outside this system: its checks answer
  `"billing": { "charged": false, "reason": "customer agreement", ... }` and no per-record fee is
  asked. A customer without a quota follows the public tariff (the month's free records, then the
  per-record fee).
- A check that does not fit in what is left of the month's quota answers 429 with the quota, what
  is used and what was asked. Nothing is counted for it. The month is the calendar month, UTC.

## What the customer calls

All with the header `x-arl-key`.

| Call                                             | Answer                                        |
| ------------------------------------------------ | --------------------------------------------- |
| `POST /api/v1/checks/order-proof`                | the result of each order, and the quota used  |
| `POST /api/v1/checks/handover`                   | the result of each shipment record            |
| `GET /api/v1/checks/usage`                       | the key's month so far                        |
| `GET /api/v1/checks/report?week=YYYY-MM-DD`      | the customer's week; `week` is a Monday (UTC) |
| `GET /api/v1/checks/export?format=json` or `csv` | every check row kept for the customer         |

The customer is always the key's own. No request can name another customer, and every read is
filtered by the customer of the key (`pilot.ts`, `rows`).

### The weekly report

| Field                 | Meaning                                                                      |
| --------------------- | ---------------------------------------------------------------------------- |
| `checks`, `records`   | calls made, and records checked in them                                      |
| `clean`, `flagged`    | records with no finding, and with at least one                               |
| `missing_signatures`  | events refused because their signature or content did not pass               |
| `suspicious_returns`  | returns held: wrong weight, another serial number, bad condition, late       |
| `not_received_claims` | "never arrived" claims                                                       |
| `claims_contradicted` | of those, the ones the carrier's signed delivery contradicts                 |
| `flagged_rate`        | `flagged / records`; `null` for a week with no record                        |
| `held_value`          | per currency, the sum of the order prices of held or contradicted records    |
| `held_without_price`  | such records that carried no readable price, so they are not in `held_value` |

`held_value` is computed only from the prices the customer sent in its own signed `order` events.
It is what was at stake in the records ARL flagged. It is not an amount ARL recovered: whether a
refund was in fact withheld is the customer's decision and is not known to ARL. Nothing in the
report is estimated; a figure that cannot be computed is left out and counted in
`held_without_price`.

## What is kept, and what is not

Kept per check (`check_log`): the customer id, the time, the kind, the counts above, the
per-currency sums, and the SHA-256 of the checked file.

Not kept: the orders or shipment records themselves, order ids, party ids, signatures, addresses,
names, the request body, the key. The check runs in memory and answers; the file is not written
anywhere. Nothing about a customer's records is written to a chain by this service.

Kept per customer (`customers`, `check_accounts`): an id, a company name, the quota, the SHA-256 of
each key, a label per key, creation and revocation times.

## Retention and deletion

- `GET /api/v1/checks/export` gives the customer everything in `check_log` about it, at any time.
- `node scripts/pilot-admin.mjs erase <customer-id>` deletes the customer's check rows and usage
  and leaves the account open.
- `node scripts/pilot-admin.mjs close <customer-id>` deletes those, the customer's keys and the
  customer row.
- Deleted rows stay recoverable from the database's point-in-time history for the provider's
  retention window (7 days on the free plan, 30 on the paid one), and in the encrypted daily
  backups for 30 days. After that they are gone.

Points that need a lawyer before the first signed contract (marked, not decided here):

1. **Roles.** ARL processes the customer's order data only in memory to answer the call. Whether a
   data processing agreement is needed, and its text, depends on the customer's jurisdiction.
2. **Order contents.** The files a customer sends can hold personal data of its buyers if the
   customer puts it there (an address in a free-text field, a name as a party id). The format asks
   for ids, not names; the contract should require the customer to send ids only.
3. **Retention period.** No period is set in code. The contract should state one (for example the
   contract term plus a fixed number of days) and the operator runs `close` at its end.
4. **Backups.** A deleted customer stays in encrypted backups for up to 30 days. The contract and
   the privacy page should say so.
5. **Hosting location.** The database and the function run on Cloudflare. Where the customer's law
   restricts transfers abroad, this needs a clause or a regional setting.
6. **The privacy page** (`apps/web/src/content/privacy.ts`) does not yet describe customer
   accounts. It needs a paragraph before the first customer.

## Backup and restore

- Point-in-time recovery is always on for the database. Restoring overwrites the database in
  place and prints the bookmark that undoes it:

  ```sh
  npx wrangler d1 time-travel info arl-verification
  npx wrangler d1 time-travel restore arl-verification --timestamp=<unix or RFC 3339>
  ```

- `.github/workflows/backup-verification.yml` exports the database every day, encrypts the export
  to the owner's public key and keeps it for 30 days. It uses the same three repository secrets as
  the whitelist backup and skips until they are set.
- By hand: `npx wrangler d1 export arl-verification --remote --output verification.sql`.

## Monitoring and alarm

- `GET /api/v1/checks/health` answers `{ "ok": true, "last_24h": { "checks", "records" } }`, or
  503 when the check records cannot be read. It needs no key and names no customer.
- `.github/workflows/pilot-health.yml` reads it every hour and posts the demo orders without a
  key; a failed run notifies the owner by email. It stays off until the repository variable
  `PILOT_MONITOR` is `on`.
- A customer that stops sending records shows as a week with `checks: 0` in its report.
