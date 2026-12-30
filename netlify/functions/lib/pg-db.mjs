/* ==========================================================================
   TAJLINK HANDICRAFT — Netlify Database (Postgres) Data Layer
   Uses @netlify/database with atomic transactions via db.pool.connect()
   ========================================================================== */

import crypto from "node:crypto";
import { getDatabase } from "@netlify/database";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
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

function toIso(val) {
  if (!val) return "";
  return val instanceof Date ? val.toISOString() : String(val);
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
  upiId: "tajlinkhandicraft@okaxis",
  upiQrImage: "",
  upiNote: "Scan with Google Pay, PhonePe, Paytm or BHIM UPI.",
  codEnabled: true,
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

const mapUser = (r) => ({
  id: r.id,
  googleUid: r.google_uid,
  fullName: r.full_name,
  email: r.email,
  profilePicture: r.profile_picture || "",
  phone: r.phone || "",
  dateOfBirth: r.date_of_birth || "",
  gender: r.gender || "",
  emailVerified: Boolean(r.email_verified),
  createdAt: toIso(r.created_at),
  updatedAt: toIso(r.updated_at),
  lastLoginAt: toIso(r.last_login_at)
});

const mapAddress = (r) => ({
  id: r.id,
  userId: r.user_id,
  fullName: r.full_name,
  phone: r.phone,
  houseLine: r.house_line,
  streetArea: r.street_area || "",
  city: r.city,
  state: r.state,
  pincode: r.pincode,
  landmark: r.landmark || "",
  addressType: r.address_type || "Home",
  isDefault: Boolean(r.is_default),
  createdAt: toIso(r.created_at),
  updatedAt: toIso(r.updated_at)
});

const mapOrder = (r, items) => {
  const rawHistory = parseJsonSafe(r.status_history, []);
  const dateIso = toIso(r.date);
  const statusHistory = Array.isArray(rawHistory) && rawHistory.length
    ? rawHistory
    : [{ status: normalizeStatusDisplay(r.status), at: dateIso, note: "Order recorded" }];
  return {
    id: r.id,
    userId: r.user_id || null,
    date: dateIso,
    customer: { name: r.customer_name, phone: r.customer_phone, email: r.customer_email },
    address: { line1: r.addr_line1, area: r.addr_area, city: r.addr_city, state: r.addr_state, pincode: r.addr_pincode, type: r.addr_type, notes: r.addr_notes },
    paymentMethod: r.payment_method,
    paymentStatus: r.payment_status || "Pending",
    status: normalizeStatusDisplay(r.status),
    trackingNumber: r.tracking_number || "",
    courier: r.courier || "",
    returnReason: r.return_reason || "",
    statusHistory,
    updatedAt: toIso(r.updated_at || r.date),
    promoCode: r.promo_code,
    items: items.map((it) => ({ id: it.product_id, name: it.name, price: Number(it.price), qty: Number(it.qty), image: it.image })),
    subtotal: Number(r.subtotal),
    discount: Number(r.discount),
    shipping: Number(r.shipping),
    total: Number(r.total)
  };
};

async function getSetting(key) {
  const rows = await getDb().sql`SELECT value FROM settings WHERE key = ${key}`;
  return rows.length ? rows[0].value : null;
}

export async function getPublicSettings() {
  const raw = await getSetting("publicSettings");
  const parsed = raw ? JSON.parse(raw) : { ...DEFAULT_SETTINGS };
  delete parsed.ownerPin;
  delete parsed.ownerPinHash;
  if (parsed.codEnabled === undefined) parsed.codEnabled = true;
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
    codEnabled: patch.codEnabled === undefined ? current.codEnabled !== false : Boolean(patch.codEnabled),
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

export async function createReview(payload, authUser = null) {
  const productId = String(payload.productId || "").trim();
  const author = String(payload.author || (authUser ? authUser.fullName : "")).trim();
  const title = String(payload.title || "").trim();
  const comment = String(payload.comment || "").trim();
  const rating = Math.max(1, Math.min(5, Math.round(Number(payload.rating) || 5)));
  if (!(await getProduct(productId))) throw new HttpError(400, "Selected product does not exist.");
  if (!author || !title || !comment) throw new HttpError(400, "Author, headline, and review comment are required.");
  const id = `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
  const dateStr = new Date().toISOString().slice(0, 10);
  const userId = authUser ? authUser.id : null;
  await getDb().sql`
    INSERT INTO reviews (id, product_id, user_id, author, location, rating, title, comment, date, verified, reply)
    VALUES (${id}, ${productId}, ${userId}, ${author}, ${String(payload.location || "").trim()}, ${rating}, ${title}, ${comment}, ${dateStr}, TRUE, '')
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
export async function createOrder(payload, authUser = null) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) throw new HttpError(400, "Order must contain at least one item.");

  const settings = await getPublicSettings();
  const requestedPayment = String(payload.paymentMethod || "").trim();
  const paymentMethod = ALLOWED_PAYMENTS.has(requestedPayment)
    ? requestedPayment
    : (settings.codEnabled !== false ? "Cash on Delivery (COD)" : "UPI / QR Instant");

  if (paymentMethod === "Cash on Delivery (COD)" && settings.codEnabled === false) {
    throw new HttpError(400, "Cash on Delivery is currently disabled by the store administrator. Please choose UPI or Bank Transfer.");
  }

  const qtyMap = new Map();
  for (const it of items) {
    const pid = String(it.id || it.productId || "").trim();
    const qty = Math.floor(Number(it.qty));
    if (!pid || !Number.isFinite(qty) || qty < 1) throw new HttpError(400, "Invalid item or quantity.");
    qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
  }

  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");

    let resolvedAddr = null;
    if (payload.addressId && authUser) {
      const aRes = await client.query(
        "SELECT * FROM user_addresses WHERE id = $1 AND user_id = $2",
        [String(payload.addressId).trim(), authUser.id]
      );
      if (!aRes.rows.length) throw new HttpError(404, "Selected delivery address was not found.");
      const saved = aRes.rows[0];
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
    let orderId = generateOrderId();
    for (let attempt = 0; attempt < 10; attempt++) {
      const dup = await client.query("SELECT 1 FROM orders WHERE id = $1", [orderId]);
      if (!dup.rows.length) break;
      orderId = generateOrderId();
    }
    const nowIso = new Date().toISOString();
    const historyJson = JSON.stringify([{ status: "Order Placed", at: nowIso, note: "Order placed by customer" }]);

    await client.query(
      `INSERT INTO orders (
        id, user_id, date, customer_name, customer_phone, customer_email,
        addr_line1, addr_area, addr_city, addr_state, addr_pincode,
        addr_type, addr_notes, payment_method, payment_status, status,
        tracking_number, courier, return_reason, status_history, promo_code,
        subtotal, discount, shipping, total, created_at, updated_at
      ) VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Pending','Order Placed','','','',$14::jsonb,$15,$16,$17,$18,$19,NOW(),NOW())`,
      [
        orderId, authUser ? authUser.id : null, custName, custPhone, custEmail,
        addrLine1, addrArea, addrCity, addrState, addrPincode,
        addrType, addrNotes, paymentMethod, historyJson, appliedPromo,
        subtotal, discount, shipping, total
      ]
    );
    for (const li of lineItems) {
      await client.query(
        "INSERT INTO order_items (order_id, product_id, name, price, qty, image) VALUES ($1,$2,$3,$4,$5,$6)",
        [orderId, li.id, li.name, li.price, li.qty, li.image]
      );
    }

    if (authUser && !payload.addressId && payload.saveAddress) {
      const cntRes = await client.query("SELECT COUNT(*)::int AS cnt FROM user_addresses WHERE user_id = $1", [authUser.id]);
      const addrId = `addr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      await client.query(
        `INSERT INTO user_addresses (
          id, user_id, full_name, phone, house_line, street_area, city, state,
          pincode, landmark, address_type, is_default
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          addrId, authUser.id, custName, custPhone, addrLine1,
          String(inputAddr.streetArea || inputAddr.area || "").trim(),
          addrCity, addrState, addrPincode,
          String(inputAddr.landmark || "").trim(),
          addrType, cntRes.rows[0].cnt === 0
        ]
      );
    }

    if (authUser && payload.clearCart !== false) {
      await client.query(
        `INSERT INTO carts (id, user_id, items, updated_at)
         VALUES ($1, $2, '[]'::jsonb, NOW())
         ON CONFLICT (user_id) DO UPDATE SET items = '[]'::jsonb, updated_at = NOW()`,
        [`cart-${authUser.id}`, authUser.id]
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

export async function listOrdersForUser(userId) {
  const db = getDb();
  const orders = await db.sql`SELECT * FROM orders WHERE user_id = ${userId} ORDER BY created_at DESC`;
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const { rows: allItems } = await db.pool.query(
    "SELECT * FROM order_items WHERE order_id = ANY($1::text[]) ORDER BY id ASC",
    [ids]
  );
  const byOrder = new Map();
  for (const it of allItems) {
    if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []);
    byOrder.get(it.order_id).push(it);
  }
  return orders.map((o) => mapOrder(o, byOrder.get(o.id) || []));
}

export async function getOrderForUser(userId, orderId) {
  const db = getDb();
  const rows = await db.sql`SELECT * FROM orders WHERE id = ${orderId} AND user_id = ${userId}`;
  if (!rows.length) return null;
  const items = await db.sql`SELECT * FROM order_items WHERE order_id = ${orderId} ORDER BY id ASC`;
  return mapOrder(rows[0], items);
}

export async function cancelOrderForUser(userId, orderId, reason = "") {
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const oRes = await client.query("SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (!oRes.rows.length) throw new HttpError(404, "Order not found in your account.");
    const existing = oRes.rows[0];
    const currentStatus = normalizeStatusDisplay(existing.status);
    if (!["Order Placed", "Payment Confirmed"].includes(currentStatus)) {
      throw new HttpError(409, `Orders in "${currentStatus}" status cannot be self-cancelled. Please contact support.`);
    }
    const rawHist = parseJsonSafe(existing.status_history, []);
    const history = Array.isArray(rawHist) && rawHist.length
      ? [...rawHist]
      : [{ status: currentStatus, at: toIso(existing.date), note: "Order recorded" }];
    history.push({ status: "Cancelled", at: new Date().toISOString(), note: String(reason || "Cancelled by customer").trim().slice(0, 200) });

    await client.query(
      "UPDATE orders SET status = 'Cancelled', status_history = $1::jsonb, updated_at = NOW() WHERE id = $2 AND user_id = $3",
      [JSON.stringify(history), orderId, userId]
    );
    const iRes = await client.query("SELECT product_id, qty FROM order_items WHERE order_id = $1", [orderId]);
    for (const it of iRes.rows) {
      await client.query("UPDATE products SET stock = stock + $1, updated_at = NOW() WHERE id = $2", [it.qty, it.product_id]);
    }
    await client.query("COMMIT");
    return getOrderForUser(userId, orderId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function requestReturnForUser(userId, orderId, reason = "") {
  const cleanReason = String(reason || "").trim().slice(0, 500);
  if (!cleanReason) throw new HttpError(400, "Please share a reason for the return request.");
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const oRes = await client.query("SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (!oRes.rows.length) throw new HttpError(404, "Order not found in your account.");
    const existing = oRes.rows[0];
    const currentStatus = normalizeStatusDisplay(existing.status);
    if (currentStatus !== "Delivered") {
      throw new HttpError(409, "Return requests can only be submitted after delivery.");
    }
    const rawHist = parseJsonSafe(existing.status_history, []);
    const history = Array.isArray(rawHist) && rawHist.length
      ? [...rawHist]
      : [{ status: currentStatus, at: toIso(existing.date), note: "Order recorded" }];
    history.push({ status: "Return Requested", at: new Date().toISOString(), note: cleanReason });

    await client.query(
      "UPDATE orders SET status = 'Return Requested', return_reason = $1, status_history = $2::jsonb, updated_at = NOW() WHERE id = $3 AND user_id = $4",
      [cleanReason, JSON.stringify(history), orderId, userId]
    );
    await client.query("COMMIT");
    return getOrderForUser(userId, orderId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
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
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const oRes = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!oRes.rows.length) throw new HttpError(404, "Order not found.");
    const existing = oRes.rows[0];
    const currentStatus = normalizeStatusDisplay(existing.status);

    const requestedStatus = patch.status !== undefined ? String(patch.status).trim() : currentStatus;
    if (!ALLOWED_ORDER_STATUSES.has(requestedStatus)) {
      throw new HttpError(400, `Invalid order status. Allowed: ${CANONICAL_ORDER_STATUSES.join(", ")}.`);
    }
    const nextStatus = normalizeStatusDisplay(requestedStatus);

    let nextPayStatus = patch.paymentStatus !== undefined ? String(patch.paymentStatus).trim() : existing.payment_status;
    if (patch.paymentStatus === undefined && nextStatus === "Refunded") nextPayStatus = "Refunded";
    else if (patch.paymentStatus === undefined && nextStatus === "Payment Confirmed" && existing.payment_status === "Pending") nextPayStatus = "Paid";
    if (!ALLOWED_PAYMENT_STATUSES.has(nextPayStatus)) throw new HttpError(400, "Invalid payment status.");

    const nextTracking = patch.trackingNumber !== undefined ? String(patch.trackingNumber).trim().slice(0, 80) : existing.tracking_number;
    const nextCourier = patch.courier !== undefined ? String(patch.courier).trim().slice(0, 80) : existing.courier;
    const nextReturnReason = patch.returnReason !== undefined ? String(patch.returnReason).trim().slice(0, 500) : (existing.return_reason || "");

    const rawHist = parseJsonSafe(existing.status_history, []);
    const history = Array.isArray(rawHist) && rawHist.length
      ? [...rawHist]
      : [{ status: currentStatus, at: toIso(existing.date), note: "Order recorded" }];
    if (nextStatus !== currentStatus || patch.note) {
      history.push({
        status: nextStatus,
        at: new Date().toISOString(),
        note: String(patch.note || `Updated by seller${nextTracking ? ` · Tracking ${nextTracking}` : ""}`).trim().slice(0, 240)
      });
    }

    await client.query(
      "UPDATE orders SET status=$1, payment_status=$2, tracking_number=$3, courier=$4, return_reason=$5, status_history=$6::jsonb, updated_at=NOW() WHERE id=$7",
      [nextStatus, nextPayStatus, nextTracking, nextCourier, nextReturnReason, JSON.stringify(history), orderId]
    );

    const wasActive = !["Cancelled", "Refunded"].includes(currentStatus);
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

/* ---------- Customer OAuth, Sessions, Profile & Account ---------- */
export async function createOAuthState({ stateHash, codeVerifier, nonce, returnTo, expiresAt }) {
  const db = getDb();
  await db.sql`DELETE FROM oauth_states WHERE expires_at < ${Date.now()}`;
  await db.sql`
    INSERT INTO oauth_states (state_hash, code_verifier, nonce, return_to, expires_at)
    VALUES (${stateHash}, ${codeVerifier}, ${nonce}, ${returnTo || "/"}, ${expiresAt})
  `;
}

export async function consumeOAuthState(stateHash) {
  if (!stateHash) return null;
  const rows = await getDb().sql`
    DELETE FROM oauth_states WHERE state_hash = ${stateHash} RETURNING *
  `;
  if (!rows.length) return null;
  const row = rows[0];
  if (Number(row.expires_at) < Date.now()) return null;
  return {
    stateHash: row.state_hash,
    codeVerifier: row.code_verifier,
    nonce: row.nonce,
    returnTo: row.return_to
  };
}

export async function upsertGoogleUser({ googleUid, email, fullName, profilePicture, emailVerified = true }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanUid = String(googleUid || "").trim();
  if (!cleanEmail || !cleanUid || !emailVerified) {
    throw new HttpError(400, "Verified Google account identity is required.");
  }
  const cleanName = String(fullName || cleanEmail.split("@")[0]).trim().slice(0, 120);
  const cleanPic = String(profilePicture || "").trim().slice(0, 500);

  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    let res = await client.query("SELECT * FROM users WHERE google_uid = $1 FOR UPDATE", [cleanUid]);
    if (!res.rows.length) {
      res = await client.query("SELECT * FROM users WHERE LOWER(email) = $1 FOR UPDATE", [cleanEmail]);
    }
    if (res.rows.length) {
      const existing = res.rows[0];
      const upd = await client.query(
        `UPDATE users SET
           google_uid = $1,
           email = $2,
           profile_picture = $3,
           email_verified = TRUE,
           full_name = CASE WHEN TRIM(full_name) = '' THEN $4 ELSE full_name END,
           last_login_at = NOW(),
           updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [cleanUid, cleanEmail, cleanPic || existing.profile_picture || "", cleanName, existing.id]
      );
      await client.query("COMMIT");
      return mapUser(upd.rows[0]);
    }
    const id = `usr-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const ins = await client.query(
      `INSERT INTO users (id, google_uid, full_name, email, profile_picture, email_verified)
       VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *`,
      [id, cleanUid, cleanName, cleanEmail, cleanPic]
    );
    await client.query("COMMIT");
    return mapUser(ins.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function createCustomerSession(userId, userAgent = "") {
  const db = getDb();
  const now = Date.now();
  await db.sql`DELETE FROM customer_sessions WHERE expires_at < ${now}`;
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = now + CUSTOMER_SESSION_TTL_MS;
  await db.sql`
    INSERT INTO customer_sessions (token_hash, user_id, created_at, expires_at, user_agent)
    VALUES (${tokenHash}, ${userId}, ${now}, ${expiresAt}, ${String(userAgent || "").slice(0, 240)})
  `;
  return { token, expiresAt };
}

export async function getCustomerBySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const db = getDb();
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const rows = await db.sql`
    SELECT u.*, cs.expires_at AS sess_expires_at
    FROM customer_sessions cs
    JOIN users u ON u.id = cs.user_id
    WHERE cs.token_hash = ${tokenHash}
  `;
  if (!rows.length) return null;
  if (Number(rows[0].sess_expires_at) < Date.now()) {
    await db.sql`DELETE FROM customer_sessions WHERE token_hash = ${tokenHash}`;
    return null;
  }
  return mapUser(rows[0]);
}

export async function deleteCustomerSession(token) {
  if (!token) return;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await getDb().sql`DELETE FROM customer_sessions WHERE token_hash = ${tokenHash}`;
}

export async function updateCustomerProfile(userId, patch = {}) {
  const db = getDb();
  const rows = await db.sql`SELECT * FROM users WHERE id = ${userId}`;
  if (!rows.length) throw new HttpError(404, "Account not found.");
  const existing = rows[0];
  const fullName = patch.fullName !== undefined ? String(patch.fullName).trim().slice(0, 120) : existing.full_name;
  if (!fullName) throw new HttpError(400, "Full name cannot be empty.");
  const phone = patch.phone !== undefined ? String(patch.phone).trim().slice(0, 24) : existing.phone;
  if (phone && !/^[+\d\s()-]{7,24}$/.test(phone)) throw new HttpError(400, "Please enter a valid mobile number.");
  const dateOfBirth = patch.dateOfBirth !== undefined ? String(patch.dateOfBirth).trim().slice(0, 20) : existing.date_of_birth;
  if (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) throw new HttpError(400, "Date of birth must be in YYYY-MM-DD format.");
  const allowedGenders = new Set(["", "Male", "Female", "Other", "Prefer not to say"]);
  const gender = patch.gender !== undefined ? String(patch.gender).trim() : existing.gender;
  if (!allowedGenders.has(gender)) throw new HttpError(400, "Invalid gender option.");

  const updated = await db.sql`
    UPDATE users SET full_name = ${fullName}, phone = ${phone}, date_of_birth = ${dateOfBirth}, gender = ${gender}, updated_at = NOW()
    WHERE id = ${userId} RETURNING *
  `;
  return mapUser(updated[0]);
}

export async function deleteCustomerAccount(userId) {
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const chk = await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    if (!chk.rows.length) throw new HttpError(404, "Account not found.");
    await client.query(
      `UPDATE orders SET
         user_id = NULL,
         customer_name = 'Deleted Customer',
         customer_phone = '',
         customer_email = 'deleted@anonymized.local',
         addr_line1 = '[Removed on account deletion]',
         addr_area = '',
         addr_notes = ''
       WHERE user_id = $1`,
      [userId]
    );
    await client.query("UPDATE reviews SET user_id = NULL WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    await client.query("COMMIT");
    return { deleted: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- Customer Addresses ---------- */
export async function listAddresses(userId) {
  const rows = await getDb().sql`
    SELECT * FROM user_addresses WHERE user_id = ${userId} ORDER BY is_default DESC, updated_at DESC
  `;
  return rows.map(mapAddress);
}

function validateAddressPayload(payload) {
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

export async function createAddress(userId, payload) {
  const addr = validateAddressPayload(payload);
  const id = `addr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const cntRes = await client.query("SELECT COUNT(*)::int AS cnt FROM user_addresses WHERE user_id = $1", [userId]);
    const shouldDefault = addr.isDefault || cntRes.rows[0].cnt === 0;
    if (shouldDefault) {
      await client.query("UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1", [userId]);
    }
    const ins = await client.query(
      `INSERT INTO user_addresses (
        id, user_id, full_name, phone, house_line, street_area, city, state,
        pincode, landmark, address_type, is_default
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [id, userId, addr.fullName, addr.phone, addr.houseLine, addr.streetArea, addr.city, addr.state, addr.pincode, addr.landmark, addr.addressType, shouldDefault]
    );
    await client.query("COMMIT");
    return mapAddress(ins.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function updateAddress(userId, addrId, payload) {
  const addr = validateAddressPayload(payload);
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const ex = await client.query("SELECT * FROM user_addresses WHERE id = $1 AND user_id = $2 FOR UPDATE", [addrId, userId]);
    if (!ex.rows.length) throw new HttpError(404, "Address not found.");
    const nextDefault = addr.isDefault ? true : Boolean(ex.rows[0].is_default);
    if (nextDefault) {
      await client.query("UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1 AND id != $2", [userId, addrId]);
    }
    const upd = await client.query(
      `UPDATE user_addresses SET
         full_name=$1, phone=$2, house_line=$3, street_area=$4, city=$5, state=$6,
         pincode=$7, landmark=$8, address_type=$9, is_default=$10, updated_at=NOW()
       WHERE id=$11 AND user_id=$12 RETURNING *`,
      [addr.fullName, addr.phone, addr.houseLine, addr.streetArea, addr.city, addr.state, addr.pincode, addr.landmark, addr.addressType, nextDefault, addrId, userId]
    );
    await client.query("COMMIT");
    return mapAddress(upd.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function setDefaultAddress(userId, addrId) {
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const ex = await client.query("SELECT id FROM user_addresses WHERE id = $1 AND user_id = $2", [addrId, userId]);
    if (!ex.rows.length) throw new HttpError(404, "Address not found.");
    await client.query("UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1", [userId]);
    await client.query("UPDATE user_addresses SET is_default = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2", [addrId, userId]);
    await client.query("COMMIT");
    return listAddresses(userId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteAddress(userId, addrId) {
  const client = await getDb().pool.connect();
  try {
    await client.query("BEGIN");
    const ex = await client.query("DELETE FROM user_addresses WHERE id = $1 AND user_id = $2 RETURNING is_default", [addrId, userId]);
    if (!ex.rows.length) throw new HttpError(404, "Address not found.");
    if (ex.rows[0].is_default) {
      const next = await client.query("SELECT id FROM user_addresses WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1", [userId]);
      if (next.rows.length) {
        await client.query("UPDATE user_addresses SET is_default = TRUE WHERE id = $1", [next.rows[0].id]);
      }
    }
    await client.query("COMMIT");
    return listAddresses(userId);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { });
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- Persistent Customer Cart ---------- */
function normalizeCartItems(rawItems) {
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

export async function getCartRaw(userId) {
  const rows = await getDb().sql`SELECT items FROM carts WHERE user_id = ${userId}`;
  return rows.length ? normalizeCartItems(parseJsonSafe(rows[0].items, [])) : [];
}

async function saveCartRaw(userId, items) {
  const clean = normalizeCartItems(items);
  await getDb().sql`
    INSERT INTO carts (id, user_id, items, updated_at)
    VALUES (${`cart-${userId}`}, ${userId}, ${JSON.stringify(clean)}::jsonb, NOW())
    ON CONFLICT (user_id) DO UPDATE SET items = EXCLUDED.items, updated_at = NOW()
  `;
  return clean;
}

export async function getHydratedCart(userId, promoCode = "") {
  const [rawItems, settings] = await Promise.all([getCartRaw(userId), getPublicSettings()]);
  const db = getDb();
  const items = [];
  let subtotal = 0;
  const warnings = [];

  for (const entry of rawItems) {
    const prod = await getProduct(entry.productId);
    if (!prod) {
      warnings.push("A product in your cart is no longer available and was skipped.");
      continue;
    }
    if (prod.stock <= 0) warnings.push(`"${prod.name}" is currently out of stock.`);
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
  const discount = appliedPromo ? Math.round((subtotal * (Number(settings.promoDiscountPercent) || 10)) / 100) : 0;
  const afterDisc = Math.max(0, subtotal - discount);
  const threshold = Number(settings.freeShippingThreshold) || 1500;
  const shipping = subtotal > 0 ? (afterDisc >= threshold ? 0 : Number(settings.shippingFee) || 120) : 0;
  const total = afterDisc + shipping;
  const count = items.reduce((s, it) => s + (it.inStock ? it.qty : 0), 0);

  void db;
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

export async function setCartItems(userId, items) {
  const clean = normalizeCartItems(items);
  const bounded = [];
  for (const it of clean) {
    const prod = await getProduct(it.productId);
    if (!prod || prod.stock <= 0) continue;
    const qty = Math.min(Math.max(it.qty, Math.max(1, prod.moq || 1)), prod.stock);
    bounded.push({ productId: it.productId, variant: it.variant, qty });
  }
  await saveCartRaw(userId, bounded);
  return getHydratedCart(userId);
}

export async function addOrUpdateCartItem(userId, { productId, id, qty = 1, variant = "", mode = "add" } = {}) {
  const pid = String(productId || id || "").trim();
  const prod = await getProduct(pid);
  if (!prod) throw new HttpError(404, "Product not found.");
  if (prod.stock <= 0) throw new HttpError(409, `"${prod.name}" is currently out of stock.`);

  const cleanVar = String(variant || "").trim().slice(0, 80);
  const current = await getCartRaw(userId);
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

  await saveCartRaw(userId, current);
  return getHydratedCart(userId);
}

export async function removeCartItem(userId, productId, variant = null) {
  const current = await getCartRaw(userId);
  const next = current.filter((x) => {
    if (x.productId !== productId) return true;
    if (variant === null) return false;
    return x.variant !== String(variant);
  });
  await saveCartRaw(userId, next);
  return getHydratedCart(userId);
}

export async function clearCart(userId) {
  await saveCartRaw(userId, []);
  return getHydratedCart(userId);
}

export async function mergeGuestCart(userId, guestItems) {
  const existing = await getCartRaw(userId);
  const incoming = normalizeCartItems(guestItems);
  return setCartItems(userId, normalizeCartItems([...existing, ...incoming]));
}

/* ---------- Persistent Customer Wishlist ---------- */
export async function getWishlistIds(userId) {
  const rows = await getDb().sql`SELECT product_ids FROM wishlists WHERE user_id = ${userId}`;
  const ids = rows.length ? parseJsonSafe(rows[0].product_ids, []) : [];
  return Array.isArray(ids) ? [...new Set(ids.map((x) => String(x)).filter(Boolean))] : [];
}

async function saveWishlistIds(userId, ids) {
  const clean = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x)).filter(Boolean))];
  await getDb().sql`
    INSERT INTO wishlists (id, user_id, product_ids, updated_at)
    VALUES (${`wish-${userId}`}, ${userId}, ${JSON.stringify(clean)}::jsonb, NOW())
    ON CONFLICT (user_id) DO UPDATE SET product_ids = EXCLUDED.product_ids, updated_at = NOW()
  `;
  return clean;
}

export async function getHydratedWishlist(userId) {
  const ids = await getWishlistIds(userId);
  const products = (await Promise.all(ids.map((id) => getProduct(id)))).filter(Boolean);
  return { productIds: products.map((p) => p.id), products };
}

export async function toggleWishlistItem(userId, productId) {
  const pid = String(productId || "").trim();
  if (!(await getProduct(pid))) throw new HttpError(404, "Product not found.");
  const ids = await getWishlistIds(userId);
  const idx = ids.indexOf(pid);
  let added = false;
  if (idx >= 0) ids.splice(idx, 1);
  else {
    ids.unshift(pid);
    added = true;
  }
  await saveWishlistIds(userId, ids);
  return { added, ...(await getHydratedWishlist(userId)) };
}

export async function mergeWishlist(userId, guestIds) {
  const existing = await getWishlistIds(userId);
  const incoming = [];
  if (Array.isArray(guestIds)) {
    for (const id of guestIds) {
      if (await getProduct(String(id))) incoming.push(String(id));
    }
  }
  await saveWishlistIds(userId, [...incoming, ...existing]);
  return getHydratedWishlist(userId);
}

/* ---------- Admin Customer Management ---------- */
export async function listCustomersAdmin(query = "") {
  const clean = String(query || "").trim().toLowerCase();
  const db = getDb();
  const { rows } = clean
    ? await db.pool.query(
        `SELECT u.*,
           (SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.id) AS order_count,
           (SELECT COALESCE(SUM(o.total), 0)::numeric FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled','Refunded')) AS total_spent
         FROM users u
         WHERE LOWER(u.full_name) LIKE $1 OR LOWER(u.email) LIKE $1 OR LOWER(u.phone) LIKE $1
         ORDER BY u.last_login_at DESC`,
        [`%${clean}%`]
      )
    : await db.pool.query(
        `SELECT u.*,
           (SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.id) AS order_count,
           (SELECT COALESCE(SUM(o.total), 0)::numeric FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled','Refunded')) AS total_spent
         FROM users u
         ORDER BY u.last_login_at DESC`
      );
  return rows.map((r) => ({
    ...mapUser(r),
    orderCount: Number(r.order_count || 0),
    totalSpent: Number(r.total_spent || 0)
  }));
}

export async function getCustomerDetailAdmin(userId) {
  const rows = await getDb().sql`SELECT * FROM users WHERE id = ${userId}`;
  if (!rows.length) throw new HttpError(404, "Customer not found.");
  const [addresses, orders, wishlist] = await Promise.all([
    listAddresses(userId),
    listOrdersForUser(userId),
    getWishlistIds(userId)
  ]);
  return {
    customer: mapUser(rows[0]),
    addresses,
    orders,
    wishlistCount: wishlist.length
  };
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
    ? await db.sql`SELECT COUNT(*)::int AS cnt FROM orders WHERE status IN ('Placed','Order Placed') AND created_at > ${seen.orders}::timestamptz`
    : await db.sql`SELECT COUNT(*)::int AS cnt FROM orders WHERE status IN ('Placed','Order Placed')`;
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
  const [storefront, orders, tickets, customers, unread] = await Promise.all([
    getStorefrontSnapshot(), listOrders(), listTickets(), listCustomersAdmin(), getUnreadCounts()
  ]);
  const revenue = orders.reduce((s, o) => s + Number(o.total || 0), 0);
  return {
    ...storefront,
    orders,
    tickets,
    customers,
    unread,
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
