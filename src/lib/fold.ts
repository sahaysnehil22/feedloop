/**
 * Fold text for search matching: lowercase and strip diacritics, so
 * a Spanish user typing "configuracion" matches "Configuración"
 * (and vice versa). Shared by the server similar-ideas lookup and
 * the widget board search, which previously folded only on the
 * server side. Kept in its own module so the widget bundle does
 * not pull in the rest of the public-API helpers.
 *
 * Some letters have no NFD decomposition, so stripping combining
 * marks leaves them untouched: "strasse" never matched "Straße"
 * and "aesop" never matched "Æsop". Map those explicitly.
 */
const NON_DECOMPOSING: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
  ŋ: "n",
  ħ: "h",
  ŧ: "t",
  // Greek final sigma: toLowerCase produces ς word-finally and σ
  // elsewhere, so "ΟΔΟΣ" and "οδοσ" folded to different strings.
  ς: "σ",
};

export function foldForSearch(text: string): string {
  return text
    // NFKD, not NFD: compatibility forms (ﬁ ligature, fullwidth,
    // circled digits) only decompose under NFKD, so "file" never
    // matched a title containing "ﬁle".
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[ßæœøđðłþıŋħŧς]/g, (c) => NON_DECOMPOSING[c] ?? c);
}
