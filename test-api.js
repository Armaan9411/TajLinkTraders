/* ==========================================================================
   TAJLINK HANDICRAFT — Automated Backend API, Security & Concurrency Test Suite
   Uses isolated temp SQLite DB + ephemeral port (leaves production DB clean)
   ========================================================================== */

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("./server");

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tajlink-test-"));
  const dbPath = path.join(tmpDir, "test.db");
  const { server, db } = createServer({ dbPath });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  let uploadedFilePath = null;

  const req = async (p, opts = {}) => {
    const res = await fetch(base + p, {
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON response
    }
    return { status: res.status, headers: res.headers, json, text };
  };

  try {
    // 1. Health & Storefront Caching + No Secret Leak
    const health = await req("/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.database, "sqlite-wal");

    const sf1 = await req("/api/storefront", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(sf1.status, 200);
    assert.equal(sf1.json.products.length, 12);
    assert.equal(sf1.json.settings.ownerPin, undefined, "ownerPin must NEVER leak publicly");
    assert.equal(sf1.json.settings.ownerPinHash, undefined, "ownerPinHash must NEVER leak publicly");
    const etag = sf1.headers.get("etag");
    assert.ok(etag, "ETag header must be set");

    const sf304 = await req("/api/storefront", { headers: { "If-None-Match": etag } });
    assert.equal(sf304.status, 304, "Conditional GET must return 304 Not Modified");
    console.log("PASS [1] Health, Storefront ETag/304 & secret hygiene");

    // 2. Security: Block direct access to server files & DB
    for (const secretPath of ["/server.js", "/db.js", "/package.json", "/data/tajlink.db"]) {
      const r = await req(secretPath);
      assert.equal(r.status, 403, `Expected 403 for ${secretPath}, got ${r.status}`);
    }
    console.log("PASS [2] Static file protection blocks source & DB files");

    // 3. Auth Protection & Scrypt Login
    const unauth = await req("/api/admin/dashboard");
    assert.equal(unauth.status, 401);

    const badLogin = await req("/api/auth/login", { method: "POST", body: { pin: "9999" } });
    assert.equal(badLogin.status, 401);

    const login = await req("/api/auth/login", { method: "POST", body: { pin: "1234" } });
    assert.equal(login.status, 200);
    assert.ok(login.json.token.length >= 32);
    const authHdr = { Authorization: `Bearer ${login.json.token}` };
    console.log("PASS [3] Owner auth (scrypt + Bearer session tokens)");

    // 4. Category CRUD (add, duplicate 409, rename, reorder, delete w/ reassignment)
    const addCat = await req("/api/admin/categories", { method: "POST", headers: authHdr, body: { label: "Wall Hangings" } });
    assert.equal(addCat.status, 201);
    const catId = addCat.json.category.id;

    const dupCat = await req("/api/admin/categories", { method: "POST", headers: authHdr, body: { label: "wall hangings" } });
    assert.equal(dupCat.status, 409);

    const renCat = await req(`/api/admin/categories/${catId}`, { method: "PUT", headers: authHdr, body: { label: "Marble Wall Art" } });
    assert.equal(renCat.status, 200);
    assert.equal(renCat.json.category.label, "Marble Wall Art");

    const reord = await req("/api/admin/categories/reorder", {
      method: "POST",
      headers: authHdr,
      body: { orderedIds: [catId, "decor"] }
    });
    assert.equal(reord.status, 200);
    assert.equal(reord.json.categories[0].id, "all");
    assert.equal(reord.json.categories[1].id, catId);
    console.log("PASS [4] Category CRUD & reordering");

    // 5. Image Upload + Product CRUD + Delete Category Reassignment
    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await req("/api/admin/upload", { method: "POST", headers: authHdr, body: { dataUrl: tinyPng } });
    assert.equal(up.status, 201);
    assert.ok(up.json.url.startsWith("uploads/prod-"));
    uploadedFilePath = path.join(__dirname, up.json.url);
    assert.ok(fs.existsSync(uploadedFilePath), "Uploaded image must exist on disk");

    const newProd = await req("/api/admin/products", {
      method: "POST",
      headers: authHdr,
      body: {
        name: "Limited Race Marble Dish",
        category: catId,
        price: 1000,
        stock: 5,
        moq: 1,
        image: up.json.url,
        description: "Used for atomic concurrency test."
      }
    });
    assert.equal(newProd.status, 201);
    const testProdId = newProd.json.product.id;

    // Delete category and verify product reassigned safely
    const delCat = await req(`/api/admin/categories/${catId}`, { method: "DELETE", headers: authHdr });
    assert.equal(delCat.status, 200);
    assert.equal(delCat.json.reassignedCount, 1);

    const movedProd = await req(`/api/products/${testProdId}`);
    assert.notEqual(movedProd.json.product.category, catId);
    console.log("PASS [5] Image disk upload, Product CRUD & safe category deletion");

    // 6. Concurrency & Atomic Stock Decrement (12 simultaneous orders for 5 stock)
    const orderPayload = (n) => ({
      items: [{ id: testProdId, qty: 1 }],
      customer: { name: `Buyer ${n}`, phone: `981000000${n}`, email: `b${n}@example.com` },
      address: { line1: `${n} Taj Road`, city: "Agra", state: "Uttar Pradesh", pincode: "282001", type: "Home" },
      paymentMethod: "Cash on Delivery (COD)",
      promoCode: "TAJ10"
    });

    const raceResults = await Promise.all(
      Array.from({ length: 12 }, (_, i) => req("/api/orders", { method: "POST", body: orderPayload(i) }))
    );
    const okOrders = raceResults.filter((r) => r.status === 201);
    const conflictOrders = raceResults.filter((r) => r.status === 409);
    assert.equal(okOrders.length, 5, `Expected exactly 5 orders to succeed, got ${okOrders.length}`);
    assert.equal(conflictOrders.length, 7, `Expected exactly 7 orders to fail with 409, got ${conflictOrders.length}`);

    // Verify server-side total calculation (1000 - 10% TAJ10 = 900 + 120 shipping = 1020)
    assert.equal(okOrders[0].json.order.subtotal, 1000);
    assert.equal(okOrders[0].json.order.discount, 100);
    assert.equal(okOrders[0].json.order.shipping, 120);
    assert.equal(okOrders[0].json.order.total, 1020);

    const afterStock = await req(`/api/products/${testProdId}`);
    assert.equal(afterStock.json.product.stock, 0, "Stock must be exactly 0 with no overselling");
    console.log("PASS [6] Atomic concurrency test: 5/12 succeeded, 7/12 rejected (409), stock=0, totals verified");

    // 7. Reviews & Tickets Flow
    const rev = await req("/api/reviews", {
      method: "POST",
      body: { productId: "prod-table-watch", author: "QA Tester", rating: 5, title: "Great", comment: "Superb polish." }
    });
    assert.equal(rev.status, 201);

    const rep = await req(`/api/admin/reviews/${rev.json.review.id}/reply`, {
      method: "PATCH",
      headers: authHdr,
      body: { reply: "Thank you!" }
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.review.reply, "Thank you!");

    const ticket = await req("/api/tickets", {
      method: "POST",
      body: { type: "complaint", name: "QA", email: "qa@example.com", subject: "Delay", message: "Checking tracking." }
    });
    assert.equal(ticket.status, 201);
    const tracked = await req(`/api/tickets/track/${ticket.json.ticket.id}`);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.json.ticket.status, "Open");
    console.log("PASS [7] Reviews & ticket creation/tracking/replies");

    // 8. Cache Throughput Smoke Test (100 parallel reads)
    const t0 = performance.now();
    const burst = await Promise.all(Array.from({ length: 100 }, () => req("/api/storefront")));
    const elapsedMs = performance.now() - t0;
    assert.ok(burst.every((r) => r.status === 200));
    console.log(`PASS [8] 100 parallel cached storefront reads in ${elapsedMs.toFixed(1)} ms`);

    // 9. /admin page routing & Seller Order Lifecycle (Placed -> Packed -> Shipped -> Delivered -> Refunded + Tracking + Restock)
    const adminHtmlRes = await req("/admin");
    assert.equal(adminHtmlRes.status, 200);
    assert.ok(adminHtmlRes.text.includes("Seller Admin Portal"));

    const adminSlashRes = await req("/admin/");
    assert.equal(adminSlashRes.status, 200);

    const sampleOrder = okOrders[0].json.order;
    assert.equal(sampleOrder.status, "Placed");
    assert.equal(sampleOrder.paymentStatus, "Pending");

    const packed = await req(`/api/admin/orders/${sampleOrder.id}`, {
      method: "PATCH",
      headers: authHdr,
      body: { status: "Packed", paymentStatus: "Paid" }
    });
    assert.equal(packed.status, 200);
    assert.equal(packed.json.order.status, "Packed");
    assert.equal(packed.json.order.paymentStatus, "Paid");

    const shipped = await req(`/api/admin/orders/${sampleOrder.id}`, {
      method: "PATCH",
      headers: authHdr,
      body: { status: "Shipped", courier: "Delhivery", trackingNumber: "DLV123456789" }
    });
    assert.equal(shipped.status, 200);
    assert.equal(shipped.json.order.status, "Shipped");
    assert.equal(shipped.json.order.courier, "Delhivery");
    assert.equal(shipped.json.order.trackingNumber, "DLV123456789");

    const delivered = await req(`/api/admin/orders/${sampleOrder.id}`, {
      method: "PATCH",
      headers: authHdr,
      body: { status: "Delivered" }
    });
    assert.equal(delivered.status, 200);
    assert.equal(delivered.json.order.status, "Delivered");

    const refunded = await req(`/api/admin/orders/${sampleOrder.id}`, {
      method: "PATCH",
      headers: authHdr,
      body: { status: "Refunded", restock: true }
    });
    assert.equal(refunded.status, 200);
    assert.equal(refunded.json.order.status, "Refunded");
    assert.equal(refunded.json.order.paymentStatus, "Refunded");

    // Verify restock restored exactly 1 unit (0 -> 1) and does NOT double-restock
    const afterRestock1 = await req(`/api/products/${testProdId}`);
    assert.equal(afterRestock1.json.product.stock, 1);

    await req(`/api/admin/orders/${sampleOrder.id}`, {
      method: "PATCH",
      headers: authHdr,
      body: { status: "Cancelled", restock: true }
    });
    const afterRestock2 = await req(`/api/products/${testProdId}`);
    assert.equal(afterRestock2.json.product.stock, 1, "Must not double-restock closed order");
    console.log("PASS [9] /admin routes, Placed→Packed→Shipped→Delivered→Refunded, tracking & safe restock");

    // 10. Admin Unread Notification Counts (clear on open, reappear on new activity)
    const dashBefore = await req("/api/admin/dashboard", { headers: authHdr });
    assert.equal(dashBefore.status, 200);
    assert.ok(dashBefore.json.unread.orders >= 1, "Expected unread orders before marking seen");
    assert.ok(dashBefore.json.unread.reviews >= 1, "Expected unread reviews before marking seen");
    assert.ok(dashBefore.json.unread.categories >= 1, "Expected unread categories before marking seen");

    const seenOrders = await req("/api/admin/notifications/seen", {
      method: "POST",
      headers: authHdr,
      body: { section: "orders" }
    });
    assert.equal(seenOrders.status, 200);
    assert.equal(seenOrders.json.unread.orders, 0, "Orders badge must clear after opening Orders");
    assert.ok(seenOrders.json.unread.reviews >= 1, "Other unread badges must remain until opened");

    const seenAll = await req("/api/admin/notifications/seen", {
      method: "POST",
      headers: authHdr,
      body: { section: "all" }
    });
    assert.equal(seenAll.status, 200);
    assert.deepEqual(seenAll.json.unread, { orders: 0, products: 0, categories: 0, reviews: 0, tickets: 0 });

    // Confirm a new review triggers the unread badge again
    await new Promise((r) => setTimeout(r, 15));
    await req("/api/reviews", {
      method: "POST",
      body: { productId: "prod-table-watch", author: "Notif Buyer", rating: 5, title: "Fresh", comment: "Triggers badge." }
    });
    const dashAfterNewRev = await req("/api/admin/dashboard", { headers: authHdr });
    assert.equal(dashAfterNewRev.json.unread.reviews, 1, "New review must re-trigger unread count");
    console.log("PASS [10] Admin unread notification clearing & re-triggering");

    // 11. Logout invalidates session
    await req("/api/auth/logout", { method: "POST", headers: authHdr });
    const afterLogout = await req("/api/admin/dashboard", { headers: authHdr });
    assert.equal(afterLogout.status, 401);
    console.log("PASS [11] Logout properly invalidates Bearer session");

    console.log("\nALL 11 BACKEND TEST SUITES PASSED!");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    if (uploadedFilePath && fs.existsSync(uploadedFilePath)) {
      fs.unlinkSync(uploadedFilePath);
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
