# WooCommerce to order proof

A WooCommerce store sends a webhook when an order is created. `woocommerce.mjs` turns it into
the `order` event of the [order proof record](../../README.md) and builds the `shipped` event
from what the shop recorded at packing, both signed by the shop. With the carrier's delivery
and, for a return, the events of a returns connector ([Loop](../loop),
[AfterShip](../aftership)), the same check answers whether a "never arrived" claim holds and
whether the parcel that came back is the one that was sent.

| WooCommerce sends         | Order proof event | Added by the shop                                         |
| ------------------------- | ----------------- | --------------------------------------------------------- |
| `order.created` webhook   | `order`           | the return window in days                                 |
| nothing                   | `shipped`         | tracking number, serial number, measured weight, photo hash |

The store's order id is the order id of the record. A record holds one product: an order of
several lines becomes one record per line, with the id `<order id>-<line item id>`. Prices are
written as integers of the currency's smallest unit, converted exactly. WooCommerce computes a
line's unit price after discounts, which can carry more decimals than the currency has; such a
line is refused until the shop gives its unit price (`unit_price: { <line id>: "16.67" }`).

## Use it

```js
import { orderEvents, shipped, signEvent, verifyWooSignature } from "./woocommerce.mjs";

if (!verifyWooSignature(rawBody, webhookSecret, request.headers["x-wc-webhook-signature"])) return 401;
if (request.headers["x-wc-webhook-topic"] === "order.created") {
  for (const e of orderEvents(JSON.parse(rawBody), { return_days: 14 })) {
    events.push(signEvent(e, "shop-1", shopSign));
  }
}
// When the parcel is packed:
events.push(signEvent(shipped(orderId, Date.now() / 1000 | 0, packedAtTheBench), "shop-1", shopSign));
```

```sh
node --test woocommerce.test.mjs
```

## Who signs what

The shop signs the order and the shipment. The delivery is the carrier's, signed with the
carrier's key.

## What it does not do

It does not call the store, and it holds no key and no webhook secret. Set a secret of your own
on the webhook; do not rely on the default. WooCommerce core has no tracking number: a shipment
tracking plugin's fields differ from plugin to plugin, so the shop passes the tracking number
itself.
