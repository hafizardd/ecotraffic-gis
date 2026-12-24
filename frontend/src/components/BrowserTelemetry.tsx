"use client";

import { useEffect } from "react";
import { onCLS, onFCP, onINP, onLCP, onTTFB } from "web-vitals";
import { flushTelemetry, reportTelemetry } from "@/services/telemetry";

export default function BrowserTelemetry() {
  useEffect(() => {
    const error = () => reportTelemetry("js_error", "page", "error");
    const rejection = () =>
      reportTelemetry("unhandled_rejection", "page", "error");
    const hidden = () => {
      if (document.hidden) {
        flushTelemetry();
      }
    };
    onLCP((metric) =>
      reportTelemetry("web_vital_lcp", "page", "ok", metric.value),
    );
    onFCP((metric) =>
      reportTelemetry("web_vital_fcp", "page", "ok", metric.value),
    );
    onINP((metric) =>
      reportTelemetry("web_vital_inp", "page", "ok", metric.value),
    );
    onTTFB((metric) => {
      reportTelemetry("web_vital_ttfb", "page", "ok", metric.value);
      reportTelemetry("page_load", "page", "ok", metric.value);
    });
    // CLS is unitless (typically 0–1); scale by 1000 so it fits duration_ms cleanly.
    onCLS((metric) =>
      reportTelemetry("web_vital_cls", "page", "ok", metric.value * 1000),
    );
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", rejection);
    window.addEventListener("pagehide", flushTelemetry);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", rejection);
      window.removeEventListener("pagehide", flushTelemetry);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  return null;
}
