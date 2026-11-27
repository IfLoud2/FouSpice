import { useEffect, useRef, useState } from "react";
import { Locus, locus } from "../engine";
import { fmt } from "../units";
import type { PlotView } from "../view";

type Box = { x0: number; x1: number; y0: number; y1: number };
type Pt = { x: number; y: number; f: number; db: number; ph: number };

const M_DB = [-20, -12, -6, -3, -1, 0, 1, 2.3, 3, 6, 12];
const M_LABEL = new Set([-20, -12, -6, -3, 0, 2.3, 6]);

function shiftPhase(l: Locus): number[] {
  if (!l.ph.length) return [];
  const p0 = l.ph[0];
  let k = Math.ceil(p0 / 360);
  if (p0 - 360 * k <= -360) k -= 1;
  const off = -360 * k;
  return l.ph.map((p) => p + off);
}

function marks(f: number[], db: number[], ph: number[]) {
  let pm: { f: number; ph: number; db: number } | null = null;
  let gm: { f: number; ph: number; db: number } | null = null;
  for (let i = 1; i < f.length; i++) {
    if (!pm && db[i - 1] > 0 && db[i] <= 0) {
      const t = db[i - 1] / (db[i - 1] - db[i]);
      pm = { f: f[i - 1] * Math.pow(f[i] / f[i - 1], t), ph: ph[i - 1] + t * (ph[i] - ph[i - 1]), db: 0 };
    }
    if (!gm && ph[i - 1] > -180 && ph[i] <= -180) {
      const t = (ph[i - 1] + 180) / (ph[i - 1] - ph[i]);
      gm = { f: f[i - 1] * Math.pow(f[i] / f[i - 1], t), ph: -180, db: db[i - 1] + t * (db[i] - db[i - 1]) };
    }
  }
  return { pm, gm };
}

function num(v: number, step: number) {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const t = (Math.abs(v) < step / 1e6 ? 0 : v).toFixed(d);
  return t.replace(".", ",").replace("-", "−");
}

function niceStep(span: number, target: number) {
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function contour(mdb: number): [number, number][][] {
  const m = Math.pow(10, mdb / 20);
  const pts: [number, number][] = [];
  const N = 900;
  if (Math.abs(m - 1) < 1e-9) {
    for (let i = 1; i < N; i++) {
      const s = Math.tan(-Math.PI / 2 + (Math.PI * i) / N);
      pts.push([-0.5, s]);
    }
  } else {
    const c = -(m * m) / (m * m - 1);
    const r = m / Math.abs(m * m - 1);
    for (let i = 0; i <= N; i++) {
      const a = (2 * Math.PI * i) / N;
      pts.push([c + r * Math.cos(a), r * Math.sin(a)]);
    }
  }
  const out: [number, number][][] = [];
  for (const shift of [-720, -360, 0]) {
    let cur: [number, number][] = [];
    let prev: number | null = null;
    for (const [re, im] of pts) {
      const mag = Math.hypot(re, im);
      if (mag < 1e-4) {
        if (cur.length > 1) out.push(cur);
        cur = [];
        prev = null;
        continue;
      }
      let ph = (Math.atan2(im, re) * 180) / Math.PI;
      if (ph > 0) ph -= 360;
      ph += shift;
      if (prev !== null && Math.abs(ph - prev) > 180) {
        if (cur.length > 1) out.push(cur);
        cur = [];
      }
      cur.push([ph, 20 * Math.log10(mag)]);
      prev = ph;
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

const CONTOURS = new Map(M_DB.map((m) => [m, contour(m)]));

export function LocusPlot({ id, expr, refs, view, color, label, loop }: { id: number; expr: string; refs: Record<string, string>; view: Exclude<PlotView, "curves">; color: string; label: string; loop: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<{ pts: Pt[]; err?: string } | null>(null);
  const [rawBox, setBox] = useState<Box | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [size, setSize] = useState({ w: 600, h: 300 });
  const home = useRef<Box | null>(null);

  useEffect(() => {
    let dead = false;
    setData(null);
    locus(id, expr, refs)
      .then((l) => {
        if (dead) return;
        const ph = shiftPhase(l);
        const pts = l.f.map((f, i) => {
          const mag = Math.pow(10, l.db[i] / 20);
          const r = (ph[i] * Math.PI) / 180;
          return view === "nyquist"
            ? { x: mag * Math.cos(r), y: mag * Math.sin(r), f, db: l.db[i], ph: ph[i] }
            : { x: ph[i], y: l.db[i], f, db: l.db[i], ph: ph[i] };
        });
        setData({ pts });
      })
      .catch((e) => !dead && setData({ pts: [], err: String(e) }));
    return () => {
      dead = true;
    };
  }, [id, expr, refs, view]);

  useEffect(() => {
    if (!data || !data.pts.length) return;
    const p = data.pts;
    let b: Box;
    if (view === "nyquist") {
      const maxMag = Math.max(...p.map((q) => Math.hypot(q.x, q.y)));
      if (maxMag > 6) b = { x0: -3, x1: 1.5, y0: -2.2, y1: 2.2 };
      else {
        const xs = [...p.map((q) => q.x), -1.1, 0.1];
        const ys = [...p.map((q) => q.y), ...p.map((q) => -q.y), 0];
        b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      }
    } else {
      const xs = [...p.map((q) => q.x), -180];
      const ymax = Math.max(...p.map((q) => q.y), 0);
      const ymin = Math.max(Math.min(...p.map((q) => q.y), 0), Math.min(-40, ymax - 80));
      b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: ymin, y1: ymax };
      if (view === "nichols") {
        b.x0 = Math.min(b.x0, -270);
        b.x1 = Math.max(b.x1, -90);
        b.y0 = Math.min(b.y0, -25);
        b.y1 = Math.max(b.y1, 25);
      }
    }
    const mx = (b.x1 - b.x0) * 0.06 || 1;
    const my = (b.y1 - b.y0) * 0.08 || 1;
    b = { x0: b.x0 - mx, x1: b.x1 + mx, y0: b.y0 - my, y1: b.y1 + my };
    home.current = b;
    setBox(b);
  }, [data, view]);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const L = 62, R = 16, T = 26, B = 36;
  const W = size.w, H = size.h;
  const box = (() => {
    if (!rawBox || view !== "nyquist") return rawBox;
    const pw = W - L - R, ph = H - T - B;
    const ppu = Math.min(pw / (rawBox.x1 - rawBox.x0), ph / (rawBox.y1 - rawBox.y0));
    const cx = (rawBox.x0 + rawBox.x1) / 2, cy = (rawBox.y0 + rawBox.y1) / 2;
    return { x0: cx - pw / ppu / 2, x1: cx + pw / ppu / 2, y0: cy - ph / ppu / 2, y1: cy + ph / ppu / 2 };
  })();
  const sx = (x: number) => (box ? L + ((x - box.x0) / (box.x1 - box.x0)) * (W - L - R) : 0);
  const sy = (y: number) => (box ? T + ((box.y1 - y) / (box.y1 - box.y0)) * (H - T - B) : 0);
  const ix = (px: number) => (box ? box.x0 + ((px - L) / (W - L - R)) * (box.x1 - box.x0) : 0);
  const iy = (py: number) => (box ? box.y1 - ((py - T) / (H - T - B)) * (box.y1 - box.y0) : 0);

  useEffect(() => {
    const c = cv.current;
    if (!c || !box || !data) return;
    const dpr = devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, W, H);
    g.save();
    g.beginPath();
    g.rect(L, T, W - L - R, H - T - B);
    g.clip();
    const font = "11px 'Segoe UI', Tahoma, sans-serif";
    g.font = font;
    const xs = view === "nyquist" ? niceStep(box.x1 - box.x0, 8) : [15, 30, 45, 90, 180].find((s) => (box.x1 - box.x0) / s <= 10) ?? 360;
    const ys = niceStep(box.y1 - box.y0, 6);
    g.strokeStyle = "rgba(0,0,0,0.10)";
    g.lineWidth = 1;
    for (let x = Math.ceil(box.x0 / xs) * xs; x <= box.x1; x += xs) {
      g.beginPath();
      g.moveTo(sx(x), T);
      g.lineTo(sx(x), H - B);
      g.stroke();
    }
    for (let y = Math.ceil(box.y0 / ys) * ys; y <= box.y1; y += ys) {
      g.beginPath();
      g.moveTo(L, sy(y));
      g.lineTo(W - R, sy(y));
      g.stroke();
    }
    if (view === "nichols") {
      for (const [m, segs] of CONTOURS) {
        g.strokeStyle = m === 0 ? "rgba(0,114,189,0.55)" : m === 2.3 ? "rgba(217,83,25,0.55)" : "rgba(0,0,0,0.22)";
        g.lineWidth = m === 0 || m === 2.3 ? 1.2 : 0.8;
        g.setLineDash(m === 0 ? [] : [3, 3]);
        let best: [number, number] | null = null;
        const target = -245;
        for (const s of segs) {
          g.beginPath();
          s.forEach(([x, y], i) => (i ? g.lineTo(sx(x), sy(y)) : g.moveTo(sx(x), sy(y))));
          g.stroke();
          for (const [x, y] of s) {
            if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) continue;
            if (m > 0) {
              if (!best || y > best[1]) best = [x, y];
            } else if (!best || Math.abs(x - target) < Math.abs(best[0] - target)) best = [x, y];
          }
        }
        g.setLineDash([]);
        if (best && M_LABEL.has(m) && Math.hypot(sx(best[0]) - sx(-180), sy(best[1]) - sy(0)) > 45) {
          g.fillStyle = "rgba(0,0,0,0.55)";
          g.fillText(`${m > 0 ? "+" : ""}${String(m).replace(".", ",")} dB`, sx(best[0]) + (m > 0 ? -14 : 3), sy(best[1]) + (m > 0 ? -4 : 11));
        }
      }
    }
    g.strokeStyle = "rgba(0,0,0,0.45)";
    g.setLineDash([5, 4]);
    if (view === "nyquist") {
      g.beginPath();
      g.arc(sx(0), sy(0), Math.abs(sx(1) - sx(0)), 0, 2 * Math.PI);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = "rgba(0,0,0,0.6)";
      g.beginPath();
      g.moveTo(sx(box.x0), sy(0));
      g.lineTo(sx(box.x1), sy(0));
      g.moveTo(sx(0), sy(box.y0));
      g.lineTo(sx(0), sy(box.y1));
      g.stroke();
    } else {
      g.beginPath();
      g.moveTo(sx(-180), T);
      g.lineTo(sx(-180), H - B);
      g.moveTo(L, sy(0));
      g.lineTo(W - R, sy(0));
      g.stroke();
      g.setLineDash([]);
    }
    const p = data.pts;
    if (view === "nyquist") {
      g.strokeStyle = color;
      g.globalAlpha = 0.45;
      g.setLineDash([4, 3]);
      g.lineWidth = 1.2;
      g.beginPath();
      p.forEach((q, i) => (i ? g.lineTo(sx(q.x), sy(-q.y)) : g.moveTo(sx(q.x), sy(-q.y))));
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    g.strokeStyle = color;
    g.lineWidth = 1.8;
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(sx(q.x), sy(q.y)) : g.moveTo(sx(q.x), sy(q.y))));
    g.stroke();
    g.fillStyle = color;
    for (const frac of [0.2, 0.45, 0.7]) {
      const i = Math.floor(frac * (p.length - 2));
      const a = p[i], b2 = p[i + 1];
      if (!a || !b2) continue;
      const ang = Math.atan2(sy(b2.y) - sy(a.y), sx(b2.x) - sx(a.x));
      const x0 = sx(a.x), y0 = sy(a.y);
      g.beginPath();
      g.moveTo(x0 + 7 * Math.cos(ang), y0 + 7 * Math.sin(ang));
      g.lineTo(x0 + 7 * Math.cos(ang + 2.6), y0 + 7 * Math.sin(ang + 2.6));
      g.lineTo(x0 + 7 * Math.cos(ang - 2.6), y0 + 7 * Math.sin(ang - 2.6));
      g.fill();
    }
    const cx = view === "nyquist" ? -1 : -180;
    g.strokeStyle = "#c00000";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(sx(cx) - 5, sy(0) - 5);
    g.lineTo(sx(cx) + 5, sy(0) + 5);
    g.moveTo(sx(cx) + 5, sy(0) - 5);
    g.lineTo(sx(cx) - 5, sy(0) + 5);
    g.stroke();
    g.fillStyle = "#c00000";
    if (view === "nyquist") g.fillText("−1", sx(cx) - 16, sy(0) - 7);
    else g.fillText("(−180°, 0 dB)", sx(cx) + 7, sy(0) + 14);
    const showMk = loop || (p.length > 0 && p[0].db > 6);
    const mk = showMk ? marks(p.map((q) => q.f), p.map((q) => q.db), p.map((q) => q.ph)) : { pm: null, gm: null };
    const dot = (x: number, y: number, txt: string, col: string, left = false, below = false) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(sx(x), sy(y), 4, 0, 2 * Math.PI);
      g.fill();
      g.font = "bold 11px 'Segoe UI', Tahoma, sans-serif";
      g.textAlign = left ? "right" : "left";
      g.fillText(txt, sx(x) + (left ? -7 : 6), sy(y) + (below ? 16 : left ? 4 : -6));
      g.textAlign = "left";
      g.font = font;
    };
    g.lineWidth = 1.5;
    if (mk.pm) {
      const m = 180 + mk.pm.ph;
      const txt = `Mφ = ${m.toFixed(0)}°`;
      if (view === "nyquist") {
        const r = (mk.pm.ph * Math.PI) / 180;
        g.strokeStyle = "#0072BD";
        g.beginPath();
        const a = ((-r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        g.arc(sx(0), sy(0), Math.abs(sx(1) - sx(0)), Math.PI, a, a < Math.PI);
        g.stroke();
        dot(Math.cos(r), Math.sin(r), txt, "#0072BD", true);
      } else {
        g.strokeStyle = "#0072BD";
        g.beginPath();
        g.moveTo(sx(-180), sy(0));
        g.lineTo(sx(mk.pm.ph), sy(0));
        g.stroke();
        dot(mk.pm.ph, 0, txt, "#0072BD");
      }
    }
    if (mk.gm) {
      const txt = `MG = ${(-mk.gm.db).toFixed(1).replace(".", ",")} dB`;
      if (view === "nyquist") {
        const mag = Math.pow(10, mk.gm.db / 20);
        g.strokeStyle = "#D95319";
        g.beginPath();
        g.moveTo(sx(-1), sy(0));
        g.lineTo(sx(-mag), sy(0));
        g.stroke();
        dot(-mag, 0, txt, "#D95319", false, true);
      } else {
        g.strokeStyle = "#D95319";
        g.beginPath();
        g.moveTo(sx(-180), sy(0));
        g.lineTo(sx(-180), sy(mk.gm.db));
        g.stroke();
        dot(-180, mk.gm.db, txt, "#D95319", true);
      }
    }
    if (hover) {
      g.strokeStyle = "#000";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(sx(hover.x), sy(hover.y), 5, 0, 2 * Math.PI);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = "#262626";
    g.lineWidth = 1;
    g.strokeRect(L + 0.5, T + 0.5, W - L - R - 1, H - T - B - 1);
    g.fillStyle = "#262626";
    g.font = font;
    g.textAlign = "center";
    for (let x = Math.ceil(box.x0 / xs) * xs; x <= box.x1; x += xs) {
      g.fillText(view === "nyquist" ? num(x, xs) : `${Math.round(x)}°`, sx(x), H - B + 15);
    }
    g.fillText(view === "nyquist" ? "Re{T(jω)}" : "Phase (°)", L + (W - L - R) / 2, H - 6);
    g.textAlign = "right";
    for (let y = Math.ceil(box.y0 / ys) * ys; y <= box.y1; y += ys) {
      g.fillText(view === "nyquist" ? num(y, ys) : `${Math.round(y)} dB`, L - 6, sy(y) + 4);
    }
    g.textAlign = "left";
    g.font = "bold 12px 'Segoe UI', Tahoma, sans-serif";
    const title = view === "black" ? "Lieu de Black" : view === "nichols" ? "Abaque de Nichols" : "Lieu de Nyquist";
    g.fillText(`${title} — ${label}`, L, 17);
    if (view === "nichols") {
      g.font = font;
      g.textAlign = "right";
      g.fillStyle = "#555";
      g.fillText("Contours = gain de la boucle fermée |T/(1+T)| · bleu 0 dB · orange +2,3 dB", W - R, 17);
      g.textAlign = "left";
    }
  }, [rawBox, data, hover, W, H, view, color, label, loop]);

  const drag = useRef<{ x: number; y: number; b: Box } | null>(null);
  const onWheel = (e: React.WheelEvent) => {
    if (!box) return;
    const rect = cv.current!.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const k = e.deltaY > 0 ? 1.2 : 1 / 1.2;
    const x = ix(px), y = iy(py);
    setBox({ x0: x - (x - box.x0) * k, x1: x + (box.x1 - x) * k, y0: y - (y - box.y0) * k, y1: y + (box.y1 - y) * k });
  };
  const onDown = (e: React.PointerEvent) => {
    if (!box) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, b: box };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d && box) {
      const dx = ((e.clientX - d.x) / (W - L - R)) * (d.b.x1 - d.b.x0);
      const dy = ((e.clientY - d.y) / (H - T - B)) * (d.b.y1 - d.b.y0);
      setBox({ x0: d.b.x0 - dx, x1: d.b.x1 - dx, y0: d.b.y0 + dy, y1: d.b.y1 + dy });
      return;
    }
    if (!data || !box) return;
    const rect = cv.current!.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best: Pt | null = null;
    let bd = 400;
    for (const q of data.pts) {
      const d2 = (sx(q.x) - px) ** 2 + (sy(q.y) - py) ** 2;
      if (d2 < bd) {
        bd = d2;
        best = q;
      }
    }
    setHover(best);
  };
  const onUp = () => {
    drag.current = null;
  };

  return (
    <div className="locus" ref={wrap}>
      <canvas
        ref={cv}
        style={{ width: W, height: H }}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={() => home.current && setBox(home.current)}
      />
      {hover && (
        <div className="locus-tip">
          f = {fmt(hover.f, "Hz", 4)} · |T| = {hover.db.toFixed(2).replace(".", ",")} dB · φ = {hover.ph.toFixed(1).replace(".", ",")}°
        </div>
      )}
      {data?.err && <pre className="error">{data.err}</pre>}
      {!data && <div className="empty">Calcul du lieu…</div>}
    </div>
  );
}
