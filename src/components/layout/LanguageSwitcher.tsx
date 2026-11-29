"use client";

import { useLang, type AppLanguage } from "@/lib/i18n";

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLang();

  return (
    <div
      className={`inline-flex items-center rounded-lg border border-[#DDDCD3] bg-white p-0.5 text-[11px] font-semibold ${className}`}
      role="group"
      aria-label="Language"
    >
      {(["en", "kn"] as AppLanguage[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          data-testid={`lang-switch-${code}`}
          className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
            lang === code
              ? "bg-[#355858] text-white"
              : "text-[#65736B] hover:text-[#293732]"
          }`}
        >
          {code === "en" ? "EN" : "ಕನ್ನಡ"}
        </button>
      ))}
    </div>
  );
}
