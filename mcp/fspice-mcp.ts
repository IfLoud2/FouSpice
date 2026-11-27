import { createInterface } from "node:readline";
import { readFileSync, mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { live, loadDoc, netlistOf, simulateNetlist } from "../scripts/fsp";

const FORMAT = `Fspice circuit (.fsp.json), grid units (1 = 20 px):
{ "version": 1,
  "parts": [{ "id", "kind": "R|C|L|D|Q|M|OPAMP|V|I|GND|NET|E|G|F|H|B|TF|SW|COMP", "name": "R1", "x", "y", "rot": 0..3, "value": "1k", "tol"?: "5%",
              "model"?: "1N4148|1N4007|1N5819|LED_RED|2N2222|2N3906|NPN|PNP|BS170|IRF540|IRF9540|IDEAL|TL072|LM358|OPA_RR|<imported>",
              "src"?: { "dc","ac","wave":"none|sin|pulse|pwl","sin":{"off","amp","freq"},"pulse":{"v1","v2","td","tr","tf","pw","per"},
                        "pwl"?: {"text":"t v per line, e.g. 0 0\\n1m 5","repeat":false} } }],
  "wires": [{ "id", "a": {"x","y"}, "b": {"x","y"} }],
  "probes": [{ "id", "type": "v", "at": {"x","y"}, "color" } | { "id", "type": "i", "part": "<part id>", "color" }],
  "analysis": { "mode": "tran|ac|dc|noise", "temp"?: "27", "tran": {"tstop","tstep","tstart"}, "ac": {"fstart","fstop","ppd"},
                "dc": {"src":"V1","start","stop","step"},
                "rows": {"tran": [{"id","expr","plot":1..4,"color","on"}], "ac": [...], "dc": [...]},
                "meas": {"tran": [{"id","expr"}], "ac": [...], "dc": [...]},
                "noise"?: {"out":"out","ref":"","src":"V1"} (uses ac fstart/fstop/ppd; rows/meas key "noise"),
                "mc"?: {"on","kind":"mc|wc","runs":"50","dist":"gauss|uniform","seed":"1","deftol":"5%"},
                "step": {"on","part":"R1|TEMP","param":"value|dc|ac|amp|freq|temp","mode":"lin|log|list","from","to","by","count","list"} } }
Noise mode: ONOISE, INOISE = output / input-referred density (V/√Hz); nrms(e[,f1,f2]) = integrated RMS.
Tolerances: part "tol" on R/C/L (or mc.deftol); Monte Carlo gauss = tol is 3σ; worst case = sensitivity + corners.
Kind NET = node label (name used in V(name)), pin at (0,0). Expressions: V(n), V(a,b), I(R1), + - * / ^, T, F,
db ph mag re im gd d sd abs sqrt exp ln log sin cos; scalar measures: max min pp avg rms final at(e,x) cross(e,lvl)
xmax xmin rise fall period freq bw pm gm thd(e[,t0]) fund(e[,t0]); X = sweep value in DC mode.
Pins (rot 0, relative to x,y): two-terminal parts (0,-2) and (0,2); Q C(0,-2) B(-2,0) E(0,2); M D(0,-2) G(-2,0) S(0,2);
OPAMP +(-3,1) -(-3,-1) V+(0,-2) V-(0,2) out(3,0);
E/G/F/H/SW out+(0,-2) out-(0,2) ctrl+(-3,-1) ctrl-(-3,1) (F/H: ctrl pins = 0 V ammeter in series, value = gain);
B two-terminal, value "V=expr" or "I=expr" (ngspice B syntax, node names from labels);
TF in(-3,0) out(3,0), value = H(s) rational in s (rad/s), e.g. "20/(s*(1+0.05*s))", ground-referenced output;
SW params {vt,vh,ron,roff}; COMP +(-3,1) -(-3,-1) out(3,0) params {vhi,vlo,hyst}; rot k = k×90° clockwise, (x,y)->(-y,x).
Pin 1 is +/anode. GND pin at (0,0). Nodes connect when pins/wire ends share a grid point or a pin lies on a wire.
Values use SPICE suffixes: f p n u m k meg g (M = milli).`;

type Tool = { name: string; description: string; inputSchema: object; run: (a: any) => Promise<unknown> };

const mode = { type: "string", enum: ["tran", "ac", "dc", "noise", "op"] };

const tools: Tool[] = [
  {
    name: "fspice_status",
    description: "Vérifie que l'application Fspice est ouverte et que ngspice est chargé.",
    inputSchema: { type: "object", properties: {} },
    run: () => live("ping"),
  },
  {
    name: "fspice_get_circuit",
    description: `Renvoie le circuit ouvert dans Fspice (JSON). ${FORMAT}`,
    inputSchema: { type: "object", properties: {} },
    run: () => live("get_doc"),
  },
  {
    name: "fspice_set_circuit",
    description: `Remplace le circuit ouvert dans Fspice (annulable avec Ctrl+Z dans l'app). ${FORMAT}`,
    inputSchema: { type: "object", properties: { doc: { type: "object" } }, required: ["doc"] },
    run: (a) => live("set_doc", { doc: a.doc }),
  },
  {
    name: "fspice_netlist",
    description: "Netlist SPICE générée depuis le circuit ouvert, avec erreurs et avertissements.",
    inputSchema: { type: "object", properties: { mode } },
    run: (a) => live("netlist", { mode: a.mode }),
  },
  {
    name: "fspice_simulate",
    description: "Lance la simulation dans l'app (les courbes s'affichent) et renvoie min/max/moyenne/final par sonde + CSV décimé.",
    inputSchema: { type: "object", properties: { mode, points: { type: "number", default: 400 } } },
    run: (a) => live("simulate", { mode: a.mode, points: a.points ?? 400 }),
  },
  {
    name: "fspice_run",
    description:
      "Lance la simulation complète comme F9 dans l'app, y compris balayage de paramètre/température, Monte Carlo ou pire cas selon analysis.step / analysis.mc. Renvoie les mesures : valeurs par pas (step), statistiques μ/σ/min/max/p1/p99 (mc), nominal/min/max + sensibilités par composant (wc), totaux de bruit (noise). doc optionnel = circuit à charger avant.",
    inputSchema: { type: "object", properties: { doc: { type: "object" }, mode } },
    run: (a) => live("run", { doc: a.doc, mode: a.mode }),
  },
  {
    name: "fspice_interpret",
    description:
      "Interprète les courbes du dernier résultat affiché dans l'app (après fspice_simulate) : type de filtre, fc, ordre, Q, marges de phase/gain, réponse indicielle (D%, ζ, τ), signal périodique… mode=loop pour lire un gain de boucle ouverte.",
    inputSchema: { type: "object", properties: { trace: { type: "string" }, mode: { type: "string", enum: ["auto", "filter", "loop"] } } },
    run: (a) => live("interpret", { trace: a.trace, mode: a.mode }),
  },
  {
    name: "fspice_fft",
    description: "Spectre du dernier résultat transitoire affiché : fondamentale, amplitude, composante continue, THD (%) et harmoniques H1…H10 (analyse synchrone sur périodes entières). t0/t1 en secondes (défaut : 3/4 finaux).",
    inputSchema: { type: "object", properties: { trace: { type: "string" }, t0: { type: "number" }, t1: { type: "number" }, window: { type: "string", enum: ["blackman", "hann", "flattop", "rect"] } } },
    run: (a) => live("fft", a),
  },
  {
    name: "fspice_undo",
    description: "Annule la dernière modification dans l'app.",
    inputSchema: { type: "object", properties: {} },
    run: () => live("undo"),
  },
  {
    name: "fspice_simulate_file",
    description: "Simulation headless d'un fichier .fsp.json (sans ouvrir l'app). Renvoie stats + CSV.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, mode, points: { type: "number" } }, required: ["path"] },
    run: async (a) => {
      const nl = netlistOf(loadDoc(a.path), a.mode);
      if (nl.errors.length) return { ok: false, errors: nl.errors, netlist: nl.lines };
      return withCsv(nl.lines, a.points ?? 400, "exprs" in nl ? nl.exprs : undefined);
    },
  },
  {
    name: "fspice_run_spice",
    description: "Simulation headless d'une netlist SPICE brute (ngspice). Utiliser .save pour limiter les vecteurs. Renvoie stats + CSV.",
    inputSchema: { type: "object", properties: { netlist: { type: "string" }, points: { type: "number" } }, required: ["netlist"] },
    run: (a) => withCsv(String(a.netlist).split(/\r?\n/), a.points ?? 400),
  },
];

function withCsv(lines: string[], points: number, exprs?: { traces: string[]; meas: string[]; refs: Record<string, string> }) {
  const csv = join(mkdtempSync(join(tmpdir(), "fspice-")), "out.csv");
  const r = simulateNetlist(lines, csv, points, exprs);
  if (r.ok && existsSync(csv)) r.csv = readFileSync(csv, "utf8");
  return r;
}

function send(msg: object) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req: any;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (id === undefined) return;
  try {
    switch (method) {
      case "initialize":
        return send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fspice", version: "0.1.0" },
          },
        });
      case "ping":
        return send({ jsonrpc: "2.0", id, result: {} });
      case "tools/list":
        return send({ jsonrpc: "2.0", id, result: { tools: tools.map(({ run: _r, ...t }) => t) } });
      case "tools/call": {
        const tool = tools.find((t) => t.name === params?.name);
        if (!tool) throw new Error(`outil inconnu: ${params?.name}`);
        try {
          const out = await tool.run(params?.arguments ?? {});
          return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 1) }] } });
        } catch (e: any) {
          return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(e?.message ?? e) }], isError: true } });
        }
      }
      default:
        return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `méthode inconnue: ${method}` } });
    }
  } catch (e: any) {
    send({ jsonrpc: "2.0", id, error: { code: -32000, message: String(e?.message ?? e) } });
  }
});
