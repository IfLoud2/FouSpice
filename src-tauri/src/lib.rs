pub mod automation;
pub mod dsp;
pub mod expr;
pub mod interp;
pub mod ngspice;
pub mod sim;

use ngspice::Ngspice;
use serde::Serialize;
use sim::{EvalOut, Meta, StepOut, Stored};
use std::collections::HashMap;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;
use tauri::Manager;

const KEEP_RESULTS: usize = 3;

pub struct Engine {
    ng: Mutex<Option<Ngspice>>,
    load_error: Mutex<Option<String>>,
    results: Mutex<Vec<Arc<Stored>>>,
    cancel: AtomicBool,
    busy: AtomicBool,
    next_id: AtomicU32,
}

static ENGINE: OnceLock<Engine> = OnceLock::new();

pub fn engine() -> &'static Engine {
    ENGINE.get_or_init(|| Engine {
        ng: Mutex::new(None),
        load_error: Mutex::new(None),
        results: Mutex::new(Vec::new()),
        cancel: AtomicBool::new(false),
        busy: AtomicBool::new(false),
        next_id: AtomicU32::new(1),
    })
}

pub fn init_engine(extra: &[std::path::PathBuf]) {
    let e = engine();
    match ngspice::load_first(extra) {
        Ok(ng) => *e.ng.lock().unwrap() = Some(ng),
        Err(err) => *e.load_error.lock().unwrap() = Some(err),
    }
}

#[derive(Serialize)]
pub struct Status {
    loaded: bool,
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn engine_status() -> Status {
    let e = engine();
    let ng = e.ng.lock().unwrap();
    Status {
        loaded: ng.is_some(),
        path: ng.as_ref().map(|n| n.path.display().to_string()),
        error: e.load_error.lock().unwrap().clone(),
    }
}

fn is_warn(low: &str) -> bool {
    low.contains("warning") && !low.contains("no circuit loaded") && !low.contains("interpolated raw file")
}

fn clean_log(v: Vec<String>) -> Vec<String> {
    v.into_iter()
        .map(|l| {
            if let Some(r) = l.strip_prefix("stderr ") {
                format!("! {r}")
            } else {
                l.strip_prefix("stdout ").unwrap_or(&l).to_string()
            }
        })
        .filter(|l| !l.trim().is_empty())
        .collect()
}

pub fn run_blocking(netlist: Vec<String>) -> Result<Meta, String> {
    run_with(netlist, &Exprs::default())
}

#[derive(Deserialize, Default, Clone)]
pub struct Exprs {
    #[serde(default)]
    pub traces: Vec<String>,
    #[serde(default)]
    pub meas: Vec<String>,
    #[serde(default)]
    pub refs: HashMap<String, String>,
}

pub fn run_with(netlist: Vec<String>, ex: &Exprs) -> Result<Meta, String> {
    let e = engine();
    if e.busy.swap(true, Ordering::SeqCst) {
        return Err("busy".into());
    }
    let res = (|| {
        let guard = e.ng.lock().map_err(|_| "verrou ngspice".to_string())?;
        let ng = guard.as_ref().ok_or_else(|| {
            e.load_error.lock().unwrap().clone().unwrap_or_else(|| "ngspice non chargé".into())
        })?;
        e.cancel.store(false, Ordering::SeqCst);
        let t0 = Instant::now();
        let raw = ng.run(&netlist, &e.cancel)?;
        let id = e.next_id.fetch_add(1, Ordering::SeqCst);
        let (stored, kind, op) = sim::process(id, raw);
        let output = clean_log(Ngspice::take_log());
        let log: Vec<String> = output
            .iter()
            .filter(|l| {
                let s = l.to_ascii_lowercase();
                is_warn(&s)
            })
            .take(20)
            .cloned()
            .collect();
        let ms = t0.elapsed().as_millis() as u64;
        let meta = match stored {
            Some(s) => {
                let (s, eval) = if ex.traces.is_empty() && ex.meas.is_empty() {
                    (s, EvalOut::default())
                } else {
                    sim::evaluate(&s, &ex.traces, &ex.meas, &ex.refs)
                };
                let m = Meta {
                    id,
                    eval,
                    kind,
                    names: s.names.clone(),
                    points: s.x.len(),
                    x_min: s.x.first().copied().unwrap_or(0.0),
                    x_max: s.x.last().copied().unwrap_or(0.0),
                    op,
                    log,
                    ms,
                    steps: vec![],
                    output: output.clone(),
                };
                let mut r = e.results.lock().unwrap();
                r.push(Arc::new(s));
                let len = r.len();
                if len > KEEP_RESULTS {
                    r.drain(..len - KEEP_RESULTS);
                }
                m
            }
            None => Meta { id, eval: EvalOut::default(), kind, names: vec![], points: 0, x_min: 0.0, x_max: 0.0, op, log, ms, steps: vec![], output },
        };
        Ok(meta)
    })();
    e.busy.store(false, Ordering::SeqCst);
    res
}

#[tauri::command]
async fn run_sim(netlist: Vec<String>, exprs: Option<Exprs>) -> Result<Meta, String> {
    let ex = exprs.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || run_with(netlist, &ex))
        .await
        .map_err(|e| e.to_string())?
}

pub fn eval_blocking(id: u32, ex: &Exprs) -> Result<(Vec<String>, EvalOut), String> {
    let s = result(id).ok_or_else(|| "résultat expiré : relance la simulation".to_string())?;
    let (ns, out) = sim::evaluate(&s, &ex.traces, &ex.meas, &ex.refs);
    let names = ns.names.clone();
    let mut r = engine().results.lock().unwrap();
    if let Some(slot) = r.iter_mut().find(|x| x.id == id) {
        *slot = Arc::new(ns);
    }
    Ok((names, out))
}

#[derive(Serialize)]
pub struct EvalReply {
    names: Vec<String>,
    eval: EvalOut,
}

#[tauri::command]
async fn eval_exprs(id: u32, exprs: Exprs) -> Result<EvalReply, String> {
    tauri::async_runtime::spawn_blocking(move || eval_blocking(id, &exprs).map(|(names, eval)| EvalReply { names, eval }))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_sim() {
    engine().cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn sim_progress() -> f32 {
    let k = STEP_K.load(Ordering::Relaxed) as f32;
    let n = STEP_N.load(Ordering::Relaxed).max(1) as f32;
    (k * 100.0 + Ngspice::progress()) / n
}

static STEP_K: AtomicU32 = AtomicU32::new(0);
static STEP_N: AtomicU32 = AtomicU32::new(1);

pub fn run_steps(netlists: Vec<Vec<String>>, labels: Vec<String>, ex: &Exprs) -> Result<Meta, String> {
    let e = engine();
    if netlists.is_empty() {
        return Err("aucun pas".into());
    }
    if e.busy.swap(true, Ordering::SeqCst) {
        return Err("busy".into());
    }
    STEP_N.store(netlists.len() as u32, Ordering::Relaxed);
    let res = (|| {
        let guard = e.ng.lock().map_err(|_| "verrou ngspice".to_string())?;
        let ng = guard.as_ref().ok_or_else(|| e.load_error.lock().unwrap().clone().unwrap_or_else(|| "ngspice non chargé".into()))?;
        e.cancel.store(false, Ordering::SeqCst);
        let t0 = Instant::now();
        let id = e.next_id.fetch_add(1, Ordering::SeqCst);
        let mut base: Option<Stored> = None;
        let mut first_eval = EvalOut::default();
        let mut names = Vec::new();
        let mut ys: Vec<Vec<f32>> = Vec::new();
        let mut steps = Vec::new();
        let mut log: Vec<String> = Vec::new();
        let mut output: Vec<String> = Vec::new();
        for (k, nl) in netlists.iter().enumerate() {
            STEP_K.store(k as u32, Ordering::Relaxed);
            if e.cancel.load(Ordering::SeqCst) {
                return Err("Simulation annulée".into());
            }
            let label = labels.get(k).cloned().unwrap_or_else(|| format!("#{}", k + 1));
            let res = ng.run(nl, &e.cancel);
            let out = clean_log(Ngspice::take_log());
            for l in &out {
                let low = l.to_ascii_lowercase();
                if is_warn(&low) && log.len() < 40 {
                    log.push(format!("{label} : {l}"));
                }
            }
            if output.len() < 1500 {
                output.push(format!("── pas {label} ──"));
                output.extend(out.into_iter().take(150));
            }
            let raw = match res {
                Ok(r) => r,
                Err(err) => {
                    if base.is_none() && k + 1 == netlists.len() {
                        return Err(err);
                    }
                    steps.push(StepOut { label, meas: vec![], error: Some(err) });
                    continue;
                }
            };
            let (stored, _, _) = sim::process(id, raw);
            let Some(stored) = stored else {
                steps.push(StepOut { label, meas: vec![], error: Some("aucun résultat".into()) });
                continue;
            };
            let (ev_s, ev) = sim::evaluate(&stored, &ex.traces, &ex.meas, &ex.refs);
            if base.is_none() {
                first_eval = ev.clone();
                base = Some(Stored { id, kind: ev_s.kind, x: ev_s.x.clone(), raw: ev_s.raw.clone(), names: vec![], ys: vec![] });
            }
            let b = base.as_ref().unwrap();
            let logx = b.kind.freq();
            for (i, t) in ex.traces.iter().enumerate() {
                names.push(format!("{t} @ {label}"));
                ys.push(sim::resample(&ev_s.x, &ev_s.ys[i], &b.x, logx));
            }
            steps.push(StepOut { label, meas: ev.meas, error: None });
        }
        let b = base.ok_or("aucun pas n'a abouti")?;
        let kind = b.kind;
        let stored = Stored { id, kind, x: b.x.clone(), raw: b.raw.clone(), names: names.clone(), ys };
        let meta = Meta {
            id,
            eval: first_eval,
            kind,
            names,
            points: stored.x.len(),
            x_min: stored.x.first().copied().unwrap_or(0.0),
            x_max: stored.x.last().copied().unwrap_or(0.0),
            op: HashMap::new(),
            log,
            ms: t0.elapsed().as_millis() as u64,
            steps,
            output,
        };
        let mut r = e.results.lock().unwrap();
        r.push(Arc::new(stored));
        let len = r.len();
        if len > KEEP_RESULTS {
            r.drain(..len - KEEP_RESULTS);
        }
        Ok(meta)
    })();
    STEP_K.store(0, Ordering::Relaxed);
    STEP_N.store(1, Ordering::Relaxed);
    e.busy.store(false, Ordering::SeqCst);
    res
}

#[tauri::command]
async fn run_sim_steps(netlists: Vec<Vec<String>>, labels: Vec<String>, exprs: Exprs) -> Result<Meta, String> {
    tauri::async_runtime::spawn_blocking(move || run_steps(netlists, labels, &exprs))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fetch_window(id: u32, x0: f64, x1: f64, buckets: usize, select: Vec<usize>) -> Result<tauri::ipc::Response, String> {
    let s = {
        let r = engine().results.lock().unwrap();
        r.iter().find(|s| s.id == id).cloned()
    }
    .ok_or_else(|| "résultat expiré".to_string())?;
    let buf = tauri::async_runtime::spawn_blocking(move || sim::window(&s, x0, x1, buckets.min(8192), &select))
        .await
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(buf))
}

pub fn result(id: u32) -> Option<Arc<Stored>> {
    engine().results.lock().unwrap().iter().find(|s| s.id == id).cloned()
}

#[tauri::command]
fn cursor_values(id: u32, x: f64) -> Result<Vec<Option<f64>>, String> {
    let s = result(id).ok_or("résultat expiré")?;
    Ok(sim::values_at(&s, x))
}

#[tauri::command]
fn cursor_find(id: u32, series: usize, kind: String, level: f64, rel: String, from: f64, forward: bool, x0: f64, x1: f64) -> Result<Option<f64>, String> {
    let s = result(id).ok_or("résultat expiré")?;
    Ok(match kind.as_str() {
        "max" => sim::extremum(&s, series, true, x0, x1),
        "min" => sim::extremum(&s, series, false, x0, x1),
        _ => sim::find_level(&s, series, level, &rel, from, forward),
    })
}

#[tauri::command]
async fn interpret(id: u32, expr: String, refs: HashMap<String, String>, mode: String, unit: String, series: Option<usize>) -> Result<interp::Interp, String> {
    let s = result(id).ok_or("résultat expiré : relance la simulation")?;
    tauri::async_runtime::spawn_blocking(move || interp::interpret_series(&s, &expr, &refs, &mode, &unit, series)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn locus(id: u32, expr: String, refs: HashMap<String, String>) -> Result<interp::Locus, String> {
    let s = result(id).ok_or("résultat expiré : relance la simulation")?;
    tauri::async_runtime::spawn_blocking(move || interp::locus(&s, &expr, &refs)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fft(id: u32, expr: String, refs: HashMap<String, String>, t0: f64, t1: f64, window: String) -> Result<dsp::Spectrum, String> {
    let s = result(id).ok_or("résultat expiré : relance la simulation")?;
    tauri::async_runtime::spawn_blocking(move || {
        if s.kind != sim::Kind::Tran {
            return Err("La FFT demande une analyse transitoire".to_string());
        }
        let y = match sim::eval_one(&s, &expr, &refs)? {
            expr::Val::R(r) => r,
            _ => return Err("expression non réelle".to_string()),
        };
        dsp::spectrum(&s.x, &y, t0, t1, dsp::Win::parse(&window), 4096)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_csv(id: u32, select: Vec<usize>, names: Vec<String>, xname: String) -> Result<String, String> {
    let s = result(id).ok_or("résultat expiré : relance la simulation")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = String::with_capacity(s.x.len() * (select.len() + 1) * 14);
        let esc = |v: &str| if v.contains([',', '"']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v.to_string() };
        out.push_str(&esc(&xname));
        for n in &names {
            out.push(',');
            out.push_str(&esc(n));
        }
        out.push('\n');
        for (k, x) in s.x.iter().enumerate() {
            out.push_str(&format!("{x:.9e}"));
            for &c in &select {
                let v = s.ys.get(c).and_then(|y| y.get(k)).copied().unwrap_or(f32::NAN);
                out.push_str(&format!(",{v:.7e}"));
            }
            out.push('\n');
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn drop_results() {
    engine().results.lock().unwrap().clear();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let mut extra = Vec::new();
            if let Ok(r) = app.path().resource_dir() {
                extra.push(r);
            }
            std::thread::spawn(move || init_engine(&extra));
            automation::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_status,
            run_sim,
            run_sim_steps,
            eval_exprs,
            cancel_sim,
            sim_progress,
            fetch_window,
            cursor_values,
            cursor_find,
            drop_results,
            interpret,
            fft,
            export_csv,
            locus,
            automation::auto_reply
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de FouSpice");
}
