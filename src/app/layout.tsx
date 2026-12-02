import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const newsreader = localFont({
  src: [
    {
      path: "./fonts/newsreader-latin-opsz-normal.woff2",
      weight: "200 800",
      style: "normal",
    },
    {
      path: "./fonts/newsreader-latin-opsz-italic.woff2",
      weight: "200 800",
      style: "italic",
    },
  ],
  variable: "--font-display",
  display: "swap",
  fallback: ["Georgia", "Cambria", "Times New Roman", "serif"],
});

const dmSans = localFont({
  src: [
    {
      path: "./fonts/dm-sans-latin-wght-normal.woff2",
      weight: "100 1000",
      style: "normal",
    },
  ],
  variable: "--font-body",
  display: "swap",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
});

const jetbrainsMono = localFont({
  src: [
    {
      path: "./fonts/jetbrains-mono-latin-wght-normal.woff2",
      weight: "100 800",
      style: "normal",
    },
  ],
  variable: "--font-mono",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F3F2EB",
};

export const metadata: Metadata = {
  title: "CivicPulse — Civic Atlas | Municipal Road Truth Ledger",
  description: "A clearer record of the city we share. Municipal infrastructure monitoring, cryptographic evidence and transparent civic accountability.",
  keywords: ["civic tech", "road safety", "potholes", "civic atlas", "road truth ledger", "citizen reporting"],
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "CivicPulse",
  },
  icons: {
    icon: "/icons/icon-192x192.png",
    apple: "/icons/apple-touch-icon.png",
  },
};

import { Providers } from "@/components/providers";
import { CivicEmblem } from "@/components/ui/CivicLogo";

/**
 * Launch screen for the installed app. Runs before first paint so there is no flash: only when
 * opened from the home screen, once per session, and never with reduced motion. The OS splash
 * (cream background + icon, from manifest.json) hands over to this one seamlessly; it draws the
 * pulse, then fades into the app on its own (pure CSS, no JS needed to remove it).
 */
const LAUNCH_SCRIPT = `try{var m=window.matchMedia;var s=(m&&m('(display-mode: standalone)').matches)||window.navigator.standalone===true;var r=m&&m('(prefers-reduced-motion: reduce)').matches;if(s&&!r&&!sessionStorage.getItem('cp-launched')){document.documentElement.classList.add('cp-launch');sessionStorage.setItem('cp-launched','1');}}catch(e){}`;
import { Toaster } from "sonner";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      // The launch script may add a class before hydration.
      suppressHydrationWarning
      className={`${newsreader.variable} ${dmSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#F3F2EB] text-[#293732] font-body selection:bg-[#D4E3DF] selection:text-[#293732]">
        <script dangerouslySetInnerHTML={{ __html: LAUNCH_SCRIPT }} />
        <div id="cp-splash" aria-hidden="true">
          <CivicEmblem size={88} animated />
          <span className="cp-splash-word">
            Civic<span>Pulse</span>
          </span>
        </div>
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:bg-white focus:p-3 focus:underline">Skip to content</a>
        <div id="main-content" tabIndex={-1} className="contents"><Providers>{children}</Providers></div>
        <Toaster position="bottom-right" richColors theme="light" />
      </body>
    </html>
  );
}
