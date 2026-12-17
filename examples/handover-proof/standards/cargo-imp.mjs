// A reader for IATA Cargo-IMP FSU (freight status update) messages, the text messages airlines and
// handlers exchange per air waybill: RCS (received from shipper), MAN, DEP, ARR, RCF (received from
// flight), NFD, DLV (delivered), DIS (discrepancy). Node only, no packages.
//
// It is tolerant on purpose: carriers order the optional fields of a status line differently, so
// each line is read for what it holds, not by position:
//   - the status code (the first three letters),
//   - a day and month (17DEC) with an optional time (1800), in the year the caller gives,
//   - pieces and weight (T4K182.4: total 4 pieces, 182.4 kg; P2K90.0: part shipment),
//   - a flight (TK1721) and airports (IST, or ISTFRA as origin and destination).
// Anything it cannot read is reported per line, never guessed.
const MONTHS = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC";
const AWB = /^(\d{3})-(\d{8})([A-Z]{3})([A-Z]{3})?\/?([TP])?(\d+)?K?([\d.]+)?/;
const QTY = /^([TP])(\d+)K([\d.]+)$/;
const DAY = /^(\d{2})([A-Z]{3})(\d{4})?$/;
const FLIGHT = /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/;
const PORT = /^[A-Z]{3}$|^[A-Z]{6}$/;

function timeOf(token, year) {
  const m = DAY.exec(token);
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[2]) / 3;
  if (month < 0 || !Number.isInteger(month)) return undefined;
  const hh = m[3] ? Number(m[3].slice(0, 2)) : 0;
  const mm = m[3] ? Number(m[3].slice(2)) : 0;
  return Math.floor(Date.UTC(year, month, Number(m[1]), hh, mm) / 1000);
}

/** The status lines of one FSU message, in order, with the AWB they belong to. */
export function parseFsu(text, year) {
  if (!Number.isInteger(year)) throw new Error("parseFsu needs the year of the messages");
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!/^FSU\/\d+$/.test(lines[0] ?? "")) throw new Error("not an FSU message");
  const head = AWB.exec(lines[1] ?? "");
  if (!head) throw new Error("FSU without an air waybill line");
  const awb = `${head[1]}-${head[2]}`;
  const events = [];
  const unread = [];
  for (const [i, line] of lines.slice(2).entries()) {
    const [code, ...fields] = line.split("/");
    if (!/^[A-Z]{3}$/.test(code)) {
      unread.push({ line: i + 3, text: line, reason: "no status code" });
      continue;
    }
    const e = { code, awb, airport: undefined, flight: undefined, ts: undefined };
    for (const f of fields) {
      const q = QTY.exec(f);
      if (q) {
        e.pieces = Number(q[2]);
        e.weight_g = Math.round(Number(q[3]) * 1000);
        e.part = q[1] === "P";
      } else if (DAY.test(f) && e.ts === undefined) {
        e.ts = timeOf(f, year);
      } else if (FLIGHT.test(f) && !PORT.test(f) && e.flight === undefined) {
        e.flight = f;
      } else if (PORT.test(f) && e.airport === undefined) {
        e.airport = f.slice(0, 3);
      }
    }
    e.damaged = code === "DIS" || fields.some((f) => /^(DMG|DFLD|MSCA)$/.test(f));
    if (e.ts === undefined) {
      unread.push({ line: i + 3, text: line, reason: "no date" });
      continue;
    }
    events.push(e);
  }
  return { awb, events, unread };
}
