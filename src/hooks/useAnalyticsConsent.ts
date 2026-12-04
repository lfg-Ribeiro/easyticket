import { useEffect, useState } from "react";
import { hasAnalyticsConsent, onConsentChange } from "@/lib/cookieConsent";

/** true enquanto a pessoa tiver aceitado cookies analíticos (reage ao banner na hora). */
export function useAnalyticsConsent(): boolean {
  const [granted, setGranted] = useState(hasAnalyticsConsent);
  useEffect(() => onConsentChange((status) => setGranted(status === "accepted")), []);
  return granted;
}
