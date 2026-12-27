/* ==========================================================================
   TAJLINK HANDICRAFT — Netlify Serverless REST API (/api/*)
   Backed by Netlify Database (Postgres) + Netlify Blobs (Image Uploads)
   ========================================================================== */

import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import {
  HttpError,
  ensureSeeded,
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
  listOrdersByContact,
  updateOrder,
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

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function bearer(req) {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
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

    // ---------- Public Reviews ----------
    if (pathname === "/api/reviews" && method === "POST") {
      const body = await req.json();
      return json({ review: await createReview(body) }, 201);
    }

    // ---------- Public Orders ----------
    if (pathname === "/api/orders" && method === "POST") {
      const body = await req.json();
      return json({ order: await createOrder(body) }, 201);
    }

    if (pathname === "/api/orders/lookup" && method === "GET") {
      return json({ orders: await listOrdersByContact(url.searchParams.get("contact") || "") });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch && method === "GET") {
      const order = await getOrder(decodeURIComponent(orderMatch[1]));
      if (!order) throw new HttpError(404, "Order not found.");
      const isOwner = await validateSession(bearer(req));
      const verify = String(url.searchParams.get("verify") || "").trim().toLowerCase();
      const emailOk = verify && order.customer.email.toLowerCase() === verify;
      const phoneOk = verify && order.customer.phone.replace(/\D/g, "").endsWith(verify.replace(/\D/g, "")) && verify.replace(/\D/g, "").length >= 6;
      if (!isOwner && !emailOk && !phoneOk) {
        throw new HttpError(403, "Provide matching email or phone to view this order.");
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
