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
  const key = firstSearchParam(sp.key) || "";
  return (
    <Widget
      projKey={key}
      init={{
        theme: firstSearchParam(sp.theme) === "dark" ? "dark" : "light",
        accent_color: firstSearchParam(sp.accent),
        language: normalizeLang(firstSearchParam(sp.lang)),
        hide_badge: firstSearchParam(sp.hide_badge) === "1",
      }}
    />
  );
}
