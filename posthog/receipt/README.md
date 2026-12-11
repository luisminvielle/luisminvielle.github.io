# receipt: ad attribution you can audit

A small reference version of the pattern I run at DraconicChart. I rewrote it for this page, so it is not the production code. It has no dependencies. Run the tests with `node --test` (Node 20+).

An ad platform can tell you a campaign brought 14 sales. It can't tell you which 14. This keeps the site's own receipt:

1. `updateReceipt` keeps two touches in a first-party cookie. The first touch is the one that discovered you and is never overwritten. The last touch is the latest one with a campaign signal, which is what a last-click report credits.
2. `toPaymentMetadata` copies both touches into the payment and keeps each value under Mercado Pago's 500-character limit.
3. `fulfil` runs from the payment webhook. It is idempotent, so an order paid inside Instagram's in-app browser completes even if the success page never runs its script.
4. `reconcile` puts the platform's conversions next to your own orders, campaign by campaign. A gap then has a name.

No third-party pixel is needed for any of it.
