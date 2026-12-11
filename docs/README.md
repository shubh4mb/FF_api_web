# FF_api_web documentation index

Docs mirror the code tree: `docs/<path>/README.md` documents `<path>/`.
**Update the doc in the same commit as the code** — see
[ecosystem/DOCUMENTATION-STANDARD.md](ecosystem/DOCUMENTATION-STANDARD.md).

## Start here

| | |
|---|---|
| [security-findings.md](security-findings.md) | **read first** — what is currently exposed |
| [../PRODUCT.md](../PRODUCT.md) | what FlashFits is, who uses it, the vocabulary |
| [../DESIGN.md](../DESIGN.md) | how this service is built, and §7 its known debt |
| [../AGENTS.md](../AGENTS.md) | rules for AI coding agents |
| [../VERIFY.md](../VERIFY.md) | what to do when you think a feature is finished |

## Cross-repo standards

| | |
|---|---|
| [ecosystem/README.md](ecosystem/README.md) | the five repos; IST, money, identity, the order lifecycle |
| [ecosystem/PRINCIPLES.md](ecosystem/PRINCIPLES.md) | the ten non-negotiables, naming, git hooks, the 3-strike rule |
| [ecosystem/TESTING.md](ecosystem/TESTING.md) | test stacks, what new work must ship with, the first tests to write |
| [ecosystem/VERIFY.md](ecosystem/VERIFY.md) | the post-build verification protocol and the full flow catalogue |
| [ecosystem/DOCUMENTATION-STANDARD.md](ecosystem/DOCUMENTATION-STANDARD.md) | what docs exist, where, and the AI-agent file convention |
| [ecosystem/AGENT-SKILLS.md](ecosystem/AGENT-SKILLS.md) | installed and rejected agent skills; what works in Antigravity |
| [design/README.md](design/README.md) | the screen design canvas: tokens, icons, every screen, the Christmas theme |

## Analysis reports

Awaiting decisions, except the numeric-size bug, which is fixed. Index: [reports/README.md](reports/README.md).

| | |
|---|---|
| [reports/merchant-consolidation.md](reports/merchant-consolidation.md) | one merchant app via Capacitor/PWA; store identity and signing |
| [reports/review-2026-11-29-order-unification.md](reports/review-2026-11-29-order-unification.md) | review of the order-unification change — **read before deploying it** |
| [plans/native-razorpay-courier-and-final-payment.md](plans/native-razorpay-courier-and-final-payment.md) | **next up:** move courier checkout and final payment onto the native SDK and the shared finalizer; test matrix; delete `RazorpayWebView` after |
| [plans/spruce-theme-in-the-app.md](plans/spruce-theme-in-the-app.md) | **next up:** bring the Spruce Christmas theme into the customer app via semantic colour and icon tokens |
| [plans/2026-12-11-product-and-ux-backlog.md](plans/2026-12-11-product-and-ux-backlog.md) | **backlog (2026-12-11):** 10 product/UX/platform items from device testing (JWT refresh, cart UX, gender onboarding, store schedules, 2×3 store grid/ranking, help modal, themed emails) |
| [reports/razorpay-upi-checkout.md](reports/razorpay-upi-checkout.md) | customer-app Razorpay / UPI analysis and recommendation |
| [reports/offer-use-cases.md](reports/offer-use-cases.md) | offers and coupons: every case, and what should happen (decision document) |
| [reports/coupons-and-offers.md](reports/coupons-and-offers.md) | coupon vs offer, 25 bugs, best-offer selection, discount attribution |
| [reports/earnings-and-payouts.md](reports/earnings-and-payouts.md) | merchant and rider earnings visibility and filters |
| [reports/server-driven-campaigns.md](reports/server-driven-campaigns.md) | campaigns from the admin panel without a release |
| [reports/push-broadcast.md](reports/push-broadcast.md) | broadcasts and event notifications |
| [reports/numeric-size-variants-bug.md](reports/numeric-size-variants-bug.md) | numeric size variants blocked on the merchant **web** app (**fixed** 2026-11-22, §8) |

## Code map

| Path | What | Doc |
|---|---|---|
| `Backend/` | the API service | [backend/README.md](backend/README.md) |
| `Backend/src/models/` | 43 mongoose models | [backend/src/models/README.md](backend/src/models/README.md) |
| `Backend/src/routes/` | HTTP route wiring | [backend/src/routes/README.md](backend/src/routes/README.md) |
| `Backend/src/controllers/` | per-role request handlers | [backend/src/controllers/README.md](backend/src/controllers/README.md) |
| `Backend/src/services/` | cross-cutting services | [backend/src/services/README.md](backend/src/services/README.md) |
| `Backend/src/helperFns/` | **the business logic** | [backend/src/helperFns/README.md](backend/src/helperFns/README.md) |
| `Backend/src/sockets/` | Socket.IO handlers | [backend/src/sockets/README.md](backend/src/sockets/README.md) |
| `Backend/src/middleware/` | auth, errors, uploads | [backend/src/middleware/README.md](backend/src/middleware/README.md) |
| `Backend/src/cron/` | scheduled jobs | [backend/src/cron/README.md](backend/src/cron/README.md) |
| `Backend/src/config/` | db, redis, socket, cors, payments, media | [backend/src/config/README.md](backend/src/config/README.md) |
| `Backend/src/utils/` | response/error shapes, PDFs, adapters | [backend/src/utils/README.md](backend/src/utils/README.md) |
| `website/FFmanagement/` | the admin panel | [website/README.md](website/README.md) |

## Operational

| | |
|---|---|
| [runbook.md](runbook.md) | running and operating the service |
| [PRIVACY_POLICY.md](PRIVACY_POLICY.md), [PUBLIC_POLICY_OVERVIEW.md](PUBLIC_POLICY_OVERVIEW.md) | published policy documents |
| [model-selection-playbook.md](model-selection-playbook.md), [token-optimization-guide.md](token-optimization-guide.md) | AI/agent workflow guides |
| [KNOWN-ISSUES.md](KNOWN-ISSUES.md) | problems that resisted three fix attempts |
