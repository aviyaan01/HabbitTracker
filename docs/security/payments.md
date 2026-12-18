# Payment, Webhook & Promo Code Security Model

## 1. Server-Authoritative Pricing & Order Persistence (`V3`)
- All product/plan prices live solely in server catalogs (`PLAN_CATALOG`, `CHALLENGE_PACKS`) using **integer minor units (cents)**.
- `POST /api/payments/create-order` validates inputs with `CreateOrderInputSchema.strict()` — any client-supplied price, amount, currency, or quantity field fails with HTTP `400`.
- Orders are generated with `ord_<UUIDv4>` and persisted in `_orders` (`dbAdapter.createPaymentOrder`), recording `{ orderId, username, itemId, itemType, amountCents, currency, couponCode, status }`.

## 2. Cryptographic Webhook Verification & Binding (`A2-07`)
- `POST /api/payments/webhook` verifies HMAC-SHA256 signatures against raw HTTP body bytes (`req.rawBody`) using constant-time `crypto.timingSafeEqual`, enforcing a 300-second timestamp window to reject replay attacks.
- When `data.orderId` is provided, the webhook handler verifies:
  1. Stored order exists (`404 ORDER_NOT_FOUND` otherwise)
  2. Order owner matches webhook `username` (`400 ORDER_USER_MISMATCH`)
  3. Order item matches webhook `planId`/`challengeId` (`400 ORDER_ITEM_MISMATCH`)
  4. Currency matches authoritative order currency (`400 CURRENCY_MISMATCH`)
  5. Integer `amountCents` exactly matches `order.amountCents` (`400 AMOUNT_MISMATCH`)
- Deduplication (`_webhook_events`) uses atomic `dbAdapter.claimWebhookEvent` (Firestore transaction / local mutex) so concurrent deliveries activate entitlements at most once.
- Refund and chargeback events (`charge.refunded`, `payment.refunded`, `charge.dispute.created`) revoke paid plan tiers and challenge entitlements atomically.

## 3. Transactional Coupon & Promo Code Rules (`V4`)
- `dbAdapter.createCoupon` / `dbAdapter.redeemCoupon` store coupons in `_coupons/{CODE}` and per-user redemptions in `_coupons/{CODE}/redemptions/{username}`.
- Redemptions execute inside Firestore `runTransaction` (or local async lock queue) enforcing `active`, `expiresAt`, `maxGlobalUses`, and `maxPerUser` atomically under concurrent requests.
- Integer math only (`Number.isSafeInteger` cents bounds, percentage floored to integer cents) prevents float rounding exploits and negative-balance attacks.
