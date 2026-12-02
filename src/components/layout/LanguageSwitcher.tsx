"use client";

import { useLang, type AppLanguage } from "@/lib/i18n";

/**
 * EN / ಕನ್ನಡ switch. On small screens it is a single button showing the other language, so it
 * never crowds the header; from `sm` up both options are shown.
 */
export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLang();
  const other: AppLanguage = lang === "en" ? "kn" : "en";

  return (
    <>
      <button
        type="button"
        onClick={() => setLang(other)}
        data-testid={`lang-switch-${other}-compact`}
        aria-label={other === "kn" ? "ಕನ್ನಡಕ್ಕೆ ಬದಲಿಸಿ (Switch to Kannada)" : "Switch to English"}
        className={`sm:hidden inline-flex h-9 min-w-9 items-center justify-center rounded-xl border border-[#DDDCD3] bg-white px-2 text-[12px] font-semibold text-[#355858] active:bg-[#E9ECE6] ${className}`}
      >
        {other === "en" ? "EN" : "ಕ"}
      </button>
      <div
        className={`hidden sm:inline-flex items-center rounded-lg border border-[#DDDCD3] bg-white p-0.5 text-[11px] font-semibold ${className}`}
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
              lang === code ? "bg-[#355858] text-white" : "text-[#65736B] hover:text-[#293732]"
            }`}
          >
            {code === "en" ? "EN" : "ಕನ್ನಡ"}
          </button>
        ))}
      </div>
    </>
  );
}
