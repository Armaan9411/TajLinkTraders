/* ==========================================================================
   TAJLINK HANDICRAFT — Interactive Storefront, Checkout, Reviews & Owner Studio
   Backed by Node.js + SQLite WAL REST API with graceful offline fallback
   ========================================================================== */

(() => {
  "use strict";

  const STORE_KEY = "tajlink_traders_store_v1";
  const TOKEN_KEY = "tajlink_owner_token_v1";
  const PENDING_ACTION_KEY = "tajlink_pending_action_v1";
  const GUEST_CART_KEY = "tajlink_guest_cart_v1";
  const GUEST_WISH_KEY = "tajlink_guest_wish_v1";

  let apiOnline = false;
  let ownerToken = "";
  let serverInfo = null;
  let customerUser = null;
  let googleAuthConfigured = false;
  let customerAddresses = [];
  let selectedCheckoutAddressId = "";
  try {
    ownerToken = sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    ownerToken = "";
  }

  function getGuestCart() {
    try {
      const raw = localStorage.getItem(GUEST_CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  function setGuestCart(items) {
    try { localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items || [])); } catch {}
  }
  function getGuestWish() {
    try {
      const raw = localStorage.getItem(GUEST_WISH_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  function setGuestWish(ids) {
    try { localStorage.setItem(GUEST_WISH_KEY, JSON.stringify(ids || [])); } catch {}
  }
  function savePendingAction(action) {
    try { sessionStorage.setItem(PENDING_ACTION_KEY, JSON.stringify(action)); } catch {}
  }
  function popPendingAction() {
    try {
      const raw = sessionStorage.getItem(PENDING_ACTION_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PENDING_ACTION_KEY);
      return JSON.parse(raw);
    } catch { return null; }
  }

  function renderCustomerAuthUI() {
    const signInBtn = $("#openAccountBtn");
    const userBtn = $("#headerUserBtn");
    const userMenu = $("#headerUserMenu");
    const mobSignIn = $("#mobileAccountBtn");
    const mobPageLink = $("#mobileAccountPageLink");
    const mobLogout = $("#mobileLogoutBtn");

    if (customerUser) {
      if (signInBtn) signInBtn.hidden = true;
      if (userBtn) userBtn.hidden = false;
      const first = (customerUser.fullName || customerUser.email || "Account").split(" ")[0];
      const nameEl = $("#headerUserName");
      if (nameEl) nameEl.textContent = first;
      const avEl = $("#headerUserAvatar");
      if (avEl) {
        if (customerUser.profilePicture) {
          avEl.innerHTML = `<img src="${esc(customerUser.profilePicture)}" alt="${esc(customerUser.fullName)}" referrerpolicy="no-referrer" />`;
        } else {
          avEl.textContent = (first[0] || "U").toUpperCase();
        }
      }
      const ddName = $("#ddUserName");
      const ddEmail = $("#ddUserEmail");
      if (ddName) ddName.textContent = customerUser.fullName || "Customer";
      if (ddEmail) ddEmail.textContent = customerUser.email || "";
      if (mobSignIn) mobSignIn.hidden = true;
      if (mobPageLink) mobPageLink.hidden = false;
      if (mobLogout) mobLogout.hidden = false;
    } else {
      if (signInBtn) signInBtn.hidden = false;
      if (userBtn) userBtn.hidden = true;
      if (userMenu) userMenu.hidden = true;
      if (mobSignIn) mobSignIn.hidden = false;
      if (mobPageLink) mobPageLink.hidden = true;
      if (mobLogout) mobLogout.hidden = true;
    }
  }

  function openCustomerAuthModal(heading, desc, pendingAction = null) {
    if (pendingAction) savePendingAction(pendingAction);
    const h = $("#authModalHeading");
    const d = $("#authModalDesc");
    const notice = $("#authModalNotice");
    const btn = $("#continueWithGoogleBtn");
    if (h) h.textContent = heading || "Sign in with Google";
    if (d) d.textContent = desc || "Sign in with your verified Google account to save your cart, manage delivery addresses, track orders, and submit reviews.";
    if (notice) {
      if (apiOnline && !googleAuthConfigured) {
        notice.hidden = false;
        notice.innerHTML = "<strong>Google Sign-In setup pending:</strong> Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in your Netlify environment variables to enable live Google login.";
      } else {
        notice.hidden = true;
        notice.textContent = "";
      }
    }
    if (btn) {
      btn.disabled = false;
      btn.querySelector("span").textContent = "Continue with Google";
    }
    openModal("customerAuthOverlay");
  }

  function requireCustomerAuth(action, opts = {}) {
    if (customerUser) return true;
    openCustomerAuthModal(
      opts.heading || "Sign in to continue",
      opts.desc || "Sign in with your Google account to continue this action. Your selection will be saved automatically.",
      action
    );
    return false;
  }

  async function syncCustomerSession(mergeGuest = false) {
    if (!apiOnline) return;
    try {
      const cfg = await fetch("/api/customer/auth/config", { cache: "no-store" }).then((r) => r.json());
      googleAuthConfigured = Boolean(cfg.googleAuthConfigured);
      if (typeof cfg.codEnabled === "boolean") state.settings.codEnabled = cfg.codEnabled;
    } catch {}

    try {
      const me = await api(`/api/customer/me?promoCode=${encodeURIComponent(state.promoApplied || "")}`, { credentials: "same-origin" });
      if (me.authenticated && me.user) {
        customerUser = me.user;
        customerAddresses = Array.isArray(me.addresses) ? me.addresses : [];
        state.cart = (me.cart || []).map((it) => ({ id: it.id || it.productId, qty: it.qty, variant: it.variant || "" }));
        state.wishlist = Array.isArray(me.wishlist) ? me.wishlist : [];

        if (mergeGuest) {
          const gCart = getGuestCart();
          const gWish = getGuestWish();
          if (gCart.length) {
            const merged = await api("/api/customer/cart/merge", {
              method: "POST",
              credentials: "same-origin",
              body: { items: gCart }
            }).catch(() => null);
            if (merged && Array.isArray(merged.cart)) {
              state.cart = merged.cart.map((it) => ({ id: it.id || it.productId, qty: it.qty, variant: it.variant || "" }));
            }
            setGuestCart([]);
          }
          if (gWish.length) {
            const mw = await api("/api/customer/wishlist/merge", {
              method: "POST",
              credentials: "same-origin",
              body: { productIds: gWish }
            }).catch(() => null);
            if (mw && Array.isArray(mw.wishlist)) state.wishlist = mw.wishlist;
            setGuestWish([]);
          }
        }
        saveState();
      } else {
        customerUser = null;
        customerAddresses = [];
      }
    } catch {
      customerUser = null;
      customerAddresses = [];
    }
    renderCustomerAuthUI();
    renderBadges();
    renderProducts();
  }

  async function resumePendingAction() {
    if (!customerUser) return;
    const act = popPendingAction();
    if (!act || !act.type) return;
    if (act.type === "add_to_cart" && act.productId) {
      await addToCart(act.productId, act.qty || 1);
      if (act.openCart) openCartDrawer();
    } else if (act.type === "buy_now" && act.productId) {
      const p = state.products.find((x) => x.id === act.productId);
      if (p) startCheckout({ id: p.id, qty: act.qty || Math.max(1, Number(p.moq) || 1) });
    } else if (act.type === "checkout") {
      startCheckout(null);
    } else if (act.type === "wishlist" && act.productId) {
      await toggleWishlist(act.productId);
    } else if (act.type === "review") {
      if (act.productId) openProductDetail(act.productId);
      else openGeneralReviewModal();
    } else if (act.type === "open_account") {
      window.location.href = "/account";
    }
  }

  async function handleCustomerLogout() {
    try {
      await api("/api/customer/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {}
    customerUser = null;
    customerAddresses = [];
    state.cart = [];
    state.wishlist = [];
    state.promoApplied = "";
    saveState();
    renderCustomerAuthUI();
    renderBadges();
    renderProducts();
    toast("You have been signed out.");
  }

  function setOwnerToken(tok) {
    ownerToken = tok || "";
    try {
      if (ownerToken) sessionStorage.setItem(TOKEN_KEY, ownerToken);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore sessionStorage restrictions
    }
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (ownerToken && !headers.Authorization) {
      headers.Authorization = `Bearer ${ownerToken}`;
    }
    const fetchOpts = { credentials: "same-origin", ...opts, headers };
    if (fetchOpts.body && typeof fetchOpts.body !== "string") {
      fetchOpts.body = JSON.stringify(fetchOpts.body);
    }
    const res = await fetch(path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && path.startsWith("/api/admin/")) {
        setOwnerToken("");
        isOwnerMode = false;
        renderSettings();
        renderCategories();
        renderProducts();
      }
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const deepClone = (obj) => JSON.parse(JSON.stringify(obj));

  const esc = (str) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          settings: Object.assign(deepClone(window.TAJLINK_DEFAULT_SETTINGS), parsed.settings || {}),
          categories: Array.isArray(parsed.categories) && parsed.categories.length
            ? ensureAllCategory(parsed.categories)
            : deepClone(window.TAJLINK_CATEGORIES),
          products: Array.isArray(parsed.products) ? parsed.products : deepClone(window.TAJLINK_DEFAULT_PRODUCTS),
          reviews: Array.isArray(parsed.reviews) ? parsed.reviews : deepClone(window.TAJLINK_DEFAULT_REVIEWS),
          orders: Array.isArray(parsed.orders) ? parsed.orders : deepClone(window.TAJLINK_DEFAULT_ORDERS),
          tickets: Array.isArray(parsed.tickets) ? parsed.tickets : deepClone(window.TAJLINK_DEFAULT_TICKETS),
          cart: Array.isArray(parsed.cart) ? parsed.cart : [],
          wishlist: Array.isArray(parsed.wishlist) ? parsed.wishlist : [],
          savedAddresses: Array.isArray(parsed.savedAddresses) ? parsed.savedAddresses : [],
          currency: parsed.currency === "USD" ? "USD" : "INR",
          promoApplied: parsed.promoApplied || ""
        };
      }
    } catch (e) {
      console.warn("Resetting corrupted store", e);
    }
    return {
      settings: deepClone(window.TAJLINK_DEFAULT_SETTINGS),
      categories: deepClone(window.TAJLINK_CATEGORIES),
      products: deepClone(window.TAJLINK_DEFAULT_PRODUCTS),
      reviews: deepClone(window.TAJLINK_DEFAULT_REVIEWS),
      orders: deepClone(window.TAJLINK_DEFAULT_ORDERS),
      tickets: deepClone(window.TAJLINK_DEFAULT_TICKETS),
      cart: [],
      wishlist: [],
      savedAddresses: [],
      currency: "INR",
      promoApplied: ""
    };
  }

  let state = loadState();
  let activeCategory = "all";
  let sortMode = "featured";
  let isOwnerMode = false;
  let activeSupportTab = "feedback";
  let activeStudioTab = "products";
  let activeAccountTab = "orders";
  let checkoutStep = 1;
  let checkoutDraft = null;
  let directBuyItem = null; // optional Buy Now single item
  let editingProductId = null;

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      toast("Storage nearly full — try using smaller product images or URLs.");
    }
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function formatMoney(inrAmount) {
    const val = Number(inrAmount) || 0;
    if (state.currency === "USD") {
      const usd = val / (state.settings.usdRate || 84);
      return "$" + usd.toFixed(usd < 10 ? 2 : 0);
    }
    return "₹" + Math.round(val).toLocaleString("en-IN");
  }

  function starsStr(rating) {
    const full = Math.round(rating);
    return "★".repeat(Math.max(0, Math.min(5, full))) + "☆".repeat(Math.max(0, 5 - full));
  }

  function getProductStats(productId) {
    const list = state.reviews.filter((r) => r.productId === productId);
    if (!list.length) return { count: 0, avg: 0 };
    const sum = list.reduce((a, b) => a + Number(b.rating || 0), 0);
    return { count: list.length, avg: sum / list.length };
  }

  function getOverallReviewStats() {
    const list = state.reviews;
    if (!list.length) return { count: 0, avg: 0, dist: [0, 0, 0, 0, 0] };
    const dist = [0, 0, 0, 0, 0];
    let sum = 0;
    list.forEach((r) => {
      const rt = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5)));
      dist[rt - 1] += 1;
      sum += rt;
    });
    return { count: list.length, avg: sum / list.length, dist };
  }

  function toast(msg) {
    const stack = $("#toastStack");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateX(20px)";
      el.style.transition = "all 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) {
      el.classList.add("open");
      document.body.style.overflow = "hidden";
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("open");
    if (!$$(".overlay.open").length) document.body.style.overflow = "";
  }

  function socialSvg(name) {
    const icons = {
      instagram: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>`,
      facebook: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H7v3h3v7h3v-7h3l1-3h-4v-2a1 1 0 0 1 1-1z"/></svg>`,
      linkedin: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6.5 8.5H3.8V20h2.7V8.5zM5.1 4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM20.2 13.4c0-3.2-1.7-4.9-4.1-4.9-1.9 0-2.7 1-3.2 1.8V8.5H10.2V20h2.7v-5.7c0-1.5.3-2.9 2.1-2.9 1.8 0 1.8 1.7 1.8 3V20h2.7v-6.6z"/></svg>`,
      twitter: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18.2 3h3.3l-7.2 8.2L22.8 21h-6.6l-5.2-6.8L5.1 21H1.8l7.7-8.8L1.4 3h6.8l4.7 6.2L18.2 3zm-1.2 16h1.8L7.3 4.8H5.3L17 19z"/></svg>`,
      youtube: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4a2.5 2.5 0 0 0-1.8 1.8A26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8c1.6.4 7.8.4 7.8.4s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3L10 15z"/></svg>`
    };
    return icons[name] || "";
  }

  /* ---------- Render Branding & Settings ---------- */
  function renderSettings() {
    const s = state.settings;
    const soc = s.socials || {};
    document.title = `${s.businessName} | Authentic Indian Handicrafts & Home Decor`;
    $("#headerBrandName").textContent = s.businessName;
    $("#footerBrandName").textContent = s.businessName;
    $("#contactCardTitle").textContent = s.businessName;
    $("#statYears").textContent = `${s.yearsActive}+ yrs`;
    $("#aboutYearsBig").textContent = `${s.yearsActive}+`;
    $("#aboutOwnerName").textContent = s.ownerName;
    $("#aboutGstChip").textContent = `${s.gstStatus} · ${s.gstNumber}`;
    $("#contactOwner").textContent = `${s.ownerName} (Founder & Proprietor)`;

    const telHref = "tel:" + s.phone.replace(/[^+\d]/g, "");
    $("#contactPhoneLink").textContent = s.phone;
    $("#contactPhoneLink").href = telHref;
    $("#contactCallBtn").href = telHref;
    $("#footerPhone").textContent = s.phone;
    $("#footerPhone").href = telHref;

    const mailHref = "mailto:" + s.email;
    $("#contactEmailLink").textContent = s.email;
    $("#contactEmailLink").href = mailHref;
    $("#contactSupportEmail").textContent = s.supportEmail;
    $("#footerEmail").textContent = s.email;
    $("#footerEmail").href = mailHref;

    $("#contactAddress").textContent = s.address;
    $("#footerAddress").textContent = s.address;
    $("#contactHours").textContent = s.hours;
    $("#footerHours").textContent = s.hours;
    $("#footerGst").textContent = `${s.gstStatus} · Agra`;
    $("#footerCopy").textContent = `© ${new Date().getFullYear()} ${s.businessName}, Agra. All rights reserved.`;

    const waMsg = encodeURIComponent(`Hello ${s.ownerName}, I visited ${s.businessName} website and would like to inquire about your marble products.`);
    const waUrl = `https://wa.me/${s.whatsapp.replace(/\D/g, "")}?text=${waMsg}`;
    $("#contactWaBtn").href = waUrl;
    $("#fabWaLink").href = waUrl;

    const entries = [
      { key: "instagram", url: soc.instagram, handle: soc.instagramHandle || "Instagram", label: "Instagram" },
      { key: "facebook", url: soc.facebook, handle: soc.facebookHandle || "Facebook", label: "Facebook" },
      { key: "linkedin", url: soc.linkedin, handle: soc.linkedinHandle || "LinkedIn", label: "LinkedIn" },
      { key: "twitter", url: soc.twitter, handle: soc.twitterHandle || "X", label: "X" },
      { key: "youtube", url: soc.youtube, handle: soc.youtubeHandle || "YouTube", label: "YouTube" }
    ].filter((e) => e.url);

    $("#contactSocialPills").innerHTML = entries
      .map((e) => `<a class="social-pill" href="${esc(e.url)}" target="_blank" rel="noopener">${socialSvg(e.key)}<span>${esc(e.handle)}</span></a>`)
      .join("");

    $("#footerSocials").innerHTML = entries
      .map((e) => `<a class="footer-social-btn" href="${esc(e.url)}" target="_blank" rel="noopener" title="${esc(e.label)}" aria-label="${esc(e.label)}">${socialSvg(e.key)}</a>`)
      .join("");

    $("#currencyToggle").textContent = state.currency === "USD" ? "$ USD" : "₹ INR";
    const ownerBtn = $("#openOwnerBtn");
    if (ownerBtn) ownerBtn.classList.toggle("active", isOwnerMode);
    $("#ownerLiveBar").hidden = !isOwnerMode;
  }

  function ensureAllCategory(cats) {
    const cleaned = cats
      .filter((c) => c && c.id && c.label)
      .map((c) => ({ id: String(c.id).trim(), label: String(c.label).trim() }));
    const allIdx = cleaned.findIndex((c) => c.id === "all");
    if (allIdx >= 0) {
      const [allItem] = cleaned.splice(allIdx, 1);
      cleaned.unshift(allItem);
    } else {
      cleaned.unshift({ id: "all", label: "All Creations" });
    }
    return cleaned;
  }

  function getCategoryLabel(catId) {
    const c = state.categories.find((x) => x.id === catId);
    return c ? c.label : catId;
  }

  function getEditableCategories() {
    return state.categories.filter((c) => c.id !== "all");
  }

  function slugifyCategoryId(label) {
    const base = String(label || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "category";
    let id = base;
    let n = 2;
    while (id === "all" || state.categories.some((c) => c.id === id)) {
      id = `${base}-${n++}`;
    }
    return id;
  }

  async function addNewCategory(label) {
    const clean = String(label || "").trim();
    if (!clean) {
      toast("Please enter a category name.");
      return null;
    }
    if (apiOnline && ownerToken) {
      try {
        const res = await api("/api/admin/categories", { method: "POST", body: { label: clean } });
        state.categories = ensureAllCategory(res.categories);
        renderCategories();
        renderProducts();
        toast(`Added category "${res.category.label}"!`);
        return res.category;
      } catch (err) {
        toast(err.message);
        return null;
      }
    }
    if (state.categories.some((c) => c.id !== "all" && c.label.toLowerCase() === clean.toLowerCase())) {
      toast(`Category "${clean}" already exists.`);
      return null;
    }
    const newCat = { id: slugifyCategoryId(clean), label: clean };
    state.categories.push(newCat);
    saveState();
    renderCategories();
    renderProducts();
    toast(`Added category "${clean}"!`);
    return newCat;
  }

  async function renameCategory(catId, newLabel) {
    const clean = String(newLabel || "").trim();
    if (!clean) {
      toast("Category name cannot be empty.");
      return false;
    }
    if (apiOnline && ownerToken) {
      try {
        const res = await api(`/api/admin/categories/${encodeURIComponent(catId)}`, {
          method: "PUT",
          body: { label: clean }
        });
        state.categories = ensureAllCategory(res.categories);
        renderCategories();
        renderProducts();
        toast(`Renamed category to "${clean}"!`);
        return true;
      } catch (err) {
        toast(err.message);
        return false;
      }
    }
    const cat = state.categories.find((c) => c.id === catId);
    if (!cat) return false;
    if (catId !== "all" && state.categories.some((c) => c.id !== catId && c.id !== "all" && c.label.toLowerCase() === clean.toLowerCase())) {
      toast(`Another category named "${clean}" already exists.`);
      return false;
    }
    cat.label = clean;
    saveState();
    renderCategories();
    renderProducts();
    toast(`Renamed category to "${clean}"!`);
    return true;
  }

  async function moveCategory(catId, direction) {
    const idx = state.categories.findIndex((c) => c.id === catId);
    if (idx <= 0) return; // keep "all" locked at index 0
    const target = idx + direction;
    if (target <= 0 || target >= state.categories.length) return;
    const temp = state.categories[idx];
    state.categories[idx] = state.categories[target];
    state.categories[target] = temp;
    if (apiOnline && ownerToken) {
      try {
        const res = await api("/api/admin/categories/reorder", {
          method: "POST",
          body: { orderedIds: state.categories.map((c) => c.id) }
        });
        state.categories = ensureAllCategory(res.categories);
      } catch (err) {
        toast(err.message);
      }
    } else {
      saveState();
    }
    renderCategories();
    renderOwnerStudio();
  }

  async function deleteCategory(catId) {
    if (catId === "all") return;
    const editable = getEditableCategories();
    if (editable.length <= 1) {
      toast("Keep at least one product category.");
      return;
    }
    const cat = state.categories.find((c) => c.id === catId);
    if (!cat) return;
    const fallback = editable.find((c) => c.id !== catId);
    const affected = state.products.filter((p) => p.category === catId);
    const msg = affected.length
      ? `Delete category "${cat.label}"? Its ${affected.length} product(s) will be moved to "${fallback.label}".`
      : `Delete category "${cat.label}"?`;
    if (!confirm(msg)) return;
    if (apiOnline && ownerToken) {
      try {
        const res = await api(`/api/admin/categories/${encodeURIComponent(catId)}`, { method: "DELETE" });
        state.categories = ensureAllCategory(res.categories);
        affected.forEach((p) => {
          p.category = res.reassignedTo || fallback.id;
        });
      } catch (err) {
        toast(err.message);
        return;
      }
    } else {
      affected.forEach((p) => {
        p.category = fallback.id;
      });
      state.categories = state.categories.filter((c) => c.id !== catId);
      saveState();
    }
    if (activeCategory === catId) activeCategory = "all";
    renderCategories();
    renderProducts();
    renderOwnerStudio();
    toast(`Deleted category "${cat.label}".`);
  }

  /* ---------- Render Categories & Footer Links ---------- */
  function renderCategories() {
    const pills = state.categories
      .map(
        (c) =>
          `<button class="filter-pill ${activeCategory === c.id ? "active" : ""}" data-cat="${esc(c.id)}" role="tab" aria-selected="${activeCategory === c.id}">${esc(c.label)}</button>`
      )
      .join("");
    const editPill = isOwnerMode
      ? `<button class="filter-pill add-cat-pill" id="quickEditCatsPill" type="button">+ Edit Categories</button>`
      : "";
    $("#categoryFilters").innerHTML = pills + editPill;

    $("#footerCatLinks").innerHTML = getEditableCategories()
      .map((c) => `<li><a href="#catalog" data-footer-cat="${esc(c.id)}">${esc(c.label)}</a></li>`)
      .join("");
  }

  function getFilteredProducts() {
    let list = state.products.slice();
    if (activeCategory !== "all") {
      list = list.filter((p) => p.category === activeCategory);
    }
    switch (sortMode) {
      case "price-asc":
        list.sort((a, b) => Number(a.price) - Number(b.price));
        break;
      case "price-desc":
        list.sort((a, b) => Number(b.price) - Number(a.price));
        break;
      case "rating":
        list.sort((a, b) => getProductStats(b.id).avg - getProductStats(a.id).avg);
        break;
      case "name":
        list.sort((a, b) => a.name.localeCompare(b.name));
        break;
      default:
        list.sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
    }
    return list;
  }

  /* ---------- Render Products Grid ---------- */
  function renderProducts() {
    const list = getFilteredProducts();
    const overall = getOverallReviewStats();
    $("#statProducts").textContent = `${state.products.length}+`;
    $("#statRating").textContent = overall.count ? `${overall.avg.toFixed(1)}★` : "New";
    $("#catalogCountLabel").textContent = `Showing ${list.length} creation${list.length === 1 ? "" : "s"}`;

    const grid = $("#productsGrid");
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
        <h4>No items in this category yet</h4>
        <p>Switch to All Creations or add a product from Owner Studio.</p>
      </div>`;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const st = getProductStats(p.id);
        const liked = state.wishlist.includes(p.id);
        const discount = p.mrp && p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const catLabel = getCategoryLabel(p.category);
        return `
        <article class="product-card" data-prod-id="${esc(p.id)}">
          <div class="product-media" data-open-prod="${esc(p.id)}">
            <img src="${esc(p.image)}" alt="${esc(p.name)}${p.subtitle ? " — " + esc(p.subtitle) : ""} handcrafted by ${esc(state.settings.businessName)}" loading="lazy" onerror="this.src='assets/images/placeholder-marble.svg'" />
            <div class="product-badges">
              ${p.badge ? `<span class="prod-tag">${esc(p.badge)}</span>` : ""}
              ${discount >= 10 ? `<span class="prod-tag sale">${discount}% OFF</span>` : ""}
            </div>
            <button class="wishlist-btn ${liked ? "active" : ""}" data-wish="${esc(p.id)}" aria-label="Save to wishlist" title="Wishlist">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>
            </button>
            <div class="quick-view-bar">
              <button class="quick-view-btn" data-open-prod="${esc(p.id)}">View Details &amp; Reviews</button>
            </div>
          </div>

          <div class="product-body">
            <div class="product-meta-top">
              <span>${esc(catLabel)}</span>
              <span class="rating-inline">${st.count ? `★ ${st.avg.toFixed(1)} (${st.count})` : "New"}</span>
            </div>
            <h3 class="product-title" data-open-prod="${esc(p.id)}">${esc(p.name)}</h3>
            <p class="product-sub">${esc(p.subtitle || "")}</p>

            <div class="price-row">
              <span class="price-now">${formatMoney(p.price)}</span>
              <span class="price-unit">/ ${esc(p.unit || "Piece")}</span>
              ${p.mrp > p.price ? `<span class="price-mrp">${formatMoney(p.mrp)}</span>` : ""}
            </div>

            ${p.moq > 1 ? `<div class="moq-note">MOQ: ${p.moq} ${esc(p.unit || "Piece")}s (Wholesale)</div>` : ""}

            ${isOwnerMode
            ? `<div class="inline-price-editor">
                     <span style="font-size:11px;font-weight:700;color:#6f5015;">₹</span>
                     <input type="number" min="1" step="1" value="${esc(p.price)}" data-inline-price="${esc(p.id)}" aria-label="Edit price for ${esc(p.name)}" />
                     <button class="btn btn-xs btn-primary" data-save-inline="${esc(p.id)}">Save</button>
                     <button class="btn btn-xs btn-outline" data-edit-prod="${esc(p.id)}" title="Edit full product">Edit</button>
                   </div>`
            : ""
          }

            <div class="card-actions">
              <button class="btn btn-sm btn-primary" data-add-cart="${esc(p.id)}" ${p.stock <= 0 ? "disabled" : ""}>
                ${p.stock <= 0 ? "Out of Stock" : "Add to Bag"}
              </button>
              <button class="btn btn-sm btn-brass" data-buy-now="${esc(p.id)}" ${p.stock <= 0 ? "disabled" : ""} title="Purchase directly">
                Buy
              </button>
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  /* ---------- Render Header Badges ---------- */
  function renderBadges() {
    const cartCount = state.cart.reduce((s, i) => s + i.qty, 0);
    const cb = $("#cartCount");
    cb.textContent = cartCount;
    cb.hidden = cartCount === 0;

    const fabCart = $("#fabCartBtn");
    const fabBadge = $("#fabCartBadge");
    if (fabCart) fabCart.hidden = cartCount === 0;
    if (fabBadge) fabBadge.textContent = cartCount;

    const wb = $("#wishlistCount");
    wb.textContent = state.wishlist.length;
    wb.hidden = state.wishlist.length === 0;
  }

  /* ---------- Render Reviews Wall ---------- */
  function renderReviewsWall() {
    const stats = getOverallReviewStats();
    $("#reviewsSummaryCard").innerHTML = `
      <div class="avg-score">
        <div class="num">${stats.count ? stats.avg.toFixed(1) : "—"}</div>
        <div class="stars">${starsStr(stats.avg)}</div>
        <div class="cnt">${stats.count} verified review${stats.count === 1 ? "" : "s"}</div>
      </div>
      <div class="rating-bars">
        ${[5, 4, 3, 2, 1]
        .map((star) => {
          const cnt = stats.dist[star - 1];
          const pct = stats.count ? Math.round((cnt / stats.count) * 100) : 0;
          return `<div class="rbar-row">
              <span>${star} ★</span>
              <div class="rbar-track"><div class="rbar-fill" style="width:${pct}%"></div></div>
              <span>${cnt}</span>
            </div>`;
        })
        .join("")}
      </div>
      <div>
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.1em;color:var(--brass-light);margin-bottom:4px;">Trust Score</div>
        <div style="font-family:var(--font-display);font-size:24px;color:var(--ink-inv);margin-bottom:0.6rem;">Loved across India</div>
        <button class="btn btn-sm btn-outline-inv" id="summaryWriteReviewBtn">Share Your Experience</button>
      </div>
    `;

    const grid = $("#reviewsWallGrid");
    grid.innerHTML = state.reviews
      .slice()
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .slice(0, 9)
      .map((r) => {
        const prod = state.products.find((p) => p.id === r.productId);
        return `<article class="review-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <span class="stars-row" style="color:var(--brass-light);">${starsStr(r.rating)}</span>
            ${prod ? `<button class="badge-chip badge-brass" style="background:rgba(215,183,116,0.18);color:var(--brass-light);cursor:pointer;" data-open-prod="${esc(prod.id)}">${esc(prod.name)}</button>` : ""}
          </div>
          <h4 class="review-title">${esc(r.title)}</h4>
          <p class="review-text">${esc(r.comment)}</p>
          ${r.reply ? `<div class="review-reply"><strong>Tajlink Handicraft:</strong> ${esc(r.reply)}</div>` : ""}
          <div class="review-footer">
            <span><strong style="color:var(--ink-inv);">${esc(r.author)}</strong>${r.location ? ` · ${esc(r.location)}` : ""} ${r.verified ? "· ✓ Verified" : ""}</span>
            <span>${esc(r.date || "")}</span>
          </div>
        </article>`;
      })
      .join("");
  }

  /* ---------- Render FAQ ---------- */
  function renderFaqs(filter = "") {
    const q = filter.trim().toLowerCase();
    const list = window.TAJLINK_FAQS.filter(
      (f) => !q || f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q)
    );
    $("#faqList").innerHTML = list.length
      ? list
        .map(
          (f, i) => `<details class="faq-item" ${i === 0 && !q ? "open" : ""}>
              <summary>${esc(f.q)}</summary>
              <div class="faq-answer">${esc(f.a)}</div>
            </details>`
        )
        .join("")
      : `<div class="empty-state"><h4>No matching help topics</h4><p>Use the Direct Message tab below to ask Arif directly.</p></div>`;
  }

  /* ---------- Product Detail Modal ---------- */
  function openProductDetail(productId) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;
    const st = getProductStats(p.id);
    const reviews = state.reviews.filter((r) => r.productId === p.id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const catLabel = getCategoryLabel(p.category);
    const initQty = Math.max(1, Number(p.moq) || 1);

    $("#pdModalHeader").textContent = p.name;
    $("#pdModalBody").innerHTML = `
      <div class="pd-grid">
        <div>
          <div class="pd-img-wrap">
            <img src="${esc(p.image)}" alt="${esc(p.name)}${p.subtitle ? " — " + esc(p.subtitle) : ""} handcrafted by ${esc(state.settings.businessName)}" onerror="this.src='assets/images/placeholder-marble.svg'" />
          </div>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.85rem;">
            <span class="badge-chip badge-jade">${esc(catLabel)}</span>
            <span class="badge-chip ${p.stock > 0 ? "badge-ok" : "badge-danger"}">${p.stock > 0 ? `${p.stock} in stock` : "Out of Stock"}</span>
            <span class="badge-chip badge-brass">SKU: ${esc(p.sku || "TLT")}</span>
          </div>
        </div>
        <div>
          <div style="display:flex;align-items:center;gap:0.65rem;margin-bottom:0.35rem;">
            <span class="stars-row">${starsStr(st.avg || 5)}</span>
            <span style="font-size:13px;color:var(--ink-muted);">${st.count ? `${st.avg.toFixed(1)} · ${st.count} review${st.count === 1 ? "" : "s"}` : "Be the first to review"}</span>
          </div>
          <h2 style="font-family:var(--font-display);font-size:32px;color:var(--jade);margin:0;">${esc(p.name)}</h2>
          <p style="margin:2px 0 12px;color:var(--ink-muted);font-size:14px;">${esc(p.subtitle || "")}</p>

          <div style="display:flex;align-items:baseline;gap:0.65rem;margin-bottom:1rem;">
            <span style="font-size:28px;font-weight:700;color:var(--ink);">${formatMoney(p.price)}</span>
            <span style="color:var(--ink-muted);">/ ${esc(p.unit || "Piece")}</span>
            ${p.mrp > p.price ? `<span class="price-mrp" style="font-size:16px;">${formatMoney(p.mrp)}</span>` : ""}
          </div>

          ${isOwnerMode ? `<div style="margin-bottom:1rem;"><button class="btn btn-xs btn-brass" data-edit-prod="${esc(p.id)}">Edit Product / Price</button></div>` : ""}

          <p style="font-size:14px;color:var(--ink-soft);line-height:1.65;margin-top:0;">${esc(p.description || "")}</p>

          ${p.moq > 1 ? `<div style="background:var(--warn-soft);color:var(--warn);padding:8px 12px;border-radius:8px;font-size:12.5px;font-weight:600;margin-bottom:1rem;">Minimum Order Quantity (Wholesale): ${p.moq} ${esc(p.unit || "Piece")}s</div>` : ""}

          <div style="display:flex;align-items:center;gap:0.7rem;flex-wrap:wrap;margin:1.15rem 0;">
            <div class="qty-stepper">
              <button type="button" id="pdQtyMinus" aria-label="Decrease quantity">−</button>
              <span id="pdQtyVal">${initQty}</span>
              <button type="button" id="pdQtyPlus" aria-label="Increase quantity">+</button>
            </div>
            <button class="btn btn-primary" id="pdAddCartBtn" ${p.stock <= 0 ? "disabled" : ""}>Add to Bag</button>
            <button class="btn btn-brass" id="pdBuyNowBtn" ${p.stock <= 0 ? "disabled" : ""}>Buy Now</button>
          </div>

          <table class="specs-table">
            ${Object.entries(p.specs || {})
        .map(([k, v]) => `<tr><td>${esc(k.replace(/([A-Z])/g, " $1").trim())}</td><td>${esc(v)}</td></tr>`)
        .join("")}
          </table>
        </div>
      </div>

      <hr style="border:none;border-top:1px solid var(--line);margin:1.8rem 0 1.4rem;" />

      <div style="display:grid;grid-template-columns:1.1fr 0.9fr;gap:1.75rem;" class="pd-reviews-wrap">
        <div>
          <h4 style="font-family:var(--font-display);font-size:24px;color:var(--jade);margin:0 0 0.85rem;">Customer Reviews (${reviews.length})</h4>
          ${reviews.length
        ? reviews
          .map(
            (r) => `<div class="review-card-light">
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <span class="stars-row">${starsStr(r.rating)}</span>
                        <span style="font-size:11.5px;color:var(--ink-muted);">${esc(r.date || "")}</span>
                      </div>
                      <h5 class="review-title" style="margin:4px 0;">${esc(r.title)}</h5>
                      <p class="review-text">${esc(r.comment)}</p>
                      ${r.reply ? `<div class="review-reply" style="margin-top:8px;"><strong>Tajlink Handicraft:</strong> ${esc(r.reply)}</div>` : ""}
                      <div style="font-size:12px;color:var(--ink-muted);margin-top:6px;">— <strong>${esc(r.author)}</strong>${r.location ? `, ${esc(r.location)}` : ""} ${r.verified ? "· ✓ Verified Buyer" : ""}</div>
                    </div>`
          )
          .join("")
        : `<p style="color:var(--ink-muted);font-size:13.5px;">No reviews yet for this product. Share your thoughts on the right!</p>`
      }
        </div>
        <div class="order-box">
          <h4 style="font-family:var(--font-display);font-size:22px;color:var(--jade);margin:0 0 0.7rem;">Write a Review</h4>
          <form id="pdReviewForm">
            <div class="form-group" style="margin-bottom:0.65rem;">
              <label>Your Rating</label>
              <div class="star-picker" id="pdStarPicker">
                ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" class="${n <= 5 ? "active" : ""}">★</button>`).join("")}
              </div>
              <input type="hidden" name="rating" value="5" />
            </div>
            <div class="form-group" style="margin-bottom:0.65rem;">
              <label>Your Name *</label>
              <input type="text" name="author" class="input-clean" required placeholder="e.g. Rohan Verma" />
            </div>
            <div class="form-group" style="margin-bottom:0.65rem;">
              <label>City</label>
              <input type="text" name="location" class="input-clean" placeholder="e.g. Jaipur" />
            </div>
            <div class="form-group" style="margin-bottom:0.65rem;">
              <label>Review Headline *</label>
              <input type="text" name="title" class="input-clean" required placeholder="Loved the finish & packaging" />
            </div>
            <div class="form-group" style="margin-bottom:0.85rem;">
              <label>Your Experience *</label>
              <textarea name="comment" class="textarea-clean" required placeholder="Tell buyers about quality, detailing, and delivery..."></textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-sm" style="width:100%;">Submit Review</button>
          </form>
        </div>
      </div>
    `;

    let qty = initQty;
    $("#pdQtyMinus").onclick = () => {
      qty = Math.max(initQty, qty - 1);
      $("#pdQtyVal").textContent = qty;
    };
    $("#pdQtyPlus").onclick = () => {
      qty = Math.min(Math.max(1, p.stock || 99), qty + 1);
      $("#pdQtyVal").textContent = qty;
    };
    $("#pdAddCartBtn").onclick = () => {
      if (!requireCustomerAuth({ type: "add_to_cart", productId: p.id, qty, openCart: true }, {
        heading: "Sign in to add to bag",
        desc: `Sign in with Google to add "${p.name}" (Qty: ${qty}) to your persistent shopping bag.`
      })) {
        closeModal("productOverlay");
        return;
      }
      addToCart(p.id, qty);
      closeModal("productOverlay");
      openCartDrawer();
    };
    $("#pdBuyNowBtn").onclick = () => {
      if (!requireCustomerAuth({ type: "buy_now", productId: p.id, qty }, {
        heading: "Sign in to buy now",
        desc: `Sign in with Google to proceed straight to checkout with "${p.name}".`
      })) {
        closeModal("productOverlay");
        return;
      }
      closeModal("productOverlay");
      startCheckout({ id: p.id, qty });
    };

    bindStarPicker($("#pdStarPicker"), $('input[name="rating"]', $("#pdReviewForm")));
    $("#pdReviewForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!requireCustomerAuth({ type: "review", productId: p.id }, {
        heading: "Sign in to submit a review",
        desc: "Reviews require a verified Google account so shoppers can trust every rating."
      })) {
        closeModal("productOverlay");
        return;
      }
      const fd = new FormData(e.target);
      const payload = {
        productId: p.id,
        author: fd.get("author").trim() || (customerUser ? customerUser.fullName : ""),
        location: fd.get("location").trim(),
        rating: Number(fd.get("rating")) || 5,
        title: fd.get("title").trim(),
        comment: fd.get("comment").trim()
      };
      if (apiOnline) {
        try {
          const res = await api("/api/reviews", { method: "POST", body: payload });
          state.reviews.unshift(res.review);
        } catch (err) {
          toast(err.message);
          return;
        }
      } else {
        state.reviews.unshift({
          id: "rev-" + Date.now(),
          ...payload,
          date: new Date().toISOString().slice(0, 10),
          verified: true,
          reply: ""
        });
        saveState();
      }
      renderProducts();
      renderReviewsWall();
      toast("Thank you! Your review has been published.");
      openProductDetail(p.id);
    };

    openModal("productOverlay");
  }

  function bindStarPicker(container, hiddenInput) {
    const btns = $$("button[data-star]", container);
    const paint = (val) => {
      btns.forEach((b) => b.classList.toggle("active", Number(b.dataset.star) <= val));
    };
    btns.forEach((b) => {
      b.onclick = () => {
        const val = Number(b.dataset.star);
        hiddenInput.value = val;
        paint(val);
      };
    });
  }

  /* ---------- General Write-a-Review Modal ---------- */
  function openGeneralReviewModal() {
    if (!requireCustomerAuth({ type: "review" }, {
      heading: "Sign in to write a review",
      desc: "Sign in with your verified Google account to share your feedback on Tajlink Handicraft creations."
    })) return;
    $("#reviewModalBody").innerHTML = `
      <form id="genReviewForm" class="form-grid">
        <div class="form-group full">
          <label>Select Product *</label>
          <select name="productId" class="select-clean" required>
            ${state.products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${formatMoney(p.price)})</option>`).join("")}
          </select>
        </div>
        <div class="form-group full">
          <label>Star Rating</label>
          <div class="star-picker" id="genStarPicker">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" class="active">★</button>`).join("")}
          </div>
          <input type="hidden" name="rating" value="5" />
        </div>
        <div class="form-group">
          <label>Your Name *</label>
          <input type="text" name="author" class="input-clean" required />
        </div>
        <div class="form-group">
          <label>City</label>
          <input type="text" name="location" class="input-clean" />
        </div>
        <div class="form-group full">
          <label>Review Title *</label>
          <input type="text" name="title" class="input-clean" required />
        </div>
        <div class="form-group full">
          <label>Your Review *</label>
          <textarea name="comment" class="textarea-clean" required></textarea>
        </div>
        <div class="form-group full">
          <button type="submit" class="btn btn-primary" style="width:100%;">Publish Review</button>
        </div>
      </form>
    `;
    bindStarPicker($("#genStarPicker"), $('input[name="rating"]', $("#genReviewForm")));
    $("#genReviewForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        productId: fd.get("productId"),
        author: fd.get("author").trim(),
        location: fd.get("location").trim(),
        rating: Number(fd.get("rating")) || 5,
        title: fd.get("title").trim(),
        comment: fd.get("comment").trim()
      };
      if (apiOnline) {
        try {
          const res = await api("/api/reviews", { method: "POST", body: payload });
          state.reviews.unshift(res.review);
        } catch (err) {
          toast(err.message);
          return;
        }
      } else {
        state.reviews.unshift({
          id: "rev-" + Date.now(),
          ...payload,
          date: new Date().toISOString().slice(0, 10),
          verified: true,
          reply: ""
        });
        saveState();
      }
      renderProducts();
      renderReviewsWall();
      closeModal("reviewModalOverlay");
      toast("Review published — thank you!");
    };
    openModal("reviewModalOverlay");
  }

  /* ---------- Cart & Wishlist ---------- */
  async function addToCart(productId, qty = 1) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;
    if (!requireCustomerAuth({ type: "add_to_cart", productId, qty }, {
      heading: "Sign in to add to bag",
      desc: `Sign in with Google to add "${p.name}" to your persistent shopping bag.`
    })) return;

    const minQ = Math.max(1, Number(p.moq) || 1);
    const addQty = Math.max(minQ, Number(qty) || 1);
    if (apiOnline && customerUser) {
      try {
        const res = await api("/api/customer/cart/items", {
          method: "POST",
          body: { productId, qty: Number(qty) || 1, mode: "add" }
        });
        state.cart = (res.cart || []).map((it) => ({ id: it.id || it.productId, qty: it.qty, variant: it.variant || "" }));
        saveState();
        renderBadges();
        toast(`${p.name} added to your saved bag.`);
        return;
      } catch (err) {
        toast(err.message);
        return;
      }
    }
    const existing = state.cart.find((i) => i.id === productId);
    if (existing) existing.qty += Number(qty) || 1;
    else state.cart.push({ id: productId, qty: addQty });
    saveState();
    renderBadges();
    toast(`${p.name} added to your bag.`);
  }

  async function toggleWishlist(productId) {
    if (!requireCustomerAuth({ type: "wishlist", productId }, {
      heading: "Sign in to save to wishlist",
      desc: "Sign in with Google to keep your favorite marble pieces synced across devices."
    })) return;

    if (apiOnline && customerUser) {
      try {
        const res = await api("/api/customer/wishlist/toggle", {
          method: "POST",
          body: { productId }
        });
        state.wishlist = Array.isArray(res.wishlist) ? res.wishlist : [];
        toast(res.added ? "Saved to your wishlist." : "Removed from wishlist.");
      } catch (err) {
        toast(err.message);
        return;
      }
    } else {
      const idx = state.wishlist.indexOf(productId);
      if (idx >= 0) {
        state.wishlist.splice(idx, 1);
        toast("Removed from wishlist.");
      } else {
        state.wishlist.push(productId);
        toast("Saved to your wishlist.");
      }
    }
    saveState();
    renderBadges();
    renderProducts();
    if ($("#wishlistOverlay").classList.contains("open")) renderWishlist();
  }

  function calcTotals(items) {
    const subtotal = items.reduce((sum, item) => {
      const p = state.products.find((x) => x.id === item.id);
      return sum + (p ? Number(p.price) * item.qty : 0);
    }, 0);
    const code = (state.promoApplied || "").toUpperCase();
    const discount =
      code === (state.settings.promoCode || "TAJ10").toUpperCase()
        ? Math.round((subtotal * (state.settings.promoDiscountPercent || 10)) / 100)
        : 0;
    const afterDisc = Math.max(0, subtotal - discount);
    const threshold = state.settings.freeShippingThreshold || 1500;
    const shipping = subtotal === 0 || afterDisc >= threshold ? 0 : state.settings.shippingFee || 120;
    return { subtotal, discount, shipping, total: afterDisc + shipping, threshold };
  }

  function openCartDrawer() {
    renderCart();
    openModal("cartOverlay");
  }

  function renderCart() {
    const body = $("#cartBody");
    const foot = $("#cartFoot");
    if (!state.cart.length) {
      body.innerHTML = `<div class="empty-state">
        <h4>Your bag is empty</h4>
        <p>Explore our handcrafted Agra marble creations to get started.</p>
        <a href="#catalog" class="btn btn-sm btn-primary" data-close-nav="cartOverlay">Browse Collection</a>
      </div>`;
      foot.innerHTML = "";
      return;
    }

    const t = calcTotals(state.cart);
    const rem = Math.max(0, t.threshold - (t.subtotal - t.discount));
    const pct = Math.min(100, Math.round(((t.subtotal - t.discount) / t.threshold) * 100));

    body.innerHTML = `
      <div class="shipping-meter">
        ${rem === 0 ? "<strong>Free insured fragile delivery unlocked!</strong>" : `Add <strong>${formatMoney(rem)}</strong> more for free insured delivery.`}
        <div class="shipping-bar"><div class="shipping-bar-fill" style="width:${pct}%"></div></div>
      </div>
      ${state.cart
        .map((item) => {
          const p = state.products.find((x) => x.id === item.id);
          if (!p) return "";
          return `<div class="cart-item">
            <img src="${esc(p.image)}" alt="${esc(p.name)}${p.subtitle ? " — " + esc(p.subtitle) : ""} handcrafted by ${esc(state.settings.businessName)}" onerror="this.src='assets/images/placeholder-marble.svg'" />
            <div>
              <div style="display:flex;justify-content:space-between;gap:0.5rem;">
                <strong style="color:var(--jade);font-size:14px;">${esc(p.name)}</strong>
                <button style="color:var(--ink-muted);font-size:13px;" data-cart-rem="${esc(p.id)}" title="Remove">✕</button>
              </div>
              <div style="font-size:12px;color:var(--ink-muted);margin:2px 0 8px;">${formatMoney(p.price)} / ${esc(p.unit || "Piece")}</div>
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div class="qty-stepper" style="transform:scale(0.88);transform-origin:left;">
                  <button data-cart-dec="${esc(p.id)}">−</button>
                  <span>${item.qty}</span>
                  <button data-cart-inc="${esc(p.id)}">+</button>
                </div>
                <strong>${formatMoney(p.price * item.qty)}</strong>
              </div>
            </div>
          </div>`;
        })
        .join("")}
      <div style="display:flex;gap:0.45rem;margin-top:1rem;">
        <input type="text" id="promoInput" class="input-clean" placeholder="Promo code (try TAJ10)" value="${esc(state.promoApplied)}" style="flex:1;padding:8px 10px;" />
        <button class="btn btn-sm btn-outline" id="applyPromoBtn">Apply</button>
      </div>
    `;

    foot.innerHTML = `
      <div class="summary-row"><span>Subtotal</span><span>${formatMoney(t.subtotal)}</span></div>
      ${t.discount ? `<div class="summary-row" style="color:var(--ok);"><span>Promo (${esc(state.promoApplied)})</span><span>− ${formatMoney(t.discount)}</span></div>` : ""}
      <div class="summary-row"><span>Insured Shipping</span><span>${t.shipping === 0 ? "FREE" : formatMoney(t.shipping)}</span></div>
      <div class="summary-row total"><span>Total</span><span>${formatMoney(t.total)}</span></div>
      <button class="btn btn-primary" style="width:100%;margin-top:0.75rem;" id="proceedCheckoutBtn">Proceed to Address &amp; Order</button>
    `;

    $("#applyPromoBtn").onclick = () => {
      const code = $("#promoInput").value.trim().toUpperCase();
      if (!code) {
        state.promoApplied = "";
        saveState();
        renderCart();
        return;
      }
      if (code === (state.settings.promoCode || "TAJ10").toUpperCase()) {
        state.promoApplied = code;
        saveState();
        toast(`Promo ${code} applied — ${state.settings.promoDiscountPercent}% off!`);
        renderCart();
      } else {
        toast(`Invalid promo code. Try ${state.settings.promoCode || "TAJ10"}.`);
      }
    };
    $("#proceedCheckoutBtn").onclick = () => {
      closeModal("cartOverlay");
      startCheckout(null);
    };
  }

  function renderWishlist() {
    const body = $("#wishlistBody");
    const items = state.wishlist.map((id) => state.products.find((p) => p.id === id)).filter(Boolean);
    if (!items.length) {
      body.innerHTML = `<div class="empty-state"><h4>No saved items yet</h4><p>Tap the heart icon on any marble piece to save it for later.</p></div>`;
      return;
    }
    body.innerHTML = items
      .map(
        (p) => `<div class="cart-item">
          <img src="${esc(p.image)}" alt="${esc(p.name)}" onerror="this.src='assets/images/placeholder-marble.svg'" />
          <div>
            <div style="display:flex;justify-content:space-between;gap:0.5rem;">
              <strong style="color:var(--jade);">${esc(p.name)}</strong>
              <button data-wish="${esc(p.id)}" style="color:var(--ink-muted);" title="Remove">✕</button>
            </div>
            <div style="font-size:13px;font-weight:600;margin:4px 0 8px;">${formatMoney(p.price)} / ${esc(p.unit || "Piece")}</div>
            <div style="display:flex;gap:0.4rem;">
              <button class="btn btn-xs btn-primary" data-add-cart="${esc(p.id)}">Add to Bag</button>
              <button class="btn btn-xs btn-outline" data-open-prod="${esc(p.id)}">View</button>
            </div>
          </div>
        </div>`
      )
      .join("");
  }

  /* ---------- Full Checkout Flow with Shipping Address Submission ---------- */
  function startCheckout(singleItem) {
    if (!requireCustomerAuth(
      singleItem ? { type: "buy_now", productId: singleItem.id, qty: singleItem.qty } : { type: "checkout" },
      {
        heading: "Sign in to checkout",
        desc: "Sign in with Google to select a saved address, place your order, and track delivery."
      }
    )) return;
    directBuyItem = singleItem || null;
    const items = directBuyItem ? [directBuyItem] : state.cart.slice();
    if (!items.length) {
      toast("Your bag is empty — add a product first.");
      return;
    }
    checkoutStep = 1;
    const defaultDbAddr = customerAddresses.find((a) => a.isDefault) || customerAddresses[0] || null;
    selectedCheckoutAddressId = defaultDbAddr ? defaultDbAddr.id : "";
    const lastAddr = state.savedAddresses[0] || {};
    const codAllowed = state.settings.codEnabled !== false;
    checkoutDraft = {
      name: defaultDbAddr?.fullName || customerUser?.fullName || lastAddr.name || "",
      phone: defaultDbAddr?.phone || customerUser?.phone || lastAddr.phone || "",
      email: customerUser?.email || lastAddr.email || "",
      line1: defaultDbAddr?.houseLine || lastAddr.line1 || "",
      area: defaultDbAddr?.streetArea || lastAddr.area || "",
      city: defaultDbAddr?.city || lastAddr.city || "",
      state: defaultDbAddr?.state || lastAddr.state || "Uttar Pradesh",
      pincode: defaultDbAddr?.pincode || lastAddr.pincode || "",
      landmark: defaultDbAddr?.landmark || "",
      type: defaultDbAddr?.addressType || lastAddr.type || "Home",
      notes: "",
      saveAddress: !defaultDbAddr,
      paymentMethod: codAllowed ? "Cash on Delivery (COD)" : "UPI / QR Instant"
    };
    renderCheckout();
    openModal("checkoutOverlay");
  }

  function renderCheckout() {
    const items = directBuyItem ? [directBuyItem] : state.cart.slice();
    const totals = calcTotals(items);
    const body = $("#checkoutBody");

    const orderSummaryHtml = `
      <div class="order-box">
        <h4 style="font-family:var(--font-display);font-size:22px;color:var(--jade);margin:0 0 0.8rem;">Order Summary</h4>
        ${items
        .map((item) => {
          const p = state.products.find((x) => x.id === item.id);
          if (!p) return "";
          return `<div style="display:flex;gap:0.65rem;align-items:center;margin-bottom:0.65rem;font-size:13px;">
              <img src="${esc(p.image)}" alt="" style="width:46px;height:46px;border-radius:8px;object-fit:cover;background:var(--bg-warm);" />
              <div style="flex:1;">
                <div style="font-weight:600;color:var(--ink);">${esc(p.name)}</div>
                <div style="font-size:11.5px;color:var(--ink-muted);">Qty: ${item.qty} × ${formatMoney(p.price)}</div>
              </div>
              <strong>${formatMoney(p.price * item.qty)}</strong>
            </div>`;
        })
        .join("")}
        <hr style="border:none;border-top:1px solid var(--line);margin:0.8rem 0;" />
        <div class="summary-row"><span>Subtotal</span><span>${formatMoney(totals.subtotal)}</span></div>
        ${totals.discount ? `<div class="summary-row" style="color:var(--ok);"><span>Promo (${esc(state.promoApplied)})</span><span>− ${formatMoney(totals.discount)}</span></div>` : ""}
        <div class="summary-row"><span>Insured Shipping</span><span>${totals.shipping === 0 ? "FREE" : formatMoney(totals.shipping)}</span></div>
        <div class="summary-row total"><span>Total Payable</span><span>${formatMoney(totals.total)}</span></div>
      </div>
    `;

    const stepsHtml = `
      <div class="checkout-steps">
        <div class="chk-step ${checkoutStep === 1 ? "active" : "done"}">1. Delivery Address</div>
        <div class="chk-step ${checkoutStep === 2 ? "active" : checkoutStep > 2 ? "done" : ""}">2. Payment Method</div>
        <div class="chk-step ${checkoutStep === 3 ? "active" : ""}">3. Confirmed</div>
      </div>
    `;

    if (checkoutStep === 1) {
      const savedHtml = customerAddresses.length
        ? `<div style="margin-bottom:1.1rem;">
            <div style="font-size:12px;font-weight:700;color:var(--jade);margin-bottom:0.45rem;">Choose a Saved Delivery Address:</div>
            ${customerAddresses
          .map(
            (a) => `<label class="saved-addr-card ${selectedCheckoutAddressId === a.id ? "selected" : ""}">
                  <input type="radio" name="savedAddrPick" value="${esc(a.id)}" ${selectedCheckoutAddressId === a.id ? "checked" : ""} style="margin-top:3px;" />
                  <div style="font-size:12.5px;line-height:1.45;">
                    <strong>${esc(a.fullName)}</strong> · ${esc(a.phone)}
                    ${a.isDefault ? `<span class="badge-chip badge-brass" style="margin-left:4px;font-size:9.5px;padding:1px 6px;">Default</span>` : ""}
                    <span class="badge-chip badge-jade" style="margin-left:4px;font-size:9.5px;padding:1px 6px;">${esc(a.addressType || "Home")}</span>
                    <div style="color:var(--ink-soft);margin-top:2px;">${esc(a.houseLine)}${a.streetArea ? ", " + esc(a.streetArea) : ""}${a.landmark ? ", Near " + esc(a.landmark) : ""}</div>
                    <div style="color:var(--ink-muted);">${esc(a.city)}, ${esc(a.state)} — <strong>${esc(a.pincode)}</strong></div>
                  </div>
                </label>`
          )
          .join("")}
            <button type="button" class="btn btn-xs btn-outline" id="useNewAddrBtn" style="margin-top:0.25rem;">${selectedCheckoutAddressId ? "+ Deliver to a new address instead" : "✓ Entering a new address below"}</button>
          </div>`
        : "";

      body.innerHTML = `${stepsHtml}
        <div class="checkout-grid">
          <form id="chkAddressForm">
            ${savedHtml}
            <div class="form-grid">
              <div class="form-group">
                <label>Full Name *</label>
                <input name="name" class="input-clean" required value="${esc(checkoutDraft.name)}" placeholder="Full recipient name" />
              </div>
              <div class="form-group">
                <label>Mobile Number *</label>
                <input name="phone" class="input-clean" required pattern="[0-9+\\s-]{10,15}" value="${esc(checkoutDraft.phone)}" placeholder="+91 98XXXXXXXX" />
              </div>
              <div class="form-group full">
                <label>Email Address (for invoice &amp; updates) *</label>
                <input name="email" type="email" class="input-clean" required value="${esc(checkoutDraft.email)}" placeholder="you@example.com" />
              </div>
              <div class="form-group full">
                <label>House / Flat / Building / Street Address *</label>
                <input name="line1" class="input-clean" required value="${esc(checkoutDraft.line1)}" placeholder="e.g. 24, Heritage Apartments, MG Road" />
              </div>
              <div class="form-group full">
                <label>Area / Colony / Landmark</label>
                <input name="area" class="input-clean" value="${esc(checkoutDraft.area)}" placeholder="Near landmark or locality" />
              </div>
              <div class="form-group">
                <label>City / Town *</label>
                <input name="city" class="input-clean" required value="${esc(checkoutDraft.city)}" placeholder="e.g. Agra" />
              </div>
              <div class="form-group">
                <label>State *</label>
                <select name="state" class="select-clean" required>
                  ${window.INDIAN_STATES.map((st) => `<option ${checkoutDraft.state === st ? "selected" : ""}>${esc(st)}</option>`).join("")}
                </select>
              </div>
              <div class="form-group">
                <label>PIN Code (6 digits) *</label>
                <input name="pincode" class="input-clean" required pattern="[0-9]{6}" maxlength="6" value="${esc(checkoutDraft.pincode)}" placeholder="282001" />
              </div>
              <div class="form-group">
                <label>Address Type</label>
                <select name="type" class="select-clean">
                  ${["Home", "Office", "Wholesale / Shop"].map((tp) => `<option ${checkoutDraft.type === tp ? "selected" : ""}>${tp}</option>`).join("")}
                </select>
              </div>
              <div class="form-group full">
                <label>Delivery / Gift Instructions (optional)</label>
                <textarea name="notes" class="textarea-clean" style="min-height:68px;" placeholder="Preferred delivery time, gift note, or fragile handling instruction...">${esc(checkoutDraft.notes)}</textarea>
              </div>
              <div class="form-group full" style="flex-direction:row;align-items:center;gap:0.5rem;">
                <input type="checkbox" id="saveAddrChk" name="saveAddress" ${checkoutDraft.saveAddress ? "checked" : ""} />
                <label for="saveAddrChk" style="margin:0;font-weight:500;">Save this shipping address to My Account for faster future checkout</label>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;margin-top:1.1rem;">
              <button type="submit" class="btn btn-primary">Continue to Payment →</button>
            </div>
          </form>
          ${orderSummaryHtml}
        </div>`;

      $$('input[name="savedAddrPick"]', body).forEach((rad) => {
        rad.onchange = () => {
          const a = customerAddresses.find((x) => x.id === rad.value);
          if (a) {
            selectedCheckoutAddressId = a.id;
            Object.assign(checkoutDraft, {
              name: a.fullName,
              phone: a.phone,
              email: customerUser?.email || checkoutDraft.email,
              line1: a.houseLine,
              area: a.streetArea || "",
              city: a.city,
              state: a.state,
              pincode: a.pincode,
              landmark: a.landmark || "",
              type: a.addressType || "Home"
            });
            renderCheckout();
          }
        };
      });
      const newAddrBtn = $("#useNewAddrBtn", body);
      if (newAddrBtn) {
        newAddrBtn.onclick = () => {
          selectedCheckoutAddressId = "";
          Object.assign(checkoutDraft, {
            name: customerUser?.fullName || "",
            phone: customerUser?.phone || "",
            email: customerUser?.email || "",
            line1: "",
            area: "",
            city: "",
            state: "Uttar Pradesh",
            pincode: "",
            landmark: "",
            type: "Home",
            saveAddress: true
          });
          renderCheckout();
        };
      }

      $("#chkAddressForm").onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        Object.assign(checkoutDraft, {
          name: fd.get("name").trim(),
          phone: fd.get("phone").trim(),
          email: fd.get("email").trim(),
          line1: fd.get("line1").trim(),
          area: fd.get("area").trim(),
          city: fd.get("city").trim(),
          state: fd.get("state"),
          pincode: fd.get("pincode").trim(),
          type: fd.get("type"),
          notes: fd.get("notes").trim(),
          saveAddress: Boolean(fd.get("saveAddress"))
        });
        checkoutStep = 2;
        renderCheckout();
      };
    } else if (checkoutStep === 2) {
      const methods = [
        ...(state.settings.codEnabled !== false
          ? [{ id: "Cash on Delivery (COD)", desc: "Pay in cash or UPI right when your parcel arrives safely." }]
          : []),
        { id: "UPI / QR Instant", desc: "Pay via Google Pay, PhonePe, Paytm or BHIM UPI directly to Tajlink Handicraft." },
        { id: "Bank Transfer / NEFT", desc: "Ideal for wholesale & corporate bulk orders with GST invoice." }
      ];
      if (!methods.some((m) => m.id === checkoutDraft.paymentMethod)) {
        checkoutDraft.paymentMethod = methods[0].id;
      }
      body.innerHTML = `${stepsHtml}
        <div class="checkout-grid">
          <div>
            <div class="order-box" style="margin-bottom:1.1rem;font-size:13px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                <strong style="color:var(--jade);">Delivering to (${esc(checkoutDraft.type)})</strong>
                <button class="btn btn-xs btn-outline" id="editAddrBackBtn">Change</button>
              </div>
              <div><strong>${esc(checkoutDraft.name)}</strong> · ${esc(checkoutDraft.phone)}</div>
              <div style="color:var(--ink-soft);">${esc(checkoutDraft.line1)}${checkoutDraft.area ? ", " + esc(checkoutDraft.area) : ""}</div>
              <div style="color:var(--ink-soft);">${esc(checkoutDraft.city)}, ${esc(checkoutDraft.state)} — <strong>${esc(checkoutDraft.pincode)}</strong></div>
            </div>

            <h4 style="font-family:var(--font-display);font-size:22px;color:var(--jade);margin:0 0 0.7rem;">Choose Payment Method</h4>
            ${methods
          .map(
            (m) => `<label class="pay-option ${checkoutDraft.paymentMethod === m.id ? "selected" : ""}">
                  <input type="radio" name="payMethod" value="${esc(m.id)}" ${checkoutDraft.paymentMethod === m.id ? "checked" : ""} style="margin-top:3px;" />
                  <div>
                    <div style="font-weight:600;font-size:14px;color:var(--jade);">${esc(m.id)}</div>
                    <div style="font-size:12.5px;color:var(--ink-muted);">${esc(m.desc)}</div>
                  </div>
                </label>`
          )
          .join("")}

            ${checkoutDraft.paymentMethod === "UPI / QR Instant"
          ? (() => {
            const upiId = state.settings.upiId || "tajlinkhandicraft@okaxis";
            const upiQr = state.settings.upiQrImage || "";
            const upiNote = state.settings.upiNote || "Scan with Google Pay, PhonePe, Paytm or BHIM UPI.";
            const owner = state.settings.ownerName || "Arif";
            return `<div class="upi-preview" style="align-items:center;flex-wrap:wrap;">
                      <div style="width:${upiQr ? "148px" : "76px"};height:${upiQr ? "148px" : "76px"};background:#fff;border:1px solid var(--line-strong);border-radius:10px;display:grid;place-items:center;overflow:hidden;flex-shrink:0;">
                        ${upiQr
                ? `<img src="${esc(upiQr)}" alt="UPI Payment QR" style="width:100%;height:100%;object-fit:contain;" />`
                : `<span style="font-size:11px;font-weight:700;color:var(--jade);text-align:center;">UPI<br/>QR</span>`
              }
                      </div>
                      <div style="font-size:13px;flex:1;min-width:190px;">
                        <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                          <strong>UPI ID: ${esc(upiId)}</strong>
                          <button type="button" class="btn btn-xs btn-outline" id="copyUpiIdBtn" style="padding:2px 8px;font-size:11px;">Copy</button>
                        </div>
                        <div style="color:var(--ink-soft);margin-top:4px;">Payable: <strong>${formatMoney(totals.total)}</strong></div>
                        <div style="color:var(--ink-muted);font-size:12px;margin-top:3px;">${esc(upiNote)} Confirmation shared on WhatsApp by ${esc(owner)}.</div>
                      </div>
                    </div>`;
          })()
          : ""
        }

            <div style="display:flex;justify-content:space-between;gap:0.75rem;margin-top:1.1rem;flex-wrap:wrap;">
              <button class="btn btn-outline" id="chkBack1Btn">← Back to Address</button>
              <button class="btn btn-primary" id="placeOrderBtn">Place Order · ${formatMoney(totals.total)}</button>
            </div>
          </div>
          ${orderSummaryHtml}
        </div>`;

      $("#editAddrBackBtn").onclick = $("#chkBack1Btn").onclick = () => {
        checkoutStep = 1;
        renderCheckout();
      };
      $$('input[name="payMethod"]', body).forEach((r) => {
        r.onchange = () => {
          checkoutDraft.paymentMethod = r.value;
          renderCheckout();
        };
      });
      const copyUpi = $("#copyUpiIdBtn");
      if (copyUpi) {
        copyUpi.onclick = () => {
          const id = state.settings.upiId || "tajlinkhandicraft@okaxis";
          navigator.clipboard?.writeText(id).catch(() => { });
          toast(`Copied UPI ID: ${id}`);
        };
      }
      $("#placeOrderBtn").onclick = () => placeOrder(items, totals);
    }
  }

  async function placeOrder(items, totals) {
    let order = null;
    if (apiOnline) {
      const btn = $("#placeOrderBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Placing order...";
      }
      try {
        const res = await api("/api/orders", {
          method: "POST",
          body: {
            items: items.map((it) => ({ id: it.id, qty: it.qty })),
            addressId: selectedCheckoutAddressId || undefined,
            saveAddress: !selectedCheckoutAddressId && Boolean(checkoutDraft.saveAddress),
            customer: {
              name: checkoutDraft.name,
              phone: checkoutDraft.phone,
              email: checkoutDraft.email
            },
            address: {
              line1: checkoutDraft.line1,
              area: checkoutDraft.area,
              city: checkoutDraft.city,
              state: checkoutDraft.state,
              pincode: checkoutDraft.pincode,
              landmark: checkoutDraft.landmark || "",
              type: checkoutDraft.type,
              notes: checkoutDraft.notes
            },
            paymentMethod: checkoutDraft.paymentMethod,
            promoCode: state.promoApplied || ""
          }
        });
        order = res.order;
        if (customerUser && !selectedCheckoutAddressId && checkoutDraft.saveAddress) {
          api("/api/customer/addresses").then((r) => { customerAddresses = r.addresses || []; }).catch(() => {});
        }
        // Decrement local product stock snapshot to match DB immediately
        order.items.forEach((it) => {
          const p = state.products.find((x) => x.id === it.id);
          if (p) p.stock = Math.max(0, (Number(p.stock) || 0) - it.qty);
        });
      } catch (err) {
        toast(err.message);
        if (btn) {
          btn.disabled = false;
          btn.textContent = `Place Order · ${formatMoney(totals.total)}`;
        }
        return;
      }
    } else {
      const d = new Date();
      const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
      const alpha = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
      const randBytes = new Uint8Array(6);
      (window.crypto || { getRandomValues: (a) => a.forEach((_, i) => (a[i] = Math.floor(Math.random() * 256))) }).getRandomValues(randBytes);
      const suffix = Array.from(randBytes, (b) => alpha[b % alpha.length]).join("");
      const orderId = `TLH-${ymd}-${suffix}`;
      const enrichedItems = items.map((it) => {
        const p = state.products.find((x) => x.id === it.id);
        if (p) p.stock = Math.max(0, (Number(p.stock) || 0) - it.qty);
        return {
          id: it.id,
          name: p ? p.name : "Product",
          price: p ? Number(p.price) : 0,
          qty: it.qty,
          image: p ? p.image : ""
        };
      });

      order = {
        id: orderId,
        date: new Date().toISOString(),
        customer: {
          name: checkoutDraft.name,
          phone: checkoutDraft.phone,
          email: checkoutDraft.email
        },
        address: {
          line1: checkoutDraft.line1,
          area: checkoutDraft.area,
          city: checkoutDraft.city,
          state: checkoutDraft.state,
          pincode: checkoutDraft.pincode,
          type: checkoutDraft.type,
          notes: checkoutDraft.notes
        },
        paymentMethod: checkoutDraft.paymentMethod,
        paymentStatus: "Pending",
        status: "Placed",
        courier: "",
        trackingNumber: "",
        items: enrichedItems,
        subtotal: totals.subtotal,
        discount: totals.discount,
        shipping: totals.shipping,
        total: totals.total
      };
    }

    state.orders.unshift(order);

    if (checkoutDraft.saveAddress) {
      const dup = state.savedAddresses.findIndex(
        (a) => a.line1 === checkoutDraft.line1 && a.pincode === checkoutDraft.pincode
      );
      const addrObj = {
        name: checkoutDraft.name,
        phone: checkoutDraft.phone,
        email: checkoutDraft.email,
        line1: checkoutDraft.line1,
        area: checkoutDraft.area,
        city: checkoutDraft.city,
        state: checkoutDraft.state,
        pincode: checkoutDraft.pincode,
        type: checkoutDraft.type
      };
      if (dup >= 0) state.savedAddresses.splice(dup, 1);
      state.savedAddresses.unshift(addrObj);
    }

    if (!directBuyItem) {
      state.cart = [];
      state.promoApplied = "";
    }
    directBuyItem = null;
    saveState();
    renderBadges();
    renderProducts();

    checkoutStep = 3;
    const waText = encodeURIComponent(
      `New Order ${order.id} on ${state.settings.businessName}\nName: ${order.customer.name}\nTotal: ₹${order.total}\nAddress: ${order.address.line1}, ${order.address.city} - ${order.address.pincode}`
    );
    $("#checkoutBody").innerHTML = `
      <div class="checkout-steps">
        <div class="chk-step done">1. Delivery Address</div>
        <div class="chk-step done">2. Payment Method</div>
        <div class="chk-step active">3. Order Confirmed</div>
      </div>
      <div style="text-align:center;padding:1.2rem 0.5rem;">
        <div style="width:64px;height:64px;border-radius:50%;background:var(--ok-soft);color:var(--ok);display:grid;place-items:center;margin:0 auto 0.9rem;font-size:30px;">✓</div>
        <h2 style="font-family:var(--font-display);font-size:34px;color:var(--jade);margin:0;">Thank You, ${esc(order.customer.name)}!</h2>
        <p style="color:var(--ink-soft);margin:0.4rem 0 1.2rem;">
          Your order <strong>${esc(order.id)}</strong> has been received by ${esc(state.settings.businessName)}, Agra.
        </p>
        <div class="order-box" style="text-align:left;max-width:560px;margin:0 auto 1.3rem;">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.5rem;">
            <span class="badge-chip badge-ok">Order ID: ${esc(order.id)}</span>
            <span class="badge-chip badge-brass">${esc(order.paymentMethod)}</span>
          </div>
          <div style="font-size:13.5px;margin-top:0.6rem;"><strong>Shipping Address:</strong><br/>
            ${esc(order.address.line1)}${order.address.area ? ", " + esc(order.address.area) : ""}<br/>
            ${esc(order.address.city)}, ${esc(order.address.state)} — <strong>${esc(order.address.pincode)}</strong>
          </div>
          <div style="font-size:13.5px;margin-top:0.6rem;"><strong>Total Amount:</strong> ${formatMoney(order.total)}</div>
        </div>
        <div style="display:flex;gap:0.6rem;justify-content:center;flex-wrap:wrap;">
          <a class="btn btn-primary" href="/account?tab=orders">Track in My Orders</a>
          <button class="btn btn-outline" id="viewReceiptBtn">View / Print Invoice</button>
          <a class="btn btn-brass" href="https://wa.me/${esc(state.settings.whatsapp.replace(/\D/g, ""))}?text=${waText}" target="_blank" rel="noopener">Confirm on WhatsApp</a>
        </div>
      </div>
    `;
    $("#viewReceiptBtn").onclick = () => {
      closeModal("checkoutOverlay");
      openInvoice(order.id);
    };
    toast(`Order ${order.id} placed successfully!`);
  }

  /* ---------- Printable Invoice ---------- */
  function openInvoice(orderId) {
    const o = state.orders.find((x) => x.id === orderId);
    if (!o) return;
    const s = state.settings;
    $("#invoiceBody").innerHTML = `
      <div class="invoice-card" id="invoicePrintable">
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;border-bottom:2px solid var(--jade);padding-bottom:0.9rem;margin-bottom:1rem;">
          <div>
            <h2 style="font-family:var(--font-display);font-size:30px;color:var(--jade);margin:0;">${esc(s.businessName)}</h2>
            <div style="font-size:12px;color:var(--ink-muted);">${esc(s.address)}</div>
            <div style="font-size:12px;color:var(--ink-muted);">${esc(s.gstStatus)}: ${esc(s.gstNumber)} · ${esc(s.phone)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:var(--ink-muted);">Tax Invoice</div>
            <div style="font-weight:700;font-size:16px;color:var(--jade);">${esc(o.id)}</div>
            <div style="font-size:12px;color:var(--ink-muted);">${new Date(o.date).toLocaleDateString("en-IN")}</div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;font-size:13px;margin-bottom:1rem;">
          <div>
            <strong style="color:var(--jade);">Bill &amp; Ship To:</strong><br/>
            ${esc(o.customer.name)}<br/>
            ${esc(o.address.line1)}${o.address.area ? ", " + esc(o.address.area) : ""}<br/>
            ${esc(o.address.city)}, ${esc(o.address.state)} - ${esc(o.address.pincode)}<br/>
            Phone: ${esc(o.customer.phone)} · ${esc(o.customer.email)}
          </div>
          <div style="text-align:right;">
            <strong style="color:var(--jade);">Payment &amp; Status:</strong><br/>
            ${esc(o.paymentMethod)} (${esc(o.paymentStatus || "Pending")})<br/>
            Order Status: <strong>${esc(o.status)}</strong>
            ${o.trackingNumber ? `<div style="margin-top:4px;font-size:12px;color:var(--jade);">Tracking: ${esc(o.courier || "Courier")} · <strong>${esc(o.trackingNumber)}</strong></div>` : ""}
            ${o.address.notes ? `<div style="margin-top:4px;font-size:12px;color:var(--ink-muted);">Note: ${esc(o.address.notes)}</div>` : ""}
          </div>
        </div>
        <table class="admin-table" style="margin-bottom:1rem;">
          <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th style="text-align:right;">Amount</th></tr></thead>
          <tbody>
            ${o.items
        .map(
          (i) => `<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td>₹${i.price}</td><td style="text-align:right;">₹${(i.price * i.qty).toLocaleString("en-IN")}</td></tr>`
        )
        .join("")}
          </tbody>
        </table>
        <div style="max-width:260px;margin-left:auto;font-size:13px;">
          <div class="summary-row"><span>Subtotal</span><span>₹${o.subtotal.toLocaleString("en-IN")}</span></div>
          ${o.discount ? `<div class="summary-row"><span>Discount</span><span>− ₹${o.discount.toLocaleString("en-IN")}</span></div>` : ""}
          <div class="summary-row"><span>Shipping</span><span>${o.shipping ? "₹" + o.shipping : "FREE"}</span></div>
          <div class="summary-row total"><span>Grand Total</span><span>₹${o.total.toLocaleString("en-IN")}</span></div>
        </div>
      </div>
    `;
    openModal("invoiceOverlay");
  }

  /* ---------- Support / Feedback / Complaint / Quote / Contact Hub ---------- */
  function renderSupportTab() {
    $$("#supportTabs .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeSupportTab));
    const body = $("#supportTabBody");
    const orderOpts = state.orders
      .map((o) => `<option value="${esc(o.id)}">${esc(o.id)} — ₹${o.total} (${esc(o.status)})</option>`)
      .join("");

    if (activeSupportTab === "feedback") {
      body.innerHTML = `<form id="supportForm" class="form-grid">
        <div class="form-group full">
          <label>Overall Experience Rating</label>
          <div class="star-picker" id="fbStarPicker">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" class="active">★</button>`).join("")}</div>
          <input type="hidden" name="rating" value="5" />
        </div>
        <div class="form-group"><label>Full Name *</label><input name="name" class="input-clean" required placeholder="Your name" /></div>
        <div class="form-group"><label>Email *</label><input type="email" name="email" class="input-clean" required placeholder="you@example.com" /></div>
        <div class="form-group full"><label>Topic / Headline *</label><input name="subject" class="input-clean" required placeholder="Product quality, website experience, delivery..." /></div>
        <div class="form-group full"><label>Your Feedback *</label><textarea name="message" class="textarea-clean" required placeholder="Tell us what you loved or how we can improve..."></textarea></div>
        <div class="form-group full"><button type="submit" class="btn btn-primary">Submit Feedback</button></div>
      </form>`;
      bindStarPicker($("#fbStarPicker"), $('input[name="rating"]', body));
    } else if (activeSupportTab === "complaint") {
      body.innerHTML = `<form id="supportForm" class="form-grid">
        <div class="form-group"><label>Full Name *</label><input name="name" class="input-clean" required /></div>
        <div class="form-group"><label>Phone / WhatsApp *</label><input name="phone" class="input-clean" required /></div>
        <div class="form-group"><label>Email *</label><input type="email" name="email" class="input-clean" required /></div>
        <div class="form-group"><label>Related Order (optional)</label><select name="orderId" class="select-clean"><option value="">— Select order —</option>${orderOpts}</select></div>
        <div class="form-group full"><label>Complaint Category *</label>
          <select name="subject" class="select-clean" required>
            <option>Damaged / Chipped in Transit</option>
            <option>Wrong Item or Size Received</option>
            <option>Delayed Delivery</option>
            <option>Billing / Price Discrepancy</option>
            <option>Other Issue</option>
          </select>
        </div>
        <div class="form-group full"><label>Describe the Issue *</label><textarea name="message" class="textarea-clean" required placeholder="Share details so Arif and our team can resolve this quickly (typically within 24 hrs)..."></textarea></div>
        <div class="form-group full"><button type="submit" class="btn btn-danger" style="background:var(--carnelian);color:#fff;">Submit Complaint Ticket</button></div>
      </form>`;
    } else if (activeSupportTab === "quote") {
      body.innerHTML = `<form id="supportForm" class="form-grid">
        <div class="form-group"><label>Your Name / Company *</label><input name="name" class="input-clean" required /></div>
        <div class="form-group"><label>Phone / WhatsApp *</label><input name="phone" class="input-clean" required /></div>
        <div class="form-group"><label>Email *</label><input type="email" name="email" class="input-clean" required /></div>
        <div class="form-group"><label>Product of Interest *</label>
          <select name="subject" class="select-clean" required>
            ${state.products.map((p) => `<option>${esc(p.name)}</option>`).join("")}
            <option>Custom Marble Order / Export</option>
          </select>
        </div>
        <div class="form-group full"><label>Quantity, City &amp; Custom Requirements *</label><textarea name="message" class="textarea-clean" required placeholder="Example: 50 Table Watches with custom gift boxes delivered to Mumbai..."></textarea></div>
        <div class="form-group full"><button type="submit" class="btn btn-brass">Request Best Quote</button></div>
      </form>`;
    } else {
      body.innerHTML = `<form id="supportForm" class="form-grid">
        <div class="form-group"><label>Your Name *</label><input name="name" class="input-clean" required /></div>
        <div class="form-group"><label>Phone</label><input name="phone" class="input-clean" /></div>
        <div class="form-group full"><label>Email *</label><input type="email" name="email" class="input-clean" required /></div>
        <div class="form-group full"><label>Subject *</label><input name="subject" class="input-clean" required placeholder="How can we help you?" /></div>
        <div class="form-group full"><label>Message *</label><textarea name="message" class="textarea-clean" required></textarea></div>
        <div class="form-group full"><button type="submit" class="btn btn-primary">Send Message to Arif</button></div>
      </form>`;
    }

    $("#supportForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        type: activeSupportTab,
        name: fd.get("name").trim(),
        email: fd.get("email").trim(),
        phone: (fd.get("phone") || "").trim(),
        rating: fd.get("rating") ? Number(fd.get("rating")) : null,
        subject: fd.get("subject").trim(),
        message: fd.get("message").trim(),
        orderId: (fd.get("orderId") || "").trim()
      };
      let ticket = null;
      if (apiOnline) {
        try {
          const res = await api("/api/tickets", { method: "POST", body: payload });
          ticket = res.ticket;
        } catch (err) {
          toast(err.message);
          return;
        }
      } else {
        const prefixMap = { feedback: "FBK", complaint: "CMP", quote: "QTE", contact: "MSG" };
        ticket = {
          id: `${prefixMap[activeSupportTab]}-${Math.floor(1000 + Math.random() * 9000)}`,
          ...payload,
          status: "Open",
          date: new Date().toISOString().slice(0, 10)
        };
      }
      state.tickets.unshift(ticket);
      saveState();
      e.target.reset();
      $("#trackTicketInput").value = ticket.id;
      $("#trackTicketResult").innerHTML = `<span class="badge-chip badge-ok">Submitted! Ticket ID: ${esc(ticket.id)}</span>`;
      toast(`Ticket ${ticket.id} submitted. We will respond shortly.`);
    };
  }

  /* ---------- Account Drawer ---------- */
  function openAccountDrawer() {
    renderAccountDrawer();
    openModal("accountOverlay");
  }

  function renderAccountDrawer() {
    $("#accountBody").innerHTML = `
      <div class="order-box" style="display:flex;align-items:center;gap:0.9rem;margin-bottom:1.1rem;">
        <div style="width:46px;height:46px;border-radius:50%;background:var(--jade);color:var(--brass-light);display:grid;place-items:center;font-weight:700;font-size:18px;">
          ${state.savedAddresses[0] ? esc(state.savedAddresses[0].name.charAt(0).toUpperCase()) : "G"}
        </div>
        <div style="flex:1;">
          <div style="font-weight:700;color:var(--jade);">${state.savedAddresses[0] ? esc(state.savedAddresses[0].name) : "Welcome, Guest"}</div>
          <div style="font-size:12px;color:var(--ink-muted);">${state.orders.length} order(s) · ${state.savedAddresses.length} saved address(es)</div>
        </div>
        <button class="btn btn-xs btn-brass" id="accOpenOwnerBtn">Owner Studio</button>
      </div>

      <div class="tabs">
        <button class="tab-btn ${activeAccountTab === "orders" ? "active" : ""}" data-acctab="orders">My Orders (${state.orders.length})</button>
        <button class="tab-btn ${activeAccountTab === "addresses" ? "active" : ""}" data-acctab="addresses">Addresses (${state.savedAddresses.length})</button>
        <button class="tab-btn ${activeAccountTab === "tickets" ? "active" : ""}" data-acctab="tickets">My Tickets (${state.tickets.length})</button>
      </div>
      <div id="accountTabContent"></div>
    `;

    $("#accOpenOwnerBtn").onclick = () => {
      closeModal("accountOverlay");
      requestOwnerAccess();
    };
    $$("[data-acctab]", $("#accountBody")).forEach((b) => {
      b.onclick = () => {
        activeAccountTab = b.dataset.acctab;
        renderAccountDrawer();
      };
    });

    const content = $("#accountTabContent");
    if (activeAccountTab === "orders") {
      content.innerHTML = state.orders.length
        ? state.orders
          .map(
            (o) => `<div class="order-box" style="margin-bottom:0.85rem;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:6px;flex-wrap:wrap;">
                  <strong style="color:var(--jade);">${esc(o.id)}</strong>
                  <div style="display:flex;gap:0.35rem;">
                    <span class="badge-chip ${o.status === "Delivered" ? "badge-ok" : o.status === "Cancelled" || o.status === "Refunded" ? "badge-danger" : o.status === "Packed" ? "badge-warn" : "badge-jade"}">${esc(o.status)}</span>
                    <span class="badge-chip ${o.paymentStatus === "Paid" ? "badge-ok" : o.paymentStatus === "Refunded" || o.paymentStatus === "Failed" ? "badge-danger" : "badge-warn"}">Pay: ${esc(o.paymentStatus || "Pending")}</span>
                  </div>
                </div>
                <div style="font-size:12px;color:var(--ink-muted);margin-bottom:6px;">${new Date(o.date).toLocaleDateString("en-IN")} · ${esc(o.paymentMethod)}</div>
                <div style="font-size:13px;margin-bottom:6px;">${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join(", ")}</div>
                <div style="font-size:12px;color:var(--ink-soft);margin-bottom:6px;">Ship to: ${esc(o.address.line1)}, ${esc(o.address.city)} - ${esc(o.address.pincode)}</div>
                ${o.trackingNumber ? `<div style="font-size:12px;color:var(--jade);background:var(--jade-soft);padding:5px 9px;border-radius:7px;margin-bottom:8px;">🚚 ${esc(o.courier || "Courier")} · Tracking: <strong>${esc(o.trackingNumber)}</strong></div>` : ""}
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong>${formatMoney(o.total)}</strong>
                  <button class="btn btn-xs btn-outline" data-open-invoice="${esc(o.id)}">Invoice</button>
                </div>
              </div>`
          )
          .join("")
        : `<div class="empty-state"><h4>No orders yet</h4><p>Once you purchase a product, track it and download invoices here.</p></div>`;
    } else if (activeAccountTab === "addresses") {
      content.innerHTML = state.savedAddresses.length
        ? state.savedAddresses
          .map(
            (a, i) => `<div class="order-box" style="margin-bottom:0.75rem;font-size:13px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span class="badge-chip badge-jade">${esc(a.type)}</span>
                  <button class="btn btn-xs btn-danger" data-del-addr="${i}">Delete</button>
                </div>
                <div style="margin-top:6px;"><strong>${esc(a.name)}</strong> · ${esc(a.phone)}</div>
                <div>${esc(a.line1)}${a.area ? ", " + esc(a.area) : ""}</div>
                <div>${esc(a.city)}, ${esc(a.state)} — <strong>${esc(a.pincode)}</strong></div>
              </div>`
          )
          .join("")
        : `<div class="empty-state"><h4>No saved addresses</h4><p>Addresses submitted during checkout are saved automatically here.</p></div>`;
      $$("[data-del-addr]", content).forEach((b) => {
        b.onclick = () => {
          state.savedAddresses.splice(Number(b.dataset.delAddr), 1);
          saveState();
          renderAccountDrawer();
          toast("Address removed.");
        };
      });
    } else {
      content.innerHTML = state.tickets.length
        ? state.tickets
          .map(
            (t) => `<div class="order-box" style="margin-bottom:0.75rem;font-size:13px;">
                <div style="display:flex;justify-content:space-between;gap:0.5rem;">
                  <strong>${esc(t.id)} · ${esc(t.type.toUpperCase())}</strong>
                  <span class="badge-chip ${t.status === "Resolved" ? "badge-ok" : "badge-warn"}">${esc(t.status)}</span>
                </div>
                <div style="font-weight:600;margin-top:4px;color:var(--jade);">${esc(t.subject)}</div>
                <div style="color:var(--ink-soft);font-size:12.5px;margin-top:2px;">${esc(t.message)}</div>
              </div>`
          )
          .join("")
        : `<div class="empty-state"><h4>No submitted tickets</h4><p>Your feedback, complaints, and custom quotes appear here.</p></div>`;
    }
  }

  /* ---------- Owner Studio (Admin Dashboard) ---------- */
  function requestOwnerAccess() {
    if (isOwnerMode) {
      openOwnerStudio();
      return;
    }
    $("#ownerPinInput").value = "";
    $("#ownerPinError").textContent = "";
    openModal("ownerPinOverlay");
    setTimeout(() => $("#ownerPinInput").focus(), 100);
  }

  async function openOwnerStudio(tab) {
    if (tab) activeStudioTab = tab;
    if (apiOnline && ownerToken) {
      try {
        const dash = await api("/api/admin/dashboard");
        state.settings = dash.settings;
        state.categories = ensureAllCategory(dash.categories);
        state.products = dash.products;
        state.reviews = dash.reviews;
        state.orders = dash.orders;
        state.tickets = dash.tickets;
        serverInfo = dash.server || null;
      } catch (err) {
        toast(err.message);
        if (err.status === 401) {
          requestOwnerAccess();
          return;
        }
      }
    }
    renderOwnerStudio();
    openModal("ownerStudioOverlay");
  }

  function renderOwnerStudio() {
    const revTotal = state.orders.reduce((s, o) => s + Number(o.total || 0), 0);
    const openTickets = state.tickets.filter((t) => t.status !== "Resolved").length;
    const statusStrip = apiOnline && serverInfo
      ? `<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;padding:8px 12px;border-radius:10px;background:var(--ok-soft);color:var(--ok);font-size:12px;font-weight:600;margin-bottom:1rem;">
           <span>● Live Backend Connected · ${esc(serverInfo.engine)}</span>
           <span>Uptime: ${serverInfo.uptimeSeconds}s · RAM: ${serverInfo.memoryRssMb} MB · Cache Hits: ${serverInfo.cacheHits}</span>
         </div>`
      : `<div style="padding:8px 12px;border-radius:10px;background:var(--warn-soft);color:var(--warn);font-size:12px;font-weight:600;margin-bottom:1rem;">
           Offline Browser Storage Mode — start <code>node server.js</code> for live SQLite backend persistence.
         </div>`;

    $("#ownerStudioBody").innerHTML = `
      ${statusStrip}
      <div class="kpi-grid">
        <div class="kpi-card"><small>Total Products</small><strong>${state.products.length}</strong></div>
        <div class="kpi-card"><small>Orders Received</small><strong>${state.orders.length}</strong></div>
        <div class="kpi-card"><small>Order Revenue</small><strong>₹${revTotal.toLocaleString("en-IN")}</strong></div>
        <div class="kpi-card"><small>Open Tickets / Reviews</small><strong>${openTickets} / ${state.reviews.length}</strong></div>
      </div>

      <div class="tabs">
        <button class="tab-btn ${activeStudioTab === "products" ? "active" : ""}" data-sttab="products">Products &amp; Price Editor</button>
        <button class="tab-btn ${activeStudioTab === "categories" ? "active" : ""}" data-sttab="categories">Categories (${getEditableCategories().length})</button>
        <button class="tab-btn ${activeStudioTab === "orders" ? "active" : ""}" data-sttab="orders">Orders &amp; Addresses (${state.orders.length})</button>
        <button class="tab-btn ${activeStudioTab === "reviews" ? "active" : ""}" data-sttab="reviews">Reviews (${state.reviews.length})</button>
        <button class="tab-btn ${activeStudioTab === "tickets" ? "active" : ""}" data-sttab="tickets">Feedback &amp; Complaints (${state.tickets.length})</button>
        <button class="tab-btn ${activeStudioTab === "settings" ? "active" : ""}" data-sttab="settings">Store &amp; Social Settings</button>
      </div>
      <div id="studioTabContent"></div>
    `;

    $$("[data-sttab]", $("#ownerStudioBody")).forEach((b) => {
      b.onclick = () => {
        activeStudioTab = b.dataset.sttab;
        renderOwnerStudio();
      };
    });

    const box = $("#studioTabContent");

    if (activeStudioTab === "products") {
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.9rem;">
          <p style="margin:0;font-size:13px;color:var(--ink-muted);">Edit any price or stock value directly below — changes update the live store immediately.</p>
          <button class="btn btn-sm btn-primary" id="studioAddInsideBtn">+ List New Product with Image</button>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr><th>Product</th><th>Category</th><th>Price (₹)</th><th>MRP (₹)</th><th>Stock</th><th>MOQ</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${state.products
          .map(
            (p) => `<tr>
                    <td>
                      <div class="admin-prod-cell">
                        <img src="${esc(p.image)}" alt="" onerror="this.src='assets/images/placeholder-marble.svg'" />
                        <div>
                          <div style="font-weight:600;color:var(--jade);">${esc(p.name)}</div>
                          <div style="font-size:11.5px;color:var(--ink-muted);">per ${esc(p.unit || "Piece")} · ${esc(p.sku || "")}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <select class="select-clean" style="padding:5px 7px;font-size:12px;max-width:155px;" data-st-cat="${esc(p.id)}">
                        ${getEditableCategories()
                .map((c) => `<option value="${esc(c.id)}" ${p.category === c.id ? "selected" : ""}>${esc(c.label)}</option>`)
                .join("")}
                      </select>
                    </td>
                    <td><input type="number" min="1" class="price-edit-input" value="${esc(p.price)}" data-st-price="${esc(p.id)}" /></td>
                    <td><input type="number" min="0" class="price-edit-input" value="${esc(p.mrp || 0)}" data-st-mrp="${esc(p.id)}" /></td>
                    <td><input type="number" min="0" class="price-edit-input" style="width:66px;" value="${esc(p.stock)}" data-st-stock="${esc(p.id)}" /></td>
                    <td><input type="number" min="1" class="price-edit-input" style="width:60px;" value="${esc(p.moq || 1)}" data-st-moq="${esc(p.id)}" /></td>
                    <td>
                      <div style="display:flex;gap:0.35rem;">
                        <button class="btn btn-xs btn-primary" data-st-save="${esc(p.id)}">Save</button>
                        <button class="btn btn-xs btn-outline" data-edit-prod="${esc(p.id)}">Edit</button>
                        <button class="btn btn-xs btn-danger" data-st-del="${esc(p.id)}">Del</button>
                      </div>
                    </td>
                  </tr>`
          )
          .join("")}
            </tbody>
          </table>
        </div>
      `;
      $("#studioAddInsideBtn").onclick = () => openProductEditor(null);
      $$("[data-st-save]", box).forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.dataset.stSave;
          const p = state.products.find((x) => x.id === id);
          if (!p) return;
          const newCat = $(`[data-st-cat="${id}"]`, box).value;
          const newPrice = Number($(`[data-st-price="${id}"]`, box).value);
          const newMrp = Number($(`[data-st-mrp="${id}"]`, box).value);
          const newStock = Number($(`[data-st-stock="${id}"]`, box).value);
          const newMoq = Number($(`[data-st-moq="${id}"]`, box).value);
          if (apiOnline && ownerToken) {
            try {
              const res = await api(`/api/admin/products/${encodeURIComponent(id)}/quick`, {
                method: "PATCH",
                body: { category: newCat, price: newPrice, mrp: newMrp, stock: newStock, moq: newMoq }
              });
              Object.assign(p, res.product);
            } catch (err) {
              toast(err.message);
              return;
            }
          } else {
            if (newCat) p.category = newCat;
            if (newPrice > 0) p.price = newPrice;
            p.mrp = newMrp >= 0 ? newMrp : 0;
            p.stock = Math.max(0, newStock);
            p.moq = Math.max(1, newMoq);
            saveState();
          }
          renderProducts();
          toast(`Updated ${p.name} → ₹${p.price}`);
        };
      });
      $$("[data-st-del]", box).forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.dataset.stDel;
          const p = state.products.find((x) => x.id === id);
          if (!p) return;
          if (!confirm(`Delete "${p.name}" from Tajlink Handicraft?`)) return;
          if (apiOnline && ownerToken) {
            try {
              await api(`/api/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" });
            } catch (err) {
              toast(err.message);
              return;
            }
          }
          state.products = state.products.filter((x) => x.id !== id);
          state.cart = state.cart.filter((x) => x.id !== id);
          saveState();
          renderProducts();
          renderBadges();
          renderOwnerStudio();
          toast(`Deleted ${p.name}.`);
        };
      });
    } else if (activeStudioTab === "categories") {
      const editableCats = getEditableCategories();
      box.innerHTML = `
        <form id="addCategoryForm" class="cat-add-bar">
          <div style="flex:1;min-width:220px;">
            <input type="text" id="newCatNameInput" class="input-clean" style="width:100%;" placeholder="Enter new category name (e.g. Wall Plates, Corporate Gifts, Brass Inlay)..." required />
          </div>
          <button type="submit" class="btn btn-sm btn-primary">+ Add New Category</button>
        </form>
        <p style="margin:0 0 0.85rem;font-size:13px;color:var(--ink-muted);">
          Rename categories, reorder how they appear in the storefront filter bar, or delete unused categories. Changes sync live across your storefront, footer, and product forms.
        </p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr><th>Order</th><th>Category Name</th><th>Slug ID</th><th>Products</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${state.categories
          .map((c, idx) => {
            const isAll = c.id === "all";
            const count = isAll
              ? state.products.length
              : state.products.filter((p) => p.category === c.id).length;
            return `<tr>
                    <td>
                      ${isAll
                ? `<span class="badge-chip badge-brass">Pinned</span>`
                : `<div style="display:flex;gap:4px;">
                              <button class="cat-move-btn" type="button" data-cat-move="${esc(c.id)}" data-dir="-1" ${idx <= 1 ? "disabled" : ""} title="Move Up">↑</button>
                              <button class="cat-move-btn" type="button" data-cat-move="${esc(c.id)}" data-dir="1" ${idx >= state.categories.length - 1 ? "disabled" : ""} title="Move Down">↓</button>
                            </div>`
              }
                    </td>
                    <td>
                      <input type="text" class="input-clean" style="padding:6px 10px;width:100%;max-width:280px;" value="${esc(c.label)}" data-cat-label="${esc(c.id)}" aria-label="Category name for ${esc(c.label)}" />
                    </td>
                    <td><code style="font-size:12px;background:var(--bg-warm);padding:3px 7px;border-radius:6px;">${esc(c.id)}</code></td>
                    <td><span class="badge-chip badge-jade">${count} item${count === 1 ? "" : "s"}</span></td>
                    <td>
                      <div style="display:flex;gap:0.35rem;">
                        <button class="btn btn-xs btn-primary" type="button" data-cat-save="${esc(c.id)}">Save Name</button>
                        ${isAll
                ? ""
                : `<button class="btn btn-xs btn-danger" type="button" data-cat-del="${esc(c.id)}" ${editableCats.length <= 1 ? "disabled" : ""}>Delete</button>`
              }
                      </div>
                    </td>
                  </tr>`;
          })
          .join("")}
            </tbody>
          </table>
        </div>
      `;

      $("#addCategoryForm").onsubmit = async (e) => {
        e.preventDefault();
        const input = $("#newCatNameInput");
        const added = await addNewCategory(input.value);
        if (added) {
          input.value = "";
          renderOwnerStudio();
        }
      };
      $$("[data-cat-save]", box).forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.dataset.catSave;
          const val = $(`[data-cat-label="${id}"]`, box).value;
          if (await renameCategory(id, val)) renderOwnerStudio();
        };
      });
      $$("[data-cat-move]", box).forEach((btn) => {
        btn.onclick = () => moveCategory(btn.dataset.catMove, Number(btn.dataset.dir));
      });
      $$("[data-cat-del]", box).forEach((btn) => {
        btn.onclick = () => deleteCategory(btn.dataset.catDel);
      });
    } else if (activeStudioTab === "orders") {
      box.innerHTML = state.orders.length
        ? state.orders
          .map(
            (o) => `<div class="order-box" style="margin-bottom:0.85rem;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.6rem;">
                  <div>
                    <strong style="color:var(--jade);font-size:15px;">${esc(o.id)}</strong>
                    <span style="font-size:12px;color:var(--ink-muted);margin-left:0.5rem;">${new Date(o.date).toLocaleString("en-IN")}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                    <select class="select-clean" style="padding:5px 8px;font-size:12px;" data-order-status="${esc(o.id)}" title="Order Status">
                      ${["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded"]
                .map((st) => `<option ${o.status === st ? "selected" : ""}>${st}</option>`)
                .join("")}
                    </select>
                    <select class="select-clean" style="padding:5px 8px;font-size:12px;" data-order-pay="${esc(o.id)}" title="Payment Status">
                      ${["Pending", "Paid", "Failed", "Refunded"]
                .map((ps) => `<option ${(o.paymentStatus || "Pending") === ps ? "selected" : ""}>Pay: ${ps}</option>`)
                .join("")}
                    </select>
                    <button class="btn btn-xs btn-outline" data-open-invoice="${esc(o.id)}">Invoice</button>
                  </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.9rem;margin-top:0.75rem;font-size:13px;">
                  <div>
                    <strong>Customer &amp; Shipping Address:</strong><br/>
                    ${esc(o.customer.name)} · ${esc(o.customer.phone)}<br/>
                    ${esc(o.customer.email)}<br/>
                    ${esc(o.address.line1)}${o.address.area ? ", " + esc(o.address.area) : ""}, ${esc(o.address.city)}, ${esc(o.address.state)} — <strong>${esc(o.address.pincode)}</strong> (${esc(o.address.type)})
                    ${o.address.notes ? `<div style="color:var(--warn);font-size:12px;">Note: ${esc(o.address.notes)}</div>` : ""}
                  </div>
                  <div>
                    <strong>Items (${esc(o.paymentMethod)}):</strong><br/>
                    ${o.items.map((i) => `${esc(i.name)} × ${i.qty} (₹${i.price * i.qty})`).join("<br/>")}
                    <div style="margin-top:6px;font-weight:700;color:var(--jade);">Total: ₹${o.total.toLocaleString("en-IN")}</div>
                  </div>
                </div>
                <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;margin-top:0.7rem;padding-top:0.65rem;border-top:1px dashed var(--line);">
                  <input class="input-clean" style="padding:6px 9px;font-size:12px;width:160px;" data-order-courier="${esc(o.id)}" value="${esc(o.courier || "")}" placeholder="Courier (e.g. Delhivery)" />
                  <input class="input-clean" style="padding:6px 9px;font-size:12px;flex:1;min-width:150px;" data-order-track="${esc(o.id)}" value="${esc(o.trackingNumber || "")}" placeholder="Tracking number..." />
                  <button class="btn btn-xs btn-primary" data-order-save="${esc(o.id)}">Save Order</button>
                </div>
              </div>`
          )
          .join("")
        : `<div class="empty-state"><h4>No orders yet</h4></div>`;

      $$("[data-order-save]", box).forEach((btn) => {
        btn.onclick = async () => {
          const oid = btn.dataset.orderSave;
          const o = state.orders.find((x) => x.id === oid);
          if (!o) return;
          const status = $(`[data-order-status="${oid}"]`, box).value;
          const paymentStatus = $(`[data-order-pay="${oid}"]`, box).value.replace(/^Pay:\s*/, "");
          const courier = $(`[data-order-courier="${oid}"]`, box).value.trim();
          const trackingNumber = $(`[data-order-track="${oid}"]`, box).value.trim();
          if (apiOnline && ownerToken) {
            try {
              const res = await api(`/api/admin/orders/${encodeURIComponent(oid)}`, {
                method: "PATCH",
                body: { status, paymentStatus, courier, trackingNumber }
              });
              Object.assign(o, res.order);
            } catch (err) {
              toast(err.message);
              return;
            }
          } else {
            Object.assign(o, { status, paymentStatus, courier, trackingNumber });
            saveState();
          }
          toast(`Order ${o.id} saved (${status} · ${paymentStatus})`);
        };
      });
    } else if (activeStudioTab === "reviews") {
      box.innerHTML = state.reviews
        .map((r) => {
          const prod = state.products.find((p) => p.id === r.productId);
          return `<div class="order-box" style="margin-bottom:0.75rem;font-size:13px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
              <div><span class="stars-row">${starsStr(r.rating)}</span> <strong>${esc(r.author)}</strong> on <em>${esc(prod ? prod.name : "Product")}</em></div>
              <button class="btn btn-xs btn-danger" data-del-rev="${esc(r.id)}">Delete</button>
            </div>
            <div style="font-weight:600;color:var(--jade);margin-top:4px;">${esc(r.title)}</div>
            <p style="margin:3px 0 8px;color:var(--ink-soft);">${esc(r.comment)}</p>
            <div style="display:flex;gap:0.45rem;">
              <input type="text" class="input-clean" style="flex:1;padding:6px 10px;" placeholder="Write Tajlink Handicraft reply..." value="${esc(r.reply || "")}" data-rev-reply-inp="${esc(r.id)}" />
              <button class="btn btn-xs btn-primary" data-rev-reply-save="${esc(r.id)}">Save Reply</button>
            </div>
          </div>`;
        })
        .join("");

      $$("[data-rev-reply-save]", box).forEach((b) => {
        b.onclick = async () => {
          const r = state.reviews.find((x) => x.id === b.dataset.revReplySave);
          if (!r) return;
          const reply = $(`[data-rev-reply-inp="${r.id}"]`, box).value.trim();
          if (apiOnline && ownerToken) {
            try {
              const res = await api(`/api/admin/reviews/${encodeURIComponent(r.id)}/reply`, {
                method: "PATCH",
                body: { reply }
              });
              r.reply = res.review.reply;
            } catch (err) {
              toast(err.message);
              return;
            }
          } else {
            r.reply = reply;
            saveState();
          }
          renderReviewsWall();
          toast("Reply saved!");
        };
      });
      $$("[data-del-rev]", box).forEach((b) => {
        b.onclick = async () => {
          const rid = b.dataset.delRev;
          if (apiOnline && ownerToken) {
            try {
              await api(`/api/admin/reviews/${encodeURIComponent(rid)}`, { method: "DELETE" });
            } catch (err) {
              toast(err.message);
              return;
            }
          }
          state.reviews = state.reviews.filter((x) => x.id !== rid);
          saveState();
          renderProducts();
          renderReviewsWall();
          renderOwnerStudio();
          toast("Review deleted.");
        };
      });
    } else if (activeStudioTab === "tickets") {
      box.innerHTML = state.tickets.length
        ? state.tickets
          .map(
            (t) => `<div class="order-box" style="margin-bottom:0.75rem;font-size:13px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;">
                  <div><span class="badge-chip badge-jade">${esc(t.type)}</span> <strong>${esc(t.id)}</strong> · ${esc(t.name)} (${esc(t.email)}${t.phone ? ", " + esc(t.phone) : ""})</div>
                  <select class="select-clean" style="padding:5px 8px;font-size:12px;" data-ticket-status="${esc(t.id)}">
                    ${["Open", "In Review", "Resolved"].map((st) => `<option ${t.status === st ? "selected" : ""}>${st}</option>`).join("")}
                  </select>
                </div>
                <div style="font-weight:600;color:var(--jade);margin-top:6px;">${esc(t.subject)}${t.orderId ? ` · Order ${esc(t.orderId)}` : ""}</div>
                <p style="margin:3px 0 0;color:var(--ink-soft);">${esc(t.message)}</p>
              </div>`
          )
          .join("")
        : `<div class="empty-state"><h4>No feedback or complaints yet</h4></div>`;

      $$("[data-ticket-status]", box).forEach((s) => {
        s.onchange = async () => {
          const t = state.tickets.find((x) => x.id === s.dataset.ticketStatus);
          if (!t) return;
          if (apiOnline && ownerToken) {
            try {
              const res = await api(`/api/admin/tickets/${encodeURIComponent(t.id)}/status`, {
                method: "PATCH",
                body: { status: s.value }
              });
              t.status = res.ticket.status;
            } catch (err) {
              toast(err.message);
              s.value = t.status;
              return;
            }
          } else {
            t.status = s.value;
            saveState();
          }
          toast(`Ticket ${t.id} updated to ${s.value}`);
        };
      });
    } else {
      const s = state.settings;
      box.innerHTML = `
        <form id="settingsForm" class="form-grid">
          <div class="form-group"><label>Business Name</label><input name="businessName" class="input-clean" value="${esc(s.businessName)}" required /></div>
          <div class="form-group"><label>Owner / Contact Person</label><input name="ownerName" class="input-clean" value="${esc(s.ownerName)}" required /></div>
          <div class="form-group"><label>Phone</label><input name="phone" class="input-clean" value="${esc(s.phone)}" required /></div>
          <div class="form-group"><label>WhatsApp Number (digits w/ country code)</label><input name="whatsapp" class="input-clean" value="${esc(s.whatsapp)}" required /></div>
          <div class="form-group"><label>Primary Email</label><input type="email" name="email" class="input-clean" value="${esc(s.email)}" required /></div>
          <div class="form-group"><label>Support Email</label><input type="email" name="supportEmail" class="input-clean" value="${esc(s.supportEmail)}" /></div>
          <div class="form-group full"><label>Workshop Address</label><input name="address" class="input-clean" value="${esc(s.address)}" /></div>
          <div class="form-group"><label>Business Hours</label><input name="hours" class="input-clean" value="${esc(s.hours)}" /></div>
          <div class="form-group"><label>GST Number</label><input name="gstNumber" class="input-clean" value="${esc(s.gstNumber)}" /></div>
          <div class="form-group"><label>Instagram Handle</label><input name="instagramHandle" class="input-clean" value="${esc(s.socials.instagramHandle)}" /></div>
          <div class="form-group"><label>Instagram URL</label><input name="instagram" class="input-clean" value="${esc(s.socials.instagram)}" /></div>
          <div class="form-group"><label>Facebook URL</label><input name="facebook" class="input-clean" value="${esc(s.socials.facebook)}" /></div>
          <div class="form-group"><label>LinkedIn URL</label><input name="linkedin" class="input-clean" value="${esc(s.socials.linkedin)}" /></div>
          <div class="form-group"><label>X / Twitter URL</label><input name="twitter" class="input-clean" value="${esc(s.socials.twitter)}" /></div>
          <div class="form-group"><label>YouTube URL</label><input name="youtube" class="input-clean" value="${esc(s.socials.youtube)}" /></div>
          <div class="form-group"><label>Free Shipping Above (₹)</label><input type="number" name="freeShippingThreshold" class="input-clean" value="${esc(s.freeShippingThreshold)}" /></div>
          <div class="form-group"><label>New Owner PIN (leave blank to keep current)</label><input type="password" name="ownerPin" class="input-clean" placeholder="Min 4 characters" value="${apiOnline ? "" : esc(s.ownerPin || "")}" /></div>
          <div class="form-group full" style="display:flex;flex-direction:row;gap:0.6rem;flex-wrap:wrap;margin-top:0.5rem;">
            <button type="submit" class="btn btn-primary">Save Settings</button>
            <button type="button" class="btn btn-outline" id="exportBackupBtn">Export JSON Backup</button>
            <label class="btn btn-outline" style="cursor:pointer;">Import Backup<input type="file" id="importBackupInput" accept=".json" hidden /></label>
            <button type="button" class="btn btn-danger" id="resetDemoBtn">Reset Demo Data</button>
          </div>
        </form>
      `;
      $("#settingsForm").onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const newPin = String(fd.get("ownerPin") || "").trim();
        const patch = {
          businessName: fd.get("businessName").trim(),
          ownerName: fd.get("ownerName").trim(),
          phone: fd.get("phone").trim(),
          whatsapp: fd.get("whatsapp").trim(),
          email: fd.get("email").trim(),
          supportEmail: fd.get("supportEmail").trim(),
          address: fd.get("address").trim(),
          hours: fd.get("hours").trim(),
          gstNumber: fd.get("gstNumber").trim(),
          freeShippingThreshold: Number(fd.get("freeShippingThreshold")) || 1500,
          socials: {
            ...state.settings.socials,
            instagramHandle: fd.get("instagramHandle").trim(),
            instagram: fd.get("instagram").trim(),
            facebook: fd.get("facebook").trim(),
            linkedin: fd.get("linkedin").trim(),
            twitter: fd.get("twitter").trim(),
            youtube: fd.get("youtube").trim()
          }
        };
        if (apiOnline && ownerToken) {
          try {
            if (newPin) patch.newOwnerPin = newPin;
            const res = await api("/api/admin/settings", { method: "PUT", body: patch });
            state.settings = res.settings;
          } catch (err) {
            toast(err.message);
            return;
          }
        } else {
          if (newPin) patch.ownerPin = newPin;
          Object.assign(state.settings, patch);
          saveState();
        }
        renderSettings();
        toast("Store & social media settings saved!");
      };
      $("#exportBackupBtn").onclick = async () => {
        let payload = state;
        if (apiOnline && ownerToken) {
          try {
            payload = await api("/api/admin/export");
          } catch (err) {
            toast(err.message);
            return;
          }
        }
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "tajlink-traders-backup.json";
        a.click();
        toast("Backup exported.");
      };
      $("#importBackupInput").onchange = (ev) => {
        const file = ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const data = JSON.parse(reader.result);
            if (data.products && data.settings) {
              if (apiOnline && ownerToken) {
                const dash = await api("/api/admin/import", { method: "POST", body: data });
                state.settings = dash.settings;
                state.categories = ensureAllCategory(dash.categories);
                state.products = dash.products;
                state.reviews = dash.reviews;
                state.orders = dash.orders;
                state.tickets = dash.tickets;
              } else {
                state = Object.assign(state, data);
                state.categories = Array.isArray(data.categories) && data.categories.length
                  ? ensureAllCategory(data.categories)
                  : ensureAllCategory(state.categories || deepClone(window.TAJLINK_CATEGORIES));
                saveState();
              }
              fullRender();
              renderOwnerStudio();
              toast("Backup imported successfully!");
            }
          } catch (err) {
            toast(err.message || "Invalid JSON backup file.");
          }
        };
        reader.readAsText(file);
      };
      $("#resetDemoBtn").onclick = async () => {
        if (!confirm("Reset catalog, prices, orders, and settings back to original Tajlink Handicraft defaults?")) return;
        if (apiOnline && ownerToken) {
          try {
            const dash = await api("/api/admin/reset", { method: "POST" });
            state.settings = dash.settings;
            state.categories = ensureAllCategory(dash.categories);
            state.products = dash.products;
            state.reviews = dash.reviews;
            state.orders = dash.orders;
            state.tickets = dash.tickets;
          } catch (err) {
            toast(err.message);
            return;
          }
        } else {
          localStorage.removeItem(STORE_KEY);
          state = loadState();
        }
        fullRender();
        renderOwnerStudio();
        toast("Demo data reset.");
      };
    }
  }

  /* ---------- Add / Edit Product Modal (with Image File Upload) ---------- */
  function resizeImageToDataUrl(file, maxW = 720, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxW / img.width);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function openProductEditor(productId) {
    editingProductId = productId;
    const p = productId
      ? state.products.find((x) => x.id === productId)
      : {
        name: "",
        subtitle: "",
        category: (getEditableCategories()[0] || { id: "decor" }).id,
        price: 500,
        mrp: 750,
        unit: "Piece",
        moq: 1,
        stock: 25,
        sku: "TLT-" + Math.floor(100 + Math.random() * 900),
        badge: "New",
        featured: true,
        image: "assets/images/fruit-bowl.jpg",
        description: "",
        specs: { Material: "White Makrana Marble", Origin: "Agra, Uttar Pradesh" }
      };
    if (!p) return;

    $("#prodEditorTitle").textContent = productId ? `Edit Product — ${p.name}` : "Add New Product";
    $("#prodEditorBody").innerHTML = `
      <form id="prodEditorForm" class="form-grid">
        <div class="form-group full">
          <label>Product Image (Upload Photo or Paste URL)</label>
          <div class="img-upload-drop">
            <div class="img-preview-box"><img id="peImgPreview" src="${esc(p.image)}" alt="Preview" onerror="this.src='assets/images/placeholder-marble.svg'" /></div>
            <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:0.45rem;">
              <input type="file" id="peImgFile" accept="image/*" />
              <input type="text" name="image" id="peImgUrl" class="input-clean" value="${esc(p.image)}" placeholder="Or paste image URL / path..." />
            </div>
          </div>
        </div>
        <div class="form-group"><label>Product Name *</label><input name="name" class="input-clean" required value="${esc(p.name)}" placeholder="e.g. Marble Jewellery Box" /></div>
        <div class="form-group"><label>Short Subtitle</label><input name="subtitle" class="input-clean" value="${esc(p.subtitle || "")}" placeholder="Pietra Dura Hand-Inlaid" /></div>
        <div class="form-group">
          <label>Category *</label>
          <div style="display:flex;gap:0.4rem;align-items:center;">
            <select name="category" id="peCatSelect" class="select-clean" style="flex:1;">
              ${getEditableCategories()
        .map((c) => `<option value="${esc(c.id)}" ${p.category === c.id ? "selected" : ""}>${esc(c.label)}</option>`)
        .join("")}
            </select>
            <button type="button" class="btn btn-xs btn-outline" id="peToggleNewCatBtn" title="Add new category">+ New</button>
          </div>
          <div class="cat-quick-add" id="peNewCatWrap" hidden>
            <input type="text" id="peNewCatInput" class="input-clean" style="flex:1;padding:6px 9px;" placeholder="New category name..." />
            <button type="button" class="btn btn-xs btn-brass" id="peCreateCatBtn">Add</button>
          </div>
        </div>
        <div class="form-group"><label>Unit</label>
          <select name="unit" class="select-clean">
            ${["Piece", "Bottle", "Set", "Pair", "Box"].map((u) => `<option ${p.unit === u ? "selected" : ""}>${u}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Selling Price (₹) *</label><input type="number" min="1" name="price" class="input-clean" required value="${esc(p.price)}" /></div>
        <div class="form-group"><label>Original / MRP Price (₹)</label><input type="number" min="0" name="mrp" class="input-clean" value="${esc(p.mrp || 0)}" /></div>
        <div class="form-group"><label>Stock Quantity</label><input type="number" min="0" name="stock" class="input-clean" value="${esc(p.stock)}" /></div>
        <div class="form-group"><label>Minimum Order Qty (MOQ)</label><input type="number" min="1" name="moq" class="input-clean" value="${esc(p.moq || 1)}" /></div>
        <div class="form-group"><label>SKU Code</label><input name="sku" class="input-clean" value="${esc(p.sku || "")}" /></div>
        <div class="form-group"><label>Badge Label (optional)</label><input name="badge" class="input-clean" value="${esc(p.badge || "")}" placeholder="Bestseller, New, Limited..." /></div>
        <div class="form-group full"><label>Description *</label><textarea name="description" class="textarea-clean" required>${esc(p.description || "")}</textarea></div>
        <div class="form-group"><label>Material</label><input name="material" class="input-clean" value="${esc((p.specs && p.specs.Material) || "White Makrana Marble")}" /></div>
        <div class="form-group"><label>Craft Technique</label><input name="craft" class="input-clean" value="${esc((p.specs && p.specs.Craft) || "Handcrafted in Agra")}" /></div>
        <div class="form-group full" style="flex-direction:row;align-items:center;gap:0.5rem;">
          <input type="checkbox" id="peFeatured" name="featured" ${p.featured ? "checked" : ""} />
          <label for="peFeatured" style="margin:0;">Feature this product near the top of the storefront</label>
        </div>
        <div class="form-group full" style="display:flex;flex-direction:row;justify-content:flex-end;gap:0.6rem;">
          <button type="button" class="btn btn-outline" data-close="prodEditorOverlay">Cancel</button>
          <button type="submit" class="btn btn-primary">${productId ? "Save Changes" : "Publish Product"}</button>
        </div>
      </form>
    `;

    $("#peImgUrl").oninput = (e) => {
      $("#peImgPreview").src = e.target.value || "assets/images/placeholder-marble.svg";
    };
    $("#peToggleNewCatBtn").onclick = () => {
      const wrap = $("#peNewCatWrap");
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden) $("#peNewCatInput").focus();
    };
    $("#peCreateCatBtn").onclick = async () => {
      const inp = $("#peNewCatInput");
      const added = await addNewCategory(inp.value);
      if (added) {
        const sel = $("#peCatSelect");
        sel.innerHTML = getEditableCategories()
          .map((c) => `<option value="${esc(c.id)}" ${c.id === added.id ? "selected" : ""}>${esc(c.label)}</option>`)
          .join("");
        sel.value = added.id;
        inp.value = "";
        $("#peNewCatWrap").hidden = true;
      }
    };
    $("#peNewCatInput").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("#peCreateCatBtn").click();
      }
    };
    $("#peImgFile").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizeImageToDataUrl(file);
        if (apiOnline && ownerToken) {
          const uploaded = await api("/api/admin/upload", { method: "POST", body: { dataUrl } });
          $("#peImgUrl").value = uploaded.url;
          $("#peImgPreview").src = uploaded.url;
          toast("Image uploaded to server storage!");
        } else {
          $("#peImgUrl").value = dataUrl;
          $("#peImgPreview").src = dataUrl;
          toast("Image uploaded & optimized!");
        }
      } catch (err) {
        toast(err.message || "Could not read image file.");
      }
    };

    $("#prodEditorForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const updated = {
        id: productId || undefined,
        name: fd.get("name").trim(),
        subtitle: fd.get("subtitle").trim(),
        category: fd.get("category"),
        unit: fd.get("unit"),
        price: Number(fd.get("price")) || 0,
        mrp: Number(fd.get("mrp")) || 0,
        stock: Number(fd.get("stock")) || 0,
        moq: Math.max(1, Number(fd.get("moq")) || 1),
        sku: fd.get("sku").trim(),
        badge: fd.get("badge").trim(),
        featured: Boolean(fd.get("featured")),
        image: fd.get("image").trim() || "assets/images/placeholder-marble.svg",
        description: fd.get("description").trim(),
        specs: {
          ...(p.specs || {}),
          Material: fd.get("material").trim(),
          Craft: fd.get("craft").trim(),
          Origin: "Agra, Uttar Pradesh"
        }
      };

      if (apiOnline && ownerToken) {
        try {
          const res = productId
            ? await api(`/api/admin/products/${encodeURIComponent(productId)}`, { method: "PUT", body: updated })
            : await api("/api/admin/products", { method: "POST", body: updated });
          if (productId) {
            const idx = state.products.findIndex((x) => x.id === productId);
            if (idx >= 0) state.products[idx] = res.product;
            toast(`Saved updates for ${res.product.name}!`);
          } else {
            state.products.unshift(res.product);
            toast(`Published new product: ${res.product.name}!`);
          }
        } catch (err) {
          toast(err.message);
          return;
        }
      } else {
        updated.id = productId || "prod-" + Date.now();
        if (productId) {
          const idx = state.products.findIndex((x) => x.id === productId);
          if (idx >= 0) state.products[idx] = updated;
          toast(`Saved updates for ${updated.name}!`);
        } else {
          state.products.unshift(updated);
          toast(`Published new product: ${updated.name}!`);
        }
        saveState();
      }
      renderProducts();
      renderReviewsWall();
      if ($("#ownerStudioOverlay").classList.contains("open")) renderOwnerStudio();
      closeModal("prodEditorOverlay");
    };

    openModal("prodEditorOverlay");
  }

  /* ---------- Search Modal ---------- */
  function renderSearchResults(query = "") {
    const q = query.trim().toLowerCase();
    const list = state.products.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.subtitle || "").toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
    $("#searchResultsList").innerHTML = list.length
      ? list
        .slice(0, 8)
        .map(
          (p) => `<div style="display:flex;align-items:center;gap:0.8rem;padding:9px;border-radius:10px;border-bottom:1px solid var(--line);cursor:pointer;" data-open-prod="${esc(p.id)}" data-close-search="1">
              <img src="${esc(p.image)}" alt="" style="width:50px;height:50px;border-radius:8px;object-fit:cover;background:var(--bg-warm);" onerror="this.src='assets/images/placeholder-marble.svg'" />
              <div style="flex:1;">
                <div style="font-weight:600;color:var(--jade);">${esc(p.name)}</div>
                <div style="font-size:12px;color:var(--ink-muted);">${esc(p.subtitle || "")}</div>
              </div>
              <strong>${formatMoney(p.price)}</strong>
            </div>`
        )
        .join("")
      : `<div class="empty-state"><p>No marble creations match "${esc(query)}".</p></div>`;
  }

  /* ---------- Global Delegated Event Handlers ---------- */
  function bindEvents() {
    window.addEventListener("scroll", () => {
      $("#siteHeader").classList.toggle("scrolled", window.scrollY > 18);
    });

    document.addEventListener("click", (e) => {
      const closeTarget = e.target.closest("[data-close]");
      if (closeTarget) closeModal(closeTarget.dataset.close);

      const closeNav = e.target.closest("[data-close-nav]");
      if (closeNav) closeModal(closeNav.dataset.closeNav);

      if (e.target.classList.contains("overlay")) closeModal(e.target.id);

      const catBtn = e.target.closest("[data-cat]");
      if (catBtn) {
        activeCategory = catBtn.dataset.cat;
        renderCategories();
        renderProducts();
      }

      if (e.target.closest("#quickEditCatsPill")) {
        openOwnerStudio("categories");
      }

      const fCat = e.target.closest("[data-footer-cat]");
      if (fCat) {
        activeCategory = fCat.dataset.footerCat;
        renderCategories();
        renderProducts();
      }

      const hubJump = e.target.closest("[data-hub-jump]");
      if (hubJump) {
        activeSupportTab = hubJump.dataset.hubJump;
        renderSupportTab();
      }

      const wishBtn = e.target.closest("[data-wish]");
      if (wishBtn) {
        e.stopPropagation();
        toggleWishlist(wishBtn.dataset.wish);
        return;
      }

      const openProd = e.target.closest("[data-open-prod]");
      if (openProd && !e.target.closest("[data-wish]")) {
        if (openProd.dataset.closeSearch) closeModal("searchOverlay");
        openProductDetail(openProd.dataset.openProd);
      }

      const addCartBtn = e.target.closest("[data-add-cart]");
      if (addCartBtn) {
        addToCart(addCartBtn.dataset.addCart, 1);
      }

      const buyNowBtn = e.target.closest("[data-buy-now]");
      if (buyNowBtn) {
        const p = state.products.find((x) => x.id === buyNowBtn.dataset.buyNow);
        if (p) startCheckout({ id: p.id, qty: Math.max(1, Number(p.moq) || 1) });
      }

      const saveInline = e.target.closest("[data-save-inline]");
      if (saveInline) {
        const id = saveInline.dataset.saveInline;
        const p = state.products.find((x) => x.id === id);
        const inp = $(`[data-inline-price="${id}"]`);
        const val = Number(inp && inp.value);
        if (p && val > 0) {
          if (apiOnline && ownerToken) {
            api(`/api/admin/products/${encodeURIComponent(id)}/quick`, {
              method: "PATCH",
              body: { price: val }
            })
              .then((res) => {
                Object.assign(p, res.product);
                renderProducts();
                toast(`${p.name} price updated to ₹${res.product.price}`);
              })
              .catch((err) => toast(err.message));
          } else {
            p.price = val;
            saveState();
            renderProducts();
            toast(`${p.name} price updated to ₹${val}`);
          }
        }
      }

      const editProd = e.target.closest("[data-edit-prod]");
      if (editProd) openProductEditor(editProd.dataset.editProd);

      const cartInc = e.target.closest("[data-cart-inc]");
      if (cartInc) {
        const id = cartInc.dataset.cartInc;
        const it = state.cart.find((i) => i.id === id);
        if (it) {
          if (apiOnline && customerUser) {
            api("/api/customer/cart/items", { method: "POST", body: { productId: id, qty: it.qty + 1, mode: "set" } })
              .then((res) => {
                state.cart = (res.cart || []).map((x) => ({ id: x.id || x.productId, qty: x.qty, variant: x.variant || "" }));
                saveState(); renderBadges(); renderCart();
              })
              .catch((err) => toast(err.message));
          } else {
            it.qty += 1; saveState(); renderBadges(); renderCart();
          }
        }
      }
      const cartDec = e.target.closest("[data-cart-dec]");
      if (cartDec) {
        const id = cartDec.dataset.cartDec;
        const it = state.cart.find((i) => i.id === id);
        const p = state.products.find((x) => x.id === id);
        const minQ = p ? Math.max(1, Number(p.moq) || 1) : 1;
        if (it) {
          const nextQty = it.qty <= minQ ? 0 : it.qty - 1;
          if (apiOnline && customerUser) {
            api("/api/customer/cart/items", { method: "POST", body: { productId: id, qty: nextQty, mode: "set" } })
              .then((res) => {
                state.cart = (res.cart || []).map((x) => ({ id: x.id || x.productId, qty: x.qty, variant: x.variant || "" }));
                saveState(); renderBadges(); renderCart();
              })
              .catch((err) => toast(err.message));
          } else {
            if (nextQty <= 0) state.cart = state.cart.filter((i) => i.id !== id);
            else it.qty = nextQty;
            saveState(); renderBadges(); renderCart();
          }
        }
      }
      const cartRem = e.target.closest("[data-cart-rem]");
      if (cartRem) {
        const id = cartRem.dataset.cartRem;
        if (apiOnline && customerUser) {
          api(`/api/customer/cart/items/${encodeURIComponent(id)}`, { method: "DELETE" })
            .then((res) => {
              state.cart = (res.cart || []).map((x) => ({ id: x.id || x.productId, qty: x.qty, variant: x.variant || "" }));
              saveState(); renderBadges(); renderCart();
            })
            .catch((err) => toast(err.message));
        } else {
          state.cart = state.cart.filter((i) => i.id !== id);
          saveState(); renderBadges(); renderCart();
        }
      }

      const invBtn = e.target.closest("[data-open-invoice]");
      if (invBtn) openInvoice(invBtn.dataset.openInvoice);

      if (e.target.id === "summaryWriteReviewBtn") openGeneralReviewModal();
    });

    $("#sortSelect").onchange = (e) => {
      sortMode = e.target.value;
      renderProducts();
    };
    $("#currencyToggle").onclick = () => {
      state.currency = state.currency === "INR" ? "USD" : "INR";
      saveState();
      renderSettings();
      renderProducts();
      if ($("#cartOverlay").classList.contains("open")) renderCart();
    };

    $("#openSearchBtn").onclick = () => {
      renderSearchResults("");
      openModal("searchOverlay");
      setTimeout(() => $("#globalSearchInput").focus(), 90);
    };
    $("#globalSearchInput").oninput = (e) => renderSearchResults(e.target.value);

    $("#openWishlistBtn").onclick = () => {
      if (!requireCustomerAuth({ type: "open_account" }, {
        heading: "Sign in to view wishlist",
        desc: "Sign in with Google to view and manage your saved marble creations."
      })) return;
      renderWishlist();
      openModal("wishlistOverlay");
    };
    $("#openCartBtn").onclick = openCartDrawer;
    const fabCartBtn = $("#fabCartBtn");
    if (fabCartBtn) fabCartBtn.onclick = openCartDrawer;
    $("#openAccountBtn").onclick = () => {
      openCustomerAuthModal(
        "Sign in with Google",
        "Access your saved cart, delivery addresses, order history & live tracking.",
        { type: "open_account" }
      );
    };
    const headerUserBtn = $("#headerUserBtn");
    const headerUserMenu = $("#headerUserMenu");
    if (headerUserBtn && headerUserMenu) {
      headerUserBtn.onclick = (e) => {
        e.stopPropagation();
        const open = headerUserMenu.hidden;
        headerUserMenu.hidden = !open;
        headerUserBtn.setAttribute("aria-expanded", String(open));
      };
      document.addEventListener("click", (e) => {
        if (!e.target.closest("#headerAuthWrap")) {
          headerUserMenu.hidden = true;
          headerUserBtn.setAttribute("aria-expanded", "false");
        }
      });
    }
    const hdrLogout = $("#headerLogoutBtn");
    if (hdrLogout) hdrLogout.onclick = handleCustomerLogout;

    const googleBtn = $("#continueWithGoogleBtn");
    if (googleBtn) {
      googleBtn.onclick = () => {
        googleBtn.disabled = true;
        googleBtn.querySelector("span").textContent = "Redirecting to Google...";
        const returnTo = window.location.pathname + window.location.search;
        window.location.href = `/api/customer/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
      };
    }

    $("#footerAccountLink").onclick = (e) => {
      e.preventDefault();
      if (customerUser) window.location.href = "/account";
      else openCustomerAuthModal("Sign in with Google", "Access your profile, addresses, and orders.", { type: "open_account" });
    };
    $("#mobileAccountBtn").onclick = () => {
      closeModal("mobileMenuOverlay");
      openCustomerAuthModal("Sign in with Google", "Access your saved cart, addresses, and order history.", { type: "open_account" });
    };
    const mobLogoutBtn = $("#mobileLogoutBtn");
    if (mobLogoutBtn) {
      mobLogoutBtn.onclick = () => {
        closeModal("mobileMenuOverlay");
        handleCustomerLogout();
      };
    }
    const mobWish = $("#mobileWishlistBtn");
    if (mobWish) {
      mobWish.onclick = () => {
        closeModal("mobileMenuOverlay");
        if (!requireCustomerAuth({ type: "open_account" })) return;
        renderWishlist();
        openModal("wishlistOverlay");
      };
    }

    $("#openMobileMenuBtn").onclick = () => openModal("mobileMenuOverlay");
    const openOwnerBtn = $("#openOwnerBtn");
    if (openOwnerBtn) openOwnerBtn.onclick = requestOwnerAccess;
    const heroOwnerBtn = $("#heroOwnerBtn");
    if (heroOwnerBtn) heroOwnerBtn.onclick = requestOwnerAccess;
    const catalogEditToggle = $("#catalogEditToggle");
    if (catalogEditToggle) catalogEditToggle.onclick = requestOwnerAccess;
    const footerOwnerLink = $("#footerOwnerLink");
    if (footerOwnerLink) {
      footerOwnerLink.onclick = (e) => {
        e.preventDefault();
        requestOwnerAccess();
      };
    }
    const mobileOwnerBtn = $("#mobileOwnerBtn");
    if (mobileOwnerBtn) {
      mobileOwnerBtn.onclick = () => {
        closeModal("mobileMenuOverlay");
        requestOwnerAccess();
      };
    }

    $("#ownerPinForm").onsubmit = async (e) => {
      e.preventDefault();
      const entered = $("#ownerPinInput").value.trim();
      if (apiOnline) {
        try {
          const session = await api("/api/auth/login", { method: "POST", body: { pin: entered } });
          setOwnerToken(session.token);
          isOwnerMode = true;
          closeModal("ownerPinOverlay");
          renderSettings();
          renderCategories();
          renderProducts();
          await openOwnerStudio("products");
          toast("Owner Edit Mode unlocked — secured by backend session!");
        } catch (err) {
          $("#ownerPinError").textContent = err.message || "Incorrect PIN. Default demo PIN is 1234.";
        }
        return;
      }
      if (entered === String(state.settings.ownerPin || "1234")) {
        isOwnerMode = true;
        closeModal("ownerPinOverlay");
        renderSettings();
        renderCategories();
        renderProducts();
        openOwnerStudio("products");
        toast("Owner Edit Mode unlocked — edit prices anytime!");
      } else {
        $("#ownerPinError").textContent = "Incorrect PIN. Default demo PIN is 1234.";
      }
    };

    $("#liveAddProductBtn").onclick = () => openProductEditor(null);
    $("#liveManageCatsBtn").onclick = () => openOwnerStudio("categories");
    $("#studioAddProdBtn").onclick = () => openProductEditor(null);
    $("#liveOpenStudioBtn").onclick = () => openOwnerStudio();
    $("#liveExitOwnerBtn").onclick = async () => {
      if (apiOnline && ownerToken) {
        await api("/api/auth/logout", { method: "POST" }).catch(() => { });
      }
      setOwnerToken("");
      isOwnerMode = false;
      renderSettings();
      renderCategories();
      renderProducts();
      toast("Exited Owner Edit Mode.");
    };

    $("#heroQuoteBtn").onclick = () => {
      activeSupportTab = "quote";
      renderSupportTab();
      document.getElementById("support").scrollIntoView({ behavior: "smooth" });
    };
    $("#openGeneralReviewBtn").onclick = openGeneralReviewModal;
    $("#faqSearchInput").oninput = (e) => renderFaqs(e.target.value);

    $$("#supportTabs .tab-btn").forEach((btn) => {
      btn.onclick = () => {
        activeSupportTab = btn.dataset.tab;
        renderSupportTab();
      };
    });

    $("#trackTicketBtn").onclick = async () => {
      const id = $("#trackTicketInput").value.trim().toUpperCase();
      if (!id) return;
      let t = null;
      if (apiOnline) {
        try {
          const res = await api(`/api/tickets/track/${encodeURIComponent(id)}`);
          t = res.ticket;
        } catch {
          t = null;
        }
      } else {
        t = state.tickets.find((x) => x.id.toUpperCase() === id);
      }
      $("#trackTicketResult").innerHTML = t
        ? `<span class="badge-chip ${t.status === "Resolved" ? "badge-ok" : "badge-warn"}">${esc(t.id)}: ${esc(t.status)}</span>`
        : `<span style="color:var(--carnelian);">No ticket found for "${esc(id)}".</span>`;
    };

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const opens = $$(".overlay.open");
        if (opens.length) closeModal(opens[opens.length - 1].id);
      }
    });
  }

  function fullRender() {
    renderSettings();
    renderCategories();
    renderProducts();
    renderBadges();
    renderReviewsWall();
    renderFaqs();
    renderSupportTab();
  }

  async function hydrateFromBackend() {
    try {
      const res = await fetch("/api/storefront", { cache: "no-cache" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.products)) return;
      apiOnline = true;
      state.settings = data.settings;
      state.categories = ensureAllCategory(data.categories);
      state.products = data.products;
      state.reviews = data.reviews;

      // Remove stale cart items whose product IDs no longer exist
      const validIds = new Set(state.products.map((p) => p.id));
      state.cart = state.cart.filter((i) => validIds.has(i.id));

      // Handle OAuth callback query parameter
      const params = new URLSearchParams(window.location.search);
      const authStatus = params.get("auth");
      if (authStatus) {
        params.delete("auth");
        const cleanQs = params.toString();
        window.history.replaceState({}, "", window.location.pathname + (cleanQs ? "?" + cleanQs : "") + window.location.hash);
      }

      if (ownerToken) {
        try {
          const v = await api("/api/auth/verify");
          isOwnerMode = Boolean(v.authenticated);
          if (!isOwnerMode) setOwnerToken("");
        } catch {
          isOwnerMode = false;
          setOwnerToken("");
        }
      }

      await syncCustomerSession(authStatus === "success");
      fullRender();

      if (authStatus === "success" && customerUser) {
        toast(`Welcome, ${customerUser.fullName || customerUser.email}!`);
        await resumePendingAction();
      } else if (authStatus === "cancelled") {
        toast("Google sign-in was cancelled. You can continue browsing.");
      } else if (authStatus === "not_configured") {
        toast("Google OAuth credentials are not configured yet on the server.");
      } else if (authStatus === "error") {
        toast("Could not complete Google sign-in. Please try again.");
      }
    } catch {
      // Static file mode — continue using localStorage seed data seamlessly
      apiOnline = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    fullRender();
    bindEvents();
    hydrateFromBackend();
  });
})();
