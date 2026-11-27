use crate::expr::{self, Val};
use crate::ngspice::RawPlot;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy, Serialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Tran,
    Ac,
    Noise,
    Op,
    Dc,
}

pub enum Raw {
    R(Vec<f32>),
    C(Vec<(f64, f64)>),
}

pub struct Stored {
    pub id: u32,
    pub kind: Kind,
    pub x: Arc<Vec<f64>>,
    pub raw: Arc<HashMap<String, Raw>>,
    pub names: Vec<String>,
    pub ys: Vec<Vec<f32>>,
}

#[derive(Serialize, Clone)]
pub struct MeasOut {
    pub value: Option<f64>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Default)]
pub struct EvalOut {
    pub traces: Vec<Option<String>>,
    pub meas: Vec<MeasOut>,
}

pub fn evaluate(s: &Stored, traces: &[String], meas: &[String], refs: &HashMap<String, String>) -> (Stored, EvalOut) {
    let raw = s.raw.clone();
    let get = move |name: &str| -> Option<Val> {
        raw.get(&name.to_ascii_lowercase()).map(|r| match r {
            Raw::R(v) => Val::R(v.iter().map(|&a| a as f64).collect()),
            Raw::C(c) => Val::C(c.clone()),
        })
    };
    let ctx = expr::Ctx { x: &s.x, ac: s.kind.freq(), refs, get: &get };
    let n = s.x.len();
    let mut out = EvalOut::default();
    let mut names = Vec::new();
    let mut ys = Vec::new();
    for t in traces {
        match expr::eval_str(t, &ctx) {
            Ok(v) => {
                out.traces.push(None);
                ys.push(expr::to_series(v, n));
            }
            Err(e) => {
                out.traces.push(Some(e));
                ys.push(vec![f32::NAN; n]);
            }
        }
        names.push(t.clone());
    }
    for m in meas {
        out.meas.push(match expr::eval_str(m, &ctx) {
            Ok(Val::S(v)) => MeasOut { value: Some(v), error: None },
            Ok(_) => MeasOut { value: None, error: Some("résultat non scalaire : utilise max(), avg(), at()…".into()) },
            Err(e) => MeasOut { value: None, error: Some(e) },
        });
    }
    (Stored { id: s.id, kind: s.kind, x: s.x.clone(), raw: s.raw.clone(), names, ys }, out)
}

pub fn eval_one(s: &Stored, src: &str, refs: &HashMap<String, String>) -> Result<Val, String> {
    let raw = s.raw.clone();
    let get = move |name: &str| -> Option<Val> {
        raw.get(&name.to_ascii_lowercase()).map(|r| match r {
            Raw::R(v) => Val::R(v.iter().map(|&a| a as f64).collect()),
            Raw::C(c) => Val::C(c.clone()),
        })
    };
    let ctx = expr::Ctx { x: &s.x, ac: s.kind.freq(), refs, get: &get };
    expr::eval_str(src, &ctx)
}

#[derive(Serialize)]
pub struct Meta {
    pub id: u32,
    pub eval: EvalOut,
    pub kind: Kind,
    pub names: Vec<String>,
    pub points: usize,
    pub x_min: f64,
    pub x_max: f64,
    pub op: HashMap<String, f64>,
    pub log: Vec<String>,
    pub ms: u64,
    pub steps: Vec<StepOut>,
    pub output: Vec<String>,
}

#[derive(Serialize, Clone)]
pub struct StepOut {
    pub label: String,
    pub meas: Vec<MeasOut>,
    pub error: Option<String>,
}

pub fn resample(x_src: &[f64], y_src: &[f32], x_dst: &[f64], logx: bool) -> Vec<f32> {
    if x_src.len() == x_dst.len() && x_src.iter().zip(x_dst).all(|(a, b)| (a - b).abs() <= 1e-12 * b.abs().max(1e-30)) {
        return y_src.to_vec();
    }
    x_dst.iter().map(|&x| interp_at(x_src, y_src, x, logx).map(|v| v as f32).unwrap_or(f32::NAN)).collect()
}

impl Kind {
    pub fn freq(self) -> bool {
        matches!(self, Kind::Ac | Kind::Noise)
    }
}

fn kind_of(plot: &str) -> Kind {
    if plot.starts_with("tran") {
        Kind::Tran
    } else if plot.starts_with("ac") {
        Kind::Ac
    } else if plot.starts_with("noise") {
        Kind::Noise
    } else if plot.starts_with("dc") {
        Kind::Dc
    } else {
        Kind::Op
    }
}

fn unwrap_deg(ph: &mut [f32]) {
    let mut off = 0.0f32;
    for i in 1..ph.len() {
        let d = ph[i] + off - ph[i - 1];
        if d > 180.0 {
            off -= 360.0;
        } else if d < -180.0 {
            off += 360.0;
        }
        ph[i] += off;
    }
}

pub fn process(id: u32, raw_in: RawPlot) -> (Option<Stored>, Kind, HashMap<String, f64>) {
    let kind = kind_of(&raw_in.plot);
    let mut op = HashMap::new();
    if kind == Kind::Op {
        for v in &raw_in.vectors {
            if let Some(r) = &v.real {
                if let Some(val) = r.first() {
                    op.insert(v.name.to_ascii_lowercase(), *val);
                }
            }
        }
        return (None, kind, op);
    }
    for (k, v) in &raw_in.totals {
        op.insert(k.clone(), *v);
    }
    let scale_names: &[&str] = match kind {
        Kind::Tran => &["time"],
        Kind::Ac | Kind::Noise => &["frequency"],
        _ => &["v-sweep", "i-sweep", "temp-sweep", "res-sweep"],
    };
    let mut x: Vec<f64> = Vec::new();
    let mut raw: HashMap<String, Raw> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for v in raw_plot_vectors(&raw_in) {
        let lname = v.name.to_ascii_lowercase();
        if scale_names.contains(&lname.as_str()) || (kind == Kind::Dc && x.is_empty() && lname.ends_with("sweep")) {
            x = match (&v.real, &v.complex) {
                (Some(r), _) => r.clone(),
                (None, Some(c)) => c.iter().map(|p| p.0).collect(),
                _ => Vec::new(),
            };
            continue;
        }
        match (&v.real, &v.complex) {
            (Some(r), _) => {
                raw.insert(lname.clone(), Raw::R(r.iter().map(|&a| a as f32).collect()));
            }
            (None, Some(c)) => {
                raw.insert(lname.clone(), Raw::C(c.clone()));
            }
            _ => continue,
        }
        order.push(lname);
    }
    let n = x.len();
    let mut names = Vec::new();
    let mut ys = Vec::new();
    for name in &order {
        match &raw[name] {
            Raw::R(r) => {
                names.push(name.clone());
                ys.push(r.iter().take(n).copied().collect());
            }
            Raw::C(c) => {
                let mag: Vec<f32> = c.iter().take(n).map(|&(re, im)| (20.0 * (re * re + im * im).sqrt().max(1e-300).log10()) as f32).collect();
                let mut ph: Vec<f32> = c.iter().take(n).map(|&(re, im)| im.atan2(re).to_degrees() as f32).collect();
                unwrap_deg(&mut ph);
                names.push(format!("db:{name}"));
                ys.push(mag);
                names.push(format!("ph:{name}"));
                ys.push(ph);
            }
        }
    }
    (Some(Stored { id, kind, x: Arc::new(x), raw: Arc::new(raw), names, ys }), kind, op)
}

fn raw_plot_vectors(p: &RawPlot) -> &Vec<crate::ngspice::RawVector> {
    &p.vectors
}

pub fn window(s: &Stored, x0: f64, x1: f64, buckets: usize, select: &[usize]) -> Vec<u8> {
    let x = &s.x;
    let n = x.len();
    let (lo, hi) = if x0.is_finite() && x1.is_finite() && x1 > x0 {
        let a = x.partition_point(|&v| v < x0).saturating_sub(1);
        let b = (x.partition_point(|&v| v <= x1) + 1).min(n);
        (a, b)
    } else {
        (0, n)
    };
    let len = hi.saturating_sub(lo);
    let sel: Vec<&Vec<f32>> = select.iter().filter_map(|&i| s.ys.get(i)).collect();
    let buckets = buckets.max(16);

    let mut xs: Vec<f64> = Vec::new();
    let mut cols: Vec<Vec<f32>> = vec![Vec::new(); sel.len()];

    if len <= buckets * 2 {
        xs.extend_from_slice(&x[lo..hi]);
        for (c, y) in cols.iter_mut().zip(&sel) {
            c.extend_from_slice(&y[lo..hi]);
        }
    } else {
        xs.reserve(buckets * 2);
        for c in cols.iter_mut() {
            c.reserve(buckets * 2);
        }
        for b in 0..buckets {
            let s0 = lo + b * len / buckets;
            let s1 = (lo + (b + 1) * len / buckets).max(s0 + 1);
            xs.push(x[s0]);
            xs.push(x[s1 - 1]);
            for (c, y) in cols.iter_mut().zip(&sel) {
                let seg = &y[s0..s1];
                let (mut imin, mut imax) = (0usize, 0usize);
                for (i, &v) in seg.iter().enumerate() {
                    if v < seg[imin] {
                        imin = i;
                    }
                    if v > seg[imax] {
                        imax = i;
                    }
                }
                if imin <= imax {
                    c.push(seg[imin]);
                    c.push(seg[imax]);
                } else {
                    c.push(seg[imax]);
                    c.push(seg[imin]);
                }
            }
        }
    }

    let np = xs.len();
    let mut out = Vec::with_capacity(8 + np * 8 + np * 4 * cols.len());
    out.extend_from_slice(&(np as u32).to_le_bytes());
    out.extend_from_slice(&(cols.len() as u32).to_le_bytes());
    for v in &xs {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for c in &cols {
        for v in c {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decimation_keeps_extrema() {
        let n = 100_000;
        let x: Vec<f64> = (0..n).map(|i| i as f64).collect();
        let mut y: Vec<f32> = (0..n).map(|i| (i as f32 * 0.01).sin()).collect();
        y[54321] = 9.0;
        let s = Stored { id: 1, kind: Kind::Tran, x: Arc::new(x), raw: Arc::new(HashMap::new()), names: vec!["a".into()], ys: vec![y] };
        let buf = window(&s, f64::NAN, f64::NAN, 500, &[0]);
        let np = u32::from_le_bytes(buf[0..4].try_into().unwrap()) as usize;
        assert_eq!(np, 1000);
        let base = 8 + np * 8;
        let max = (0..np)
            .map(|i| f32::from_le_bytes(buf[base + i * 4..base + i * 4 + 4].try_into().unwrap()))
            .fold(f32::MIN, f32::max);
        assert_eq!(max, 9.0);
    }
}

pub(crate) fn interp_at(x: &[f64], y: &[f32], x0: f64, logx: bool) -> Option<f64> {
    let n = x.len();
    if n == 0 || x0 < x[0] || x0 > x[n - 1] {
        return None;
    }
    let i = x.partition_point(|&v| v < x0);
    if i == 0 {
        return Some(y[0] as f64);
    }
    let (xa, xb) = (x[i - 1], x[i]);
    let t = if logx && xa > 0.0 && xb > 0.0 && xb != xa {
        (x0.log10() - xa.log10()) / (xb.log10() - xa.log10())
    } else if xb != xa {
        (x0 - xa) / (xb - xa)
    } else {
        0.0
    };
    let (ya, yb) = (y[i - 1] as f64, y[i] as f64);
    if !ya.is_finite() || !yb.is_finite() {
        return None;
    }
    Some(ya + t * (yb - ya))
}

pub fn values_at(s: &Stored, x0: f64) -> Vec<Option<f64>> {
    let logx = s.kind.freq();
    s.ys.iter().map(|y| interp_at(&s.x, y, x0, logx)).collect()
}

pub fn find_level(s: &Stored, i: usize, level: f64, rel: &str, from: f64, forward: bool) -> Option<f64> {
    let y = s.ys.get(i)?;
    let x = &s.x;
    let n = x.len();
    if n < 2 {
        return None;
    }
    let finite = y.iter().copied().filter(|v| v.is_finite());
    let base = match rel {
        "max" => finite.fold(f32::NEG_INFINITY, f32::max) as f64,
        "min" => finite.fold(f32::INFINITY, f32::min) as f64,
        "first" => y[0] as f64,
        _ => 0.0,
    };
    let lvl = base + level;
    let logx = s.kind.freq();
    let cross = |k: usize| -> Option<f64> {
        let (a, b) = (y[k] as f64 - lvl, y[k + 1] as f64 - lvl);
        if !a.is_finite() || !b.is_finite() || a == b || !((a <= 0.0 && b > 0.0) || (a >= 0.0 && b < 0.0)) {
            return None;
        }
        let t = -a / (b - a);
        Some(if logx && x[k] > 0.0 && x[k + 1] > 0.0 {
            10f64.powf(x[k].log10() + t * (x[k + 1].log10() - x[k].log10()))
        } else {
            x[k] + t * (x[k + 1] - x[k])
        })
    };
    let eps = (x[n - 1] - x[0]).abs() * 1e-9;
    if forward {
        let start = x.partition_point(|&v| v <= from).saturating_sub(1);
        (start..n - 1).filter_map(cross).find(|&c| c > from + eps)
    } else {
        let end = x.partition_point(|&v| v < from).min(n - 1);
        (0..end).rev().filter_map(cross).find(|&c| c < from - eps)
    }
}

pub fn extremum(s: &Stored, i: usize, max: bool, x0: f64, x1: f64) -> Option<f64> {
    let y = s.ys.get(i)?;
    let x = &s.x;
    let a = x.partition_point(|&v| v < x0);
    let b = x.partition_point(|&v| v <= x1).min(x.len());
    let mut best: Option<usize> = None;
    for k in a..b {
        if !y[k].is_finite() {
            continue;
        }
        best = match best {
            None => Some(k),
            Some(j) if (max && y[k] > y[j]) || (!max && y[k] < y[j]) => Some(k),
            o => o,
        };
    }
    best.map(|k| x[k])
}
