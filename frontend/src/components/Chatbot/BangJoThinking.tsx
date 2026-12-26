"use client";

import { useEffect, useState } from "react";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { useLanguage } from "@/context/LanguageContext";
import BangJoLamps from "./BangJoLamps";
import BangJoStreet, { useVehiclesInView } from "./BangJoStreet";

const PHRASES = 5;
// One full round of the lamps (`.lamp-cycle` in globals.css).
const PHRASE_MS = 2400;

/** Waiting at the light, behind the vehicles the camera sees right now. */
export default function BangJoThinking() {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  const vehicles = useVehiclesInView();

  useEffect(() => {
    const timer = window.setInterval(
      () => setStep((value) => (value + 1) % PHRASES),
      PHRASE_MS,
    );
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="reveal-now flex flex-col gap-3">
      <Marker role="status">
        <span className="sr-only">{t("chat.typing")}</span>
        <BangJoLamps state="cycle" />
        <MarkerContent aria-hidden="true">
          <span key={step} className="reveal-now">
            {t(`chat.thinking.${step}`)}
          </span>
        </MarkerContent>
      </Marker>
      {vehicles ? <BangJoStreet vehicles={vehicles} motion="queue" /> : null}
    </div>
  );
}
