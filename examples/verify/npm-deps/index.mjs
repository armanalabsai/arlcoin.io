import ms from "ms";

/** How long a job may run, in seconds, from text such as "5m". */
export function limitSeconds(text) {
  const value = ms(text);
  if (typeof value !== "number") throw new Error(`not a duration: ${text}`);
  return value / 1000;
}
