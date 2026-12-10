// Which addresses a validator may fetch from: never its own machine or network. A URL in a job
// is chosen by the job's client, so every host it names, and every host a redirect leads to, is
// resolved and refused when any of its addresses is private, loopback or link-local.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return PRIVATE_V4.some((r) => r.test(ip));
  const v6 = ip.toLowerCase();
  return (
    v6 === "::1" ||
    v6 === "::" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe80") ||
    v6.startsWith("::ffff:")
  );
}

/** The host's addresses when it resolves, and only to public ones; otherwise null. */
export async function publicAddresses(hostname: string): Promise<string[] | null> {
  const host = hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    return null;
  }
  return addresses.length > 0 && !addresses.some(privateAddress) ? addresses : null;
}

/** True when the host resolves, and only to public addresses. */
export async function publicHost(hostname: string): Promise<boolean> {
  return (await publicAddresses(hostname)) !== null;
}
