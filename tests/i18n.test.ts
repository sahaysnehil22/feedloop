import { test } from "node:test";
import assert from "node:assert/strict";
import { getStrings, normalizeLang, statusLabel } from "../src/lib/i18n.ts";

test("normalizeLang accepts BCP 47 tags, case and surrounding space", () => {
  assert.equal(normalizeLang("es"), "es");
  assert.equal(normalizeLang("es-ES"), "es");
  assert.equal(normalizeLang("es_MX"), "es");
  assert.equal(normalizeLang("ES"), "es");
  assert.equal(normalizeLang(" es "), "es");
  assert.equal(normalizeLang("en-US"), "en");
});

test("normalizeLang defaults unknown or missing tags to English", () => {
  assert.equal(normalizeLang("fr"), "en");
  assert.equal(normalizeLang(""), "en");
  assert.equal(normalizeLang(null), "en");
  assert.equal(normalizeLang(undefined), "en");
});

test("Spanish and English dictionaries expose the same keys", () => {
  assert.deepEqual(
    Object.keys(getStrings("es")).sort(),
    Object.keys(getStrings("en")).sort()
  );
  assert.equal(statusLabel("es", "in_progress"), "En progreso");
  assert.equal(statusLabel("en", "in_progress"), "In progress");
});

import { firstSearchParam } from "../src/lib/types.ts";

test("normalizeLang survives non-string input from repeated query params", () => {
  // Next.js hands repeated params (?lang=es&lang=en) over as an
  // array; v.trim threw and the widget page 500ed.
  assert.equal(normalizeLang(["es"] as unknown as string), "en");
  assert.equal(normalizeLang(42 as unknown as string), "en");
});

test("firstSearchParam takes the first of a repeated query param", () => {
  assert.equal(firstSearchParam("pk_abc"), "pk_abc");
  assert.equal(firstSearchParam(["pk_abc", "pk_other"]), "pk_abc");
  assert.equal(firstSearchParam([]), undefined);
  assert.equal(firstSearchParam(undefined), undefined);
});

test("getStrings and statusLabel survive bogus lang/status values", () => {
  // dicts["constructor"] is Object's constructor function, not a
  // dictionary: every string lookup on it returned undefined.
  const s = getStrings("constructor" as never);
  assert.equal(s["widget.vote"], "Vote");
  // An unknown status rendered the raw key "status.bogus" in the
  // widget; elsewhere unknown statuses normalise to "open".
  assert.equal(statusLabel("en", "bogus" as never), "Open");
  assert.equal(statusLabel("es", "bogus" as never), "Abierta");
});

test("normalizeLang accepts language names, not just tags", () => {
  // Embedders write data-feedloop-lang="spanish" / project settings
  // hold "español"; both silently fell back to English.
  assert.equal(normalizeLang("spanish"), "es");
  assert.equal(normalizeLang("Español"), "es");
  assert.equal(normalizeLang("castellano"), "es");
  assert.equal(normalizeLang("english"), "en");
});

test("statusLabel canonicalises status case and separators", () => {
  assert.equal(statusLabel("en", " Planned " as never), "Planned");
  assert.equal(statusLabel("es", "in-progress" as never), "En progreso");
  assert.equal(statusLabel("en", "bogus" as never), "Open");
});

import { t } from "../src/lib/i18n.ts";

test("t falls back for prototype keys instead of returning a function", () => {
  // d["constructor"] inherits Object's constructor, so the ??
  // fallback never fired and a bogus key rendered a function.
  assert.equal(t("en", "constructor" as never), "constructor");
  assert.equal(t("es", "toString" as never), "toString");
  assert.equal(t("es", "widget.vote"), "Votar");
});

test("normalizeLang accepts ASCII and ISO 639-2 Spanish names", () => {
  // "spanish"/"español"/"castellano" were accepted, but the ASCII
  // spelling an embedder without a Spanish keyboard writes --
  // "espanol" -- and the ISO 639-2 code "esp" fell back to English.
  assert.equal(normalizeLang("espanol"), "es");
  assert.equal(normalizeLang("esp"), "es");
});

test("statusLabel canonicalises slash and punctuated status spellings", () => {
  // Hand-edited documents also use "in/progress" (the separator
  // every other field avoids) and stray punctuation from a console
  // edit; both fell back to "open" and emptied the roadmap column.
  assert.equal(statusLabel("en", "in/progress" as never), "In progress");
  assert.equal(statusLabel("es", "in/progress" as never), "En progreso");
  assert.equal(statusLabel("en", "planned." as never), "Planned");
  assert.equal(statusLabel("en", "_launched_" as never), "Launched");
  assert.equal(statusLabel("en", "in//progress" as never), "In progress");
});

test("normalizeLang accepts the ISO 639-2 spa code", () => {
  // "esp" was accepted but "spa" — the actual ISO 639-2 code for
  // Spanish, as in data-feedloop-lang="spa" — fell back to English.
  assert.equal(normalizeLang("spa"), "es");
  assert.equal(normalizeLang("SPA"), "es");
});

test("getStrings and t resolve raw language tags, not just en/es", () => {
  // Callers that hand over a raw tag ("es-ES" from a browser or
  // embed attribute) got English: only exact "es" hit the Spanish
  // dictionary, even though normalizeLang resolves the same tag.
  assert.equal(getStrings("es-ES" as never)["widget.vote"], "Votar");
  assert.equal(getStrings("es_MX" as never)["widget.vote"], "Votar");
  assert.equal(getStrings("spa" as never)["widget.vote"], "Votar");
  assert.equal(t("es-MX" as never, "widget.vote"), "Votar");
  assert.equal(getStrings("en-US" as never)["widget.vote"], "Vote");
  assert.equal(getStrings("fr" as never)["widget.vote"], "Vote");
});

test("normalizeLang accepts qualified language names", () => {
  // Embedders and hand-edited settings write the full name with
  // a qualifier; only the bare name counted, so the board fell
  // back to English.
  assert.equal(normalizeLang("Spanish (Latin America)"), "es");
  assert.equal(normalizeLang("español (latinoamérica)"), "es");
  assert.equal(normalizeLang("English (US)"), "en");
});
