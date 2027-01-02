import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeAccent, normalizeProject } from "../src/lib/project.ts";

test("normalizeProject validates enums, accent and badge flag", () => {
  const p = normalizeProject("p1", {
    name: "Demo",
    public_key: "pk_abc",
    accent_color: "red;position:fixed",
    widget_position: "top-left",
    theme: "solarized",
    language: "es-ES",
    hide_badge: "false",
    created_at: { seconds: 0 },
  });
  assert.equal(p.accent_color, "#111111");
  assert.equal(p.widget_position, "bottom-right");
  assert.equal(p.theme, "light");
  assert.equal(p.language, "es");
  assert.equal(p.hide_badge, false);
  assert.equal(p.created_at, "1970-01-01T00:00:00.000Z");
});

test("normalizeProject keeps valid values and defaults missing ones", () => {
  const p = normalizeProject("p2", {
    accent_color: "#0af",
    widget_position: "bottom-left",
    theme: "dark",
    language: "en",
    hide_badge: true,
  });
  assert.equal(p.accent_color, "#00aaff");
  assert.equal(p.widget_position, "bottom-left");
  assert.equal(p.theme, "dark");
  assert.equal(p.hide_badge, true);
  assert.equal(p.name, "");
  assert.equal(normalizeAccent("#A1B2C3"), "#A1B2C3");
  assert.equal(normalizeAccent("blue"), "#111111");
  assert.equal(normalizeAccent(undefined), "#111111");
});

test("normalizeAccent expands short hex for the colour input", () => {
  assert.equal(normalizeAccent("#0af"), "#00aaff");
  assert.equal(normalizeAccent("#ABC"), "#AABBCC");
  assert.equal(normalizeAccent("#a1b2c3"), "#a1b2c3");
});

test("normalizeProject trims and caps name, trims public_key", () => {
  const p = normalizeProject("p3", {
    name: `  ${"x".repeat(200)}  `,
    public_key: "  pk_abc  ",
  });
  assert.equal(p.name.length, 80);
  assert.equal(p.public_key, "pk_abc");
});

import { installSnippet } from "../src/lib/project.ts";

test("normalizeProject caps name by graphemes, not UTF-16 units", () => {
  const p = normalizeProject("p4", { name: "a".repeat(79) + "\u{1f600}\u{1f600}" });
  assert.equal(p.name, "a".repeat(79) + "\u{1f600}");
});

test("installSnippet escapes the public key attribute", () => {
  const snip = installSnippet("https://feedloop.example", 'x" onload="alert(1)');
  assert.equal(snip.includes('onload="'), false);
  assert.equal(snip.includes("&quot;"), true);
  assert.equal(
    installSnippet("https://feedloop.example", "pk_0123456789abcdef"),
    '<script async src="https://feedloop.example/loader.js"\n        data-feedloop-key="pk_0123456789abcdef"></script>'
  );
});

test("normalizeProject tolerates hand-edited case, padding and string flags", () => {
  // Console edits like theme "Dark", accent " #0af ", hide_badge
  // "true" silently reverted to light/default/shown; a bidi override
  // or newline in the name reached the widget header raw.
  const p = normalizeProject("x", {
    name: "Evil\u202e name\nline",
    theme: " Dark ",
    widget_position: "Bottom-Left",
    hide_badge: "true",
    accent_color: " #0af ",
  });
  assert.equal(p.theme, "dark");
  assert.equal(p.widget_position, "bottom-left");
  assert.equal(p.hide_badge, true);
  assert.equal(p.accent_color, "#00aaff");
  assert.equal(p.name, "Evil name line");
  assert.equal(normalizeProject("x", { hide_badge: "false" }).hide_badge, false);
});

import { normalizeSettings } from "../src/lib/project.ts";

test("normalizeSettings canonicalises the settings form or rejects a blank name", () => {
  // Save wrote form values raw: a name of only bidi/zero-width
  // characters passed trim, stored, then read back as "" in the
  // widget header; a blank name silently kept the old one while
  // the page still showed "Saved."
  assert.equal(
    normalizeSettings({
      name: "\u202e\u200b",
      accent_color: "#111111",
      widget_position: "bottom-right",
      theme: "light",
      language: "en",
      hide_badge: false,
    }),
    null
  );
  assert.deepEqual(
    normalizeSettings({
      name: "  My   App\n",
      accent_color: " #0AF ",
      widget_position: " Bottom-Left ",
      theme: " Dark ",
      language: "es-ES",
      hide_badge: true,
    }),
    {
      name: "My App",
      accent_color: "#00AAFF",
      widget_position: "bottom-left",
      theme: "dark",
      language: "es",
      hide_badge: true,
    }
  );
});

test("normalizeAccent drops the alpha channel instead of the colour", () => {
  // A hand-edited #rrggbbaa / #rgba accent is a real colour, but
  // the 3/6-digit check reverted it to the default black; the
  // dashboard colour input cannot represent alpha, so drop it.
  assert.equal(normalizeAccent("#11223344"), "#112233");
  assert.equal(normalizeAccent("#1234"), "#112233");
  assert.equal(normalizeAccent("#112233"), "#112233");
});

import { settingsDirty } from "../src/lib/project.ts";

test("settingsDirty compares canonical form, not raw keystrokes", () => {
  // Leaving Settings (tab switch, back link, reload) silently
  // discarded edits. Padding/case-only differences that save
  // would canonicalise away must not warn, real edits must.
  const project = {
    name: "My App", accent_color: "#00aaff", widget_position: "bottom-left" as const,
    theme: "dark" as const, language: "es" as const, hide_badge: true,
  };
  assert.equal(settingsDirty({ ...project, name: "  My App  ", accent_color: "#00AAFF" }, project), false);
  assert.equal(settingsDirty({ ...project, name: "Other" }, project), true);
  assert.equal(settingsDirty({ ...project, hide_badge: false }, project), true);
  assert.equal(settingsDirty({ ...project, name: "" }, project), true);
});

test("normalizeProject accepts the snake_case widget_position spelling", () => {
  // Every stored field is snake_case, so a hand-edited document
  // naturally holds "bottom_left"; only the hyphenated value was
  // accepted and the widget silently stayed bottom-right.
  assert.equal(
    normalizeProject("p", { name: "A", widget_position: "bottom_left" }).widget_position,
    "bottom-left"
  );
  assert.equal(
    normalizeProject("p", { name: "A", widget_position: " Bottom Left " }).widget_position,
    "bottom-left"
  );
});

test("normalizeProject accepts numeric/string 1 hide_badge", () => {
  // The widget override already accepts hide_badge=1 (the loader's
  // own spelling), but a stored 1 / "1" read back as false and the
  // badge the owner paid to hide stayed on.
  assert.equal(normalizeProject("p", { name: "A", hide_badge: 1 }).hide_badge, true);
  assert.equal(normalizeProject("p", { name: "A", hide_badge: "1" }).hide_badge, true);
  assert.equal(normalizeProject("p", { name: "A", hide_badge: 0 }).hide_badge, false);
  assert.equal(normalizeProject("p", { name: "A", hide_badge: "0" }).hide_badge, false);
});

test("normalizeProject accepts dark_mode/DarkMode theme spellings", () => {
  // Next to snake_case field names, "dark_mode" is the natural
  // hand-edit (and DarkMode the JS one); only exact "dark" counted,
  // so the widget silently stayed light.
  for (const theme of ["dark_mode", "dark-mode", "DarkMode", "dark mode"]) {
    assert.equal(normalizeProject("p", { name: "A", theme }).theme, "dark", theme);
  }
  assert.equal(normalizeProject("p", { name: "A", theme: "light_mode" }).theme, "light");
  assert.equal(normalizeProject("p", { name: "A", theme: "solarized" }).theme, "light");
});

test("normalizeProject accepts bottomLeft/bottom.left position spellings", () => {
  // camelCase is the JS spelling and dots the console-edit one;
  // both silently reverted the pill to bottom-right.
  for (const widget_position of ["bottomLeft", "bottom.left", "BottomLeft"]) {
    assert.equal(
      normalizeProject("p", { name: "A", widget_position }).widget_position,
      "bottom-left",
      widget_position
    );
  }
});

test("normalizeProject accepts yes/no/on/off hide_badge spellings", () => {
  // Hand-edited boolean fields commonly hold yes/on; only
  // true/1 counted, so the badge stayed despite the setting.
  for (const hide_badge of ["yes", "on", "Yes", " ON "]) {
    assert.equal(normalizeProject("p", { name: "A", hide_badge }).hide_badge, true, hide_badge);
  }
  for (const hide_badge of ["no", "off", "false", "0"]) {
    assert.equal(normalizeProject("p", { name: "A", hide_badge }).hide_badge, false, hide_badge);
  }
});

test("normalizeProject accepts bare hex accents without the hash", () => {
  // Brand colours are commonly copied as bare hex ("0af",
  // "ff0000"); only the #-form counted, reverting to near-black.
  assert.equal(normalizeProject("p", { name: "A", accent_color: "0af" }).accent_color, "#00aaff");
  assert.equal(normalizeProject("p", { name: "A", accent_color: "FF0000" }).accent_color, "#FF0000");
  assert.equal(normalizeProject("p", { name: "A", accent_color: "red" }).accent_color, "#111111");
});

test("normalizeProject accepts separator-less widget_position spellings", () => {
  // "bottomleft" is the natural hand-edit next to the snake_case
  // fields; only separated/camel forms counted, so the pill
  // silently stayed bottom-right.
  assert.equal(
    normalizeProject("p", { widget_position: "bottomleft" }).widget_position,
    "bottom-left"
  );
  assert.equal(
    normalizeProject("p", { widget_position: "BottomRight" }).widget_position,
    "bottom-right"
  );
});

test("normalizeAccent canonicalises rgb() accents to hex", () => {
  // Brand colours copied from design tools arrive as rgb(); only
  // hex counted, so the accent silently reverted to near-black
  // and saving settings overwrote it for good.
  assert.equal(normalizeAccent("rgb(255, 0, 0)"), "#ff0000");
  assert.equal(normalizeAccent("rgba(255, 0, 0, 0.5)"), "#ff0000");
  assert.equal(normalizeAccent("rgb(255 128 0 / 50%)"), "#ff8000");
  assert.equal(normalizeAccent("rgb(100%, 0%, 0%)"), "#ff0000");
  assert.equal(normalizeAccent("rgb(300, -5, 0)"), "#ff0000");
  assert.equal(normalizeAccent("rgb(1, 2)"), "#111111");
  assert.equal(normalizeAccent("rgb(a, b, c)"), "#111111");
});
