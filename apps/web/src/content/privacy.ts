// Hides the private details a document usually carries before its text goes to the public proof
// page: e-mail addresses, phone numbers, bank account and card numbers and long ID numbers. Money
// amounts, percentages, dates and short numbers stay, since those are what the check reads.

export const HIDDEN = "[•••]";

const PATTERNS: RegExp[] = [
  // E-mail addresses.
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // International bank account numbers: two letters, two digits, then groups of letters and digits.
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
  // Card numbers: four groups of four digits (13 to 19 digits), with or without spaces or dashes.
  /\b\d{4}(?:[ -]?\d{4}){2}[ -]?\d{1,7}\b/g,
  // Phone numbers that start with + or a leading 0.
  /(?:\+\d{1,3}[\s-]?|\b0)\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/g,
  // Any other run of nine or more digits that is not part of a decimal amount.
  /(?<![\d.,])\d{9,}(?![.,]?\d)/g,
];

/** The text with private details replaced by HIDDEN, and how many were hidden. */
export function hidePrivate(text: string): { text: string; hidden: number } {
  let hidden = 0;
  let out = text;
  for (const p of PATTERNS) {
    out = out.replace(p, () => {
      hidden++;
      return HIDDEN;
    });
  }
  return { text: out, hidden };
}
