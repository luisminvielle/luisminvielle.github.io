# Receipt lets you audit your ad attribution

This is a small reference version of the pattern I run at DraconicChart. I rewrote it for this page. The production code stays private. It runs on plain Node. Run the tests with `node --test` (Node 20+).

An ad platform can tell you a campaign brought 14 sales. It can't tell you which 14. This keeps the site's own receipt:

1. `updateReceipt` keeps two touches in a first-party cookie. The first touch records how the visitor found you. The code writes it once. The last touch records the latest campaign signal. A last-click report credits that touch.
2. `toPaymentMetadata` copies both touches into the payment and keeps each value under Mercado Pago's 500-character limit.
3. `fulfil` runs from the payment webhook. It is idempotent, so an order paid inside Instagram's in-app browser completes even if the success page never runs its script.
4. `reconcile` compares the platform's conversions with your own orders for each campaign. A gap then has a name.

All of it runs on first-party data.
