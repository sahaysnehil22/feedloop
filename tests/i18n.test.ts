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
