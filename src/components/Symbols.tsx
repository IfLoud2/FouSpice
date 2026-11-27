import { memo } from "react";
import { Kind, Part, G, boxOf, netLabelLen } from "../model";
import { useStore } from "../store";
import { resolveModel } from "../library";

const lead = (y0: number, y1: number) => `M0 ${y0}V${y1}`;

function body(kind: Kind, part?: Part, polarity: "N" | "P" = "N") {
  switch (kind) {
    case "R": {
      const zz = "M0 -24 L-8 -20 L8 -12 L-8 -4 L8 4 L-8 12 L8 20 L0 24";
      return <path d={`${lead(-40, -24)} ${zz} ${lead(24, 40)}`} />;
    }
    case "C":
      return (
        <>
          <path d={`${lead(-40, -5)} ${lead(5, 40)}`} />
          <path d="M-14 -5H14M-14 5H14" strokeWidth={2.6} />
        </>
      );
    case "L":
      return <path d={`${lead(-40, -24)} M0 -24 a6 6 0 0 1 0 12 a6 6 0 0 1 0 12 a6 6 0 0 1 0 12 a6 6 0 0 1 0 12 ${lead(24, 40)}`} />;
    case "D":
      return (
        <>
          <path d={`${lead(-40, -10)} ${lead(10, 40)}`} />
          <path d="M-12 -10H12L0 10Z" className="fill" />
          <path d="M-12 10H12" strokeWidth={2.2} />
        </>
      );
    case "V": {
      const w = part?.src?.wave;
      return (
        <>
          <path d={`${lead(-40, -20)} ${lead(20, 40)}`} />
          <circle r={20} />
          {w === "sin" ? (
            <path d="M-10 0 C-6 -10 -2 -10 0 0 C2 10 6 10 10 0" className="thin" />
          ) : w === "pulse" ? (
            <path d="M-11 6H-5V-6H4V6H11" className="thin" />
          ) : w === "pwl" ? (
            <path d="M-11 7L-5 -6L1 2L6 -8L11 7" className="thin" />
          ) : null}
          <path d="M-3 -13H3M0 -16V-10M-3 13H3" className="thin" />
        </>
      );
    }
    case "I":
      return (
        <>
          <path d={`${lead(-40, -20)} ${lead(20, 40)}`} />
          <circle r={20} />
          <path d="M0 -11V10M-5 4L0 11L5 4" className="thin" />
        </>
      );
    case "GND":
      return <path d="M0 0V9M-14 9H14M-9 15H9M-4 21H4" />;
    case "NET":
      return <path d="M-30 0H-16L-8 -8H26V8H-8L-16 0" />;
    case "Q": {
      const pnp = polarity === "P";
      return (
        <>
          <circle cx={-6} r={22} className="thin" />
          <path d="M-40 0H-14M-14 -6L0 -18V-40M-14 6L0 18V40" />
          <path d="M-14 -14V14" strokeWidth={3} />
          <path d={pnp ? "M-10 8.6L-7 15.9L-2.4 10.5Z" : "M-3 15.4L-10.6 13.5L-6 8.1Z"} className="fill" />
        </>
      );
    }
    case "M": {
      const p = polarity === "P";
      return (
        <>
          <circle cx={-6} r={22} className="thin" />
          <path d="M-40 0H-16M-10 -12H0V-40M-10 12H0V40M-10 0H0V12" />
          <path d="M-16 -14V14" />
          <path d="M-10 -16V-8M-10 -4V4M-10 8V16" strokeWidth={3} />
          <path d={p ? "M-1 0L-7 -3.5L-7 3.5Z" : "M-9 0L-3 -3.5L-3 3.5Z"} className="fill" />
        </>
      );
    }
    case "E":
    case "G":
    case "F":
    case "H": {
      const cur = kind === "G" || kind === "F";
      return (
        <>
          <path d={`${lead(-40, -20)} ${lead(20, 40)}`} />
          <path d="M0 -20L20 0L0 20L-20 0Z" />
          {cur ? <path d="M0 -11V11M-5 5L0 11L5 5" className="thin" /> : <path d="M-5 -9H5M0 -14V-4M-5 9H5" className="thin" />}
          <path d="M-60 -20H-46M-60 20H-46" />
          {kind === "E" || kind === "G" ? (
            <path d="M-44 -26V-14M-50 -20H-38M-50 20H-38" className="thin" />
          ) : (
            <path d="M-46 -20V20M-50 2L-46 8L-42 2" className="thin" />
          )}
        </>
      );
    }
    case "B":
      return (
        <>
          <path d={`${lead(-40, -20)} ${lead(20, 40)}`} />
          <path d="M0 -20L20 0L0 20L-20 0Z" />
          <text x={0} y={5} textAnchor="middle" className="symtxt">
            B
          </text>
        </>
      );
    case "TF":
      return (
        <>
          <path d="M-60 0H-46M46 0H60" />
          <rect x={-46} y={-24} width={92} height={48} />
          <text x={0} y={5} textAnchor="middle" className="symtxt big">
            H(s)
          </text>
        </>
      );
    case "SW":
      return (
        <>
          <path d={`${lead(-40, -14)} ${lead(14, 40)}`} />
          <path d="M0 14L-12 -12" />
          <circle cx={0} cy={-14} r={2.5} className="fill" />
          <circle cx={0} cy={14} r={2.5} className="fill" />
          <path d="M-60 -20H-44V20H-60" />
          <path d="M-44 0H-8" className="thin dash" />
        </>
      );
    case "COMP":
      return (
        <>
          <path d="M-40 -40V40L40 0Z" />
          <path d="M-60 -20H-40M-60 20H-40M40 0H60" />
          <path d="M-35 -20H-27M-35 20H-27M-31 16V24" className="thin" />
          <path d="M-14 8H-4V-8H8" className="thin" />
        </>
      );
    case "OPAMP":
      return (
        <>
          <path d="M-40 -40V40L40 0Z" />
          <path d="M-60 -20H-40M-60 20H-40M40 0H60M0 -40V-20M0 40V20" />
          <path d="M-35 -20H-27M-35 20H-27M-31 16V24" className="thin" />
        </>
      );
  }
}

function NetFlag({ part }: { part: Part }) {
  const L = (netLabelLen(part) - 0.4) * G;
  const s = part.rot >= 2 ? -1 : 1;
  const x0 = 6 * s;
  const x1 = x0 + L * s;
  const dx = (part.lbl?.x ?? 0) * G;
  const dy = (part.lbl?.y ?? 0) * G;
  return (
    <>
      <path d={`M0 0L${x0 + dx} ${-12 + dy}`} className="netlead" />
      <g transform={`translate(${dx} ${dy})`} data-lbl={part.id} className="lblgrip">
        <path d={`M${x0} -12L${x0 + 6 * s} -22H${x1}V-2H${x0 + 6 * s}Z`} className="netflag" />
        <text x={s > 0 ? x0 + 9 : x1 + 5} y={-8} className="netname">
          {part.name}
        </text>
      </g>
      <circle r={2.6} className="netpin" />
    </>
  );
}

export const PartSymbol = memo(function PartSymbol({
  part,
  selected,
  ghost,
  floating,
  showLabels = true,
}: {
  part: Part;
  selected?: boolean;
  ghost?: boolean;
  floating?: boolean;
  showLabels?: boolean;
}) {
  const cls = `sym${selected ? " sel" : ""}${ghost ? " ghost" : ""}${floating ? " floating" : ""}`;
  const lib = useStore((s) => s.doc.library);
  const polarity = part.kind === "Q" || part.kind === "M" ? (/^(PNP|PMOS)$/.test(resolveModel(part.kind, part.model, lib ?? [])?.type ?? "") ? "P" : "N") : "N";
  if (part.kind === "NET")
    return (
      <g transform={`translate(${part.x * G} ${part.y * G})`} className={cls}>
        <NetFlag part={ghost ? { ...part, name: part.name || "net" } : part} />
      </g>
    );
  const horiz = part.rot % 2 === 1;
  const multi = ["Q", "M", "OPAMP", "COMP", "TF", "E", "G", "F", "H", "SW"].includes(part.kind);
  const label =
    part.kind === "GND"
      ? null
      : part.kind === "D" || part.kind === "Q" || part.kind === "M" || part.kind === "OPAMP"
        ? part.model ?? ""
        : part.kind === "V" || part.kind === "I"
          ? srcLabel(part)
          : behavLabel(part);
  const bb = boxOf(part);
  const op = part.kind === "OPAMP" || part.kind === "COMP" || part.kind === "TF";
  const lx = op ? (bb[2] - part.x) * G + 4 : multi ? (bb[2] - part.x) * G + 6 : horiz ? 0 : 28;
  const ly = op ? (bb[3] - part.y) * G + 12 : multi ? (bb[1] - part.y) * G + 12 : horiz ? -18 : -4;
  return (
    <g transform={`translate(${part.x * G} ${part.y * G})`} className={cls}>
      <g transform={`rotate(${part.rot * 90})`}>{body(part.kind, part, polarity)}</g>
      {showLabels && part.kind !== "GND" && (
        <g className="plabel lblgrip" data-lbl={part.id} transform={part.lbl ? `translate(${part.lbl.x * G} ${part.lbl.y * G})` : undefined}>
          <text x={lx} y={ly} textAnchor={horiz && !multi ? "middle" : "start"} className="pname">
            {part.name}
          </text>
          <text x={lx} y={multi ? ly + 16 : horiz ? 30 : 12} textAnchor={horiz && !multi ? "middle" : "start"} className="pval">
            {label}
          </text>
        </g>
      )}
    </g>
  );
});

function behavLabel(p: Part): string {
  const pr = p.params ?? {};
  const cut = (t: string) => (t.length > 28 ? t.slice(0, 27) + "…" : t);
  switch (p.kind) {
    case "E":
      return `×${p.value}`;
    case "F":
      return `×${p.value}`;
    case "G":
      return `${p.value} S`;
    case "H":
      return `${p.value} Ω`;
    case "SW":
      return `Vt=${pr.vt ?? "?"}`;
    case "COMP":
      return `${pr.vlo ?? "0"}/${pr.vhi ?? "5"} V${pr.hyst && pr.hyst !== "0" ? ` · hyst ${pr.hyst}` : ""}`;
    case "TF":
      return cut(p.value);
    case "B":
      return cut(p.value);
    default:
      return p.value;
  }
}

function srcLabel(p: Part): string {
  const s = p.src;
  if (!s) return "";
  if (s.wave === "sin") return `${s.sin.amp} @ ${s.sin.freq}Hz`;
  if (s.wave === "pulse") return `${s.pulse.v1}→${s.pulse.v2}`;
  if (s.wave === "pwl") return `PWL ${(s.pwl?.text ?? "").split(/\r?\n/).filter((l) => /\d/.test(l)).length} pts${s.pwl?.repeat ? " ↻" : ""}`;
  return `DC ${s.dc}`;
}

export function PaletteIcon({ kind }: { kind: Kind }) {
  return (
    <svg viewBox="-44 -24 88 48" width={34} height={18} className="sym icon">
      <g transform={kind === "GND" ? "translate(0 -10) scale(1.3)" : kind === "NET" ? "" : kind === "OPAMP" || kind === "COMP" ? "scale(0.62)" : kind === "TF" ? "scale(0.7)" : ["E", "G", "F", "H", "SW"].includes(kind) ? "translate(12 0) scale(0.55)" : kind === "Q" || kind === "M" ? "translate(8 0) scale(0.55)" : "rotate(90)"}>{body(kind)}</g>
    </svg>
  );
}
