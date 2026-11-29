# Offers and coupons: every case, and what should happen

**Last Updated:** 2026-11-29
**Status:** decision document. Nothing has been built. Written for the FlashFits partners to decide on.
**Companion:** [coupons-and-offers.md](coupons-and-offers.md) is the engineering report — the bugs, the
engine internals, the code references. This file is the business view: the situations a real customer hits,
what happens today, and what I recommend.

---

## What is already decided

| | Decision |
|---|---|
| **Offer** | applies automatically when the basket qualifies. No code. |
| **Coupon** | the customer types or taps a code. |
| **One at a time** | only one discount applies. We show the best one; the customer may swap it for another. **⚠ under revision on 2026-11-29 — see "Stacking: two models" below** |
| **Maximum discount** | hard ceiling of **60% of the basket**, stored in `appConfig` so it changes without a release. |
| **Who pays** | a merchant's offer comes out of the merchant's share; a FlashFits offer comes out of the FlashFits commission. Never the other way round. |
| **Free delivery** | admin can grant delivery, return and waiting separately. Merchants get one "free delivery" switch that means all three. |

Everything below is what those six lines do **not** yet answer.

---

## Stacking: two models on the table (added 2026-11-29)

The "one at a time" row above was agreed first. Since then the other developer's
[`COUPON_AND_OFFER_SYSTEM_EXPLAINED.md`](../../COUPON_AND_OFFER_SYSTEM_EXPLAINED.md) §4 (dated 24 Nov) and a
later discussion point to a different rule. Both are recorded here until you decide; **neither is final.**

| | **Model A — one at a time** | **Model B — one per scope** |
|---|---|---|
| Money-off offers on one order | **1** | **1 FlashFits (admin) + 1 store (merchant)** |
| Same scope together (2 admin, or 2 merchant) | no | **no** |
| Different scopes together | no — the best one wins | **yes** |
| Delivery benefit | its own slot | its own slot |
| Total ceiling | 60% of the basket | 60% of the basket |
| Matches the other developer's document | no | **yes** |
| Matches what the engine mostly does today | no | **yes** (selection paths B and C) |

**Why Model B is attractive — and it is not just that it matches the code.** Your attribution rule is *"a store's
offer is deducted from the store's share, FlashFits' from FlashFits'."* Under Model A, when a store's ₹240 offer
beats FlashFits' ₹200 offer, FlashFits' campaign is silently **not used** and the customer never sees it. Under
Model B both apply and **each funder pays exactly its own offer** — the rule needs no special handling.

**What Model B reopens.**

1. **The stacking maths.** Admin 50% + store 40% on ₹1,000 is ₹900 off, 90%. The 60% ceiling stops that, but
   it raises two questions the "one at a time" model had made moot:
   - *Additive or sequential?* **Recommend additive, each computed on the original price.** Then a store's offer
     costs the store the same whether or not FlashFits is also running one. Sequential would make each funder's
     cost depend on the other's offer — the opposite of your attribution rule — and additive is what the engine
     already does.
   - *When the ceiling bites, whose offer is trimmed?* **Recommend pro-rata**: both offers scale down together,
     so each funder pays its proportional share of the trimmed total. (New question Q8.)
2. **Merchant "exclusive" matters again.** Under Model A it was nearly meaningless. Under Model B an exclusive
   store offer would knock out the FlashFits offer, so the case for removing it from the merchant form (Case 9)
   becomes **stronger**, not weaker.
3. **"Same scope never stacks" is not true in the engine today.** Verified 2026-11-29 by running the real
   `findBestOffers` on a ₹1,000 cart with two admin offers (one carrying free delivery) and one store offer, all
   flags at their defaults:

   ```
   [admin   ] ADMIN-A  flat ₹300                   -₹300
   [merchant] STORE-C  20% off (merchant)          -₹200
   [admin   ] ADMIN-B  flat ₹500 + free delivery   -₹500  + free delivery/return/waiting
   admin offers applied together: 2     raw ₹1000 -> customer pays ₹0 for the goods
   ```

   The other developer's document says this cannot happen. The cause is the free-delivery classification
   (S4 in [coupons-and-offers.md](coupons-and-offers.md) §9.5): an offer that carries free delivery is moved to
   the delivery pool and stacked **on top of** the discount contest. So **Model B is the right rule and the
   engine does not enforce it** — the same fix serves both models.

**Smallest change that makes Model B true:** classify an offer by whether it has a money discount (not by the
`freeDelivery` flag), keep one winner per scope, add the 60% ceiling from `appConfig`, and make "choose a
different offer" replace only the slot it belongs to (today it collapses everything — S2).

---

## The one fact that shapes all of this

**The basket is already split by store.** A cart with items from Store A and Store B is two groups on the
cart screen, two separate checkouts, and two separate orders — this is how the product works today, not a
proposal. `findBestOffers` is already called **once per store group**, with only that store's items.

So "one offer at a time" has an obvious unit: **one offer per store order.** A basket with three stores is
three orders, each getting its own single best offer. Everything below assumes that unit unless it says
otherwise.

**Case 5 is the exception worth arguing about**, because it means a FlashFits "₹200 off" can pay out three
times from one shopping trip.

---

## The money-off cases

### Case 1 — One store, one offer qualifies

> Basket: ₹1,200 from Nike Store. A FlashFits offer "₹200 off above ₹999" qualifies.

**Today:** applies automatically. ₹200 off, charged to the FlashFits commission. **Works correctly.**

**Recommendation:** no change. This is the baseline everything else is measured against.

---

### Case 2 — One store, a FlashFits offer *and* a store offer both qualify ⭐

> Basket: ₹1,200 from Nike Store.
> FlashFits: "₹200 off above ₹999" · Nike Store: "20% off at Nike" (= ₹240)

**Today:** **both apply, and they are added together** — ₹440 off. Each is calculated against the full
₹1,200. With two percentage offers this gets worse: a 50% and a 40% become 90% off, not 70%. Verified by
running the engine's own functions.

**With "one at a time":** the ₹240 store offer wins on value. The ₹200 FlashFits offer is shown underneath
as "also available".

| Option | Effect |
|---|---|
| **A. Highest rupee value wins** *(recommended)* | ₹240. Simple, honest, and what the customer would pick themselves |
| B. FlashFits offers always win | Protects campaigns, but can hand the customer a worse price |
| C. Cheapest for FlashFits wins | Picks the ₹240 store offer here because the merchant funds it. Profitable, but if it ever gives the customer less than the best available price it is the kind of thing that gets noticed |

**Recommendation: A, with `priority` as the tie-breaker** (see Case 14). When two offers are within a few
rupees, the strategic one should win — but value should never lose by a wide margin to a campaign flag.

---

### Case 3 — The customer deliberately picks the smaller offer ⭐

> We applied the ₹240 store offer. The customer taps the ₹200 FlashFits coupon instead.

Why would they? Because our "best" is only best for *this* basket — their ₹200 coupon may expire tomorrow,
or they may be saving the store offer for a bigger basket.

**Today:** their pick becomes the **only** thing applied — and they silently lose their free delivery too,
with no warning. (`selectOffer` wipes everything else.)

**Recommendation:**
- Their pick replaces **only the money-off offer**. Delivery benefits are untouched (Case 6).
- Show the cost plainly: **"You're saving ₹40 less — tap to switch back to NIKE20."**
- Never silently reinstate our choice. Their pick holds until the basket changes enough to invalidate it,
  and then we tell them.

---

### Case 4 — The customer types a coupon while an offer is already applied

> ₹240 store offer is applied. The customer enters `FLASH150`.

**Today:** entering a code clears the selection, and the coupon can then stack with an offer from the
*other* side — coupon + store offer together.

**Under Model A:** treat a coupon as **a competitor in the same single slot**, not an extra. The code
either beats the current offer or it does not:

- `FLASH150` (₹150) vs the ₹240 store offer → **"NIKE20 already saves you ₹90 more. Keep it?"** with the
  coupon offered as a swap.
- A ₹300 coupon → applies, replacing the store offer, and we say so.

This keeps one rule — *best single discount, customer may override* — instead of two rules that interact.
**This does change today's behaviour**, where a coupon can genuinely be added on top.

**Under Model B (one per scope):** a coupon is simply an offer *of its own scope*, so it competes **only inside
that scope**:

| What is applied | Customer enters | Result |
|---|---|---|
| store offer ₹240 | a **FlashFits** coupon ₹150 | **both apply** — different scopes. ₹390 off |
| store offer ₹240 | a **store** coupon ₹300 | the coupon replaces the store offer (same scope, higher) |
| store offer ₹240 | a **store** coupon ₹150 | *"NIKE20 already saves you ₹90 more. Keep it?"* |
| FlashFits offer ₹200 | a FlashFits coupon ₹150 | *"Keep the ₹200 offer?"* — same scope, one wins |

This is what the engine's coupon path (B) already does — a coupon plus the best offer from the *other* scope — so
**under Model B Case 4 needs no behaviour change**, only the swap prompts. The decision you described ("he said
that we can allow stacking if it is from different scopes") is this table.

---

### Case 5 — The basket spans three stores ⭐ (needs a decision)

> Basket: ₹1,000 Nike + ₹1,000 Adidas + ₹1,000 Puma. FlashFits runs "₹200 off above ₹999".

This becomes **three orders**. The offer qualifies in all three.

**Today:** ₹200 comes off each → **₹600 total from one shopping trip**, all charged to FlashFits commission.

| Option | Effect |
|---|---|
| **A. Once per order** *(current behaviour)* | ₹600 off. Generous, drives multi-store baskets, and the customer sees it as fair — three orders, three discounts |
| **B. Once per checkout** *(recommended)* | ₹200 off, applied to the largest qualifying order. Matches what the customer *thinks* they are getting from a single "₹200 off" banner |
| C. Once per order for store offers, once per checkout for FlashFits offers | Honest about who funds what: a store can only discount its own goods anyway, so per-order is natural there. Caps FlashFits exposure while keeping store offers working |

**Recommendation: C**, falling back to **B** if C is too subtle to explain. Option A is the current
behaviour and is the single largest uncontrolled cost in the offers system — a ₹500-off campaign across a
five-store basket pays out ₹2,500. **Nothing in the code limits this today.**

The usage limit does not save you either: usage is only recorded at order placement, so all three orders in
one checkout can consume a "once per customer" offer before any of them is counted (see
[coupons-and-offers.md §2 B4/B5](coupons-and-offers.md)).

---

### Case 6 — Free delivery versus money off ⭐ (the "scoped to what it targets" question)

> Basket: ₹1,200. Store offer "20% off" (₹240). FlashFits offer "Free delivery above ₹999" (worth ₹60).

Is free delivery a *competing offer* that the ₹240 knocks out, or does it sit in its **own slot**?

| Option | Effect |
|---|---|
| **A. Two slots: one money-off + one delivery benefit** *(recommended)* | Customer gets ₹240 **and** free delivery. Two different currencies — nobody expects picking a discount to cost them free shipping |
| B. Strictly one offer, full stop | The ₹240 wins and delivery is charged. Simplest rule, but it makes "free delivery" campaigns nearly worthless, since almost any discount out-values ₹60 |
| C. One slot, but delivery benefits ride along if the winning offer carries them | What the code half-does today, and the reason "₹500 off + free delivery" accidentally became stackable (§9 S4) |

**Recommendation: A.** "One at a time" should mean **one money-off offer at a time**. Delivery benefits are
a separate axis with their own single slot:

```
  Every order gets at most:
     1 money-off offer      (FlashFits or store — whichever is best, customer may swap)
   + 1 delivery benefit     (free delivery / free return / free waiting)
   + the 60% ceiling over the whole lot
```

This is two sentences, it covers every case in this document, and it is the rule I would build.

---

### Case 7 — The offer only covers part of the basket

> Basket: ₹1,200 = ₹800 of menswear + ₹400 of accessories. Offer: "20% off Men's Wear".

**Today:** correct — the discount is calculated on the ₹800 only, so ₹160.

**But:** if the offer *also* carries a minimum ("20% off menswear above ₹1,000"), the minimum is checked
against the **whole ₹1,200 basket**, not the ₹800 it will discount. The customer qualifies on goods the
offer does not apply to.

**Recommendation:** a minimum should be tested against **the same amount the discount is calculated on**.
Here, ₹800 — so this offer would not qualify. One line in the engine; it will make some currently-qualifying
baskets stop qualifying, which is the point.

---

### Case 8 — Try & Buy: the customer keeps one item out of three ⭐

> Basket: 3 items, ₹1,500. Offer "₹300 off above ₹999" applies. At the doorstep the customer keeps one
> ₹500 item and returns the other two.

This is the case unique to FlashFits and it is the most expensive one.

**Today:** the customer is charged ₹500 − ₹300 = **₹200** for a ₹500 item, and
[one of the four settlement paths](coupons-and-offers.md) still uses the original ₹300 against the kept
items, so the store and FlashFits absorb a discount earned on goods that came back.

**Recommendation:** when the trial ends, **re-run the offer against what was kept**:

- Kept ₹500 no longer meets the ₹999 minimum → **the offer falls away**, and the customer pays ₹500.
- Kept ₹1,100 → offer still qualifies, ₹300 comes off.
- A percentage offer recalculates against the kept value.

**Update 2026-11-29 — the rider path now caps the discount; it still does not recompute it.** The other
developer's `endTrialPhase` uses `Math.min(appliedOfferDiscount, acceptedSubtotal)`, so the discount can no longer
exceed what was kept. Run through the real billing function, a customer who keeps ₹500 of a ₹1,500 cart:

| Offer | The cap gives | Customer pays | Should pay |
|---|---|---|---|
| 20% off (₹300 on ₹1,500) | ₹300 | ₹200 | **₹400** — 20% of the ₹500 kept |
| Flat ₹300, minimum ₹999 | ₹300 | ₹200 | ₹500 — *if you confirm the minimum is re-tested* |

The percentage row is wrong under any decision about minimums; the second row waits on your confirmation as
agreed. Details: [review-2026-11-29-order-unification.md](review-2026-11-29-order-unification.md) R4.

The customer must be told this at the door, before they choose — **"Keeping only this item means the ₹300
offer no longer applies."** Finding that out on the final bill is how you get a dispute.

Three of the four settlement paths already recalculate. The rider-side one does not. That is bug B1 and it
is live.

---

## The authoring and policy cases

### Case 9 — A store wants its offer to be the only one ⭐ (your D4)

> Nike runs "20% off" and ticks **Exclusive** so nothing else applies.

**Today:** merchants have the same **Exclusive** and **Non-stackable** checkboxes as FlashFits admins, and
ticking Exclusive collapses the order to that offer alone — **suppressing a live FlashFits campaign** on any
basket containing their items, and killing free delivery too.

Under "one at a time" most of this stops mattering for money-off, since only one applies anyway. What
survives is whether a store may also block the **delivery benefit** in Case 6's second slot.

| Option | Effect |
|---|---|
| **A. Remove both checkboxes from the merchant form** *(recommended)* | A store offer competes on value and never suppresses anything. FlashFits keeps the controls. Fewer knobs on a form merchants already find confusing |
| B. Keep them, scoped to money-off only | A store can say "my offer or nothing" on the discount slot, but never touches free delivery |
| C. Keep as is | A store can switch off a FlashFits campaign |

**Recommendation: A.** With one-at-a-time, "exclusive" has almost no legitimate meaning for a merchant, and
every meaning it does have works against FlashFits.

---

### Case 10 — A store offer and a FlashFits offer on the same item, different funders

> ₹1,000 jacket. FlashFits: "₹200 off". Nike: "₹240 off". The ₹240 wins (Case 2).

**Today:** attribution is already correct in `orderSettlement.js` — a store-funded discount reduces the
store's payout, a FlashFits-funded one reduces FlashFits' commission. **This part works.**

Two leaks remain:
- The merchant's share of a discount is capped at their payout, and **the remainder quietly becomes a
  FlashFits cost** rather than being refused at authoring time.
- When both a store and a FlashFits free-delivery benefit exist, the code prefers the store's — so the store
  pays for delivery even when FlashFits was running the campaign.

**Recommendation:** refuse at authoring time what cannot be funded. A store offer that would take more than
the store's own margin should be rejected when it is created, not silently reassigned at settlement.

---

### Case 11 — Flash sale ends while the item sits in the basket

> "40% off for the next 2 hours". The customer adds to basket at 7:55pm and checks out at 8:05pm.

**Today:** the basket screen shows ₹400 off. At checkout the offer is re-evaluated, no longer qualifies, and
the customer pays the full price — **with no explanation.**

**Recommendation:** re-evaluating is right. Saying nothing is not. On checkout, if the applied offer changed,
**stop and show what changed** before taking payment. Same rule for a usage limit running out between basket
and payment.

---

### Case 12 — "First order only", and the customer checks out three stores at once

> New customer. "₹150 off your first order". Basket spans three stores.

**Today:** all three orders are first orders at the moment they are created, and usage is recorded after.
**All three get ₹150.** The limit is not enforced in the window that matters.

**Recommendation:** claim the offer **atomically, before the orders are created** — one counter increment,
first order wins. This is the same fix as B4/B5 and it is a correctness issue, not a policy one.

---

### Case 13 — Courier versus Try & Buy

> "Free delivery above ₹799" on a courier order.

**Today:** `applicableTo` (`try_and_buy` / `courier` / `both`) is respected, and merchant free-delivery is
deliberately blocked on courier orders — the merchant does not pay for courier shipping. **Works.**

**Recommendation:** no change, but say it on the form. A merchant setting "free delivery" today is not told
it will not apply to courier orders.

---

### Case 14 — Two offers worth almost the same ⭐ (priority)

> FlashFits runs a ₹200 festival campaign. A store offer happens to be worth ₹210.

**Today:** `priority` exists on the offer, is documented as *"higher = evaluated first"* — and **neither the
admin nor the merchant form lets anyone set it**, so every offer is 0 and it decides nothing.

**Recommendation:** keep the field, give it a real and narrow job:

> When two offers are within **10% of each other in value**, the higher `priority` wins. Outside that band,
> value always wins.

Then expose it on the admin form only (never the merchant form), with plain wording: *"Preferred — wins
against offers of similar value."* A campaign we are promoting should not lose to a ₹10 difference, and a
customer should never lose ₹100 to a campaign flag.

---

### Case 15 — The customer is shown a discount we cannot honour

> Any of: the 60% ceiling bites, the offer sold out, the basket changed, the trial changed what was kept.

**Recommendation, applying everywhere:** the number on the basket screen and the number charged come from
**one calculation, run server-side**. The app never computes its own total. When the server's answer changes
between screens, the change is **shown and acknowledged** before payment — never absorbed silently in either
direction.

---

### Case 16 — Who may grant which delivery benefit, and who pays for it ⭐

> **The rule:** FlashFits admins pick among **free delivery**, **free waiting** and **free return**
> individually. Merchants get **one switch** that means all three.

This does **not** conflict with Case 9. Case 9 is about whether a merchant can *suppress* other offers;
this is about what a merchant can *grant*. Together they are the cleaner pair — a merchant gets a simple
switch and no veto. But it conflicts with two other things.

**16.1 🔴 The admin's granularity does not exist in the engine today.**
[`offerEngine.js:323`](../../Backend/src/services/offerEngine.js#L323):

```js
const allowFreeReturn  = Boolean((offer.freeReturn  || offer.freeDelivery || offer.type === 'FREE_DELIVERY') && !isMerchantCourier);
const allowFreeWaiting = Boolean( offer.freeWaiting || offer.freeDelivery || offer.type === 'FREE_DELIVERY');
```

`freeDelivery` forces free return **and** free waiting — **for admin offers too**. An admin who wants "free
delivery, but we still charge for waiting" cannot express it: the checkboxes exist on the form and the
engine overrides them. The same expansion runs again on the final result
(`freeReturn: winningOffers.some(o => o.freeReturn || o.freeDelivery)`).

**Update 2026-11-29: it is now hardcoded in a third place.** The rider's `endTrialPhase` was changed to
`hasFreeWaiting = … appliedOffers.some(o => o.freeWaiting || o.freeDelivery || o.type === 'FREE_DELIVERY')`, so even
if the engine is fixed to keep the three flags separate, the rider endpoint will still waive the waiting charge for
any free-delivery offer. Fixing Case 16 means changing **both** lines in `offerEngine.js` **and** this one.

**The bundling the merchants want is currently hardcoded for everyone.** Making the rule real means the
expansion becomes **merchant-only**: a merchant's single switch expands to all three at the point the offer
is saved, and the engine then reads the three flags literally for everybody.

**16.2 🟠 With one delivery slot, the merchant ends up funding nearly all of them.**

If the slot is won on value, a merchant's bundle (delivery + return + waiting) out-values an admin's partial
benefit almost every time. So during a *FlashFits* delivery campaign, the merchant still pays. Settlement
already leans this way — [`orderSettlement.js:127`](../../Backend/src/helperFns/orderSettlement.js#L127)
picks the funder as `merchant || admin`, unconditionally preferring the merchant:

```js
const freeDeliveryOffer = freeDeliveryOffers.find(o => o.scope === "merchant")
                       || freeDeliveryOffers.find(o => o.scope === "admin");
```

**Recommendation:** the delivery slot is **not** won on value. **An admin delivery benefit takes the slot
whenever one is live, and FlashFits funds it.** A merchant's bundle applies only when FlashFits is not
running one. Otherwise your own campaigns quietly bill your merchants, which is the same principle as
"a FlashFits discount never comes out of the merchant's share".

**16.3 The trade the merchants are accepting.** One switch means a merchant cannot say "free delivery but
still charge waiting". If a customer keeps the rider waiting 20 minutes, the merchant absorbs it. That is
the cost of the simplification and it is worth telling merchants on the form, not discovering in a payout.

---

## What I would build, in order

Assuming the recommendations above:

1. **One pipeline.** Replace the three disagreeing selection paths with a single ordered one: qualify →
   rank by value → apply `priority` within 10% → one money-off + one delivery benefit → 60% ceiling.
   This alone fixes S1, S2 and S4.
2. **Atomic claim on usage limits** (Cases 5 and 12). Correctness, not policy.
3. **Kept-items recalculation on the rider settlement path** (Case 8, bug B1). Live money leak.
4. **Minimums tested against the discounted amount** (Case 7).
5. **`kind: OFFER | COUPON`** replacing the four contradictory flags, and the merchant form loses
   Exclusive / Non-stackable (Case 9).
6. **Customer-facing honesty**: the swap prompt in Case 3, the change prompt in Case 11, the keep/return
   warning in Case 8.

Steps 1–4 are behaviour behind the existing screens. Steps 5–6 change what people see and should be
scheduled together.

---

## The questions still open

| # | Question | Case | My answer |
|---|---|---|---|
| Q1 | Does a FlashFits offer pay out **once per store order** or **once per checkout**? | 5 | Once per checkout for FlashFits offers, once per order for store offers |
| Q2 | Is free delivery a **separate slot** from the money-off offer? | 6 | Yes — one money-off + one delivery benefit |
| Q3 | Does a coupon **compete with** the auto offer, or add to it? | 4 | Competes. One slot, best wins, customer may override |
| Q4 | May a merchant mark an offer **exclusive**? | 9 | No — remove both checkboxes |
| Q5 | Does `priority` decide within a **10% band**, or get dropped? | 14 | Keep it, 10% band, admin form only |
| Q6 | If a Try & Buy customer keeps too little to qualify, does the offer **fall away**? | 8 | Yes, and tell them at the door before they choose |
| Q7 | Does an **admin** delivery benefit take the slot over a merchant's, regardless of value? | 16 | Yes — otherwise FlashFits campaigns are funded by merchants |
| **Q0** | **Model A (one at a time) or Model B (one per scope)?** Everything below depends on this | stacking section | **B** — matches the other developer's document and your attribution rule; the engine needs the S4 fix either way |
| Q8 | *(Model B only)* When the 60% ceiling bites, whose offer is trimmed? | stacking section | Pro-rata — both scale down, each funder pays its share |
| Q9 | *(Model B only)* Additive on the original price, or sequential? | stacking section | Additive — keeps each funder's cost independent of the other offer |

### Where each case stands

| Case | Status |
|---|---|
| Delivery granularity — admin picks, merchant bundles (16) | **Decided.** Engine does not implement it yet (16.1) |
| 60% ceiling in `appConfig` | **Decided** |
| One money-off at a time, best shown, customer may swap | **Decided first — now being revisited against Model B** (see Q0) |
| Coupon competes rather than adds (4) | Leaning yes, **not final** |
| Try & Buy keeps re-test the offer (8) | Agreed in principle, **awaiting confirmation** |
| Everything else (Q1–Q7) | **Open** |

> This table and Q1–Q7 are the **only** live question list. `coupons-and-offers.md` §9.7 holds an older
> set, D1–D6, which is superseded and marked as such.
