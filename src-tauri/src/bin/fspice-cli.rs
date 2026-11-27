use fouspice_lib::{init_engine, interp, result, run_with, sim, Exprs};
use serde_json::json;
use std::path::PathBuf;

fn usage() -> ! {
    eprintln!("usage: fspice-cli <netlist.cir | -> [--points N] [--csv out.csv] [--exprs exprs.json] [--interp EXPR] [--mode auto|filter|loop]");
    std::process::exit(2);
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        usage();
    }
    let mut input: Option<String> = None;
    let mut points = 400usize;
    let mut csv: Option<PathBuf> = None;
    let mut ex = Exprs::default();
    let mut interp_expr: Option<String> = None;
    let mut mode = "auto".to_string();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--points" => {
                i += 1;
                points = args.get(i).and_then(|s| s.parse().ok()).unwrap_or_else(|| usage());
            }
            "--csv" => {
                i += 1;
                csv = Some(PathBuf::from(args.get(i).unwrap_or_else(|| usage())));
            }
            "--exprs" => {
                i += 1;
                let p = args.get(i).unwrap_or_else(|| usage());
                let txt = std::fs::read_to_string(p).unwrap_or_else(|e| {
                    eprintln!("{p}: {e}");
                    std::process::exit(2)
                });
                ex = serde_json::from_str(&txt).unwrap_or_else(|e| {
                    eprintln!("{p}: {e}");
                    std::process::exit(2)
                });
            }
            "--interp" => {
                i += 1;
                interp_expr = Some(args.get(i).unwrap_or_else(|| usage()).clone());
            }
            "--mode" => {
                i += 1;
                mode = args.get(i).unwrap_or_else(|| usage()).clone();
            }
            "-h" | "--help" => usage(),
            s => input = Some(s.to_string()),
        }
        i += 1;
    }
    let text = match input.as_deref() {
        Some("-") => std::io::read_to_string(std::io::stdin()).unwrap_or_default(),
        Some(p) => std::fs::read_to_string(p).unwrap_or_else(|e| {
            eprintln!("{p}: {e}");
            std::process::exit(2)
        }),
        None => usage(),
    };
    let lines: Vec<String> = text.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();

    let mut extra = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            extra.push(d.to_path_buf());
            extra.push(d.join("..").join(".."));
        }
    }
    init_engine(&extra);

    let meta = match run_with(lines, &ex) {
        Ok(m) => m,
        Err(e) => {
            println!("{}", json!({"ok": false, "error": e}));
            std::process::exit(1);
        }
    };
    if meta.points == 0 {
        println!("{}", json!({"ok": true, "kind": meta.kind, "op": meta.op, "ms": meta.ms, "warnings": meta.log}));
        return;
    }
    let s = result(meta.id).expect("résultat");
    let all: Vec<usize> = (0..s.names.len()).collect();
    let vectors: Vec<_> = s
        .names
        .iter()
        .zip(&s.ys)
        .map(|(n, y)| {
            let (mut mn, mut mx) = (f32::INFINITY, f32::NEG_INFINITY);
            for &v in y {
                mn = mn.min(v);
                mx = mx.max(v);
            }
            json!({"name": n, "min": mn, "max": mx, "first": y.first(), "last": y.last()})
        })
        .collect();
    let meas: Vec<_> = ex
        .meas
        .iter()
        .zip(meta.eval.meas.iter())
        .map(|(e, m)| json!({"expr": e, "value": m.value, "error": m.error}))
        .collect();
    let trace_errors: Vec<_> = ex
        .traces
        .iter()
        .zip(meta.eval.traces.iter())
        .filter_map(|(e, err)| err.as_ref().map(|m| json!({"expr": e, "error": m})))
        .collect();
    let interp_out = interp_expr.as_ref().map(|e| match interp::interpret(&s, e, &ex.refs, &mode, if e.to_ascii_uppercase().contains("I(") { "A" } else { "V" }) {
        Ok(r) => json!(r),
        Err(err) => json!({"error": err}),
    });
    if let Some(path) = &csv {
        let buf = sim::window(&s, meta.x_min, meta.x_max, (points / 2).max(16), &all);
        let np = u32::from_le_bytes(buf[0..4].try_into().unwrap()) as usize;
        let m = u32::from_le_bytes(buf[4..8].try_into().unwrap()) as usize;
        let xs: Vec<f64> = (0..np).map(|k| f64::from_le_bytes(buf[8 + k * 8..16 + k * 8].try_into().unwrap())).collect();
        let base = 8 + np * 8;
        let y = |c: usize, k: usize| {
            let o = base + (c * np + k) * 4;
            f32::from_le_bytes(buf[o..o + 4].try_into().unwrap())
        };
        let xname = if meta.kind.freq() { "freq_Hz" } else { "x" };
        let mut out = format!("{xname},{}\n", s.names.join(","));
        for k in 0..np {
            out.push_str(&format!("{:e}", xs[k]));
            for c in 0..m {
                out.push_str(&format!(",{:e}", y(c, k)));
            }
            out.push('\n');
        }
        if let Err(e) = std::fs::write(path, out) {
            eprintln!("{}: {e}", path.display());
        }
    }
    println!(
        "{}",
        json!({"ok": true, "kind": meta.kind, "points": meta.points, "x_min": meta.x_min, "x_max": meta.x_max, "ms": meta.ms, "vectors": vectors, "meas": meas, "trace_errors": trace_errors, "warnings": meta.log, "csv": csv, "interp": interp_out})
    );
}
