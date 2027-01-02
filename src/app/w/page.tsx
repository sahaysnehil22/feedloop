import Widget from "./widget";
import { firstSearchParam } from "@/lib/types";
import { normalizePublicKey } from "@/lib/public-api-helpers";

export const dynamic = "force-dynamic";

export default async function WidgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // Canonicalise like the server: voter/seen storage inside the
  // widget keys off this value, so an uppercased or quoted key in
  // a direct /w link split identity from the loader embed.
  const rawKey = firstSearchParam(sp.key) || "";
  const key = normalizePublicKey(rawKey) ?? rawKey.trim();
  // Only params actually present become overrides: passing defaults
  // for absent ones made them indistinguishable from explicit embed
  // overrides, so the fetched project config could never win (or,
  // once merging landed, always lost to a default).
  const init: Record<string, unknown> = {};
  // Raw values through: mergeWidgetCfg canonicalises case/padding
  // and string flags. Converting here first turned ?theme=Dark into
  // no override and ?hide_badge=true into an explicit "show badge".
  const theme = firstSearchParam(sp.theme);
  if (theme !== undefined) init.theme = theme;
  const accent = firstSearchParam(sp.accent);
  if (accent) init.accent_color = accent;
  const lang = firstSearchParam(sp.lang);
  // Raw value through, like theme: mergeWidgetCfg only applies a
  // recognised en/es spelling, so an unsupported tag is not an
  // override for English. The old allowlist here dropped spellings
  // normalizeLang accepts ("espanol", "ingles", "spa", "eng").
  if (lang !== undefined) init.language = lang;
  const hideBadge = firstSearchParam(sp.hide_badge);
  if (hideBadge !== undefined) init.hide_badge = hideBadge;
  return <Widget projKey={key} init={init} />;
}
