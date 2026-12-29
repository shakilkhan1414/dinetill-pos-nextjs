"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import type { ActionResult } from "@/server/action";
import type { KitchenBoard } from "@/server/kitchen/kitchen";
import { kitchenBoardAction, setKitchenItemDoneAction, setKitchenStatusAction } from "./actions";

const POLL_MS = 5_000;
const SOUND_KEY = "dinetill.kitchen.sound";

/** Two short rising notes; no audio file needed. */
function chime(ctx: AudioContext) {
  [660, 880].forEach((hz, i) => {
    const at = ctx.currentTime + i * 0.17;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.34);
  });
}

/** The board: polled, updated by every tap, with a chime for new orders and the screen kept awake. */
export function useKitchen(initial: KitchenBoard, serverNow: string) {
  const toast = useToast();
  const [board, setBoard] = useState(initial);
  const [offline, setOffline] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [sound, setSound] = useState(false);
  // Waiting times run on the server's clock; a kitchen tablet's clock may be wrong.
  const [now, setNow] = useState(() => Date.parse(serverNow));
  const audio = useRef<AudioContext | null>(null);
  const soundRef = useRef(false);
  /** Item ids seen so far: an unseen one on an active ticket is a new order (or an addition to one). */
  const seen = useRef(new Set(initial.active.flatMap((t) => t.items.map((i) => i.id))));
  /** Newest request wins: a slow poll must not undo a tap made after it started. */
  const seq = useRef(0);

  const apply = useCallback((next: KitchenBoard) => {
    const fresh = next.active.flatMap((t) => t.items).filter((i) => !i.done && !seen.current.has(i.id));
    for (const t of next.active) for (const i of t.items) seen.current.add(i.id);
    if (fresh.length > 0 && soundRef.current && audio.current) chime(audio.current);
    setBoard(next);
  }, []);

  const refresh = useCallback(async () => {
    const n = ++seq.current;
    const res = await callAction(kitchenBoardAction);
    if (n !== seq.current) return;
    setOffline(!res.ok);
    if (res.ok) apply(res.data);
  }, [apply]);

  useEffect(() => {
    const skew = Date.parse(serverNow) - Date.now();
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now() + skew), 10_000);
    const onReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [refresh, serverNow]);

  // Keep the screen on while the board is showing (where the browser supports it).
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const request = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (gone) void l.release();
          else lock = l;
        })
        .catch(() => {}); // battery saver: the screen may sleep
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, []);

  const turnSound = useCallback((on: boolean, test = false) => {
    soundRef.current = on;
    setSound(on);
    if (on) {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
      if (test) chime(audio.current);
    }
  }, []);

  // Browsers only allow sound after a tap: a remembered "on" starts with the first one.
  useEffect(() => {
    let wanted = false;
    try {
      wanted = window.localStorage.getItem(SOUND_KEY) !== "off";
    } catch {
      /* storage unavailable */
    }
    if (!wanted) return;
    const start = () => turnSound(true);
    window.addEventListener("pointerdown", start, { once: true });
    return () => window.removeEventListener("pointerdown", start);
  }, [turnSound]);

  const toggleSound = () => {
    const on = !soundRef.current;
    turnSound(on, true);
    try {
      window.localStorage.setItem(SOUND_KEY, on ? "on" : "off");
    } catch {
      /* not remembered */
    }
  };

  async function change(orderId: number, action: () => Promise<ActionResult<KitchenBoard>>) {
    if (busyId !== null) return;
    setBusyId(orderId);
    seq.current++; // drop a poll that is under way
    const res = await callAction(action);
    setBusyId(null);
    if (res.ok) {
      seq.current++;
      setOffline(false);
      apply(res.data);
    } else {
      toast({ severity: "error", message: res.error });
      void refresh();
    }
  }

  return {
    board,
    now,
    offline,
    busyId,
    sound,
    toggleSound,
    setStatus: (orderId: number, status: "NEW" | "PREPARING" | "READY" | "DONE") => void change(orderId, () => setKitchenStatusAction({ orderId, status })),
    setItemDone: (orderId: number, itemId: number, done: boolean) => void change(orderId, () => setKitchenItemDoneAction({ orderId, itemId, done })),
  };
}
