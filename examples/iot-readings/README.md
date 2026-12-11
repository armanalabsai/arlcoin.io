# Verified IoT readings

A data buyer, or an agent, pays a device network for sensor readings. Before the
payment is released, ARL validators check the delivered batch against the order:

| Check | Rejects |
| --- | --- |
| Signature | a reading not signed (EIP-191 `personal_sign`) by the key registered for its device, or changed after signing |
| Window | a reading outside the paid time window |
| Range | a value outside the device's physical range |
| Sequence | a replayed or duplicated reading (sequence numbers must go up per device) |
| Coverage | a device with fewer readings than ordered, or a silent gap longer than the limit |

Devices sign the canonical JSON of `{device_id, metric, seq, ts, value}` with an
Ethereum key, so any device or gateway that holds a Base wallet key can take
part, and the same key can sit in an on-chain device registry.

## Run it

```sh
node check.mjs order.json batch.json result.json
node --test check.test.mjs
```

`order.json` (version `arl-iot-order/1`) lists the paid window, the devices with
their address, metric and range, `min_readings` and `max_gap_seconds`.
`batch.json` holds the signed readings. `result.json` lists every rejected
reading with its reason and, per device, the valid readings and the largest gap.
The program exits 0 when the batch meets the order, 1 when it does not and 2 on
malformed input; a validator signs that result.

The tests sign readings with test keys and cover a complete batch, a foreign
key, a value changed after signing, a replay, a reading outside the window and
range, a device that went silent and a malformed order. Signature recovery is
shared with `examples/partners/fizzl-guard` and needs no packages.

`demo/` holds a signed example order and batch (three stations, one hour,
readings every five minutes), made with public test keys that must never hold
value. `node check.mjs demo/order.json demo/batch.json result.json` exits 0.
