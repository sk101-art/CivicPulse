"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Mic, MicOff } from "lucide-react";
import { useLang, useT } from "@/lib/i18n";

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const emptySubscribe = () => () => {};

/**
 * Web Speech API voice input for report descriptions.
 * Hidden automatically when SpeechRecognition is unsupported; never sends audio to the server.
 */
export function VoiceDescriptionButton({
  onTranscript,
}: {
  onTranscript: (text: string) => void;
}) {
  const supported = useSyncExternalStore(
    emptySubscribe,
    () => getSpeechCtor() !== null,
    () => false
  );
  const { lang } = useLang();
  const t = useT();
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  if (!supported) {
    return null;
  }

  const toggle = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechCtor();
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = lang === "kn" ? "kn-IN" : "en-IN";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (event) => {
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i++) {
        const alt = event.results[i]?.[0];
        if (alt?.transcript) parts.push(alt.transcript.trim());
      }
      const combined = parts.join(" ").trim();
      if (combined) {
        onTranscript(combined);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);

    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <button
      type="button"
      onClick={toggle}
      data-testid="voice-input-btn"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
        listening
          ? "border-[#B76F60] bg-[#FDF2F0] text-[#B76F60]"
          : "border-[#DDDCD3] bg-white text-[#355858] hover:bg-[#FAF9F5]"
      }`}
    >
      {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
      <span>{listening ? t("report.voiceListening") : t("report.voiceStart")}</span>
    </button>
  );
}
