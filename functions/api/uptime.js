// Cloudflare Pages Function: GET arlcoin.io/api/uptime. Reads the uptime log published by the
// Uptime workflow (release `uptime-log`) and answers with the share of runs that passed over the
// last 7, 30 and 90 days (apps/web/src/content/uptime.ts).
import { summarize } from "../../apps/web/src/content/uptime.ts";

const LOG_URL =
  "https://github.com/armanalabsai/arlcoin.io/releases/download/uptime-log/uptime-log.json";

export async function onRequestGet() {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "cache-control": "public, max-age=300",
  };
  let log = [];
  try {
    const res = await fetch(LOG_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (res.ok) log = await res.json();
  } catch {
    // An unreachable log answers as an empty one: the page then says no run is recorded yet.
  }
  const body = { schema: "arl-uptime/1", source: LOG_URL, ...summarize(log, Date.now()) };
  return new Response(`${JSON.stringify(body, null, 2)}\n`, { headers });
}
