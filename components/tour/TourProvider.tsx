"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

const ProductTour = dynamic(() => import("./ProductTour"), { ssr: false });
type Mode = "resume" | "restart";
const TourActive = createContext(false);
export const useTourActive = () => useContext(TourActive);
const TourContext = createContext<(mode: Mode, trigger?: HTMLElement | null) => void>(() => {});
export const useProductTour = () => useContext(TourContext);

// Today and Radar mount different app shells. Keep the explicit request alive
// across those steps, but never restore a modal on a fresh document.
export function TourProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{ id: number; mode: Mode } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const open = useCallback((mode: Mode, trigger?: HTMLElement | null) => {
    returnFocus.current = trigger ?? null;
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, mode }));
  }, []);
  const close = useCallback(() => {
    setRequest(null);
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }, []);
  return (
    <TourContext.Provider value={open}>
      <TourActive.Provider value={Boolean(request)}>{children}</TourActive.Provider>
      {request && <ProductTour key={request.id} mode={request.mode} onClose={close} />}
    </TourContext.Provider>
  );
}
