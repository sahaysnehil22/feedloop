import Widget from "./widget";
import { normalizeLang } from "@/lib/i18n";
import { firstSearchParam } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function WidgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const key = (firstSearchParam(sp.key) || "").trim();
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
  // An unsupported tag is not an override for English; language
  // names count, matching normalizeLang.
  if (
    lang &&
    ["en", "es", "english", "spanish", "español", "castellano"].includes(
      lang.trim().toLowerCase().split(/[-_]/)[0]
    )
  ) {
    init.language = normalizeLang(lang);
  }
  const hideBadge = firstSearchParam(sp.hide_badge);
  if (hideBadge !== undefined) init.hide_badge = hideBadge;
  return <Widget projKey={key} init={init} />;
}
