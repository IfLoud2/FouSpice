import { create } from "zustand";
import type { FftWin, InterpMode } from "./engine";

export type PlotView = "curves" | "black" | "nichols" | "nyquist" | "fft" | "perf" | "hist" | "wc";

interface ViewState {
  view: PlotView;
  bottom: "figure" | "journal" | "netlist";
  setBottom: (b: "figure" | "journal" | "netlist") => void;
  interp: boolean;
  mode: InterpMode;
  fftWin: FftWin;
  fftLog: boolean;
  fftDb: boolean;
  setFft: (p: Partial<Pick<ViewState, "fftWin" | "fftLog" | "fftDb">>) => void;
  setView: (v: PlotView) => void;
  toggleInterp: (on?: boolean) => void;
  setMode: (m: InterpMode) => void;
}

export const useView = create<ViewState>((set) => ({
  view: "curves",
  bottom: "figure",
  setBottom: (bottom) => set({ bottom }),
  interp: false,
  mode: "auto",
  fftWin: "blackman",
  fftLog: true,
  fftDb: true,
  setFft: (p) => set(p),
  setView: (view) => set({ view }),
  toggleInterp: (on) => set((s) => ({ interp: on ?? !s.interp })),
  setMode: (mode) => set({ mode }),
}));
