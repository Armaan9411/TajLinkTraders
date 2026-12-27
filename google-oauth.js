/* ==========================================================================
   TAJLINK HANDICRAFT — Local CommonJS Google OAuth 2.0 Helper (Code + PKCE)
   Uses Google's official google-auth-library for server-side ID token verification
   ========================================================================== */

"use strict";

const crypto = require("node:crypto");
const { OAuth2Client } = require("google-auth-library");

const OAUTH_COOKIE_NAME = "tl_oauth_state";
const SESSION_COOKIE_NAME = "tl_cust_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function getGoogleConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || "").trim();
  const explicitRedirectUri = String(process.env.GOOGLE_REDIRECT_URI || "").trim();
  return { clientId, clientSecret, explicitRedirectUri, configured: Boolean(clientId && clientSecret) };
}

function resolveRedirectUri(reqUrl, headersObj = {}) {
  const cfg = getGoogleConfig();
  if (cfg.explicitRedirectUri) return cfg.explicitRedirectUri;
  const parsed = new URL(reqUrl);
  const protoHeader = String(headersObj["x-forwarded-proto"] || "").split(",")[0].trim();
  const hostHeader = String(headersObj["x-forwarded-host"] || headersObj.host || parsed.host).split(",")[0].trim();
  const proto = protoHeader || (hostHeader.startsWith("localhost") || hostHeader.startsWith("127.0.0.1") ? "http" : parsed.protocol.replace(":", ""));
  return `${proto}://${hostHeader}/api/customer/auth/google/callback`;
}

function isSecureRequest(reqUrl, headersObj = {}) {
  const protoHeader = String(headersObj["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (protoHeader) return protoHeader === "https";
  return String(reqUrl || "").startsWith("https://");
}

function sanitizeReturnTo(raw) {
  const val = String(raw || "/").trim();
  if (!val.startsWith("/") || val.startsWith("//") || val.startsWith("/\\") || /[\r\n]/.test(val)) return "/";
  if (val.startsWith("/admin") || val.startsWith("/api/")) return "/";
  return val.slice(0, 300);
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(String(input)).digest("hex");
}

function generateOAuthChallenge() {
  const state = crypto.randomBytes(32).toString("base64url");
  const nonce = crypto.randomBytes(32).toString("base64url");
  const codeVerifier = crypto.randomBytes(48).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { state, stateHash: sha256Hex(state), nonce, codeVerifier, codeChallenge };
}

function buildGoogleAuthUrl({ clientId, redirectUri, state, nonce, codeChallenge }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
    access_type: "online"
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeAndVerifyGoogleCode({ code, codeVerifier, expectedNonce, redirectUri }) {
  const cfg = getGoogleConfig();
  if (!cfg.configured) throw new Error("Google OAuth is not configured on the server.");
  const client = new OAuth2Client(cfg.clientId, cfg.clientSecret, redirectUri);
  const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
  if (!tokens || !tokens.id_token) throw new Error("Google did not return an ID token.");
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: cfg.clientId });
  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email) throw new Error("Invalid Google ID token payload.");
  if (payload.email_verified !== true) throw new Error("Your Google email address is not verified.");
  if (expectedNonce && payload.nonce !== expectedNonce) throw new Error("OAuth nonce mismatch. Please try signing in again.");
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") throw new Error("Untrusted ID token issuer.");
  return {
    googleUid: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    emailVerified: true,
    fullName: String(payload.name || payload.given_name || payload.email.split("@")[0]).trim().slice(0, 120),
    profilePicture: String(payload.picture || "").trim().slice(0, 500)
  };
}

function parseCookies(cookieHeader) {
  const out = {};
  const raw = String(cookieHeader || "");
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function buildCookie(name, value, { maxAge, path = "/", httpOnly = true, sameSite = "Lax", secure = false } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (typeof maxAge === "number") parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function appendQueryParam(pathStr, key, val) {
  const safe = sanitizeReturnTo(pathStr);
  const hashIdx = safe.indexOf("#");
  const base = hashIdx >= 0 ? safe.slice(0, hashIdx) : safe;
  const hash = hashIdx >= 0 ? safe.slice(hashIdx) : "";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${encodeURIComponent(key)}=${encodeURIComponent(val)}${hash}`;
}

module.exports = {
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
};
