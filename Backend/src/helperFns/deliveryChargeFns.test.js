import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateDeliveryCharge } from "./deliveryChargeFns.js";

describe("calculateDeliveryCharge", () => {
  it("treats distance below 1 km as 1 km for both delivery and return charges", async () => {
    const coords = [76.289138, 10.007182];
    const res = await calculateDeliveryCharge({
      userCoords: coords,
      merchantCoords: coords,
      deliveryPerKmRate: 12,
      returnPerKmRate: 7,
      waitingCharge: 10,
    });
    assert.equal(res.roadDistanceKm, 0);
    assert.equal(res.deliveryCharge, 22);
    assert.equal(res.returnCharge, 7);
  });

  it("scales delivery and return charges by road/haversine distance beyond 1 km", async () => {
    // ~2.2 km apart
    const res = await calculateDeliveryCharge({
      userCoords: [76.289138, 10.027182],
      merchantCoords: [76.289138, 10.007182],
      deliveryPerKmRate: 12,
      returnPerKmRate: 7,
      waitingCharge: 10,
      maxServiceableRadius: 0, // force deterministic haversine fallback without network call
    });
    assert.ok(res.roadDistanceKm > 2);
    assert.equal(res.deliveryCharge, Math.ceil(res.roadDistanceKm * 12 + 10));
    assert.equal(res.returnCharge, Math.ceil(res.roadDistanceKm * 7));
  });
});
