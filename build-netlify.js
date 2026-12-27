/* ==========================================================================
   Builds a clean static dist/ folder for Netlify deployment.
   Excludes server.js, db.js, data/, test-api.js, and dotfiles.
   ========================================================================== */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const DIST = path.join(ROOT, "dist");

const PUBLIC_FILES = [
  "index.html",
  "admin.html",
  "account.html",
  "styles.css",
  "admin.css",
  "account.css",
  "effects.css",
  "data.js",
  "app.js",
  "admin.js",
  "account.js",
  "effects.js",
  "robots.txt",
  "sitemap.xml"
];

const PUBLIC_DIRS = ["assets", "uploads"];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const file of PUBLIC_FILES) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST, file));
  }
}

for (const dir of PUBLIC_DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(DIST, dir), {
      recursive: true,
      filter: (p) => path.basename(p) !== ".gitkeep"
    });
  }
}

console.log(`Built clean Netlify publish folder at: ${DIST}`);
