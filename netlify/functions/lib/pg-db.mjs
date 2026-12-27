/* ==========================================================================
   TAJLINK HANDICRAFT — Netlify Database (Postgres) Data Layer
   Uses @netlify/database with atomic transactions via db.pool.connect()
   ========================================================================== */

import crypto from "node:crypto";
import { getDatabase } from "@netlify/database";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(pin), salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPin(pin, storedHash) {
  if (!storedHash || typeof storedHash !== "string" || !storedHash.startsWith("scrypt:")) {
    return false;
  }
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

const DEFAULT_SETTINGS = {
  businessName: "Tajlink Handicraft",
  tagline: "Handcrafted Agra Marble & Pietra Dura",
  ownerName: "Arif",
  phone: "+91 98370 42180",
  whatsapp: "919837042180",
  email: "arif@tajlinkhandicraft.in",
  supportEmail: "support@tajlinkhandicraft.in",
  address: "Tajganj Craft Enclave, Agra, Uttar Pradesh 282001, India",
  hours: "Mon – Sat · 9:30 AM – 7:30 PM IST",
  gstStatus: "GST Verified",
  gstNumber: "09AAACT0000A1Z5",
  yearsActive: 7,
  establishedYear: 2019,
  freeShippingThreshold: 1500,
  shippingFee: 120,
  usdRate: 84,
  promoCode: "TAJ10",
  promoDiscountPercent: 10,
  socials: {
    instagram: "https://instagram.com/tajlinkhandicraft",
    instagramHandle: "@tajlinkhandicraft",
    facebook: "https://facebook.com/tajlinkhandicraft",
    facebookHandle: "Tajlink Handicraft Agra",
    linkedin: "https://linkedin.com/company/tajlink-traders",
    linkedinHandle: "tajlink-traders",
    twitter: "https://x.com/tajlinkhandicraft",
    twitterHandle: "@tajlinkhandicraft",
    youtube: "https://youtube.com/@tajlinkhandicraft",
    youtubeHandle: "@tajlinkhandicraft"
  }
};

const DEFAULT_CATEGORIES = [
  { id: "all", label: "All Creations" },
  { id: "decor", label: "Marble Decor" },
  { id: "tableware", label: "Tableware & Coasters" },
  { id: "lighting", label: "Lamps & Tea Lights" },
  { id: "statues", label: "Statues & Figurines" },
  { id: "barware", label: "Barware & Glass" },
  { id: "stonecraft", label: "Stone Crafts" }
];

const DEFAULT_PRODUCTS = [
  {
    id: "prod-table-watch",
    name: "Table Watch",
    subtitle: "Hand-Painted Marble Pedestal Clock",
    category: "decor",
    price: 450,
    mrp: 650,
    unit: "Piece",
    moq: 1,
    stock: 48,
    sku: "TLT-TW-001",
    badge: "Bestseller",
    featured: true,
    image: "assets/images/table-watch.jpg",
    description:
      "A signature Tajlink Handicraft creation from Agra. Turned from fine marble into a graceful column pedestal topped with an antique brass bezel and Roman numeral dial, hand-painted in crimson, emerald, and gold Mughal floral motifs with delicate jewel accents.",
    specs: { Material: "Solid Marble & Brass Bezel", Craft: "Hand-Painted Mughal Meenakari", Height: "Approx. 6 Inches", Movement: "Silent Quartz Analog", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-flower-vase",
    name: "Flower Base",
    subtitle: "Pietra Dura Floral Inlay Marble Vase",
    category: "decor",
    price: 2000,
    mrp: 2650,
    unit: "Piece",
    moq: 1,
    stock: 22,
    sku: "TLT-FV-002",
    badge: "Hand-Inlaid",
    featured: true,
    image: "assets/images/flower-vase.jpg",
    description:
      "Classic baluster silhouette carved from pure white Makrana marble and inlaid by master Agra artisans using semi-precious stones in the centuries-old Pietra Dura tradition.",
    specs: { Material: "White Makrana Marble & Semi-Precious Stones", Craft: "Traditional Agra Pietra Dura (Pachikari)", Height: "Approx. 9 Inches", Finish: "Mirror Hand-Polish", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-tea-coaster",
    name: "Marble Tea Coaster",
    subtitle: "Inlaid Coaster Set with Holder",
    category: "tableware",
    price: 600,
    mrp: 850,
    unit: "Piece",
    moq: 1,
    stock: 60,
    sku: "TLT-TC-003",
    badge: "Gift Favorite",
    featured: true,
    image: "assets/images/tea-coaster.svg",
    description:
      "Cool, heat-resistant white marble coasters tucked inside a matching scalloped marble caddy inlaid with orange, crimson, and teal floral motifs.",
    specs: { Material: "White Indian Marble & Stone Inlay", Craft: "Pietra Dura Floral Pachikari", SetIncludes: "Coasters + Scalloped Marble Holder", Diameter: "3.5 Inches (Coasters)", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-fruit-bowl",
    name: "Marble Fruit Bowls",
    subtitle: "7-Inch Fluted Lotus Scalloped Bowl",
    category: "tableware",
    price: 900,
    mrp: 1299,
    unit: "Piece",
    moq: 1,
    stock: 35,
    sku: "TLT-FB-004",
    badge: "New Arrival",
    featured: true,
    image: "assets/images/fruit-bowl.jpg",
    description:
      "Hand-carved from a single block of crystalline white marble into a sweeping 7-inch scalloped lotus bowl with smooth interior polish.",
    specs: { Material: "Solid Crystalline White Marble", Craft: "Hand-Fluted & Hand-Polished", Diameter: "7 Inches", Care: "Wipe with soft damp cloth", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-tealight-holder",
    name: "Marble Tea Light Holders",
    subtitle: "Carved Translucent Lotus Candle Holder",
    category: "lighting",
    price: 450,
    mrp: 699,
    unit: "Piece",
    moq: 1,
    stock: 84,
    sku: "TLT-TL-005",
    badge: "Trending",
    featured: true,
    image: "assets/images/tealight-holder.jpg",
    description:
      "Delicately shaped like a blooming lotus, each petal is thinned by hand so the marble glows with a warm amber radiance when lit inside.",
    specs: { Material: "Translucent Carved White Marble", Craft: "Relief Petal Carving", Fit: "Standard Tealight & LED Votive", Height: "Approx. 3 Inches", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-marble-handwash",
    name: "Marble Handwash",
    subtitle: "Minimalist Marble Pump Soap Dispenser",
    category: "tableware",
    price: 500,
    mrp: 750,
    unit: "Bottle",
    moq: 1,
    stock: 42,
    sku: "TLT-HW-006",
    badge: "",
    featured: false,
    image: "assets/images/marble-handwash.svg",
    description:
      "Turned from solid veined white marble with a weighty grounded base and paired with a corrosion-resistant brushed chrome stainless pump top.",
    specs: { Material: "Natural White Marble & SS304 Pump", Capacity: "Approx. 250 ml", Finish: "Satin Smooth Stone Polish", Unit: "Sold per Bottle", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-elephant",
    name: "Elephant",
    subtitle: "Intricate Jali Carved Marble Figurine",
    category: "statues",
    price: 500,
    mrp: 780,
    unit: "Piece",
    moq: 1,
    stock: 30,
    sku: "TLT-EL-007",
    badge: "Artisan Pick",
    featured: false,
    image: "assets/images/marble-elephant.svg",
    description:
      "Hand-carved by Agra stone sculptors featuring delicate pierced jali latticework across the back and finely etched floral adornment.",
    specs: { Material: "Solid White Marble", Craft: "Agra Pierced Jali Undercut Carving", Dimensions: "Approx. 4 Inches", Weight: "Heavy Solid Stone", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-god-statue",
    name: "Marble God Statue",
    subtitle: "Sculpted White Makrana Marble Murti",
    category: "statues",
    price: 3500,
    mrp: 4500,
    unit: "Piece",
    moq: 10,
    stock: 18,
    sku: "TLT-GS-008",
    badge: "Wholesale MOQ",
    featured: true,
    image: "assets/images/god-statue.svg",
    description:
      "Exquisitely carved devotional white marble statue (Krishna, Ganesh & custom deities available on order) seated on a sculpted lotus pedestal.",
    specs: { Material: "Pure White Makrana Marble", Craft: "Fine Hand Sculpture", Deities: "Krishna, Ganesh & Custom Made", MOQ: "10 Pieces (Wholesale Tier)", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-marble-glass",
    name: "Marble Glass",
    subtitle: "Tapered Veined Marble Tumbler",
    category: "barware",
    price: 250,
    mrp: 399,
    unit: "Piece",
    moq: 1,
    stock: 96,
    sku: "TLT-MG-009",
    badge: "",
    featured: false,
    image: "assets/images/marble-glass.jpg",
    description:
      "Naturally insulating hand-turned marble tumbler that keeps drinks cool—equally handsome as a vanity brush holder or desk cup.",
    specs: { Material: "Natural Veined Indian Marble", Finish: "Food-Safe Sealed Smooth Polish", Capacity: "Approx. 200 ml", Unit: "Sold per Piece", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-onyx-shot",
    name: "Onyx Marbles Shot Glass",
    subtitle: "Banded Translucent Onyx Stemmed Goblet",
    category: "barware",
    price: 250,
    mrp: 420,
    unit: "Piece",
    moq: 1,
    stock: 72,
    sku: "TLT-OG-010",
    badge: "Limited Stone",
    featured: false,
    image: "assets/images/onyx-shot-glass.svg",
    description:
      "One-of-a-kind honey, ivory, and warm amber mineral bands carved from natural onyx marble with a precision-turned stem.",
    specs: { Material: "Natural Banded Onyx Marble", Pattern: "Every piece uniquely veined", Height: "Approx. 4 Inches", Care: "Hand wash gently in cool water", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-candle-holder",
    name: "Candle Holder",
    subtitle: "Turned Marble Pillar Candle Holder Pair",
    category: "lighting",
    price: 750,
    mrp: 1099,
    unit: "Piece",
    moq: 1,
    stock: 28,
    sku: "TLT-CH-011",
    badge: "New",
    featured: false,
    image: "assets/images/candle-holder.svg",
    description:
      "Architectural turned white marble pillar holders accented with slim antique brass collars for dining tables and consoles.",
    specs: { Material: "White Marble & Antique Brass Collar", Compatibility: "Pillar & Taper Candles", Finish: "Honed Satin Polish", Origin: "Agra, Uttar Pradesh" }
  },
  {
    id: "prod-stone-plate",
    name: "Taj Mahal Stone Craft Plate",
    subtitle: "Pietra Dura Semi-Precious Inlay Wall Plate",
    category: "stonecraft",
    price: 2450,
    mrp: 3200,
    unit: "Piece",
    moq: 1,
    stock: 15,
    sku: "TLT-SC-012",
    badge: "Collector Piece",
    featured: true,
    image: "assets/images/stone-craft-plate.svg",
    description:
      "Hand-cut lapis, malachite, jasper, and carnelian inlaid into a white Makrana marble disc depicting the Taj Mahal.",
    specs: { Material: "Makrana Marble & Natural Gem Stones", Craft: "Authentic Agra Pietra Dura", Display: "Includes Brass Easel Stand", Diameter: "8 Inches", Origin: "Agra, Uttar Pradesh" }
  }
];

const DEFAULT_REVIEWS = [
  { id: "rev-1", productId: "prod-flower-vase", author: "Ananya Verma", location: "New Delhi", rating: 5, title: "Exact Pietra Dura craftsmanship from Agra!", comment: "Ordered the inlaid Flower Base for our living room console and it exceeded every expectation. Triple-layered packaging with zero scratches.", date: "2026-11-18", verified: true, reply: "Thank you so much Ananya ji! Warm regards from Arif & our Agra workshop." },
  { id: "rev-2", productId: "prod-table-watch", author: "Rajesh Malhotra", location: "Jaipur", rating: 5, title: "Ordered 25 pieces for corporate Diwali gifting", comment: "The hand-painted Table Watch is a conversation starter on every desk. Timely dispatch from Tajlink Handicraft.", date: "2026-10-29", verified: true, reply: "" },
  { id: "rev-3", productId: "prod-tealight-holder", author: "Meera Nair", location: "Bengaluru", rating: 5, title: "Magical warm glow at night", comment: "Light shines softly right through the carved petals—truly calming ambience.", date: "2026-12-02", verified: true, reply: "" },
  { id: "rev-4", productId: "prod-tea-coaster", author: "Sameer Khan", location: "Lucknow", rating: 4, title: "Sturdy and genuinely inlaid", comment: "Beautiful coasters with proper weight and smooth finish.", date: "2026-11-05", verified: true, reply: "Natural mineral veining is the hallmark of genuine marble—glad you love them!" },
  { id: "rev-5", productId: "prod-stone-plate", author: "Priya Deshmukh", location: "Mumbai", rating: 5, title: "Centerpiece worthy of a boutique gallery", comment: "Gifted the Taj Mahal inlay plate to friends moving abroad. Even the brass stand feels substantial.", date: "2026-12-10", verified: true, reply: "" },
  { id: "rev-6", productId: "prod-fruit-bowl", author: "Vikram Singhania", location: "Chandigarh", rating: 5, title: "Heavy, glossy, sculpted to perfection", comment: "7-inch bowl looks even more luxurious on our dining table than in photos.", date: "2026-11-24", verified: true, reply: "" }
];

const DEFAULT_ORDERS = [
  {
    id: "TLT-260418",
    date: "2026-12-15T11:30:00Z",
    customer: { name: "Kavita Sharma", phone: "+91 98110 22345", email: "kavita.sharma@example.com" },
    address: { line1: "42, Shivalik Enclave, Sector 14", area: "Near Heritage Park", city: "Gurugram", state: "Haryana", pincode: "122001", type: "Home", notes: "Please call before delivery" },
    paymentMethod: "UPI / QR Instant",
    paymentStatus: "Paid",
    status: "Packed",
    courier: "BlueDart Express",
    trackingNumber: "BD784512390IN",
    promoCode: "",
    items: [
      { id: "prod-flower-vase", name: "Flower Base", price: 2000, qty: 1, image: "assets/images/flower-vase.jpg" },
      { id: "prod-tealight-holder", name: "Marble Tea Light Holders", price: 450, qty: 2, image: "assets/images/tealight-holder.jpg" }
    ],
    subtotal: 2900,
    discount: 0,
    shipping: 0,
    total: 2900
  }
];

const DEFAULT_TICKETS = [
  {
    id: "FBK-1042",
    type: "feedback",
    name: "Neha Agarwal",
    email: "neha@example.com",
    phone: "+91 99200 11884",
    rating: 5,
    subject: "Packaging & finish praise",
    message: "Impressed with the safe foam packing for delicate marble tealight holders. Smooth buying experience.",
    orderId: "",
    status: "Resolved",
    date: "2026-12-12"
  }
];

let dbInstance = null;
let seededPromise = null;

export function getDb() {
  if (!dbInstance) dbInstance = getDatabase();
  return dbInstance;
}

export async function ensureSeeded(force = false) {
  if (!force && seededPromise) return seededPromise;
  const run = async () => {
    const db = getDb();
    const [{ cnt }] = await db.sql`SELECT COUNT(*)::int AS cnt FROM products`;
    const [{ ccnt }] = await db.sql`SELECT COUNT(*)::int AS ccnt FROM categories`;
    if (!force && (cnt > 0 || ccnt > 0)) {
      const pinRows = await db.sql`SELECT value FROM settings WHERE key = 'ownerPinHash'`;
      if (!pinRows.length) {
        const defaultPin = process.env.ADMIN_PIN || "1234";
        await db.sql`
          INSERT INTO settings (key, value) VALUES ('ownerPinHash', ${hashPin(defaultPin)})
          ON CONFLICT (key) DO NOTHING
        `;
      }
      return;
    }

    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      if (force) {
        await client.query(`
          DELETE FROM order_items;
          DELETE FROM orders;
          DELETE FROM reviews;
          DELETE FROM tickets;
          DELETE FROM products;
          DELETE FROM categories;
          DELETE FROM settings;
        `);
      }

      const defaultPin = process.env.ADMIN_PIN || "1234";
      await client.query(
        "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        ["publicSettings", JSON.stringify(DEFAULT_SETTINGS)]
      );
      await client.query(
        "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        ["ownerPinHash", hashPin(defaultPin)]
      );

      for (let i = 0; i < DEFAULT_CATEGORIES.length; i++) {
        const c = DEFAULT_CATEGORIES[i];
        await client.query(
          "INSERT INTO categories (id, label, sort_order) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING",
          [c.id, c.label, i]
        );
      }

      for (let i = 0; i < DEFAULT_PRODUCTS.length; i++) {
        const p = DEFAULT_PRODUCTS[i];
        const ts = new Date(Date.now() - i * 1000).toISOString();
        await client.query(
          `INSERT INTO products (
            id, name, subtitle, category, price, mrp, unit, moq, stock,
            sku, badge, featured, image, description, specs_json, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$16)
          ON CONFLICT (id) DO NOTHING`,
          [p.id, p.name, p.subtitle, p.category, p.price, p.mrp, p.unit, p.moq, p.stock, p.sku, p.badge, Boolean(p.featured), p.image, p.description, JSON.stringify(p.specs || {}), ts]
        );
      }

      for (const r of DEFAULT_REVIEWS) {
        await client.query(
          `INSERT INTO reviews (id, product_id, author, location, rating, title, comment, date, verified, reply)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
          [r.id, r.productId, r.author, r.location, r.rating, r.title, r.comment, r.date, Boolean(r.verified), r.reply]
        );
      }

      for (const o of DEFAULT_ORDERS) {
        await client.query(
          `INSERT INTO orders (
            id, date, customer_name, customer_phone, customer_email,
            addr_line1, addr_area, addr_city, addr_state, addr_pincode,
            addr_type, addr_notes, payment_method, payment_status, status,
            tracking_number, courier, promo_code,
            subtotal, discount, shipping, total, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$2,$2)
          ON CONFLICT (id) DO NOTHING`,
          [
            o.id, o.date, o.customer.name, o.customer.phone, o.customer.email,
            o.address.line1, o.address.area, o.address.city, o.address.state, o.address.pincode,
            o.address.type, o.address.notes, o.paymentMethod, o.paymentStatus, o.status,
            o.trackingNumber, o.courier, o.promoCode,
            o.subtotal, o.discount, o.shipping, o.total
          ]
        );
        for (const it of o.items) {
          await client.query(
            "INSERT INTO order_items (order_id, product_id, name, price, qty, image) VALUES ($1,$2,$3,$4,$5,$6)",
            [o.id, it.id, it.name, it.price, it.qty, it.image]
          );
        }
      }

      for (const t of DEFAULT_TICKETS) {
        await client.query(
          `INSERT INTO tickets (id, type, name, email, phone, rating, subject, message, order_id, status, date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING`,
          [t.id, t.type, t.name, t.email, t.phone, t.rating, t.subject, t.message, t.orderId, t.status, t.date]
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => { });
      throw err;
    } finally {
      client.release();
    }
  };
  seededPromise = run().catch((err) => {
    seededPromise = null;
    throw err;
  });
  return seededPromise;
}

const mapProduct = (r) => ({
  id: r.id,
  name: r.name,
  subtitle: r.subtitle,
  category: r.category,
  price: Number(r.price),
  mrp: Number(r.mrp),
  unit: r.unit,
  moq: Number(r.moq),
  stock: Number(r.stock),
  sku: r.sku,
  badge: r.badge,
  featured: Boolean(r.featured),
  image: r.image,
  description: r.description,
  specs: typeof r.specs_json === "string" ? JSON.parse(r.specs_json || "{}") : (r.specs_json || {})
});

const mapReview = (r) => ({
  id: r.id,
  productId: r.product_id,
  author: r.author,
  location: r.location,
  rating: Number(r.rating),
  title: r.title,
  comment: r.comment,
  date: r.date,
  verified: Boolean(r.verified),
  reply: r.reply
});

const mapTicket = (r) => ({
  id: r.id,
  type: r.type,
  name: r.name,
  email: r.email,
  phone: r.phone,
  rating: r.rating == null ? null : Number(r.rating),
  subject: r.subject,
  message: r.message,
  orderId: r.order_id,
  status: r.status,
  date: r.date
});

const mapOrder = (r, items) => ({
  id: r.id,
  date: r.date instanceof Date ? r.date.toISOString() : String(r.date),
  customer: { name: r.customer_name, phone: r.customer_phone, email: r.customer_email },
  address: { line1: r.addr_line1, area: r.addr_area, city: r.addr_city, state: r.addr_state, pincode: r.addr_pincode, type: r.addr_type, notes: r.addr_notes },
  paymentMethod: r.payment_method,
  paymentStatus: r.payment_status || "Pending",
  status: r.status,
  trackingNumber: r.tracking_number || "",
  courier: r.courier || "",
  updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at || r.date),
  promoCode: r.promo_code,
  items: items.map((it) => ({ id: it.product_id, name: it.name, price: Number(it.price), qty: Number(it.qty), image: it.image })),
  subtotal: Number(r.subtotal),
  discount: Number(r.discount),
  shipping: Number(r.shipping),
  total: Number(r.total)
});

async function getSetting(key) {
  const rows = await getDb().sql`SELECT value FROM settings WHERE key = ${key}`;
  return rows.length ? rows[0].value : null;
}

export async function getPublicSettings() {
  const raw = await getSetting("publicSettings");
  const parsed = raw ? JSON.parse(raw) : { ...DEFAULT_SETTINGS };
  delete parsed.ownerPin;
  delete parsed.ownerPinHash;
  return parsed;
}

export async function updateSettings(patch) {
  const current = await getPublicSettings();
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
    socials: { ...(current.socials || {}), ...(patch.socials || {}) }
  };
  const db = getDb();
  await db.sql`
    INSERT INTO settings (key, value) VALUES ('publicSettings', ${JSON.stringify(next)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  if (patch.newOwnerPin && String(patch.newOwnerPin).trim().length >= 4) {
    await db.sql`
      INSERT INTO settings (key, value) VALUES ('ownerPinHash', ${hashPin(String(patch.newOwnerPin).trim())})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
  }
  return next;
}

/* ---------- Auth Sessions ---------- */
export async function createSession(pin) {
  const hash = await getSetting("ownerPinHash");
  if (!verifyPin(pin, hash)) return null;
  const db = getDb();
  const now = Date.now();
  await db.sql`DELETE FROM sessions WHERE expires_at < ${now}`;
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = now + SESSION_TTL_MS;
  await db.sql`INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (${tokenHash}, ${now}, ${expiresAt})`;
  return { token, expiresAt };
}

export async function validateSession(token) {
  if (!token || typeof token !== "string") return false;
  const db = getDb();
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const rows = await db.sql`SELECT expires_at FROM sessions WHERE token_hash = ${tokenHash}`;
  if (!rows.length) return false;
  if (Number(rows[0].expires_at) < Date.now()) {
    await db.sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
    return false;
  }
  return true;
}

export async function deleteSession(token) {
  if (!token) return;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await getDb().sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
}

/* ---------- Categories ---------- */
export async function listCategories() {
  const rows = await getDb().sql`SELECT id, label FROM categories ORDER BY sort_order ASC, created_at ASC`;
  return rows.map((r) => ({ id: r.id, label: r.label }));
}

export async function createCategory(label) {
  const clean = String(label || "").trim();
  if (!clean) throw new HttpError(400, "Category name is required.");
  const existing = await listCategories();
  if (existing.some((c) => c.id !== "all" && c.label.toLowerCase() === clean.toLowerCase())) {
    throw new HttpError(409, `Category "${clean}" already exists.`);
  }
  const id = slugifyCategoryId(clean, new Set(existing.map((c) => c.id)));
  const db = getDb();
  const [{ m }] = await db.sql`SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM categories`;
  await db.sql`INSERT INTO categories (id, label, sort_order) VALUES (${id}, ${clean}, ${m + 1})`;
  return { id, label: clean };
}

export async function renameCategory(id, label) {
  const clean = String(label || "").trim();
  if (!clean) throw new HttpError(400, "Category name cannot be empty.");
  const db = getDb();
  const found = await db.sql`SELECT id FROM categories WHERE id = ${id}`;
  if (!found.length) throw new HttpError(404, "Category not found.");
  if (id !== "all") {
    const dup = await db.sql`SELECT id FROM categories WHERE id != ${id} AND id != 'all' AND LOWER(label) = LOWER(${clean})`;
    if (dup.length) throw new HttpError(409, `Another category named "${clean}" already exists.`);
  }
  await db.sql`UPDATE categories SET label = ${clean} WHERE id = ${id}`;
  return { id, label: clean };
}

export async function reorderCategories(orderedIds) {
  if (!Array.isArray(orderedIds) || !orderedIds.length) {
    throw new HttpError(400, "orderedIds array is required.");
  }
  const existing = (await listCategories()).map((c) => c.id);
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
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < finalOrder.length; i++) {
      await client.query("UPDATE categories SET sort_order = $1 WHERE id = $2", [i, finalOrder[i]]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
  return listCategories();
}

export async function deleteCategory(id) {
  if (id === "all") throw new HttpError(400, 'Cannot delete the pinned "All" category.');
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const catRes = await client.query("SELECT id FROM categories WHERE id != 'all' ORDER BY sort_order ASC");
    const editable = catRes.rows.map((r) => r.id);
    if (editable.length <= 1) throw new HttpError(400, "Keep at least one product category.");
    if (!editable.includes(id)) throw new HttpError(404, "Category not found.");
    const fallback = editable.find((c) => c !== id);
    const upd = await client.query("UPDATE products SET category = $1, updated_at = NOW() WHERE category = $2", [fallback, id]);
    await client.query("DELETE FROM categories WHERE id = $1", [id]);
    await client.query("COMMIT");
    return { deleted: id, reassignedTo: fallback, reassignedCount: upd.rowCount || 0 };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- Products ---------- */
export async function listProducts({ category, q, sort } = {}) {
  const db = getDb();
  const clauses = [];
  const params = [];
  if (category && category !== "all") {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }
  if (q && String(q).trim()) {
    params.push(`%${String(q).trim().toLowerCase()}%`);
    const p = `$${params.length}`;
    clauses.push(`(LOWER(name) LIKE ${p} OR LOWER(subtitle) LIKE ${p} OR LOWER(description) LIKE ${p} OR LOWER(category) LIKE ${p})`);
  }
  let orderSql = "featured DESC, created_at DESC";
  if (sort === "price-asc") orderSql = "price ASC";
  else if (sort === "price-desc") orderSql = "price DESC";
  else if (sort === "name") orderSql = "LOWER(name) ASC";

  const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const { rows } = await db.pool.query(`SELECT * FROM products ${whereSql} ORDER BY ${orderSql}`, params);
  return rows.map(mapProduct);
}

export async function getProduct(id) {
  const rows = await getDb().sql`SELECT * FROM products WHERE id = ${id}`;
  return rows.length ? mapProduct(rows[0]) : null;
}

export async function upsertProduct(id, payload) {
  const name = String(payload.name || "").trim();
  const price = Number(payload.price);
  if (!name) throw new HttpError(400, "Product name is required.");
  if (!Number.isFinite(price) || price <= 0) throw new HttpError(400, "Valid selling price (> 0) is required.");

  const db = getDb();
  const category = String(payload.category || "").trim();
  const catRows = await db.sql`SELECT id FROM categories WHERE id = ${category} AND id != 'all'`;
  if (!catRows.length) throw new HttpError(400, "Please choose a valid product category.");

  const prodId = id || payload.id || `prod-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
  const specsJson = JSON.stringify(payload.specs && typeof payload.specs === "object" ? payload.specs : {});

  await db.sql`
    INSERT INTO products (
      id, name, subtitle, category, price, mrp, unit, moq, stock,
      sku, badge, featured, image, description, specs_json, updated_at
    ) VALUES (
      ${prodId}, ${name}, ${String(payload.subtitle || "").trim()}, ${category},
      ${price}, ${Math.max(0, Number(payload.mrp) || 0)}, ${String(payload.unit || "Piece").trim() || "Piece"},
      ${Math.max(1, Math.floor(Number(payload.moq) || 1))}, ${Math.max(0, Math.floor(Number(payload.stock) || 0))},
      ${String(payload.sku || "").trim()}, ${String(payload.badge || "").trim()}, ${Boolean(payload.featured)},
      ${String(payload.image || "assets/images/placeholder-marble.svg").trim()},
      ${String(payload.description || "").trim()}, ${specsJson}::jsonb, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      subtitle = EXCLUDED.subtitle,
      category = EXCLUDED.category,
      price = EXCLUDED.price,
      mrp = EXCLUDED.mrp,
      unit = EXCLUDED.unit,
      moq = EXCLUDED.moq,
      stock = EXCLUDED.stock,
      sku = EXCLUDED.sku,
      badge = EXCLUDED.badge,
      featured = EXCLUDED.featured,
      image = EXCLUDED.image,
      description = EXCLUDED.description,
      specs_json = EXCLUDED.specs_json,
      updated_at = NOW()
  `;
  return getProduct(prodId);
}

export async function quickUpdateProduct(id, patch) {
  const existing = await getProduct(id);
  if (!existing) throw new HttpError(404, "Product not found.");
  const nextPrice = patch.price !== undefined ? Number(patch.price) : existing.price;
  if (!Number.isFinite(nextPrice) || nextPrice <= 0) throw new HttpError(400, "Price must be greater than 0.");
  const nextCat = patch.category !== undefined ? String(patch.category) : existing.category;
  const db = getDb();
  const catRows = await db.sql`SELECT id FROM categories WHERE id = ${nextCat} AND id != 'all'`;
  if (!catRows.length) throw new HttpError(400, "Invalid category.");
  const nextMrp = patch.mrp !== undefined ? Math.max(0, Number(patch.mrp) || 0) : existing.mrp;
  const nextStock = patch.stock !== undefined ? Math.max(0, Math.floor(Number(patch.stock) || 0)) : existing.stock;
  const nextMoq = patch.moq !== undefined ? Math.max(1, Math.floor(Number(patch.moq) || 1)) : existing.moq;

  await db.sql`
    UPDATE products SET category = ${nextCat}, price = ${nextPrice}, mrp = ${nextMrp},
      stock = ${nextStock}, moq = ${nextMoq}, updated_at = NOW()
    WHERE id = ${id}
  `;
  return getProduct(id);
}

export async function deleteProduct(id) {
  const { rowCount } = await getDb().pool.query("DELETE FROM products WHERE id = $1", [id]);
  if (!rowCount) throw new HttpError(404, "Product not found.");
  return { deleted: id };
}

/* ---------- Reviews ---------- */
export async function listReviews(productId) {
  const db = getDb();
  const rows = productId
    ? await db.sql`SELECT * FROM reviews WHERE product_id = ${productId} ORDER BY date DESC, created_at DESC`
    : await db.sql`SELECT * FROM reviews ORDER BY date DESC, created_at DESC`;
  return rows.map(mapReview);
}

export async function createReview(payload) {
  const productId = String(payload.productId || "").trim();
  const author = String(payload.author || "").trim();
  const title = String(payload.title || "").trim();
  const comment = String(payload.comment || "").trim();
  const rating = Math.max(1, Math.min(5, Math.round(Number(payload.rating) || 5)));
  if (!(await getProduct(productId))) throw new HttpError(400, "Selected product does not exist.");
  if (!author || !title || !comment) throw new HttpError(400, "Author, headline, and review comment are required.");
  const id = `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
  const dateStr = new Date().toISOString().slice(0, 10);
  await getDb().sql`
    INSERT INTO reviews (id, product_id, author, location, rating, title, comment, date, verified, reply)
    VALUES (${id}, ${productId}, ${author}, ${String(payload.location || "").trim()}, ${rating}, ${title}, ${comment}, ${dateStr}, TRUE, '')
  `;
  const [row] = await getDb().sql`SELECT * FROM reviews WHERE id = ${id}`;
  return mapReview(row);
}

export async function replyReview(id, reply) {
  const rows = await getDb().sql`UPDATE reviews SET reply = ${String(reply || "").trim()} WHERE id = ${id} RETURNING *`;
  if (!rows.length) throw new HttpError(404, "Review not found.");
  return mapReview(rows[0]);
}

export async function deleteReview(id) {
  const { rowCount } = await getDb().pool.query("DELETE FROM reviews WHERE id = $1", [id]);
  if (!rowCount) throw new HttpError(404, "Review not found.");
  return { deleted: id };
}

/* ---------- Orders (Atomic Stock Decrement & Server-Side Totals) ---------- */
export async function createOrder(payload) {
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
  const paymentMethod = allowedPayments.has(payload.paymentMethod) ? payload.paymentMethod : "Cash on Delivery (COD)";

  const settings = await getPublicSettings();
  const qtyMap = new Map();
  for (const it of items) {
    const pid = String(it.id || "").trim();
    const qty = Math.floor(Number(it.qty));
    if (!pid || !Number.isFinite(qty) || qty < 1) throw new HttpError(400, "Invalid item or quantity.");
    qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
  }

  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    let subtotal = 0;
    const lineItems = [];
    for (const [pid, qty] of qtyMap.entries()) {
      const pRes = await client.query("SELECT * FROM products WHERE id = $1 FOR UPDATE", [pid]);
      if (!pRes.rows.length) throw new HttpError(404, `Product "${pid}" is no longer available.`);
      const prod = pRes.rows[0];
      const minQ = Math.max(1, Number(prod.moq) || 1);
      if (qty < minQ) throw new HttpError(400, `Minimum order quantity for "${prod.name}" is ${minQ}.`);
      const upd = await client.query(
        "UPDATE products SET stock = stock - $1, updated_at = NOW() WHERE id = $2 AND stock >= $1",
        [qty, pid]
      );
      if (!upd.rowCount) throw new HttpError(409, `Insufficient stock for "${prod.name}" (${prod.stock} left).`);
      subtotal += Number(prod.price) * qty;
      lineItems.push({ id: prod.id, name: prod.name, price: Number(prod.price), qty, image: prod.image });
    }

    const reqPromo = String(payload.promoCode || "").trim().toUpperCase();
    const validPromo = String(settings.promoCode || "TAJ10").toUpperCase();
    const appliedPromo = reqPromo && reqPromo === validPromo ? validPromo : "";
    const discount = appliedPromo ? Math.round((subtotal * (Number(settings.promoDiscountPercent) || 10)) / 100) : 0;
    const afterDisc = Math.max(0, subtotal - discount);
    const threshold = Number(settings.freeShippingThreshold) || 1500;
    const shipping = afterDisc >= threshold ? 0 : Number(settings.shippingFee) || 120;
    const total = afterDisc + shipping;
    const orderId = `TLT-${String(Date.now()).slice(-6)}${Math.floor(10 + Math.random() * 89)}`;

    await client.query(
      `INSERT INTO orders (
        id, date, customer_name, customer_phone, customer_email,
        addr_line1, addr_area, addr_city, addr_state, addr_pincode,
        addr_type, addr_notes, payment_method, payment_status, status,
        tracking_number, courier, promo_code,
        subtotal, discount, shipping, total, created_at, updated_at
      ) VALUES ($1,NOW(),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Pending','Placed','','',$13,$14,$15,$16,$17,NOW(),NOW())`,
      [
        orderId, String(customer.name).trim(), String(customer.phone).trim(), String(customer.email).trim(),
        String(address.line1).trim(), String(address.area || "").trim(), String(address.city).trim(),
        String(address.state).trim(), String(address.pincode).trim(), String(address.type || "Home").trim(),
        String(address.notes || "").trim(), paymentMethod, appliedPromo, subtotal, discount, shipping, total
      ]
    );
    for (const li of lineItems) {
      await client.query(
        "INSERT INTO order_items (order_id, product_id, name, price, qty, image) VALUES ($1,$2,$3,$4,$5,$6)",
        [orderId, li.id, li.name, li.price, li.qty, li.image]
      );
    }
    await client.query("COMMIT");
    return getOrder(orderId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function getOrder(orderId) {
  const db = getDb();
  const rows = await db.sql`SELECT * FROM orders WHERE id = ${orderId}`;
  if (!rows.length) return null;
  const items = await db.sql`SELECT * FROM order_items WHERE order_id = ${orderId} ORDER BY id ASC`;
  return mapOrder(rows[0], items);
}

export async function listOrders() {
  const db = getDb();
  const orders = await db.sql`SELECT * FROM orders ORDER BY created_at DESC`;
  if (!orders.length) return [];
  const allItems = await db.sql`SELECT * FROM order_items ORDER BY id ASC`;
  const byOrder = new Map();
  for (const it of allItems) {
    if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []);
    byOrder.get(it.order_id).push(it);
  }
  return orders.map((o) => mapOrder(o, byOrder.get(o.id) || []));
}

export async function listOrdersByContact(query) {
  const clean = String(query || "").trim().toLowerCase();
  if (!clean) return [];
  const phoneNorm = clean.replace(/[+\s-]/g, "");
  const orders = await getDb().sql`
    SELECT * FROM orders
    WHERE LOWER(customer_email) = ${clean}
       OR REPLACE(REPLACE(REPLACE(customer_phone,' ',''),'+',''),'-','') = ${phoneNorm}
    ORDER BY created_at DESC LIMIT 50
  `;
  const out = [];
  for (const o of orders) {
    const items = await getDb().sql`SELECT * FROM order_items WHERE order_id = ${o.id}`;
    out.push(mapOrder(o, items));
  }
  return out;
}

export async function updateOrder(orderId, patch = {}) {
  const allowedStatuses = new Set(["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded"]);
  const allowedPayStatuses = new Set(["Pending", "Paid", "Failed", "Refunded"]);

  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const oRes = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!oRes.rows.length) throw new HttpError(404, "Order not found.");
    const existing = oRes.rows[0];

    const nextStatus = patch.status !== undefined ? String(patch.status).trim() : existing.status;
    if (!allowedStatuses.has(nextStatus)) throw new HttpError(400, "Invalid order status.");
    let nextPayStatus = patch.paymentStatus !== undefined ? String(patch.paymentStatus).trim() : existing.payment_status;
    if (patch.paymentStatus === undefined && nextStatus === "Refunded") nextPayStatus = "Refunded";
    if (!allowedPayStatuses.has(nextPayStatus)) throw new HttpError(400, "Invalid payment status.");

    const nextTracking = patch.trackingNumber !== undefined ? String(patch.trackingNumber).trim().slice(0, 80) : existing.tracking_number;
    const nextCourier = patch.courier !== undefined ? String(patch.courier).trim().slice(0, 80) : existing.courier;

    await client.query(
      "UPDATE orders SET status=$1, payment_status=$2, tracking_number=$3, courier=$4, updated_at=NOW() WHERE id=$5",
      [nextStatus, nextPayStatus, nextTracking, nextCourier, orderId]
    );

    const wasActive = !["Cancelled", "Refunded"].includes(existing.status);
    const nowClosed = ["Cancelled", "Refunded"].includes(nextStatus);
    if (patch.restock && wasActive && nowClosed) {
      const iRes = await client.query("SELECT product_id, qty FROM order_items WHERE order_id = $1", [orderId]);
      for (const it of iRes.rows) {
        await client.query("UPDATE products SET stock = stock + $1, updated_at = NOW() WHERE id = $2", [it.qty, it.product_id]);
      }
    }
    await client.query("COMMIT");
    return getOrder(orderId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- Tickets ---------- */
export async function createTicket(payload) {
  const type = String(payload.type || "contact").toLowerCase();
  const prefixMap = { feedback: "FBK", complaint: "CMP", quote: "QTE", contact: "MSG" };
  if (!prefixMap[type]) throw new HttpError(400, "Invalid ticket type.");
  const name = String(payload.name || "").trim();
  const email = String(payload.email || "").trim();
  const subject = String(payload.subject || "").trim();
  const message = String(payload.message || "").trim();
  if (!name || !email || !subject || !message) throw new HttpError(400, "Name, email, subject, and message are required.");
  const id = `${prefixMap[type]}-${Math.floor(1000 + Math.random() * 9000)}`;
  const rating = payload.rating == null ? null : Math.max(1, Math.min(5, Number(payload.rating) || 5));
  const dateStr = new Date().toISOString().slice(0, 10);
  await getDb().sql`
    INSERT INTO tickets (id, type, name, email, phone, rating, subject, message, order_id, status, date)
    VALUES (${id}, ${type}, ${name}, ${email}, ${String(payload.phone || "").trim()}, ${rating}, ${subject}, ${message}, ${String(payload.orderId || "").trim()}, 'Open', ${dateStr})
  `;
  const [row] = await getDb().sql`SELECT * FROM tickets WHERE id = ${id}`;
  return mapTicket(row);
}

export async function trackTicket(id) {
  const rows = await getDb().sql`SELECT id, type, status, subject, date FROM tickets WHERE UPPER(id) = UPPER(${id})`;
  return rows.length ? rows[0] : null;
}

export async function listTickets() {
  const rows = await getDb().sql`SELECT * FROM tickets ORDER BY created_at DESC`;
  return rows.map(mapTicket);
}

export async function updateTicketStatus(id, status) {
  const allowed = new Set(["Open", "In Review", "Resolved"]);
  if (!allowed.has(status)) throw new HttpError(400, "Invalid ticket status.");
  const rows = await getDb().sql`UPDATE tickets SET status = ${status} WHERE id = ${id} RETURNING *`;
  if (!rows.length) throw new HttpError(404, "Ticket not found.");
  return mapTicket(rows[0]);
}

/* ---------- Admin Unread Notification Tracking ---------- */
async function getAdminSeen() {
  const raw = await getSetting("adminSeen");
  try {
    const p = raw ? JSON.parse(raw) : {};
    return { orders: p.orders || "", products: p.products || "", categories: p.categories || "", reviews: p.reviews || "", tickets: p.tickets || "" };
  } catch {
    return { orders: "", products: "", categories: "", reviews: "", tickets: "" };
  }
}

export async function getUnreadCounts() {
  const seen = await getAdminSeen();
  const db = getDb();
  const [o] = seen.orders
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM orders WHERE status = 'Placed' AND created_at > ${seen.orders}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM orders WHERE status = 'Placed'`;
  const [p] = seen.products
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM products WHERE stock <= 5 AND updated_at > ${seen.products}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM products WHERE stock <= 5`;
  const [c] = seen.categories
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM categories WHERE id != 'all' AND created_at > ${seen.categories}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM categories WHERE id != 'all'`;
  const [r] = seen.reviews
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM reviews WHERE created_at > ${seen.reviews}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM reviews`;
  const [t] = seen.tickets
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM tickets WHERE status != 'Resolved' AND created_at > ${seen.tickets}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM tickets WHERE status != 'Resolved'`;
  return { orders: o.cnt, products: p.cnt, categories: c.cnt, reviews: r.cnt, tickets: t.cnt };
}

export async function markSectionSeen(section) {
  const allowed = new Set(["orders", "products", "categories", "reviews", "tickets"]);
  const seen = await getAdminSeen();
  const now = new Date().toISOString();
  if (section === "all") {
    for (const k of allowed) seen[k] = now;
  } else if (allowed.has(section)) {
    seen[section] = now;
  } else {
    throw new HttpError(400, "Invalid notification section.");
  }
  await getDb().sql`
    INSERT INTO settings (key, value) VALUES ('adminSeen', ${JSON.stringify(seen)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return getUnreadCounts();
}

/* ---------- Aggregates & Backup ---------- */
export async function getStorefrontSnapshot() {
  const [settings, categories, products, reviews] = await Promise.all([
    getPublicSettings(), listCategories(), listProducts(), listReviews()
  ]);
  return { settings, categories, products, reviews };
}

export async function getDashboardData() {
  const [storefront, orders, tickets, unread] = await Promise.all([
    getStorefrontSnapshot(), listOrders(), listTickets(), getUnreadCounts()
  ]);
  const revenue = orders.reduce((s, o) => s + Number(o.total || 0), 0);
  return {
    ...storefront,
    orders,
    tickets,
    unread,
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

export async function exportAll() {
  return { exportedAt: new Date().toISOString(), ...(await getDashboardData()) };
}

export async function importAll(data) {
  if (!data || !Array.isArray(data.products) || !data.settings) {
    throw new HttpError(400, "Backup JSON must contain settings and products arrays.");
  }
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM order_items; DELETE FROM orders; DELETE FROM reviews; DELETE FROM tickets; DELETE FROM products; DELETE FROM categories;");
    const cur = await getPublicSettings();
    const merged = { ...cur, ...data.settings };
    delete merged.ownerPin;
    delete merged.ownerPinHash;
    await client.query("INSERT INTO settings (key, value) VALUES ('publicSettings',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(merged)]);
    if (data.settings.ownerPin && String(data.settings.ownerPin).trim().length >= 4) {
      await client.query("INSERT INTO settings (key, value) VALUES ('ownerPinHash',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [hashPin(String(data.settings.ownerPin).trim())]);
    }
    const rawCats = Array.isArray(data.categories) && data.categories.length ? data.categories : DEFAULT_CATEGORIES;
    const seen = new Set(["all"]);
    const cats = [rawCats.find((c) => c && c.id === "all") || { id: "all", label: "All Creations" }];
    for (const c of rawCats) {
      if (c && c.id && c.label && !seen.has(c.id)) { seen.add(c.id); cats.push(c); }
    }
    for (let i = 0; i < cats.length; i++) {
      await client.query("INSERT INTO categories (id, label, sort_order) VALUES ($1,$2,$3)", [cats[i].id, cats[i].label, i]);
    }
    const fallback = (cats.find((c) => c.id !== "all") || { id: "decor" }).id;
    for (let i = 0; i < data.products.length; i++) {
      const p = data.products[i];
      const catId = seen.has(p.category) && p.category !== "all" ? p.category : fallback;
      await client.query(
        `INSERT INTO products (id,name,subtitle,category,price,mrp,unit,moq,stock,sku,badge,featured,image,description,specs_json)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)`,
        [p.id || `prod-${Date.now()}-${i}`, p.name, p.subtitle || "", catId, Math.max(1, Number(p.price) || 1), Math.max(0, Number(p.mrp) || 0), p.unit || "Piece", Math.max(1, Number(p.moq) || 1), Math.max(0, Number(p.stock) || 0), p.sku || "", p.badge || "", Boolean(p.featured), p.image || "assets/images/placeholder-marble.svg", p.description || "", JSON.stringify(p.specs || {})]
      );
    }
    if (Array.isArray(data.reviews)) {
      for (const r of data.reviews) {
        await client.query(
          "INSERT INTO reviews (id,product_id,author,location,rating,title,comment,date,verified,reply) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING",
          [r.id || `rev-${Date.now()}-${Math.random()}`, r.productId, r.author, r.location || "", Math.max(1, Math.min(5, Number(r.rating) || 5)), r.title, r.comment, r.date || new Date().toISOString().slice(0, 10), Boolean(r.verified), r.reply || ""]
        );
      }
    }
    if (Array.isArray(data.orders)) {
      for (const o of data.orders) {
        await client.query(
          `INSERT INTO orders (id,date,customer_name,customer_phone,customer_email,addr_line1,addr_area,addr_city,addr_state,addr_pincode,addr_type,addr_notes,payment_method,payment_status,status,tracking_number,courier,promo_code,subtotal,discount,shipping,total,created_at,updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$2,$2) ON CONFLICT (id) DO NOTHING`,
          [o.id, o.date || new Date().toISOString(), o.customer.name, o.customer.phone, o.customer.email, o.address.line1, o.address.area || "", o.address.city, o.address.state, o.address.pincode, o.address.type || "Home", o.address.notes || "", o.paymentMethod, o.paymentStatus || "Pending", o.status || "Placed", o.trackingNumber || "", o.courier || "", o.promoCode || "", Number(o.subtotal || 0), Number(o.discount || 0), Number(o.shipping || 0), Number(o.total || 0)]
        );
        for (const it of o.items || []) {
          await client.query("INSERT INTO order_items (order_id,product_id,name,price,qty,image) VALUES ($1,$2,$3,$4,$5,$6)", [o.id, it.id, it.name, Number(it.price), Number(it.qty), it.image || ""]);
        }
      }
    }
    if (Array.isArray(data.tickets)) {
      for (const t of data.tickets) {
        await client.query(
          "INSERT INTO tickets (id,type,name,email,phone,rating,subject,message,order_id,status,date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING",
          [t.id, t.type, t.name, t.email, t.phone || "", t.rating == null ? null : Number(t.rating), t.subject, t.message, t.orderId || "", t.status || "Open", t.date || new Date().toISOString().slice(0, 10)]
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
  return getDashboardData();
}
