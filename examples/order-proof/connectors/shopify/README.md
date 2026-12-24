# Shopify to order proof

A Shopify store already sends a webhook when an order is placed and when it is fulfilled.
`shopify.mjs` turns those webhooks into the `order` and `shipped` events of the
[order proof record](../../README.md), signed by the shop. With the carrier's delivery and, for a
return, the events of a returns connector ([Loop](../loop), [AfterShip](../aftership)), the same
check answers whether a "never arrived" claim holds and whether the parcel that came back is the
one that was sent.

| Shopify sends                     | Order proof event | Added by the shop                            |
| --------------------------------- | ----------------- | -------------------------------------------- |
| `orders/create` webhook           | `order`           | the return window in days                    |
| `fulfillments/create` webhook     | `shipped`         | serial number, measured weight, packing photo hash |

The Shopify order id is the order id of the record, so a return that Loop or AfterShip reports
for the same order lands in the same record. A record holds one product: an order of several
shipped lines becomes one record per line, with the id `<order id>-<line item id>`. Lines that
do not ship (`requires_shipping: false`) are left out. Prices are written as integers of the
currency's smallest unit (`"124.50"` USD is `"12450"`), converted exactly and never rounded.

## Use it

```js
import { orderEvents, shipped, signEvent, verifyShopifyHmac } from "./shopify.mjs";

if (!verifyShopifyHmac(rawBody, clientSecret, request.headers["x-shopify-hmac-sha256"])) return 401;
const payload = JSON.parse(rawBody);
const topic = request.headers["x-shopify-topic"];
if (topic === "orders/create") {
  for (const e of orderEvents(payload, { return_days: 14 })) events.push(signEvent(e, "shop-1", shopSign));
}
if (topic === "fulfillments/create") {
  events.push(signEvent(shipped(payload, packedAtTheBench), "shop-1", shopSign));
}
```

```sh
node --test shopify.test.mjs
```

The tests build webhook bodies with the fields Shopify documents, sign them with public test
keys that must never hold value, and run the unchanged check.

## Who signs what

The shop signs the order and the shipment: they are its own statements. The delivery is the
carrier's, signed with the carrier's key. Shopify's `shipment_status` is the shop's copy of what
the carrier reported, not the carrier's signature, so this file does not turn it into a
`delivered` event.

## What it does not do

It does not call Shopify, and it holds no key and no client secret. Shopify does not send a
return window, a serial number, a measured weight or a photo, so the shop passes them; without
them there is no event, and nothing is guessed. An id above 2^53 does not survive `JSON.parse`
as a number: the functions refuse it and ask for the id as a string.
