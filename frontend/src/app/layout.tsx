import type { Metadata, Viewport } from "next";
import { Inter, Onest, Space_Mono } from "next/font/google";
import "./globals.css";
import BrowserTelemetry from "@/components/BrowserTelemetry";
import DashboardShell from "@/components/Dashboard/DashboardShell";
import { EmissionsProvider } from "@/context/EmissionsContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { QueryProvider } from "@/context/QueryProvider";
import { ThemeProvider } from "@/context/ThemeContext";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const onest = Onest({ subsets: ["latin"], variable: "--font-onest" });
const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-space-mono",
});

export const metadata: Metadata = {
  title: {
    default: "EcoTraffic GIS",
    template: "%s · EcoTraffic GIS",
  },
  description:
    "AI-Based Decision Support System for Sustainable Public Transport Development via Transport Emission Analysis in Yogyakarta City",
};

export const viewport: Viewport = {
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfbf8" },
    { media: "(prefers-color-scheme: dark)", color: "#101013" },
  ],
};

// Applies the stored (or OS) theme and stored language before first paint.
const bootScript = `(function(){try{var q=new URLSearchParams(location.search);var t=q.get("theme")||localStorage.getItem("ecotraffic.theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}document.documentElement.dataset.theme=t;var l=q.get("lang")||localStorage.getItem("ecotraffic.lang");document.documentElement.lang=(l==="en"||l==="id")?l:"id";}catch(e){document.documentElement.dataset.theme="dark";document.documentElement.lang="id";}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${inter.variable} ${onest.variable} ${spaceMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body>
        <QueryProvider>
          <ThemeProvider>
            <LanguageProvider>
              <BrowserTelemetry />
              <EmissionsProvider>
                <DashboardShell>{children}</DashboardShell>
              </EmissionsProvider>
            </LanguageProvider>
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
