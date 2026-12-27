/* ==========================================================================
   TAJLINK HANDICRAFT — Automated Backend API, OAuth, Security & Concurrency Tests
   Uses isolated temp SQLite DB + ephemeral port (leaves production DB clean)
   ========================================================================== */

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("./server");

function extractCookies(setCookieHeaders) {
  const map = {};
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders ? [setCookieHeaders] : [];
  for (const raw of list) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) map[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return map;
}

function cookieHeader(map) {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tajlink-test-"));
  const dbPath = path.join(tmpDir, "test.db");

  // Strictly test-only OAuth verifier mock (never exposed via HTTP or env var)
  const mockProfiles = {
    "code-alice": {
      googleUid: "google-uid-alice-001",
      email: "alice@example.com",
      emailVerified: true,
      fullName: "Alice Artisan",
      profilePicture: "https://example.com/alice.png"
    },
    "code-alice-dup": {
      googleUid: "google-uid-alice-001",
      email: "alice@example.com",
      emailVerified: true,
      fullName: "Alice Artisan",
      profilePicture: "https://example.com/alice.png"
    },
    "code-bob": {
      googleUid: "google-uid-bob-002",
      email: "bob@example.com",
      emailVerified: true,
      fullName: "Bob Buyer",
      profilePicture: "https://example.com/bob.png"
    },
    "code-unverified": {
      googleUid: "google-uid-bad-003",
      email: "unverified@example.com",
      emailVerified: false,
      fullName: "Bad User",
      profilePicture: ""
    }
  };

  const { server, db } = createServer({
    dbPath,
    verifyGoogleCode: async ({ code, codeVerifier, expectedNonce }) => {
      assert.ok(codeVerifier && codeVerifier.length >= 20, "PKCE code_verifier must be present");
      assert.ok(expectedNonce && expectedNonce.length >= 16, "OAuth nonce must be present");
      const p = mockProfiles[code];
      if (!p) throw new Error("Invalid code");
      return p;
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  let uploadedFilePath = null;

  const req = async (p, opts = {}) => {
    const res = await fetch(base + p, {
      redirect: opts.redirect || "manual",
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    const setCookies = typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
    return { status: res.status, headers: res.headers, setCookies, json, text };
  };

  const signInMockGoogle = async (code, returnTo = "/") => {
    const start = await req(`/api/customer/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`);
    assert.equal(start.status, 302);
    const loc = new URL(start.headers.get("location"));
    assert.equal(loc.searchParams.get("prompt"), "select_account");
    assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
    const state = loc.searchParams.get("state");
    const stateCookies = extractCookies(start.setCookies);
    assert.ok(stateCookies.tl_oauth_state, "OAuth CSRF cookie must be set");

    const cb = await req(`/api/customer/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: cookieHeader(stateCookies) }
    });
    assert.equal(cb.status, 302);
    return { location: cb.headers.get("location"), cookies: extractCookies(cb.setCookies), state, stateCookies };
  };

  try {
    // 1. Public browsing without login + secret hygiene
    const health = await req("/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.database, "sqlite-wal");

    const sf1 = await req("/api/storefront", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(sf1.status, 200);
    assert.equal(sf1.json.products.length, 12);
    assert.equal(sf1.json.settings.ownerPin, undefined);
    assert.equal(sf1.json.settings.ownerPinHash, undefined);
    const etag = sf1.headers.get("etag");
    const sf304 = await req("/api/storefront", { headers: { "If-None-Match": etag } });
    assert.equal(sf304.status, 304);
    console.log("PASS [1] Public browsing, ETag/304 & secret hygiene");

    // 2. Static file protection
    for (const secretPath of ["/server.js", "/db.js", "/google-oauth.js", "/package.json", "/data/tajlink.db"]) {
      const r = await req(secretPath);
      assert.equal(r.status, 403, `Expected 403 for ${secretPath}, got ${r.status}`);
    }
    console.log("PASS [2] Source, OAuth helper & DB files blocked (403)");

    // 3. Unauthenticated shopping actions rejected (401)
    assert.equal((await req("/api/orders", { method: "POST", body: { items: [{ id: "prod-table-watch", qty: 1 }] } })).status, 401);
    assert.equal((await req("/api/reviews", { method: "POST", body: { productId: "prod-table-watch", author: "X", rating: 5, title: "T", comment: "C" } })).status, 401);
    assert.equal((await req("/api/customer/cart")).status, 401);
    assert.equal((await req("/api/customer/addresses")).status, 401);
    assert.equal((await req("/api/customer/orders")).status, 401);
    assert.equal((await req("/api/orders/lookup?contact=alice@example.com")).status, 401);
    console.log("PASS [3] Unauthenticated shopping actions & order lookup blocked (401)");

    // 4. Google OAuth CSRF, unverified email rejection, replay rejection & no duplicate emails
    const badCb = await req("/api/customer/auth/google/callback?code=code-alice&state=wrong-state");
    assert.equal(badCb.status, 302);
    assert.ok(badCb.headers.get("location").includes("auth=error"));

    const unv = await signInMockGoogle("code-unverified");
    assert.ok(unv.location.includes("auth=error"), "Unverified Google email must be rejected");
    assert.ok(!unv.cookies.tl_cust_session, "No session cookie for unverified email");

    const aliceLogin1 = await signInMockGoogle("code-alice", "/account");
    assert.ok(aliceLogin1.location.startsWith("/account?auth=success"));
    assert.ok(aliceLogin1.cookies.tl_cust_session, "Customer session cookie must be issued");
    const aliceHdr = { Cookie: `tl_cust_session=${aliceLogin1.cookies.tl_cust_session}` };

    // Replay of same state must fail
    const replay = await req(`/api/customer/auth/google/callback?code=code-alice&state=${encodeURIComponent(aliceLogin1.state)}`, {
      headers: { Cookie: cookieHeader(aliceLogin1.stateCookies) }
    });
    assert.ok(replay.headers.get("location").includes("auth=error"), "OAuth state replay must fail");

    // Duplicate login with same email returns same user ID
    const me1 = await req("/api/customer/me", { headers: aliceHdr });
    assert.equal(me1.json.authenticated, true);
    const aliceId = me1.json.user.id;

    const aliceLogin2 = await signInMockGoogle("code-alice-dup");
    const aliceHdr2 = { Cookie: `tl_cust_session=${aliceLogin2.cookies.tl_cust_session}` };
    const me2 = await req("/api/customer/me", { headers: aliceHdr2 });
    assert.equal(me2.json.user.id, aliceId, "Duplicate email must NOT create a second user");
    console.log("PASS [4] Google OAuth PKCE, CSRF, state replay, unverified rejection & no duplicate emails");

    // 5. Customer session CANNOT access admin routes
    assert.equal((await req("/api/admin/dashboard", { headers: aliceHdr })).status, 401);
    assert.equal((await req("/api/admin/customers", { headers: aliceHdr })).status, 401);
    console.log("PASS [5] Google customer session blocked from /api/admin/*");

    // 6. Persistent cart, guest merge without duplicates & logout persistence
    await req("/api/customer/cart/items", {
      method: "POST",
      headers: aliceHdr,
      body: { productId: "prod-table-watch", qty: 2, mode: "add" }
    });
    // Merge guest cart with overlapping productId + new productId
    const merged = await req("/api/customer/cart/merge", {
      method: "POST",
      headers: aliceHdr,
      body: {
        items: [
          { id: "prod-table-watch", qty: 1 },
          { id: "prod-fruit-bowl", qty: 1 }
        ]
      }
    });
    assert.equal(merged.status, 200);
    assert.equal(merged.json.cart.length, 2, "Guest merge must not duplicate product entries");
    const watchItem = merged.json.cart.find((i) => i.id === "prod-table-watch");
    assert.equal(watchItem.qty, 3);
    assert.equal(merged.json.cartSummary.subtotal, 450 * 3 + 900);

    // Logout & sign back in -> cart persists
    await req("/api/customer/auth/logout", { method: "POST", headers: aliceHdr });
    assert.equal((await req("/api/customer/cart", { headers: aliceHdr })).status, 401, "Logged-out cookie must be invalid");

    const aliceRe = await signInMockGoogle("code-alice");
    const aliceReHdr = { Cookie: `tl_cust_session=${aliceRe.cookies.tl_cust_session}` };
    const restored = await req("/api/customer/cart", { headers: aliceReHdr });
    assert.equal(restored.json.cart.length, 2, "Cart must persist across logout and re-login");
    console.log("PASS [6] Persistent DB cart, guest merge without duplicates & logout persistence");

    // 7. Profile update ignores attempts to change verified Google email / google_uid
    const profUpd = await req("/api/customer/profile", {
      method: "PUT",
      headers: aliceReHdr,
      body: {
        fullName: "Alice Craft",
        email: "hacked@evil.com",
        googleUid: "fake-uid",
        phone: "+91 98765 43210",
        dateOfBirth: "1995-04-12",
        gender: "Female"
      }
    });
    assert.equal(profUpd.status, 200);
    assert.equal(profUpd.json.user.fullName, "Alice Craft");
    assert.equal(profUpd.json.user.email, "alice@example.com", "Verified email must remain immutable");
    assert.equal(profUpd.json.user.phone, "+91 98765 43210");
    console.log("PASS [7] Profile update & immutable verified Google email");

    // 8. Address CRUD & single default constraint
    const a1 = await req("/api/customer/addresses", {
      method: "POST",
      headers: aliceReHdr,
      body: { fullName: "Alice", phone: "9876543210", houseLine: "12 Marble Lane", city: "Agra", state: "Uttar Pradesh", pincode: "282001" }
    });
    assert.equal(a1.status, 201);
    assert.equal(a1.json.address.isDefault, true);
    const a2 = await req("/api/customer/addresses", {
      method: "POST",
      headers: aliceReHdr,
      body: { fullName: "Alice Office", phone: "9876543210", houseLine: "44 Craft Tower", city: "Jaipur", state: "Rajasthan", pincode: "302001", isDefault: true }
    });
    assert.equal(a2.status, 201);
    const addrList = (await req("/api/customer/addresses", { headers: aliceReHdr })).json.addresses;
    assert.equal(addrList.filter((a) => a.isDefault).length, 1, "Only one default address per user");
    const addrId = a2.json.address.id;
    console.log("PASS [8] Address CRUD & single default address constraint");

    // 9. Customer A vs Customer B Isolation
    const bobLogin = await signInMockGoogle("code-bob");
    const bobHdr = { Cookie: `tl_cust_session=${bobLogin.cookies.tl_cust_session}` };
    const bobAddrs = (await req("/api/customer/addresses", { headers: bobHdr })).json.addresses;
    assert.equal(bobAddrs.length, 0);
    assert.equal((await req(`/api/customer/addresses/${addrId}`, { method: "DELETE", headers: bobHdr })).status, 404);
    assert.equal((await req("/api/customer/cart", { headers: bobHdr })).json.cart.length, 0);

    // Alice places order using saved addressId
    const aliceOrder = await req("/api/orders", {
      method: "POST",
      headers: aliceReHdr,
      body: {
        items: [{ id: "prod-table-watch", qty: 2 }],
        addressId: addrId,
        paymentMethod: "Cash on Delivery (COD)",
        promoCode: "TAJ10"
      }
    });
    assert.equal(aliceOrder.status, 201);
    assert.equal(aliceOrder.json.order.status, "Order Placed");
    assert.equal(aliceOrder.json.order.subtotal, 900);
    assert.equal(aliceOrder.json.order.discount, 90);
    assert.equal(aliceOrder.json.order.shipping, 120);
    assert.equal(aliceOrder.json.order.total, 930);
    const orderId = aliceOrder.json.order.id;

    // Cart cleared after order
    assert.equal((await req("/api/customer/cart", { headers: aliceReHdr })).json.cart.length, 0);

    // Bob CANNOT view Alice's order
    assert.equal((await req(`/api/customer/orders/${orderId}`, { headers: bobHdr })).status, 404);
    assert.equal((await req(`/api/orders/${orderId}`, { headers: bobHdr })).status, 403);
    assert.equal((await req(`/api/orders/${orderId}`, { headers: aliceReHdr })).status, 200);
    console.log("PASS [9] Customer A vs B isolation & order placement with saved addressId");

    // 10. Admin auth, Customer list/search/detail, COD toggle & 9-status workflow
    const adminLogin = await req("/api/auth/login", { method: "POST", body: { pin: "1234" } });
    assert.equal(adminLogin.status, 200);
    const authHdr = { Authorization: `Bearer ${adminLogin.json.token}` };

    const custList = await req("/api/admin/customers?q=alice", { headers: authHdr });
    assert.equal(custList.status, 200);
    assert.equal(custList.json.customers.length, 1);
    assert.equal(custList.json.customers[0].orderCount, 1);

    const custDetail = await req(`/api/admin/customers/${aliceId}`, { headers: authHdr });
    assert.equal(custDetail.status, 200);
    assert.equal(custDetail.json.addresses.length, 2);
    assert.equal(custDetail.json.orders.length, 1);

    // Disable COD & verify backend rejects COD order
    await req("/api/admin/settings", { method: "PUT", headers: authHdr, body: { codEnabled: false } });
    const codBlocked = await req("/api/orders", {
      method: "POST",
      headers: aliceReHdr,
      body: { items: [{ id: "prod-table-watch", qty: 1 }], addressId: addrId, paymentMethod: "Cash on Delivery (COD)" }
    });
    assert.equal(codBlocked.status, 400);
    await req("/api/admin/settings", { method: "PUT", headers: authHdr, body: { codEnabled: true } });

    // Full 9-status progression + tracking + return request
    for (const nextSt of ["Payment Confirmed", "Processing", "Shipped", "Out for Delivery", "Delivered"]) {
      const upd = await req(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: authHdr,
        body: { status: nextSt, ...(nextSt === "Shipped" ? { courier: "Delhivery", trackingNumber: "DLV999" } : {}) }
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.json.order.status, nextSt);
    }
    const ret = await req(`/api/customer/orders/${orderId}/return`, {
      method: "POST",
      headers: aliceReHdr,
      body: { reason: "Small chip on corner" }
    });
    assert.equal(ret.status, 200);
    assert.equal(ret.json.order.status, "Return Requested");
    assert.ok(ret.json.order.statusHistory.length >= 6);
    console.log("PASS [10] Admin customers tab, COD toggle & 9-status tracking timeline");

    // 11. Concurrency test (12 simultaneous authenticated orders for 5 stock)
    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await req("/api/admin/upload", { method: "POST", headers: authHdr, body: { dataUrl: tinyPng } });
    assert.equal(up.status, 201);
    uploadedFilePath = path.join(__dirname, up.json.url);

    const raceProd = await req("/api/admin/products", {
      method: "POST",
      headers: authHdr,
      body: { name: "Race Dish", category: "decor", price: 1000, stock: 5, moq: 1, image: up.json.url }
    });
    const raceProdId = raceProd.json.product.id;

    const raceResults = await Promise.all(
      Array.from({ length: 12 }, () =>
        req("/api/orders", {
          method: "POST",
          headers: aliceReHdr,
          body: { items: [{ id: raceProdId, qty: 1 }], addressId: addrId, paymentMethod: "UPI / QR Instant" }
        })
      )
    );
    assert.equal(raceResults.filter((r) => r.status === 201).length, 5);
    assert.equal(raceResults.filter((r) => r.status === 409).length, 7);
    assert.equal((await req(`/api/products/${raceProdId}`)).json.product.stock, 0);
    console.log("PASS [11] Atomic concurrency stock test (5/12 won, 7/12 got 409, stock=0)");

    // 12. Authenticated review submission & admin unread notification clearing
    const rev = await req("/api/reviews", {
      method: "POST",
      headers: aliceReHdr,
      body: { productId: "prod-table-watch", author: "Alice", rating: 5, title: "Superb", comment: "Love it." }
    });
    assert.equal(rev.status, 201);
    const seenAll = await req("/api/admin/notifications/seen", { method: "POST", headers: authHdr, body: { section: "all" } });
    assert.deepEqual(seenAll.json.unread, { orders: 0, products: 0, categories: 0, reviews: 0, tickets: 0 });
    console.log("PASS [12] Authenticated review & admin unread badge clearing");

    // 13. /account and /admin pages serve cleanly
    assert.equal((await req("/account")).status, 200);
    assert.equal((await req("/account/")).status, 200);
    assert.equal((await req("/admin")).status, 200);
    console.log("PASS [13] /account and /admin routes serve cleanly");

    // 14. Customer account deletion anonymizes orders & invalidates session
    const delFail = await req("/api/customer/account", { method: "DELETE", headers: bobHdr, body: { confirm: "NO" } });
    assert.equal(delFail.status, 400);
    const delOk = await req("/api/customer/account", { method: "DELETE", headers: aliceReHdr, body: { confirm: "DELETE" } });
    assert.equal(delOk.status, 200);
    assert.equal((await req("/api/customer/me", { headers: aliceReHdr })).json.authenticated, false);
    const anonOrder = await req(`/api/orders/${orderId}`, { headers: authHdr });
    assert.equal(anonOrder.json.order.customer.name, "Deleted Customer");
    console.log("PASS [14] Account deletion & PII anonymization");

    console.log("\nALL 14 AUTH, ACCOUNT, SECURITY & CONCURRENCY TEST SUITES PASSED!");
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
