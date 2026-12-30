/* ==========================================================================
   TAJLINK HANDICRAFT — SQLite Database Layer (WAL Mode · ACID Transactions)
   Uses Node.js built-in node:sqlite (zero external dependencies)
   ========================================================================== */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DATA_DIR = path.join(__dirname, "data");
const DEFAULT_DB_PATH = process.env.TAJLINK_DB_PATH || path.join(DATA_DIR, "tajlink.db");
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const CUSTOMER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const CANONICAL_ORDER_STATUSES = [
  "Order Placed",
  "Payment Confirmed",
  "Processing",
  "Shipped",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
  "Return Requested",
  "Refunded"
];
const ALLOWED_ORDER_STATUSES = new Set([...CANONICAL_ORDER_STATUSES, "Placed", "Packed"]);
const ALLOWED_PAYMENT_STATUSES = new Set(["Pending", "Paid", "Failed", "Refunded"]);
const ALLOWED_PAYMENTS = new Set(["Cash on Delivery (COD)", "UPI / QR Instant", "Bank Transfer / NEFT"]);

function normalizeStatusDisplay(status) {
  if (status === "Placed") return "Order Placed";
  if (status === "Packed") return "Processing";
  return status;
}

const ORDER_ID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function generateOrderId() {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const bytes = crypto.randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += ORDER_ID_ALPHABET[bytes[i] % ORDER_ID_ALPHABET.length];
  }
  return `TLH-${ymd}-${suffix}`;
}

function parseJsonSafe(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function loadSeedData() {
  const seedFile = path.join(__dirname, "data.js");
  const code = fs.readFileSync(seedFile, "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "data.js" });
  return {
    settings: sandbox.window.TAJLINK_DEFAULT_SETTINGS,
    categories: sandbox.window.TAJLINK_CATEGORIES,
    products: sandbox.window.TAJLINK_DEFAULT_PRODUCTS,
    reviews: sandbox.window.TAJLINK_DEFAULT_REVIEWS,
    orders: sandbox.window.TAJLINK_DEFAULT_ORDERS,
    tickets: sandbox.window.TAJLINK_DEFAULT_TICKETS
  };
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(pin), salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function verifyPin(pin, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;
  if (!storedHash.startsWith("scrypt:")) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(String(pin), salt, 64);
  const expected = Buffer.from(hexHash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function slugifyCategoryId(label, existingIds) {
  const base =
    String(label || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "category";
  let id = base;
  let n = 2;
  while (id === "all" || existingIds.has(id)) {
    id = `${base}-${n++}`;
  }
  return id;
}

class TajlinkDB {
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    this.initSchema();
    this.seedIfEmpty();
  }

  configurePragmas() {
    // High-concurrency WAL settings for fast parallel reads & reliable writes
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
    `);
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        price REAL NOT NULL CHECK (price > 0),
        mrp REAL NOT NULL DEFAULT 0 CHECK (mrp >= 0),
        unit TEXT NOT NULL DEFAULT 'Piece',
        moq INTEGER NOT NULL DEFAULT 1 CHECK (moq >= 1),
        stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
        sku TEXT NOT NULL DEFAULT '',
        badge TEXT NOT NULL DEFAULT '',
        featured INTEGER NOT NULL DEFAULT 0,
        image TEXT NOT NULL DEFAULT 'assets/images/placeholder-marble.svg',
        description TEXT NOT NULL DEFAULT '',
        specs_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category) REFERENCES categories(id) ON UPDATE CASCADE
      );

      CREATE TABLE IF NOT EXISTS reviews (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        author TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
        title TEXT NOT NULL,
        comment TEXT NOT NULL,
        date TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 1,
        reply TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        addr_line1 TEXT NOT NULL,
        addr_area TEXT NOT NULL DEFAULT '',
        addr_city TEXT NOT NULL,
        addr_state TEXT NOT NULL,
        addr_pincode TEXT NOT NULL,
        addr_type TEXT NOT NULL DEFAULT 'Home',
        addr_notes TEXT NOT NULL DEFAULT '',
        payment_method TEXT NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'Pending',
        status TEXT NOT NULL DEFAULT 'Placed',
        tracking_number TEXT NOT NULL DEFAULT '',
        courier TEXT NOT NULL DEFAULT '',
        promo_code TEXT NOT NULL DEFAULT '',
        subtotal REAL NOT NULL,
        discount REAL NOT NULL DEFAULT 0,
        shipping REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        name TEXT NOT NULL,
        price REAL NOT NULL,
        qty INTEGER NOT NULL CHECK (qty >= 1),
        image TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        rating INTEGER,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        order_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Open',
        date TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_uid TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        profile_picture TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        date_of_birth TEXT NOT NULL DEFAULT '',
        gender TEXT NOT NULL DEFAULT '',
        email_verified INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS oauth_states (
        state_hash TEXT PRIMARY KEY,
        code_verifier TEXT NOT NULL,
        nonce TEXT NOT NULL,
        return_to TEXT NOT NULL DEFAULT '/',
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_addresses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        house_line TEXT NOT NULL,
        street_area TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL,
        state TEXT NOT NULL,
        pincode TEXT NOT NULL,
        landmark TEXT NOT NULL DEFAULT '',
        address_type TEXT NOT NULL DEFAULT 'Home',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS carts (
        id TEXT PRIMARY KEY,
        user_id TEXT UNIQUE NOT NULL,
        items TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS wishlists (
        id TEXT PRIMARY KEY,
        user_id TEXT UNIQUE NOT NULL,
        product_ids TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
      CREATE INDEX IF NOT EXISTS idx_products_featured ON products(featured DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
      CREATE INDEX IF NOT EXISTS idx_reviews_date ON reviews(date DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
      CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(sort_order ASC);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(LOWER(email));
      CREATE INDEX IF NOT EXISTS idx_users_google_uid ON users(google_uid);
      CREATE INDEX IF NOT EXISTS idx_customer_sessions_user ON customer_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_customer_sessions_exp ON customer_sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_oauth_states_exp ON oauth_states(expires_at);
      CREATE INDEX IF NOT EXISTS idx_user_addresses_user ON user_addresses(user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_user_addresses_single_default ON user_addresses(user_id) WHERE is_default = 1;
    `);
    this.migrateOrdersSchema();
  }

  migrateOrdersSchema() {
    const cols = new Set(
      this.db.prepare("PRAGMA table_info(orders)").all().map((c) => c.name)
    );
    if (!cols.has("payment_status")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'Pending'");
    }
    if (!cols.has("tracking_number")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN tracking_number TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has("courier")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN courier TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has("updated_at")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has("user_id")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN user_id TEXT");
    }
    if (!cols.has("return_reason")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN return_reason TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has("status_history")) {
      this.db.exec("ALTER TABLE orders ADD COLUMN status_history TEXT NOT NULL DEFAULT '[]'");
    }
    const revCols = new Set(
      this.db.prepare("PRAGMA table_info(reviews)").all().map((c) => c.name)
    );
    if (!revCols.has("user_id")) {
      this.db.exec("ALTER TABLE reviews ADD COLUMN user_id TEXT");
    }
    // Create indexes on columns that may have just been added via ALTER TABLE
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(user_id);
      UPDATE orders SET updated_at = created_at WHERE updated_at = '';
    `);
  }

  runInTransaction(fn, immediate = false) {
    this.db.exec(immediate ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors if transaction already aborted
      }
      throw err;
    }
  }

  seedIfEmpty(force = false) {
    const countRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM products").get();
    const catRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM categories").get();
    if (!force && (countRow.cnt > 0 || catRow.cnt > 0)) {
      // Ensure pin hash exists even on migrated DB
      if (!this.getSettingRaw("ownerPinHash")) {
        const seed = loadSeedData();
        this.setSettingRaw("ownerPinHash", hashPin(seed.settings.ownerPin || "1234"));
      }
      return false;
    }

    const seed = loadSeedData();
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      if (force) {
        this.db.exec(`
          DELETE FROM order_items;
          DELETE FROM orders;
          DELETE FROM reviews;
          DELETE FROM tickets;
          DELETE FROM products;
          DELETE FROM categories;
          DELETE FROM settings;
        `);
      }

      const publicSettings = { ...seed.settings };
      const rawPin = publicSettings.ownerPin || "1234";
      delete publicSettings.ownerPin;

      this.setSettingRaw("publicSettings", JSON.stringify(publicSettings));
      this.setSettingRaw("ownerPinHash", hashPin(rawPin));

      const insCat = this.db.prepare(
        "INSERT INTO categories (id, label, sort_order, created_at) VALUES (?, ?, ?, ?)"
      );
      seed.categories.forEach((c, idx) => {
        insCat.run(c.id, c.label, idx, now);
      });

      const insProd = this.db.prepare(`
        INSERT INTO products (
          id, name, subtitle, category, price, mrp, unit, moq, stock,
          sku, badge, featured, image, description, specs_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      seed.products.forEach((p, idx) => {
        const ts = new Date(Date.now() - idx * 1000).toISOString();
        insProd.run(
          p.id,
          p.name,
          p.subtitle || "",
          p.category,
          Number(p.price),
          Number(p.mrp || 0),
          p.unit || "Piece",
          Math.max(1, Number(p.moq) || 1),
          Math.max(0, Number(p.stock) || 0),
          p.sku || "",
          p.badge || "",
          p.featured ? 1 : 0,
          p.image || "assets/images/placeholder-marble.svg",
          p.description || "",
          JSON.stringify(p.specs || {}),
          ts,
          ts
        );
      });

      const insRev = this.db.prepare(`
        INSERT INTO reviews (
          id, product_id, author, location, rating, title, comment, date, verified, reply, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      seed.reviews.forEach((r) => {
        insRev.run(
          r.id,
          r.productId,
          r.author,
          r.location || "",
          Math.max(1, Math.min(5, Number(r.rating) || 5)),
          r.title,
          r.comment,
          r.date || now.slice(0, 10),
          r.verified ? 1 : 0,
          r.reply || "",
          now
        );
      });

      const insOrder = this.db.prepare(`
        INSERT INTO orders (
          id, date, customer_name, customer_phone, customer_email,
          addr_line1, addr_area, addr_city, addr_state, addr_pincode,
          addr_type, addr_notes, payment_method, payment_status, status,
          tracking_number, courier, promo_code,
          subtotal, discount, shipping, total, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insItem = this.db.prepare(`
        INSERT INTO order_items (order_id, product_id, name, price, qty, image)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      seed.orders.forEach((o) => {
        const payStatus = o.paymentStatus || (String(o.paymentMethod || "").includes("UPI") ? "Paid" : "Pending");
        insOrder.run(
          o.id,
          o.date || now,
          o.customer.name,
          o.customer.phone,
          o.customer.email,
          o.address.line1,
          o.address.area || "",
          o.address.city,
          o.address.state,
          o.address.pincode,
          o.address.type || "Home",
          o.address.notes || "",
          o.paymentMethod,
          payStatus,
          o.status || "Placed",
          o.trackingNumber || "",
          o.courier || "",
          o.promoCode || "",
          Number(o.subtotal || 0),
          Number(o.discount || 0),
          Number(o.shipping || 0),
          Number(o.total || 0),
          o.date || now,
          o.updatedAt || o.date || now
        );
        (o.items || []).forEach((it) => {
          insItem.run(o.id, it.id, it.name, Number(it.price), Number(it.qty), it.image || "");
        });
      });

      const insTicket = this.db.prepare(`
        INSERT INTO tickets (
          id, type, name, email, phone, rating, subject, message, order_id, status, date, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      seed.tickets.forEach((t) => {
        insTicket.run(
          t.id,
          t.type,
          t.name,
          t.email,
          t.phone || "",
          t.rating == null ? null : Number(t.rating),
          t.subject,
          t.message,
          t.orderId || "",
          t.status || "Open",
          t.date || now.slice(0, 10),
          now
        );
      });
    }, true);

    return true;
  }

  getSettingRaw(key) {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    return row ? row.value : null;
  }

  setSettingRaw(key, value) {
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(key, String(value));
  }

  /* ---------- Row Mappers ---------- */
  mapProduct(row) {
    if (!row) return null;
    let specs = {};
    try {
      specs = JSON.parse(row.specs_json || "{}");
    } catch {
      specs = {};
    }
    return {
      id: row.id,
      name: row.name,
      subtitle: row.subtitle,
      category: row.category,
      price: Number(row.price),
      mrp: Number(row.mrp),
      unit: row.unit,
      moq: Number(row.moq),
      stock: Number(row.stock),
      sku: row.sku,
      badge: row.badge,
      featured: Boolean(row.featured),
      image: row.image,
      description: row.description,
      specs
    };
  }

  mapReview(row) {
    return {
      id: row.id,
      productId: row.product_id,
      author: row.author,
      location: row.location,
      rating: Number(row.rating),
      title: row.title,
      comment: row.comment,
      date: row.date,
      verified: Boolean(row.verified),
      reply: row.reply
    };
  }

  mapTicket(row) {
    return {
      id: row.id,
      type: row.type,
      name: row.name,
      email: row.email,
      phone: row.phone,
      rating: row.rating == null ? null : Number(row.rating),
      subject: row.subject,
      message: row.message,
      orderId: row.order_id,
      status: row.status,
      date: row.date
    };
  }

  mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      googleUid: row.google_uid,
      fullName: row.full_name,
      email: row.email,
      profilePicture: row.profile_picture || "",
      phone: row.phone || "",
      dateOfBirth: row.date_of_birth || "",
      gender: row.gender || "",
      emailVerified: Boolean(row.email_verified),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at
    };
  }

  mapAddress(row) {
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      fullName: row.full_name,
      phone: row.phone,
      houseLine: row.house_line,
      streetArea: row.street_area || "",
      city: row.city,
      state: row.state,
      pincode: row.pincode,
      landmark: row.landmark || "",
      addressType: row.address_type || "Home",
      isDefault: Boolean(row.is_default),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  mapOrder(row, items) {
    const rawHistory = parseJsonSafe(row.status_history, []);
    const statusHistory = Array.isArray(rawHistory) && rawHistory.length
      ? rawHistory
      : [{ status: normalizeStatusDisplay(row.status), at: row.date, note: "Order recorded" }];
    return {
      id: row.id,
      userId: row.user_id || null,
      date: row.date,
      customer: {
        name: row.customer_name,
        phone: row.customer_phone,
        email: row.customer_email
      },
      address: {
        line1: row.addr_line1,
        area: row.addr_area,
        city: row.addr_city,
        state: row.addr_state,
        pincode: row.addr_pincode,
        type: row.addr_type,
        notes: row.addr_notes
      },
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status || "Pending",
      status: normalizeStatusDisplay(row.status),
      trackingNumber: row.tracking_number || "",
      courier: row.courier || "",
      returnReason: row.return_reason || "",
      statusHistory,
      updatedAt: row.updated_at || row.date,
      promoCode: row.promo_code,
      items: items.map((it) => ({
        id: it.product_id,
        name: it.name,
        price: Number(it.price),
        qty: Number(it.qty),
        image: it.image
      })),
      subtotal: Number(row.subtotal),
      discount: Number(row.discount),
      shipping: Number(row.shipping),
      total: Number(row.total)
    };
  }

  /* ---------- Settings ---------- */
  getPublicSettings() {
    const raw = this.getSettingRaw("publicSettings");
    const parsed = raw ? JSON.parse(raw) : {};
    delete parsed.ownerPin;
    delete parsed.ownerPinHash;
    if (parsed.codEnabled === undefined) parsed.codEnabled = true;
    return parsed;
  }

  updateSettings(patch) {
    const current = this.getPublicSettings();
    const next = {
      ...current,
      businessName: String(patch.businessName ?? current.businessName).trim() || current.businessName,
      tagline: String(patch.tagline ?? current.tagline).trim(),
      ownerName: String(patch.ownerName ?? current.ownerName).trim() || current.ownerName,
      phone: String(patch.phone ?? current.phone).trim(),
      whatsapp: String(patch.whatsapp ?? current.whatsapp).trim(),
      email: String(patch.email ?? current.email).trim(),
      supportEmail: String(patch.supportEmail ?? current.supportEmail).trim(),
      address: String(patch.address ?? current.address).trim(),
      hours: String(patch.hours ?? current.hours).trim(),
      gstStatus: String(patch.gstStatus ?? current.gstStatus).trim() || "GST Verified",
      gstNumber: String(patch.gstNumber ?? current.gstNumber).trim(),
      freeShippingThreshold: Math.max(0, Number(patch.freeShippingThreshold ?? current.freeShippingThreshold) || 0),
      shippingFee: Math.max(0, Number(patch.shippingFee ?? current.shippingFee) || 0),
      usdRate: Math.max(1, Number(patch.usdRate ?? current.usdRate) || 84),
      promoCode: String(patch.promoCode ?? current.promoCode ?? "TAJ10").trim().toUpperCase(),
      promoDiscountPercent: Math.max(0, Math.min(90, Number(patch.promoDiscountPercent ?? current.promoDiscountPercent) || 0)),
      upiId: String(patch.upiId ?? current.upiId ?? "tajlinkhandicraft@okaxis").trim(),
      upiQrImage: String(patch.upiQrImage ?? current.upiQrImage ?? "").trim(),
      upiNote: String(patch.upiNote ?? current.upiNote ?? "").trim(),
      codEnabled: patch.codEnabled === undefined ? current.codEnabled !== false : Boolean(patch.codEnabled),
      socials: {
        ...(current.socials || {}),
        ...(patch.socials || {})
      }
    };
    this.runInTransaction(() => {
      this.setSettingRaw("publicSettings", JSON.stringify(next));
      if (patch.newOwnerPin && String(patch.newOwnerPin).trim().length >= 4) {
        this.setSettingRaw("ownerPinHash", hashPin(String(patch.newOwnerPin).trim()));
      }
    }, true);
    return next;
  }

  /* ---------- Auth Sessions ---------- */
  createSession(pin) {
    const hash = this.getSettingRaw("ownerPinHash");
    if (!verifyPin(pin, hash)) return null;

    this.pruneExpiredSessions();
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    this.db
      .prepare("INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
      .run(tokenHash, now, now + SESSION_TTL_MS);
    return { token, expiresAt: now + SESSION_TTL_MS };
  }

  validateSession(token) {
    if (!token || typeof token !== "string") return false;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const row = this.db.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
    if (!row) return false;
    if (row.expires_at < Date.now()) {
      this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return false;
    }
    return true;
  }

  deleteSession(token) {
    if (!token) return;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  pruneExpiredSessions() {
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  }

  /* ---------- Categories ---------- */
  listCategories() {
    return this.db
      .prepare("SELECT id, label, sort_order FROM categories ORDER BY sort_order ASC, created_at ASC")
      .all()
      .map((r) => ({ id: r.id, label: r.label }));
  }

  createCategory(label) {
    const clean = String(label || "").trim();
    if (!clean) throw new HttpError(400, "Category name is required.");
    const existing = this.listCategories();
    if (existing.some((c) => c.id !== "all" && c.label.toLowerCase() === clean.toLowerCase())) {
      throw new HttpError(409, `Category "${clean}" already exists.`);
    }
    const id = slugifyCategoryId(clean, new Set(existing.map((c) => c.id)));
    const maxOrder = this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories").get().m;
    this.db
      .prepare("INSERT INTO categories (id, label, sort_order, created_at) VALUES (?, ?, ?, ?)")
      .run(id, clean, maxOrder + 1, new Date().toISOString());
    return { id, label: clean };
  }

  renameCategory(id, label) {
    const clean = String(label || "").trim();
    if (!clean) throw new HttpError(400, "Category name cannot be empty.");
    const existing = this.db.prepare("SELECT id FROM categories WHERE id = ?").get(id);
    if (!existing) throw new HttpError(404, "Category not found.");
    if (id !== "all") {
      const dup = this.db
        .prepare("SELECT id FROM categories WHERE id != ? AND id != 'all' AND LOWER(label) = LOWER(?)")
        .get(id, clean);
      if (dup) throw new HttpError(409, `Another category named "${clean}" already exists.`);
    }
    this.db.prepare("UPDATE categories SET label = ? WHERE id = ?").run(clean, id);
    return { id, label: clean };
  }

  reorderCategories(orderedIds) {
    if (!Array.isArray(orderedIds) || !orderedIds.length) {
      throw new HttpError(400, "orderedIds array is required.");
    }
    const existing = this.listCategories().map((c) => c.id);
    const seen = new Set(["all"]);
    const finalOrder = ["all"];
    for (const id of orderedIds) {
      if (id !== "all" && existing.includes(id) && !seen.has(id)) {
        seen.add(id);
        finalOrder.push(id);
      }
    }
    for (const id of existing) {
      if (!seen.has(id)) finalOrder.push(id);
    }
    this.runInTransaction(() => {
      const upd = this.db.prepare("UPDATE categories SET sort_order = ? WHERE id = ?");
      finalOrder.forEach((id, idx) => upd.run(idx, id));
    }, true);
    return this.listCategories();
  }

  deleteCategory(id) {
    if (id === "all") throw new HttpError(400, 'Cannot delete the pinned "All" category.');
    return this.runInTransaction(() => {
      const editable = this.listCategories().filter((c) => c.id !== "all");
      if (editable.length <= 1) throw new HttpError(400, "Keep at least one product category.");
      const target = editable.find((c) => c.id === id);
      if (!target) throw new HttpError(404, "Category not found.");
      const fallback = editable.find((c) => c.id !== id);
      const reassigned = this.db
        .prepare("UPDATE products SET category = ?, updated_at = ? WHERE category = ?")
        .run(fallback.id, new Date().toISOString(), id).changes;
      this.db.prepare("DELETE FROM categories WHERE id = ?").run(id);
      return { deleted: id, reassignedTo: fallback.id, reassignedCount: reassigned };
    }, true);
  }

  /* ---------- Products ---------- */
  listProducts({ category, q, sort } = {}) {
    const clauses = [];
    const params = [];
    if (category && category !== "all") {
      clauses.push("category = ?");
      params.push(category);
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim().toLowerCase()}%`;
      clauses.push("(LOWER(name) LIKE ? OR LOWER(subtitle) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)");
      params.push(like, like, like, like);
    }
    let orderSql = "featured DESC, created_at DESC";
    if (sort === "price-asc") orderSql = "price ASC";
    else if (sort === "price-desc") orderSql = "price DESC";
    else if (sort === "name") orderSql = "LOWER(name) ASC";

    const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db.prepare(`SELECT * FROM products ${whereSql} ORDER BY ${orderSql}`).all(...params);
    return rows.map((r) => this.mapProduct(r));
  }

  getProduct(id) {
    return this.mapProduct(this.db.prepare("SELECT * FROM products WHERE id = ?").get(id));
  }

  upsertProduct(id, payload) {
    const name = String(payload.name || "").trim();
    const price = Number(payload.price);
    if (!name) throw new HttpError(400, "Product name is required.");
    if (!Number.isFinite(price) || price <= 0) throw new HttpError(400, "Valid selling price (> 0) is required.");

    const category = String(payload.category || "").trim();
    const catRow = this.db.prepare("SELECT id FROM categories WHERE id = ? AND id != 'all'").get(category);
    if (!catRow) throw new HttpError(400, "Please choose a valid product category.");

    const now = new Date().toISOString();
    const prodId = id || payload.id || `prod-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    const existing = this.db.prepare("SELECT id, created_at FROM products WHERE id = ?").get(prodId);

    const record = {
      id: prodId,
      name,
      subtitle: String(payload.subtitle || "").trim(),
      category,
      price,
      mrp: Math.max(0, Number(payload.mrp) || 0),
      unit: String(payload.unit || "Piece").trim() || "Piece",
      moq: Math.max(1, Math.floor(Number(payload.moq) || 1)),
      stock: Math.max(0, Math.floor(Number(payload.stock) || 0)),
      sku: String(payload.sku || "").trim(),
      badge: String(payload.badge || "").trim(),
      featured: payload.featured ? 1 : 0,
      image: String(payload.image || "assets/images/placeholder-marble.svg").trim(),
      description: String(payload.description || "").trim(),
      specs_json: JSON.stringify(payload.specs && typeof payload.specs === "object" ? payload.specs : {})
    };

    if (existing) {
      this.db
        .prepare(`
          UPDATE products SET
            name = ?, subtitle = ?, category = ?, price = ?, mrp = ?, unit = ?,
            moq = ?, stock = ?, sku = ?, badge = ?, featured = ?, image = ?,
            description = ?, specs_json = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(
          record.name, record.subtitle, record.category, record.price, record.mrp,
          record.unit, record.moq, record.stock, record.sku, record.badge,
          record.featured, record.image, record.description, record.specs_json,
          now, prodId
        );
    } else {
      this.db
        .prepare(`
          INSERT INTO products (
            id, name, subtitle, category, price, mrp, unit, moq, stock,
            sku, badge, featured, image, description, specs_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          record.id, record.name, record.subtitle, record.category, record.price,
          record.mrp, record.unit, record.moq, record.stock, record.sku,
          record.badge, record.featured, record.image, record.description,
          record.specs_json, now, now
        );
    }

    return this.getProduct(prodId);
  }

  quickUpdateProduct(id, patch) {
    const existing = this.getProduct(id);
    if (!existing) throw new HttpError(404, "Product not found.");
    const nextPrice = patch.price !== undefined ? Number(patch.price) : existing.price;
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      throw new HttpError(400, "Price must be greater than 0.");
    }
    const nextCat = patch.category !== undefined ? String(patch.category) : existing.category;
    const catRow = this.db.prepare("SELECT id FROM categories WHERE id = ? AND id != 'all'").get(nextCat);
    if (!catRow) throw new HttpError(400, "Invalid category.");

    const nextMrp = patch.mrp !== undefined ? Math.max(0, Number(patch.mrp) || 0) : existing.mrp;
    const nextStock = patch.stock !== undefined ? Math.max(0, Math.floor(Number(patch.stock) || 0)) : existing.stock;
    const nextMoq = patch.moq !== undefined ? Math.max(1, Math.floor(Number(patch.moq) || 1)) : existing.moq;

    this.db
      .prepare("UPDATE products SET category = ?, price = ?, mrp = ?, stock = ?, moq = ?, updated_at = ? WHERE id = ?")
      .run(nextCat, nextPrice, nextMrp, nextStock, nextMoq, new Date().toISOString(), id);

    return this.getProduct(id);
  }

  deleteProduct(id) {
    const info = this.db.prepare("DELETE FROM products WHERE id = ?").run(id);
    if (!info.changes) throw new HttpError(404, "Product not found.");
    return { deleted: id };
  }

  /* ---------- Reviews ---------- */
  listReviews(productId) {
    const rows = productId
      ? this.db.prepare("SELECT * FROM reviews WHERE product_id = ? ORDER BY date DESC, created_at DESC").all(productId)
      : this.db.prepare("SELECT * FROM reviews ORDER BY date DESC, created_at DESC").all();
    return rows.map((r) => this.mapReview(r));
  }

  createReview(payload, authUser = null) {
    const productId = String(payload.productId || "").trim();
    const author = String(payload.author || (authUser ? authUser.fullName : "")).trim();
    const title = String(payload.title || "").trim();
    const comment = String(payload.comment || "").trim();
    const rating = Math.max(1, Math.min(5, Math.round(Number(payload.rating) || 5)));

    if (!this.getProduct(productId)) throw new HttpError(400, "Selected product does not exist.");
    if (!author || !title || !comment) throw new HttpError(400, "Author, headline, and review comment are required.");

    const now = new Date().toISOString();
    const id = `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    const userId = authUser ? authUser.id : null;
    this.db
      .prepare(`
        INSERT INTO reviews (id, product_id, user_id, author, location, rating, title, comment, date, verified, reply, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, productId, userId, author, String(payload.location || "").trim(), rating, title, comment, now.slice(0, 10), 1, "", now);

    return this.mapReview(this.db.prepare("SELECT * FROM reviews WHERE id = ?").get(id));
  }

  replyReview(id, reply) {
    const info = this.db.prepare("UPDATE reviews SET reply = ? WHERE id = ?").run(String(reply || "").trim(), id);
    if (!info.changes) throw new HttpError(404, "Review not found.");
    return this.mapReview(this.db.prepare("SELECT * FROM reviews WHERE id = ?").get(id));
  }

  deleteReview(id) {
    const info = this.db.prepare("DELETE FROM reviews WHERE id = ?").run(id);
    if (!info.changes) throw new HttpError(404, "Review not found.");
    return { deleted: id };
  }

  /* ---------- Orders (Atomic Stock Decrement & Server-Side Totals) ---------- */
  createOrder(payload, authUser = null) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const settings = this.getPublicSettings();
    if (!items.length) throw new HttpError(400, "Order must contain at least one item.");

    let resolvedAddr = null;
    if (payload.addressId && authUser) {
      const saved = this.db
        .prepare("SELECT * FROM user_addresses WHERE id = ? AND user_id = ?")
        .get(String(payload.addressId).trim(), authUser.id);
      if (!saved) throw new HttpError(404, "Selected delivery address was not found.");
      resolvedAddr = {
        fullName: saved.full_name,
        phone: saved.phone,
        line1: saved.house_line,
        area: [saved.street_area, saved.landmark ? `Near ${saved.landmark}` : ""].filter(Boolean).join(", "),
        city: saved.city,
        state: saved.state,
        pincode: saved.pincode,
        type: saved.address_type || "Home",
        notes: String(payload.address?.notes || "").trim()
      };
    }

    const inputCustomer = payload.customer || {};
    const inputAddr = payload.address || {};
    const custName = String(resolvedAddr?.fullName || inputCustomer.name || (authUser ? authUser.fullName : "")).trim();
    const custPhone = String(resolvedAddr?.phone || inputCustomer.phone || (authUser ? authUser.phone : "")).trim();
    const custEmail = String(authUser ? authUser.email : (inputCustomer.email || "")).trim();

    if (!custName || !custPhone || !custEmail) {
      throw new HttpError(400, "Customer name, phone, and email are required.");
    }

    const addrLine1 = String(resolvedAddr?.line1 || inputAddr.line1 || inputAddr.houseLine || "").trim();
    const addrArea = String(resolvedAddr?.area || inputAddr.area || inputAddr.streetArea || "").trim();
    const addrCity = String(resolvedAddr?.city || inputAddr.city || "").trim();
    const addrState = String(resolvedAddr?.state || inputAddr.state || "").trim();
    const addrPincode = String(resolvedAddr?.pincode || inputAddr.pincode || "").trim();
    const addrType = String(resolvedAddr?.type || inputAddr.type || inputAddr.addressType || "Home").trim();
    const addrNotes = String(resolvedAddr?.notes || inputAddr.notes || "").trim();

    if (!addrLine1 || !addrCity || !addrState || !/^\d{6}$/.test(addrPincode)) {
      throw new HttpError(400, "Complete delivery address with valid 6-digit PIN code is required.");
    }

    const requestedPayment = String(payload.paymentMethod || "").trim();
    const paymentMethod = ALLOWED_PAYMENTS.has(requestedPayment)
      ? requestedPayment
      : (settings.codEnabled !== false ? "Cash on Delivery (COD)" : "UPI / QR Instant");

    if (paymentMethod === "Cash on Delivery (COD)" && settings.codEnabled === false) {
      throw new HttpError(400, "Cash on Delivery is currently disabled by the store administrator. Please choose UPI or Bank Transfer.");
    }

    return this.runInTransaction(() => {
      let subtotal = 0;
      const lineItems = [];

      // Merge duplicate productIds so stock checks are exact
      const qtyMap = new Map();
      for (const it of items) {
        const pid = String(it.id || it.productId || "").trim();
        const qty = Math.floor(Number(it.qty));
        if (!pid || !Number.isFinite(qty) || qty < 1) {
          throw new HttpError(400, "Invalid item or quantity in order.");
        }
        qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
      }

      const selProd = this.db.prepare("SELECT * FROM products WHERE id = ?");
      const decStock = this.db.prepare(
        "UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?"
      );
      const now = new Date().toISOString();

      for (const [pid, qty] of qtyMap.entries()) {
        const prod = selProd.get(pid);
        if (!prod) throw new HttpError(404, `Product "${pid}" is no longer available.`);
        const minQ = Math.max(1, Number(prod.moq) || 1);
        if (qty < minQ) {
          throw new HttpError(400, `Minimum order quantity for "${prod.name}" is ${minQ}.`);
        }
        const upd = decStock.run(qty, now, pid, qty);
        if (!upd.changes) {
          throw new HttpError(409, `Insufficient stock for "${prod.name}" (${prod.stock} left).`);
        }
        subtotal += Number(prod.price) * qty;
        lineItems.push({
          id: prod.id,
          name: prod.name,
          price: Number(prod.price),
          qty,
          image: prod.image
        });
      }

      const reqPromo = String(payload.promoCode || "").trim().toUpperCase();
      const validPromo = String(settings.promoCode || "TAJ10").toUpperCase();
      const appliedPromo = reqPromo && reqPromo === validPromo ? validPromo : "";
      const discount = appliedPromo
        ? Math.round((subtotal * (Number(settings.promoDiscountPercent) || 10)) / 100)
        : 0;
      const afterDisc = Math.max(0, subtotal - discount);
      const threshold = Number(settings.freeShippingThreshold) || 1500;
      const shipping = afterDisc >= threshold ? 0 : Number(settings.shippingFee) || 120;
      const total = afterDisc + shipping;

      let orderId = generateOrderId();
      const chkOrderId = this.db.prepare("SELECT 1 FROM orders WHERE id = ?");
      for (let attempt = 0; attempt < 10 && chkOrderId.get(orderId); attempt++) {
        orderId = generateOrderId();
      }
      const history = JSON.stringify([{ status: "Order Placed", at: now, note: "Order placed by customer" }]);

      this.db
        .prepare(`
          INSERT INTO orders (
            id, user_id, date, customer_name, customer_phone, customer_email,
            addr_line1, addr_area, addr_city, addr_state, addr_pincode,
            addr_type, addr_notes, payment_method, payment_status, status,
            tracking_number, courier, return_reason, status_history, promo_code,
            subtotal, discount, shipping, total, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          orderId,
          authUser ? authUser.id : null,
          now,
          custName,
          custPhone,
          custEmail,
          addrLine1,
          addrArea,
          addrCity,
          addrState,
          addrPincode,
          addrType,
          addrNotes,
          paymentMethod,
          "Pending",
          "Order Placed",
          "",
          "",
          "",
          history,
          appliedPromo,
          subtotal,
          discount,
          shipping,
          total,
          now,
          now
        );

      const insItem = this.db.prepare(
        "INSERT INTO order_items (order_id, product_id, name, price, qty, image) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const li of lineItems) {
        insItem.run(orderId, li.id, li.name, li.price, li.qty, li.image);
      }

      if (authUser && !payload.addressId && payload.saveAddress) {
        const countRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM user_addresses WHERE user_id = ?").get(authUser.id);
        const addrId = `addr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
        this.db
          .prepare(`
            INSERT INTO user_addresses (
              id, user_id, full_name, phone, house_line, street_area, city, state,
              pincode, landmark, address_type, is_default, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            addrId,
            authUser.id,
            custName,
            custPhone,
            addrLine1,
            String(inputAddr.streetArea || inputAddr.area || "").trim(),
            addrCity,
            addrState,
            addrPincode,
            String(inputAddr.landmark || "").trim(),
            addrType,
            countRow.cnt === 0 ? 1 : 0,
            now,
            now
          );
      }

      if (authUser && payload.clearCart !== false) {
        this.db
          .prepare(
            "INSERT INTO carts (id, user_id, items, updated_at) VALUES (?, ?, '[]', ?) ON CONFLICT(user_id) DO UPDATE SET items = '[]', updated_at = excluded.updated_at"
          )
          .run(`cart-${authUser.id}`, authUser.id, now);
      }

      return this.getOrder(orderId);
    }, true);
  }

  getOrder(orderId) {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
    if (!row) return null;
    const items = this.db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
    return this.mapOrder(row, items);
  }

  listOrders() {
    const rows = this.db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all();
    const selItems = this.db.prepare("SELECT * FROM order_items WHERE order_id = ?");
    return rows.map((r) => this.mapOrder(r, selItems.all(r.id)));
  }

  listOrdersForUser(userId) {
    const rows = this.db
      .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC")
      .all(userId);
    const selItems = this.db.prepare("SELECT * FROM order_items WHERE order_id = ?");
    return rows.map((r) => this.mapOrder(r, selItems.all(r.id)));
  }

  getOrderForUser(userId, orderId) {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").get(orderId, userId);
    if (!row) return null;
    const items = this.db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
    return this.mapOrder(row, items);
  }

  cancelOrderForUser(userId, orderId, reason = "") {
    return this.runInTransaction(() => {
      const existing = this.getOrderForUser(userId, orderId);
      if (!existing) throw new HttpError(404, "Order not found in your account.");
      const cancellable = new Set(["Order Placed", "Payment Confirmed"]);
      if (!cancellable.has(existing.status)) {
        throw new HttpError(409, `Orders in "${existing.status}" status cannot be self-cancelled. Please contact support.`);
      }
      const now = new Date().toISOString();
      const history = [...(existing.statusHistory || []), { status: "Cancelled", at: now, note: String(reason || "Cancelled by customer").trim().slice(0, 200) }];
      this.db
        .prepare("UPDATE orders SET status = 'Cancelled', status_history = ?, updated_at = ? WHERE id = ? AND user_id = ?")
        .run(JSON.stringify(history), now, orderId, userId);
      const inc = this.db.prepare("UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?");
      for (const it of existing.items) {
        inc.run(it.qty, now, it.id);
      }
      return this.getOrderForUser(userId, orderId);
    }, true);
  }

  requestReturnForUser(userId, orderId, reason = "") {
    const cleanReason = String(reason || "").trim().slice(0, 500);
    if (!cleanReason) throw new HttpError(400, "Please share a reason for the return request.");
    return this.runInTransaction(() => {
      const existing = this.getOrderForUser(userId, orderId);
      if (!existing) throw new HttpError(404, "Order not found in your account.");
      if (existing.status !== "Delivered") {
        throw new HttpError(409, "Return requests can only be submitted after delivery.");
      }
      const now = new Date().toISOString();
      const history = [...(existing.statusHistory || []), { status: "Return Requested", at: now, note: cleanReason }];
      this.db
        .prepare("UPDATE orders SET status = 'Return Requested', return_reason = ?, status_history = ?, updated_at = ? WHERE id = ? AND user_id = ?")
        .run(cleanReason, JSON.stringify(history), now, orderId, userId);
      return this.getOrderForUser(userId, orderId);
    }, true);
  }

  listOrdersByContact(query) {
    const clean = String(query || "").trim().toLowerCase();
    if (!clean) return [];
    const rows = this.db
      .prepare("SELECT * FROM orders WHERE LOWER(customer_email) = ? OR REPLACE(REPLACE(customer_phone,' ',''),'+','') = ? ORDER BY created_at DESC LIMIT 50")
      .all(clean, clean.replace(/[+\s-]/g, ""));
    const selItems = this.db.prepare("SELECT * FROM order_items WHERE order_id = ?");
    return rows.map((r) => this.mapOrder(r, selItems.all(r.id)));
  }

  updateOrderStatus(orderId, status) {
    return this.updateOrder(orderId, { status });
  }

  updateOrder(orderId, patch = {}) {
    const rawRow = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
    if (!rawRow) throw new HttpError(404, "Order not found.");
    const existing = this.mapOrder(
      rawRow,
      this.db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId)
    );

    const requestedStatus = patch.status !== undefined ? String(patch.status).trim() : existing.status;
    if (!ALLOWED_ORDER_STATUSES.has(requestedStatus)) {
      throw new HttpError(400, `Invalid order status. Allowed: ${CANONICAL_ORDER_STATUSES.join(", ")}.`);
    }
    const nextStatus = normalizeStatusDisplay(requestedStatus);

    let nextPayStatus = patch.paymentStatus !== undefined ? String(patch.paymentStatus).trim() : existing.paymentStatus;
    if (patch.paymentStatus === undefined && nextStatus === "Refunded") {
      nextPayStatus = "Refunded";
    } else if (patch.paymentStatus === undefined && nextStatus === "Payment Confirmed" && existing.paymentStatus === "Pending") {
      nextPayStatus = "Paid";
    }
    if (!ALLOWED_PAYMENT_STATUSES.has(nextPayStatus)) {
      throw new HttpError(400, "Invalid payment status. Allowed: Pending, Paid, Failed, Refunded.");
    }

    const nextTracking = patch.trackingNumber !== undefined
      ? String(patch.trackingNumber).trim().slice(0, 80)
      : existing.trackingNumber;
    const nextCourier = patch.courier !== undefined
      ? String(patch.courier).trim().slice(0, 80)
      : existing.courier;
    const nextReturnReason = patch.returnReason !== undefined
      ? String(patch.returnReason).trim().slice(0, 500)
      : existing.returnReason;

    const now = new Date().toISOString();
    const history = [...(existing.statusHistory || [])];
    if (nextStatus !== existing.status || patch.note) {
      history.push({
        status: nextStatus,
        at: now,
        note: String(patch.note || `Updated by seller${nextTracking ? ` · Tracking ${nextTracking}` : ""}`).trim().slice(0, 240)
      });
    }

    this.runInTransaction(() => {
      this.db
        .prepare(
          "UPDATE orders SET status = ?, payment_status = ?, tracking_number = ?, courier = ?, return_reason = ?, status_history = ?, updated_at = ? WHERE id = ?"
        )
        .run(nextStatus, nextPayStatus, nextTracking, nextCourier, nextReturnReason, JSON.stringify(history), now, orderId);

      // Optional explicit restock when cancelling/refunding an active order (only once)
      const wasActive = !["Cancelled", "Refunded"].includes(existing.status);
      const nowClosed = ["Cancelled", "Refunded"].includes(nextStatus);
      if (patch.restock && wasActive && nowClosed) {
        const inc = this.db.prepare("UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?");
        for (const it of existing.items) {
          inc.run(it.qty, now, it.id);
        }
      }
    }, true);

    return this.getOrder(orderId);
  }

  /* ---------- Customer OAuth, Sessions, Profile & Account ---------- */
  createOAuthState({ stateHash, codeVerifier, nonce, returnTo, expiresAt }) {
    this.db.prepare("DELETE FROM oauth_states WHERE expires_at < ?").run(Date.now());
    this.db
      .prepare(
        "INSERT INTO oauth_states (state_hash, code_verifier, nonce, return_to, expires_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(stateHash, codeVerifier, nonce, returnTo || "/", expiresAt);
  }

  consumeOAuthState(stateHash) {
    if (!stateHash) return null;
    return this.runInTransaction(() => {
      const row = this.db.prepare("SELECT * FROM oauth_states WHERE state_hash = ?").get(stateHash);
      if (!row) return null;
      this.db.prepare("DELETE FROM oauth_states WHERE state_hash = ?").run(stateHash);
      if (Number(row.expires_at) < Date.now()) return null;
      return {
        stateHash: row.state_hash,
        codeVerifier: row.code_verifier,
        nonce: row.nonce,
        returnTo: row.return_to
      };
    }, true);
  }

  upsertGoogleUser({ googleUid, email, fullName, profilePicture, emailVerified = true }) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanUid = String(googleUid || "").trim();
    if (!cleanEmail || !cleanUid || !emailVerified) {
      throw new HttpError(400, "Verified Google account identity is required.");
    }
    const cleanName = String(fullName || cleanEmail.split("@")[0]).trim().slice(0, 120);
    const cleanPic = String(profilePicture || "").trim().slice(0, 500);
    const now = new Date().toISOString();

    return this.runInTransaction(() => {
      let existing = this.db.prepare("SELECT * FROM users WHERE google_uid = ?").get(cleanUid);
      if (!existing) {
        existing = this.db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(cleanEmail);
      }
      if (existing) {
        this.db
          .prepare(`
            UPDATE users SET
              google_uid = ?,
              email = ?,
              profile_picture = ?,
              email_verified = 1,
              full_name = CASE WHEN TRIM(full_name) = '' THEN ? ELSE full_name END,
              last_login_at = ?,
              updated_at = ?
            WHERE id = ?
          `)
          .run(cleanUid, cleanEmail, cleanPic || existing.profile_picture || "", cleanName, now, now, existing.id);
        return this.mapUser(this.db.prepare("SELECT * FROM users WHERE id = ?").get(existing.id));
      }

      const id = `usr-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      this.db
        .prepare(`
          INSERT INTO users (
            id, google_uid, full_name, email, profile_picture, phone, date_of_birth,
            gender, email_verified, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, '', '', '', 1, ?, ?, ?)
        `)
        .run(id, cleanUid, cleanName, cleanEmail, cleanPic, now, now, now);
      return this.mapUser(this.db.prepare("SELECT * FROM users WHERE id = ?").get(id));
    }, true);
  }

  createCustomerSession(userId, userAgent = "") {
    this.db.prepare("DELETE FROM customer_sessions WHERE expires_at < ?").run(Date.now());
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    const expiresAt = now + CUSTOMER_SESSION_TTL_MS;
    this.db
      .prepare("INSERT INTO customer_sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)")
      .run(tokenHash, userId, now, expiresAt, String(userAgent || "").slice(0, 240));
    return { token, expiresAt };
  }

  getCustomerBySessionToken(token) {
    if (!token || typeof token !== "string") return null;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const row = this.db
      .prepare(`
        SELECT u.*, cs.expires_at AS sess_expires_at
        FROM customer_sessions cs
        JOIN users u ON u.id = cs.user_id
        WHERE cs.token_hash = ?
      `)
      .get(tokenHash);
    if (!row) return null;
    if (Number(row.sess_expires_at) < Date.now()) {
      this.db.prepare("DELETE FROM customer_sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }
    return this.mapUser(row);
  }

  deleteCustomerSession(token) {
    if (!token) return;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    this.db.prepare("DELETE FROM customer_sessions WHERE token_hash = ?").run(tokenHash);
  }

  updateCustomerProfile(userId, patch = {}) {
    const existing = this.db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    if (!existing) throw new HttpError(404, "Account not found.");
    // Verified Google email and google_uid are intentionally immutable via profile form
    const fullName = patch.fullName !== undefined ? String(patch.fullName).trim().slice(0, 120) : existing.full_name;
    if (!fullName) throw new HttpError(400, "Full name cannot be empty.");
    const phone = patch.phone !== undefined ? String(patch.phone).trim().slice(0, 24) : existing.phone;
    if (phone && !/^[+\d\s()-]{7,24}$/.test(phone)) {
      throw new HttpError(400, "Please enter a valid mobile number.");
    }
    const dateOfBirth = patch.dateOfBirth !== undefined ? String(patch.dateOfBirth).trim().slice(0, 20) : existing.date_of_birth;
    if (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      throw new HttpError(400, "Date of birth must be in YYYY-MM-DD format.");
    }
    const allowedGenders = new Set(["", "Male", "Female", "Other", "Prefer not to say"]);
    const gender = patch.gender !== undefined ? String(patch.gender).trim() : existing.gender;
    if (!allowedGenders.has(gender)) {
      throw new HttpError(400, "Invalid gender option.");
    }
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE users SET full_name = ?, phone = ?, date_of_birth = ?, gender = ?, updated_at = ? WHERE id = ?")
      .run(fullName, phone, dateOfBirth, gender, now, userId);
    return this.mapUser(this.db.prepare("SELECT * FROM users WHERE id = ?").get(userId));
  }

  deleteCustomerAccount(userId) {
    return this.runInTransaction(() => {
      const existing = this.db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
      if (!existing) throw new HttpError(404, "Account not found.");
      // Retain anonymized financial order history while stripping PII
      this.db
        .prepare(`
          UPDATE orders SET
            user_id = NULL,
            customer_name = 'Deleted Customer',
            customer_phone = '',
            customer_email = 'deleted@anonymized.local',
            addr_line1 = '[Removed on account deletion]',
            addr_area = '',
            addr_notes = ''
          WHERE user_id = ?
        `)
        .run(userId);
      this.db.prepare("UPDATE reviews SET user_id = NULL WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM customer_sessions WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM user_addresses WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM carts WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM wishlists WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
      return { deleted: true };
    }, true);
  }

  /* ---------- Customer Addresses ---------- */
  listAddresses(userId) {
    return this.db
      .prepare("SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC")
      .all(userId)
      .map((r) => this.mapAddress(r));
  }

  validateAddressPayload(payload) {
    const fullName = String(payload.fullName || "").trim().slice(0, 120);
    const phone = String(payload.phone || "").trim().slice(0, 24);
    const houseLine = String(payload.houseLine || payload.line1 || "").trim().slice(0, 220);
    const streetArea = String(payload.streetArea || payload.area || "").trim().slice(0, 220);
    const city = String(payload.city || "").trim().slice(0, 80);
    const state = String(payload.state || "").trim().slice(0, 80);
    const pincode = String(payload.pincode || "").trim();
    const landmark = String(payload.landmark || "").trim().slice(0, 160);
    const addressType = String(payload.addressType || payload.type || "Home").trim().slice(0, 32) || "Home";

    if (!fullName || !phone || !houseLine || !city || !state || !/^\d{6}$/.test(pincode)) {
      throw new HttpError(400, "Full name, phone, house/building line, city, state, and a 6-digit PIN code are required.");
    }
    return { fullName, phone, houseLine, streetArea, city, state, pincode, landmark, addressType, isDefault: Boolean(payload.isDefault) };
  }

  createAddress(userId, payload) {
    const addr = this.validateAddressPayload(payload);
    const now = new Date().toISOString();
    const id = `addr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    return this.runInTransaction(() => {
      const cnt = this.db.prepare("SELECT COUNT(*) AS cnt FROM user_addresses WHERE user_id = ?").get(userId).cnt;
      const shouldDefault = addr.isDefault || cnt === 0;
      if (shouldDefault) {
        this.db.prepare("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?").run(userId);
      }
      this.db
        .prepare(`
          INSERT INTO user_addresses (
            id, user_id, full_name, phone, house_line, street_area, city, state,
            pincode, landmark, address_type, is_default, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id, userId, addr.fullName, addr.phone, addr.houseLine, addr.streetArea,
          addr.city, addr.state, addr.pincode, addr.landmark, addr.addressType,
          shouldDefault ? 1 : 0, now, now
        );
      return this.mapAddress(this.db.prepare("SELECT * FROM user_addresses WHERE id = ?").get(id));
    }, true);
  }

  updateAddress(userId, addrId, payload) {
    const addr = this.validateAddressPayload(payload);
    const now = new Date().toISOString();
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM user_addresses WHERE id = ? AND user_id = ?")
        .get(addrId, userId);
      if (!existing) throw new HttpError(404, "Address not found.");
      const nextDefault = addr.isDefault ? 1 : existing.is_default;
      if (nextDefault) {
        this.db.prepare("UPDATE user_addresses SET is_default = 0 WHERE user_id = ? AND id != ?").run(userId, addrId);
      }
      this.db
        .prepare(`
          UPDATE user_addresses SET
            full_name = ?, phone = ?, house_line = ?, street_area = ?, city = ?, state = ?,
            pincode = ?, landmark = ?, address_type = ?, is_default = ?, updated_at = ?
          WHERE id = ? AND user_id = ?
        `)
        .run(
          addr.fullName, addr.phone, addr.houseLine, addr.streetArea, addr.city, addr.state,
          addr.pincode, addr.landmark, addr.addressType, nextDefault, now, addrId, userId
        );
      return this.mapAddress(this.db.prepare("SELECT * FROM user_addresses WHERE id = ?").get(addrId));
    }, true);
  }

  setDefaultAddress(userId, addrId) {
    const now = new Date().toISOString();
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare("SELECT id FROM user_addresses WHERE id = ? AND user_id = ?")
        .get(addrId, userId);
      if (!existing) throw new HttpError(404, "Address not found.");
      this.db.prepare("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?").run(userId);
      this.db.prepare("UPDATE user_addresses SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?").run(now, addrId, userId);
      return this.listAddresses(userId);
    }, true);
  }

  deleteAddress(userId, addrId) {
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare("SELECT id, is_default FROM user_addresses WHERE id = ? AND user_id = ?")
        .get(addrId, userId);
      if (!existing) throw new HttpError(404, "Address not found.");
      this.db.prepare("DELETE FROM user_addresses WHERE id = ? AND user_id = ?").run(addrId, userId);
      if (existing.is_default) {
        const nextRow = this.db
          .prepare("SELECT id FROM user_addresses WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1")
          .get(userId);
        if (nextRow) {
          this.db.prepare("UPDATE user_addresses SET is_default = 1 WHERE id = ?").run(nextRow.id);
        }
      }
      return this.listAddresses(userId);
    }, true);
  }

  /* ---------- Persistent Customer Cart ---------- */
  normalizeCartItems(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    const merged = new Map();
    for (const it of rawItems) {
      const productId = String(it?.productId || it?.id || "").trim();
      if (!productId) continue;
      const variant = String(it?.variant || "").trim().slice(0, 80);
      const qty = Math.floor(Number(it?.qty));
      if (!Number.isFinite(qty) || qty < 1) continue;
      const key = `${productId}::${variant}`;
      const prev = merged.get(key);
      merged.set(key, { productId, variant, qty: Math.min(999, (prev ? prev.qty : 0) + qty) });
    }
    return [...merged.values()];
  }

  getCartRaw(userId) {
    const row = this.db.prepare("SELECT items FROM carts WHERE user_id = ?").get(userId);
    return row ? this.normalizeCartItems(parseJsonSafe(row.items, [])) : [];
  }

  saveCartRaw(userId, items) {
    const clean = this.normalizeCartItems(items);
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO carts (id, user_id, items, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at
      `)
      .run(`cart-${userId}`, userId, JSON.stringify(clean), now);
    return clean;
  }

  getHydratedCart(userId, promoCode = "") {
    const rawItems = this.getCartRaw(userId);
    const settings = this.getPublicSettings();
    const selProd = this.db.prepare("SELECT * FROM products WHERE id = ?");
    const items = [];
    let subtotal = 0;
    const warnings = [];

    for (const entry of rawItems) {
      const prod = this.mapProduct(selProd.get(entry.productId));
      if (!prod) {
        warnings.push(`A product in your cart is no longer available and was skipped.`);
        continue;
      }
      if (prod.stock <= 0) {
        warnings.push(`"${prod.name}" is currently out of stock.`);
      }
      const effectiveQty = prod.stock > 0 ? Math.min(Math.max(entry.qty, prod.moq || 1), prod.stock) : entry.qty;
      const lineTotal = prod.stock > 0 ? prod.price * effectiveQty : 0;
      subtotal += lineTotal;
      items.push({
        id: prod.id,
        productId: prod.id,
        variant: entry.variant || "",
        qty: effectiveQty,
        requestedQty: entry.qty,
        price: prod.price,
        mrp: prod.mrp,
        name: prod.name,
        subtitle: prod.subtitle,
        image: prod.image,
        unit: prod.unit,
        moq: prod.moq,
        stock: prod.stock,
        inStock: prod.stock > 0,
        lineTotal
      });
    }

    const reqPromo = String(promoCode || "").trim().toUpperCase();
    const validPromo = String(settings.promoCode || "TAJ10").toUpperCase();
    const appliedPromo = reqPromo && reqPromo === validPromo ? validPromo : "";
    const discount = appliedPromo
      ? Math.round((subtotal * (Number(settings.promoDiscountPercent) || 10)) / 100)
      : 0;
    const afterDisc = Math.max(0, subtotal - discount);
    const threshold = Number(settings.freeShippingThreshold) || 1500;
    const shipping = subtotal > 0 ? (afterDisc >= threshold ? 0 : Number(settings.shippingFee) || 120) : 0;
    const total = afterDisc + shipping;
    const count = items.reduce((s, it) => s + (it.inStock ? it.qty : 0), 0);

    return {
      items,
      summary: {
        count,
        subtotal,
        discount,
        appliedPromo,
        shipping,
        freeShippingThreshold: threshold,
        freeShippingRemaining: Math.max(0, threshold - afterDisc),
        total,
        warnings
      }
    };
  }

  setCartItems(userId, items) {
    const clean = this.normalizeCartItems(items);
    const bounded = [];
    const selProd = this.db.prepare("SELECT id, stock, moq FROM products WHERE id = ?");
    for (const it of clean) {
      const prod = selProd.get(it.productId);
      if (!prod || prod.stock <= 0) continue;
      const qty = Math.min(Math.max(it.qty, Math.max(1, prod.moq || 1)), prod.stock);
      bounded.push({ productId: it.productId, variant: it.variant, qty });
    }
    this.saveCartRaw(userId, bounded);
    return this.getHydratedCart(userId);
  }

  addOrUpdateCartItem(userId, { productId, id, qty = 1, variant = "", mode = "add" } = {}) {
    const pid = String(productId || id || "").trim();
    const prod = this.getProduct(pid);
    if (!prod) throw new HttpError(404, "Product not found.");
    if (prod.stock <= 0) throw new HttpError(409, `"${prod.name}" is currently out of stock.`);

    const cleanVar = String(variant || "").trim().slice(0, 80);
    const current = this.getCartRaw(userId);
    const idx = current.findIndex((x) => x.productId === pid && x.variant === cleanVar);
    const reqQty = Math.floor(Number(qty));
    if (!Number.isFinite(reqQty)) throw new HttpError(400, "Invalid quantity.");

    if (mode === "set") {
      if (reqQty <= 0) {
        if (idx >= 0) current.splice(idx, 1);
      } else {
        const clamped = Math.min(Math.max(reqQty, prod.moq || 1), prod.stock);
        if (idx >= 0) current[idx].qty = clamped;
        else current.push({ productId: pid, variant: cleanVar, qty: clamped });
      }
    } else {
      const delta = Math.max(1, reqQty);
      const nextQty = idx >= 0 ? current[idx].qty + delta : Math.max(delta, prod.moq || 1);
      const clamped = Math.min(nextQty, prod.stock);
      if (idx >= 0) current[idx].qty = clamped;
      else current.push({ productId: pid, variant: cleanVar, qty: clamped });
    }

    this.saveCartRaw(userId, current);
    return this.getHydratedCart(userId);
  }

  removeCartItem(userId, productId, variant = null) {
    const current = this.getCartRaw(userId);
    const next = current.filter((x) => {
      if (x.productId !== productId) return true;
      if (variant === null) return false;
      return x.variant !== String(variant);
    });
    this.saveCartRaw(userId, next);
    return this.getHydratedCart(userId);
  }

  clearCart(userId) {
    this.saveCartRaw(userId, []);
    return this.getHydratedCart(userId);
  }

  mergeGuestCart(userId, guestItems) {
    const existing = this.getCartRaw(userId);
    const incoming = this.normalizeCartItems(guestItems);
    const combined = this.normalizeCartItems([...existing, ...incoming]);
    return this.setCartItems(userId, combined);
  }

  /* ---------- Persistent Customer Wishlist ---------- */
  getWishlistIds(userId) {
    const row = this.db.prepare("SELECT product_ids FROM wishlists WHERE user_id = ?").get(userId);
    const ids = row ? parseJsonSafe(row.product_ids, []) : [];
    return Array.isArray(ids) ? [...new Set(ids.map((x) => String(x)).filter(Boolean))] : [];
  }

  saveWishlistIds(userId, ids) {
    const clean = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x)).filter(Boolean))];
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO wishlists (id, user_id, product_ids, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET product_ids = excluded.product_ids, updated_at = excluded.updated_at
      `)
      .run(`wish-${userId}`, userId, JSON.stringify(clean), now);
    return clean;
  }

  getHydratedWishlist(userId) {
    const ids = this.getWishlistIds(userId);
    const products = ids.map((id) => this.getProduct(id)).filter(Boolean);
    return { productIds: products.map((p) => p.id), products };
  }

  toggleWishlistItem(userId, productId) {
    const pid = String(productId || "").trim();
    if (!this.getProduct(pid)) throw new HttpError(404, "Product not found.");
    const ids = this.getWishlistIds(userId);
    const idx = ids.indexOf(pid);
    let added = false;
    if (idx >= 0) ids.splice(idx, 1);
    else {
      ids.unshift(pid);
      added = true;
    }
    this.saveWishlistIds(userId, ids);
    return { added, ...this.getHydratedWishlist(userId) };
  }

  mergeWishlist(userId, guestIds) {
    const existing = this.getWishlistIds(userId);
    const incoming = Array.isArray(guestIds) ? guestIds.map((x) => String(x)).filter((id) => this.getProduct(id)) : [];
    this.saveWishlistIds(userId, [...incoming, ...existing]);
    return this.getHydratedWishlist(userId);
  }

  /* ---------- Admin Customer Management ---------- */
  listCustomersAdmin(query = "") {
    const clean = String(query || "").trim().toLowerCase();
    const rows = clean
      ? this.db
          .prepare(`
            SELECT u.*,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
              (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled','Refunded')) AS total_spent
            FROM users u
            WHERE LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.phone) LIKE ?
            ORDER BY u.last_login_at DESC
          `)
          .all(`%${clean}%`, `%${clean}%`, `%${clean}%`)
      : this.db
          .prepare(`
            SELECT u.*,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
              (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled','Refunded')) AS total_spent
            FROM users u
            ORDER BY u.last_login_at DESC
          `)
          .all();

    return rows.map((r) => ({
      ...this.mapUser(r),
      orderCount: Number(r.order_count || 0),
      totalSpent: Number(r.total_spent || 0)
    }));
  }

  getCustomerDetailAdmin(userId) {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    if (!row) throw new HttpError(404, "Customer not found.");
    const addresses = this.listAddresses(userId);
    const orders = this.listOrdersForUser(userId);
    const wishlist = this.getWishlistIds(userId);
    return {
      customer: this.mapUser(row),
      addresses,
      orders,
      wishlistCount: wishlist.length
    };
  }

  /* ---------- Tickets (Feedback, Complaint, Quote, Contact) ---------- */
  createTicket(payload) {
    const type = String(payload.type || "contact").toLowerCase();
    const prefixMap = { feedback: "FBK", complaint: "CMP", quote: "QTE", contact: "MSG" };
    if (!prefixMap[type]) throw new HttpError(400, "Invalid ticket type.");
    const name = String(payload.name || "").trim();
    const email = String(payload.email || "").trim();
    const subject = String(payload.subject || "").trim();
    const message = String(payload.message || "").trim();
    if (!name || !email || !subject || !message) {
      throw new HttpError(400, "Name, email, subject, and message are required.");
    }
    const id = `${prefixMap[type]}-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();
    const rating = payload.rating == null ? null : Math.max(1, Math.min(5, Number(payload.rating) || 5));

    this.db
      .prepare(`
        INSERT INTO tickets (id, type, name, email, phone, rating, subject, message, order_id, status, date, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id, type, name, email, String(payload.phone || "").trim(), rating,
        subject, message, String(payload.orderId || "").trim(), "Open",
        now.slice(0, 10), now
      );
    return this.mapTicket(this.db.prepare("SELECT * FROM tickets WHERE id = ?").get(id));
  }

  trackTicket(id) {
    const row = this.db.prepare("SELECT id, type, status, subject, date FROM tickets WHERE UPPER(id) = UPPER(?)").get(id);
    return row || null;
  }

  listTickets() {
    return this.db.prepare("SELECT * FROM tickets ORDER BY created_at DESC").all().map((r) => this.mapTicket(r));
  }

  updateTicketStatus(id, status) {
    const allowed = new Set(["Open", "In Review", "Resolved"]);
    if (!allowed.has(status)) throw new HttpError(400, "Invalid ticket status.");
    const info = this.db.prepare("UPDATE tickets SET status = ? WHERE id = ?").run(status, id);
    if (!info.changes) throw new HttpError(404, "Ticket not found.");
    return this.mapTicket(this.db.prepare("SELECT * FROM tickets WHERE id = ?").get(id));
  }

  /* ---------- Admin Unread Notification Tracking ---------- */
  getAdminSeen() {
    const raw = this.getSettingRaw("adminSeen");
    try {
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        orders: parsed.orders || "",
        products: parsed.products || "",
        categories: parsed.categories || "",
        reviews: parsed.reviews || "",
        tickets: parsed.tickets || ""
      };
    } catch {
      return { orders: "", products: "", categories: "", reviews: "", tickets: "" };
    }
  }

  getUnreadCounts() {
    const seen = this.getAdminSeen();

    const orders = seen.orders
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status IN ('Placed','Order Placed') AND created_at > ?").get(seen.orders).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status IN ('Placed','Order Placed')").get().cnt;

    const products = seen.products
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM products WHERE stock <= 5 AND updated_at > ?").get(seen.products).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM products WHERE stock <= 5").get().cnt;

    const categories = seen.categories
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM categories WHERE id != 'all' AND created_at > ?").get(seen.categories).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM categories WHERE id != 'all'").get().cnt;

    const reviews = seen.reviews
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM reviews WHERE created_at > ?").get(seen.reviews).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM reviews").get().cnt;

    const tickets = seen.tickets
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM tickets WHERE status != 'Resolved' AND created_at > ?").get(seen.tickets).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM tickets WHERE status != 'Resolved'").get().cnt;

    return { orders, products, categories, reviews, tickets };
  }

  markSectionSeen(section) {
    const allowed = new Set(["orders", "products", "categories", "reviews", "tickets"]);
    const seen = this.getAdminSeen();
    // Use ISO timestamp slightly ahead (same precision) of existing rows so newly read items are always <= seen
    const now = new Date().toISOString();
    if (section === "all") {
      for (const k of allowed) seen[k] = now;
    } else if (allowed.has(section)) {
      seen[section] = now;
    } else {
      throw new HttpError(400, "Invalid notification section.");
    }
    this.setSettingRaw("adminSeen", JSON.stringify(seen));
    return this.getUnreadCounts();
  }

  /* ---------- Storefront & Admin Aggregates ---------- */
  getStorefrontSnapshot() {
    return {
      settings: this.getPublicSettings(),
      categories: this.listCategories(),
      products: this.listProducts(),
      reviews: this.listReviews()
    };
  }

  getDashboardData() {
    const storefront = this.getStorefrontSnapshot();
    const orders = this.listOrders();
    const tickets = this.listTickets();
    const customers = this.listCustomersAdmin();
    const revenue = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    return {
      ...storefront,
      orders,
      tickets,
      customers,
      unread: this.getUnreadCounts(),
      stats: {
        products: storefront.products.length,
        categories: Math.max(0, storefront.categories.length - 1),
        customers: customers.length,
        orders: orders.length,
        placed: orders.filter((o) => o.status === "Order Placed" || o.status === "Placed").length,
        paymentConfirmed: orders.filter((o) => o.status === "Payment Confirmed").length,
        packed: orders.filter((o) => o.status === "Processing" || o.status === "Packed").length,
        shipped: orders.filter((o) => o.status === "Shipped").length,
        outForDelivery: orders.filter((o) => o.status === "Out for Delivery").length,
        delivered: orders.filter((o) => o.status === "Delivered").length,
        returnRequested: orders.filter((o) => o.status === "Return Requested").length,
        cancelled: orders.filter((o) => o.status === "Cancelled" || o.status === "Refunded").length,
        lowStock: storefront.products.filter((p) => Number(p.stock) <= 5).length,
        revenue,
        reviews: storefront.reviews.length,
        openTickets: tickets.filter((t) => t.status !== "Resolved").length
      }
    };
  }

  exportAll() {
    return {
      exportedAt: new Date().toISOString(),
      ...this.getDashboardData()
    };
  }

  importAll(data) {
    if (!data || !Array.isArray(data.products) || !data.settings) {
      throw new HttpError(400, "Backup JSON must contain settings and products arrays.");
    }
    const now = new Date().toISOString();
    this.runInTransaction(() => {
      this.db.exec(`
        DELETE FROM order_items;
        DELETE FROM orders;
        DELETE FROM reviews;
        DELETE FROM tickets;
        DELETE FROM products;
        DELETE FROM categories;
      `);

      const currentPublic = this.getPublicSettings();
      const mergedSettings = { ...currentPublic, ...data.settings };
      delete mergedSettings.ownerPin;
      delete mergedSettings.ownerPinHash;
      this.setSettingRaw("publicSettings", JSON.stringify(mergedSettings));
      if (data.settings.ownerPin && String(data.settings.ownerPin).trim().length >= 4) {
        this.setSettingRaw("ownerPinHash", hashPin(String(data.settings.ownerPin).trim()));
      }

      const rawCats = Array.isArray(data.categories) && data.categories.length
        ? data.categories
        : loadSeedData().categories;
      const cats = [];
      const seen = new Set();
      const allItem = rawCats.find((c) => c && c.id === "all") || { id: "all", label: "All Creations" };
      cats.push(allItem);
      seen.add("all");
      rawCats.forEach((c) => {
        if (c && c.id && c.label && !seen.has(c.id)) {
          seen.add(c.id);
          cats.push(c);
        }
      });

      const insCat = this.db.prepare("INSERT INTO categories (id, label, sort_order, created_at) VALUES (?, ?, ?, ?)");
      cats.forEach((c, idx) => insCat.run(c.id, c.label, idx, now));

      const fallbackCat = (cats.find((c) => c.id !== "all") || { id: "decor" }).id;
      if (!seen.has(fallbackCat)) insCat.run(fallbackCat, "Decor", cats.length, now);

      const insProd = this.db.prepare(`
        INSERT INTO products (
          id, name, subtitle, category, price, mrp, unit, moq, stock,
          sku, badge, featured, image, description, specs_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      data.products.forEach((p, idx) => {
        const catId = seen.has(p.category) && p.category !== "all" ? p.category : fallbackCat;
        const ts = new Date(Date.now() - idx * 500).toISOString();
        insProd.run(
          p.id || `prod-${Date.now()}-${idx}`,
          p.name,
          p.subtitle || "",
          catId,
          Math.max(1, Number(p.price) || 1),
          Math.max(0, Number(p.mrp) || 0),
          p.unit || "Piece",
          Math.max(1, Number(p.moq) || 1),
          Math.max(0, Number(p.stock) || 0),
          p.sku || "",
          p.badge || "",
          p.featured ? 1 : 0,
          p.image || "assets/images/placeholder-marble.svg",
          p.description || "",
          JSON.stringify(p.specs || {}),
          ts,
          ts
        );
      });

      if (Array.isArray(data.reviews)) {
        const insRev = this.db.prepare(`
          INSERT OR REPLACE INTO reviews (id, product_id, author, location, rating, title, comment, date, verified, reply, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        data.reviews.forEach((r) => {
          insRev.run(
            r.id || `rev-${Date.now()}-${Math.random()}`,
            r.productId, r.author, r.location || "",
            Math.max(1, Math.min(5, Number(r.rating) || 5)),
            r.title, r.comment, r.date || now.slice(0, 10),
            r.verified ? 1 : 0, r.reply || "", now
          );
        });
      }

      if (Array.isArray(data.orders)) {
        const insOrder = this.db.prepare(`
          INSERT OR REPLACE INTO orders (
            id, date, customer_name, customer_phone, customer_email,
            addr_line1, addr_area, addr_city, addr_state, addr_pincode,
            addr_type, addr_notes, payment_method, payment_status, status,
            tracking_number, courier, promo_code,
            subtotal, discount, shipping, total, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insItem = this.db.prepare(
          "INSERT INTO order_items (order_id, product_id, name, price, qty, image) VALUES (?, ?, ?, ?, ?, ?)"
        );
        data.orders.forEach((o) => {
          insOrder.run(
            o.id, o.date || now, o.customer.name, o.customer.phone, o.customer.email,
            o.address.line1, o.address.area || "", o.address.city, o.address.state, o.address.pincode,
            o.address.type || "Home", o.address.notes || "", o.paymentMethod,
            o.paymentStatus || "Pending", o.status || "Placed",
            o.trackingNumber || "", o.courier || "",
            o.promoCode || "", Number(o.subtotal || 0), Number(o.discount || 0),
            Number(o.shipping || 0), Number(o.total || 0), o.date || now, o.updatedAt || o.date || now
          );
          (o.items || []).forEach((it) => {
            insItem.run(o.id, it.id, it.name, Number(it.price), Number(it.qty), it.image || "");
          });
        });
      }

      if (Array.isArray(data.tickets)) {
        const insT = this.db.prepare(`
          INSERT OR REPLACE INTO tickets (id, type, name, email, phone, rating, subject, message, order_id, status, date, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        data.tickets.forEach((t) => {
          insT.run(
            t.id, t.type, t.name, t.email, t.phone || "",
            t.rating == null ? null : Number(t.rating),
            t.subject, t.message, t.orderId || "", t.status || "Open",
            t.date || now.slice(0, 10), now
          );
        });
      }
    }, true);

    return this.getDashboardData();
  }

  close() {
    this.db.close();
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { TajlinkDB, HttpError };
