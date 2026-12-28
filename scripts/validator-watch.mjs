// Watches the validators named in VALIDATORS from outside the machines they run on: each must be
// online (GET /api/v1/validators/online) and hold gas on Base. A finding fails the run, so GitHub
// notifies the owner; with TELEGRAM_ALERT_BOT_TOKEN and TELEGRAM_ALERT_CHAT_ID set, the findings
// are also sent to that Telegram chat. Nothing is signed or sent on chain.
//
//   VALIDATORS="0x... 0x..." node scripts/validator-watch.mjs
/* global fetch, AbortSignal */
import process from "node:process";
import { pathToFileURL } from "node:url";

const say = (line) => process.stdout.write(`${line}\n`);

const WEI = 10n ** 18n;

/** An amount of wei as ETH, without trailing zeros. */
function eth(wei) {
  const whole = wei / WEI;
  const rest = (wei % WEI).toString().padStart(18, "0").replace(/0+$/, "");
  return rest === "" ? whole.toString() : `${whole.toString()}.${rest}`;
}

/**
 * What is wrong with the watched validators, one line each; empty when nothing is.
 * `online` is the `validators` list of /api/v1/validators/online, `balances` maps a lower-case
 * address to its wei. A balance that is missing is a finding: an unread balance is not a pass.
 */
export function findings({ watched, online, balances, now, windowSeconds, minWei }) {
  const lastSeen = new Map(online.map((v) => [v.validator.toLowerCase(), v.lastSeen]));
  const out = [];
  for (const validator of watched) {
    const key = validator.toLowerCase();
    const at = lastSeen.get(key);
    if (at === undefined) {
      out.push(`${validator} is offline`);
    } else if (now - at > windowSeconds) {
      out.push(
        `${validator} is offline: last seen ${String(Math.round((now - at) / 60))} minutes ago`,
      );
    }
    const wei = balances.get(key);
    if (wei === undefined) {
      out.push(`${validator}: the gas balance could not be read`);
    } else if (wei < minWei) {
      out.push(`${validator} has ${eth(wei)} ETH for gas, under ${eth(minWei)}`);
    }
  }
  return out;
}

async function json(url, init) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${url} answered ${String(r.status)}`);
  return r.json();
}

/** The balance of each address, from the first RPC endpoint that answers for it. */
async function readBalances(rpcs, addresses) {
  const balances = new Map();
  for (const address of addresses) {
    for (const rpc of rpcs) {
      try {
        const body = {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getBalance",
          params: [address, "latest"],
        };
        const r = await json(rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (typeof r.result !== "string" || !/^0x[0-9a-f]+$/i.test(r.result)) continue;
        balances.set(address.toLowerCase(), BigInt(r.result));
        break;
      } catch {
        // The next endpoint is asked.
      }
    }
  }
  return balances;
}

async function main() {
  const watched = (process.env.VALIDATORS ?? "").split(/[\s,]+/).filter(Boolean);
  for (const a of watched) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(a))
      throw new Error(`VALIDATORS holds "${a}", which is not an address`);
  }
  if (watched.length === 0) {
    say("VALIDATORS is empty; nothing to watch.");
    return;
  }
  const api = process.env.ARL_API ?? "https://arlcoin.io";
  const rpcs = (
    process.env.RPC ?? "https://mainnet.base.org,https://base-rpc.publicnode.com"
  ).split(",");
  const minWei = BigInt(process.env.MIN_GAS_WEI ?? "300000000000000");
  const answer = await json(`${api}/api/v1/validators/online`, {
    headers: { "user-agent": "arl-validator-watch" },
  });
  const found = findings({
    watched,
    online: answer.validators,
    balances: await readBalances(rpcs, watched),
    now: answer.now,
    windowSeconds: answer.windowSeconds,
    minWei,
  });
  if (found.length === 0) {
    say(`ok: ${String(watched.length)} validators online and funded`);
    return;
  }
  for (const line of found) say(`::error::${line}`);
  const token = process.env.TELEGRAM_ALERT_BOT_TOKEN;
  const chat = process.env.TELEGRAM_ALERT_CHAT_ID;
  if (token && chat) {
    try {
      await json(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: `ARL validator watch\n${found.join("\n")}` }),
      });
    } catch {
      // The address carries the token, so the error is not printed.
      say("::warning::the Telegram alert could not be sent");
    }
  }
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
