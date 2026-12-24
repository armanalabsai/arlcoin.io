# AfterShip Tracking to order proof

AfterShip Tracking follows a parcel across carriers and sends a webhook each time its status
changes. `tracking.mjs` turns the update that says the parcel was delivered into the `delivered`
event of the [order proof record](../../README.md), so a "never arrived" claim on that order is
checked against it. One connector covers every carrier the tracking account follows.

| AfterShip sends                              | Order proof event | Added by the party that measured it     |
| -------------------------------------------- | ----------------- | --------------------------------------- |
| `tracking_update` webhook, tag `Delivered`   | `delivered`       | the weight, when the carrier sent none  |
| any other tag                                | nothing           |                                         |

The tracking's `order_id` is the order id of the record; pass `order_id` yourself when the
tracking names no order, or when the record is one line of a larger order. The weight is the
carrier's `shipment_weight`, turned into whole grams. The time is the webhook's own `ts` (UTC),
because the carrier's delivery time comes without a time zone.

## Use it

```js
import { delivered, signEvent, verifyTrackingSignature } from "./tracking.mjs";

if (!verifyTrackingSignature(rawBody, webhookSecret, request.headers["aftership-hmac-sha256"])) return 401;
const event = delivered(JSON.parse(rawBody));
if (event) events.push(signEvent(event, "tracking-1", trackingSign));
```

```sh
node --test tracking.test.mjs
```

The tests build webhook bodies with the fields AfterShip documents, sign them with public test
keys that must never hold value, and run the unchanged check: a delivered parcel completes the
record, and a not-received claim after it is contradicted.

## Who signs what

The event is the statement of whoever runs the tracking: that the carrier reported the delivery.
It is signed with a key of its own and listed in the registry under the carrier role; it is not
the carrier's own signature. A carrier that signs its deliveries itself needs no connector.

## What it does not do

It does not call AfterShip, and it holds no key and no webhook secret. When the carrier reported
no weight there is no event until the weight is passed in; nothing is guessed.
