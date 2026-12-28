import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";

import { env } from "@/lib/env";
import { m } from "@/messages/en";
import "./globals.css";

/** Inter (OFL, src/app/fonts/Inter-OFL.txt), self-hosted: never fetched from a third party. */
const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
  title: { default: m.app.name, template: `%s · ${m.app.name}` },
  applicationName: m.app.name,
  description: `${m.app.name}: ${m.app.category}. ${m.app.functionalTagline}`,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Nonce-based CSP (D3-4) needs every page rendered per request so Next.js can attach the
  // request's nonce to its scripts. Documented in docs/ARCHITECTURE.md §6.11.
  await connection();
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:ring-[3px] focus:ring-ring"
        >
          {m.app.skipToContent}
        </a>
        {children}
      </body>
    </html>
  );
}
