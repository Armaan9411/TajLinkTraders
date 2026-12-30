/* ==========================================================================
   TAJLINK HANDICRAFT — High-Performance Production HTTP & REST API Server
   Features:
   - SQLite WAL database (ACID transactions, atomic stock decrement)
   - In-memory response caching + ETag / 304 Not Modified for storefront reads
   - Gzip compression for JSON, HTML, CSS, JS, and SVG
   - Disk image uploads under /uploads (no localStorage bloat)
   - Scrypt hashed Owner PIN + persistent Bearer session tokens
   - Sliding-window per-IP rate limiting & security headers
   - Graceful shutdown
   ========================================================================== */

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");

// Auto-load local .env file (never overrides existing environment variables)
(function loadLocalEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
})();

const { TajlinkDB, HttpError } = require("./db");
const {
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
} = require("./google-oauth");

const PORT = Number(process.env.PORT) || 8085;
const HOST = process.env.HOST || "0.0.0.0";
const ROOT_DIR = __dirname;
const UPLOADS_DIR = path.join(ROOT_DIR, "uploads");
const MAX_JSON_BODY = 8 * 1024 * 1024; // 8 MB (supports compressed image uploads)
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB max saved image

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const COMPRESSIBLE = new Set([".html", ".css", ".js", ".json", ".svg"]);

function createRateLimiter(windowMs, maxRequests) {
  const buckets = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now > entry.resetAt) buckets.delete(key);
    }
  }, Math.max(30000, windowMs));
  timer.unref();

  return (ip) => {
    const now = Date.now();
    let entry = buckets.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, entry);
    }
    entry.count += 1;
    return {
      allowed: entry.count <= maxRequests,
      remaining: Math.max(0, maxRequests - entry.count),
      resetAt: entry.resetAt
    };
  };
}

function getClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function makeEtag(buffer) {
  return `"${crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 20)}"`;
}

function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Powered-By", "Tajlink-Node");
}

function sendBuffer(req, res, status, contentType, rawBuffer, { cacheControl = "no-store", etag } = {}) {
  applySecurityHeaders(res);
  res.setHeader("Cache-Control", cacheControl);
  if (etag) {
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304);
      res.end();
      return;
    }
  }
  const acceptGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
  if (acceptGzip && rawBuffer.length > 1024 && (contentType.startsWith("application/json") || contentType.startsWith("text/") || contentType.includes("javascript") || contentType.includes("svg"))) {
    const gz = zlib.gzipSync(rawBuffer, { level: 6 });
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", gz.length);
    res.writeHead(status);
    res.end(gz);
    return;
  }
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", rawBuffer.length);
  res.writeHead(status);
  res.end(rawBuffer);
}

function sendJson(req, res, status, data, opts = {}) {
  if (Array.isArray(opts.setCookies) && opts.setCookies.length) {
    res.setHeader("Set-Cookie", opts.setCookies);
  }
  const buf = Buffer.from(JSON.stringify(data));
  sendBuffer(req, res, status, "application/json; charset=utf-8", buf, opts);
}

function sendRedirect(res, location, setCookies = []) {
  applySecurityHeaders(res);
  res.setHeader("Cache-Control", "no-store");
  if (setCookies.length) res.setHeader("Set-Cookie", setCookies);
  res.setHeader("Location", location);
  res.writeHead(302);
  res.end();
}

function getCustomerToken(req) {
  const cookies = parseCookies(req.headers.cookie || "");
  return cookies[SESSION_COOKIE_NAME] || "";
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BODY) {
        req.destroy();
        reject(new HttpError(413, "Request payload too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Invalid JSON request body."));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function extractBearer(req) {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) return h.slice(7).trim();
  return "";
}

function saveImageFromDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") throw new HttpError(400, "Image dataUrl is required.");
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new HttpError(400, "Unsupported image format. Use PNG, JPG, WebP, or GIF.");
  const rawExt = match[1].toLowerCase();
  const ext = rawExt === "jpeg" ? "jpg" : rawExt;
  const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
    throw new HttpError(400, "Image must be between 1 byte and 5 MB.");
  }
  const filename = `prod-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buf);
  return { url: `uploads/${filename}`, size: buf.length };
}

function createServer(options = {}) {
  const db = new TajlinkDB(options.dbPath);
  const verifyGoogleCodeFn = typeof options.verifyGoogleCode === "function"
    ? options.verifyGoogleCode
    : exchangeAndVerifyGoogleCode;
  const startedAt = Date.now();

  // Sliding-window rate limiters
  const apiReadLimit = createRateLimiter(60 * 1000, 300);  // 300 req/min/IP
  const apiWriteLimit = createRateLimiter(60 * 1000, 45);  // 45 writes/min/IP
  const authLimit = createRateLimiter(15 * 60 * 1000, 20); // 20 login attempts/15min/IP

  // In-memory public storefront cache (invalidated on every write)
  let storefrontCache = null;
  let cacheHits = 0;
  let cacheMisses = 0;
  const staticCache = new Map();

  function invalidateCache() {
    storefrontCache = null;
  }

  function getStorefrontCached() {
    if (storefrontCache) {
      cacheHits += 1;
      return storefrontCache;
    }
    cacheMisses += 1;
    const data = db.getStorefrontSnapshot();
    const raw = Buffer.from(JSON.stringify(data));
    const gz = zlib.gzipSync(raw, { level: 6 });
    const etag = makeEtag(raw);
    storefrontCache = { raw, gz, etag, generatedAt: new Date().toISOString() };
    return storefrontCache;
  }

  function requireOwner(req) {
    const token = extractBearer(req);
    if (!db.validateSession(token)) {
      throw new HttpError(401, "Owner session expired or unauthorized. Please unlock Owner Studio.");
    }
    return token;
  }

  function getOptionalCustomer(req) {
    const token = getCustomerToken(req);
    if (!token) return null;
    return db.getCustomerBySessionToken(token);
  }

  function requireCustomer(req) {
    const user = getOptionalCustomer(req);
    if (!user) {
      throw new HttpError(401, "Please sign in with Google to continue.");
    }
    return user;
  }

  function serveStaticFile(req, res, urlPath) {
    let relPath = "index.html";
    if (urlPath === "/admin" || urlPath === "/admin/") {
      relPath = "admin.html";
    } else if (urlPath === "/account" || urlPath === "/account/") {
      relPath = "account.html";
    } else if (urlPath !== "/") {
      relPath = urlPath.replace(/^\/+/, "");
    }
    try {
      relPath = decodeURIComponent(relPath);
    } catch {
      sendJson(req, res, 400, { error: "Malformed URL path." });
      return;
    }

    // Block dotfiles, DB files, server source, package.json, test scripts
    const lower = relPath.toLowerCase();
    const blocked =
      lower.startsWith("data/") ||
      lower.startsWith(".") ||
      lower.includes("..") ||
      lower === "server.js" ||
      lower === "db.js" ||
      lower === "google-oauth.js" ||
      lower === "test-api.js" ||
      lower === "package.json" ||
      lower === "package-lock.json";
    if (blocked) {
      sendJson(req, res, 403, { error: "Forbidden." });
      return;
    }

    const absPath = path.resolve(ROOT_DIR, relPath);
    if (!absPath.startsWith(ROOT_DIR)) {
      sendJson(req, res, 403, { error: "Forbidden." });
      return;
    }

    let stat;
    try {
      stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        sendJson(req, res, 404, { error: "Not found." });
        return;
      }
    } catch {
      sendJson(req, res, 404, { error: "Not found." });
      return;
    }

    const ext = path.extname(absPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const isMedia = absPath.startsWith(path.join(ROOT_DIR, "assets")) || absPath.startsWith(UPLOADS_DIR);
    const cacheControl = isMedia
      ? "public, max-age=86400"
      : ext === ".html"
        ? "public, max-age=0, must-revalidate"
        : "public, max-age=300";

    const cacheKey = `${absPath}:${stat.mtimeMs}:${stat.size}`;
    let cached = staticCache.get(cacheKey);
    if (!cached) {
      const raw = fs.readFileSync(absPath);
      const etag = makeEtag(raw);
      const gz = COMPRESSIBLE.has(ext) && raw.length > 1024 ? zlib.gzipSync(raw, { level: 6 }) : null;
      cached = { raw, gz, etag };
      if (staticCache.size > 120) staticCache.clear();
      staticCache.set(cacheKey, cached);
    }

    applySecurityHeaders(res);
    res.setHeader("Cache-Control", cacheControl);
    res.setHeader("ETag", cached.etag);
    if (req.headers["if-none-match"] === cached.etag) {
      res.writeHead(304);
      res.end();
      return;
    }

    const acceptGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
    if (acceptGzip && cached.gz) {
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", cached.gz.length);
      res.writeHead(200);
      res.end(cached.gz);
      return;
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", cached.raw.length);
    res.writeHead(200);
    res.end(cached.raw);
  }

  async function handleApi(req, res, urlObj) {
    const { pathname, searchParams } = urlObj;
    const method = req.method.toUpperCase();
    const ip = getClientIp(req);

    // Rate limiting
    if (pathname === "/api/auth/login" && method === "POST") {
      if (!authLimit(ip).allowed) {
        throw new HttpError(429, "Too many login attempts. Please wait a few minutes and try again.");
      }
    } else if (method !== "GET" && method !== "HEAD") {
      if (!apiWriteLimit(ip).allowed) {
        throw new HttpError(429, "Too many requests. Please slow down briefly.");
      }
    } else {
      if (!apiReadLimit(ip).allowed) {
        throw new HttpError(429, "Rate limit exceeded. Please retry in a moment.");
      }
    }

    // ---------- Public Health ----------
    if (pathname === "/api/health" && method === "GET") {
      const mem = process.memoryUsage();
      sendJson(req, res, 200, {
        status: "ok",
        database: "sqlite-wal",
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        memoryRssMb: Math.round(mem.rss / 1024 / 1024),
        cache: { hits: cacheHits, misses: cacheMisses, warm: Boolean(storefrontCache) },
        timestamp: new Date().toISOString()
      });
      return;
    }

    // ---------- Cached Public Storefront Bootstrap ----------
    if (pathname === "/api/storefront" && method === "GET") {
      const entry = getStorefrontCached();
      applySecurityHeaders(res);
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      res.setHeader("ETag", entry.etag);
      if (req.headers["if-none-match"] === entry.etag) {
        res.writeHead(304);
        res.end();
        return;
      }
      const acceptGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
      if (acceptGzip) {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Vary", "Accept-Encoding");
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Length", entry.gz.length);
        res.writeHead(200);
        res.end(entry.gz);
        return;
      }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Length", entry.raw.length);
      res.writeHead(200);
      res.end(entry.raw);
      return;
    }

    // ---------- Public Catalog & Product Lookup ----------
    if (pathname === "/api/products" && method === "GET") {
      const products = db.listProducts({
        category: searchParams.get("category"),
        q: searchParams.get("q"),
        sort: searchParams.get("sort")
      });
      sendJson(req, res, 200, { products });
      return;
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch && method === "GET") {
      const prod = db.getProduct(decodeURIComponent(prodMatch[1]));
      if (!prod) throw new HttpError(404, "Product not found.");
      sendJson(req, res, 200, { product: prod, reviews: db.listReviews(prod.id) });
      return;
    }

    // ---------- Customer Google OAuth 2.0 ----------
    const secureCookie = isSecureRequest(urlObj.href, req.headers);

    if (pathname === "/api/customer/auth/config" && method === "GET") {
      const cfg = getGoogleConfig();
      const settings = db.getPublicSettings();
      sendJson(req, res, 200, {
        googleAuthConfigured: cfg.configured || typeof options.verifyGoogleCode === "function",
        codEnabled: settings.codEnabled !== false
      });
      return;
    }

    if (pathname === "/api/customer/auth/google/start" && method === "GET") {
      const returnTo = sanitizeReturnTo(searchParams.get("returnTo") || "/");
      const cfg = getGoogleConfig();
      const mockMode = typeof options.verifyGoogleCode === "function";
      if (!cfg.configured && !mockMode) {
        sendRedirect(res, appendQueryParam(returnTo, "auth", "not_configured"));
        return;
      }
      const redirectUri = resolveRedirectUri(urlObj.href, req.headers);
      const { state, stateHash, nonce, codeVerifier, codeChallenge } = generateOAuthChallenge();
      db.createOAuthState({
        stateHash,
        codeVerifier,
        nonce,
        returnTo,
        expiresAt: Date.now() + OAUTH_STATE_TTL_MS
      });
      const authUrl = buildGoogleAuthUrl({
        clientId: cfg.clientId || "test-client-id",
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
      sendRedirect(res, authUrl, [stateCookie]);
      return;
    }

    if (pathname === "/api/customer/auth/google/callback" && method === "GET") {
      const clearOAuthCookie = buildCookie(OAUTH_COOKIE_NAME, "", {
        maxAge: 0,
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie
      });
      const errParam = searchParams.get("error");
      if (errParam) {
        const statusKey = errParam === "access_denied" ? "cancelled" : "error";
        sendRedirect(res, appendQueryParam("/", "auth", statusKey), [clearOAuthCookie]);
        return;
      }

      const code = searchParams.get("code") || "";
      const state = searchParams.get("state") || "";
      const cookies = parseCookies(req.headers.cookie || "");
      const cookieState = cookies[OAUTH_COOKIE_NAME] || "";

      if (!code || !state || !cookieState || !timingSafeEqualStr(state, cookieState)) {
        console.error("[Google OAuth Callback] Missing/mismatched code or state cookie", { hasCode: Boolean(code), hasState: Boolean(state), hasCookieState: Boolean(cookieState) });
        sendRedirect(res, appendQueryParam("/", "auth", "error"), [clearOAuthCookie]);
        return;
      }

      const stored = db.consumeOAuthState(sha256Hex(state));
      if (!stored) {
        console.error("[Google OAuth Callback] OAuth state not found or expired in DB");
        sendRedirect(res, appendQueryParam("/", "auth", "error"), [clearOAuthCookie]);
        return;
      }

      try {
        const redirectUri = resolveRedirectUri(urlObj.href, req.headers);
        const profile = await verifyGoogleCodeFn({
          code,
          codeVerifier: stored.codeVerifier,
          expectedNonce: stored.nonce,
          redirectUri
        });
        if (!profile || profile.emailVerified !== true) {
          throw new Error("Email not verified");
        }
        const user = db.upsertGoogleUser(profile);
        const session = db.createCustomerSession(user.id, req.headers["user-agent"] || "");
        const sessionCookie = buildCookie(SESSION_COOKIE_NAME, session.token, {
          maxAge: Math.floor(SESSION_TTL_MS / 1000),
          httpOnly: true,
          sameSite: "Lax",
          secure: secureCookie
        });
        sendRedirect(res, appendQueryParam(stored.returnTo, "auth", "success"), [clearOAuthCookie, sessionCookie]);
      } catch (err) {
        console.error("[Google OAuth Callback Error]", err?.response?.data || err?.message || err);
        sendRedirect(res, appendQueryParam(stored.returnTo, "auth", "error"), [clearOAuthCookie]);
      }
      return;
    }

    if (pathname === "/api/customer/auth/logout" && method === "POST") {
      const tok = getCustomerToken(req);
      if (tok) db.deleteCustomerSession(tok);
      const clearSessionCookie = buildCookie(SESSION_COOKIE_NAME, "", {
        maxAge: 0,
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie
      });
      sendJson(req, res, 200, { ok: true }, { setCookies: [clearSessionCookie] });
      return;
    }

    if (pathname === "/api/customer/me" && method === "GET") {
      const user = getOptionalCustomer(req);
      if (!user) {
        sendJson(req, res, 200, {
          authenticated: false,
          user: null,
          cart: [],
          cartSummary: null,
          wishlist: [],
          addresses: [],
          orderCount: 0
        });
        return;
      }
      const cartData = db.getHydratedCart(user.id, searchParams.get("promoCode") || "");
      const wishData = db.getHydratedWishlist(user.id);
      const addresses = db.listAddresses(user.id);
      const orders = db.listOrdersForUser(user.id);
      sendJson(req, res, 200, {
        authenticated: true,
        user,
        cart: cartData.items,
        cartSummary: cartData.summary,
        wishlist: wishData.productIds,
        wishlistProducts: wishData.products,
        addresses,
        orderCount: orders.length
      });
      return;
    }

    // ---------- Authenticated Customer Endpoints ----------
    if (pathname.startsWith("/api/customer/")) {
      const user = requireCustomer(req);

      if (pathname === "/api/customer/profile" && method === "PUT") {
        const body = await readJsonBody(req);
        sendJson(req, res, 200, { user: db.updateCustomerProfile(user.id, body) });
        return;
      }

      if (pathname === "/api/customer/account" && method === "DELETE") {
        const body = await readJsonBody(req);
        if (String(body.confirm || "").trim() !== "DELETE") {
          throw new HttpError(400, 'Please confirm account deletion by sending { "confirm": "DELETE" }.');
        }
        db.deleteCustomerAccount(user.id);
        const clearSessionCookie = buildCookie(SESSION_COOKIE_NAME, "", {
          maxAge: 0,
          httpOnly: true,
          sameSite: "Lax",
          secure: secureCookie
        });
        sendJson(req, res, 200, { deleted: true }, { setCookies: [clearSessionCookie] });
        return;
      }

      // Cart
      if (pathname === "/api/customer/cart") {
        if (method === "GET") {
          const data = db.getHydratedCart(user.id, searchParams.get("promoCode") || "");
          sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
          return;
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const data = db.setCartItems(user.id, body.items || []);
          sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
          return;
        }
        if (method === "DELETE") {
          const data = db.clearCart(user.id);
          sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
          return;
        }
      }

      if (pathname === "/api/customer/cart/items" && method === "POST") {
        const body = await readJsonBody(req);
        const data = db.addOrUpdateCartItem(user.id, body);
        sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
        return;
      }

      if (pathname === "/api/customer/cart/merge" && method === "POST") {
        const body = await readJsonBody(req);
        const data = db.mergeGuestCart(user.id, body.items || []);
        sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
        return;
      }

      const cartItemMatch = pathname.match(/^\/api\/customer\/cart\/items\/([^/]+)$/);
      if (cartItemMatch && method === "DELETE") {
        const pid = decodeURIComponent(cartItemMatch[1]);
        const variant = searchParams.has("variant") ? searchParams.get("variant") : null;
        const data = db.removeCartItem(user.id, pid, variant);
        sendJson(req, res, 200, { cart: data.items, cartSummary: data.summary });
        return;
      }

      // Wishlist
      if (pathname === "/api/customer/wishlist" && method === "GET") {
        const data = db.getHydratedWishlist(user.id);
        sendJson(req, res, 200, { wishlist: data.productIds, wishlistProducts: data.products });
        return;
      }

      if (pathname === "/api/customer/wishlist/toggle" && method === "POST") {
        const body = await readJsonBody(req);
        const data = db.toggleWishlistItem(user.id, body.productId);
        sendJson(req, res, 200, { added: data.added, wishlist: data.productIds, wishlistProducts: data.products });
        return;
      }

      if (pathname === "/api/customer/wishlist/merge" && method === "POST") {
        const body = await readJsonBody(req);
        const data = db.mergeWishlist(user.id, body.productIds || []);
        sendJson(req, res, 200, { wishlist: data.productIds, wishlistProducts: data.products });
        return;
      }

      // Addresses
      if (pathname === "/api/customer/addresses") {
        if (method === "GET") {
          sendJson(req, res, 200, { addresses: db.listAddresses(user.id) });
          return;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const address = db.createAddress(user.id, body);
          sendJson(req, res, 201, { address, addresses: db.listAddresses(user.id) });
          return;
        }
      }

      const addrDefMatch = pathname.match(/^\/api\/customer\/addresses\/([^/]+)\/default$/);
      if (addrDefMatch && method === "PATCH") {
        sendJson(req, res, 200, { addresses: db.setDefaultAddress(user.id, decodeURIComponent(addrDefMatch[1])) });
        return;
      }

      const addrMatch = pathname.match(/^\/api\/customer\/addresses\/([^/]+)$/);
      if (addrMatch) {
        const aid = decodeURIComponent(addrMatch[1]);
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const address = db.updateAddress(user.id, aid, body);
          sendJson(req, res, 200, { address, addresses: db.listAddresses(user.id) });
          return;
        }
        if (method === "DELETE") {
          sendJson(req, res, 200, { addresses: db.deleteAddress(user.id, aid) });
          return;
        }
      }

      // Customer Orders
      if (pathname === "/api/customer/orders" && method === "GET") {
        sendJson(req, res, 200, { orders: db.listOrdersForUser(user.id) });
        return;
      }

      const custOrderCancel = pathname.match(/^\/api\/customer\/orders\/([^/]+)\/cancel$/);
      if (custOrderCancel && method === "POST") {
        const body = await readJsonBody(req);
        const order = db.cancelOrderForUser(user.id, decodeURIComponent(custOrderCancel[1]), body.reason || "");
        invalidateCache();
        sendJson(req, res, 200, { order });
        return;
      }

      const custOrderReturn = pathname.match(/^\/api\/customer\/orders\/([^/]+)\/return$/);
      if (custOrderReturn && method === "POST") {
        const body = await readJsonBody(req);
        const order = db.requestReturnForUser(user.id, decodeURIComponent(custOrderReturn[1]), body.reason || "");
        sendJson(req, res, 200, { order });
        return;
      }

      const custOrderMatch = pathname.match(/^\/api\/customer\/orders\/([^/]+)$/);
      if (custOrderMatch && method === "GET") {
        const order = db.getOrderForUser(user.id, decodeURIComponent(custOrderMatch[1]));
        if (!order) throw new HttpError(404, "Order not found in your account.");
        sendJson(req, res, 200, { order });
        return;
      }
    }

    // ---------- Authenticated Reviews ----------
    if (pathname === "/api/reviews" && method === "POST") {
      const user = requireCustomer(req);
      const body = await readJsonBody(req);
      const review = db.createReview(body, user);
      invalidateCache();
      sendJson(req, res, 201, { review });
      return;
    }

    // ---------- Authenticated Order Placement (Atomic Transaction) ----------
    if (pathname === "/api/orders" && method === "POST") {
      const user = requireCustomer(req);
      const body = await readJsonBody(req);
      const order = db.createOrder(body, user);
      invalidateCache();
      sendJson(req, res, 201, { order });
      return;
    }

    if (pathname === "/api/orders/lookup" && method === "GET") {
      const isOwner = db.validateSession(extractBearer(req));
      if (isOwner) {
        const contact = searchParams.get("contact") || "";
        sendJson(req, res, 200, { orders: db.listOrdersByContact(contact) });
        return;
      }
      const user = requireCustomer(req);
      sendJson(req, res, 200, { orders: db.listOrdersForUser(user.id) });
      return;
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch && method === "GET") {
      const orderId = decodeURIComponent(orderMatch[1]);
      const order = db.getOrder(orderId);
      if (!order) throw new HttpError(404, "Order not found.");
      const isOwner = db.validateSession(extractBearer(req));
      const user = isOwner ? null : getOptionalCustomer(req);
      const ownsOrder = user && order.userId && order.userId === user.id;
      if (!isOwner && !ownsOrder) {
        throw new HttpError(403, "You do not have permission to view this order.");
      }
      sendJson(req, res, 200, { order });
      return;
    }

    // ---------- Public Tickets & Tracking ----------
    if (pathname === "/api/tickets" && method === "POST") {
      const body = await readJsonBody(req);
      const ticket = db.createTicket(body);
      sendJson(req, res, 201, { ticket });
      return;
    }

    const trackMatch = pathname.match(/^\/api\/tickets\/track\/([^/]+)$/);
    if (trackMatch && method === "GET") {
      const info = db.trackTicket(decodeURIComponent(trackMatch[1]));
      if (!info) throw new HttpError(404, "No ticket found with that ID.");
      sendJson(req, res, 200, { ticket: info });
      return;
    }

    // ---------- Owner Auth ----------
    if (pathname === "/api/auth/login" && method === "POST") {
      const body = await readJsonBody(req);
      const session = db.createSession(body.pin);
      if (!session) throw new HttpError(401, "Incorrect Owner PIN.");
      sendJson(req, res, 200, session);
      return;
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      db.deleteSession(extractBearer(req));
      sendJson(req, res, 200, { ok: true });
      return;
    }

    if (pathname === "/api/auth/verify" && method === "GET") {
      sendJson(req, res, 200, { authenticated: db.validateSession(extractBearer(req)) });
      return;
    }

    // ---------- Protected Owner Admin Endpoints ----------
    if (pathname.startsWith("/api/admin/")) {
      requireOwner(req);

      if (pathname === "/api/admin/dashboard" && method === "GET") {
        const mem = process.memoryUsage();
        sendJson(req, res, 200, {
          ...db.getDashboardData(),
          server: {
            engine: "Node.js + SQLite WAL",
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
            memoryRssMb: Math.round(mem.rss / 1024 / 1024),
            cacheHits,
            cacheMisses
          }
        });
        return;
      }

      if (pathname === "/api/admin/notifications/seen" && method === "POST") {
        const body = await readJsonBody(req);
        const unread = db.markSectionSeen(body.section || "all");
        sendJson(req, res, 200, { unread });
        return;
      }

      if (pathname === "/api/admin/upload" && method === "POST") {
        const body = await readJsonBody(req);
        const saved = saveImageFromDataUrl(body.dataUrl);
        sendJson(req, res, 201, saved);
        return;
      }

      // Products CRUD
      if (pathname === "/api/admin/products" && method === "POST") {
        const body = await readJsonBody(req);
        const product = db.upsertProduct(null, body);
        invalidateCache();
        sendJson(req, res, 201, { product });
        return;
      }

      const admProdQuick = pathname.match(/^\/api\/admin\/products\/([^/]+)\/quick$/);
      if (admProdQuick && method === "PATCH") {
        const body = await readJsonBody(req);
        const product = db.quickUpdateProduct(decodeURIComponent(admProdQuick[1]), body);
        invalidateCache();
        sendJson(req, res, 200, { product });
        return;
      }

      const admProdMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
      if (admProdMatch) {
        const pid = decodeURIComponent(admProdMatch[1]);
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const product = db.upsertProduct(pid, body);
          invalidateCache();
          sendJson(req, res, 200, { product });
          return;
        }
        if (method === "DELETE") {
          const result = db.deleteProduct(pid);
          invalidateCache();
          sendJson(req, res, 200, result);
          return;
        }
      }

      // Categories CRUD
      if (pathname === "/api/admin/categories" && method === "POST") {
        const body = await readJsonBody(req);
        const category = db.createCategory(body.label);
        invalidateCache();
        sendJson(req, res, 201, { category, categories: db.listCategories() });
        return;
      }

      if (pathname === "/api/admin/categories/reorder" && method === "POST") {
        const body = await readJsonBody(req);
        const categories = db.reorderCategories(body.orderedIds);
        invalidateCache();
        sendJson(req, res, 200, { categories });
        return;
      }

      const admCatMatch = pathname.match(/^\/api\/admin\/categories\/([^/]+)$/);
      if (admCatMatch) {
        const cid = decodeURIComponent(admCatMatch[1]);
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const category = db.renameCategory(cid, body.label);
          invalidateCache();
          sendJson(req, res, 200, { category, categories: db.listCategories() });
          return;
        }
        if (method === "DELETE") {
          const result = db.deleteCategory(cid);
          invalidateCache();
          sendJson(req, res, 200, { ...result, categories: db.listCategories() });
          return;
        }
      }

      // Orders (status, payment status, courier, tracking number, optional restock)
      const admOrderStatus = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
      if (admOrderStatus && method === "PATCH") {
        const body = await readJsonBody(req);
        const order = db.updateOrder(decodeURIComponent(admOrderStatus[1]), body);
        if (body.restock) invalidateCache();
        sendJson(req, res, 200, { order });
        return;
      }

      const admOrderUpdate = pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
      if (admOrderUpdate && (method === "PATCH" || method === "PUT")) {
        const body = await readJsonBody(req);
        const order = db.updateOrder(decodeURIComponent(admOrderUpdate[1]), body);
        if (body.restock) invalidateCache();
        sendJson(req, res, 200, { order });
        return;
      }

      // Reviews
      const admRevReply = pathname.match(/^\/api\/admin\/reviews\/([^/]+)\/reply$/);
      if (admRevReply && method === "PATCH") {
        const body = await readJsonBody(req);
        const review = db.replyReview(decodeURIComponent(admRevReply[1]), body.reply);
        invalidateCache();
        sendJson(req, res, 200, { review });
        return;
      }

      const admRevMatch = pathname.match(/^\/api\/admin\/reviews\/([^/]+)$/);
      if (admRevMatch && method === "DELETE") {
        const result = db.deleteReview(decodeURIComponent(admRevMatch[1]));
        invalidateCache();
        sendJson(req, res, 200, result);
        return;
      }

      // Tickets
      const admTicketStatus = pathname.match(/^\/api\/admin\/tickets\/([^/]+)\/status$/);
      if (admTicketStatus && method === "PATCH") {
        const body = await readJsonBody(req);
        const ticket = db.updateTicketStatus(decodeURIComponent(admTicketStatus[1]), body.status);
        sendJson(req, res, 200, { ticket });
        return;
      }

      // Customers
      if (pathname === "/api/admin/customers" && method === "GET") {
        sendJson(req, res, 200, { customers: db.listCustomersAdmin(searchParams.get("q") || "") });
        return;
      }

      const admCustMatch = pathname.match(/^\/api\/admin\/customers\/([^/]+)$/);
      if (admCustMatch && method === "GET") {
        sendJson(req, res, 200, db.getCustomerDetailAdmin(decodeURIComponent(admCustMatch[1])));
        return;
      }

      // Settings & Backup
      if (pathname === "/api/admin/settings" && method === "PUT") {
        const body = await readJsonBody(req);
        const settings = db.updateSettings(body);
        invalidateCache();
        sendJson(req, res, 200, { settings });
        return;
      }

      if (pathname === "/api/admin/export" && method === "GET") {
        sendJson(req, res, 200, db.exportAll());
        return;
      }

      if (pathname === "/api/admin/import" && method === "POST") {
        const body = await readJsonBody(req);
        const dashboard = db.importAll(body);
        invalidateCache();
        sendJson(req, res, 200, dashboard);
        return;
      }

      if (pathname === "/api/admin/reset" && method === "POST") {
        db.seedIfEmpty(true);
        invalidateCache();
        sendJson(req, res, 200, db.getDashboardData());
        return;
      }
    }

    throw new HttpError(404, `API endpoint not found: ${method} ${pathname}`);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (urlObj.pathname.startsWith("/api/")) {
        await handleApi(req, res, urlObj);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(req, res, 405, { error: "Method not allowed." });
        return;
      }
      serveStaticFile(req, res, urlObj.pathname);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) {
        console.error(`[${new Date().toISOString()}] Server error:`, err);
      }
      if (!res.headersSent) {
        sendJson(req, res, status, { error: status >= 500 ? "Internal server error." : err.message });
      }
    }
  });

  // Tune keep-alive for snappy repeated requests & reverse proxy compatibility
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  return { server, db, invalidateCache };
}

if (require.main === module) {
  const { server, db } = createServer();

  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}. Closing server and SQLite WAL cleanly...`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  server.listen(PORT, HOST, () => {
    console.log(`=========================================================`);
    console.log(`  Tajlink Handicraft Server running!`);
    console.log(`  Storefront : http://localhost:${PORT}`);
    console.log(`  Admin Page : http://localhost:${PORT}/admin`);
    console.log(`  Health API : http://localhost:${PORT}/api/health`);
    console.log(`  Database   : SQLite WAL (data/tajlink.db)`);
    console.log(`  Uploads    : ./uploads/`);
    console.log(`=========================================================`);
  });
}

module.exports = { createServer };
