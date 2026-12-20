/**
 * Fold text for search matching: lowercase and strip diacritics, so
 * a Spanish user typing "configuracion" matches "Configuración"
 * (and vice versa). Shared by the server similar-ideas lookup and
 * the widget board search, which previously folded only on the
 * server side. Kept in its own module so the widget bundle does
 * not pull in the rest of the public-API helpers.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}
