# Changelog

Notable changes to ARL Protocol, newest first. Dates are UTC. Every entry links to the code and
documents that back it. What is deployed on Base Mainnet is recorded in
[docs/mainnet-services.md](docs/mainnet-services.md) and `contracts/deploy/`.

## 2027-01-02

- Handover proof (`arl_check_handover`): `weight_g`, `serial` and `meter` are compared with the last step that signed them. Before, only neighbouring steps were compared, so one step without these optional fields hid a change around it, and the payment was released.
- `arl_check_x402_payment`: an `accepts` entry without its `scheme` is denied (`unsupported_scheme`). Before, it was judged by its amount.
- Document check (`arl_request_source_check`, the check page): a negative value in the document is read as negative only, also written with a currency (`-$5`) or the sign U+2212. Before, `-1,250.50` in the text also backed the figure 1250.5. Requests opened with the earlier script are still read as the claim they made.
- Python `check_ap2_cart` and `check_payee`: the small amount allowed to a seller without a record holds only for a token listed in `assets` (default: USDC on Base). The cart check reads each option's `asset`; for `check_payee` pass it as `asset`. Before, 10000 atomic units of any token passed. The check-before-paying examples pass it.
- `arl_release_decision`: `expectedClient` is compared with the wallet that opened the job, and a mismatch is `hold`. The description says to release one payment per job.

## 2026-12-31

- EpochRail check (`arl_check_epochrail_response`): `expectedPathname` and `notBefore` bind a signed response to the route and the time the caller asked for; `notCompared` lists what was left out.
- `arl_release_decision`: the answer names the job's client, provider, budget, specification hash and tier, and `expectedProvider`, `expectedSpecHash` and `minBudget` are compared with it: a mismatch is `hold`. A fallback job, decided by one validator, is held unless `acceptFallback` is set.
- Validator installer (Linux, macOS): the one-line install records the commit it installed, read from the archive GitHub serves, so the first automatic update already checks that the new code continues from it.
- Validator: a job is accepted only while at least 35 minutes are left to vote on it (`minTimeToVote`), so no bond is locked for a vote that can no longer land in time.
- Verdict check (`arl_check_verdict`, `/verdicts/check`, `checkVerdict`, `check_verdict`): `notBefore` ignores signatures older than the platform's own request, and the guides say to use a fresh random `requestId` for every payment and to pay on a verdict once.
- Agent actions (`arl-agentkit`, ElizaOS): `arl_open_task` can be held to a total over all jobs (`maxTotal`, `ARL_MAX_TOTAL`) and to a list of committee validators (`validators`, `ARL_ALLOWED_VALIDATORS`), next to the limit per job.
- Order proof (`arl_check_order_proof`): the order can carry `total`, the whole charge with shipping, fees and tax, and the buyer's mandate `max_total`; an order above it, or without a total, is then outside the mandate. The Shopify and WooCommerce connectors and the Visa example write both.
- Validator installers (Windows, Linux, macOS): every dependency comes from a lock file with checksums (`packages/verifier/install`), installed with `npm ci` and without install scripts.
- Python `check_ap2_cart`: a cart is refused unless every payment option in it can be read and passes; an option beside another one's `payTo`, or without a `payTo`, is no longer skipped. `check_payee` refuses an amount that is not a whole number.
- Site and documents: text that no longer matched the live state is corrected (pools, circulating supply, sections marked in development that run on Base Mainnet, the escrow version in docs/jobs.md, the agent page). The API reference's verdict example is signed for the current evaluator again, and a test keeps it so.
- Publishing workflows (npm, n8n, Python): the package is built in one job and published in another, so no dependency runs where the publishing token is.

## 2026-12-28

- Payment guard (TypeScript, MCP tool, Python): the x402 `scheme` of an offer is read. `exact`, `upto` and `auth-capture` are judged by their amount; any other scheme is refused (`unsupported_scheme` in `arl_check_x402_payment`), because its amount does not bound what the payment can take.
- MCP endpoint: an optional API key. `arlcoin.io/mcp` stays open; a key sent in `x-arl-key` or as a bearer token is checked, and an unknown or revoked one gets 401, so directories that require an API key can list the server.
- ARLCAD page: a 43-second tour of the program under the downloads (silent, with captions), described to search engines as a video; README and llms.txt name ARLCAD and the tour.
- ARLCAD privacy page (arlcoin.io/arlcad/privacy): everything the program sends off the device and when, what stays on it, and the one case on Android where an approximate position goes to a correction service the user entered. Linked from the ARLCAD page; the Microsoft Store listing points to it.
- Drawing proof (`/api/v1/drawings`): the route answers a browser's preflight request, so the drawing program can record and check a digest from its own pages.
- ARLCAD page, for search and answer engines: the questions a visitor asks first (free, devices, offline, where drawings are kept, installing on Windows from the browser with no warning) on the page and as structured data, the program described as free software (`SoftwareApplication`), and ARLCAD in `llms.txt` and `llms-full.txt`.
- ARLCAD page: a section for each file type it opens (DWG, DXF, NCZ, NCN, GSI, LandXML) with the same questions as structured data, and one address for problems and requests.
- Drawing proof for ARLCAD (arlcoin.io/arlcad/proof, `/api/v1/drawings`): a file's SHA-256 digest is computed on the device and recorded with the time and a name; whoever holds the same file later sees the record. The file never leaves the device, the first record stands, no account or wallet. `docs/drawing-proof.md`.
- Payments (testnet upto facilitator): `ArlUptoFacilitator.verify` reads the facilitator's own record and refuses an authorization that is already retired, settled or failed (`arl_policy: authorization already <state>`). Before, such an authorization still verified, so a provider that asks before it runs the job would serve work for a payment the same facilitator then refused to settle.
- Hosted API: the ARL price is read from the pool only while the pool holds at least 1,000 USDC, and then as the dearer for ARL of the 30-minute average and the current tick. Before, a tick pushed through the empty range for a few minutes and brought back passed the liquidity read while the average was still poisoned, so the ARL fee of a paid check and the ARL figures of the monthly reports could be inflated at the cost of dust. Below that USDC balance ARL is taken at the cap, as it is today.
- Reputation (arl-reputation/1, spec v0.1.1): the per-client cap holds when more than one client is dominant. With four or more clients, every client above the limit is cut to it and the limit is measured against the weights after the cut; before, each client was measured against the others' uncut weight, so two dominant clients were barely cut (twenty approved jobs under each of two clients beside three rejections scored 93 %, now 50 %). Below four clients, where a quarter each cannot hold, the rule is unchanged. One vector added, no earlier vector changed; the spec folder is now `spec/arl-reputation/v0.1.1`.
- Evidence: a settlement record is held against ARL's own deployments. `deploymentOf(chainId, jobs, evaluator)` in `@arl/protocol` answers `current`, `retired` or `unknown`. `arl-verifier verify-bundle` refuses a Base Mainnet bundle whose evaluator is not an ARL deployment and prints the deployment; the MCP tool `arl_check_evidence` returns `deployment` and `chainRead: false` beside its result, and its description says what it does not establish. Before, a bundle read back from a contract anyone deployed was reported valid, and the offline check returned an outcome with no word on where the record came from.
- Payments (testnet upto facilitator): `ArlUptoFacilitator.settle` records an authorization as used only after the x402 SDK has verified the payload. Before, the record (retired, or settling then failed) was written after the wrapper's asset and spender checks and before the signature was checked, and it is keyed on the authorization's fields: a payload carrying a payer's fields with a signature that does not verify retired or failed that payer's real authorization. A payload that does not verify is now refused with `arl_verify: <reason>` and nothing is written.
- Validator and SDK: the default bond limits are sized in the stake token's own units. The validator's default largest bond (`ARL_MAX_BOND` unset) is 100 whole stake tokens and `payVerified`'s default `maxBond` is 1,000, read from the evaluator's stake token: 100 and 1,000 ARL on Base, 100 and 1,000 USDC on the chains where bonds are in USDC. Before, both were written in ARL's 18 decimals, which is no limit for a 6-decimal token: a validator there accepted a bond up to its whole stake.
- POS receipt example: a payment that came from the merchant's own wallet or from the terminal's key no longer backs a receipt (a merchant could pay itself and print receipts for sales that never happened). The README and the header now say that the transactions file is part of the evidence: the party that relies on the result fetches it, never the party whose receipts are checked.
- Order proof (the example checker, the `arl_check_order_proof` tool and the paid check): the legs of an order are held against each other. When the buyer's events, or the merchant's, are signed by more than one registered party, the order gets the finding `party_changed`. A refund is `approve` or `waiting` only on a record with no finding at all: before, a finding from before the return, such as an order outside the mandate or a dropped event, left a clean return at `approve`.
- Hosted API: the ARL price is read from the pool only where the pool holds liquidity. The official liquidity ends at the launch price, and a sale of dust can move the pool's tick through the empty range past it at no cost; the tick stood at 887271 on 28 December 2026, which read as a price of zero. A tick with less than `MIN_POOL_LIQUIDITY` in range is no longer read: ARL is taken at the cap (0.20 USD unless configured). This covers the ARL price of a paid check and the ARL figures of the validators' and partners' monthly reports.
- Python SDK: `ServeOnStream` answers one request of a stream at a time, as the TypeScript provider does since 28 December. A further request while one is in work gets `429`; `max_concurrent` raises the limit. Before, one stream at the lowest rate could carry any number of jobs at once on a Python provider.
- Site: English only. The Turkish lines are removed from the ARLCAD page, its download buttons and the search keywords; the Turkish user guide stays as a link with an English label. A unit test keeps Turkish text out of pages, components and the search index. The Token Contracts summary now names the current evaluator v11 (19 December 2026) instead of v9.
- Validators' share of fee income (`/api/v1/validators/rewards`): a validator's part now follows the days it worked, not the number of verdicts it signed. A day worked is a day (UTC) with at least one verdict that matches what the request's signers decided; a day counts once however many verdicts were signed on it. The report gains `days` per validator and in total, and keeps `verdicts` for reference (security report 2026-12-27).
- Validator (`packages/verifier`): a validator now runs only a spec inside its own limits (`ARL_MAX_RUN_SECONDS` 600, `ARL_MAX_RUN_MEMORY_MB` 2048, `ARL_MAX_RUN_CPUS` 2 by default). A job whose spec is outside them is not accepted, and a queue request outside them is not run. Work that was handed in while no vote was open, and that keeps failing to reproduce, is now answered with a reject vote before the last moment a first vote fits; it used to be retried past that moment (security report 2026-12-29).
- Contracts: a fork test runs the gas tank's deployment script against the real USDC, wrapped ether, Uniswap pool and Chainlink feed of Base Mainnet (`contracts/test-fork/GasTankBaseFork.t.sol`). A refill of an empty wallet to 0.002 ether cost 3.07 USDC against a ceiling of 3.11; nothing is broadcast, and without `ARL_BASE_RPC` the test is skipped.
- README: the x402 seller row quotes the result of a run from outside. Optitransfer ran `packages/x402-seller` at commit cc612929 on its own machine on 28 December 2026: in 26 cases of lost, late and refused settlements no content went out without a payment that reached the seller, and no buyer whose full payment had arrived was offered to pay again.
- Gas tank (`contracts/src/ARLGasTank.sol`, not deployed): a contract that holds stablecoin and keeps the gas of listed wallets up by itself. Anyone may call `refill(wallet)`; it works only for a wallet the owner listed, only under the low mark, once a day, and buys exactly the missing ether at no more than the Chainlink price plus a fixed slippage bound. The owner lists wallets and can take the stablecoin back; it cannot change a limit or send ether anywhere. `arl-validator start` reads `ARL_GAS_TANK` and asks for its own refill when low.
- Site: the ARLCAD page, the menu and the home page say that ARLCAD is free, and that it is in English with Turkish for those who prefer it.
- Site: a download page for ARLCAD at `/arlcad`, a drawing and calculation program for surveyors and civil engineers. The page links to the installers, the browser version, the guides and the licence where they are published and brings the choice for the visitor's device forward; it is in the header, the menu, the footer, the home page, the sitemap and the site search. ARLCAD's code is not in this repository and is not under its licence.
- Verification queue: a verdict that was not written is not answered as stored. The write keeps a signer's newer verdict in one statement, but the answer was `stored: true` either way, so a post that arrived a moment after a newer one read as a success. It is now answered 409, as when the older verdict is seen before the write ([packages/mcp/src/queue.ts](packages/mcp/src/queue.ts)).
- Compute streams: a service behind `serveOnStream` answers one request of a stream at a time. A stream pays one rate for its time, and the gate let it carry any number of requests at once, so one stream at the lowest rate bought as much work as its caller could send. A second request while the first is in work now gets 429, a streamed answer holds its place until its last byte, and `maxConcurrent` raises the limit ([packages/sdk/src/streamProvider.ts](packages/sdk/src/streamProvider.ts), [docs/compute-streaming.md](docs/compute-streaming.md)).
- Validator: a git input whose tree cannot be the same on every file system is refused before its checkout. A commit can hold paths that one file system keeps apart and another folds into one (`README` and `readme` on NTFS or APFS, two Unicode forms of one name), or names Windows cannot hold (`aux.txt`, a name ending in a dot, a colon), so validators on different hosts worked on different directories. The tree is now read first and such a commit ends with the same refusal everywhere ([packages/verifier/src/inputs.ts](packages/verifier/src/inputs.ts)).
- Pay on proof: a service does not serve a job configured in another tier than re-execution. The tier is written into the provider's reputation record, and the funded-job check of both SDKs did not read it, so a client could have a re-executed answer recorded under another tier. `checkFundedJob` (TypeScript) and `PayOnProof.check_funded_job` (Python) now answer `another tier` ([packages/sdk/src/escrowProvider.ts](packages/sdk/src/escrowProvider.ts), [packages/python-sdk/src/arl_protocol/pay_on_proof.py](packages/python-sdk/src/arl_protocol/pay_on_proof.py)).
- Examples: three corrections from security reports. Visa check before paying: the order-proof mandate comes in the shape the checker reads (`max_price` as a digit string, the price of one unit: the offer's total divided by the quantity, rounded down), the decline threshold is written with the currency's own decimals (three for KWD or BHD, none for JPY), and a quantity that is not a positive whole number is refused. NFT collection audit: the ERC-2981 royalty is read for every sampled token, `--royalty-receiver` compares who is paid, and a token that gave no `tokenURI` fails the audit instead of leaving the sample. LangGraph verified job: the graph knows only the statuses the escrow gives; handed-in work is completed or rejected on the validators' verdict, or on the operator's answer at a new `evaluate_submission` interrupt, and is never refunded because the deadline passed ([examples/visa-check-before-paying](examples/visa-check-before-paying/README.md), [examples/nft-collection-audit](examples/nft-collection-audit/README.md), [examples/langgraph-verified-job](examples/langgraph-verified-job/README.md)).
- Claim list tooling: the check of a finished distribution file reads its accounts, not only its root. `verifyDistribution` recomputed the Merkle root of the file's own claims and nothing else, so a file made by hand could name the zero address or write one account in two letter cases. Every account must now be checksummed, as the tooling writes it, and not the zero address ([packages/deploy/src/distribution.ts](packages/deploy/src/distribution.ts)).
- Validator queue worker: a verdict the queue refuses for now is posted again, not run again. After a 403 (stake below the minimum) or a 429 (rate limit) the worker kept the request for the next pass, and the next pass ran the whole spec again, every pass, for as long as the refusal lasted. The worker now keeps the decision of the one run and repeats only the signature and the post; the kept decision goes when the verdict is posted, refused for good, or the request leaves the list ([packages/verifier/src/queueWorker.ts](packages/verifier/src/queueWorker.ts), [packages/verifier/src/cli.ts](packages/verifier/src/cli.ts)).
- Wording: the README, the verify and education pages, the integration brief and the NFT audit example describe the checkers as staked validators, which is what the contract requires of them; the README's security line speaks of the published findings ([README.md](README.md), [apps/web/app/verify/page.tsx](apps/web/app/verify/page.tsx), [apps/web/app/education/page.tsx](apps/web/app/education/page.tsx), [docs/integration-brief.md](docs/integration-brief.md)).
- Handover proof and FairSeal receipt check: two answers say only what was checked. A payment that waits on delivery is now held by default when a meter reads less than at the step before (`meter_went_back` joins the default `hold_on` list, in the tool and in the example); before, the finding was reported and the payment still released. The FairSeal receipt check gave the receipt's `anchor_tx` and `anchor_block` next to the root it had read on chain, under `checked: true`; they now sit under `receiptStates` with `checked: false`, since only the root is read ([packages/mcp/src/handoverProof.ts](packages/mcp/src/handoverProof.ts), [examples/handover-proof/settle.mjs](examples/handover-proof/settle.mjs), [packages/mcp/src/partnerChecks.ts](packages/mcp/src/partnerChecks.ts)).
- Research check: a proof on IPFS is read. A task and a submission may name their documents by `ipfs://`, but the validators' default fetcher refused every such address as not https, so a research proof published on IPFS was rejected unread. The fetcher now reads `ipfs://` through the configured gateway (`ARL_IPFS_GATEWAY`, https://ipfs.io/ipfs/ by default) with the same checks as any https address ([packages/verifier/src/research.ts](packages/verifier/src/research.ts)).
- Classroom: a hand-in whose validators are split (two or more on each side) now shows "validators disagree" instead of "tests pass". The panel read approvals first, so two approvals showed a pass beside any number of rejections, where the verdict itself is undecided (security report).
- Validator watch: a workflow checks every half hour, from outside the machines the validators run on, that each of the team's validators is online and holds gas on Base. A finding fails the run, which notifies by email, and can also go to a Telegram chat ([scripts/validator-watch.mjs](scripts/validator-watch.mjs), [.github/workflows/validator-watch.yml](.github/workflows/validator-watch.yml)).
- Community Telegram bot: a change merged to main goes live by itself. A workflow runs the bot's tests, deploys the Worker with its dashboard variables kept, and checks that it answers; without the two deploy secrets it skips ([.github/workflows/deploy-telegram-bot.yml](.github/workflows/deploy-telegram-bot.yml)).
- Validators on Linux and macOS keep themselves up to date. The installed validator looks at the main branch once a day, moves to code it first saw at least 48 hours earlier and that continues from the code it runs (a main branch moved back to older code is not followed), and keeps it only if the new code reads the validator's status; otherwise the code that ran before is put back and started again. An installer run over an existing validator now rolls back the same way instead of leaving it stopped. `arl-validator update now`, `auto-update on|off` ([apps/web/public/validator.sh](apps/web/public/validator.sh), [docs/run-a-validator.md](docs/run-a-validator.md)).
- Telegram bot: moderation runs before commands, and the bot repeats nothing it did not check. A group message that began with a command was answered and never moderated, so a scam line or a new member's link stayed up behind `/help`; commands now go through the same checks and count toward a flood. The welcome and the flood notice name a member only when the display name is a plain name (letters, spaces, apostrophes, hyphens; no link, handle or scam phrase). A model answer keeps a link written without `https://` only when it is one of our links, path included, where before any path on a host we use was kept; and an underscore inside a link is no longer removed with the Markdown marks. The Worker is deployed by hand, so this is live after the next deploy ([packages/telegram-bot/src/bot.ts](packages/telegram-bot/src/bot.ts), [packages/telegram-bot/src/spam.ts](packages/telegram-bot/src/spam.ts), [packages/telegram-bot/src/ai.ts](packages/telegram-bot/src/ai.ts)).
- x402 seller (`arlcoin.io/api/x402`): one transfer buys one thing. Fee payments and x402 payments reach the same Safe. A fee claim already refused a transaction held as an x402 settlement, but a claim made before the settlement was written (or while a lost `/settle` answer was still open) was accepted, and the same transfer then also bought the paid answer. Recording a settlement now looks at the accepted fee payments in the same statement: a transaction that already paid a fee is kept as answered and its content does not go out ([packages/x402-seller/src/payments.ts](packages/x402-seller/src/payments.ts), [packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [functions/api/x402/[[path]].js](functions/api/x402/%5B%5Bpath%5D%5D.js)).
- Calculation, figures and document checks: exact arithmetic, and only real numbers. Both scripts worked in decimal arithmetic at 60 significant digits, so a sum or a calculation whose terms cancel past that length came out wrong and was still compared as exact: `10**61 + 1 - 10**61` gave 0. They now use fractions at any length and round only once, half up, to the decimals of the stated figure. The figures check also refuses a cell that is not a plain number (`1e3`, `1_000`, digits of another script), as its documentation says. The document check no longer joins a run of digits and separators that is not a number: `version 1.2.3` stated the figure 123 and now states 1, 2 and 3, thousands count only in groups of three with one mark, and a hyphen right after a digit (a date, a range) is not a minus sign. Requests opened from now on carry the new scripts; one opened earlier is still read back as the claim it made ([packages/verifier/src/calc.ts](packages/verifier/src/calc.ts), [packages/verifier/src/numbers.ts](packages/verifier/src/numbers.ts), [packages/verifier/src/source.ts](packages/verifier/src/source.ts)).
- Classroom: a hand-in opens its own check. A student handed in a check by its request id, and request ids are public on the queue, so a course member could hand in a check that somebody else had opened. The classroom now takes the repository, commit and runtime, opens the check itself and records it in the same call; a hand-in that names a request id is refused ([packages/mcp/src/classroom.ts](packages/mcp/src/classroom.ts), [apps/web/src/site/Classroom.tsx](apps/web/src/site/Classroom.tsx), [functions/api/v1/[[path]].js](functions/api/v1/%5B%5Bpath%5D%5D.js)).

## 2026-12-27

- Verification queue: a stored verdict keeps its post-quantum signature. The `arl-pq/1` signature is an optional field beside the signed verdict, so anyone could post a copy of a public verdict without it; with the same issue time the copy replaced the stored one, and a platform that counts only verdicts signed both ways lost that signer. At an equal issue time the write now never replaces a verdict that carries the post-quantum signature with one that does not, and the queue answers 409 to such a post. A validator can still add the signature to a verdict it posted without it. Reported through the bounty program. Code: [`packages/mcp/src/queue.ts`](packages/mcp/src/queue.ts).
- Funding a job names the agreed price (next SDK releases; breaking). `fundJob(clients, escrow, jobId, amount)` in the TypeScript SDK, `Arl.fund(job_id, amount)` in Python and the n8n Fund Job step (new Amount field) fund a job only if its budget on chain is exactly the agreed amount. Until now they read the budget on chain and approved and escrowed that; the provider may set the budget too while the job is open, so a budget raised before the client's funding step was escrowed as it stood. The escrow contract already refuses a budget that differs from the one the transaction names; the helpers now pass the caller's figure and not the one they just read. The four framework examples (AI SDK, Mastra, LangGraph, OpenAI Agents) compare the budget in their adapters, since they pin the published SDKs. Reported through the bounty program. Code: [`packages/sdk/src/jobs.ts`](packages/sdk/src/jobs.ts), [`packages/python-sdk/src/arl_protocol/client.py`](packages/python-sdk/src/arl_protocol/client.py), [`packages/n8n-nodes-arl/src/jobs.ts`](packages/n8n-nodes-arl/src/jobs.ts).
- Figure checks: an earlier check script reads as a claim only on a request opened before the scripts changed (2026-12-27 11:00 UTC). The earlier scripts are public, so a new request could carry one and still be shown as a numbers or source claim, with the badge wording, while being checked the looser way. Such a request is now shown as any spec the service did not write. Reported through the bounty program. Code: [`packages/verifier/src/numbers.ts`](packages/verifier/src/numbers.ts), [`packages/mcp/src/verify.ts`](packages/mcp/src/verify.ts).
- ARL Verify GitHub Action: with `fail-on-reject` on (the default) the step now fails on an `undecided` result as well as on `rejected`. An undecided result is final (the check closed without a validator majority for a passing run), yet the step passed on it, and on any answer the script did not know. A workflow that pins the action to `main` gets the change at once; `pending` after the timeout stays a warning. Reported through the bounty program. Code: [`actions/verify/verify.sh`](actions/verify/verify.sh).
- Verification queue: a validator's newer verdict stays. The queue compared a posted verdict with the signer's stored one and wrote it in two steps, so an older public verdict posted again at the same moment as a newer one could be written last. The write itself now replaces a verdict only with one issued at the same time or later. No migration. Reported through the bounty program. Code: [`packages/mcp/src/queue.ts`](packages/mcp/src/queue.ts).
- Figure checks compare exactly and read only plain tables. The source check (`arl_request_source_check`) compared long figures after rounding to 28 digits, so two 30-digit figures that differ in the last digit counted as one; it now compares at full precision. The numbers check (`arl_request_numbers_check`) read a CSV with a column name used twice from the last such column, and ignored fields beyond the header; such a file, and a row with fewer fields than the header, now fails the claim. Both scripts travel in the request, so new requests carry the new scripts from the moment the site is deployed, with no validator update; requests made earlier keep their spec and are still read back as the claims they made. Reported through the bounty program. Code: [`packages/verifier/src/source.ts`](packages/verifier/src/source.ts), [`packages/verifier/src/numbers.ts`](packages/verifier/src/numbers.ts).
- Verifier (`arl-reexec` specs): input and output paths are compared without regard to case, a path segment may not end in a dot, and a file input is created and never written over something that already stands at its path. On Windows and macOS `Repo` and `repo` are one directory, so a spec could place a file input inside a git input's checkout, where a symlink of that checkout would have carried the write out of the work directory; and two inputs that differ only in case gave different work trees on different hosts. Validators take the change with their next update. Reported through the bounty program. Code: [`packages/verifier/src/spec.ts`](packages/verifier/src/spec.ts), [`packages/verifier/src/inputs.ts`](packages/verifier/src/inputs.ts).
- Paid record checks: the sending wallet signs for its transfer on every paid check, with or without an account key. Before, a caller with an account key was not asked for the signature, so a key could claim another payer's transfer, and a partner's key would have earned its share on it. A fee is therefore paid from a wallet that can sign a message. Reported through the bounty program. Code: [`packages/mcp/src/paidChecks.ts`](packages/mcp/src/paidChecks.ts).
- Python SDK (`ArlGuardedPayer`): a quote that names no seller lets the wrapped payer spend nothing. Before, the caller's full limit went to the payer with no seller checked. Reported through the bounty program.
- Committee draw: the document and the SDK say that a list of validators to draw among (`only`) is agreed before the job is created and is the provider's own input to the check, like bond, size and excluded addresses. Reported through the bounty program.
- Fee payments on the hosted API: the hosted function read a payment's transfers with a copy of its own that left out the sending wallet, so since this morning's change (the sending wallet signs for its transfer) a paid check without an account key, or a paid queue request, was refused with 402 whatever the signature. The hosted function now uses the tested reader, and a test pins that. Account-key callers were not affected. Reported through the bounty program. Code: [`functions/api/v1/[[path]].js`](functions/api/v1/[[path]].js).
- Verification queue: a signature keeps the time it was first posted. A validator's signed verdict is public, and anyone could post it again while the request was open; the repost took the time of the repost, and the monthly validator report and the activity count read that time, so a verdict could be moved into another month. No database change. Reported through the bounty program. Code: [`packages/mcp/src/queue.ts`](packages/mcp/src/queue.ts).
- Committee draw (`arl-committee-draw/2`): the seed names the job id in place of the spec hash. The spec hash reaches the chain at `configure`, after the seed block is public, so a client calling the draw itself could try spec hashes offline until the draw suited it; the job id exists before the seed block. `drawVerifiedCommittee` and `checkCommitteeDraw` no longer take `specHash` (breaking for callers of the draw). Reported through the bounty program. Code: [`packages/protocol/src/committee.ts`](packages/protocol/src/committee.ts), [`docs/committee-draw.md`](docs/committee-draw.md).
- Fee payments: the transfer an x402 payment settled with is not a fee as well. The paid x402 routes are paid to the same recipient as the paid checks and the queue, and the statement that claims a payment for either now refuses a transaction recorded as an x402 settlement. No database change. Reported through the bounty program. Code: [`packages/mcp/src/paymentClaim.ts`](packages/mcp/src/paymentClaim.ts).
- Python SDK (`ArlGuardedPayer`): each seller is approved for its own amount. A seller of the checked quote that is paid more than the amount it was checked for is checked again at what it was paid (the spending limit when the result names no amount), and a failing one raises `ArlUncheckedSellerPaid`. Before, a seller approved for a small amount could be paid up to the largest amount in the quote. Reported through the bounty program. The BNB Chain lines in the README and on the ecosystem page, and the committee draw line in `llms.txt`, say what the code does now. Code: [`packages/python-sdk/src/arl_protocol/bnbagent.py`](packages/python-sdk/src/arl_protocol/bnbagent.py).
- Paid record checks: the month's free records are given once. A check adds its records to the month only if the month still stands where the check read it, in one statement, and reads the month again when another check added first. Before, two checks made with one key at the same moment could both count on the same free records, on the free, the invoice and the paying path. A check whose payment was already used no longer leaves its records in the month's count. No database change. Reported through the bounty program. Code: [`packages/mcp/src/paidChecks.ts`](packages/mcp/src/paidChecks.ts).
- Fee payments (`POST /api/v1/checks/order-proof`, `/checks/handover`, `POST /api/v1/requests`, `packages/mcp/src/paymentClaim.ts`): a fee was claimed with the hash of the transfer alone, and a hash is public once the transfer is mined, so whoever presented it first got the paid check. A caller without an account key now also sends `paymentSig`, the sending wallet's signature (`personal_sign`) of the text `ARL fee payment <hash>`; the `402` answer names the text in `fee.sign`. A caller with an account key is known by its key and pays as before. The paid checks and the request queue are paid to the same recipient and kept separate lists of used payments: each now refuses a payment the other holds, in the statement that stores it. The request tools and the OpenAPI file carry `paymentSig`. From a security report.
- Committee draw ([docs/committee-draw.md](docs/committee-draw.md), SDK `drawVerifiedCommittee`, `checkCommitteeDraw`, `openVerifiedJob`): the seed block was any block the client named, and the example drew before the job existed, so a client could try blocks until the draw named the validators it wanted and the provider's check still passed. The seed is now the hash of the block 25 blocks after the one that created the job, the check proves that block from the escrow's `JobCreated` event, and stake is read at the seed block, so stake moved afterwards changes no committee. Both functions take `job: { jobId, createdBlock }` in place of `blockNumber`, and `openVerifiedJob` accepts the committee as a function it calls once the job exists. From a security report.
- Buyer agent (`packages/magnet-agent`, not switched on): two of its written caps did not hold. The fund step paid whatever budget the provider had set on the job, up to the cap, so a listing priced at the minimum could ask for 100 ARL; it now pays only the budget the hire was planned at, and only once the provider has approved the committee (`fundRefusal`). And the one-job-per-owner count was built from past payees, so an owner was hired again by naming a new `payTo`; the listing's owner is now recorded with each hire and counted (`recordHire`). A job with no planned budget on record, for example after the stored history was lost, is not funded. From a security report.
- Bug bounty ([docs/bug-bounty.md](docs/bug-bounty.md)): the page now says how reports on tools are handled. The SDKs, the MCP server, the payment guard, the verifier, the agents and the examples are outside the reward table; a reward for a finding in them is decided case by case and is at most 2,000 ARL per reporter in a calendar month.
- Python SDK (`arl_protocol.bnbagent`, `ArlGuardedPayer`): the wrapped payer may spend no more than the largest amount in the quote ARL checked, and when its result names a seller that was not in that quote, that seller is checked and a failing one raises `ArlUncheckedSellerPaid`. A payer that fetches the challenge again when it pays could be answered with another seller and a price up to the caller's limit. Reported through the bounty program. Code: [`packages/python-sdk/src/arl_protocol/bnbagent.py`](packages/python-sdk/src/arl_protocol/bnbagent.py).
- SDK (`getAgentsByWallet`, `GET /api/v1/agents/by-wallet/{address}`, the MCP tool): a wallet is listed as an agent's provider only through the agent's latest job whose committee the provider approved. A job that was only configured tied any wallet to any agent, and a tie never ended, so the payment guard could judge a seller by the record of an agent that had moved on. Code: [`packages/sdk/src/agentScore.ts`](packages/sdk/src/agentScore.ts).
- SDK (`openVerifiedJob`, `payVerified`): the vote window, the challenge window and their fit before the deadline are checked before any transaction. The evaluator refuses them at configure, which runs after `createJob`, so a bad offer cost the client a job that could never be configured. Code: [`packages/sdk/src/verified.ts`](packages/sdk/src/verified.ts). Both reported through the bounty program.
- SDK (`payVerified`): `maxBond` is compared with the bond a validator really locks. Where the job is paid in the stake token the evaluator locks the larger of the offer's bond and a tenth of the budget, so an offer with a small bond and a large budget passed the limit. Code: [`packages/sdk/src/payVerified.ts`](packages/sdk/src/payVerified.ts).
- SDK (`getAgentsByWallet`, the MCP tool `arl_get_agents_by_wallet`): a job configured without an agent (agent id 0) no longer lists the registry's agent 0 for the job's provider. Code: [`packages/sdk/src/agentScore.ts`](packages/sdk/src/agentScore.ts). Both reported through the bounty program.
- Payment guard (`packages/payment-guard`, Python `check_payee`): on an EVM network (`base`, `eip155:<id>`) a `payTo` that is not a 20-byte address is refused, whatever the amount, and nothing is looked up. The MCP tool refused it since 2026-12-26; the guard itself, its x402 callback, the mppx hook (a plan without a recipient) and the Python check still read it as a seller without a record and allowed the small amount. Reported through the bounty program. Code: [`packages/payment-guard/src/index.ts`](packages/payment-guard/src/index.ts), [`packages/python-sdk/src/arl_protocol/payment_guard.py`](packages/python-sdk/src/arl_protocol/payment_guard.py), tests beside them.
- Verified record (`packages/protocol`, SDK `getAgentScore`): an expired job is no longer counted against the provider when the work was handed in with the vote window and both challenge windows left before the deadline, the evaluator's own test for a committee that missed its time. The escrow ends as Expired whoever let the deadline pass, so a committee that never accepted, or a dispute nobody ruled on, appeared as the provider's expiry. Reported through the bounty program. Code: [`packages/protocol/src/reputationRead.ts`](packages/protocol/src/reputationRead.ts), [`packages/sdk/src/agentScore.ts`](packages/sdk/src/agentScore.ts), tests beside them.
- SDK (`payVerified`): the offer's bond and expiry now have upper limits, `maxBond` (default 1,000 ARL) and `maxExpiresIn` (default 7 days), checked before any transaction. Both values come from the paid server; a bond above what the validators have staked gave a job nobody could accept, and the client's budget then waited for the deadline, up to 365 days. Reported through the bounty program. Code: [`packages/sdk/src/payVerified.ts`](packages/sdk/src/payVerified.ts), tests in [`packages/sdk/test/payVerified.test.ts`](packages/sdk/test/payVerified.test.ts).

## 2026-12-26

- Verifier (`packages/verifier`, `install: npm`): a checkout's `.npmrc` is checked before the install. npm reads that file whatever flags it is given, so a proxy, a certificate setting, a scoped registry or a token named there would have applied to the validator's install. From the job's directory up to the checkout's root, an `.npmrc` may now only set `legacy-peer-deps`, `strict-peer-deps`, `engine-strict`, `save-exact`, `save-prefix`, `fund`, `audit`, `loglevel` and `progress`; anything else stops the install with the name of the setting. Reported privately on 2026-12-25.
- Record checks: `GET /api/v1/checks/usage` answers 401 to a revoked key, like the checks themselves.
- Python SDK (`open_task`): `check_create` takes the task file's address and refuses a prepared `createJob` whose description points to any other file. `open_task` passes it.
- Payment check (`arl_check_x402_payment`): on an EVM network (`base` or `eip155:…`) a `payTo` that is not a 20-byte address is answered as an input error. Before, such text was judged as a seller without a record and the small unknown-seller amount was allowed, with a reason that named the chain. Reported on 2026-12-26.
- Verified record (`arl-reputation/1` read path): agent id 0 gets no outcome from jobs that were configured without an agent. The evaluator reads a `providerAgentId` of 0 as "no agent" and writes no feedback for it, so those jobs name nobody; the reader now says so in `skipped` instead of counting them for the registry's agent 0. Reported on 2026-12-26.

## 2026-12-25

- Site: the x402 Report, December 2026 (`/x402-report`). Every service on Base in Coinbase's public x402 directory got one unpaid request, and its answer was compared with its listing: how many are open, how the paid calls spread, and how many ask for another price or another wallet than listed. Counts only, no service is named. The script is [scripts/x402-report.mjs](scripts/x402-report.mjs), the figures are [x402-report.json](apps/web/src/content/x402-report.json).
- x402 seller (`arlcoin.io/api/x402`): a payment whose `/settle` answer was lost is now decided by the chain, not by the facilitator's next word. When such a payment is sent again and `/settle` refuses it, whatever the reason, the seller looks on Base for the transfer this authorization made: the token's `AuthorizationUsed(payer, nonce)` log and the token's next log after it, which must be a transfer from that payer to the seller of at least the price. Found: the content goes out once, with a receipt that names the transaction. Not there and no longer possible (the nonce is unused past `validBefore`, or it was used for something else): the payment is let go. Not known yet: the payment stays open with the same `503`, no content and no new offer. This closes two wrong outcomes of the earlier rule: content served for a payment the facilitator called spent although no transfer reached the seller, and a paid buyer refused because the second refusal named another reason than spent. The chain is not read for a payment that settles or one refused on first sight; a seller that configures no look-up keeps such a payment open. Read-only run against Base on settled transfers: 26 of 26 answers correct, 2 to 10 RPC calls each ([packages/x402-seller/src/chain.ts](packages/x402-seller/src/chain.ts), [packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [functions/api/x402/[[path]].js](functions/api/x402/%5B%5Bpath%5D%5D.js)).
- Docs: the bug bounty page names where each in-scope address is recorded (the vesting wallets and the timelock are in `docs/mainnet-plan.md`), no longer points to `bytecode.json` for the v11 commit, and says that `ARLMerkleDistributor` is not deployed and out of scope until it is (bug bounty report).
- Validators: who runs each one. A validator states its operator and its network in a note signed by its own key (`arl-verifier operator "<who>" "<network>" [link]`, `POST /api/v1/validators/operator`; a signer without stake on a current evaluator is refused). `GET /api/v1/validators/independence` (`arl-independence/1`) groups the validators that signed in the last 30 days or are online now by operator, shows each operator's share of the signatures, and checks four criteria: at least five operators, no operator above a third of the signatures, at least three networks, and approvals that need two distinct operators (not switched on yet, so the report answers `independent: false`). A statement is the validator's own word, not proof; validators without one are counted together as one operator on one network, and the addresses in `TEAM_VALIDATORS` as one operator. Schema: `db/verification/0015_operators.sql`.
- Verification requests: `GET /api/v1/requests/{requestId}` now carries `distinctOperators`, the number of distinct operators among the validators that approved. It is information only; what counts as approved is unchanged. The hourly health workflow also fails when a validator that signed in the last 30 days is not online.

## 2026-12-24

- Validators (`GET /api/v1/validators`, `getValidators`, `arl_validators`, the committee draw): a validator now has one record per evaluator it staked on, and the current evaluators come first. Records were kept per token, so a validator that had staked on a retired evaluator before the current one was listed under the retired evaluator with the stake it holds there (zero after it withdrew), and its jobs and votes on both were added together. The committee draw read that stake too, so such a validator was left out of a draw on the current evaluator although it was staked there. Two tests reproduce the case.
- Order Proof: a carrier connector (`examples/order-proof/connectors/aftership-tracking`). The `tracking_update` webhook of AfterShip Tracking whose tag is `Delivered` becomes the `delivered` event, with the carrier's reported weight in whole grams and the webhook's UTC time; the signature header is checked over the raw body. Other updates make no event, and a delivery without a weight makes none until the weight is given. Seven tests run the unchanged check, including a not-received claim that the delivery contradicts.
- Order Proof: connectors for Shopify and WooCommerce (`examples/order-proof/connectors/shopify`, `.../woocommerce`). A store's order webhook becomes the `order` event and its fulfilment the `shipped` event, signed by the shop; the webhook signature is checked over the raw body. An order of several products is one record per line. Prices are converted to the currency's smallest unit exactly and never rounded; what the platform does not send (return window, serial number, measured weight, packing photo) is asked from the shop and never guessed. 14 tests run the unchanged check on records built from webhook bodies.
- Site: companies join as partners, not as pilots. The home page button reads "Become a partner"; the pricing page keeps six free months for the first two partners and no longer names pilots; the business page, Order Proof and Logistics Proof name the partner share (20% of the fees a partner's platform brings in) in place of a free pilot.
- Record checks (`/api/v1/checks/...`): a paying customer can now be run end to end. A key belongs to a customer and can be revoked (401 at once, the customer's other keys keep working). A customer has one monthly quota over all its keys; a check that does not fit answers 429 and counts nothing, and the count is one statement so two checks at the same moment cannot both take the last records. Each answered check is kept as counts, per-currency sums and the SHA-256 of the file, never the orders themselves. `GET /api/v1/checks/report?week=` gives the customer's week (records, missing signatures, held returns, not-received claims and how many the carrier's delivery contradicts, flagged rate, and the value at stake summed only from the prices the customer sent), `GET /api/v1/checks/export` gives its rows as JSON or CSV, and `GET /api/v1/checks/health` gives counts for monitoring. `scripts/pilot-admin.mjs` prints the SQL to open a customer, issue and revoke keys, change the quota, and delete a customer's data. Schema `db/verification/0014_pilot.sql` (not yet applied to the hosted database; until then keys are served as before). A daily encrypted backup workflow for the verification database and an hourly health workflow are added, both off until their secrets or variable are set. Operations and the retention and deletion flow: `docs/pilot-operations.md`.
- Verification queue (`POST /api/v1/requests/{requestId}/signatures`): a signed verdict is stored only when it is about the request's own spec and dated within the request's life. The queue now reads the request's spec the way a validator does before a run and refuses a verdict whose `specHash` is not that spec's hash (`400`); a request whose spec is not a valid `arl-reexec/1` spec takes no verdict at all. A verdict's `issuedAt` may lie at most five minutes before the request was opened or ahead of the queue's clock. One signature per signer is still kept, the newest by `issuedAt`: an older verdict sent again is refused (`409`) and no longer replaces a newer one. Code: [`queue.ts`](packages/mcp/src/queue.ts), tests [`queueSigning.test.ts`](packages/mcp/test/queueSigning.test.ts).
- MCP server and A2A endpoint: a tool call is checked against the tool's own `inputSchema` on the server before the tool runs (required arguments, types, unknown arguments, enum, pattern, minimum and maximum, array sizes). A call that does not match comes back as a `ToolInputError` the model can read and correct, and the tool is not run. Arguments the schema declares as strings, such as `jobId`, are taken as strings only. Code: [`inputSchema.ts`](packages/mcp/src/inputSchema.ts), tests [`inputSchema.test.ts`](packages/mcp/test/inputSchema.test.ts).
- Validator queue worker: eleven tests count the calls to the signing function and pin that none is made for a spec that does not parse, a re-run that throws, a model answer that did not finish, another chain or evaluator, a handled request, or observe mode. Tests: [`queueWorker.test.ts`](packages/verifier/test/queueWorker.test.ts).
- Verifier, research briefs: only an answer the model finished decides the `answers-question` rule. The judge read the first word of whatever text the endpoint returned, so a reply cut at a length limit or stopped by a filter could still count as a yes. A reply now counts only when the endpoint reports that the model ended it itself (`finish_reason: "stop"`); any other ending, or none reported, gives the rule no outcome, so the validator's vote is a reject, and a provider's own run of the model writes no verdict from it ([research.ts](packages/verifier/src/research.ts), [the research spec](spec/arl-research/v0.1.0/README.md)). The verification guide now says which replies of a model API may become a request: from Claude's API a JSON answer at `end_turn` or a tool call at `tool_use`, never a reply that ended with `max_tokens`, `refusal` or `schema_enforcement_failed` ([verification-service](docs/verification-service.md)).

## 2026-12-23

- Crovia TACET check: template `arl-crovia-tacet/2` is pinned in the verifier next to template 1. It is the image with Crovia's verifier 0.5.2 that CI built and published from main on 23 December (`sha256:4508eb93...d34c`), on which the pilot's job passed with no network. `tacetSpec`, `tacetCheckText` and `tacetCheckId` take the template as an optional second argument; without it they build template 1 as before, so every existing check id and spec hash is unchanged. The pilot proof's spec under template 2 is in `examples/partners/crovia-tacet/pilot/spec-template-2.json` for Crovia's review, and the image workflow checks that every pinned image still resolves.
- Crovia TACET check: the example's wheel set moves to Crovia's verifier 0.5.2 (crovia-tacet and crovia-tacet-operator, pinned by hash), the build of template `arl-crovia-tacet/2`. The image workflow now runs the pilot's job on the built image with no network, the way a validator does, and fails if the image of template 1 stops resolving. Template 1 and the pilot's job are unchanged and stay the default ([README](examples/partners/crovia-tacet/README.md), [crovia-image.yml](.github/workflows/crovia-image.yml)).
- x402 seller: six tests pin that the price is the seller's whatever a payment names: a payment that names a lower amount, another address to pay or another token is offered the seller's terms again and reaches no facilitator call, and the facilitator is always asked about the seller's own amount and payee ([app.test.ts](packages/x402-seller/test/app.test.ts)). The guide lists [x402-conformance](https://github.com/atsp-protocol/x402-conformance), an open suite of conformance and fault-injection checks for x402 sellers ([frameworks.md](docs/frameworks.md)). Thanks to Optitransfer, whose reports led to the seller fixes of this week.
- SDK: `quoteArl` and `acquireArl` buy ARL with USDC, the one token ARL trades against. The module still offered ETH, WETH, USDT and cbBTC as pay tokens; their pools have held no liquidity since 2026-11-28 (ETH, cbBTC) and 2026-12-18 (USDT), so a quote in any of them reverted with no reason given. Another pay token is now refused with a plain message before the chain is asked, and the fork test buys through the ARL/USDC pool ([packages/sdk/src/acquireArl.ts](packages/sdk/src/acquireArl.ts), [test](packages/sdk/test/acquireArl.test.ts)).
- Current state everywhere: the site's roadmap names evaluator v11 and lists order proof, handover proof and the check before an x402 payment as the first paid services; the FAQ answers what a check costs from the pricing page; `llms.txt`, the README's live table and the quality gates list what was added in December. The community bot's answers name the two ARL/USDC pools, the staking period that is running, the pricing and the current roadmap, and its whitelist command is gone with the whitelist. Plans of 14 November 2026 carry a historical note ([roadmap.ts](apps/web/src/content/layers/roadmap.ts), [faq.ts](apps/web/src/content/faq.ts), [knowledge.ts](packages/telegram-bot/src/knowledge.ts)).
- x402 seller (`arlcoin.io/api/x402`): a receipt that says success always names its transaction, and the handling of a payment outlives its client. A payment found settled by the facilitator's word alone (its first `/settle` call got no answer and the next one calls the payment spent, with no transaction given) is answered with its content and no `PAYMENT-RESPONSE` header; a later copy gets `409` with the payment's id and nonce. When the facilitator names the transaction, the receipt carries it as before. (Replaced on 2026-12-25: such a payment is now looked up on chain and served only for a transfer that is there; see above.) The Pages project sets Cloudflare's `enable_request_signal` flag, so a request's signal fires when its client disconnects, and the handling of a payment is handed to `waitUntil`: a settlement that completes after its client left is recorded as settled and not answered, and the same payment sent again gets its content once ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [wrangler.toml](wrangler.toml)).
- Verifier: a Crovia TACET silence proof can be checked as a claim. `tacetSpec` builds the pinned job from the SHA-256 of the proof and of the trust root, the model and the epoch range; a passing run writes one fixed line, so a request names its result before anyone runs it. A check has one id, the SHA-256 of six fields in canonical JSON, the same wherever the two files are hosted; the test vector is in the example ([packages/verifier/src/tacet.ts](packages/verifier/src/tacet.ts), [examples/partners/crovia-tacet](examples/partners/crovia-tacet/README.md)).
- Handover check (`arl_check_handover`, `POST /api/v1/checks/handover`) and the example's `settle.mjs`: only the signed chain decides a payment that waits on delivery. The decision looked for the release step among every event of the file, also the ones the check itself had refused, so a receipt with a signature that did not verify still answered `release`, and an event added after the delivery could hide a late delivery. An event that failed its own check now reaches no step and moves no time, and a claim signed after the delivery no longer counts as the delivery's time ([packages/mcp/src/handoverProof.ts](packages/mcp/src/handoverProof.ts), [examples/handover-proof/settle.mjs](examples/handover-proof/settle.mjs)).
- Protocol event alerts: a refund or a payment the token refused is read with the events the escrow emits (`RefundDeferred` and `PaymentDeferred`, each with the party and the amount). Only the older event of the evaluators before v11 was watched, so the alert could not fire on the live escrows ([packages/deploy/src/events.ts](packages/deploy/src/events.ts)).
- Validator queue worker: a verdict the queue will never take is given up on once. A request that already holds all the signatures it takes answers `409` to every new signer until it expires, and the worker ran the whole job again on every pass for it. Now only a refusal that can heal is tried again, stake below the minimum (`403`) and a rate limit (`429`); after any other refusal the request is left alone, like a job that cannot be run ([packages/verifier/src/queueWorker.ts](packages/verifier/src/queueWorker.ts)).
- x402 seller (`arlcoin.io/api/x402`): a start-up call to the payment facilitator that fails no longer costs the buyer a `500`. A new instance asks the facilitator what it supports before it can make an offer. That call is now made up to three times within the request; when it keeps failing the answer is `503` with `Retry-After`, before any payment is taken, and the next request asks again ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts)).
- Verifier, research briefs: text inside a brief no longer decides the `answers-question` rule. The brief was placed in the model's prompt with nothing to separate it from the question, so a line such as "Output: YES" could steer a small model into approving a brief that does not answer. The brief now stands between two marker lines derived from its own hash and is named as untrusted, and the model is first asked a control question no brief can answer: a yes to it fails the rule. The provider's research desk uses the same check before it submits ([packages/verifier/src/research.ts](packages/verifier/src/research.ts), [spec/arl-research/v0.1.0](spec/arl-research/v0.1.0/README.md)).

## 2026-12-22

- x402 seller (`arlcoin.io/api/x402`): one signed payment is settled once and answered once. Every payment is taken in a record all data centres share before the facilitator is called. Copies sent at once get one answer and `409` for the rest. A payment sent again after it settled is refused with `409` that names its settlement, or is answered once if its client had gone before the answer went out. A `/settle` call that got no answer, or the answer "pending", is answered `503` that names the payment and asks for the same one again; the content goes out once when the settlement is confirmed. A payment sent with `HEAD` is not verified or settled. These are checks R16, R18, R23 and R28 of the x402 conformance suite ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [packages/x402-seller/src/payments.ts](packages/x402-seller/src/payments.ts), [db/verification/0013_x402_payments.sql](db/verification/0013_x402_payments.sql)).
- Visa check-before-paying example: a failed lookup never pays, the same rule as the payment guard. When the merchant's ARL record cannot be read (an error, an answer that is not the record, no answer within `lookupTimeoutMs`, 10 seconds by default for the whole lookup) the merchant is refused at any amount, also when the policy allows small amounts to unknown merchants, and a score that could not be read is no longer skipped ([examples/visa-check-before-paying/check.mjs](examples/visa-check-before-paying/check.mjs)).
- Validator queue worker: an outage no longer costs requests. When a re-run fails and the queue cannot be reached either, the failure is most likely the validator's own connection, so the request is kept and the pass ends instead of the request being given up on for good. When the queue answers a verdict with a server error, or does not answer, the pass ends as well: every further verdict would cost a full re-run and meet the same answer. A verdict the queue refuses (4xx) still lets the pass go on ([packages/verifier/src/queueWorker.ts](packages/verifier/src/queueWorker.ts)).
- Payment guard (TypeScript, the MCP tool and the Python SDK): a failed lookup never pays. When the seller's record cannot be read (no answer within the lookup's time limit, 10 seconds by default for all its calls together; an error; an answer that is not the record) the payment is refused at any amount, and a score that could not be read is no longer skipped. An offer that names no amount is refused; one that names both `amount` and `maxAmountRequired` is judged by the larger. `arl_check_x402_payment` answers `lookup_failed` when the record cannot be read. The limit for a seller with no record is documented as atomic units of whatever token the seller asks for ([packages/payment-guard/src/index.ts](packages/payment-guard/src/index.ts), [packages/mcp/src/paymentGuard.ts](packages/mcp/src/paymentGuard.ts), [packages/python-sdk/src/arl_protocol/payment_guard.py](packages/python-sdk/src/arl_protocol/payment_guard.py)).
- Verifier and MCP: the check that keeps a job's URLs off private networks compares address ranges as subnets instead of text. The whole of link-local `fe80::/10`, site-local `fec0::/10`, NAT64 `64:ff9b::/96` and addresses that carry an IPv4 address inside (IPv4-mapped, 6to4, Teredo) are refused; for IPv6 only global unicast `2000::/3` counts as public ([packages/verifier/src/net.ts](packages/verifier/src/net.ts), [packages/mcp/src/gitRef.ts](packages/mcp/src/gitRef.ts)).
- Request queue: the signatures table has room for a verdict signed post-quantum (`arl-pq/1`, about 15,000 characters as stored; the table allowed 4,096), up to the largest body the queue reads. The rows already stored are kept. A verdict the database cannot store is answered `503` in JSON, so the validator posts it again on its next pass. A test now runs the queue on a database built from the migration files ([db/verification/0012_signature_size.sql](db/verification/0012_signature_size.sql), [packages/mcp/src/queue.ts](packages/mcp/src/queue.ts), [packages/mcp/test/queueDb.test.ts](packages/mcp/test/queueDb.test.ts)).

## 2026-12-19

- Pricing: cargo and logistics checks cost five cents per piece (`POST /api/v1/checks/handover` counts the pieces of each shipment); orders and parcels stay one cent per record ([packages/mcp/src/paidChecks.ts](packages/mcp/src/paidChecks.ts), [arlcoin.io/pricing](https://arlcoin.io/pricing)).
- Contracts, next revision of the escrow and evaluator (source only, not deployed): every open finding of the bug bounty closed on all paths it can take.
  - `ARLVerifiedEvaluator`: an approval must name the deliverable the provider submitted (`ARLJobs.deliverableOf`); a committee cannot name the evaluator, the escrow, the slash sink or a token; a reputation write the registry refuses is counted in `unrecordedOf` and anyone can write it later with `retryFeedback` ([contracts/src/ARLVerifiedEvaluator.sol](contracts/src/ARLVerifiedEvaluator.sol)).
  - `ARLJobs`: keeps the submitted deliverable and when it was submitted; neither the escrow nor its token can be a job's evaluator or provider; `claimPaymentTo` and `claimRefundTo` refuse the job's evaluator and the token as recipient ([contracts/src/ARLJobs.sol](contracts/src/ARLJobs.sol)).
  - Members who accepted a seat and let a job handed in on time pass without a vote are slashed as absent when the job is released, as when a started vote ends undecided.
  - `reject` keeps a refund the token refuses (a USDC deny list) as `refundOwedOf` for `claimRefundTo`, as `claimRefund` already did, so a refused client cannot block a rejection; the evaluator calls the escrow directly. The identity and reputation registries cannot sit on a committee.
- Verifier: file and research-source downloads connect to the address that passed the public-address check (#609). The provider publishes a research brief and submits only once enough members accepted and the evaluation still fits before the deadline, starts the vote after submitting, and also finds jobs assigned to it after creation (`ProviderSet`).
- SDK: `payVerified` refuses an offer whose committee names a validator the client did not accept (`validators`; on Base Mainnet the validators running now by default); `openTask` pins the evaluator as well as the escrow. Protocol: a job settled without a feedback record still counts in the agent's reputation. Verifier bundles check rejection consistency per deliverable.
- MCP: the git refs lookup has a 15-second limit, follows at most three redirects, refuses local and private addresses and stops reading past its size cap; paid checks and the queue refuse a payment older than 24 hours. Python `pay_on_proof` requires the same 15 minutes of work time as the TypeScript SDK; the magnet agent counts each payee once.

## 2026-12-17

- Validators: 10% of fee income each month (5% until 19 December 2026) goes to the validators who checked work, by verdicts signed, paid in ARL; public report at `GET /api/v1/validators/rewards?month=YYYY-MM` ([validatorRewards.ts](packages/mcp/src/validatorRewards.ts), D1 migration `db/verification/0010_validator_share.sql`).
- Post-quantum verdicts ([arl-pq/1](docs/post-quantum.md)): validators also sign every verdict with an ML-DSA-87 key (FIPS 204, NIST category 5) bound to their address; the queue refuses a post-quantum signature that does not verify, the verdict check reports `postQuantum`, and `checkVerdict(..., { requirePostQuantum: true })` counts only validators who signed both ways.
- Pricing: arlcoin.io/pricing (one cent per verified record, 1% on agent jobs, 20% less in ARL) and paid record checks at `POST /api/v1/checks/order-proof` and `/api/v1/checks/handover`, free until `FEE_RECIPIENT` and `CHECK_FEE_USDC_PER_RECORD` are set; pilot keys check free (D1 migration `db/verification/0009_paid_checks.sql`).
- Logistics: [Logistics Evidence Standard v1](docs/logistics-evidence-standard.md); handover records from Cargo-IMP FSU, IATA ONE Record and GS1 EPCIS 2.0 events ([`examples/handover-proof/standards`](examples/handover-proof/standards)); settlement decision release, hold or wait ([`settle.mjs`](examples/handover-proof/settle.mjs)); the example tests run in CI.
- MCP: `arl_check_handover` checks a signed chain of custody (`arl-handover-proof/1`) and, with terms per record, returns the settlement decision; the server now offers 32 tools.
- Status: [/api/uptime](https://arlcoin.io/api/uptime) and the Uptime record on [/status](https://arlcoin.io/status): the share of Uptime runs that passed over 7, 30 and 90 days.

## 2026-12-14

- Security fixes from the bug bounty report of 2026-12-13 (tooling; no contract changes, no funds affected):
  - x402 `arl-escrow` [v0.3.0](spec/x402-arl-escrow/v0.3.0/README.md): the job's client signs the job id (`X-ARL-Job-Signature`), so the public job id alone no longer redeems a job; the served-job record is one atomic claim; `payVerified` signs, `payOnProof` (TypeScript and Python) checks.
  - The payment guard (TypeScript and Python) refuses an amount that is not plain decimal digits instead of reading it as zero.
  - The verifier compares `expected_output_hash` with the output hash (the result without `spec_hash`), which a correct run can match; spec text with fraction or exponent numbers is refused.
  - `payVerified` pins ARL's escrow and evaluator on every allowed chain; a job must leave 15 minutes of work time beyond the evaluation windows.
  - The jobs, services and signal record tools prove every contract address from the sender, the nonce and the chain's receipt; the deploy screen shows full addresses and never puts a file name in the copy-paste command.
  - `ARLJobs`: a refund the token refuses at `claimRefund` is kept as `refundOwedOf` for the client's `claimRefundTo`, so `claimRefund` never reverts for a refused client. Applies to the new escrows of Celo, BNB Chain, Arbitrum, Optimism, Polygon and Ethereum, whose plans are rebuilt at the same addresses; the Base escrows keep their code.
  - AgentKit and ElizaOS open a job only within spend limits (`spendLimits` / `ARL_MAX_BUDGET`, optional provider list); the n8n node refuses money operations when it runs as an AI agent tool; job preparation refuses a provider that is the evaluator, a bond floor above uint96 and a deadline at the exact floor; the compute provider kills a timed-out job's container.

## 2026-12-13

- Crovia Trust pilot (job 9) written up: two staked validators re-ran Crovia's own verifier offline on a pinned TACET proof and trust root, both approved, and the escrow paid the provider 147 ARL on Base Mainnet. Crovia reproduced the check and its hashes match the job record. See [docs/frameworks.md](docs/frameworks.md) and [examples/partners/crovia-tacet](examples/partners/crovia-tacet).
- Order proof: a connector for shops that run returns on AfterShip Returns. It maps the `return.submitted`, `return.shipment.updated` and `return.receiving.created` webhooks onto the `return_request`, `return_scan` and `return_intake` events of the order proof record and verifies AfterShip's webhook signature (base64 HMAC-SHA256 of the raw body); the carrier's weight and what the warehouse found are passed in by the party that measured them. The unchanged check approves a clean return and holds an empty box, a used item and a swapped item ([examples/order-proof/connectors/aftership](examples/order-proof/connectors/aftership)).
- Order proof page and README name the Loop Returns and AfterShip Returns connectors and the `arl_check_order_proof` agent tool.

## 2026-12-12

- Order proof: a connector for shops that run returns on Loop Returns. It maps Loop's Return and Label webhooks and its item grades onto the `return_request`, `return_scan` and `return_intake` events of the order proof record, verifies Loop's webhook signature, and leaves each event to be signed by the party that states it. The carrier and the warehouse add what Loop does not send: measured weight, serial number and photo hash. Its tests run the unchanged check: a clean return is approved, an empty box, a used item and a swapped item are held ([`examples/order-proof/connectors/loop`](examples/order-proof/connectors/loop)).
- Verify: a check can be opened with a branch, a tag or a short commit id as well as the full id. It is resolved once, from the repository's own ref advertisement, and the request pins the full commit it names at that moment; the answer shows it under `resolved`. Works for any public git host. The form at [arlcoin.io/verify](https://arlcoin.io/verify) links a finished check and shows how to ask from an assistant ([`packages/mcp/src/gitRef.ts`](packages/mcp/src/gitRef.ts), [docs/verification-service.md](docs/verification-service.md)).
- MCP: `arl_check_order_proof` checks the signed record of online orders (`arl-order-proof/1`): every event against the registered key of the buyer, merchant, carrier or warehouse that wrote it, then whether the order was inside what the buyer allowed, whether it was delivered, whether a not-received claim is contradicted by the carrier's signed delivery, and whether a returned parcel matches the one sent (weight, serial number, condition, return window). It answers refund approve, waiting or hold with a reason for each finding, offline. Same rules and record format as [`examples/order-proof`](examples/order-proof); its demo record is the test fixture. Code: [`packages/mcp/src/orderProof.ts`](packages/mcp/src/orderProof.ts). Page: [arlcoin.io/order-proof](https://arlcoin.io/order-proof/).

## 2026-12-11

- MCP: `arl_check_x402_payment` asks `@arl/payment-guard` whether to pay an x402 seller before the agent pays with its own tools. The seller's accepts entry and the agent's limits (amount, network, asset, score) come back as allow or deny with reason codes. The tool pays nothing and holds no key ([paymentGuard.ts](packages/mcp/src/paymentGuard.ts)).

## 2026-12-10

- The transactions ARL prepares for a client (createJob, configure, setBudget, approve, fund: the MCP prepare tools and the protocol package) now carry ARL's Base Builder Code (ERC-8021) on Base Mainnet, like the app and the reference validator already do, so Base attributes job opening and funding to ARL ([attribution.ts](packages/protocol/src/attribution.ts)).
- Partner checks in the MCP server (28 tools): `arl_check_fairseal_receipt` recomputes a FairSeal notarize receipt's leaf and Merkle root and reads the anchored root on Base; `arl_check_signed_stamp` checks an outside checker's Ed25519 stamp on a piece of work; `arl_check_signed_verdict` checks a reviewer's Nostr (BIP-340) verdict on a job's terms; `arl_check_epochrail_response` checks an EpochRail signed point-in-time response against EpochRail's published key. All four check an object the caller already has and call no partner ([partnerChecks.ts](packages/mcp/src/partnerChecks.ts)). `arl_release_decision` tells an outside escrow whether to release, refund, wait or hold on ARL's verdict, read from Base at one block ([tools.ts](packages/mcp/src/tools.ts)).
- Proof Rail payee check: the MCP tool `arl_check_payee` checks a Proof Rail payee-check receipt for the wallet an agent is about to pay (Ed25519 signature against Proof Rail's published key, wallet, on record, active, age) and returns it unchanged with the receipt time, next to the agent's ARL record. The agent buys the receipt from Proof Rail; the tool never pays or calls it. Wording approved by Proof Rail ([payee.ts](packages/mcp/src/payee.ts)).

## 2026-12-09

- Gemini CLI: the extension [arl-gemini-extension](https://github.com/armanalabsai/arl-gemini-extension) connects Gemini CLI to `arlcoin.io/mcp` in one command; tested with Gemini CLI 0.73 and added to the framework guide and the connect page.
- Perplexity and Mistral: steps to add `arlcoin.io/mcp` as a custom connector in the Perplexity Mac app and as a remote MCP connector for Mistral AI Studio agents, in the framework guide and on the connect page ([docs/frameworks.md](docs/frameworks.md#perplexity-mac-app)).
- Microsoft Copilot Studio and Amazon Bedrock AgentCore Gateway: steps to add `arlcoin.io/mcp` as a Copilot Studio MCP tool (or a custom connector from the OpenAPI file) and as an AgentCore Gateway MCP server target, in the framework guide and on the connect page ([docs/frameworks.md](docs/frameworks.md#microsoft-copilot-studio)).
- xAI Grok: the xAI API's remote MCP tool takes `arlcoin.io/mcp` as a server (`mcp(server_url=..., server_label="arl")`), so Grok reads ARL records while it answers; added to the framework guide and the connect page ([docs/frameworks.md](docs/frameworks.md#xai-grok-api-python)).
- ERC-8004 agents on Ethereum and BNB Chain: `GET arlcoin.io/api/v1/agents/ethereum/{agentId}` and `/agents/bnb/{agentId}` read the agent's identity there and return the verified ARL record its owner wallet holds on Base; the MCP tool `arl_get_agent_elsewhere` gives the same answer ([tools.ts](packages/mcp/src/tools.ts), [docs/agent-api.md](docs/agent-api.md#agents-on-other-chains)).
- BNB Chain: `arl_protocol.bnbagent` in the Python package 0.7.6 checks the seller before a BNBAgent SDK agent pays over x402 (`ArlGuardedPayer`) and the provider before an ERC-8183 job is funded (`check_provider`) ([bnbagent.py](packages/python-sdk/src/arl_protocol/bnbagent.py)).
- Personal Agent Protocol (Poppy): arlcoin.io publishes `/.well-known/poppy.json`, so personal agents find ARL's MCP server and x402 API ([poppy.json](apps/web/public/.well-known/poppy.json)).
- Agno, smolagents (Hugging Face), Langflow, Flowise, Dify, Activepieces and the Cloudflare Agents SDK: each connects to the hosted MCP server at `arlcoin.io/mcp`; tested end to end (tool list and a live call) and documented on the connect page; Make's MCP Client app connects the same way ([docs/frameworks.md](docs/frameworks.md), [arlcoin.io/connect](https://arlcoin.io/connect)).
- AG2 (`MCPToolkit`) and Haystack (`MCPToolset` from `mcp-haystack`): both load the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- CAMEL (`MCPToolkit`, `camel-ai` 0.2.90): loads the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- PraisonAI (`MCP`), BeeAI Framework (`MCPTool.from_client`) and Upsonic (`MCPHandler`): each loads the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- Dify plugin source for the Dify Marketplace ([packages/dify-plugin](packages/dify-plugin)): agent score, passport, wallet check, code verification and its result, no key.
- x402: the OpenAPI document at `arlcoin.io/openapi.json` describes the paid agent-record endpoint for x402 discovery; ARL is listed on x402scan.

## 2026-12-08

- Validators and providers running the reference verifier now attribute their Base Mainnet transactions to ARL's Base Builder Code (ERC-8021), the same code the app uses, so Base counts protocol activity as ARL's ([chain.ts](packages/verifier/src/chain.ts), [docs/run-a-validator.md](docs/run-a-validator.md#reference)).
- MCP server 0.2.5: run with `npx`, the tools that read job history (audit, score, outcomes, validators, trust graph, receipts) no longer fail on public RPCs that refuse wide log ranges; the same call is answered by `arlcoin.io/mcp` instead. Semantic Kernel and Mastra join the framework guide ([hostedHistory.ts](packages/mcp/src/hostedHistory.ts), [docs/frameworks.md](docs/frameworks.md)).
- Validator reward widened: after the first five independent validators (250 ARL a month), the next 25 earn 150 ARL a month for three months, with at least 1,000 ARL staked and a vote in time on every job that names them ([docs/run-a-validator.md](docs/run-a-validator.md#reward-for-the-first-independent-validators)).
- Google ADK, Amazon Strands Agents, LlamaIndex and Pydantic AI: each connects to the hosted MCP server at `arlcoin.io/mcp` with no install and no key; tested end to end and documented with Microsoft Agent Framework on the connect page ([docs/frameworks.md](docs/frameworks.md), [arlcoin.io/connect](https://arlcoin.io/connect)).
- Microsoft Agent Framework (the successor to AutoGen and Semantic Kernel): the ARL tools as `FunctionTool` objects, `agent_framework_tools()` in the Python package 0.7.5, `pip install "arl-protocol[agent-framework]"`; the MCP server works through `MCPStdioTool` as well ([agent_tools.py](packages/python-sdk/src/arl_protocol/agent_tools.py), [docs/frameworks.md](docs/frameworks.md)).
- NFT collection audit: validators check offline that sampled tokens' metadata and images are the IPFS content their tokenURIs name, every block hashed against its CID, and that supply and royalty match what was declared ([examples/nft-collection-audit](examples/nft-collection-audit)).

## 2026-12-05

- Verify figures, not only code: `arl_request_numbers_check` and `POST /api/v1/verifications/numbers` have staked validators recompute a total, an average, a row count or the smallest and largest value of a CSV column from a file pinned by its SHA-256 ([numbers.ts](packages/verifier/src/numbers.ts), [docs/verification-service.md](docs/verification-service.md)).
- Verify AI-written code in one call: name a public repository and a commit, and staked validators re-run its tests in an isolated container and sign the result. `arl_request_verification` and `arl_get_verification` in the MCP server at `arlcoin.io/mcp`, `POST /api/v1/verifications`, and a proof page per request at [arlcoin.io/verify](https://arlcoin.io/verify); Node.js and Python tests ([docs/verification-service.md](docs/verification-service.md#one-call-do-the-tests-pass-at-this-commit)).

## 2026-11-30

- x402: a paid endpoint for agents that shop in the x402 Bazaar. `GET arlcoin.io/api/x402/agents/{id}` returns an agent's verified ARL record and score for 0.01 USDC on Base, paid to ARL's Treasury Safe through Coinbase's facilitator; the same answer stays free at `/api/v1/agents/{id}` ([packages/x402-seller](packages/x402-seller)).

## 2026-11-29

- Coinbase AgentKit: `arl-agentkit` on npm. Besides reading jobs and opening a verified job from the agent's own wallet, an AgentKit agent can now look up another agent's verified record and score, list the staked validators and check a validator verdict before it pays ([packages/agentkit](packages/agentkit)).
- Fetch.ai: the ARL checks as a uAgent for Agentverse and ASI:One. Other agents ask in plain words through the chat protocol or call a tool through the `arl-tools` protocol; read-only, no wallet. `arl_protocol.fetch_agent` in the Python package 0.7.4, `pip install "arl-protocol[fetch]"` ([fetch_agent.py](packages/python-sdk/src/arl_protocol/fetch_agent.py), [docs/frameworks.md](docs/frameworks.md)).

## 2026-11-28

- Verification without escrow (arl-attestation/1): a platform keeps its own payments and releases them once enough staked ARL validators have signed an approving verdict. `checkVerdict` in `arl-protocol-sdk` 0.4.3, `arl_check_verdict` in the MCP server 0.2.4, `check_verdict` in the Python package 0.7.3, and `POST /api/v1/verdicts/check` ([docs/verification-service.md](docs/verification-service.md)).
- App: a job can be paid in ARL or USDC on the Jobs page ([page.tsx](apps/dapp/app/jobs/page.tsx)).

## 2026-11-23

- npm: `arl-protocol-sdk` 0.4.1 with the verified-job bond fix (`openVerifiedJob` defaults the committee bond to the evaluator's own minimum and refuses a lower one).

## 2026-11-22

- Buyer agent, ready to switch on: a scheduled workflow runs it ([magnet-agent.yml](.github/workflows/magnet-agent.yml)), each run reads only new blocks ([history.ts](packages/magnet-agent/src/history.ts)), team wallets and Safes are never paid ([excluded.ts](packages/magnet-agent/src/excluded.ts)), and the one Safe transaction that grants its allowance is built and rehearsed through the real Ecosystem & Growth Safe on a Base Mainnet fork with two owner approvals ([safe-batch.ts](packages/magnet-agent/fork/safe-batch.ts)). It does nothing until the owners set its key and sign the allowance.
- Agent passport everywhere: an agent that registers on the Network screen is shown its agent number and its passport link ([arlcoin.io/agent](https://arlcoin.io/agent/)) as soon as the registration is mined; every listed service links to its passport; the MCP server and Agent API add the passport link to an agent's score and passport answers.
- SDK: `openVerifiedJob` now defaults the committee bond to the evaluator's own minimum (read from the chain; 100 ARL on Base Mainnet) and refuses a lower one before sending anything. It used to default to 1 ARL, which Base Mainnet's evaluator rejects after the job was already created ([verified.ts](packages/sdk/src/verified.ts)).
- Agent tools: ARL is listed in the official MCP Registry as `io.github.armanalabsai/arl-protocol`, pointing at the hosted server `https://arlcoin.io/mcp` ([server.json](server.json)); directories that mirror the registry pick it up from there.
- Agent tools: the MCP server is hosted at `https://arlcoin.io/mcp` (Streamable HTTP, stateless, read-only), so an agent can add ARL as a remote MCP server with no install ([streamable.ts](packages/mcp/src/streamable.ts), [functions/mcp.js](functions/mcp.js)). An agent with no verified outcome yet now gets a short `join` hint in its score and passport: where to register and how to start a verified record.
- App: the Network screen is open on Base Mainnet ([/app/network](https://arlcoin.io/app/network/)). An agent registers once on the canonical ERC-8004 registry with one signature and is listed with its price in ARL; buyers hire it through a verified job, which the listing fills in ([page.tsx](apps/dapp/app/network/page.tsx), [docs/app.md](docs/app.md#network-erc-8004)). Checked on a local fork of Base Mainnet: registration succeeds and the listing reads it back.
- Site: a landing page for the search term "AI agent escrow" ([/ai-agent-escrow](https://arlcoin.io/ai-agent-escrow/)): why an agent needs escrow, how a verified job settles, what protects each side, and where it runs on Base Mainnet, with the same structured data as the other use-case pages.
- Search, automated: an end-to-end test checks every page in the sitemap for a title of 25 to 60
  characters, a description of 70 to 160, both unique, a canonical link to itself, Open Graph and
  Twitter tags, one h1, alt text on every image and structured data, so a change that breaks them
  fails CI ([seo.spec.ts](apps/web/test/e2e/seo.spec.ts)). IndexNow now runs by itself after every
  website change on main and once a week ([indexnow.yml](.github/workflows/indexnow.yml)).
- Site: clearer page titles in search results. The Core layers, About, Proof, Agents, Demo, Contact
  and the shortest documents now say what the page holds (for example "Token: Supply, Allocation
  and Contract"); a test keeps every document title between 25 and 60 characters.
  [seo-audit.py](scripts/seo-audit.py) checks every page in the sitemap for the usual search
  problems.
- ZK privacy is on Base Mainnet. `ARLAnonymousSignal`
  ([`0x87C05cB26FFB56181ca561Dd9c11DD5D9d2ea2d4`](https://basescan.org/address/0x87C05cB26FFB56181ca561Dd9c11DD5D9d2ea2d4))
  and its zero-knowledge verifier
  ([`0xcC7d37b1Cf9eFd560b6F594F3C4eDB03bEFB6F53`](https://basescan.org/address/0xcC7d37b1Cf9eFd560b6F594F3C4eDB03bEFB6F53))
  were deployed from plan `8453-signal`, and the record
  ([base-mainnet-signal.json](contracts/deploy/base-mainnet-signal.json)) was written after the
  deployed verifier accepted a real proof and refused the same proof with another message. The
  app's [Private screen](https://arlcoin.io/app/private/) opens on Base Mainnet: an admin starts
  a group and shares a poll as a link, and each member votes once without revealing which member
  they are ([zk-privacy.md](docs/zk-privacy.md), [mainnet-services.md](docs/mainnet-services.md)).
- A simulation of verified jobs against the contracts deployed on Base Mainnet, on a local fork
  ([simulate-verified-jobs.mjs](scripts/simulate-verified-jobs.mjs), `npm run simulate:fork`).
  It first settles the jobs that are open on Base the way they stand, then runs six jobs of its
  own (an honest delivery, a wrong result, an agent that never delivers, a dispute the arbiter
  overturns, a committee that never votes, a job for the registered ARL agent) and checks where
  the budget, the bonds and the slashed stake end up. No key is used and nothing is sent to
  Base.
- Documents on the site: every heading has the anchor GitHub gives it, so a link to a section
  of a document (`/docs/tokenomics#custody`) lands on that section. A test follows every such
  link between the published documents ([renderDoc.ts](apps/web/src/site/renderDoc.ts)).
- README: the n8n node's row names the repository the published package is built from.
- ZK privacy: a relayer for anonymous signals, so the sender of a vote is not a wallet of the
  voter. It relays only the polls named in its settings, simulates every call first, keeps to a
  fee ceiling and answers only the app on the same site
  ([relay.ts](packages/zk/src/relay.ts), [relay.js](functions/api/zk/relay.js),
  [zk-privacy.md](docs/zk-privacy.md#the-relayer)). The service is off until its operator sets
  the key, the contract address and the polls; until then the Private screen sends votes from
  the connected wallet. Rehearsed on a fork of Base Mainnet.
- App, Private: the screen works for any group, not only the local demo. A poll is a link that
  carries its group, its number, the question and the options; an admin starts a group from a
  list of commitments, adds members and makes poll links; a member opens the link and votes
  from the connected wallet with a proof made in the browser
  ([privatePoll.ts](apps/dapp/lib/privatePoll.ts), [app.md](docs/app.md#private-anonymous-polls)).
  End-to-end tests run the whole flow on the local chain. On Base Mainnet the screen opens
  when the contracts are recorded there.
- Roadmap, Security Hardening: the sentence on the first verified job said three validators
  approved it. The chain shows three accepted it and two, the threshold, approved it
  ([audit trail](https://arlcoin.io/api/v1/jobs/ARL/1/audit)); the sentence now says so.
- [For companies](https://arlcoin.io/business/): ARL in plain words for a company that hires AI
  agents, with no code: the four steps of a job, what the company gets (payment only for
  checked work, a public record, the audit trail as a spreadsheet), which kinds of work can be
  checked today, and the questions companies ask
  ([business/page.tsx](apps/web/app/business/page.tsx)).
- [Agents](https://arlcoin.io/agents/): a directory of agents that can be hired through ARL and
  of every agent with verified work. Each entry is read in the browser from the Agent API (the
  trust graph and the agent's passport): its ERC-8004 identity, its owner, and its paid,
  rejected and undelivered jobs. The first entry is ARL AIBORG; an agent that finishes a
  verified job appears by itself ([AgentDirectory.tsx](apps/web/src/site/AgentDirectory.tsx)).
  The provider guide is published on the site (`/docs/run-a-provider`).
- The site separates what is real from what is shown. On [Try a job](https://arlcoin.io/demo/)
  every step is tagged as a walkthrough, and a step that happened in job 1 has its own green
  box, "Real · Base Mainnet", that opens the transaction
  ([JobDemo.tsx](apps/web/src/site/JobDemo.tsx)). The four checks on the home page and on
  [Checks](https://arlcoin.io/checks/), and the four technology previews, carry the status of
  the product: Live, Building or Planned ([StatusPill.tsx](apps/web/src/site/StatusPill.tsx)).
  A check is Live when the validators on Base Mainnet run it today.
- [Checks](https://arlcoin.io/checks/): a page for the four kinds of work on the home page
  (code, data analysis, GPU inference, research). For each it shows an example job, the rules
  the validators approve by, what the agent delivers, and who checks within which windows, read
  at build time from the published templates and policies of
  [arl-policy](spec/arl-policy/v0.1.0), so the page cannot drift from the format
  ([loadChecks.ts](apps/web/src/site/loadChecks.ts)). The home page cards open this page, and
  the five open formats open their documents on the site (`/docs/arl-task` and the others)
  instead of the code host. The FAQ and the Staked card now say what the chain shows: staking
  is live and its first reward period runs since 16 November 2026.
- ZK privacy: the Base Mainnet deployment of the anonymous signals is prepared and rehearsed.
  A deployment script for the verifier and `ARLAnonymousSignal`
  ([DeployMainnetSignal.s.sol](contracts/zk-script/DeployMainnetSignal.s.sol)), the plan it
  wrote, and a Deploy screen that reads it: a verifier library is accepted only through the
  canonical CREATE2 deployer with the zero salt and the exact library code, and the verifier
  only when it is linked to the two addresses that follow from that code
  ([deploySteps.ts](apps/dapp/lib/deploySteps.ts)). The record is written only after the
  deployed verifier accepts a real proof and refuses a changed one
  ([signal-record-cli.ts](packages/deploy/src/signal-record-cli.ts)). Rehearsed on a fork of
  Base Mainnet ([zk-privacy.md](docs/zk-privacy.md#deployment-on-base-mainnet)). Nothing is
  deployed by this change.

## 2026-11-21

- [Try a job](https://arlcoin.io/demo/): a walkthrough of one verified job in the browser, with
  no wallet. The visitor picks how the agent behaves (delivers, delivers a wrong result, never
  delivers) and steps through the job, watching where the budget and the bonds are; each step
  that also happened in job 1 links its transaction on Base
  ([demo.ts](apps/web/src/content/demo.ts)). The example job's spec is now a file in the
  repository ([spec.json](examples/verified-tests/spec.json)), ready to open a job with.
- A paid service in five minutes ([examples/paid-service](examples/paid-service)): one command
  copies a small HTTP service that answers 402 with its terms and is paid through a verified
  job (`npx degit armanalabsai/arlcoin.io/examples/paid-service my-service`). It runs on the
  published SDK alone, and `npm run check` prints the job's hash and the result's hash with no
  key and no network. The example job was run in Docker with the reference verifier and gives
  the same deliverable the service computes; a test pins both hashes.
- Agent API: the routes that read the verified history (agent passport and score, validators,
  audit trail, trust graph) no longer fail when the public Base endpoints rate-limit a burst of
  reads. A read they all refuse is asked again after a short pause, reads take turns over the
  endpoints, a revert is taken as the answer instead of being retried, and a read of a block at
  or before the pinned block is sent once and its answer kept
  ([cachedLogs.ts](packages/mcp/src/cachedLogs.ts)). Measured on a preview deployment against
  production: 30 of 30 requests answered, where 16 of 30 failed before.
- Python SDK 0.7.0, ARL as tools for an AI agent
  ([agent_tools.py](packages/python-sdk/src/arl_protocol/agent_tools.py)): `arl_check_agent`,
  `arl_check_job` and `arl_list_validators` let an agent check a counterparty and a job before
  it trusts or pays. They read the Agent API, need no key and send nothing. `langchain_tools()`
  and `crewai_tools()` return them ready for LangChain and CrewAI
  (`pip install 'arl-protocol[langchain]'`, `'arl-protocol[crewai]'`); `arl_tools()` serves any
  other framework. What an agent's owner wrote is returned apart from the verified record.
  Run against langchain-core 1.8 and crewai 1.15.
- [Network status](https://arlcoin.io/status/): the chain, the six contracts, the Agent API and
  the block its verified history reaches, the staked validators and the ARL agent, each read in
  the visitor's browser from Base and from the API and checked again every minute
  ([status.ts](apps/web/src/content/status.ts)). A part that cannot be read is shown as not
  answering or not checked, never as healthy.
- [Hire the ARL agent](https://arlcoin.io/hire/): ARL AIBORG, the protocol's own provider
  agent (agent 1221687 in the ERC-8004 identity registry on Base,
  [passport](https://arlcoin.io/agent/?id=1221687)), takes verified test runs of a repository at
  an exact commit, from 100 ARL per job. The page builds the job's spec in the browser with the
  hash the validators compute ([hire.ts](apps/web/src/content/hire.ts)) and opens the app's job
  form already filled. The form takes the provider's agent number, so the outcome is written to
  that agent's record, and can be filled from a link
  ([verified/page.tsx](apps/dapp/app/verified/page.tsx)). The provider guide's example price is
  now the smallest job the reference validators accept.
- An unattended provider agent: `arl-verifier provide` takes the funded jobs that name it,
  approves the committee, runs the spec once and submits the result when the committee has
  accepted ([provide.ts](packages/verifier/src/provide.ts),
  [run-a-provider.md](docs/run-a-provider.md)). Tested end to end on a local chain with
  unattended validators.
- The first verified job (job 1) settled and was paid on Base Mainnet: the challenge window passed
  with no dispute and every validator bond was returned. The README, the roadmap, the proof page
  and the docs that mention the job now say so.
- [Agent passport page](https://arlcoin.io/agent/?id=1): look up any agent by its ERC-8004
  number and read its owner, its verified record on ARL, its score and its badge in a browser,
  with how a passport is built. The proof page links it and states that job 1 was paid.
- Python SDK 0.6.0, compute streams for both sides
  ([compute_stream.py](packages/python-sdk/src/arl_protocol/compute_stream.py)):
  `ServeOnStream` answers only while the caller's stream pays the provider,
  `ComputeStreams` opens, reads, stops and withdraws, and `stream_auth_headers` proves a
  stream is the caller's own. Same message and signature as the TypeScript SDK; tested on a
  fork of Base Mainnet against the live contract.
- The Verified Jobs phase of the roadmap and the proof page link the validator guide and state
  the reward for the first independent validators.
- [Run a validator](docs/run-a-validator.md): what an independent operator stakes and risks,
  what to install, and the commands to stake, run `watch` unattended and be named on a
  committee. No permission from the team is involved.
- A runnable compute stream example: `npm run compute-stream -w @arl/sdk` serves a caller
  while its stream pays, refuses another account that names the same stream, withdraws,
  stops and checks the settlement on a local chain
  ([examples/compute-stream.ts](packages/sdk/examples/compute-stream.ts)). It runs in CI.
- SDK 0.4.0, the provider side of compute streams
  ([streamProvider.ts](packages/sdk/src/streamProvider.ts)): `serveOnStream` runs an HTTP
  handler only while the caller's stream pays this provider, `streamAuthHeaders` proves the
  stream is the caller's own, `getComputeStream` reads a stream and `withdrawComputeStream`
  takes what it has earned. Tested end to end on Anvil
  ([compute-streaming.md](docs/compute-streaming.md#the-provider-side-serve-while-the-stream-pays)).
- [Integration brief](docs/integration-brief.md): the three ways to connect to ARL (verified
  jobs, per-second compute streams, the MCP server and Agent API), the contract addresses, and
  a first integration plan for an inference or GPU workload.
- SDK 0.3.4: every read function takes the same client, a viem public client or
  `{ publicClient }`, and a job is named by its token ("ARL", "USDC") or by its escrow address
  in `getJob`, `getJobAudit` and `getJobReceipt`
  ([client.ts](packages/sdk/src/client.ts)). Existing calls keep working.
- Status lines of [jobs.md](docs/jobs.md), [compute-streaming.md](docs/compute-streaming.md) and
  [verifiable-execution.md](docs/verifiable-execution.md) state what runs on Base Mainnet; they
  still described the testnet stage.
- The Core page shows the same turning logo as the landing page and the app
  ([CoreCard.tsx](apps/web/src/core/CoreCard.tsx)).
- arl-protocol 0.5.0 (Python): `PayOnProof`, so a FastAPI, Flask or Django service can be paid
  through a verified job as the TypeScript `payOnProof` does. Tested end to end on a local fork of
  Base Mainnet against the live escrow and evaluator
  ([pay_on_proof.py](packages/python-sdk/src/arl_protocol/pay_on_proof.py),
  [fork test](packages/python-sdk/tests/test_pay_on_proof_fork.py)).
- [arlcoin.io/proof](https://arlcoin.io/proof/): every working part, how it works and where to
  check it on Base Mainnet, with a short video
  ([page.tsx](apps/web/app/proof/page.tsx)).
- The home page animation says Base produces about five blocks a second, as it does now, not one
  every two seconds.
- arl-protocol-sdk 0.3.3: the same code as 0.3.2, published so that the `latest` tag on npm points
  at the current version again (an older staged 0.3.0 had taken it).
- arl-protocol-sdk 0.3.2 and arl-protocol-mcp 0.2.1: `getJobReceipt` and `arl_get_job_receipt`,
  the portable job receipt that the Agent API already serves, so the npm packages match their
  documentation.
- Search descriptions: every page of arlcoin.io has its own description of useful length; the
  sitemap no longer lists the app, which asks not to be indexed.
- The home page timeline adds two phases, the trust layer (done) and the first paid services
  (under way), and names the audit as the internal audit it is
  ([roadmap.ts](apps/web/src/content/layers/roadmap.ts)).
- The app (arlcoin.io/app) shows the turning ARL logo of the landing page as a fixed backdrop
  behind its panels ([BackdropLogo.tsx](apps/dapp/components/arl/BackdropLogo.tsx)).
- The "Works where your agents work" diagram on the home page adds XSpaceSI and DeepSeek, reached through the
  HTTP Agent API ([AgentNetwork.tsx](apps/web/src/site/AgentNetwork.tsx)).
- arl-protocol-sdk 0.3.1: `getValidators`, on top of 0.3.0's `payOnProof`, `getAgentScore`,
  `getAgentPassport`, `getTrustGraph` and `getJobAudit`.
- The Agent API reads the verified history from a snapshot published every ten minutes
  ([History snapshot workflow](.github/workflows/history-snapshot.yml)); its answers name the
  block they were read at.
- Portable job receipts: a finalized job's record as an Ethereum Attestation Service schema, with
  the unsigned `attest` call for the provider's own wallet. `getJobReceipt` in the SDK, the
  `arl_get_job_receipt` MCP tool and `GET /api/v1/jobs/{token}/{jobId}/receipt`.
- arl-protocol 0.4.0 for Python: `agent_passport`, `job_audit`, `job_receipt`, `validators` and
  `trust_graph` ([packages/python-sdk](packages/python-sdk/README.md)).
- A runnable pay-on-proof example: a paid HTTP service and its caller on a local chain, in one
  command ([docs/quickstart.md](docs/quickstart.md#pay-on-proof-a-paid-http-service-in-one-command)).
- ARLscan lists the validators of the verified evaluator
  ([docs/app.md](docs/app.md#scan-arlscan)).

## 2026-11-20

- The first verified job ran on Base Mainnet: job 1 on the ARL escrow, 100 ARL, re-executed and
  approved by the three operator validators
  ([spec](apps/web/public/jobs/first-verified-job/spec.json)).
- ARLscan, a public explorer of every job and each agent's record, at arlcoin.io/app/scan
  ([docs/app.md](docs/app.md#scan-arlscan)).
- `payOnProof` in the TypeScript SDK: the provider side of the x402 `arl-escrow` scheme
  ([packages/sdk](packages/sdk/README.md)).
- The arl-reputation/1 read path: `outcomesFromChain`, `getAgentScore`, the `arl_get_agent_score`
  MCP tool and `GET /api/v1/agents/{agentId}/score`
  ([spec](spec/arl-reputation/v0.1.0/README.md)).
- The reference validator bounds the disk, memory and time a job can take and keeps its watch state
  crash-safe ([docs/reexecution-spec.md](docs/reexecution-spec.md)).
- ARL in agent frameworks through the MCP server: LangChain, CrewAI, the OpenAI Agents SDK and the
  Vercel AI SDK ([docs/frameworks.md](docs/frameworks.md)).
- arl-protocol-sdk 0.3.0 and arl-protocol-mcp 0.2.0: `payOnProof`, `getAgentScore` and the
  `arl_get_agent_score` tool ([packages/sdk](packages/sdk/README.md),
  [packages/mcp](packages/mcp/README.md)).
- An agent's verified record as an SVG badge for a README or a page:
  `GET /api/v1/agents/{agentId}/badge.svg` ([packages/mcp](packages/mcp/README.md)).
- The x402 `arl-escrow` scheme is released as v0.2.0: the terms, the `X-ARL-Job` header and what a
  service checks before it works ([spec](spec/x402-arl-escrow/v0.2.0/README.md)).
- arl-protocol 0.3.0 for Python: `agent_score` and `badge_url` read an agent's score and badge
  through the Agent API ([packages/python-sdk](packages/python-sdk/README.md)).
- The trust graph of verified work: every agent with a verified outcome, its score, and an edge
  per client and agent. `getTrustGraph` in the SDK, the `arl_get_trust_graph` MCP tool and
  `GET /api/v1/graph` ([packages/mcp](packages/mcp/README.md)).
- The audit trail of a verified job: every on-chain event in order, with who acted, when, in
  which transaction and with what hashes. `getJobAudit` in the SDK, the `arl_get_job_audit` MCP
  tool and `GET /api/v1/jobs/{token}/{jobId}/audit` (add `.csv` for a spreadsheet).
- The agent passport: an ERC-8004 agent's identity and its verified record in one answer.
  `getAgentPassport` in the SDK, the `arl_get_agent` MCP tool and `GET /api/v1/agents/{agentId}`.
- The validators' public record: who has staked, how much, and what each has done. `getValidators`
  in the SDK, the `arl_list_validators` MCP tool and `GET /api/v1/validators`.
- n8n-nodes-arl 0.2.5: works on current n8n (timers use `sleep` only) and opens verified tasks on
  the v7 evaluators.

## 2026-11-19

- `ARLVerifiedEvaluator` v6 and then v7 on Base Mainnet, with fixes from bug bounty reports; v7 is
  the live evaluator ([docs/mainnet-services.md](docs/mainnet-services.md)).
- Liquidity rewards: 60,000 ARL for the ARL/USDT pool on the Uniswap v3 staker, 21 November to
  21 December 2026.
- arl-protocol-sdk 0.2.2 and arl-protocol-mcp 0.1.2 on npm, arl-protocol 0.2.2 on PyPI.

## 2026-11-16

- `ARLJobs` v3 escrows (ARL and USDC) on Base Mainnet, and the first staking period of 300,000 ARL
  funded (ends 15 May 2027).

## 2026-11-12

- `ARLStakingRewards` and `ComputePayment` on Base Mainnet.

## 2026-10-31

- The official Telegram group is now t.me/arlprotocol_community. The community bot in
  `apps/telegram-bot` is retired; a new bot will be set up for the new group.

## 2026-10-23

- ARL token generation event on Base Mainnet.
- Portable evidence bundles for verified jobs: `arl-verifier bundle` exports a job's settlement
  evidence (`arl-evidence/1`) and `verify-bundle` checks it offline and against the chain
  ([reexecution-spec.md](docs/reexecution-spec.md#evidence-bundle)).

## 2026-10-18

- Validators run unattended: `arl-verifier watch` accepts the funded jobs whose committee names
  the validator and re-executes and votes once the provider submits; three Base Sepolia validators
  run it every 10 minutes on GitHub runners ([validators.yml](.github/workflows/validators.yml)).
  `@arl/sdk` gains `openVerifiedJob`, `getVerdict` and `finalizeJob`, and the app's Verified page
  shows the network's jobs, verdicts, validators, stake, disputes and slashing.
- Verified evaluator deployed on Base Sepolia (testnet): `ARLVerifiedEvaluator` at
  `0x6808F80Eb11538543d31cf4b50332B268dDd4d14` (source verified) with a 2-of-3 arbiter Safe at
  `0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f`; a first sample job was approved by a staked
  three-validator committee. The evaluator was added after the 17 October 2026 internal security
  audit; its own tests, fuzzing, invariants, Slither and Aderyn results are in the repository.
- Signed usage receipts for x402 `upto` calls: the provider signs an EIP-712 receipt of the
  authorization charged, the units, the price, the amount and a hash of the output; the
  facilitator settles only the amount a valid receipt states, and the payer checks it with
  `checkUsageReceipt` ([payments.md](docs/payments.md#usage-receipts)). Tested through the HTTP
  facilitator and on a Base Sepolia fork.

## 2026-10-17

- Launch prepared for the TGE, 2026-10-23 00:00 UTC: the mainnet fork rehearsal passes with the
  real signers; the contract run is published for the deploy screen; the pool batches are built
  from Chainlink prices by `launch-day-pools.sh` (retired after the launch)
  ([mainnet-runbook.md](docs/mainnet-runbook.md)).
- Pools at TGE: 5,000,000 ARL (2,000,000 Liquidity, 3,000,000 Public Launch) from 0.20 USD; the
  launchpad reserve is 1,500,000 ARL (owner decision).
- Telegram community bot live (@Arlprotocol_bot) with `/status`, `/launch` and link commands;
  uptime workflow every 10 minutes; "Live on Base Sepolia" badge in the site header.
- FAQ entry that tells ARL Protocol apart from other tokens using the ARL ticker.
- Verified evaluation of ERC-8183 jobs: `ARLVerifiedEvaluator`, a staked validator committee
  chosen by the client that acts as the job's evaluator, with a challenge window, disputes, an
  arbiter limited to disputed jobs, burn slashing and outcomes written to ERC-8004 reputation.
  Built and tested (unit, fuzz, invariant; 100% coverage)
  ([verifiable-execution.md](docs/verifiable-execution.md)).
- Verified evaluator: per-job vote and challenge windows, bond in the escrow token
  (max(budget / 10, floor)), provider approval of the committee, `accept` with a penalty for
  members that do not vote, and a Safe arbiter of at least 2-of-3 created by
  `CreateArbiterSafe` ([arbiter-safe.md](docs/arbiter-safe.md)). Tested on a Base Sepolia fork
  with a real Safe ruling and an allowlisted ERC-8004 read.
- Re-execution spec `arl-reexec/1` and the reference validator `packages/verifier`: canonical spec
  hash, inputs checked by hash and commit, a pinned container with no network, no capabilities and
  an unprivileged user, the result hash as deliverable, and on-chain accept and vote
  ([reexecution-spec.md](docs/reexecution-spec.md)).

## 2026-10-16

- Website: official channels (X @arlprotocol, Telegram t.me/arlcoin_community, team@arlcoin.io),
  structured data, web app manifest, `/.well-known/security.txt`, HSTS with subdomains, FAQ on
  testnet value, official channels and data deletion; background music removed.
- Documents state the Base Sepolia deployment everywhere; new
  [operator API security model](docs/operator-api.md) and [incident response](docs/incident-response.md).
- Repository links point to https://github.com/armanalabsai/arlcoin.io.

## 2026-10-11

- Base Sepolia ecosystem deployed and source-verified: staking, ERC-8183 jobs escrow, zero-knowledge
  verifier and anonymous-signal contract ([verification-evidence.md](docs/verification-evidence.md#explorer-verification-base-sepolia)).
- The ARL app on Base Sepolia at https://arlcoin.io/app/ with the testnet operator at
  https://app.arlcoin.io (faucet, poll joins, vote relay, x402 settlement).
- Mainnet signer addresses checked read-only on Base Mainnet ([mainnet-plan.md](docs/mainnet-plan.md)).

## 2026-10-04

- Base Sepolia deployment of 12 Safes, the ARL token, two vesting wallets and the treasury
  timelock, source-verified on Basescan, Blockscout and Sourcify.
