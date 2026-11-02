"use client";

import { useEffect, useRef, type RefObject } from "react";

type Opts = {
  panel: RefObject<HTMLElement | null>;
  button?: RefObject<HTMLElement | null>;
  desktop?: number;
  lock?: boolean;
};

export function useDismiss(open: boolean, close: () => void, { panel, button, desktop, lock = true }: Opts) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    const btn = button?.current ?? null;
    const prev = document.body.style.overflow;
    if (lock) document.body.style.overflow = "hidden";
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || el?.contains(t) || btn?.contains(t) || t.closest?.("[data-scrim]")) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    const mq = desktop ? window.matchMedia(`(min-width: ${desktop}px)`) : null;
    const onMq = () => {
      if (mq?.matches) closeRef.current();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    mq?.addEventListener("change", onMq);
    el?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      mq?.removeEventListener("change", onMq);
      if (lock) document.body.style.overflow = prev;
      const a = document.activeElement;
      if (!a || a === document.body || (el && el.contains(a))) btn?.focus({ preventScroll: true });
    };
  }, [open, panel, button, desktop, lock]);
}
