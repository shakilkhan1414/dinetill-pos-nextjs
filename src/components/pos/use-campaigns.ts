"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { campaignsAction } from "@/app/(pos)/pos/campaign-actions";
import { campaignUnitDiscount, liveCampaigns, type Campaign } from "@/server/campaigns/rules";

const REFRESH_MS = 10_000;

/** The till's view of discount campaigns. The server re-prices every order, so this is display only. */
export function useCampaigns(initial: Campaign[], serverNow: string) {
  const [campaigns, setCampaigns] = useState(initial);
  // Campaigns start and end by the server's clock; the till's PC clock may be wrong.
  const [now, setNow] = useState(() => new Date(serverNow));
  const skew = useRef<number | null>(null);

  const refresh = useCallback(() => {
    campaignsAction()
      .then((res) => {
        if (!res.ok) return;
        skew.current = Date.parse(res.data.now) - Date.now();
        setCampaigns(res.data.campaigns);
        setNow(new Date(res.data.now));
      })
      .catch(() => {}); // offline: keep what we have
  }, []);

  useEffect(() => {
    skew.current ??= Date.parse(serverNow) - Date.now();
    // Ask at once: Next.js keeps a visited page and its state (and `initial`) across
    // sign-out and login, and re-runs this effect when the till is shown again.
    refresh();
    const onReturn = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const t = window.setInterval(() => {
      setNow(new Date(Date.now() + (skew.current ?? 0)));
      onReturn();
    }, REFRESH_MS);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [serverNow, refresh]);

  const unitOff = useCallback(
    (productId: number, unitPrice: string) => campaignUnitDiscount(campaigns, productId, unitPrice, now),
    [campaigns, now],
  );
  return { live: liveCampaigns(campaigns, now).length > 0, unitOff, refresh };
}
