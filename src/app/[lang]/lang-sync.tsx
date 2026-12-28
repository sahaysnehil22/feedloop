"use client";

import { useEffect } from "react";
import type { Lang } from "@/lib/types";

/**
 * Keep <html lang> in step with the landing language. The root
 * layout hardcodes lang="en" (it sits above the [lang] segment),
 * so the Spanish landing was announced to screen readers and
 * search engines as English.
 */
export default function LangSync({ lang }: { lang: Lang }) {
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [lang]);
  return null;
}
