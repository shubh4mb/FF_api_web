import { describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  buildCustomerInvoiceData,
  createOrderInvoicePDF,
  handleOrderInvoiceDownload,
} from "./invoiceHelper.js";

describe("invoiceHelper", () => {
  it("builds Try & Buy invoice data including only kept/non-triable items", () => {
    const orderId = new mongoose.Types.ObjectId();
    const order = {
      _id: orderId,
      createdAt: new Date("2026-12-03T08:00:00.000Z"),
      trialPhaseEnd: new Date("2026-12-03T08:30:00.000Z"),
      paymentStatus: "paid",
      paymentMethod: "online",
      razorpayPaymentId: "pay_test_123",
      fulfillmentSource: "merchant",
      merchantDetails: { name: "SB Fashion" },
      deliveryLocation: {
        name: "Aarav",
        phone: "9876543210",
        addressLine1: "12 MG Road",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560001",
      },
      items: [
        { name: "Denim Jacket", size: "M", quantity: 1, price: 1499, tryStatus: "accepted", status: "available" },
        { name: "Cotton Tee", size: "L", quantity: 2, price: 499, tryStatus: "returned", status: "available" },
        { name: "Belt", size: "Free", quantity: 1, price: 299, tryStatus: "not-triable", status: "available" },
        { name: "Cap", size: "Free", quantity: 1, price: 199, tryStatus: "accepted", status: "out_of_stock" },
      ],
      deliveryCharge: 40,
      returnCharge: 20,
      overtimePenalty: 10,
      couponCode: "SAVE100",
      finalBilling: {
        baseAmount: 1798,
        deliveryCharge: 40,
        deliveryTip: 20,
        gst: 0,
        serviceGST: 0,
        discount: 100,
        totalPayable: 1788,
      },
    };

    const invoice = buildCustomerInvoiceData(order, {
      name: "Aarav Sharma",
      email: "aarav@example.com",
    });

    assert.equal(invoice.orderType, "Try & Buy");
    assert.equal(invoice.paymentStatus, "PAID");
    assert.equal(invoice.items.length, 2);
    assert.deepEqual(
      invoice.items.map((i) => i.name),
      ["Denim Jacket", "Belt"]
    );
    assert.equal(invoice.summary.itemsSubtotal, 1798);
    assert.equal(invoice.summary.returnCharge, 20);
    assert.equal(invoice.summary.overtimePenalty, 10);
    assert.equal(invoice.summary.deliveryTip, 20);
    assert.equal(invoice.summary.discount, 100);
    assert.equal(invoice.summary.totalPayable, 1788);
    assert.equal(invoice.customer.email, "aarav@example.com");
  });

  it("handles Try & Buy invoice when all items are returned", () => {
    const order = {
      _id: new mongoose.Types.ObjectId(),
      paymentStatus: "paid",
      paymentMethod: "cod",
      items: [
        { name: "Kurta", size: "M", quantity: 1, price: 999, tryStatus: "returned", status: "available" },
      ],
      deliveryCharge: 35,
      returnCharge: 25,
      finalBilling: {
        baseAmount: 0,
        deliveryCharge: 35,
        deliveryTip: 0,
        discount: 0,
        totalPayable: 60,
      },
    };

    const invoice = buildCustomerInvoiceData(order);
    assert.equal(invoice.items.length, 0);
    assert.equal(invoice.summary.returnCharge, 25);
    assert.equal(invoice.summary.totalPayable, 60);
    assert.equal(invoice.paymentMethod, "Cash / UPI on Delivery");
  });

  it("builds Courier order invoice data and generates a valid PDF buffer", async () => {
    const courierOrder = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date("2026-12-03T09:00:00.000Z"),
      paymentStatus: "paid",
      paymentMethod: "online",
      razorpayPaymentId: "pay_courier_999",
      fulfillmentSource: "warehouse",
      warehouseDetails: { name: "FlashFits Indiranagar Hub" },
      deliveryLocation: {
        name: "Priya",
        phone: "9999988888",
        addressLine1: "45 100ft Road",
        city: "Bengaluru",
        pincode: "560038",
      },
      items: [
        { name: "Sneakers", size: "UK 8", quantity: 1, price: 2499 },
      ],
      totalAmount: 2499,
      deliveryCharge: 0,
      deliveryTip: 0,
      gst: 0,
      serviceGST: 0,
      discount: 200,
      totalPayable: 2299,
    };

    const { invoiceData, pdfBuffer } = await createOrderInvoicePDF(
      courierOrder,
      { name: "Priya Nair", email: "priya@example.com" },
      { orderType: "courier" }
    );

    assert.equal(invoiceData.orderType, "Courier");
    assert.equal(invoiceData.sellerName, "FlashFits Indiranagar Hub");
    assert.equal(invoiceData.summary.totalPayable, 2299);
    assert.ok(Buffer.isBuffer(pdfBuffer));
    assert.ok(pdfBuffer.length > 500);
    assert.equal(pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  });

  it("handleOrderInvoiceDownload fails closed on unauthorized, invalid ID, not found, and unpaid orders", async () => {
    const makeRes = () => {
      const out = { statusCode: 200, body: null, headers: {} };
      return {
        out,
        status(code) {
          out.statusCode = code;
          return this;
        },
        json(payload) {
          out.body = payload;
          return this;
        },
        setHeader(k, v) {
          out.headers[k] = v;
        },
        send(buf) {
          out.body = buf;
          return this;
        },
      };
    };

    // 1. Missing userId -> 401
    const r1 = makeRes();
    await handleOrderInvoiceDownload({ Model: {}, orderId: "123", userId: null, orderType: "try_and_buy", res: r1 });
    assert.equal(r1.out.statusCode, 401);

    // 2. Invalid orderId -> 400
    const r2 = makeRes();
    await handleOrderInvoiceDownload({ Model: {}, orderId: "not-an-objectid", userId: "u1", orderType: "try_and_buy", res: r2 });
    assert.equal(r2.out.statusCode, 400);

    // 3. Not found -> 404
    const r3 = makeRes();
    const fakeId = new mongoose.Types.ObjectId().toString();
    await handleOrderInvoiceDownload({
      Model: { findOne: () => ({ lean: async () => null }) },
      orderId: fakeId,
      userId: "u1",
      orderType: "try_and_buy",
      res: r3,
    });
    assert.equal(r3.out.statusCode, 404);

    // 4. Unpaid order -> 400
    const r4 = makeRes();
    await handleOrderInvoiceDownload({
      Model: { findOne: () => ({ lean: async () => ({ _id: fakeId, paymentStatus: "pending" }) }) },
      orderId: fakeId,
      userId: "u1",
      orderType: "try_and_buy",
      res: r4,
    });
    assert.equal(r4.out.statusCode, 400);
  });
});
