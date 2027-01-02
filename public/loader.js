/* FeedLoop embed loader — the only thing that touches your page's main thread.
   Renders a floating Feedback pill; the full widget loads in an isolated iframe. */
(function () {
  "use strict";
  var script = document.currentScript || document.querySelector('script[data-feedloop-key]');
  if (!script) return;
  // Trim: a key pasted with surrounding spaces failed the server
  // key pattern and the board showed "broken" for a good snippet.
  var key = (script.getAttribute("data-feedloop-key") || "").trim();
  // Canonicalise like the server does (quotes, wrapping
  // whitespace, case): the raw attribute drove pill dedupe, the
  // config cache and the frame URL, so the same project embedded
  // with a different key spelling stacked two pills and split
  // voter identity inside the frame.
  var closingQuote = { '"': '"', "'": "'", "\u201c": "\u201d" };
  if (key.length >= 2 && closingQuote[key[0]] === key[key.length - 1]) {
    key = key.slice(1, -1).trim();
  }
  var squashedKey = key.replace(/\s+/g, "").toLowerCase();
  if (/^pk_[0-9a-f]{16,64}$/.test(squashedKey)) key = squashedKey;
  if (!key) {
    console.warn("[feedloop] Missing data-feedloop-key attribute.");
    return;
  }
  // Snippet pasted twice (or re-run by an SPA) must not stack pills.
  var existing = document.querySelectorAll("[data-feedloop-pill]");
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getAttribute("data-feedloop-pill") === key) return;
  }
  // A second project on the same page stacked its pill (and frame)
  // exactly on top of the first, making one of them unreachable.
  // Offset each additional embed above the previous ones on the
  // same side only: a bottom-left pill is not in a bottom-right
  // pill's way, but counting it floated the new pill 48px up.
  function stackOffsetFor(sideName) {
    var pills = document.querySelectorAll("[data-feedloop-pill]");
    var count = 0;
    for (var j = 0; j < pills.length; j++) {
      if (pills[j] === pill) continue;
      var pillSide = pills[j].style && pills[j].style.left === "20px" ? "left" : "right";
      if (pillSide === sideName) count++;
    }
    return count * 48;
  }
  var scriptOrigin = new URL(script.src, window.location.href).origin;
  // Only an absolute http(s) API base may override the script origin:
  // a schemeless value would fetch from the host page's origin, and
  // a javascript: value would become the iframe src.
  var api = scriptOrigin;
  var apiAttr = script.getAttribute("data-feedloop-api");
  if (apiAttr) {
    try {
      var parsed = new URL(apiAttr);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        api = (parsed.origin + parsed.pathname).replace(/\/+$/, "");
      }
    } catch (e) { /* keep scriptOrigin */ }
  }

  var ARIA = {
    en: "Open feedback panel",
    es: "Abrir panel de feedback"
  };
  // The pill label itself, not just its aria-label: a Spanish board
  // still showed an English "Feedback" pill.
  var PILL = { en: "Feedback", es: "Comentarios" };

  var defaults = {
    accent_color: "#111111",
    widget_position: "bottom-right",
    theme: "light",
    language: "en",
    hide_badge: false
  };

  function normalizeLang(v) {
    if (typeof v !== "string") return null;
    var primary = v.trim().toLowerCase().split(/[-_\s(]/)[0];
    // Language names too ("spanish" / "español"), mirroring types.ts.
    // The ASCII/ISO spellings ("espanol", "esp") and "ingles" for
    // forcing English were missing here, so the pill stayed English
    // on a Spanish board (or Spanish on an English one).
    if (primary === "es" || primary === "esp" || primary === "spa" || primary === "spanish" ||
        primary === "español" || primary === "espanol" ||
        primary === "castellano") return "es";
    return primary === "en" || primary === "eng" || primary === "english" ||
      primary === "ingles" || primary === "inglés" ? "en" : null;
  }

  // "dark_mode" / "DarkMode" canonicalise like the server does.
  function canonicalTheme(v) {
    if (typeof v !== "string") return null;
    var s = v.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (s === "dark" || s === "darkmode") return "dark";
    if (s === "light" || s === "lightmode") return "light";
    return null;
  }

  // Position spellings ("bottom_left", "bottomLeft", "bottom.left").
  function canonicalPosition(v) {
    if (typeof v !== "string") return null;
    var s = v.trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()
      .replace(/[\s._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (s === "bottomleft") return "bottom-left";
    if (s === "bottomright") return "bottom-right";
    return s === "bottom-left" || s === "bottom-right" ? s : null;
  }

  // Config comes from localStorage cache or the network; never trust
  // its shape. In particular accent_color is interpolated into
  // cssText, so only a plain hex colour may pass.
  function normalizeCfg(raw) {
    var cfg = Object.assign({}, defaults);
    if (!raw || typeof raw !== "object") return cfg;
    // Hand-edited case/padding (" Dark ", " #0af ", hide_badge
    // "true") is the same config the server accepts; strict
    // equality reverted each value to the default here.
    var accent = typeof raw.accent_color === "string" ? raw.accent_color.trim() : "";
    // Bare hex ("ff0000") counts too, like the server.
    if (/^#?(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(accent)) {
      // Drop alpha (#rgba / #rrggbbaa): the pill is opaque, and
      // reverting a real brand colour to black helps nobody.
      var hex = accent.replace(/^#/, "");
      cfg.accent_color = "#" + (hex.length === 4 ? hex.slice(0, 3) : hex.slice(0, 6));
    } else {
      // rgb()/rgba() accents canonicalise like the server does.
      var rgb = /^rgba?\(\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)(?:\s*[,/]\s*-?[\d.]+%?)?\s*\)$/i.exec(accent);
      if (rgb) {
        var channel = function (raw) {
          var n = raw.endsWith("%") ? (parseFloat(raw) / 100) * 255 : parseFloat(raw);
          return Math.min(255, Math.max(0, Math.round(n)));
        };
        cfg.accent_color = "#" + [rgb[1], rgb[2], rgb[3]].map(function (c) {
          return channel(c).toString(16).padStart(2, "0");
        }).join("");
      }
    }
    var position = canonicalPosition(raw.widget_position);
    if (position) cfg.widget_position = position;
    var theme = canonicalTheme(raw.theme);
    if (theme) cfg.theme = theme;
    var lang = normalizeLang(raw.language);
    if (lang) cfg.language = lang;
    cfg.hide_badge = raw.hide_badge === true || raw.hide_badge === 1 ||
      (typeof raw.hide_badge === "string" &&
        ["true", "1", "yes", "on"].indexOf(raw.hide_badge.trim().toLowerCase()) !== -1);
    return cfg;
  }

  var cacheKey = "feedloop_cfg_" + key;
  function readCache() {
    try {
      var raw = localStorage.getItem(cacheKey);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      // A missing/non-numeric `at` used to make the age NaN, which
      // never compares greater than the TTL: cache lived forever.
      var age = Date.now() - parsed.at;
      if (typeof parsed.at !== "number" || !(age >= 0 && age <= 10 * 60 * 1000)) return null;
      if (!parsed.cfg || typeof parsed.cfg !== "object") return null;
      return normalizeCfg(parsed.cfg);
    } catch (e) { return null; }
  }
  function writeCache(cfg) {
    try { localStorage.setItem(cacheKey, JSON.stringify({ cfg: cfg, at: Date.now() })); } catch (e) {}
  }

  // Explicit embed attributes win over cached/fetched project config,
  // including data-feedloop-theme="light" and BCP 47 lang tags.
  function withOverrides(cfg) {
    var lang = normalizeLang(script.getAttribute("data-feedloop-lang"));
    if (lang) cfg.language = lang;
    var theme = canonicalTheme(script.getAttribute("data-feedloop-theme"));
    if (theme) cfg.theme = theme;
    return cfg;
  }

  var cfg = withOverrides(readCache() || normalizeCfg(null));
  var side = cfg.widget_position === "bottom-left" ? "left" : "right";
  var stackOffset = stackOffsetFor(side);

  // Fetch fresh config in the background; apply when it arrives.
  fetch(api + "/api/public/config?key=" + encodeURIComponent(key))
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (fresh) {
      // A malformed 200 body (proxy/error JSON) normalised to
      // all-defaults, overwrote the good cached config and reset
      // the pill. Only a body carrying a known config field applies.
      var known = ["accent_color", "widget_position", "theme", "language", "hide_badge", "name"];
      if (
        fresh && typeof fresh === "object" &&
        known.some(function (k) { return k in fresh; })
      ) {
        writeCache(normalizeCfg(fresh));
        apply(withOverrides(normalizeCfg(fresh)));
      }
    })
    .catch(function () {});

  // White pill text is unreadable on a light accent (yellow/white
  // brand colours); pick whichever of dark/white has the higher
  // WCAG contrast ratio. Gamma-encoded luminance put white on
  // #3b82f6 at 3.7:1, below AA for 12px bold text.
  function pillTextColor(accent) {
    var hex = accent.replace("#", "");
    if (hex.length === 3) hex = hex.split("").map(function (c) { return c + c; }).join("");
    function channel(i) {
      var v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    var lum = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
    // #111111 luminance is ~0.0055; white is 1.
    var darkContrast = (lum + 0.05) / 0.0555;
    var whiteContrast = 1.05 / (lum + 0.05);
    return darkContrast >= whiteContrast ? "#111111" : "#fff";
  }

  var pill = document.createElement("button");
  pill.type = "button";
  pill.setAttribute("data-feedloop-pill", key);
  pill.setAttribute("aria-label", ARIA[cfg.language] || ARIA.en);
  pill.setAttribute("aria-expanded", "false");
  pill.style.cssText =
    "position:fixed;bottom:" + (20 + stackOffset) + "px;" + side + ":20px;z-index:2147483000;" +
    "display:flex;align-items:center;gap:8px;height:38px;padding:0 18px;" +
    "border:none;border-radius:999px;cursor:pointer;" +
    "background:" + cfg.accent_color + ";color:" + pillTextColor(cfg.accent_color) + ";" +
    "font-family:ui-sans-serif,system-ui,sans-serif;font-size:12px;font-weight:700;" +
    "letter-spacing:1.4px;text-transform:uppercase;" +
    "box-shadow:0 4px 18px rgba(0,0,0,.22);transition:transform .16s ease;";
  function pillHtml(lang) {
    return (
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z"/></svg>' +
      "<span>" + (PILL[lang] || PILL.en) + "</span>"
    );
  }
  pill.innerHTML = pillHtml(cfg.language);
  pill.addEventListener("mouseenter", function () { pill.style.transform = "translateY(-2px)"; });
  pill.addEventListener("mouseleave", function () { pill.style.transform = "none"; });

  var frame = null;
  var frameOpened = false;
  var open = false;

  function frameUrl(c) {
    return (
      api + "/w?key=" + encodeURIComponent(key) +
      "&theme=" + encodeURIComponent(c.theme || "light") +
      "&accent=" + encodeURIComponent(c.accent_color || "#111111") +
      "&lang=" + encodeURIComponent(c.language || "en") +
      (c.hide_badge ? "&hide_badge=1" : "")
    );
  }

  function buildFrame(c) {
    var f = document.createElement("iframe");
    f.title = "FeedLoop — feedback";
    f.src = frameUrl(c);
    var dark = c.theme === "dark";
    f.style.cssText =
      "position:fixed;bottom:" + (70 + stackOffset) + "px;" + side + ":20px;z-index:2147483000;" +
      "width:384px;height:min(624px,calc(100vh - 96px));max-width:calc(100vw - 40px);" +
      "border:1px solid " + (dark ? "#2c2a27" : "#e8e3d9") + ";border-radius:20px;" +
      "background:" + (dark ? "#1e1d1b" : "#ffffff") + ";" +
      "box-shadow:0 18px 60px rgba(0,0,0,.28);" +
      "opacity:0;visibility:hidden;transform:translateY(12px) scale(.98);pointer-events:none;" +
      "transition:opacity .2s ease,transform .22s cubic-bezier(.34,1.3,.64,1),visibility .2s;";
    f.setAttribute("data-theme", dark ? "dark" : "light");
    return f;
  }

  function apply(c) {
    cfg = c;
    side = c.widget_position === "bottom-left" ? "left" : "right";
    // Fresh config can move the pill to the other side; the stack
    // offset must follow or it floats above empty space (or lands
    // on the pill already sitting on the new side).
    stackOffset = stackOffsetFor(side);
    pill.style.bottom = 20 + stackOffset + "px";
    pill.style.background = c.accent_color || defaults.accent_color;
    pill.style.color = pillTextColor(c.accent_color || defaults.accent_color);
    pill.style.left = side === "left" ? "20px" : "auto";
    pill.style.right = side === "right" ? "20px" : "auto";
    pill.setAttribute("aria-label", ARIA[c.language] || ARIA.en);
    pill.innerHTML = pillHtml(c.language);
    if (frame) {
      // Never reload a frame the user has already opened: resetting
      // src would discard a half-typed suggestion. The widget
      // fetches fresh config itself on load anyway.
      if (!frameOpened) frame.src = frameUrl(c);
      frame.style.bottom = 70 + stackOffset + "px";
      frame.style.left = side === "left" ? "20px" : "auto";
      frame.style.right = side === "right" ? "20px" : "auto";
    }
  }

  function toggle() {
    if (!open && !frame && !document.body) return;
    open = !open;
    pill.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && !frame) {
      frame = buildFrame(cfg);
      document.body.appendChild(frame);
      // Let it mount before animating in.
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          if (!open) return;
          frame.style.visibility = "visible";
          frame.style.opacity = "1";
          frame.style.transform = "none";
          frame.style.pointerEvents = "auto";
        });
      });
    } else if (frame) {
      // Show as well as hide: reopening an existing frame took this
      // branch unconditionally, so the panel could never reopen.
      // visibility, not just opacity: a transparent frame stayed
      // in the host page tab order and keyboard users landed in
      // an invisible widget.
      frame.style.visibility = open ? "visible" : "hidden";
      frame.style.opacity = open ? "1" : "0";
      frame.style.transform = open ? "none" : "translateY(12px) scale(.98)";
      frame.style.pointerEvents = open ? "auto" : "none";
    }
    if (open) frameOpened = true;
  }

  pill.addEventListener("click", toggle);

  // The snippet may be pasted in <head>, before document.body exists.
  function mount() {
    if (document.body) document.body.appendChild(pill);
  }
  if (document.body) {
    mount();
  } else {
    document.addEventListener("DOMContentLoaded", mount);
  }

  // Close the panel with Escape. Keydowns inside the iframe never
  // reach this document, so the widget posts feedloop:close; honour
  // it only from our own frame (any window can postMessage here).
  if (window.addEventListener) {
    window.addEventListener("message", function (e) {
      if (!open || !frame || e.source !== frame.contentWindow) return;
      if (e.data && e.data.type === "feedloop:close") {
        toggle();
        if (pill.focus) pill.focus();
      }
    });
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) {
      toggle();
      // Focus was inside the frame; without this it falls to <body>
      // and keyboard users lose their place on the host page.
      if (pill.focus) pill.focus();
    }
  });
})();
