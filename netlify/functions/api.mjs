/* ==========================================================================
   TAJLINK HANDICRAFT — Netlify Serverless REST API (/api/*)
   Backed by Netlify Database (Postgres) + Netlify Blobs (Image Uploads)
   ========================================================================== */

import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import {
  HttpError,
  ensureSeeded,
  getPublicSettings,
  getStorefrontSnapshot,
  getDashboardData,
  listProducts,
  getProduct,
  upsertProduct,
  quickUpdateProduct,
  deleteProduct,
  listCategories,
  createCategory,
  renameCategory,
  reorderCategories,
  deleteCategory,
  listReviews,
  createReview,
  replyReview,
  deleteReview,
  createOrder,
  getOrder,
  listOrdersForUser,
  getOrderForUser,
  cancelOrderForUser,
  requestReturnForUser,
  listOrdersByContact,
  updateOrder,
  createOAuthState,
  consumeOAuthState,
  upsertGoogleUser,
  createCustomerSession,
  getCustomerBySessionToken,
  deleteCustomerSession,
  updateCustomerProfile,
  deleteCustomerAccount,
  listAddresses,
  createAddress,
  updateAddress,
  setDefaultAddress,
  deleteAddress,
  getHydratedCart,
  setCartItems,
  addOrUpdateCartItem,
  removeCartItem,
  clearCart,
  mergeGuestCart,
  getHydratedWishlist,
  toggleWishlistItem,
  mergeWishlist,
  listCustomersAdmin,
  getCustomerDetailAdmin,
  createTicket,
  trackTicket,
  updateTicketStatus,
  markSectionSeen,
  updateSettings,
  createSession,
  validateSession,
  deleteSession,
  exportAll,
  importAll
} from "./lib/pg-db.mjs";
import {
  OAUTH_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  OAUTH_STATE_TTL_MS,
  getGoogleConfig,
  resolveRedirectUri,
  isSecureRequest,
  sanitizeReturnTo,
  sha256Hex,
  generateOAuthChallenge,
  buildGoogleAuthUrl,
  exchangeAndVerifyGoogleCode,
  parseCookies,
  timingSafeEqualStr,
  buildCookie,
  appendQueryParam
} from "./lib/google-oauth.mjs";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function json(data, status = 200, headers = {}, setCookies = []) {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...headers
  });
  for (const c of setCookies) h.append("Set-Cookie", c);
  return new Response(JSON.stringify(data), { status, headers: h });
}

function redirect(location, setCookies = []) {
  const h = new Headers({
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  for (const c of setCookies) h.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers: h });
}

function getHeadersObj(req) {
  const obj = {};
  req.headers.forEach((v, k) => { obj[k.toLowerCase()] = v; });
  return obj;
}

function bearer(req) {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

function getCustomerToken(req) {
  const cookies = parseCookies(req.headers.get("cookie") || "");
  return cookies[SESSION_COOKIE_NAME] || "";
}

async function getOptionalCustomer(req) {
  const tok = getCustomerToken(req);
  if (!tok) return null;
  return getCustomerBySessionToken(tok);
}

async function requireCustomer(req) {
  const user = await getOptionalCustomer(req);
  if (!user) {
    throw new HttpError(401, "Please sign in with Google to continue.");
  }
  return user;
}

async function requireOwner(req) {
  const tok = bearer(req);
  if (!(await validateSession(tok))) {
    throw new HttpError(401, "Owner session expired or unauthorized. Please unlock Seller Admin.");
  }
  return tok;
}

async function saveImageToBlob(dataUrl) {
  if (typeof dataUrl !== "string") throw new HttpError(400, "Image dataUrl is required.");
  const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new HttpError(400, "Unsupported image format. Use PNG, JPG, WebP, or GIF.");
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
  const buf = Buffer.from(match[3].replace(/\s+/g, ""), "base64");
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
    throw new HttpError(400, "Image must be between 1 byte and 5 MB.");
  }
  const key = `prod-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const store = getStore("product-uploads");
  await store.set(key, buf, { metadata: { contentType: mime } });
  return { url: `/uploads/${key}`, size: buf.length };
}

export default async (req) => {
  try {
    await ensureSeeded();

    const url = new URL(req.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method.toUpperCase();

    // ---------- Public Health ----------
    if (pathname === "/api/health" && method === "GET") {
      return json({
        status: "ok",
        database: "netlify-postgres",
        runtime: "netlify-functions",
        timestamp: new Date().toISOString()
      });
    }

    // ---------- Public Storefront Bootstrap ----------
    if (pathname === "/api/storefront" && method === "GET") {
      const snapshot = await getStorefrontSnapshot();
      return json(snapshot, 200, { "Cache-Control": "public, max-age=0, must-revalidate" });
    }

    // ---------- Public Catalog ----------
    if (pathname === "/api/products" && method === "GET") {
      const products = await listProducts({
        category: url.searchParams.get("category"),
        q: url.searchParams.get("q"),
        sort: url.searchParams.get("sort")
      });
      return json({ products });
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch && method === "GET") {
      const prod = await getProduct(decodeURIComponent(prodMatch[1]));
      if (!prod) throw new HttpError(404, "Product not found.");
      return json({ product: prod, reviews: await listReviews(prod.id) });
    }

    // ---------- Customer Google OAuth 2.0 ----------
    const headersObj = getHeadersObj(req);
    const secureCookie = isSecureRequest(req.url, headersObj);

    if (pathname === "/api/customer/auth/config" && method === "GET") {
      const cfg = getGoogleConfig();
      const settings = await getPublicSettings();
      return json({
        googleAuthConfigured: cfg.configured,
        codEnabled: settings.codEnabled !== false
      });
    }

    if (pathname === "/api/customer/auth/google/start" && method === "GET") {
      const returnTo = sanitizeReturnTo(url.searchParams.get("returnTo") || "/");
      const cfg = getGoogleConfig();
      if (!cfg.configured) {
        return redirect(appendQueryParam(returnTo, "auth", "not_configured"));
      }
      const redirectUri = resolveRedirectUri(req.url, headersObj);
      const { state, stateHash, nonce, codeVerifier, codeChallenge } = generateOAuthChallenge();
      await createOAuthState({
        stateHash,
        codeVerifier,
        nonce,
        returnTo,
        expiresAt: Date.now() + OAUTH_STATE_TTL_MS
      });
      const authUrl = buildGoogleAuthUrl({
        clientId: cfg.clientId,
        redirectUri,
        state,
        nonce,
        codeChallenge
      });
      const stateCookie = buildCookie(OAUTH_COOKIE_NAME, state, {
        maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie
      });
      return redirect(authUrl, [stateCookie]);
    }

    if (pathname === "/api/customer/auth/google/callback" && method === "GET") {
      const clearOAuthCookie = buildCookie(OAUTH_COOKIE_NAME, "", {
        maxAge: 0,
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie
      });
      const errParam = url.searchParams.get("error");
      if (errParam) {
        const statusKey = errParam === "access_denied" ? "cancelled" : "error";
        return redirect(appendQueryParam("/", "auth", statusKey), [clearOAuthCookie]);
      }

      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      const cookies = parseCookies(req.headers.get("cookie") || "");
      const cookieState = cookies[OAUTH_COOKIE_NAME] || "";

      if (!code || !state || !cookieState || !timingSafeEqualStr(state, cookieState)) {
        return redirect(appendQueryParam("/", "auth", "error"), [clearOAuthCookie]);
      }

      const stored = await consumeOAuthState(sha256Hex(state));
      if (!stored) {
        return redirect(appendQueryParam("/", "auth", "error"), [clearOAuthCookie]);
      }

      try {
        const redirectUri = resolveRedirectUri(req.url, headersObj);
        const profile = await exchangeAndVerifyGoogleCode({
          code,
          codeVerifier: stored.codeVerifier,
          expectedNonce: stored.nonce,
          redirectUri
        });
        const user = await upsertGoogleUser(profile);
        const session = await createCustomerSession(user.id, req.headers.get("user-agent") || "");
        const sessionCookie = buildCookie(SESSION_COOKIE_NAME, session.token, {
          maxAge: Math.floor(SESSION_TTL_MS / 1000),
          httpOnly: true,
          sameSite: "Lax",
          secure: secureCookie
        });
        return redirect(appendQueryParam(stored.returnTo, "auth", "success"), [clearOAuthCookie, sessionCookie]);
      } catch (authErr) {
        console.error("[Google OAuth Callback Error]", authErr);
        return redirect(appendQueryParam(stored.returnTo, "auth", "error"), [clearOAuthCookie]);
      }
    }

    if (pathname === "/api/customer/auth/logout" && method === "POST") {
      const tok = getCustomerToken(req);
      if (tok) await deleteCustomerSession(tok);
      const clearSessionCookie = buildCookie(SESSION_COOKIE_NAME, "", {
        maxAge: 0,
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie
      });
      return json({ ok: true }, 200, {}, [clearSessionCookie]);
    }

    if (pathname === "/api/customer/me" && method === "GET") {
      const user = await getOptionalCustomer(req);
      if (!user) {
        return json({ authenticated: false, user: null, cart: [], cartSummary: null, wishlist: [], addresses: [], orderCount: 0 });
      }
      const [cartData, wishData, addresses, orders] = await Promise.all([
        getHydratedCart(user.id, url.searchParams.get("promoCode") || ""),
        getHydratedWishlist(user.id),
        listAddresses(user.id),
        listOrdersForUser(user.id)
      ]);
      return json({
        authenticated: true,
        user,
        cart: cartData.items,
        cartSummary: cartData.summary,
        wishlist: wishData.productIds,
        wishlistProducts: wishData.products,
        addresses,
        orderCount: orders.length
      });
    }

    // ---------- Authenticated Customer Endpoints ----------
    if (pathname.startsWith("/api/customer/")) {
      const user = await requireCustomer(req);

      if (pathname === "/api/customer/profile" && method === "PUT") {
        const body = await req.json();
        return json({ user: await updateCustomerProfile(user.id, body) });
      }

      if (pathname === "/api/customer/account" && method === "DELETE") {
        const body = await req.json().catch(() => ({}));
        if (String(body.confirm || "").trim() !== "DELETE") {
          throw new HttpError(400, 'Please confirm account deletion by sending { "confirm": "DELETE" }.');
        }
        await deleteCustomerAccount(user.id);
        const clearSessionCookie = buildCookie(SESSION_COOKIE_NAME, "", {
          maxAge: 0,
          httpOnly: true,
          sameSite: "Lax",
          secure: secureCookie
        });
        return json({ deleted: true }, 200, {}, [clearSessionCookie]);
      }

      // Cart
      if (pathname === "/api/customer/cart") {
        if (method === "GET") {
          const data = await getHydratedCart(user.id, url.searchParams.get("promoCode") || "");
          return json({ cart: data.items, cartSummary: data.summary });
        }
        if (method === "PUT") {
          const body = await req.json();
          const data = await setCartItems(user.id, body.items || []);
          return json({ cart: data.items, cartSummary: data.summary });
        }
        if (method === "DELETE") {
          const data = await clearCart(user.id);
          return json({ cart: data.items, cartSummary: data.summary });
        }
      }

      if (pathname === "/api/customer/cart/items" && method === "POST") {
        const body = await req.json();
        const data = await addOrUpdateCartItem(user.id, body);
        return json({ cart: data.items, cartSummary: data.summary });
      }

      if (pathname === "/api/customer/cart/merge" && method === "POST") {
        const body = await req.json();
        const data = await mergeGuestCart(user.id, body.items || []);
        return json({ cart: data.items, cartSummary: data.summary });
      }

      const cartItemMatch = pathname.match(/^\/api\/customer\/cart\/items\/([^/]+)$/);
      if (cartItemMatch && method === "DELETE") {
        const pid = decodeURIComponent(cartItemMatch[1]);
        const variant = url.searchParams.has("variant") ? url.searchParams.get("variant") : null;
        const data = await removeCartItem(user.id, pid, variant);
        return json({ cart: data.items, cartSummary: data.summary });
      }

      // Wishlist
      if (pathname === "/api/customer/wishlist" && method === "GET") {
        const data = await getHydratedWishlist(user.id);
        return json({ wishlist: data.productIds, wishlistProducts: data.products });
      }

      if (pathname === "/api/customer/wishlist/toggle" && method === "POST") {
        const body = await req.json();
        const data = await toggleWishlistItem(user.id, body.productId);
        return json({ added: data.added, wishlist: data.productIds, wishlistProducts: data.products });
      }

      if (pathname === "/api/customer/wishlist/merge" && method === "POST") {
        const body = await req.json();
        const data = await mergeWishlist(user.id, body.productIds || []);
        return json({ wishlist: data.productIds, wishlistProducts: data.products });
      }

      // Addresses
      if (pathname === "/api/customer/addresses") {
        if (method === "GET") return json({ addresses: await listAddresses(user.id) });
        if (method === "POST") {
          const address = await createAddress(user.id, await req.json());
          return json({ address, addresses: await listAddresses(user.id) }, 201);
        }
      }

      const addrDefMatch = pathname.match(/^\/api\/customer\/addresses\/([^/]+)\/default$/);
      if (addrDefMatch && method === "PATCH") {
        return json({ addresses: await setDefaultAddress(user.id, decodeURIComponent(addrDefMatch[1])) });
      }

      const addrMatch = pathname.match(/^\/api\/customer\/addresses\/([^/]+)$/);
      if (addrMatch) {
        const aid = decodeURIComponent(addrMatch[1]);
        if (method === "PUT") {
          const address = await updateAddress(user.id, aid, await req.json());
          return json({ address, addresses: await listAddresses(user.id) });
        }
        if (method === "DELETE") {
          return json({ addresses: await deleteAddress(user.id, aid) });
        }
      }

      // Customer Orders
      if (pathname === "/api/customer/orders" && method === "GET") {
        return json({ orders: await listOrdersForUser(user.id) });
      }

      const custOrderCancel = pathname.match(/^\/api\/customer\/orders\/([^/]+)\/cancel$/);
      if (custOrderCancel && method === "POST") {
        const body = await req.json().catch(() => ({}));
        return json({ order: await cancelOrderForUser(user.id, decodeURIComponent(custOrderCancel[1]), body.reason || "") });
      }

      const custOrderReturn = pathname.match(/^\/api\/customer\/orders\/([^/]+)\/return$/);
      if (custOrderReturn && method === "POST") {
        const body = await req.json().catch(() => ({}));
        return json({ order: await requestReturnForUser(user.id, decodeURIComponent(custOrderReturn[1]), body.reason || "") });
      }

      const custOrderMatch = pathname.match(/^\/api\/customer\/orders\/([^/]+)$/);
      if (custOrderMatch && method === "GET") {
        const order = await getOrderForUser(user.id, decodeURIComponent(custOrderMatch[1]));
        if (!order) throw new HttpError(404, "Order not found in your account.");
        return json({ order });
      }
    }

    // ---------- Authenticated Reviews ----------
    if (pathname === "/api/reviews" && method === "POST") {
      const user = await requireCustomer(req);
      const body = await req.json();
      return json({ review: await createReview(body, user) }, 201);
    }

    // ---------- Authenticated Orders ----------
    if (pathname === "/api/orders" && method === "POST") {
      const user = await requireCustomer(req);
      const body = await req.json();
      return json({ order: await createOrder(body, user) }, 201);
    }

    if (pathname === "/api/orders/lookup" && method === "GET") {
      const isOwner = await validateSession(bearer(req));
      if (isOwner) {
        return json({ orders: await listOrdersByContact(url.searchParams.get("contact") || "") });
      }
      const user = await requireCustomer(req);
      return json({ orders: await listOrdersForUser(user.id) });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch && method === "GET") {
      const order = await getOrder(decodeURIComponent(orderMatch[1]));
      if (!order) throw new HttpError(404, "Order not found.");
      const isOwner = await validateSession(bearer(req));
      const user = isOwner ? null : await getOptionalCustomer(req);
      const ownsOrder = user && order.userId && order.userId === user.id;
      if (!isOwner && !ownsOrder) {
        throw new HttpError(403, "You do not have permission to view this order.");
      }
      return json({ order });
    }

    // ---------- Public Tickets ----------
    if (pathname === "/api/tickets" && method === "POST") {
      const body = await req.json();
      return json({ ticket: await createTicket(body) }, 201);
    }

    const trackMatch = pathname.match(/^\/api\/tickets\/track\/([^/]+)$/);
    if (trackMatch && method === "GET") {
      const info = await trackTicket(decodeURIComponent(trackMatch[1]));
      if (!info) throw new HttpError(404, "No ticket found with that ID.");
      return json({ ticket: info });
    }

    // ---------- Owner Auth ----------
    if (pathname === "/api/auth/login" && method === "POST") {
      const body = await req.json();
      const session = await createSession(body.pin);
      if (!session) throw new HttpError(401, "Incorrect Owner PIN.");
      return json(session);
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      await deleteSession(bearer(req));
      return json({ ok: true });
    }

    if (pathname === "/api/auth/verify" && method === "GET") {
      return json({ authenticated: await validateSession(bearer(req)) });
    }

    // ---------- Protected Admin Endpoints ----------
    if (pathname.startsWith("/api/admin/")) {
      await requireOwner(req);

      if (pathname === "/api/admin/dashboard" && method === "GET") {
        const data = await getDashboardData();
        return json({
          ...data,
          server: { engine: "Netlify Functions + Postgres", uptimeSeconds: Math.floor(process.uptime()), memoryRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024), cacheHits: 0 }
        });
      }

      if (pathname === "/api/admin/notifications/seen" && method === "POST") {
        const body = await req.json();
        return json({ unread: await markSectionSeen(body.section || "all") });
      }

      if (pathname === "/api/admin/upload" && method === "POST") {
        const body = await req.json();
        return json(await saveImageToBlob(body.dataUrl), 201);
      }

      // Products
      if (pathname === "/api/admin/products" && method === "POST") {
        const body = await req.json();
        return json({ product: await upsertProduct(null, body) }, 201);
      }

      const admProdQuick = pathname.match(/^\/api\/admin\/products\/([^/]+)\/quick$/);
      if (admProdQuick && method === "PATCH") {
        const body = await req.json();
        return json({ product: await quickUpdateProduct(decodeURIComponent(admProdQuick[1]), body) });
      }

      const admProdMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
      if (admProdMatch) {
        const pid = decodeURIComponent(admProdMatch[1]);
        if (method === "PUT") return json({ product: await upsertProduct(pid, await req.json()) });
        if (method === "DELETE") return json(await deleteProduct(pid));
      }

      // Categories
      if (pathname === "/api/admin/categories" && method === "POST") {
        const body = await req.json();
        const category = await createCategory(body.label);
        return json({ category, categories: await listCategories() }, 201);
      }

      if (pathname === "/api/admin/categories/reorder" && method === "POST") {
        const body = await req.json();
        return json({ categories: await reorderCategories(body.orderedIds) });
      }

      const admCatMatch = pathname.match(/^\/api\/admin\/categories\/([^/]+)$/);
      if (admCatMatch) {
        const cid = decodeURIComponent(admCatMatch[1]);
        if (method === "PUT") {
          const category = await renameCategory(cid, (await req.json()).label);
          return json({ category, categories: await listCategories() });
        }
        if (method === "DELETE") {
          const result = await deleteCategory(cid);
          return json({ ...result, categories: await listCategories() });
        }
      }

      // Orders
      const admOrderStatus = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
      if (admOrderStatus && method === "PATCH") {
        return json({ order: await updateOrder(decodeURIComponent(admOrderStatus[1]), await req.json()) });
      }

      const admOrderUpdate = pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
      if (admOrderUpdate && (method === "PATCH" || method === "PUT")) {
        return json({ order: await updateOrder(decodeURIComponent(admOrderUpdate[1]), await req.json()) });
      }

      // Reviews
      const admRevReply = pathname.match(/^\/api\/admin\/reviews\/([^/]+)\/reply$/);
      if (admRevReply && method === "PATCH") {
        return json({ review: await replyReview(decodeURIComponent(admRevReply[1]), (await req.json()).reply) });
      }

      const admRevMatch = pathname.match(/^\/api\/admin\/reviews\/([^/]+)$/);
      if (admRevMatch && method === "DELETE") {
        return json(await deleteReview(decodeURIComponent(admRevMatch[1])));
      }

      // Tickets
      const admTicketStatus = pathname.match(/^\/api\/admin\/tickets\/([^/]+)\/status$/);
      if (admTicketStatus && method === "PATCH") {
        return json({ ticket: await updateTicketStatus(decodeURIComponent(admTicketStatus[1]), (await req.json()).status) });
      }

      // Customers
      if (pathname === "/api/admin/customers" && method === "GET") {
        return json({ customers: await listCustomersAdmin(url.searchParams.get("q") || "") });
      }

      const admCustMatch = pathname.match(/^\/api\/admin\/customers\/([^/]+)$/);
      if (admCustMatch && method === "GET") {
        return json(await getCustomerDetailAdmin(decodeURIComponent(admCustMatch[1])));
      }

      // Settings & Backup
      if (pathname === "/api/admin/settings" && method === "PUT") {
        return json({ settings: await updateSettings(await req.json()) });
      }

      if (pathname === "/api/admin/export" && method === "GET") {
        return json(await exportAll());
      }

      if (pathname === "/api/admin/import" && method === "POST") {
        return json(await importAll(await req.json()));
      }

      if (pathname === "/api/admin/reset" && method === "POST") {
        await ensureSeeded(true);
        return json(await getDashboardData());
      }
    }

    throw new HttpError(404, `API endpoint not found: ${method} ${pathname}`);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error("[Tajlink API Error]", err);
    return json({ error: status >= 500 ? "Internal server error." : err.message }, status);
  }
};

export const config = {
  path: "/api/*"
};
