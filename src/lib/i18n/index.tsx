"use client";

import React, { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import enMessages from "@/messages/en.json";
import knMessages from "@/messages/kn.json";

export type AppLanguage = "en" | "kn";
type MessageDict = Record<string, string>;

const DICTIONARIES: Record<AppLanguage, MessageDict> = {
  en: enMessages as MessageDict,
  kn: knMessages as unknown as MessageDict,
};

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): AppLanguage {
  if (typeof document !== "undefined") {
    const match = document.cookie.match(/(?:^|;\s*)cp_lang=(en|kn)(?:;|$)/);
    if (match?.[1] === "kn" || match?.[1] === "en") {
      return match[1];
    }
  }
  if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("kn")) {
    return "kn";
  }
  return "en";
}

function getServerSnapshot(): AppLanguage {
  return "en";
}

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  t: (key: string, fallback?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLang: () => {},
  t: (key, fallback) => fallback ?? DICTIONARIES.en[key] ?? key,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const lang = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setLang = useCallback((next: AppLanguage) => {
    if (typeof document !== "undefined") {
      document.cookie = `cp_lang=${next}; path=/; max-age=31536000; SameSite=Lax`;
    }
    for (const cb of listeners) cb();

    fetch("/api/notifications/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: next }),
    }).catch(() => null);
  }, []);

  const t = useCallback(
    (key: string, fallback?: string) => {
      const dict = DICTIONARIES[lang] ?? DICTIONARIES.en;
      return dict[key] ?? DICTIONARIES.en[key] ?? fallback ?? key;
    },
    [lang]
  );

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useT() {
  return useContext(I18nContext).t;
}

export function useLang() {
  const { lang, setLang } = useContext(I18nContext);
  return { lang, setLang };
}
