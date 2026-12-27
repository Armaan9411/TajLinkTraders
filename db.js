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

      CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
      CREATE INDEX IF NOT EXISTS idx_products_featured ON products(featured DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
      CREATE INDEX IF NOT EXISTS idx_reviews_date ON reviews(date DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
      CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(sort_order ASC);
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
    // Migrate legacy status names to the new seller workflow: Placed -> Packed -> Shipped -> Delivered
    this.db.exec(`
      UPDATE orders SET status = 'Placed' WHERE status IN ('Pending', 'Confirmed');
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

  mapOrder(row, items) {
    return {
      id: row.id,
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
      status: row.status,
      trackingNumber: row.tracking_number || "",
      courier: row.courier || "",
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

  createReview(payload) {
    const productId = String(payload.productId || "").trim();
    const author = String(payload.author || "").trim();
    const title = String(payload.title || "").trim();
    const comment = String(payload.comment || "").trim();
    const rating = Math.max(1, Math.min(5, Math.round(Number(payload.rating) || 5)));

    if (!this.getProduct(productId)) throw new HttpError(400, "Selected product does not exist.");
    if (!author || !title || !comment) throw new HttpError(400, "Author, headline, and review comment are required.");

    const now = new Date().toISOString();
    const id = `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    this.db
      .prepare(`
        INSERT INTO reviews (id, product_id, author, location, rating, title, comment, date, verified, reply, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, productId, author, String(payload.location || "").trim(), rating, title, comment, now.slice(0, 10), 1, "", now);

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
  createOrder(payload) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const customer = payload.customer || {};
    const address = payload.address || {};
    if (!items.length) throw new HttpError(400, "Order must contain at least one item.");
    if (!String(customer.name || "").trim() || !String(customer.phone || "").trim() || !String(customer.email || "").trim()) {
      throw new HttpError(400, "Customer name, phone, and email are required.");
    }
    if (!String(address.line1 || "").trim() || !String(address.city || "").trim() || !String(address.state || "").trim() || !/^\d{6}$/.test(String(address.pincode || "").trim())) {
      throw new HttpError(400, "Complete delivery address with valid 6-digit PIN code is required.");
    }

    const allowedPayments = new Set(["Cash on Delivery (COD)", "UPI / QR Instant", "Bank Transfer / NEFT"]);
    const paymentMethod = allowedPayments.has(payload.paymentMethod)
      ? payload.paymentMethod
      : "Cash on Delivery (COD)";

    return this.runInTransaction(() => {
      const settings = this.getPublicSettings();
      let subtotal = 0;
      const lineItems = [];

      // Merge duplicate productIds so stock checks are exact
      const qtyMap = new Map();
      for (const it of items) {
        const pid = String(it.id || "").trim();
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

      const orderId = `TLT-${String(Date.now()).slice(-6)}${Math.floor(10 + Math.random() * 89)}`;

      this.db
        .prepare(`
          INSERT INTO orders (
            id, date, customer_name, customer_phone, customer_email,
            addr_line1, addr_area, addr_city, addr_state, addr_pincode,
            addr_type, addr_notes, payment_method, payment_status, status,
            tracking_number, courier, promo_code,
            subtotal, discount, shipping, total, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          orderId,
          now,
          String(customer.name).trim(),
          String(customer.phone).trim(),
          String(customer.email).trim(),
          String(address.line1).trim(),
          String(address.area || "").trim(),
          String(address.city).trim(),
          String(address.state).trim(),
          String(address.pincode).trim(),
          String(address.type || "Home").trim(),
          String(address.notes || "").trim(),
          paymentMethod,
          "Pending",
          "Placed",
          "",
          "",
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
    const existing = this.getOrder(orderId);
    if (!existing) throw new HttpError(404, "Order not found.");

    const allowedStatuses = new Set(["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded"]);
    const allowedPayStatuses = new Set(["Pending", "Paid", "Failed", "Refunded"]);

    const nextStatus = patch.status !== undefined ? String(patch.status).trim() : existing.status;
    if (!allowedStatuses.has(nextStatus)) {
      throw new HttpError(400, "Invalid order status. Allowed: Placed, Packed, Shipped, Delivered, Cancelled, Refunded.");
    }

    let nextPayStatus = patch.paymentStatus !== undefined ? String(patch.paymentStatus).trim() : existing.paymentStatus;
    if (patch.paymentStatus === undefined && nextStatus === "Refunded") {
      nextPayStatus = "Refunded";
    }
    if (!allowedPayStatuses.has(nextPayStatus)) {
      throw new HttpError(400, "Invalid payment status. Allowed: Pending, Paid, Failed, Refunded.");
    }

    const nextTracking = patch.trackingNumber !== undefined
      ? String(patch.trackingNumber).trim().slice(0, 80)
      : existing.trackingNumber;
    const nextCourier = patch.courier !== undefined
      ? String(patch.courier).trim().slice(0, 80)
      : existing.courier;

    const now = new Date().toISOString();
    this.runInTransaction(() => {
      this.db
        .prepare(
          "UPDATE orders SET status = ?, payment_status = ?, tracking_number = ?, courier = ?, updated_at = ? WHERE id = ?"
        )
        .run(nextStatus, nextPayStatus, nextTracking, nextCourier, now, orderId);

      // Optional explicit restock when cancelling/refunding an active order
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
      ? this.db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status = 'Placed' AND created_at > ?").get(seen.orders).cnt
      : this.db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status = 'Placed'").get().cnt;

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
    const revenue = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    return {
      ...storefront,
      orders,
      tickets,
      unread: this.getUnreadCounts(),
      stats: {
        products: storefront.products.length,
        categories: Math.max(0, storefront.categories.length - 1),
        orders: orders.length,
        placed: orders.filter((o) => o.status === "Placed").length,
        packed: orders.filter((o) => o.status === "Packed").length,
        shipped: orders.filter((o) => o.status === "Shipped").length,
        delivered: orders.filter((o) => o.status === "Delivered").length,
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
