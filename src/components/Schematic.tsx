import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PartDialog } from "./PartDialog";
import { useStore } from "../store";
import { G, Part, Pt, boxOf, pinsOf } from "../model";
import { PartSymbol } from "./Symbols";
import { Topology, netOfPoint } from "../netlist";
import { eng } from "../units";

type View = { ox: number; oy: number; s: number };

interface Drag {
  start: Pt;
  parts: Map<string, Pt>;
  wires: Map<string, { a: Pt; b: Pt }>;
  ends: { wid: string; end: "a" | "b"; orig: Pt }[];
  probes: Map<string, Pt>;
  moved: boolean;
}

function makeDrag(doc: { parts: Part[]; wires: { id: string; a: Pt; b: Pt }[]; probes: { id: string; at?: Pt }[] }, ids: Set<string>, start: Pt): Drag {
  const parts = new Map<string, Pt>();
  const wires = new Map<string, { a: Pt; b: Pt }>();
  const anchors = new Set<string>();
  const k = (p: Pt) => `${p.x},${p.y}`;
  for (const p of doc.parts)
    if (ids.has(p.id)) {
      parts.set(p.id, { x: p.x, y: p.y });
      for (const q of pinsOf(p)) anchors.add(k(q));
    }
  for (const w of doc.wires)
    if (ids.has(w.id)) {
      wires.set(w.id, { a: w.a, b: w.b });
      anchors.add(k(w.a));
      anchors.add(k(w.b));
    }
  const ends: Drag["ends"] = [];
  for (const w of doc.wires) {
    if (wires.has(w.id)) continue;
    if (anchors.has(k(w.a))) ends.push({ wid: w.id, end: "a", orig: w.a });
    if (anchors.has(k(w.b))) ends.push({ wid: w.id, end: "b", orig: w.b });
  }
  const probes = new Map<string, Pt>();
  for (const p of doc.probes) if (p.at && (ids.has(p.id) || anchors.has(k(p.at)))) probes.set(p.id, p.at);
  return { start, parts, wires, ends, probes, moved: false };
}

function distSeg(p: { x: number; y: number }, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  const x = a.x + t * dx - p.x;
  const y = a.y + t * dy - p.y;
  return Math.sqrt(x * x + y * y);
}

function lPath(a: Pt, b: Pt, vFirst: boolean): [Pt, Pt][] {
  const mid = vFirst ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
  return [
    [a, mid],
    [mid, b],
  ];
}

export function Schematic({ topo }: { topo: Topology }) {
  const doc = useStore((s) => s.doc);
  const tool = useStore((s) => s.tool);
  const sel = useStore((s) => s.sel);
  const op = useStore((s) => s.op);
  const dynDC = useStore((s) => s.dynDC);
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ ox: 320, oy: 260, s: 1 });
  const [cur, setCur] = useState<Pt>({ x: 0, y: 0 });
  const [wireStart, setWireStart] = useState<Pt | null>(null);
  const [vFirst, setVFirst] = useState(false);
  const drag = useRef<Drag | null>(null);
  const rubberRef = useRef<{ a: Pt; b: Pt } | null>(null);
  const [rubber, setRubber] = useState<{ a: Pt; b: Pt } | null>(null);
  const multi = useStore((s) => s.multi);
  const multiSet = useMemo(() => new Set(multi), [multi]);
  const lblDrag = useRef<{ id: string; start: { x: number; y: number }; orig: Pt; moved: boolean } | null>(null);
  const pan = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const toWorld = useCallback(
    (cx: number, cy: number) => {
      const r = svgRef.current!.getBoundingClientRect();
      return { x: (cx - r.left - view.ox) / view.s / G, y: (cy - r.top - view.oy) / view.s / G };
    },
    [view],
  );
  const snap = (p: { x: number; y: number }): Pt => ({ x: Math.round(p.x), y: Math.round(p.y) });

  const partAt = useCallback(
    (w: { x: number; y: number }): Part | undefined => {
      for (let i = doc.parts.length - 1; i >= 0; i--) {
        const p = doc.parts[i];
        const [x0, y0, x1, y1] = boxOf(p);
        if (w.x >= x0 - 0.3 && w.x <= x1 + 0.3 && w.y >= y0 - 0.1 && w.y <= y1 + 0.1) return p;
      }
      return undefined;
    },
    [doc.parts],
  );
  const wireAt = useCallback(
    (w: { x: number; y: number }) => doc.wires.find((wi) => distSeg(w, wi.a, wi.b) < 0.35),
    [doc.wires],
  );
  const probeAt = useCallback(
    (w: { x: number; y: number }) =>
      doc.probes.find((p) => p.type === "v" && p.at && Math.hypot(w.x - (p.at.x - 0.9), w.y - (p.at.y - 1.1)) < 0.6),
    [doc.probes],
  );

  const fit = useCallback(() => {
    const el = svgRef.current;
    if (!el || doc.parts.length === 0) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of doc.parts) {
      const b = boxOf(p);
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    }
    const r = el.getBoundingClientRect();
    const w = (x1 - x0 + 8) * G;
    const h = (y1 - y0 + 6) * G;
    const s = Math.max(0.4, Math.min(2.2, Math.min(r.width / w, r.height / h)));
    setView({ s, ox: r.width / 2 - ((x0 + x1) / 2) * G * s, oy: r.height / 2 - ((y0 + y1) / 2) * G * s });
  }, [doc.parts]);

  useEffect(() => {
    const t = setTimeout(fit, 30);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onFit = () => fit();
    window.addEventListener("fs:fit", onFit);
    return () => window.removeEventListener("fs:fit", onFit);
  }, [fit]);

  useEffect(() => {
    if (tool.t !== "wire") setWireStart(null);
  }, [tool]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,select,textarea")) return;
      if (e.key === "Escape" && wireStart) {
        setWireStart(null);
        e.stopImmediatePropagation();
      }
      if (e.key === "/" && tool.t === "wire") setVFirst((v) => !v);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [wireStart, tool]);

  const onWheel = (e: React.WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((v) => {
      const s = Math.max(0.25, Math.min(4, v.s * k));
      const f = s / v.s;
      return { s, ox: mx - (mx - v.ox) * f, oy: my - (my - v.oy) * f };
    });
  };

  const st = useStore.getState;

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (e.button === 2 && wireStart) {
      setWireStart(null);
      return;
    }
    if (e.button === 2 && tool.t === "select") {
      const w0 = toWorld(e.clientX, e.clientY);
      rubberRef.current = { a: w0, b: w0 };
      setRubber({ a: w0, b: w0 });
      return;
    }
    if (e.button === 1 || e.button === 2) {
      pan.current = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy };
      return;
    }
    if (e.button !== 0) return;
    const w = toWorld(e.clientX, e.clientY);
    const g = snap(w);
    const s = st();
    switch (tool.t) {
      case "place": {
        let at = g;
        if (tool.kind === "NET" && !topo.nets.has(netOfPoint(topo, g) ?? "")) {
          let best: Pt | null = null;
          let bd = 2.6;
          for (const [k, nm] of topo.netAt) {
            if (!topo.nets.has(nm)) continue;
            const [px, py] = k.split(",").map(Number);
            const d = Math.hypot(px - w.x, py - w.y);
            if (d < bd) {
              bd = d;
              best = { x: px, y: py };
            }
          }
          if (best) at = best;
        }
        s.addPart(tool.kind, at, tool.rot);
        return;
      }
      case "wire": {
        if (!wireStart) {
          setWireStart(g);
          return;
        }
        if (g.x === wireStart.x && g.y === wireStart.y) {
          setWireStart(null);
          return;
        }
        const segs = lPath(wireStart, g, vFirst).map(([a, b]) => ({ a, b }));
        const hitsExisting = netOfPoint(topo, g) !== undefined;
        s.addWires(segs);
        setWireStart(hitsExisting ? null : g);
        return;
      }
      case "probe": {
        const part = partAt(w);
        const onNet = netOfPoint(topo, g);
        if (part?.kind === "NET") {
          s.toggleProbe({ type: "v", at: pinsOf(part)[0] });
        } else if (onNet !== undefined && (!part || wireAt(w) || pinsOf(part).some((p) => p.x === g.x && p.y === g.y))) {
          s.toggleProbe({ type: "v", at: g });
        } else if (part && part.kind !== "GND") {
          s.toggleProbe({ type: "i", part: part.id });
        }
        return;
      }
      case "select": {
        const grip = (e.target as Element).closest?.("[data-lbl]");
        const lp = grip ? s.doc.parts.find((p) => p.id === grip.getAttribute("data-lbl")) : undefined;
        if (lp) {
          s.select(lp.id);
          lblDrag.current = { id: lp.id, start: w, orig: lp.lbl ?? { x: 0, y: 0 }, moved: false };
          return;
        }
        const pr = probeAt(w);
        if (pr) {
          s.select(pr.id);
          return;
        }
        const part = partAt(w);
        if (part) {
          const grp = s.multi.includes(part.id) ? s.multi : [part.id];
          if (!s.multi.includes(part.id)) s.select(part.id);
          drag.current = makeDrag(s.doc, new Set(grp), g);
          return;
        }
        const wi = wireAt(w);
        if (wi && s.multi.includes(wi.id)) {
          drag.current = makeDrag(s.doc, new Set(s.multi), g);
          return;
        }
        s.select(wi ? wi.id : null);
        if (!wi) pan.current = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy };
      }
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (rubberRef.current) {
      const b = toWorld(e.clientX, e.clientY);
      rubberRef.current = { ...rubberRef.current, b };
      setRubber(rubberRef.current);
      return;
    }
    if (pan.current) {
      const p = pan.current;
      setView((v) => ({ ...v, ox: p.ox + e.clientX - p.x, oy: p.oy + e.clientY - p.y }));
      return;
    }
    const w = toWorld(e.clientX, e.clientY);
    const g = snap(w);
    if (g.x !== cur.x || g.y !== cur.y) setCur(g);
    const ld = lblDrag.current;
    if (ld) {
      const q = (v: number) => Math.round(v * 4) / 4;
      const nx = q(ld.orig.x + w.x - ld.start.x);
      const ny = q(ld.orig.y + w.y - ld.start.y);
      if (!ld.moved && (nx !== ld.orig.x || ny !== ld.orig.y)) {
        st().snapshot();
        ld.moved = true;
      }
      if (ld.moved) {
        const lbl = nx === 0 && ny === 0 ? undefined : { x: nx, y: ny };
        st().change((doc) => ({ ...doc, parts: doc.parts.map((p) => (p.id === ld.id ? { ...p, lbl } : p)) }), false);
      }
      return;
    }
    const d = drag.current;
    if (d) {
      const dx = g.x - d.start.x;
      const dy = g.y - d.start.y;
      if (!d.moved && (dx || dy)) {
        st().snapshot();
        d.moved = true;
      }
      if (d.moved) {
        const mv = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
        const endsBy = new Map<string, Drag["ends"]>();
        for (const en of d.ends) endsBy.set(en.wid, [...(endsBy.get(en.wid) ?? []), en]);
        st().change(
          (doc) => ({
            ...doc,
            parts: doc.parts.map((p) => {
              const o = d.parts.get(p.id);
              return o ? { ...p, x: o.x + dx, y: o.y + dy } : p;
            }),
            wires: doc.wires.map((wi) => {
              const o = d.wires.get(wi.id);
              if (o) return { ...wi, a: mv(o.a), b: mv(o.b) };
              const ens = endsBy.get(wi.id);
              if (!ens) return wi;
              const nw = { ...wi };
              for (const en of ens) nw[en.end] = mv(en.orig);
              return nw;
            }),
            probes: doc.probes.map((p) => {
              const o = d.probes.get(p.id);
              return o ? { ...p, at: mv(o) } : p;
            }),
          }),
          false,
        );
      }
      return;
    }
    if (tool.t === "select" || tool.t === "probe") {
      const part = partAt(w);
      const wi = part ? undefined : wireAt(w);
      const h = part?.id ?? wi?.id ?? null;
      if (h !== hover) setHover(h);
    }
  };

  const onUp = () => {
    const r = rubberRef.current;
    if (r) {
      rubberRef.current = null;
      setRubber(null);
      const x0 = Math.min(r.a.x, r.b.x), x1 = Math.max(r.a.x, r.b.x);
      const y0 = Math.min(r.a.y, r.b.y), y1 = Math.max(r.a.y, r.b.y);
      if (x1 - x0 < 0.3 && y1 - y0 < 0.3) {
        st().select(null);
        return;
      }
      const inside = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
      const d = st().doc;
      const ids = [
        ...d.parts.filter((p) => {
          const [a, b, c, e] = boxOf(p);
          return a >= x0 && c <= x1 && b >= y0 && e <= y1;
        }).map((p) => p.id),
        ...d.wires.filter((w) => inside(w.a) && inside(w.b)).map((w) => w.id),
        ...d.probes.filter((p) => p.at && inside(p.at)).map((p) => p.id),
      ];
      st().setMulti(ids);
      return;
    }
    pan.current = null;
    drag.current = null;
    lblDrag.current = null;
  };

  const [editId, setEditId] = useState<string | null>(null);
  const onDouble = (e: React.MouseEvent) => {
    if (tool.t === "wire") {
      setWireStart(null);
      return;
    }
    if (tool.t !== "select") return;
    const grip = (e.target as Element).closest?.("[data-lbl]");
    const part = (grip && st().doc.parts.find((p) => p.id === grip.getAttribute("data-lbl"))) || partAt(toWorld(e.clientX, e.clientY));
    if (part && part.kind !== "GND") {
      st().select(part.id);
      setEditId(part.id);
    }
  };

  const ghost: Part | null =
    tool.t === "place" ? { id: "ghost", kind: tool.kind, name: "", x: cur.x, y: cur.y, rot: tool.rot, value: "" } : null;

  const probeMarks = useMemo(
    () =>
      doc.probes.map((p) => {
        if (p.type === "v" && p.at) {
          const x = p.at.x * G;
          const y = p.at.y * G;
          return (
            <g key={p.id} className={`probe${sel === p.id || multiSet.has(p.id) ? " sel" : ""}`} style={{ color: p.color }}>
              <path d={`M${x} ${y} L${x - 12} ${y - 16}`} />
              <circle cx={x - 18} cy={y - 22} r={7} />
            </g>
          );
        }
        const part = doc.parts.find((q) => q.id === p.part);
        if (!part) return null;
        const horiz = part.rot % 2 === 1;
        const x = part.x * G + (horiz ? 32 : -22);
        const y = part.y * G + (horiz ? 20 : 0);
        return (
          <g key={p.id} className="probe i" style={{ color: p.color }}>
            <circle cx={x} cy={y} r={7} />
            <path d={horiz ? `M${x - 4} ${y}H${x + 4}M${x + 1} ${y - 3}L${x + 4} ${y}L${x + 1} ${y + 3}` : `M${x} ${y - 4}V${y + 4}M${x - 3} ${y + 1}L${x} ${y + 4}L${x + 3} ${y + 1}`} />
          </g>
        );
      }),
    [doc.probes, doc.parts, sel, multiSet],
  );

  const opLabels = useMemo(() => {
    if (!dynDC || !op) return null;
    const out: JSX.Element[] = [];
    for (const [net, pos] of topo.netPos) {
      if (net === "0") continue;
      const val = op[net];
      if (val === undefined) continue;
      const txt = eng(val, "V");
      out.push(
        <g key={net} transform={`translate(${pos.x * G + 8} ${pos.y * G + 22})`} className="oplabel">
          <rect x={-4} y={-12} width={txt.length * 7.4 + 10} height={17} rx={4} />
          <text x={0} y={0}>{txt}</text>
        </g>,
      );
    }
    return out;
  }, [dynDC, op, topo]);

  const cursorCls = pan.current ? "panning" : tool.t === "select" ? (hover ? "hover" : "") : `tool-${tool.t}`;

  return (
    <>
    <svg
      ref={svgRef}
      className={`schematic ${cursorCls}`}
      onWheel={onWheel}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onDoubleClick={onDouble}
      onContextMenu={(e) => e.preventDefault()}
    >
      <defs>
        <pattern id="grid" width={G * view.s} height={G * view.s} patternUnits="userSpaceOnUse" x={view.ox} y={view.oy}>
          <circle cx={0.75} cy={0.75} r={view.s > 0.6 ? 0.9 : 0.6} className="griddot" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid)" />
      <g transform={`translate(${view.ox} ${view.oy}) scale(${view.s})`}>
        {doc.wires.map((w) => (
          <line
            key={w.id}
            x1={w.a.x * G}
            y1={w.a.y * G}
            x2={w.b.x * G}
            y2={w.b.y * G}
            className={`wire${sel === w.id || multiSet.has(w.id) ? " sel" : ""}${hover === w.id ? " hov" : ""}`}
          />
        ))}
        {topo.junctions.map((j) => (
          <circle key={`${j.x},${j.y}`} cx={j.x * G} cy={j.y * G} r={3.4} className="junction" />
        ))}
        {doc.parts.map((p) => (
          <g key={p.id} className={hover === p.id ? "hov" : undefined}>
            <PartSymbol part={p} selected={sel === p.id || multiSet.has(p.id)} floating={topo.floating.has(p.id)} />
          </g>
        ))}
        {doc.parts.flatMap((p) =>
          pinsOf(p)
            .filter(() => p.kind !== "NET" && p.kind !== "GND")
            .map((q, i) => <circle key={`${p.id}-${i}`} cx={q.x * G} cy={q.y * G} r={1.8} className="pin" />),
        )}
        {probeMarks}
        {opLabels}
        {ghost && <PartSymbol part={ghost} ghost showLabels={false} />}
        {tool.t === "wire" && wireStart &&
          lPath(wireStart, cur, vFirst).map(([a, b], i) => (
            <line key={i} x1={a.x * G} y1={a.y * G} x2={b.x * G} y2={b.y * G} className="wire preview" />
          ))}
        {rubber && (
          <rect
            x={Math.min(rubber.a.x, rubber.b.x) * G}
            y={Math.min(rubber.a.y, rubber.b.y) * G}
            width={Math.abs(rubber.b.x - rubber.a.x) * G}
            height={Math.abs(rubber.b.y - rubber.a.y) * G}
            className="rubber"
          />
        )}
        {(tool.t === "wire" || tool.t === "probe") && (
          <circle cx={cur.x * G} cy={cur.y * G} r={4} className="crosshair" />
        )}
      </g>

    </svg>
    {editId && <PartDialog id={editId} onClose={() => setEditId(null)} />}
    </>
  );
}
