/* ==========================================================================
   TAJLINK HANDICRAFT — Shared Cursor & Webpage Animation Engine
   Works cleanly on both Storefront (/) and Seller Admin Portal (/admin)
   ========================================================================== */

(() => {
  "use strict";

  const prefersReduced =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isFinePointer =
    window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  function initScrollProgress() {
    if (document.querySelector(".tl-scroll-progress")) return;
    const bar = document.createElement("div");
    bar.className = "tl-scroll-progress";
    bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);

    let ticking = false;
    const update = () => {
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop || 0;
      const scrollMax = Math.max(1, doc.scrollHeight - doc.clientHeight);
      const pct = doc.scrollHeight <= doc.clientHeight + 2 ? 0 : Math.min(100, (scrollTop / scrollMax) * 100);
      bar.style.width = pct.toFixed(2) + "%";
      ticking = false;
    };

    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(update);
        }
      },
      { passive: true }
    );
    window.addEventListener("resize", update, { passive: true });
    update();
  }

  function initCustomCursor() {
    if (prefersReduced || !isFinePointer) return;

    // Ambient radial spotlight inside featured cards
    document.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
        const spot = e.target && e.target.closest ? e.target.closest(".tl-spotlight") : null;
        if (spot) {
          const rect = spot.getBoundingClientRect();
          spot.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(1)}px`);
          spot.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(1)}px`);
        }
      },
      { passive: true }
    );

    // Subtle brass ripple burst on click
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const ripple = document.createElement("span");
      ripple.className = "tl-click-ripple";
      ripple.style.left = e.clientX + "px";
      ripple.style.top = e.clientY + "px";
      document.body.appendChild(ripple);
      setTimeout(() => ripple.remove(), 580);
    });
  }

  function initSpotlightTargets() {
    const sel = ".product-card, .craft-step, .review-card, .order-card, .akpi, .kpi-card";
    const tag = (root) => {
      if (!root || !root.querySelectorAll) return;
      if (root.matches && root.matches(sel)) root.classList.add("tl-spotlight");
      root.querySelectorAll(sel).forEach((el) => el.classList.add("tl-spotlight"));
    };
    tag(document);
    return tag;
  }

  function initScrollReveals() {
    const revealSel =
      ".trust-item, .section-head, .product-card, .about-media, .craft-step, .reviews-summary-card, .review-card, .faq-item, .contact-card, .hub-panel, .akpi, .order-card, .hero-grid > div";

    if (prefersReduced || !("IntersectionObserver" in window)) {
      return () => {};
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const el = entry.target;
          if (entry.isIntersecting) {
            el.classList.remove("tl-resetting");
            // Wait one frame if needed so browser transitions from hidden -> visible
            requestAnimationFrame(() => el.classList.add("tl-visible"));
          } else {
            // Prepare direction based on whether element exited above or below viewport
            const exitedAbove = entry.boundingClientRect.bottom <= 0;
            el.classList.add("tl-resetting");
            el.classList.remove("tl-visible");
            el.classList.toggle("tl-from-top", exitedAbove);
          }
        });
      },
      { threshold: 0.04, rootMargin: "0px 0px -12px 0px" }
    );

    const register = (root) => {
      if (!root || !root.querySelectorAll) return;
      const targets = [];
      if (root.matches && root.matches(revealSel)) targets.push(root);
      root.querySelectorAll(revealSel).forEach((el) => targets.push(el));

      let idx = 0;
      targets.forEach((el) => {
        if (el.dataset.tlObserved === "1") return;
        el.dataset.tlObserved = "1";
        el.classList.add("tl-reveal");

        const rect = el.getBoundingClientRect();
        const stagger = Math.min(idx % 6, 5) * 50;
        el.style.setProperty("--tl-delay", `${stagger}ms`);
        idx += 1;

        if (rect.top < window.innerHeight * 0.96 && rect.bottom > 0) {
          requestAnimationFrame(() => el.classList.add("tl-visible"));
        } else if (rect.bottom <= 0) {
          el.classList.add("tl-from-top");
        }
        // Always keep observing so animations replay every time user scrolls up or down
        observer.observe(el);
      });
    };

    register(document);

    return register;
  }

  function initMagneticButtons() {
    if (prefersReduced || !isFinePointer) return;
    const sel = ".hero-ctas .btn, .fab-wa, #adminTopAddProdBtn, #adminLoginBtn";
    document.addEventListener("pointermove", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(sel) : null;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.14;
      const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.18;
      btn.style.transform = `translate3d(${Math.max(-5, Math.min(5, dx)).toFixed(1)}px, ${Math.max(-4, Math.min(4, dy)).toFixed(1)}px, 0)`;
    });
    document.addEventListener(
      "pointerout",
      (e) => {
        const btn = e.target && e.target.closest ? e.target.closest(sel) : null;
        if (btn && !btn.contains(e.relatedTarget)) {
          btn.style.transform = "";
        }
      },
      true
    );
  }

  function initHeroParallax() {
    if (prefersReduced || !isFinePointer) return;
    const hero = document.querySelector(".hero");
    const visual = document.querySelector(".hero-arch");
    if (!hero || !visual) return;
    hero.addEventListener(
      "pointermove",
      (e) => {
        const rect = hero.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        visual.style.transform = `translate3d(${(x * -8).toFixed(1)}px, ${(y * -8).toFixed(1)}px, 0)`;
      },
      { passive: true }
    );
    hero.addEventListener("pointerleave", () => {
      visual.style.transform = "";
    });
  }

  function initAdminTabTransition() {
    const content = document.getElementById("adminContent");
    if (!content) return;
    document.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".admin-nav-btn") : null;
      if (!btn) return;
      content.classList.remove("tl-view-enter");
      void content.offsetWidth;
      content.classList.add("tl-view-enter");
    });
  }

  function boot() {
    initScrollProgress();
    initCustomCursor();
    const tagSpotlights = initSpotlightTargets();
    const registerReveals = initScrollReveals();
    initMagneticButtons();
    initHeroParallax();
    initAdminTabTransition();

    // Observe dynamic DOM updates (filters, live API render, admin tabs)
    let pending = false;
    const mo = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        tagSpotlights(document);
        registerReveals(document);
        pending = false;
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
