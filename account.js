/* ==========================================================================
   TAJLINK HANDICRAFT — Dedicated /account Customer Dashboard Logic
   ========================================================================== */

(() => {
  "use strict";

  const TIMELINE_STEPS = [
    "Order Placed",
    "Payment Confirmed",
    "Processing",
    "Shipped",
    "Out for Delivery",
    "Delivered"
  ];

  let user = null;
  let addresses = [];
  let orders = [];
  let wishlistProducts = [];
  let activeTab = "profile";
  let editingAddrId = null;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (str) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const money = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

  function imgSrc(url) {
    if (!url) return "/assets/images/placeholder-marble.svg";
    if (url.startsWith("http") || url.startsWith("data:") || url.startsWith("/")) return url;
    return "/" + url;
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

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    const fetchOpts = { credentials: "same-origin", ...opts, headers };
    if (fetchOpts.body && typeof fetchOpts.body !== "string") {
      fetchOpts.body = JSON.stringify(fetchOpts.body);
    }
    const res = await fetch(path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function renderSidebar() {
    const av = $("#accSidebarAvatar");
    const initial = ((user.fullName || user.email || "U")[0] || "U").toUpperCase();
    if (user.profilePicture) {
      av.innerHTML = `<img src="${esc(user.profilePicture)}" alt="${esc(user.fullName)}" referrerpolicy="no-referrer" />`;
    } else {
      av.textContent = initial;
    }
    $("#accSidebarName").textContent = user.fullName || "Customer";
    $("#accSidebarEmail").textContent = user.email || "";
    $$(".acc-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeTab));
  }

  function statusBadgeClass(status) {
    if (status === "Delivered" || status === "Payment Confirmed") return "badge-ok";
    if (status === "Cancelled" || status === "Refunded") return "badge-danger";
    if (status === "Return Requested" || status === "Processing") return "badge-warn";
    return "badge-jade";
  }

  function renderActiveTab() {
    renderSidebar();
    const box = $("#accountTabContent");
    if (activeTab === "profile") renderProfileTab(box);
    else if (activeTab === "orders") renderOrdersTab(box);
    else if (activeTab === "addresses") renderAddressesTab(box);
    else if (activeTab === "wishlist") renderWishlistTab(box);
    else renderSettingsTab(box);
  }

  function renderProfileTab(box) {
    box.innerHTML = `
      <div class="account-card">
        <div class="acc-section-head">
          <h2>Personal Information</h2>
        </div>
        <form id="profileForm" class="form-grid">
          <div class="form-group full">
            <label>Full Name *</label>
            <input type="text" name="fullName" class="input-clean" required value="${esc(user.fullName || "")}" />
          </div>
          <div class="form-group full">
            <label>Verified Google Email (read-only)</label>
            <input type="email" class="input-clean" value="${esc(user.email || "")}" disabled style="background:var(--bg-warm);cursor:not-allowed;" />
            <small style="color:var(--ink-muted);font-size:11.5px;">Managed by Google OAuth. Email cannot be changed from this form.</small>
          </div>
          <div class="form-group">
            <label>Mobile Number</label>
            <input type="tel" name="phone" class="input-clean" value="${esc(user.phone || "")}" placeholder="+91 98XXXXXXXX" />
          </div>
          <div class="form-group">
            <label>Date of Birth (optional)</label>
            <input type="date" name="dateOfBirth" class="input-clean" value="${esc(user.dateOfBirth || "")}" />
          </div>
          <div class="form-group">
            <label>Gender (optional)</label>
            <select name="gender" class="select-clean">
              ${["", "Male", "Female", "Other", "Prefer not to say"]
                .map((g) => `<option value="${esc(g)}" ${(user.gender || "") === g ? "selected" : ""}>${g || "— Prefer not to specify —"}</option>`)
                .join("")}
            </select>
          </div>
          <div class="form-group full" style="margin-top:0.4rem;">
            <button type="submit" class="btn btn-primary" id="saveProfileBtn">Save Personal Information</button>
          </div>
        </form>
      </div>
    `;

    $("#profileForm").onsubmit = async (e) => {
      e.preventDefault();
      const btn = $("#saveProfileBtn");
      btn.disabled = true;
      btn.textContent = "Saving...";
      try {
        const fd = new FormData(e.target);
        const res = await api("/api/customer/profile", {
          method: "PUT",
          body: {
            fullName: fd.get("fullName").trim(),
            phone: fd.get("phone").trim(),
            dateOfBirth: fd.get("dateOfBirth").trim(),
            gender: fd.get("gender")
          }
        });
        user = res.user;
        renderSidebar();
        toast("Profile updated successfully.");
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "Save Personal Information";
      }
    };
  }

  function renderAddressesTab(box) {
    box.innerHTML = `
      <div class="account-card">
        <div class="acc-section-head">
          <h2>Delivery Addresses</h2>
          <button type="button" class="btn btn-sm btn-primary" id="addAddrBtn">+ Add New Address</button>
        </div>
        ${addresses.length
          ? `<div class="acc-address-grid">
              ${addresses
                .map(
                  (a) => `<article class="acc-addr-card ${a.isDefault ? "default-addr" : ""}">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.4rem;">
                        <strong style="color:var(--jade);">${esc(a.fullName)}</strong>
                        <div>
                          ${a.isDefault ? `<span class="badge-chip badge-brass" style="font-size:10px;padding:2px 7px;">Default</span>` : ""}
                          <span class="badge-chip badge-jade" style="font-size:10px;padding:2px 7px;">${esc(a.addressType || "Home")}</span>
                        </div>
                      </div>
                      <div style="font-size:13px;color:var(--ink-soft);line-height:1.5;">
                        ${esc(a.houseLine)}${a.streetArea ? ", " + esc(a.streetArea) : ""}<br/>
                        ${a.landmark ? `Landmark: ${esc(a.landmark)}<br/>` : ""}
                        ${esc(a.city)}, ${esc(a.state)} — <strong>${esc(a.pincode)}</strong><br/>
                        Phone: ${esc(a.phone)}
                      </div>
                    </div>
                    <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                      <button type="button" class="btn btn-xs btn-outline" data-edit-addr="${esc(a.id)}">Edit</button>
                      ${!a.isDefault ? `<button type="button" class="btn btn-xs btn-outline" data-def-addr="${esc(a.id)}">Set Default</button>` : ""}
                      <button type="button" class="btn btn-xs btn-danger" data-del-addr="${esc(a.id)}">Delete</button>
                    </div>
                  </article>`
                )
                .join("")}
            </div>`
          : `<div class="empty-state"><h4>No saved addresses yet</h4><p>Add a delivery address for faster one-click checkout.</p></div>`
        }
      </div>
    `;

    $("#addAddrBtn").onclick = () => openAddressModal(null);
    $$("[data-edit-addr]", box).forEach((b) => {
      b.onclick = () => openAddressModal(addresses.find((x) => x.id === b.dataset.editAddr));
    });
    $$("[data-def-addr]", box).forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/customer/addresses/${encodeURIComponent(b.dataset.defAddr)}/default`, { method: "PATCH" });
          addresses = res.addresses || [];
          renderAddressesTab(box);
          toast("Default address updated.");
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-del-addr]", box).forEach((b) => {
      b.onclick = async () => {
        if (!window.confirm("Delete this delivery address?")) return;
        try {
          const res = await api(`/api/customer/addresses/${encodeURIComponent(b.dataset.delAddr)}`, { method: "DELETE" });
          addresses = res.addresses || [];
          renderAddressesTab(box);
          toast("Address deleted.");
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function openAddressModal(addr) {
    editingAddrId = addr ? addr.id : null;
    $("#addrModalTitle").textContent = addr ? "Edit Delivery Address" : "Add Delivery Address";
    const states = window.INDIAN_STATES || ["Uttar Pradesh", "Delhi", "Maharashtra", "Rajasthan", "Karnataka", "Tamil Nadu"];
    $("#addrModalBody").innerHTML = `
      <form id="addrForm" class="form-grid">
        <div class="form-group">
          <label>Full Name *</label>
          <input name="fullName" class="input-clean" required value="${esc(addr?.fullName || user.fullName || "")}" />
        </div>
        <div class="form-group">
          <label>Mobile Number *</label>
          <input name="phone" class="input-clean" required value="${esc(addr?.phone || user.phone || "")}" placeholder="+91 98XXXXXXXX" />
        </div>
        <div class="form-group full">
          <label>House / Flat / Building *</label>
          <input name="houseLine" class="input-clean" required value="${esc(addr?.houseLine || "")}" />
        </div>
        <div class="form-group full">
          <label>Street / Area / Colony</label>
          <input name="streetArea" class="input-clean" value="${esc(addr?.streetArea || "")}" />
        </div>
        <div class="form-group">
          <label>City *</label>
          <input name="city" class="input-clean" required value="${esc(addr?.city || "")}" />
        </div>
        <div class="form-group">
          <label>State *</label>
          <select name="state" class="select-clean" required>
            ${states.map((st) => `<option ${(addr?.state || "Uttar Pradesh") === st ? "selected" : ""}>${esc(st)}</option>`).join("")}
          </select>
        </div>
        <div class="form-group">
          <label>PIN Code (6 digits) *</label>
          <input name="pincode" class="input-clean" required pattern="[0-9]{6}" maxlength="6" value="${esc(addr?.pincode || "")}" />
        </div>
        <div class="form-group">
          <label>Address Type</label>
          <select name="addressType" class="select-clean">
            ${["Home", "Office", "Wholesale / Shop"].map((t) => `<option ${(addr?.addressType || "Home") === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
        </div>
        <div class="form-group full">
          <label>Landmark (optional)</label>
          <input name="landmark" class="input-clean" value="${esc(addr?.landmark || "")}" />
        </div>
        <div class="form-group full" style="flex-direction:row;align-items:center;gap:0.5rem;">
          <input type="checkbox" id="addrDefaultChk" name="isDefault" ${addr?.isDefault ? "checked" : ""} />
          <label for="addrDefaultChk" style="margin:0;">Set as default delivery address</label>
        </div>
        <div class="form-group full" style="display:flex;flex-direction:row;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-sm btn-outline" data-close="addrModalOverlay">Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary">${addr ? "Update Address" : "Save Address"}</button>
        </div>
      </form>
    `;

    $("#addrForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        fullName: fd.get("fullName").trim(),
        phone: fd.get("phone").trim(),
        houseLine: fd.get("houseLine").trim(),
        streetArea: fd.get("streetArea").trim(),
        city: fd.get("city").trim(),
        state: fd.get("state"),
        pincode: fd.get("pincode").trim(),
        landmark: fd.get("landmark").trim(),
        addressType: fd.get("addressType"),
        isDefault: Boolean(fd.get("isDefault"))
      };
      try {
        const res = editingAddrId
          ? await api(`/api/customer/addresses/${encodeURIComponent(editingAddrId)}`, { method: "PUT", body: payload })
          : await api("/api/customer/addresses", { method: "POST", body: payload });
        addresses = res.addresses || [];
        closeModal("addrModalOverlay");
        renderAddressesTab($("#accountTabContent"));
        toast(editingAddrId ? "Address updated." : "Address saved.");
      } catch (err) {
        toast(err.message);
      }
    };
    openModal("addrModalOverlay");
  }

  function renderOrdersTab(box) {
    box.innerHTML = `
      <div class="account-card">
        <div class="acc-section-head">
          <h2>Order History &amp; Tracking</h2>
          <a href="/#catalog" class="btn btn-sm btn-outline">Shop More</a>
        </div>
        ${orders.length
          ? orders
              .map(
                (o) => `<article class="acc-order-card">
                  <div class="acc-order-head">
                    <div>
                      <strong style="color:var(--jade);font-size:15px;">${esc(o.id)}</strong>
                      <span style="font-size:12px;color:var(--ink-muted);margin-left:0.5rem;">${new Date(o.date).toLocaleDateString("en-IN", { dateStyle: "medium" })}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                      <span class="badge-chip ${statusBadgeClass(o.status)}">${esc(o.status)}</span>
                      <span class="badge-chip badge-brass">${esc(o.paymentStatus)}</span>
                      <strong style="color:var(--jade);margin-left:0.3rem;">${money(o.total)}</strong>
                    </div>
                  </div>
                  <div class="acc-order-items">
                    ${o.items
                      .map(
                        (it) => `<div class="acc-order-thumb">
                          <img src="${esc(imgSrc(it.image))}" alt="${esc(it.name)}" onerror="this.src='/assets/images/placeholder-marble.svg'" />
                          <div>
                            <strong style="display:block;color:var(--jade);">${esc(it.name)}</strong>
                            <span style="color:var(--ink-muted);">Qty ${it.qty} · ${money(it.price)}</span>
                          </div>
                        </div>`
                      )
                      .join("")}
                  </div>
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;font-size:12.5px;color:var(--ink-soft);">
                    <span>${esc(o.paymentMethod)}${o.trackingNumber ? ` · Tracking: <strong>${esc(o.trackingNumber)}</strong>` : ""}</span>
                    <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                      <button type="button" class="btn btn-xs btn-primary" data-view-order="${esc(o.id)}">View Details &amp; Tracking</button>
                      ${["Order Placed", "Payment Confirmed"].includes(o.status)
                        ? `<button type="button" class="btn btn-xs btn-danger" data-cancel-order="${esc(o.id)}">Cancel</button>`
                        : ""}
                      ${o.status === "Delivered"
                        ? `<button type="button" class="btn btn-xs btn-outline" data-return-order="${esc(o.id)}">Request Return</button>`
                        : ""}
                    </div>
                  </div>
                </article>`
              )
              .join("")
          : `<div class="empty-state"><h4>No orders yet</h4><p>Once you place an order, you can track every step from Agra dispatch to delivery right here.</p><a href="/#catalog" class="btn btn-sm btn-primary">Explore Collection</a></div>`
        }
      </div>
    `;

    $$("[data-view-order]", box).forEach((b) => {
      b.onclick = () => openOrderDetail(b.dataset.viewOrder);
    });
    $$("[data-cancel-order]", box).forEach((b) => {
      b.onclick = async () => {
        if (!window.confirm("Cancel this order? Stock will be released back automatically.")) return;
        try {
          const res = await api(`/api/customer/orders/${encodeURIComponent(b.dataset.cancelOrder)}/cancel`, {
            method: "POST",
            body: { reason: "Cancelled by customer from My Account" }
          });
          const idx = orders.findIndex((x) => x.id === res.order.id);
          if (idx >= 0) orders[idx] = res.order;
          renderOrdersTab(box);
          toast(`Order ${res.order.id} cancelled.`);
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-return-order]", box).forEach((b) => {
      b.onclick = () => openReturnModal(b.dataset.returnOrder);
    });
  }

  function openOrderDetail(orderId) {
    const o = orders.find((x) => x.id === orderId);
    if (!o) return;
    $("#odModalTitle").textContent = `Order ${o.id}`;
    const idx = TIMELINE_STEPS.indexOf(o.status);
    const isSpecial = ["Cancelled", "Return Requested", "Refunded"].includes(o.status);

    const timelineHtml = isSpecial
      ? `<div class="auth-modal-notice" style="margin:0.75rem 0 1rem;"><strong>Current Status:</strong> ${esc(o.status)}${o.returnReason ? `<br/>Reason: ${esc(o.returnReason)}` : ""}</div>`
      : `<div class="track-timeline">
          ${TIMELINE_STEPS.map((st, i) => {
            const cls = i < idx ? "done" : i === idx ? "current" : "";
            const mark = i < idx ? "✓" : i === idx ? "●" : i + 1;
            return `<div class="tl-step ${cls}"><div class="tl-dot">${mark}</div><span>${esc(st)}</span></div>`;
          }).join("")}
        </div>`;

    const historyHtml = (o.statusHistory || []).length
      ? `<div class="tl-log">
          ${o.statusHistory
            .slice()
            .reverse()
            .map(
              (h) => `<div class="tl-log-item">
                <strong>${esc(h.status)}</strong>
                ${h.note ? ` — ${esc(h.note)}` : ""}
                <small>${new Date(h.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small>
              </div>`
            )
            .join("")}
        </div>`
      : "";

    $("#odModalBody").innerHTML = `
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;font-size:13px;">
        <span>Placed on <strong>${new Date(o.date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</strong></span>
        <span>Payment: <strong>${esc(o.paymentMethod)} (${esc(o.paymentStatus)})</strong></span>
      </div>
      ${timelineHtml}
      ${o.trackingNumber ? `<div class="order-box" style="margin-bottom:1rem;font-size:13px;">🚚 Courier: <strong>${esc(o.courier || "Standard Courier")}</strong> · Tracking No: <strong>${esc(o.trackingNumber)}</strong></div>` : ""}
      <div class="order-box" style="margin-bottom:1rem;font-size:13px;">
        <strong style="color:var(--jade);">Shipping Address</strong><br/>
        ${esc(o.customer.name)} · ${esc(o.customer.phone)}<br/>
        ${esc(o.address.line1)}${o.address.area ? ", " + esc(o.address.area) : ""}<br/>
        ${esc(o.address.city)}, ${esc(o.address.state)} — <strong>${esc(o.address.pincode)}</strong>
      </div>
      <div style="margin-bottom:1rem;">
        ${o.items
          .map(
            (it) => `<div style="display:flex;gap:0.7rem;align-items:center;padding:0.5rem 0;border-bottom:1px solid var(--line);font-size:13px;">
              <img src="${esc(imgSrc(it.image))}" alt="${esc(it.name)}" style="width:46px;height:46px;border-radius:8px;object-fit:cover;" />
              <div style="flex:1;"><strong>${esc(it.name)}</strong><div style="color:var(--ink-muted);font-size:12px;">Qty ${it.qty} × ${money(it.price)}</div></div>
              <strong>${money(it.price * it.qty)}</strong>
            </div>`
          )
          .join("")}
      </div>
      <div style="max-width:240px;margin-left:auto;font-size:13px;">
        <div class="summary-row"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
        ${o.discount ? `<div class="summary-row"><span>Discount</span><span>− ${money(o.discount)}</span></div>` : ""}
        <div class="summary-row"><span>Shipping</span><span>${o.shipping ? money(o.shipping) : "FREE"}</span></div>
        <div class="summary-row total"><span>Total</span><span>${money(o.total)}</span></div>
      </div>
      ${historyHtml ? `<h4 style="margin:1.1rem 0 0.4rem;color:var(--jade);font-size:14px;">Tracking History</h4>${historyHtml}` : ""}
    `;
    openModal("orderDetailOverlay");
  }

  function openReturnModal(orderId) {
    $("#returnModalBody").innerHTML = `
      <form id="returnForm">
        <p style="margin-top:0;font-size:13px;color:var(--ink-soft);">Tell us why you would like to return order <strong>${esc(orderId)}</strong>.</p>
        <div class="form-group">
          <label>Reason for Return *</label>
          <textarea name="reason" class="textarea-clean" required placeholder="e.g. Damaged in transit, wrong item received..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:1rem;">
          <button type="button" class="btn btn-sm btn-outline" data-close="returnModalOverlay">Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary">Submit Return Request</button>
        </div>
      </form>
    `;
    $("#returnForm").onsubmit = async (e) => {
      e.preventDefault();
      const reason = new FormData(e.target).get("reason").trim();
      try {
        const res = await api(`/api/customer/orders/${encodeURIComponent(orderId)}/return`, {
          method: "POST",
          body: { reason }
        });
        const idx = orders.findIndex((x) => x.id === res.order.id);
        if (idx >= 0) orders[idx] = res.order;
        closeModal("returnModalOverlay");
        renderOrdersTab($("#accountTabContent"));
        toast("Return request submitted.");
      } catch (err) {
        toast(err.message);
      }
    };
    openModal("returnModalOverlay");
  }

  function renderWishlistTab(box) {
    box.innerHTML = `
      <div class="account-card">
        <div class="acc-section-head">
          <h2>Saved Wishlist (${wishlistProducts.length})</h2>
        </div>
        ${wishlistProducts.length
          ? `<div class="acc-wish-grid">
              ${wishlistProducts
                .map(
                  (p) => `<article class="acc-wish-card">
                    <img src="${esc(imgSrc(p.image))}" alt="${esc(p.name)}" onerror="this.src='/assets/images/placeholder-marble.svg'" />
                    <div class="acc-wish-body">
                      <strong style="color:var(--jade);display:block;">${esc(p.name)}</strong>
                      <div style="font-size:13.5px;font-weight:700;margin:4px 0 8px;">${money(p.price)}</div>
                      <div style="display:flex;gap:0.4rem;">
                        <button type="button" class="btn btn-xs btn-primary" data-wish-cart="${esc(p.id)}">Add to Bag</button>
                        <button type="button" class="btn btn-xs btn-outline" data-wish-rem="${esc(p.id)}">Remove</button>
                      </div>
                    </div>
                  </article>`
                )
                .join("")}
            </div>`
          : `<div class="empty-state"><h4>Your wishlist is empty</h4><p>Save your favorite handcrafted pieces from the storefront.</p><a href="/#catalog" class="btn btn-sm btn-primary">Browse Products</a></div>`
        }
      </div>
    `;

    $$("[data-wish-cart]", box).forEach((b) => {
      b.onclick = async () => {
        try {
          await api("/api/customer/cart/items", { method: "POST", body: { productId: b.dataset.wishCart, qty: 1, mode: "add" } });
          toast("Added to your persistent shopping bag!");
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-wish-rem]", box).forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api("/api/customer/wishlist/toggle", { method: "POST", body: { productId: b.dataset.wishRem } });
          wishlistProducts = res.wishlistProducts || [];
          renderWishlistTab(box);
          toast("Removed from wishlist.");
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function renderSettingsTab(box) {
    box.innerHTML = `
      <div class="account-card">
        <div class="acc-section-head">
          <h2>Account Settings</h2>
        </div>
        <div class="order-box" style="margin-bottom:1rem;">
          <strong style="color:var(--jade);display:block;margin-bottom:4px;">Sign Out</strong>
          <p style="font-size:13px;color:var(--ink-soft);margin:0 0 0.75rem;">Securely end your session on this device. Your saved cart, addresses, and orders remain safely stored.</p>
          <button type="button" class="btn btn-sm btn-outline" id="settingsLogoutBtn">Sign Out of My Account</button>
        </div>
        <div class="order-box" style="border-color:rgba(158,69,50,0.35);background:var(--carnelian-soft);">
          <strong style="color:var(--carnelian);display:block;margin-bottom:4px;">Danger Zone — Delete Account</strong>
          <p style="font-size:13px;color:var(--ink-soft);margin:0 0 0.75rem;">Permanently delete your profile, saved addresses, cart, and wishlist.</p>
          <button type="button" class="btn btn-sm" style="background:var(--carnelian);color:#fff;" id="openDeleteAccBtn">Delete My Account</button>
        </div>
      </div>
    `;
    $("#settingsLogoutBtn").onclick = doLogout;
    $("#openDeleteAccBtn").onclick = () => openModal("deleteAccOverlay");
  }

  async function doLogout() {
    await api("/api/customer/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/";
  }

  async function boot() {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    if (["profile", "orders", "addresses", "wishlist", "settings"].includes(tabParam)) {
      activeTab = tabParam;
    }

    const authCfg = await fetch("/api/customer/auth/config", { cache: "no-store" })
      .then((r) => r.json())
      .catch(() => ({ googleAuthConfigured: false }));

    const me = await api("/api/customer/me").catch(() => ({ authenticated: false }));
    $("#accountLoading").hidden = true;

    if (!me.authenticated || !me.user) {
      $("#accountGate").hidden = false;
      if (!authCfg.googleAuthConfigured) {
        const notice = $("#gateNotice");
        notice.hidden = false;
        notice.innerHTML = "<strong>Google Sign-In setup pending:</strong> Configure <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in your Netlify environment variables.";
      }
      $("#gateGoogleBtn").onclick = () => {
        window.location.href = `/api/customer/auth/google/start?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      };
      return;
    }

    user = me.user;
    addresses = me.addresses || [];
    wishlistProducts = me.wishlistProducts || [];
    const ordersRes = await api("/api/customer/orders").catch(() => ({ orders: [] }));
    orders = ordersRes.orders || [];

    $("#topSignOutBtn").hidden = false;
    $("#topSignOutBtn").onclick = doLogout;
    $("#accountLayout").hidden = false;
    renderActiveTab();

    const orderParam = params.get("order");
    if (orderParam && orders.some((o) => o.id === orderParam)) {
      openOrderDetail(orderParam);
    }

    $$(".acc-nav-btn").forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        renderActiveTab();
      };
    });

    $("#deleteAccForm").onsubmit = async (e) => {
      e.preventDefault();
      const val = $("#deleteConfirmInput").value.trim();
      if (val !== "DELETE") {
        toast("Please type DELETE to confirm.");
        return;
      }
      try {
        await api("/api/customer/account", { method: "DELETE", body: { confirm: "DELETE" } });
        toast("Your account has been deleted.");
        setTimeout(() => { window.location.href = "/"; }, 600);
      } catch (err) {
        toast(err.message);
      }
    };

    document.addEventListener("click", (e) => {
      const cl = e.target.closest("[data-close]");
      if (cl) closeModal(cl.dataset.close);
      if (e.target.classList.contains("overlay")) closeModal(e.target.id);
    });
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
