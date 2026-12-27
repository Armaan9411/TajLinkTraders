/* ==========================================================================
   TAJLINK HANDICRAFT — Serve Uploaded Product Images from Netlify Blobs
   Route: /uploads/:key (falls back to static files if present)
   ========================================================================== */

import { getStore } from "@netlify/blobs";

export default async (req, context) => {
  const key = context.params?.key;
  if (!key) return new Response("Not found", { status: 404 });

  const store = getStore("product-uploads");
  const entry = await store.getWithMetadata(key, { type: "arrayBuffer" });
  if (entry === null) return new Response("Not found", { status: 404 });

  const contentType = entry.metadata?.contentType || "image/jpeg";
  return new Response(entry.data, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff"
    }
  });
};

export const config = {
  path: "/uploads/:key",
  preferStatic: true
};
