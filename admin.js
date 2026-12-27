/* ==========================================================================
   TAJLINK HANDICRAFT — Dedicated /admin Seller Dashboard Logic
   Password-protected via /api/auth/login (scrypt + Bearer session tokens)
   ========================================================================== */

(() => {
  "use strict";

  const TOKEN_KEY = "tajlink_owner_token_v1";
  const STATUS_FLOW = [
    "Order Placed",
    "Payment Confirmed",
    "Processing",
    "Shipped",
    "Out for Delivery",
    "Delivered"
  ];
  const ALL_ORDER_STATUSES = [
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
  const PAYMENT_STATUSES = ["Pending", "Paid", "Failed", "Refunded"];
  const COURIERS = ["Delhivery", "BlueDart Express", "DTDC", "India Post", "Shiprocket", "XpressBees", "Ecom Express", "Self / Local"];

  let token = "";
  try {
    token = sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    token = "";
  }

  let dash = {
    settings: {},
    categories: [],
    products: [],
    orders: [],
    reviews: [],
    tickets: [],
    customers: [],
    unread: { orders: 0, products: 0, categories: 0, reviews: 0, tickets: 0 },
    stats: {},
    server: {}
  };

  let activeView = "orders";
  let orderFilter = "all";
  let orderSearch = "";
  let customerSearch = "";
  let prodSearch = "";
  let prodCatFilter = "all";
  let prodStockFilter = "all";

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

  function setToken(t) {
    token = t || "";
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore storage restrictions
    }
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

  function imgSrc(url) {
    if (!url) return "/assets/images/placeholder-marble.svg";
    if (url.startsWith("http") || url.startsWith("data:") || url.startsWith("/")) return url;
    return "/" + url;
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (token) headers.Authorization = `Bearer ${token}`;
    const fetchOpts = { ...opts, headers };
    if (fetchOpts.body && typeof fetchOpts.body !== "string") {
      fetchOpts.body = JSON.stringify(fetchOpts.body);
    }
    const res = await fetch(path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && path !== "/api/auth/login") {
        setToken("");
        showAuthScreen("Your session expired. Please sign in again.");
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function showAuthScreen(errMsg = "") {
    $("#adminAuthScreen").hidden = false;
    $("#adminShell").hidden = true;
    $("#adminLoginError").textContent = errMsg;
    $("#adminPinInput").value = "";
    setTimeout(() => $("#adminPinInput").focus(), 80);
  }

  function showDashboard() {
    $("#adminAuthScreen").hidden = true;
    $("#adminShell").hidden = false;
  }

  async function loadDashboard() {
    dash = await api("/api/admin/dashboard");
    await markViewSeen(activeView);
    updateChrome();
    renderView();
  }

  async function markViewSeen(view) {
    const trackable = new Set(["orders", "products", "categories", "reviews", "tickets"]);
    if (!trackable.has(view)) return;
    if (!dash.unread || !dash.unread[view]) return;
    try {
      const res = await api("/api/admin/notifications/seen", {
        method: "POST",
        body: { section: view }
      });
      dash.unread = res.unread;
    } catch {
      // Non-blocking: ignore if offline
    }
  }

  function updateChrome() {
    $("#sbBrandName").textContent = dash.settings.businessName || "Tajlink Handicraft";
    const srv = dash.server || {};
    $("#adminServerMeta").textContent = `${srv.engine || "SQLite WAL"} · Uptime ${srv.uptimeSeconds || 0}s · Cache hits ${srv.cacheHits || 0} · RAM ${srv.memoryRssMb || 0} MB`;

    const unread = dash.unread || { orders: 0, products: 0, categories: 0, reviews: 0, tickets: 0 };

    const setBadge = (sel, count) => {
      const el = $(sel);
      if (!el) return;
      const n = Number(count) || 0;
      el.textContent = n;
      el.hidden = n <= 0;
    };

    setBadge("#navCountOrders", unread.orders);
    setBadge("#navCountCustomers", (dash.customers || []).length);
    setBadge("#navCountLowStock", unread.products);
    setBadge("#navCountCats", unread.categories);
    setBadge("#navCountReviews", unread.reviews);
    setBadge("#navCountTickets", unread.tickets);

    $$(".admin-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === activeView));
    const titles = {
      orders: "Order Management",
      customers: "Registered Customers",
      products: "Products & Stock",
      categories: "Categories",
      reviews: "Customer Reviews",
      tickets: "Tickets & Custom Quotes",
      settings: "Settings & Password"
    };
    $("#adminViewTitle").textContent = titles[activeView] || "Seller Admin";
  }

  function statusClass(s) {
    return "st-" + String(s || "placed").toLowerCase();
  }

  function payClass(s) {
    return "pay-" + String(s || "pending").toLowerCase();
  }

  function getNextStatus(cur) {
    const idx = STATUS_FLOW.indexOf(cur);
    if (idx >= 0 && idx < STATUS_FLOW.length - 1) return STATUS_FLOW[idx + 1];
    return null;
  }

  function buildPipelineHtml(status) {
    if (status === "Cancelled" || status === "Refunded") {
      return `<div class="pipeline" style="grid-template-columns:1fr;">
        <div class="pipe-step cancelled">✕ Order ${esc(status)}</div>
      </div>`;
    }
    const idx = STATUS_FLOW.indexOf(status);
    return `<div class="pipeline">
      ${STATUS_FLOW.map((step, i) => {
      const cls = i < idx ? "done" : i === idx ? "current" : "";
      const mark = i < idx ? "✓" : i === idx ? "●" : "○";
      return `<div class="pipe-step ${cls}">${mark} ${step}</div>`;
    }).join("")}
    </div>`;
  }

  function renderView() {
    const box = $("#adminContent");
    if (activeView === "orders") renderOrdersView(box);
    else if (activeView === "customers") renderCustomersView(box);
    else if (activeView === "products") renderProductsView(box);
    else if (activeView === "categories") renderCategoriesView(box);
    else if (activeView === "reviews") renderReviewsView(box);
    else if (activeView === "tickets") renderTicketsView(box);
    else renderSettingsView(box);
  }

  /* ================== REGISTERED CUSTOMERS VIEW ================== */
  function renderCustomersView(box) {
    const list = dash.customers || [];
    const q = customerSearch.trim().toLowerCase();
    const filtered = q
      ? list.filter((c) => [c.fullName, c.email, c.phone].join(" ").toLowerCase().includes(q))
      : list;

    box.innerHTML = `
      <div class="admin-kpis">
        <div class="akpi"><small>Registered Customers</small><strong>${list.length}</strong></div>
        <div class="akpi accent"><small>With Orders</small><strong>${list.filter((c) => c.orderCount > 0).length}</strong></div>
        <div class="akpi"><small>Total Customer Spend</small><strong>${money(list.reduce((s, c) => s + Number(c.totalSpent || 0), 0))}</strong></div>
      </div>

      <div class="admin-toolbar">
        <input type="search" class="input-clean" id="custSearchInp" style="min-width:280px;" placeholder="Search by name, Gmail, or phone..." value="${esc(customerSearch)}" />
        <span style="font-size:12.5px;color:var(--ink-muted);">Showing ${filtered.length} of ${list.length} customer(s)</span>
      </div>

      <div class="order-card" style="padding:0;overflow:auto;">
        ${filtered.length
          ? `<table class="admin-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Google Email</th>
                  <th>Phone</th>
                  <th>Orders</th>
                  <th>Total Spent</th>
                  <th>Last Login</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map(
                    (c) => `<tr>
                      <td>
                        <div style="display:flex;align-items:center;gap:0.55rem;">
                          ${c.profilePicture
                            ? `<img src="${esc(c.profilePicture)}" alt="" style="width:30px;height:30px;border-radius:50%;object-fit:cover;" referrerpolicy="no-referrer" />`
                            : `<div style="width:30px;height:30px;border-radius:50%;background:var(--jade);color:var(--brass-light);display:grid;place-items:center;font-size:12px;font-weight:700;">${esc((c.fullName || "C")[0].toUpperCase())}</div>`
                          }
                          <strong>${esc(c.fullName)}</strong>
                        </div>
                      </td>
                      <td>${esc(c.email)}</td>
                      <td>${esc(c.phone || "—")}</td>
                      <td><strong>${c.orderCount || 0}</strong></td>
                      <td>${money(c.totalSpent || 0)}</td>
                      <td style="font-size:12px;color:var(--ink-muted);">${c.lastLoginAt ? new Date(c.lastLoginAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—"}</td>
                      <td><button type="button" class="btn btn-xs btn-outline" data-cust-detail="${esc(c.id)}">View</button></td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
          : `<div class="empty-state" style="padding:2rem;"><h4>No customers found</h4><p>Registered Google sign-in customers will appear here.</p></div>`
        }
      </div>
    `;

    const sInp = $("#custSearchInp", box);
    if (sInp) {
      sInp.oninput = (e) => {
        customerSearch = e.target.value;
        renderCustomersView(box);
      };
    }

    $$("[data-cust-detail]", box).forEach((btn) => {
      btn.onclick = async () => {
        try {
          const data = await api(`/api/admin/customers/${encodeURIComponent(btn.dataset.custDetail)}`);
          const c = data.customer;
          $("#admCustTitle").textContent = c.fullName || c.email;
          $("#admCustBody").innerHTML = `
            <div style="display:flex;gap:0.85rem;align-items:center;margin-bottom:1rem;">
              ${c.profilePicture
                ? `<img src="${esc(c.profilePicture)}" alt="" style="width:48px;height:48px;border-radius:50%;object-fit:cover;" referrerpolicy="no-referrer" />`
                : `<div style="width:48px;height:48px;border-radius:50%;background:var(--jade);color:var(--brass-light);display:grid;place-items:center;font-size:18px;font-weight:700;">${esc((c.fullName || "C")[0].toUpperCase())}</div>`
              }
              <div>
                <strong style="font-size:16px;color:var(--jade);">${esc(c.fullName)}</strong>
                <div style="font-size:13px;color:var(--ink-soft);">${esc(c.email)} ${c.emailVerified ? `<span class="badge-chip badge-ok" style="font-size:9.5px;padding:1px 6px;">Verified</span>` : ""}</div>
                <div style="font-size:12px;color:var(--ink-muted);">Phone: ${esc(c.phone || "Not set")} · Wishlist: ${data.wishlistCount || 0} item(s)</div>
              </div>
            </div>
            <h4 style="margin:0.8rem 0 0.4rem;color:var(--jade);font-size:14px;">Saved Addresses (${(data.addresses || []).length})</h4>
            ${(data.addresses || []).length
              ? data.addresses
                  .map(
                    (a) => `<div class="order-box" style="margin-bottom:0.5rem;font-size:12.5px;">
                      <strong>${esc(a.fullName)}</strong> (${esc(a.addressType)}) ${a.isDefault ? `<span class="badge-chip badge-brass" style="font-size:9.5px;padding:1px 6px;">Default</span>` : ""}<br/>
                      ${esc(a.houseLine)}${a.streetArea ? ", " + esc(a.streetArea) : ""}, ${esc(a.city)}, ${esc(a.state)} — ${esc(a.pincode)}<br/>
                      Phone: ${esc(a.phone)}
                    </div>`
                  )
                  .join("")
              : `<div style="font-size:12.5px;color:var(--ink-muted);">No saved addresses.</div>`
            }
            <h4 style="margin:1rem 0 0.4rem;color:var(--jade);font-size:14px;">Order History (${(data.orders || []).length})</h4>
            ${(data.orders || []).length
              ? data.orders
                  .map(
                    (o) => `<div class="order-box" style="margin-bottom:0.5rem;font-size:12.5px;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                      <div><strong>${esc(o.id)}</strong> · ${new Date(o.date).toLocaleDateString("en-IN")}<br/><span style="color:var(--ink-muted);">${esc(o.status)} · ${esc(o.paymentStatus)}</span></div>
                      <strong>${money(o.total)}</strong>
                    </div>`
                  )
                  .join("")
              : `<div style="font-size:12.5px;color:var(--ink-muted);">No orders placed yet.</div>`
            }
          `;
          openModal("admCustOverlay");
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  /* ================== ORDERS MANAGEMENT VIEW ================== */
  function renderOrdersView(box) {
    const st = dash.stats || {};
    const q = orderSearch.trim().toLowerCase();
    const filtered = dash.orders.filter((o) => {
      if (orderFilter !== "all" && o.status !== orderFilter) return false;
      if (!q) return true;
      const hay = [
        o.id, o.customer.name, o.customer.phone, o.customer.email,
        o.address.city, o.address.state, o.address.pincode,
        o.trackingNumber, o.courier, o.paymentStatus
      ].join(" ").toLowerCase();
      return hay.includes(q);
    });

    box.innerHTML = `
      <div class="admin-kpis">
        <div class="akpi"><small>New Placed</small><strong>${st.placed ?? 0}</strong></div>
        <div class="akpi"><small>Packed</small><strong>${st.packed ?? 0}</strong></div>
        <div class="akpi"><small>Shipped</small><strong>${st.shipped ?? 0}</strong></div>
        <div class="akpi"><small>Delivered</small><strong>${st.delivered ?? 0}</strong></div>
        <div class="akpi warn-card"><small>Low Stock (≤5)</small><strong>${st.lowStock ?? 0}</strong></div>
        <div class="akpi accent"><small>Total Revenue</small><strong>${money(st.revenue)}</strong></div>
      </div>

      <div class="admin-toolbar">
        <div class="status-pills">
          ${["all", ...ALL_ORDER_STATUSES]
        .map((s) => {
          const label = s === "all" ? `All (${dash.orders.length})` : `${s} (${dash.orders.filter((o) => o.status === s).length})`;
          return `<button class="s-pill ${orderFilter === s ? "active" : ""}" data-ofilt="${esc(s)}">${esc(label)}</button>`;
        })
        .join("")}
        </div>
        <input type="search" class="input-clean" id="orderSearchInp" style="min-width:250px;" placeholder="Search Order ID, name, phone, PIN, tracking..." value="${esc(orderSearch)}" />
      </div>

      <div id="ordersListContainer">
        ${filtered.length
        ? filtered
          .map((o) => {
            const nextStep = getNextStatus(o.status);
            const cleanPhone = String(o.customer.phone || "").replace(/\D/g, "");
            const waPhone = cleanPhone.length === 10 ? "91" + cleanPhone : cleanPhone;
            const waMsg = encodeURIComponent(
              `Hello ${o.customer.name}, update from ${dash.settings.businessName || "Tajlink Handicraft"} for order ${o.id}:\nStatus: ${o.status}${o.trackingNumber ? `\nCourier: ${o.courier || "Standard"}\nTracking No: ${o.trackingNumber}` : ""}`
            );
            return `
                  <article class="order-card" data-oid="${esc(o.id)}">
                    <div class="order-card-head">
                      <div>
                        <span class="order-id-big">${esc(o.id)}</span>
                        <span style="font-size:12px;color:var(--ink-muted);margin-left:0.65rem;">
                          ${new Date(o.date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                        </span>
                      </div>
                      <div class="order-badges">
                        <span class="badge-chip ${statusClass(o.status)}">${esc(o.status)}</span>
                        <span class="badge-chip ${payClass(o.paymentStatus)}">Payment: ${esc(o.paymentStatus)}</span>
                        <strong style="font-size:16px;color:var(--jade);margin-left:0.3rem;">${money(o.total)}</strong>
                      </div>
                    </div>

                    ${buildPipelineHtml(o.status)}

                    <div class="order-grid">
                      <div class="order-col">
                        <h5>Customer &amp; Shipping Address</h5>
                        <div style="font-weight:700;color:var(--jade);font-size:14px;">
                          ${esc(o.customer.name)}
                          ${o.userId ? `<span class="badge-chip badge-ok" style="margin-left:4px;font-size:9.5px;padding:1px 6px;">Verified Account</span>` : ""}
                        </div>
                        ${o.returnReason ? `<div style="margin-top:6px;font-size:12px;background:var(--carnelian-soft);color:var(--carnelian);padding:5px 8px;border-radius:6px;">Return Reason: ${esc(o.returnReason)}</div>` : ""}
                        <div style="margin:3px 0;">
                          <a href="tel:${esc(o.customer.phone)}" style="color:var(--jade);font-weight:600;">${esc(o.customer.phone)}</a>
                          · <a href="mailto:${esc(o.customer.email)}" style="color:var(--ink-soft);">${esc(o.customer.email)}</a>
                        </div>
                        <div style="margin-top:6px;line-height:1.5;color:var(--ink-soft);">
                          ${esc(o.address.line1)}${o.address.area ? ", " + esc(o.address.area) : ""}<br/>
                          ${esc(o.address.city)}, ${esc(o.address.state)} — <strong>${esc(o.address.pincode)}</strong>
                          <span class="badge-chip badge-jade" style="margin-left:4px;font-size:9.5px;padding:2px 6px;">${esc(o.address.type || "Home")}</span>
                        </div>
                        ${o.address.notes ? `<div style="margin-top:6px;font-size:12px;background:var(--warn-soft);color:var(--warn);padding:5px 8px;border-radius:6px;">Note: ${esc(o.address.notes)}</div>` : ""}
                      </div>

                      <div class="order-col">
                        <h5>Items (${o.items.reduce((s, i) => s + i.qty, 0)}) · ${esc(o.paymentMethod)}</h5>
                        ${o.items
                .map(
                  (it) => `<div class="order-item-row">
                              <img src="${esc(imgSrc(it.image))}" alt="" onerror="this.src='/assets/images/placeholder-marble.svg'" />
                              <div style="flex:1;min-width:0;">
                                <div style="font-weight:600;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.name)}</div>
                                <div style="font-size:11.5px;color:var(--ink-muted);">Qty ${it.qty} × ${money(it.price)}</div>
                              </div>
                              <strong>${money(it.price * it.qty)}</strong>
                            </div>`
                )
                .join("")}
                        <div style="border-top:1px solid var(--line);margin-top:6px;padding-top:6px;font-size:12px;color:var(--ink-soft);">
                          Subtotal ${money(o.subtotal)}
                          ${o.discount ? ` · Disc −${money(o.discount)}` : ""}
                          · Ship ${o.shipping ? money(o.shipping) : "FREE"}
                        </div>
                      </div>

                      <div class="order-col">
                        <h5>Fulfillment, Payment &amp; Tracking</h5>
                        <div class="control-grid">
                          <div>
                            <label>Order Status</label>
                            <select class="select-clean" data-ostatus="${esc(o.id)}">
                              ${ALL_ORDER_STATUSES.map((s) => `<option ${o.status === s ? "selected" : ""}>${s}</option>`).join("")}
                            </select>
                          </div>
                          <div>
                            <label>Payment Status</label>
                            <select class="select-clean" data-opay="${esc(o.id)}">
                              ${PAYMENT_STATUSES.map((p) => `<option ${o.paymentStatus === p ? "selected" : ""}>${p}</option>`).join("")}
                            </select>
                          </div>
                          <div>
                            <label>Courier Partner</label>
                            <input list="courierList" class="input-clean" data-ocourier="${esc(o.id)}" value="${esc(o.courier || "")}" placeholder="e.g. Delhivery" />
                          </div>
                          <div>
                            <label>Tracking Number</label>
                            <input type="text" class="input-clean" data-otrack="${esc(o.id)}" value="${esc(o.trackingNumber || "")}" placeholder="AWB / Tracking ID" />
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-top:0.65rem;flex-wrap:wrap;">
                          <label style="display:inline-flex;align-items:center;gap:0.35rem;font-size:11.5px;color:var(--ink-muted);margin:0;">
                            <input type="checkbox" data-orestock="${esc(o.id)}" />
                            Restock items if Cancelled/Refunded
                          </label>
                          <button class="btn btn-xs btn-primary" data-osave="${esc(o.id)}">Save Update</button>
                        </div>
                      </div>
                    </div>

                    <div class="order-card-foot">
                      <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                        ${o.trackingNumber
                ? `<span class="track-badge">🚚 ${esc(o.courier || "Courier")}: <strong>${esc(o.trackingNumber)}</strong>
                                 <button type="button" data-copy="${esc(o.trackingNumber)}" title="Copy tracking number" style="font-size:12px;">⧉</button>
                               </span>`
                : `<span style="font-size:12px;color:var(--ink-muted);">No tracking number added yet</span>`
              }
                      </div>
                      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                        ${nextStep
                ? `<button class="btn btn-xs btn-brass" data-oadvance="${esc(o.id)}" data-next="${esc(nextStep)}">Mark as ${esc(nextStep)} →</button>`
                : ""
              }
                        <a class="btn btn-xs btn-outline" href="https://wa.me/${esc(waPhone)}?text=${waMsg}" target="_blank" rel="noopener">WhatsApp Update</a>
                        <button class="btn btn-xs btn-outline" data-oinvoice="${esc(o.id)}">Invoice</button>
                      </div>
                    </div>
                  </article>`;
          })
          .join("")
        : `<div class="order-card empty-state"><h4>No matching orders</h4><p>Try clearing the filter or search query.</p></div>`
      }
      </div>

      <datalist id="courierList">
        ${COURIERS.map((c) => `<option value="${esc(c)}"></option>`).join("")}
      </datalist>
    `;

    $$("[data-ofilt]", box).forEach((b) => {
      b.onclick = () => {
        orderFilter = b.dataset.ofilt;
        renderOrdersView(box);
      };
    });

    const sInp = $("#orderSearchInp", box);
    sInp.oninput = (e) => {
      orderSearch = e.target.value;
      const caret = e.target.selectionStart;
      renderOrdersView(box);
      const next = $("#orderSearchInp", box);
      if (next) {
        next.focus();
        next.setSelectionRange(caret, caret);
      }
    };

    $$("[data-osave]", box).forEach((btn) => {
      btn.onclick = async () => {
        const oid = btn.dataset.osave;
        const status = $(`[data-ostatus="${oid}"]`, box).value;
        const paymentStatus = $(`[data-opay="${oid}"]`, box).value;
        const courier = $(`[data-ocourier="${oid}"]`, box).value.trim();
        const trackingNumber = $(`[data-otrack="${oid}"]`, box).value.trim();
        const restock = $(`[data-orestock="${oid}"]`, box).checked;
        await saveOrderUpdate(oid, { status, paymentStatus, courier, trackingNumber, restock });
      };
    });

    $$("[data-oadvance]", box).forEach((btn) => {
      btn.onclick = async () => {
        const oid = btn.dataset.oadvance;
        const nextStatus = btn.dataset.next;
        const courier = $(`[data-ocourier="${oid}"]`, box).value.trim();
        const trackingNumber = $(`[data-otrack="${oid}"]`, box).value.trim();
        const paymentStatus = $(`[data-opay="${oid}"]`, box).value;
        await saveOrderUpdate(oid, { status: nextStatus, paymentStatus, courier, trackingNumber });
      };
    });

    $$("[data-copy]", box).forEach((btn) => {
      btn.onclick = () => {
        navigator.clipboard?.writeText(btn.dataset.copy).catch(() => { });
        toast(`Copied tracking number: ${btn.dataset.copy}`);
      };
    });

    $$("[data-oinvoice]", box).forEach((btn) => {
      btn.onclick = () => openInvoice(btn.dataset.oinvoice);
    });
  }

  async function saveOrderUpdate(orderId, payload) {
    try {
      const res = await api(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH",
        body: payload
      });
      await loadDashboard();
      toast(`Order ${orderId} updated → ${res.order.status} (Payment: ${res.order.paymentStatus})`);
    } catch (err) {
      toast(err.message);
    }
  }

  /* ================== PRODUCTS & STOCK VIEW ================== */
  function renderProductsView(box) {
    const editableCats = dash.categories.filter((c) => c.id !== "all");
    const q = prodSearch.trim().toLowerCase();
    const list = dash.products.filter((p) => {
      if (prodCatFilter !== "all" && p.category !== prodCatFilter) return false;
      if (prodStockFilter === "low" && !(p.stock > 0 && p.stock <= 5)) return false;
      if (prodStockFilter === "out" && p.stock > 0) return false;
      if (!q) return true;
      return [p.name, p.subtitle, p.sku, p.category].join(" ").toLowerCase().includes(q);
    });

    box.innerHTML = `
      <div class="admin-toolbar">
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
          <input type="search" id="prodSearchInp" class="input-clean" placeholder="Search product name or SKU..." value="${esc(prodSearch)}" style="min-width:220px;" />
          <select id="prodCatSel" class="select-clean">
            <option value="all">All Categories</option>
            ${editableCats.map((c) => `<option value="${esc(c.id)}" ${prodCatFilter === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>
          <select id="prodStockSel" class="select-clean">
            <option value="all" ${prodStockFilter === "all" ? "selected" : ""}>All Stock Levels</option>
            <option value="low" ${prodStockFilter === "low" ? "selected" : ""}>Low Stock (1–5)</option>
            <option value="out" ${prodStockFilter === "out" ? "selected" : ""}>Out of Stock (0)</option>
          </select>
        </div>
        <button class="btn btn-sm btn-primary" id="pvAddProdBtn">+ Add New Product</button>
      </div>

      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              <th>Price (₹)</th>
              <th>MRP (₹)</th>
              <th>Stock</th>
              <th>MOQ</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${list
        .map((p) => {
          const stBadge =
            p.stock <= 0
              ? `<span class="badge-chip badge-danger">Out of Stock</span>`
              : p.stock <= 5
                ? `<span class="badge-chip badge-warn">Low Stock</span>`
                : `<span class="badge-chip badge-ok">In Stock</span>`;
          return `<tr>
                  <td>
                    <div class="admin-prod-cell">
                      <img src="${esc(imgSrc(p.image))}" alt="" onerror="this.src='/assets/images/placeholder-marble.svg'" />
                      <div>
                        <div style="font-weight:700;color:var(--jade);">${esc(p.name)}</div>
                        <div style="font-size:11.5px;color:var(--ink-muted);">${esc(p.sku || "")} · per ${esc(p.unit || "Piece")}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <select class="select-clean" style="padding:5px 7px;font-size:12px;" data-pcat="${esc(p.id)}">
                      ${editableCats.map((c) => `<option value="${esc(c.id)}" ${p.category === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
                    </select>
                  </td>
                  <td><input type="number" min="1" class="price-edit-input" data-pprice="${esc(p.id)}" value="${esc(p.price)}" /></td>
                  <td><input type="number" min="0" class="price-edit-input" data-pmrp="${esc(p.id)}" value="${esc(p.mrp || 0)}" /></td>
                  <td><input type="number" min="0" class="price-edit-input" style="width:68px;" data-pstock="${esc(p.id)}" value="${esc(p.stock)}" /></td>
                  <td><input type="number" min="1" class="price-edit-input" style="width:58px;" data-pmoq="${esc(p.id)}" value="${esc(p.moq || 1)}" /></td>
                  <td>${stBadge}</td>
                  <td>
                    <div style="display:flex;gap:0.35rem;">
                      <button class="btn btn-xs btn-primary" data-psave="${esc(p.id)}">Save</button>
                      <button class="btn btn-xs btn-outline" data-pedit="${esc(p.id)}">Edit</button>
                      <button class="btn btn-xs btn-danger" data-pdel="${esc(p.id)}">Del</button>
                    </div>
                  </td>
                </tr>`;
        })
        .join("")}
          </tbody>
        </table>
      </div>
    `;

    $("#pvAddProdBtn").onclick = () => openProductModal(null);
    $("#prodCatSel").onchange = (e) => {
      prodCatFilter = e.target.value;
      renderProductsView(box);
    };
    $("#prodStockSel").onchange = (e) => {
      prodStockFilter = e.target.value;
      renderProductsView(box);
    };
    $("#prodSearchInp").oninput = (e) => {
      prodSearch = e.target.value;
      const c = e.target.selectionStart;
      renderProductsView(box);
      const n = $("#prodSearchInp", box);
      if (n) {
        n.focus();
        n.setSelectionRange(c, c);
      }
    };

    $$("[data-psave]", box).forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.psave;
        try {
          await api(`/api/admin/products/${encodeURIComponent(id)}/quick`, {
            method: "PATCH",
            body: {
              category: $(`[data-pcat="${id}"]`, box).value,
              price: Number($(`[data-pprice="${id}"]`, box).value),
              mrp: Number($(`[data-pmrp="${id}"]`, box).value),
              stock: Number($(`[data-pstock="${id}"]`, box).value),
              moq: Number($(`[data-pmoq="${id}"]`, box).value)
            }
          });
          await loadDashboard();
          toast("Product & stock updated live!");
        } catch (err) {
          toast(err.message);
        }
      };
    });

    $$("[data-pedit]", box).forEach((btn) => {
      btn.onclick = () => openProductModal(btn.dataset.pedit);
    });

    $$("[data-pdel]", box).forEach((btn) => {
      btn.onclick = async () => {
        const p = dash.products.find((x) => x.id === btn.dataset.pdel);
        if (!p || !confirm(`Delete "${p.name}" permanently?`)) return;
        try {
          await api(`/api/admin/products/${encodeURIComponent(p.id)}`, { method: "DELETE" });
          await loadDashboard();
          toast(`Deleted ${p.name}.`);
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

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

  function openProductModal(productId) {
    const editableCats = dash.categories.filter((c) => c.id !== "all");
    const p = productId
      ? dash.products.find((x) => x.id === productId)
      : {
        name: "",
        subtitle: "",
        category: (editableCats[0] || { id: "decor" }).id,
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
        specs: { Material: "White Makrana Marble", Craft: "Handcrafted in Agra", Origin: "Agra, Uttar Pradesh" }
      };
    if (!p) return;

    $("#admProdTitle").textContent = productId ? `Edit Product — ${p.name}` : "Add New Product";
    $("#admProdBody").innerHTML = `
      <form id="admProdForm" class="form-grid">
        <div class="form-group full">
          <label>Product Image (uploads directly to server ./uploads/)</label>
          <div class="img-upload-drop">
            <div class="img-preview-box"><img id="apImgPrev" src="${esc(imgSrc(p.image))}" alt="Preview" onerror="this.src='/assets/images/placeholder-marble.svg'" /></div>
            <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:0.45rem;">
              <input type="file" id="apImgFile" accept="image/*" />
              <input type="text" name="image" id="apImgUrl" class="input-clean" value="${esc(p.image)}" placeholder="Or paste image URL / path..." />
            </div>
          </div>
        </div>
        <div class="form-group"><label>Product Name *</label><input name="name" class="input-clean" required value="${esc(p.name)}" /></div>
        <div class="form-group"><label>Short Subtitle</label><input name="subtitle" class="input-clean" value="${esc(p.subtitle || "")}" /></div>
        <div class="form-group">
          <label>Category *</label>
          <div style="display:flex;gap:0.4rem;">
            <select name="category" id="apCatSel" class="select-clean" style="flex:1;">
              ${editableCats.map((c) => `<option value="${esc(c.id)}" ${p.category === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-xs btn-outline" id="apToggleCat">+ New</button>
          </div>
          <div class="cat-quick-add" id="apNewCatWrap" hidden>
            <input type="text" id="apNewCatInp" class="input-clean" style="flex:1;padding:6px 9px;" placeholder="New category..." />
            <button type="button" class="btn btn-xs btn-brass" id="apCreateCatBtn">Add</button>
          </div>
        </div>
        <div class="form-group"><label>Unit</label>
          <select name="unit" class="select-clean">
            ${["Piece", "Bottle", "Set", "Pair", "Box"].map((u) => `<option ${p.unit === u ? "selected" : ""}>${u}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Selling Price (₹) *</label><input type="number" min="1" name="price" class="input-clean" required value="${esc(p.price)}" /></div>
        <div class="form-group"><label>MRP (₹)</label><input type="number" min="0" name="mrp" class="input-clean" value="${esc(p.mrp || 0)}" /></div>
        <div class="form-group"><label>Stock Quantity *</label><input type="number" min="0" name="stock" class="input-clean" required value="${esc(p.stock)}" /></div>
        <div class="form-group"><label>MOQ</label><input type="number" min="1" name="moq" class="input-clean" value="${esc(p.moq || 1)}" /></div>
        <div class="form-group"><label>SKU</label><input name="sku" class="input-clean" value="${esc(p.sku || "")}" /></div>
        <div class="form-group"><label>Badge (optional)</label><input name="badge" class="input-clean" value="${esc(p.badge || "")}" /></div>
        <div class="form-group full"><label>Description *</label><textarea name="description" class="textarea-clean" required>${esc(p.description || "")}</textarea></div>
        <div class="form-group"><label>Material</label><input name="material" class="input-clean" value="${esc((p.specs && p.specs.Material) || "White Makrana Marble")}" /></div>
        <div class="form-group"><label>Craft</label><input name="craft" class="input-clean" value="${esc((p.specs && p.specs.Craft) || "Handcrafted in Agra")}" /></div>
        <div class="form-group full" style="flex-direction:row;align-items:center;gap:0.5rem;">
          <input type="checkbox" id="apFeatured" name="featured" ${p.featured ? "checked" : ""} />
          <label for="apFeatured" style="margin:0;">Feature at top of storefront</label>
        </div>
        <div class="form-group full" style="display:flex;flex-direction:row;justify-content:flex-end;gap:0.6rem;">
          <button type="button" class="btn btn-outline" data-close="admProdOverlay">Cancel</button>
          <button type="submit" class="btn btn-primary">${productId ? "Save Changes" : "Publish Product"}</button>
        </div>
      </form>
    `;

    $("#apImgUrl").oninput = (e) => ($("#apImgPrev").src = imgSrc(e.target.value));
    $("#apImgFile").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const dataUrl = await resizeImageToDataUrl(f);
        const uploaded = await api("/api/admin/upload", { method: "POST", body: { dataUrl } });
        $("#apImgUrl").value = uploaded.url;
        $("#apImgPrev").src = imgSrc(uploaded.url);
        toast("Image uploaded to server!");
      } catch (err) {
        toast(err.message);
      }
    };

    $("#apToggleCat").onclick = () => {
      const w = $("#apNewCatWrap");
      w.hidden = !w.hidden;
      if (!w.hidden) $("#apNewCatInp").focus();
    };
    $("#apCreateCatBtn").onclick = async () => {
      const label = $("#apNewCatInp").value.trim();
      if (!label) return;
      try {
        const res = await api("/api/admin/categories", { method: "POST", body: { label } });
        dash.categories = res.categories;
        const cats = dash.categories.filter((c) => c.id !== "all");
        const sel = $("#apCatSel");
        sel.innerHTML = cats.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("");
        sel.value = res.category.id;
        $("#apNewCatInp").value = "";
        $("#apNewCatWrap").hidden = true;
        toast(`Added category "${res.category.label}"!`);
      } catch (err) {
        toast(err.message);
      }
    };

    $("#admProdForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        name: fd.get("name").trim(),
        subtitle: fd.get("subtitle").trim(),
        category: fd.get("category"),
        unit: fd.get("unit"),
        price: Number(fd.get("price")),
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
      try {
        if (productId) {
          await api(`/api/admin/products/${encodeURIComponent(productId)}`, { method: "PUT", body });
          toast(`Updated "${body.name}"!`);
        } else {
          await api("/api/admin/products", { method: "POST", body });
          toast(`Published "${body.name}"!`);
        }
        closeModal("admProdOverlay");
        await loadDashboard();
      } catch (err) {
        toast(err.message);
      }
    };

    openModal("admProdOverlay");
  }

  /* ================== CATEGORIES VIEW ================== */
  function renderCategoriesView(box) {
    const editable = dash.categories.filter((c) => c.id !== "all");
    box.innerHTML = `
      <form id="admAddCatForm" class="cat-add-bar">
        <input type="text" id="admNewCatInp" class="input-clean" style="flex:1;min-width:220px;" placeholder="New category name (e.g. Wall Plates, Corporate Gifts)..." required />
        <button type="submit" class="btn btn-sm btn-primary">+ Add Category</button>
      </form>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Order</th><th>Category Name</th><th>Slug</th><th>Products</th><th>Actions</th></tr></thead>
          <tbody>
            ${dash.categories
        .map((c, idx) => {
          const isAll = c.id === "all";
          const count = isAll ? dash.products.length : dash.products.filter((p) => p.category === c.id).length;
          return `<tr>
                  <td>${isAll ? `<span class="badge-chip badge-brass">Pinned</span>` : `<div style="display:flex;gap:4px;"><button class="cat-move-btn" data-cmove="${esc(c.id)}" data-dir="-1" ${idx <= 1 ? "disabled" : ""}>↑</button><button class="cat-move-btn" data-cmove="${esc(c.id)}" data-dir="1" ${idx >= dash.categories.length - 1 ? "disabled" : ""}>↓</button></div>`}</td>
                  <td><input class="input-clean" style="padding:6px 10px;max-width:280px;width:100%;" data-clabel="${esc(c.id)}" value="${esc(c.label)}" /></td>
                  <td><code>${esc(c.id)}</code></td>
                  <td><span class="badge-chip badge-jade">${count}</span></td>
                  <td>
                    <div style="display:flex;gap:0.35rem;">
                      <button class="btn btn-xs btn-primary" data-csave="${esc(c.id)}">Save</button>
                      ${isAll ? "" : `<button class="btn btn-xs btn-danger" data-cdel="${esc(c.id)}" ${editable.length <= 1 ? "disabled" : ""}>Delete</button>`}
                    </div>
                  </td>
                </tr>`;
        })
        .join("")}
          </tbody>
        </table>
      </div>
    `;

    $("#admAddCatForm").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api("/api/admin/categories", { method: "POST", body: { label: $("#admNewCatInp").value.trim() } });
        await loadDashboard();
        toast("Category added!");
      } catch (err) {
        toast(err.message);
      }
    };
    $$("[data-csave]", box).forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.csave;
        try {
          await api(`/api/admin/categories/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: { label: $(`[data-clabel="${id}"]`, box).value.trim() }
          });
          await loadDashboard();
          toast("Category renamed!");
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-cmove]", box).forEach((b) => {
      b.onclick = async () => {
        const ids = dash.categories.map((c) => c.id);
        const i = ids.indexOf(b.dataset.cmove);
        const t = i + Number(b.dataset.dir);
        if (i <= 0 || t <= 0 || t >= ids.length) return;
        [ids[i], ids[t]] = [ids[t], ids[i]];
        try {
          await api("/api/admin/categories/reorder", { method: "POST", body: { orderedIds: ids } });
          await loadDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-cdel]", box).forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete this category? Products inside will be safely reassigned.")) return;
        try {
          await api(`/api/admin/categories/${encodeURIComponent(b.dataset.cdel)}`, { method: "DELETE" });
          await loadDashboard();
          toast("Category deleted.");
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  /* ================== REVIEWS VIEW ================== */
  function renderReviewsView(box) {
    box.innerHTML = dash.reviews.length
      ? dash.reviews
        .map((r) => {
          const p = dash.products.find((x) => x.id === r.productId);
          return `<div class="order-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <div><span class="stars-row">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span> <strong>${esc(r.author)}</strong>${r.location ? ` (${esc(r.location)})` : ""} · <em>${esc(p ? p.name : "Product")}</em></div>
                <button class="btn btn-xs btn-danger" data-rdel="${esc(r.id)}">Delete</button>
              </div>
              <div style="font-weight:700;color:var(--jade);margin:6px 0 3px;">${esc(r.title)}</div>
              <p style="margin:0 0 0.75rem;color:var(--ink-soft);font-size:13.5px;">${esc(r.comment)}</p>
              <div style="display:flex;gap:0.5rem;">
                <input class="input-clean" style="flex:1;" data-rrep="${esc(r.id)}" value="${esc(r.reply || "")}" placeholder="Write Tajlink Handicraft reply..." />
                <button class="btn btn-xs btn-primary" data-rsave="${esc(r.id)}">Save Reply</button>
              </div>
            </div>`;
        })
        .join("")
      : `<div class="order-card empty-state"><h4>No reviews yet</h4></div>`;

    $$("[data-rsave]", box).forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/admin/reviews/${encodeURIComponent(b.dataset.rsave)}/reply`, {
            method: "PATCH",
            body: { reply: $(`[data-rrep="${b.dataset.rsave}"]`, box).value.trim() }
          });
          await loadDashboard();
          toast("Reply saved!");
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$("[data-rdel]", box).forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/admin/reviews/${encodeURIComponent(b.dataset.rdel)}`, { method: "DELETE" });
          await loadDashboard();
          toast("Review deleted.");
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  /* ================== TICKETS VIEW ================== */
  function renderTicketsView(box) {
    box.innerHTML = dash.tickets.length
      ? dash.tickets
        .map(
          (t) => `<div class="order-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;">
                <div><span class="badge-chip badge-jade">${esc(t.type)}</span> <strong>${esc(t.id)}</strong> · ${esc(t.name)} · ${esc(t.email)}${t.phone ? " · " + esc(t.phone) : ""}</div>
                <select class="select-clean" style="padding:5px 8px;font-size:12.5px;" data-tstat="${esc(t.id)}">
                  ${["Open", "In Review", "Resolved"].map((s) => `<option ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}
                </select>
              </div>
              <div style="font-weight:700;color:var(--jade);margin-top:8px;">${esc(t.subject)}${t.orderId ? ` · Order ${esc(t.orderId)}` : ""}</div>
              <p style="margin:4px 0 0;color:var(--ink-soft);font-size:13.5px;">${esc(t.message)}</p>
            </div>`
        )
        .join("")
      : `<div class="order-card empty-state"><h4>No feedback, complaints, or quotes yet</h4></div>`;

    $$("[data-tstat]", box).forEach((s) => {
      s.onchange = async () => {
        try {
          await api(`/api/admin/tickets/${encodeURIComponent(s.dataset.tstat)}/status`, {
            method: "PATCH",
            body: { status: s.value }
          });
          await loadDashboard();
          toast(`Ticket ${s.dataset.tstat} marked ${s.value}`);
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  /* ================== SETTINGS & PASSWORD VIEW ================== */
  function renderSettingsView(box) {
    const s = dash.settings || {};
    const soc = s.socials || {};
    box.innerHTML = `
      <div class="order-card">
        <form id="admSettingsForm" class="form-grid">
          <div class="form-group"><label>Business Name</label><input name="businessName" class="input-clean" value="${esc(s.businessName)}" required /></div>
          <div class="form-group"><label>Owner / Seller Name</label><input name="ownerName" class="input-clean" value="${esc(s.ownerName)}" required /></div>
          <div class="form-group"><label>Phone</label><input name="phone" class="input-clean" value="${esc(s.phone)}" required /></div>
          <div class="form-group"><label>WhatsApp (digits w/ country code)</label><input name="whatsapp" class="input-clean" value="${esc(s.whatsapp)}" required /></div>
          <div class="form-group"><label>Primary Email</label><input type="email" name="email" class="input-clean" value="${esc(s.email)}" required /></div>
          <div class="form-group"><label>GST Number</label><input name="gstNumber" class="input-clean" value="${esc(s.gstNumber)}" /></div>
          <div class="form-group full"><label>Workshop Address</label><input name="address" class="input-clean" value="${esc(s.address)}" /></div>
          <div class="form-group"><label>Free Shipping Threshold (₹)</label><input type="number" name="freeShippingThreshold" class="input-clean" value="${esc(s.freeShippingThreshold)}" /></div>
          <div class="form-group"><label>Standard Shipping Fee (₹)</label><input type="number" name="shippingFee" class="input-clean" value="${esc(s.shippingFee)}" /></div>
          <div class="form-group"><label>Promo Code</label><input name="promoCode" class="input-clean" value="${esc(s.promoCode)}" /></div>
          <div class="form-group"><label>Promo Discount (%)</label><input type="number" name="promoDiscountPercent" class="input-clean" value="${esc(s.promoDiscountPercent)}" /></div>
          <div class="form-group"><label>Instagram Handle</label><input name="instagramHandle" class="input-clean" value="${esc(soc.instagramHandle || "")}" /></div>
          <div class="form-group"><label>Instagram URL</label><input name="instagram" class="input-clean" value="${esc(soc.instagram || "")}" /></div>

          <div class="form-group full" style="flex-direction:row;align-items:center;gap:0.6rem;background:var(--bg-warm);padding:10px 12px;border-radius:10px;">
            <input type="checkbox" id="admCodEnabled" name="codEnabled" ${s.codEnabled !== false ? "checked" : ""} />
            <label for="admCodEnabled" style="margin:0;font-weight:600;color:var(--jade);">Enable Cash on Delivery (COD) at checkout</label>
          </div>

          <div class="form-group full" style="background:var(--bg-warm);padding:14px;border-radius:12px;border:1px solid rgba(184,145,70,0.45);">
            <label style="font-size:13.5px;color:var(--jade);font-weight:700;margin-bottom:8px;display:block;">UPI Payment QR &amp; ID (shown at checkout)</label>
            <div style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin-bottom:0.75rem;">
              <div style="width:112px;height:112px;border-radius:10px;border:1px solid var(--line-strong);background:#fff;display:grid;place-items:center;overflow:hidden;flex-shrink:0;">
                ${s.upiQrImage
        ? `<img id="admUpiQrPrev" src="${esc(imgSrc(s.upiQrImage))}" alt="UPI QR Preview" style="width:100%;height:100%;object-fit:contain;" />`
        : `<span id="admUpiQrPrevEmpty" style="font-size:11px;color:var(--ink-muted);text-align:center;padding:8px;">No QR uploaded</span><img id="admUpiQrPrev" src="" alt="UPI QR Preview" style="width:100%;height:100%;object-fit:contain;" hidden />`
      }
              </div>
              <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:0.5rem;">
                <input type="file" id="admUpiQrFile" accept="image/*" />
                <input type="text" name="upiQrImage" id="admUpiQrUrl" class="input-clean" value="${esc(s.upiQrImage || "")}" placeholder="Or paste UPI QR image URL..." />
                <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                  <button type="button" class="btn btn-xs btn-danger" id="admClearUpiQrBtn">Remove QR Image</button>
                </div>
              </div>
            </div>
            <div class="form-grid">
              <div class="form-group">
                <label>UPI ID (shown beside QR)</label>
                <input name="upiId" class="input-clean" value="${esc(s.upiId || "tajlinkhandicraft@okaxis")}" placeholder="yourname@okaxis" />
              </div>
              <div class="form-group">
                <label>Checkout Payment Note</label>
                <input name="upiNote" class="input-clean" value="${esc(s.upiNote || "Scan with Google Pay, PhonePe, Paytm or BHIM UPI.")}" placeholder="Instructions shown below QR..." />
              </div>
            </div>
          </div>

          <div class="form-group full" style="background:var(--brass-soft);padding:12px;border-radius:10px;">
            <label>New Admin Password / PIN (leave blank to keep current — min 4 chars)</label>
            <input type="password" name="newOwnerPin" class="input-clean" placeholder="Enter new strong password or PIN..." />
          </div>
          <div class="form-group full" style="display:flex;flex-direction:row;gap:0.6rem;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary">Save Settings</button>
            <button type="button" class="btn btn-outline" id="admExportBtn">Export JSON Backup</button>
            <label class="btn btn-outline" style="cursor:pointer;">Import Backup<input type="file" id="admImportInp" accept=".json" hidden /></label>
          </div>
        </form>
      </div>
    `;

    const setQrPreview = (url) => {
      const img = $("#admUpiQrPrev");
      const empty = $("#admUpiQrPrevEmpty");
      if (url) {
        img.src = imgSrc(url);
        img.hidden = false;
        if (empty) empty.hidden = true;
      } else {
        img.src = "";
        img.hidden = true;
        if (empty) empty.hidden = false;
      }
    };

    $("#admUpiQrUrl").oninput = (e) => setQrPreview(e.target.value.trim());

    $("#admClearUpiQrBtn").onclick = () => {
      $("#admUpiQrUrl").value = "";
      setQrPreview("");
      toast("QR removed — click Save Settings to apply.");
    };

    $("#admUpiQrFile").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const dataUrl = await resizeImageToDataUrl(f, 800, 0.92);
        const uploaded = await api("/api/admin/upload", { method: "POST", body: { dataUrl } });
        $("#admUpiQrUrl").value = uploaded.url;
        setQrPreview(uploaded.url);
        toast("UPI QR uploaded! Click Save Settings to publish.");
      } catch (err) {
        toast(err.message);
      }
    };

    $("#admSettingsForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = {
        businessName: fd.get("businessName").trim(),
        ownerName: fd.get("ownerName").trim(),
        phone: fd.get("phone").trim(),
        whatsapp: fd.get("whatsapp").trim(),
        email: fd.get("email").trim(),
        gstNumber: fd.get("gstNumber").trim(),
        address: fd.get("address").trim(),
        freeShippingThreshold: Number(fd.get("freeShippingThreshold")) || 1500,
        shippingFee: Number(fd.get("shippingFee")) || 120,
        promoCode: fd.get("promoCode").trim().toUpperCase(),
        promoDiscountPercent: Number(fd.get("promoDiscountPercent")) || 0,
        upiId: fd.get("upiId").trim(),
        upiQrImage: fd.get("upiQrImage").trim(),
        upiNote: fd.get("upiNote").trim(),
        codEnabled: Boolean(fd.get("codEnabled")),
        socials: { ...soc, instagramHandle: fd.get("instagramHandle").trim(), instagram: fd.get("instagram").trim() }
      };
      const np = fd.get("newOwnerPin").trim();
      if (np) patch.newOwnerPin = np;
      try {
        await api("/api/admin/settings", { method: "PUT", body: patch });
        await loadDashboard();
        toast(np ? "Settings & Admin password updated!" : "Settings saved!");
      } catch (err) {
        toast(err.message);
      }
    };

    $("#admExportBtn").onclick = async () => {
      try {
        const payload = await api("/api/admin/export");
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "tajlink-traders-backup.json";
        a.click();
        toast("Backup downloaded!");
      } catch (err) {
        toast(err.message);
      }
    };

    $("#admImportInp").onchange = (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try {
          await api("/api/admin/import", { method: "POST", body: JSON.parse(r.result) });
          await loadDashboard();
          toast("Backup imported!");
        } catch (err) {
          toast(err.message || "Invalid JSON file.");
        }
      };
      r.readAsText(f);
    };
  }

  /* ================== PRINTABLE INVOICE ================== */
  function openInvoice(orderId) {
    const o = dash.orders.find((x) => x.id === orderId);
    if (!o) return;
    const s = dash.settings;
    $("#admInvoiceBody").innerHTML = `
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
            <strong>Ship To:</strong><br/>
            ${esc(o.customer.name)}<br/>
            ${esc(o.address.line1)}${o.address.area ? ", " + esc(o.address.area) : ""}<br/>
            ${esc(o.address.city)}, ${esc(o.address.state)} - ${esc(o.address.pincode)}<br/>
            ${esc(o.customer.phone)} · ${esc(o.customer.email)}
          </div>
          <div style="text-align:right;">
            <strong>Order &amp; Payment:</strong><br/>
            Status: <strong>${esc(o.status)}</strong><br/>
            Payment: ${esc(o.paymentMethod)} (<strong>${esc(o.paymentStatus)}</strong>)
            ${o.trackingNumber ? `<br/>Tracking: ${esc(o.courier || "Courier")} · <strong>${esc(o.trackingNumber)}</strong>` : ""}
          </div>
        </div>
        <table class="admin-table" style="margin-bottom:1rem;">
          <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th style="text-align:right;">Amount</th></tr></thead>
          <tbody>
            ${o.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td>${money(i.price)}</td><td style="text-align:right;">${money(i.price * i.qty)}</td></tr>`).join("")}
          </tbody>
        </table>
        <div style="max-width:260px;margin-left:auto;font-size:13px;">
          <div class="summary-row"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
          ${o.discount ? `<div class="summary-row"><span>Discount</span><span>− ${money(o.discount)}</span></div>` : ""}
          <div class="summary-row"><span>Shipping</span><span>${o.shipping ? money(o.shipping) : "FREE"}</span></div>
          <div class="summary-row total"><span>Grand Total</span><span>${money(o.total)}</span></div>
        </div>
      </div>
    `;
    openModal("admInvoiceOverlay");
  }

  /* ================== BOOT & EVENTS ================== */
  function bindEvents() {
    $("#togglePinVis").onclick = () => {
      const inp = $("#adminPinInput");
      inp.type = inp.type === "password" ? "text" : "password";
    };

    $("#adminLoginForm").onsubmit = async (e) => {
      e.preventDefault();
      const btn = $("#adminLoginBtn");
      btn.disabled = true;
      btn.textContent = "Verifying...";
      $("#adminLoginError").textContent = "";
      try {
        const res = await api("/api/auth/login", {
          method: "POST",
          body: { pin: $("#adminPinInput").value.trim() }
        });
        setToken(res.token);
        showDashboard();
        await loadDashboard();
      } catch (err) {
        $("#adminLoginError").textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = "Unlock Seller Dashboard";
      }
    };

    $("#adminLogoutBtn").onclick = async () => {
      await api("/api/auth/logout", { method: "POST" }).catch(() => { });
      setToken("");
      showAuthScreen();
    };

    $("#adminRefreshBtn").onclick = async () => {
      try {
        await loadDashboard();
        toast("Dashboard refreshed!");
      } catch (err) {
        toast(err.message);
      }
    };

    $("#adminAddProdSidebarBtn").onclick = () => openProductModal(null);
    $("#adminTopAddProdBtn").onclick = () => openProductModal(null);

    $$(".admin-nav-btn").forEach((b) => {
      b.onclick = async () => {
        activeView = b.dataset.view;
        $("#adminSidebar").classList.remove("open");
        if (dash.unread && dash.unread[activeView]) {
          await markViewSeen(activeView);
        }
        updateChrome();
        renderView();
      };
    });

    $("#adminMobMenuBtn").onclick = () => $("#adminSidebar").classList.toggle("open");

    document.addEventListener("click", (e) => {
      const cl = e.target.closest("[data-close]");
      if (cl) closeModal(cl.dataset.close);
      if (e.target.classList.contains("overlay")) closeModal(e.target.id);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const opens = $$(".overlay.open");
        if (opens.length) closeModal(opens[opens.length - 1].id);
      }
    });
  }

  async function init() {
    bindEvents();
    if (!token) {
      showAuthScreen();
      return;
    }
    try {
      const v = await api("/api/auth/verify");
      if (v.authenticated) {
        showDashboard();
        await loadDashboard();
      } else {
        setToken("");
        showAuthScreen();
      }
    } catch {
      showAuthScreen();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
