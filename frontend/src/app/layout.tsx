import type { Metadata } from "next";
import "./globals.css";
import BrowserTelemetry from "@/components/BrowserTelemetry";
import { ThemeProvider } from "@/context/ThemeContext";
import { LanguageProvider } from "@/context/LanguageContext";

export const metadata: Metadata = {
  title: "EcoTraffic GIS",
  description:
    "AI-Based Decision Support System for Sustainable Public Transport Development via Transport Emission Analysis in Yogyakarta City",
};

// Applies the stored (or OS) theme and stored language before first paint.
const bootScript = `(function(){try{var q=new URLSearchParams(location.search);var t=q.get("theme")||localStorage.getItem("ecotraffic.theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}document.documentElement.dataset.theme=t;var l=q.get("lang")||localStorage.getItem("ecotraffic.lang");document.documentElement.lang=(l==="en"||l==="id")?l:"id";}catch(e){document.documentElement.dataset.theme="dark";document.documentElement.lang="id";}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body>
        <ThemeProvider>
          <LanguageProvider>
            <BrowserTelemetry />
            {children}
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
