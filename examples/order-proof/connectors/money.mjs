// A decimal amount as an integer of the currency's smallest unit, exactly: the order proof
// record holds prices as integers. Node only, no packages.

/** Currencies whose smallest unit is not a hundredth (ISO 4217). */
const DECIMALS = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
};

/**
 * `amount` ("89.99", or a number as some shops send it) in the smallest unit of `currency`, as
 * a string of digits. Throws on anything that is not a plain non-negative decimal, and on an
 * amount with more decimals than the currency has: nothing is rounded.
 */
export function minorUnits(amount, currency) {
  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency)) {
    throw new Error("currency is not a three-letter code");
  }
  const text = typeof amount === "number" ? String(amount) : amount;
  const m = typeof text === "string" ? /^([0-9]{1,24})(?:\.([0-9]{1,6}))?$/.exec(text) : null;
  if (!m) throw new Error(`${String(amount)} is not an amount`);
  const places = DECIMALS[currency.toUpperCase()] ?? 2;
  const fraction = (m[2] ?? "").replace(/0+$/, "");
  if (fraction.length > places) {
    throw new Error(`${text} has more decimals than ${currency.toUpperCase()} has`);
  }
  return String(BigInt(m[1] + fraction.padEnd(places, "0")));
}
