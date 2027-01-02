import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const loaderSrc = readFileSync(new URL("../public/loader.js", import.meta.url), "utf8");

interface El {
  style: Record<string, string>;
  attrs: Record<string, string>;
  listeners: Record<string, () => void>;
  type?: string;
  title?: string;
  contentWindow?: unknown;
  src?: string;
  innerHTML?: string;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  addEventListener(k: string, fn: () => void): void;
}

function makeEl(): El {
  const el: El = {
    style: {},
    attrs: {},
    listeners: {},
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    addEventListener(k, fn) { el.listeners[k] = fn; },
  };
  return el;
}

function runLoader(opts: {
  attrs?: Record<string, string>;
  cache?: string | null;
  body?: boolean;
  existingPillKey?: string;
  existingPillStyle?: Record<string, string>;
  fetchJson?: unknown;
}) {
  const appended: El[] = [];
  const docListeners: Record<string, (e?: unknown) => void> = {};
  const created: El[] = [];
  const fetches: string[] = [];
  const cacheWrites: string[] = [];
  const script = makeEl();
  script.attrs = {
    "data-feedloop-key": "pk_0123456789abcdef",
    ...(opts.attrs ?? {}),
  };
  script.src = "https://feedloop.example/loader.js";
  const body = opts.body === false ? null : { appendChild: (el: El) => appended.push(el) };
  const existing = opts.existingPillKey
    ? [Object.assign(makeEl(), {
        attrs: { "data-feedloop-pill": opts.existingPillKey },
        // A real loader pill carries its side in style.left/right.
        style: opts.existingPillStyle ?? { right: "20px" },
      })]
    : [];
  const documentStub = {
    currentScript: script,
    body,
    querySelector: () => null,
    querySelectorAll: () => existing,
    createElement: () => { const el = makeEl(); created.push(el); return el; },
    addEventListener: (k: string, fn: (e?: unknown) => void) => { docListeners[k] = fn; },
  };
  const winListeners: Record<string, (e?: unknown) => void> = {};
  const sandbox = {
    document: documentStub,
    window: {
      location: { href: "https://customer.example/page" },
      addEventListener: (k: string, fn: (e?: unknown) => void) => {
        winListeners[k] = fn;
      },
    },
    localStorage: {
      getItem: () => opts.cache ?? null,
      setItem: (_k: string, v: string) => { cacheWrites.push(v); },
    },
    fetch: (url: string) => {
      fetches.push(url);
      return Promise.resolve(
        opts.fetchJson === undefined
          ? { ok: false, json: () => Promise.resolve(null) }
          : { ok: true, json: () => Promise.resolve(opts.fetchJson) }
      );
    },
    requestAnimationFrame: (fn: () => void) => fn(),
    console,
    URL,
  };
  vm.runInNewContext(loaderSrc, sandbox);
  return { appended, created, docListeners, fetches, documentStub, winListeners, cacheWrites };
}

test("loader mounts after DOMContentLoaded when pasted in <head>", () => {
  const { appended, docListeners, documentStub } = runLoader({ body: false });
  assert.equal(appended.length, 0);
  (documentStub as { body: unknown }).body = {
    appendChild: (el: El) => appended.push(el),
  };
  docListeners["DOMContentLoaded"]();
  assert.equal(appended.length, 1);
});

test("loader does not stack a second pill for the same key", () => {
  const { appended, fetches } = runLoader({ existingPillKey: "pk_0123456789abcdef" });
  assert.equal(appended.length, 0);
  assert.equal(fetches.length, 0);
});

test("loader rejects corrupt cache and honours BCP 47 / light overrides", () => {
  const cache = JSON.stringify({
    // No `at`: previously never expired. Accent is a CSS injection attempt.
    cfg: { accent_color: "red;position:fixed;inset:0", theme: "dark", language: "en" },
  });
  const { appended, fetches } = runLoader({
    cache,
    attrs: {
      "data-feedloop-lang": "es-ES",
      "data-feedloop-theme": "light",
      "data-feedloop-api": "https://feedloop.example/",
    },
  });
  assert.equal(appended.length, 1);
  const pill = appended[0];
  assert.match(pill.style.cssText, /background:#111111;/);
  assert.equal(pill.attrs["aria-label"], "Abrir panel de feedback");
  // Trailing slash on the API base must not produce a double slash.
  assert.equal(
    fetches[0],
    "https://feedloop.example/api/public/config?key=pk_0123456789abcdef"
  );
  // Clicking opens the frame with the overridden light theme + Spanish.
  pill.listeners["click"]();
  const frame = appended[1];
  assert.match(frame.src ?? "", /theme=light/);
  assert.match(frame.src ?? "", /lang=es/);
});

test("loader ignores a non-http(s) or relative data-feedloop-api", () => {
  // A schemeless value fetched config from the customer's own origin;
  // a javascript: value would end up as the iframe src.
  for (const api of ["feedloop.example.com", "javascript:alert(1)", "//evil.example"]) {
    const { fetches } = runLoader({ attrs: { "data-feedloop-api": api } });
    assert.equal(
      fetches[0],
      "https://feedloop.example/api/public/config?key=pk_0123456789abcdef",
      api
    );
  }
  const ok = runLoader({ attrs: { "data-feedloop-api": "https://api.example.com/base/" } });
  assert.equal(
    ok.fetches[0],
    "https://api.example.com/base/api/public/config?key=pk_0123456789abcdef"
  );
});

test("loader pill label follows the board language", () => {
  const es = runLoader({ attrs: { "data-feedloop-lang": "es" } });
  assert.match(es.appended[0].innerHTML ?? "", /<span>Comentarios<\/span>/);
  const en = runLoader({});
  assert.match(en.appended[0].innerHTML ?? "", /<span>Feedback<\/span>/);
});

test("loader stacks a second project's pill above the first", () => {
  const { appended } = runLoader({ existingPillKey: "pk_otherproject0000" });
  assert.equal(appended.length, 1);
  assert.match(appended[0].style.cssText, /bottom:68px;/);
  appended[0].listeners["click"]();
  assert.match(appended[1].style.cssText, /bottom:118px;/);
  const single = runLoader({});
  assert.match(single.appended[0].style.cssText, /bottom:20px;/);
});

test("loader trims a whitespace-padded key from the snippet", () => {
  // A key pasted with surrounding spaces failed the server key
  // pattern, so the board showed "broken" for a correct snippet.
  const { appended, fetches } = runLoader({
    attrs: { "data-feedloop-key": "  pk_0123456789abcdef  " },
  });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].attrs["data-feedloop-pill"], "pk_0123456789abcdef");
  assert.match(fetches[0], /key=pk_0123456789abcdef$/);
});


test("loader pill text stays readable on a light accent", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#ffeb00", theme: "light", language: "en" },
  });
  const { appended } = runLoader({ cache });
  // White text on yellow is unreadable; light accents get dark text.
  assert.match(appended[0].style.cssText, /background:#ffeb00;color:#111111;/);
  const dark = runLoader({});
  assert.match(dark.appended[0].style.cssText, /background:#111111;color:#fff;/);
});


test("loader pill exposes expanded state and Escape returns focus", () => {
  const { appended, docListeners } = runLoader({});
  const pill = appended[0] as El & { focused?: boolean; focus?: () => void };
  pill.focus = () => { pill.focused = true; };
  assert.equal(pill.attrs["aria-expanded"], "false");
  pill.listeners["click"]();
  assert.equal(pill.attrs["aria-expanded"], "true");
  docListeners["keydown"]({ key: "Escape" });
  assert.equal(pill.attrs["aria-expanded"], "false");
  assert.equal(pill.focused, true);
});

test("loader panel can be reopened after closing", () => {
  const { appended } = runLoader({});
  const pill = appended[0];
  pill.listeners["click"]();
  const frame = appended[1];
  assert.equal(frame.style.opacity, "1");
  assert.equal(frame.style.pointerEvents, "auto");
  pill.listeners["click"]();
  assert.equal(frame.style.opacity, "0");
  assert.equal(frame.style.pointerEvents, "none");
  // Reopening an existing frame took the hide branch: aria-expanded
  // said open while the panel stayed invisible and unclickable.
  pill.listeners["click"]();
  assert.equal(pill.attrs["aria-expanded"], "true");
  assert.equal(frame.style.opacity, "1");
  assert.equal(frame.style.pointerEvents, "auto");
});

test("loader tolerates padded/cased config values and embed attributes", () => {
  // Same hand-edited shapes the server now accepts: the loader's
  // own normaliser still reverted them to defaults.
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: {
      accent_color: " #ffeb00 ",
      widget_position: "Bottom-Left",
      theme: " Dark ",
      language: "es",
      hide_badge: "true",
    },
  });
  const { appended } = runLoader({ cache });
  const pill = appended[0];
  assert.match(pill.style.cssText, /background:#ffeb00;/);
  assert.match(pill.style.cssText, /left:20px;/);
  pill.listeners["click"]();
  const frame = appended[1];
  assert.match(frame.src ?? "", /theme=dark/);
  assert.match(frame.src ?? "", /hide_badge=1/);
  // Embed attribute with padding/case.
  const attr = runLoader({ attrs: { "data-feedloop-theme": " Dark " } });
  attr.appended[0].listeners["click"]();
  assert.match(attr.appended[1].src ?? "", /theme=dark/);
});


test("loader closes on Escape message from its own frame only", () => {
  // Once the user clicks into the iframe, Escape keydowns go to the
  // frame document and never reach the parent loader, so the panel
  // could not be closed with Escape. The widget posts a message;
  // the loader must honour it only from its own frame.
  const { appended, created, winListeners } = runLoader({});
  const pill = appended[0];
  pill.listeners["click"]();
  const frame = created.find((el) => el.title?.includes("feedback"))!;
  assert.equal(pill.attrs["aria-expanded"], "true");
  frame.contentWindow = { marker: "frame" };
  // A message from some other window must not close the panel.
  winListeners["message"]({
    data: { type: "feedloop:close" },
    source: { marker: "other" },
  });
  assert.equal(pill.attrs["aria-expanded"], "true");
  winListeners["message"]({
    data: { type: "feedloop:close" },
    source: frame.contentWindow,
  });
  assert.equal(pill.attrs["aria-expanded"], "false");
});

test("loader accepts an alpha-hex accent by dropping alpha", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#11223344", theme: "light", language: "en" },
  });
  const { appended } = runLoader({ cache });
  assert.match(appended[0].style.cssText, /background:#112233;/);
});

test("loader does not stack above a pill on the opposite side", () => {
  // Stack offset counted every existing pill, so a bottom-right
  // embed floated 48px up just because another project sat
  // bottom-left, where nothing was in its way.
  const { appended } = runLoader({
    existingPillKey: "pk_otherproject0000",
    existingPillStyle: { left: "20px" },
  });
  assert.match(appended[0].style.cssText, /bottom:20px;/);
  appended[0].listeners["click"]();
  assert.match(appended[1].style.cssText, /bottom:70px;/);
});

test("loader ignores a malformed 200 config instead of clobbering cache", async () => {
  // A proxy/error JSON body with a 200 normalised to all-defaults,
  // overwrote the good cached config and reset the pill; only a
  // body carrying at least one known config field may apply.
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#ff0000", theme: "dark", language: "es" },
  });
  const bad = runLoader({ cache, fetchJson: { error: "upstream" } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bad.cacheWrites.length, 0);
  assert.match(bad.appended[0].style.cssText, /background:#ff0000;/);
  assert.equal(bad.appended[0].style.background, undefined);
  const good = runLoader({
    cache,
    fetchJson: { accent_color: "#00aa00", theme: "light", language: "en" },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(good.cacheWrites.length, 1);
  assert.equal(good.appended[0].style.background, "#00aa00");
});

test("loader closed frame is visibility:hidden, not just transparent", () => {
  // opacity:0 + pointer-events:none still left the iframe in
  // the host page's tab order: keyboard users tabbed into an
  // invisible widget. visibility:hidden removes it from both.
  const { appended } = runLoader({});
  const pill = appended[0];
  pill.listeners["click"]();
  const frame = appended[1];
  assert.equal(frame.style.visibility, "visible");
  pill.listeners["click"]();
  assert.equal(frame.style.visibility, "hidden");
  pill.listeners["click"]();
  assert.equal(frame.style.visibility, "visible");
});

test("loader pill text picks the higher-contrast colour (WCAG)", () => {
  // Gamma-encoded luminance put white text on #3b82f6 (3.7:1,
  // fails AA for 12px bold); dark text there is 5.1:1.
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#3b82f6", theme: "light", language: "en" },
  });
  const { appended } = runLoader({ cache });
  assert.match(appended[0].style.cssText, /background:#3b82f6;color:#111111;/);
});

test("loader honours espanol/esp/ingles language spellings like the widget", () => {
  // types.ts and the widget merge accept "espanol"/"esp"/"ingles",
  // but the loader's own list did not: data-feedloop-lang="espanol"
  // gave a Spanish board an English pill and aria-label.
  for (const lang of ["espanol", "esp", "español"]) {
    const { appended } = runLoader({ attrs: { "data-feedloop-lang": lang } });
    assert.match(appended[0].innerHTML ?? "", /Comentarios/);
    assert.equal(appended[0].attrs["aria-label"], "Abrir panel de feedback");
  }
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "light", language: "es" },
  });
  const { appended } = runLoader({ cache, attrs: { "data-feedloop-lang": "ingles" } });
  assert.match(appended[0].innerHTML ?? "", /Feedback/);
});

test("loader accepts bottom_left position from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "light", language: "en", widget_position: "bottom_left" },
  });
  const { appended } = runLoader({ cache });
  assert.match(appended[0].style.cssText, /left:20px;/);
});

test("loader accepts hide_badge 1 from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "light", language: "en", hide_badge: "1" },
  });
  const { appended } = runLoader({ cache });
  appended[0].listeners["click"]();
  assert.match(appended[1].src ?? "", /hide_badge=1/);
});

test("loader accepts dark_mode theme from cache and DarkMode attribute", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "dark_mode", language: "en" },
  });
  const cached = runLoader({ cache });
  cached.appended[0].listeners["click"]();
  assert.match(cached.appended[1].src ?? "", /theme=dark/);
  const attr = runLoader({ attrs: { "data-feedloop-theme": "DarkMode" } });
  attr.appended[0].listeners["click"]();
  assert.match(attr.appended[1].src ?? "", /theme=dark/);
});

test("loader accepts bottomLeft position from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "light", language: "en", widget_position: "bottomLeft" },
  });
  const { appended } = runLoader({ cache });
  assert.match(appended[0].style.cssText, /left:20px;/);
});

test("loader accepts hide_badge yes from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "#111111", theme: "light", language: "en", hide_badge: "yes" },
  });
  const { appended } = runLoader({ cache });
  appended[0].listeners["click"]();
  assert.match(appended[1].src ?? "", /hide_badge=1/);
});

test("loader honours data-feedloop-lang=spa", () => {
  const { appended } = runLoader({ attrs: { "data-feedloop-lang": "spa" } });
  assert.equal(appended[0].attrs["aria-label"], "Abrir panel de feedback");
});

test("loader accepts bare hex accent from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "ff0000", theme: "light", language: "en" },
  });
  const { appended } = runLoader({ cache });
  assert.match(appended[0].style.cssText, /background:#ff0000;/);
});

test("loader accepts separator-less position from cached config", async () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { widget_position: "bottomleft" },
  });
  const { appended } = runLoader({ cache });
  assert.equal(appended.length, 1);
  assert.match(appended[0].style.cssText ?? "", /left:20px/);
});

test("loader canonicalises an uppercased or quoted key before use", () => {
  // The server accepts uppercased/quoted keys, but the loader
  // used the raw attribute for pill dedupe, the config cache and
  // the frame URL: the same project embedded twice with different
  // key spellings stacked two pills, and voter identity inside
  // the frame split by spelling.
  const dup = runLoader({
    attrs: { "data-feedloop-key": '"PK_0123456789ABCDEF"' },
    existingPillKey: "pk_0123456789abcdef",
  });
  assert.equal(dup.appended.length, 0);
  assert.equal(dup.fetches.length, 0);
  const fresh = runLoader({
    attrs: { "data-feedloop-key": " PK_0123456789ABCDEF " },
  });
  assert.equal(fresh.appended.length, 1);
  assert.match(fresh.fetches[0], /key=pk_0123456789abcdef$/);
  assert.equal(
    fresh.appended[0].attrs["data-feedloop-pill"],
    "pk_0123456789abcdef"
  );
});

test("loader canonicalises an rgb() accent from cached config", () => {
  const cache = JSON.stringify({
    at: Date.now(),
    cfg: { accent_color: "rgb(255, 0, 0)" },
  });
  const { appended } = runLoader({ cache });
  assert.equal(appended.length, 1);
  assert.match(appended[0].style.cssText, /background:#ff0000;/);
});

test("loader honours a qualified language name attribute", () => {
  const { appended } = runLoader({
    attrs: { "data-feedloop-lang": "Spanish (Latin America)" },
  });
  assert.equal(appended.length, 1);
  assert.match(appended[0].innerHTML ?? "", /Comentarios/);
});
