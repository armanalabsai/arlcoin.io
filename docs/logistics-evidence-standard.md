# ARL Logistics Evidence Standard, version 1 (draft)

ARL does not replace a logistics system or a logistics standard. It takes the events a company
already produces (GS1 EPCIS 2.0, IATA ONE Record, IATA Cargo-IMP and Cargo-XML status messages),
has the party that held the goods sign what it saw, and checks the chain. The result answers what a
dispute or a conditional payment turns on: who handed what to whom, in which state, and where it
changed.

Status: version 1 of the record format and the check are complete and tested
([examples/handover-proof](../examples/handover-proof)). Live connections to a company's own systems
are set up per pilot.

## Layers

| Layer          | What it holds                                                   | Where it comes from                             |
| -------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| Source events  | the company's own messages, unchanged                           | EPCIS 2.0, ONE Record, Cargo-IMP FSU, Cargo-XML |
| Mapping        | which source event is which step, signed by which party         | one JSON file per pilot (`standards/*-mapping`) |
| Handover event | step, record, party, time, observed state; one signature        | `arl-handover-proof/1`                          |
| Check          | order, signer, changes between parties, claim supported or not  | `check.mjs`, deterministic, no network          |
| Anchor         | hash of the record set and the check result, on Base (optional) | ARL validators                                  |

## Handover event

```json
{
  "step": "arrived",
  "record_id": "C-5001",
  "party_id": "ground-destination-1",
  "ts": 1797555600,
  "data": { "ref": "AWB-020-12345675", "pieces": 4, "weight_g": 182300, "condition": "ok" },
  "signature": "0x..."
}
```

- `data.ref`, `data.pieces` and `data.condition` (`ok` or `damaged`) are required; `weight_g`,
  `serial`, `meter` and `photo_sha256` are compared only where both steps carry them.
- The signature is EIP-191 `personal_sign` over the canonical JSON of the other five fields, by the
  key the party registered. An edited event no longer matches its signature and is dropped.
- A party key can live in the company's own wallet, HSM or signing service. ARL never holds it.

## Registry and profiles

The registry lists each party: id, role, signing address. A profile names the steps of one kind
of handover in order, the role that signs each, who may claim, and the weight tolerance. Built-in:
`air_cargo` (tendered, accepted, uplifted, arrived, received), `rental`, `insured_item`; a file
may carry its own profile (for example cold chain) without code changes.

## Source standards

| Standard                      | Read as                                                                                         | Module                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------- |
| GS1 EPCIS 2.0                 | `bizStep`, `disposition`, `readPoint`, `quantityList`, mass sensor reports                      | `standards/adapt.mjs`     |
| IATA ONE Record               | `LogisticsEvent` by event code; piece and weight paths set in the mapping                       | `standards/adapt.mjs`     |
| IATA Cargo-IMP FSU            | `RCS`, `MAN`, `DEP`, `ARR`, `RCF`, `DLV`, `DIS` lines: time, flight, port, T/K                  | `standards/cargo-imp.mjs` |
| CHAMP Cargospot Track & Trace | the `GET /airwaybill` answer for one air waybill: milestone code, airport, pieces, weight, time | `standards/adapt.mjs`     |
| IATA Cargo-XML XFSU           | planned: same fields as FSU from the XML status message                                         | next                      |
| W3C Verifiable Credentials    | planned: a party's role in the registry issued as a credential by its company                   | next                      |

## Check result

For each record: the last step reached, whether it is complete, events dropped and why, and the
findings: `pieces_changed`, `weight_changed`, `serial_changed`, `ref_changed`, `meter_went_back`,
`damage_noted`, `no_first_step`, `bad_event`, and `claim_supported` or `claim_contradicted` for a
loss, shortage or damage claim set against what was signed. Exit code 0 means no finding.

## Conditional settlement

A payment that waits on delivery reads the check result: released when the record is complete
with no finding, held when a finding names the two parties between which the state changed.
Late delivery against an agreed `deliver_by` holds it too. [`settle.mjs`](../examples/handover-proof/settle.mjs)
makes this decision; it moves no money. Settlement is optional and separate; the evidence stands on
its own.

## What a company needs

Its own systems as they are, a signing key per party, and a mapping file. No ARL token is needed to
produce or check records. Anchoring on Base and validator review, when used, can be paid in USDC
or ARL, as the company chooses.
