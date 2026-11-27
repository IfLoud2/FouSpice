import { readFileSync, writeFileSync, existsSync, mkdtempSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { buildNetlist, topology } from "../src/netlist";
import { plan } from "../src/analysis";
import { Doc, exampleDoc, normalizeDoc } from "../src/model";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.platform === "win32" ? ".exe" : "";

export function cliPath(): string {
  const env = process.env.FSPICE_CLI;
  if (env && existsSync(env)) return env;
  const found = ["release", "debug"]
    .map((m) => join(ROOT, "src-tauri", "target", m, `fspice-cli${EXE}`))
    .filter((p) => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (found.length) return found[0];
  throw new Error("fspice-cli introuvable : lance `cargo build --bin fspice-cli` dans src-tauri");
}

export function loadDoc(path: string): Doc {
  if (path === "example") return exampleDoc();
  return normalizeDoc(JSON.parse(readFileSync(path, "utf8")) as Doc);
}

export function netlistOf(doc: Doc, mode?: "tran" | "ac" | "dc" | "noise" | "op") {
  const m = mode ?? doc.analysis.mode;
  const t = topology(doc);
  if (m === "op") return { ...buildNetlist(doc, t, "op"), traces: [] as { expr: string }[], meas: [] as { expr: string }[] };
  const pl = plan(doc, t, m);
  return { ...pl.netlist, traces: pl.traces, meas: pl.meas, exprs: pl.exprs, rowErrors: pl.rowErrors };
}

export function simulateNetlist(
  lines: string[],
  csv?: string,
  points = 400,
  exprs?: { traces: string[]; meas: string[]; refs: Record<string, string> },
  interp?: { expr: string; mode?: string },
): any {
  const dir = mkdtempSync(join(tmpdir(), "fspice-"));
  const cir = join(dir, "circuit.cir");
  writeFileSync(cir, lines.join("\n") + "\n");
  const args = [cir, "--points", String(points), ...(csv ? ["--csv", csv] : [])];
  if (exprs) {
    const ej = join(dir, "exprs.json");
    writeFileSync(ej, JSON.stringify(exprs));
    args.push("--exprs", ej);
  }
  if (interp) args.push("--interp", interp.expr, "--mode", interp.mode ?? "auto");
  const r = spawnSync(cliPath(), args, { encoding: "utf8" });
  const out = (r.stdout || "").trim().split("\n").pop() || "";
  try {
    return JSON.parse(out);
  } catch {
    return { ok: false, error: (r.stderr || out || `exit ${r.status}`).trim() };
  }
}

function automationInfo(): { port: number; token: string } {
  const base =
    process.platform === "win32"
      ? process.env.APPDATA ?? ""
      : process.platform === "darwin"
        ? join(process.env.HOME ?? "", "Library", "Application Support")
        : process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? "", ".local", "share");
  const f = join(base, "be.foudil.fouspice", "automation.json");
  if (!existsSync(f)) throw new Error(`Fspice ne tourne pas (pas de ${f})`);
  return JSON.parse(readFileSync(f, "utf8"));
}

export function live(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 600_000): Promise<any> {
  const { port, token } = automationInfo();
  return new Promise((res, rej) => {
    const sock = connect(port, "127.0.0.1");
    let buf = "";
    const t = setTimeout(() => {
      sock.destroy();
      rej(new Error("timeout"));
    }, timeoutMs);
    sock.on("connect", () => sock.write(JSON.stringify({ token, cmd, args }) + "\n"));
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      const i = buf.indexOf("\n");
      if (i >= 0) {
        clearTimeout(t);
        sock.end();
        try {
          res(JSON.parse(buf.slice(0, i)));
        } catch (e) {
          rej(e);
        }
      }
    });
    sock.on("error", (e) => {
      clearTimeout(t);
      rej(e);
    });
  });
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const pos = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1].startsWith("--")));
  switch (cmd) {
    case "netlist": {
      const nl = netlistOf(loadDoc(pos[0]), pos[1] as any);
      if (nl.errors.length) console.error(nl.errors.join("\n"));
      console.log(nl.lines.join("\n"));
      break;
    }
    case "sim": {
      const nl = netlistOf(loadDoc(pos[0]), pos[1] as any);
      if (nl.errors.length) {
        console.log(JSON.stringify({ ok: false, errors: nl.errors, netlist: nl.lines }));
        process.exit(1);
      }
      const r = simulateNetlist(nl.lines, flag("--csv"), Number(flag("--points") ?? 400), "exprs" in nl ? nl.exprs : undefined);
      console.log(JSON.stringify({ ...r, expressions: { traces: nl.traces.map((t) => t.expr), meas: nl.meas.map((m) => m.expr) }, warnings: [...nl.warnings, ...(r.warnings ?? [])] }, null, 2));
      process.exit(r.ok ? 0 : 1);
    }
    case "cir": {
      console.log(JSON.stringify(simulateNetlist(readFileSync(pos[0], "utf8").split(/\r?\n/), flag("--csv"), Number(flag("--points") ?? 400)), null, 2));
      break;
    }
    case "live": {
      const args = pos[1] ? JSON.parse(pos[1].startsWith("@") ? readFileSync(pos[1].slice(1), "utf8") : pos[1]) : {};
      console.log(JSON.stringify(await live(pos[0], args), null, 2));
      break;
    }
    default:
      console.log(`fsp — outils Fspice en ligne de commande

  netlist <circuit.fsp.json|example> [tran|ac|op]   affiche la netlist SPICE
  sim     <circuit.fsp.json|example> [tran|ac|op] [--csv out.csv] [--points N]
  cir     <netlist.cir> [--csv out.csv]               simule une netlist SPICE brute
  live    <cmd> [json|@fichier.json]                  pilote l'app ouverte
          cmd: ping | get_doc | set_doc {"doc":…} | netlist | simulate {"mode":"ac"} | run_netlist {"netlist":"…"} | undo`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(String(e?.message ?? e));
    process.exit(1);
  });
}
