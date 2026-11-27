use crate::expr::Val;
use crate::sim::{self, Kind, Stored};
use serde::Serialize;
use std::collections::HashMap;
use std::f64::consts::PI;

#[derive(Serialize, Clone, Debug)]
pub struct Fact {
    pub label: String,
    pub value: Option<f64>,
    pub unit: String,
    pub x: Option<f64>,
    pub hint: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Mark {
    pub label: String,
    pub f: f64,
    pub db: f64,
    pub ph: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Interp {
    pub kind: String,
    pub title: String,
    pub lines: Vec<String>,
    pub facts: Vec<Fact>,
    pub sheets: Vec<String>,
    pub notes: Vec<String>,
    pub marks: Vec<Mark>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Locus {
    pub f: Vec<f64>,
    pub db: Vec<f64>,
    pub ph: Vec<f64>,
}

impl Interp {
    fn fact(&mut self, label: &str, value: f64, unit: &str, x: Option<f64>, hint: Option<&str>) {
        self.facts.push(Fact {
            label: label.into(),
            value: value.is_finite().then_some(value),
            unit: unit.into(),
            x,
            hint: hint.map(Into::into),
        });
    }
    fn line(&mut self, s: impl Into<String>) {
        self.lines.push(s.into());
    }
    fn sheet(&mut self, s: &str) {
        if !self.sheets.iter().any(|x| x == s) {
            self.sheets.push(s.into());
        }
    }
}

pub fn base_expr(e: &str) -> String {
    let t = e.trim();
    let low = t.to_ascii_lowercase();
    for f in ["db", "ph", "phase", "mag", "abs", "re", "im", "gd"] {
        let pre = format!("{f}(");
        if low.starts_with(&pre) && low.ends_with(')') {
            let inner = &t[pre.len()..t.len() - 1];
            let mut d = 0i32;
            let mut ok = true;
            for c in inner.chars() {
                if c == '(' {
                    d += 1;
                } else if c == ')' {
                    d -= 1;
                    if d < 0 {
                        ok = false;
                        break;
                    }
                } else if c == ',' && d == 0 {
                    ok = false;
                    break;
                }
            }
            if ok && d == 0 {
                return base_expr(inner);
            }
        }
    }
    t.to_string()
}

fn lerp_x(x0: f64, x1: f64, t: f64, logx: bool) -> f64 {
    if logx && x0 > 0.0 && x1 > 0.0 {
        10f64.powf(x0.log10() + t * (x1.log10() - x0.log10()))
    } else {
        x0 + t * (x1 - x0)
    }
}

fn cross(x: &[f64], y: &[f64], lvl: f64, dir: i8, start: usize, logx: bool) -> Option<f64> {
    for i in start.max(1)..y.len() {
        let (a, b) = (y[i - 1] - lvl, y[i] - lvl);
        if !a.is_finite() || !b.is_finite() {
            continue;
        }
        let up = a < 0.0 && b >= 0.0;
        let dn = a > 0.0 && b <= 0.0;
        if (up && dir >= 0) || (dn && dir <= 0) {
            let t = if a != b { a / (a - b) } else { 0.0 };
            return Some(lerp_x(x[i - 1], x[i], t, logx));
        }
    }
    None
}

fn cross_back(x: &[f64], y: &[f64], lvl: f64, from: usize, logx: bool) -> Option<f64> {
    let mut i = from.min(y.len() - 1);
    while i > 0 {
        let (a, b) = (y[i] - lvl, y[i - 1] - lvl);
        if a.is_finite() && b.is_finite() && ((a >= 0.0 && b < 0.0) || (a <= 0.0 && b > 0.0)) {
            let t = if a != b { a / (a - b) } else { 0.0 };
            return Some(lerp_x(x[i], x[i - 1], t, logx));
        }
        i -= 1;
    }
    None
}

fn at(x: &[f64], y: &[f64], x0: f64, logx: bool) -> f64 {
    let n = x.len();
    if n == 0 {
        return f64::NAN;
    }
    if x0 <= x[0] {
        return y[0];
    }
    if x0 >= x[n - 1] {
        return y[n - 1];
    }
    let i = x.partition_point(|&v| v < x0).clamp(1, n - 1);
    let t = if logx && x[i - 1] > 0.0 {
        (x0.log10() - x[i - 1].log10()) / (x[i].log10() - x[i - 1].log10())
    } else {
        (x0 - x[i - 1]) / (x[i] - x[i - 1])
    };
    y[i - 1] + t * (y[i] - y[i - 1])
}

fn unwrap(p: &mut [f64]) {
    let mut off = 0.0;
    for i in 1..p.len() {
        let d = p[i] + off - p[i - 1];
        if d > 180.0 {
            off -= 360.0;
        } else if d < -180.0 {
            off += 360.0;
        }
        p[i] += off;
    }
}

fn wrap_neg(p: f64) -> f64 {
    let mut v = p % 360.0;
    if v > 0.0 {
        v -= 360.0;
    }
    if v <= -360.0 {
        v += 360.0;
    }
    v
}

pub fn bode(c: &[(f64, f64)]) -> (Vec<f64>, Vec<f64>) {
    let db: Vec<f64> = c.iter().map(|&(r, i)| 20.0 * r.hypot(i).max(1e-30).log10()).collect();
    let mut ph: Vec<f64> = c.iter().map(|&(r, i)| i.atan2(r).to_degrees()).collect();
    unwrap(&mut ph);
    (db, ph)
}

fn slope(f: &[f64], db: &[f64], a: usize, b: usize) -> f64 {
    if b <= a || f[a] <= 0.0 || f[b] <= f[a] {
        return f64::NAN;
    }
    (db[b] - db[a]) / (f[b] / f[a]).log10()
}

fn zeta_from_overshoot(d: f64) -> f64 {
    let l = d.ln();
    -l / (PI * PI + l * l).sqrt()
}

fn overshoot_from_zeta(z: f64) -> f64 {
    if z >= 1.0 {
        0.0
    } else {
        100.0 * (-PI * z / (1.0 - z * z).sqrt()).exp()
    }
}

fn order_name(n: i64) -> String {
    match n {
        1 => "1er ordre".into(),
        n => format!("{n}e ordre"),
    }
}

pub fn ac(f: &[f64], c: &[(f64, f64)], mode: &str) -> Interp {
    let mut r = Interp { kind: "ac".into(), ..Default::default() };
    let n = f.len();
    if n < 8 {
        r.title = "Pas assez de points".into();
        return r;
    }
    let (db, ph) = bode(c);
    let decades = (f[n - 1] / f[0].max(1e-30)).log10();
    let span = (decades / 4.0).min(0.5).max(0.05);
    let b_lo = f.partition_point(|&v| v < f[0] * 10f64.powf(span)).clamp(1, n - 1);
    let a_hi = f.partition_point(|&v| v <= f[n - 1] / 10f64.powf(span)).saturating_sub(1).min(n - 2);
    let s_lo = slope(f, &db, 0, b_lo);
    let s_hi = slope(f, &db, a_hi, n - 1);
    let g0 = db[0];
    let gi = db[n - 1];
    let (mut imax, mut imin) = (0, 0);
    for i in 0..n {
        if db[i] > db[imax] {
            imax = i;
        }
        if db[i] < db[imin] {
            imin = i;
        }
    }
    let dbmax = db[imax];
    let dbmin = db[imin];
    if decades < 1.5 {
        r.notes.push("Plage de fréquences courte (< 1,5 décade) : élargis le balayage AC pour une lecture fiable des pentes.".into());
    }
    let flat = |s: f64| s.abs() < 5.0;
    let fc0 = cross(f, &db, 0.0, -1, 0, true);
    let is_loop = mode == "loop" || (mode == "auto" && g0 >= 30.0 && fc0.is_some() && s_hi < -10.0);
    r.sheet("bode");
    if is_loop {
        open_loop(&mut r, f, c, &db, &ph, s_lo, fc0);
        return r;
    }
    let ph0 = ph[0];
    let inv = (wrap_neg(ph0) + 180.0).abs() < 30.0;
    let lin = |d: f64| 10f64.powf(d / 20.0);
    let idx = |x: f64| f.partition_point(|&v| v < x).min(n - 1);
    let fc_lp = cross(f, &db, g0 - 3.0103, -1, 0, true);
    let lp_min = fc_lp.map(|fc| {
        let i = idx(fc);
        (i..n).fold(i, |b, k| if db[k] < db[b] { k } else { b })
    });
    let fc_hp = cross_back(f, &db, gi - 3.0103, n - 1, true);
    let hp_min = fc_hp.map(|fc| {
        let i = idx(fc);
        (0..=i).fold(i, |b, k| if db[k] < db[b] { k } else { b })
    });
    let is_lp = flat(s_lo) && lp_min.map_or(false, |k| db[k] < g0 - 10.0);
    let is_hp = !is_lp && flat(s_hi) && hp_min.map_or(false, |k| db[k] < gi - 10.0);
    let roll = |a: f64, b: f64| -> f64 {
        let (ia, ib) = (idx(a), idx(b));
        if ib <= ia + 1 {
            return f64::NAN;
        }
        if f[ib] / f[ia] <= 10.0 {
            return slope(f, &db, ia, ib);
        }
        let mut best = f64::NAN;
        for i in ia..ib {
            let j = idx(f[i] * 10.0);
            if j > ib {
                break;
            }
            let v = slope(f, &db, i, j);
            if v.is_finite() && (best.is_nan() || v.abs() > best.abs()) {
                best = v;
            }
        }
        if best.is_finite() { best } else { slope(f, &db, ia, ib) }
    };
    let s_lp = match (fc_lp, lp_min) {
        (Some(fc), Some(k)) if is_lp => {
            let v = roll(2.0 * fc, f[k]);
            if v.is_finite() { v } else { s_hi }
        }
        _ => s_hi,
    };
    let s_hp = match (fc_hp, hp_min) {
        (Some(fc), Some(k)) if is_hp => {
            let v = roll(f[k], fc / 2.0);
            if v.is_finite() { v } else { s_lo }
        }
        _ => s_lo,
    };
    if s_lo >= 10.0 && s_hi <= -10.0 {
        bandpass(&mut r, f, &db, imax, s_lo, s_hi);
    } else if is_lp {
        let s_hi = s_lp;
        let ord = ((-s_hi / 20.0).round() as i64).clamp(1, 8);
        let fc = fc_lp;
        if let Some(k) = lp_min {
            if db[n - 1] > db[k] + 6.0 {
                r.notes.push(format!("Remontée au-delà de {} : fuite haute fréquence (impédance de sortie de l'AOP, capacités parasites), pas un défaut de lecture.", eng(f[k], "Hz")));
            }
        }
        r.kind = "lowpass".into();
        r.title = if g0 > 3.0 {
            format!("Amplificateur à bande limitée (passe-bas, {})", order_name(ord))
        } else {
            format!("Filtre passe-bas, {}", order_name(ord))
        };
        r.sheet(if ord == 1 { "filtre1" } else { "filtre2" });
        r.fact("Gain dans la bande", g0, "dB", Some(f[0]), None);
        r.fact("Gain linéaire", lin(g0), "V/V", None, None);
        if let Some(fc) = fc {
            r.fact("Coupure à −3 dB (fc)", fc, "Hz", Some(fc), Some("là où le gain a perdu 3 dB, soit ×0,707"));
            r.fact("Phase à fc", at(f, &ph, fc, true), "°", Some(fc), None);
            if g0 > 3.0 && ord == 1 {
                r.fact("Produit gain × bande G·fc", lin(g0) * fc, "Hz", None, Some("≈ GBW de l'AOP en non-inverseur"));
                r.line(format!("Bande passante {} pour un gain ×{} : produit gain-bande ≈ {}.", eng(fc, "Hz"), sig(lin(g0)), eng(lin(g0) * fc, "Hz")));
            }
        }
        r.fact("Pente haute fréquence", s_hi, "dB/déc", Some(f[n - 1]), Some("≈ −20 dB/déc par ordre"));
        r.line(format!(
            "Gain de {:.1} dB (×{}){} jusqu'à la coupure, puis chute à {:.0} dB/déc → {}.",
            g0,
            sig(lin(g0)),
            if inv { ", inverseur (phase de départ ±180°)" } else { "" },
            s_hi,
            order_name(ord)
        ));
        if let Some(fc) = fc {
            if ord == 1 {
                let tau = 1.0 / (2.0 * PI * fc);
                r.fact("Constante de temps τ = 1/(2πfc)", tau, "s", None, None);
                r.line(format!("1er ordre : τ = 1/(2π·fc) ≈ {}, la phase à fc vaut −45° par rapport au départ.", eng(tau, "s")));
            }
        }
        if ord == 2 {
            second_order(&mut r, f, &db, &ph, g0, ph0, -90.0);
        } else if dbmax - g0 > 0.5 {
            r.fact("Surtension (pic)", dbmax - g0, "dB", Some(f[imax]), None);
            r.line(format!("Pic de résonance de {:.1} dB à {} : système peu amorti.", dbmax - g0, eng(f[imax], "Hz")));
        }
    } else if is_hp {
        let s_lo = s_hp;
        let ord = ((s_lo / 20.0).round() as i64).clamp(1, 8);
        let fc = fc_hp;
        r.kind = "highpass".into();
        r.title = format!("Filtre passe-haut, {}", order_name(ord));
        r.sheet(if ord == 1 { "filtre1" } else { "filtre2" });
        r.fact("Gain haute fréquence", gi, "dB", Some(f[n - 1]), None);
        r.fact("Gain linéaire", lin(gi), "V/V", None, None);
        if let Some(fc) = fc {
            r.fact("Coupure à −3 dB (fc)", fc, "Hz", Some(fc), Some("en dessous, le signal est atténué"));
            r.fact("Phase à fc", at(f, &ph, fc, true), "°", Some(fc), None);
        }
        r.fact("Pente basse fréquence", s_lo, "dB/déc", Some(f[0]), Some("≈ +20 dB/déc par ordre"));
        r.line(format!("Bloque les basses fréquences (+{:.0} dB/déc → {}), laisse passer au-dessus de fc avec {:.1} dB.", s_lo, order_name(ord), gi));
        if let (Some(fc), 1) = (fc, ord) {
            let tau = 1.0 / (2.0 * PI * fc);
            r.fact("Constante de temps τ = 1/(2πfc)", tau, "s", None, None);
        }
        if ord == 2 {
            let phi = ph[n - 1];
            second_order(&mut r, f, &db, &ph, gi, phi, 90.0);
        }
    } else if flat(s_lo) && flat(s_hi) && dbmin < g0.max(gi) - 10.0 {
        let lvl = g0.max(gi) - 3.0103;
        let fl = cross_back(f, &db, lvl, imin, true);
        let fh = cross(f, &db, lvl, 1, imin, true);
        r.kind = "notch".into();
        r.title = "Filtre coupe-bande (réjecteur)".into();
        r.sheet("passebande");
        r.fact("Fréquence rejetée", f[imin], "Hz", Some(f[imin]), None);
        r.fact("Profondeur", dbmin - g0.max(gi), "dB", Some(f[imin]), None);
        if let (Some(fl), Some(fh)) = (fl, fh) {
            r.fact("Largeur à −3 dB", fh - fl, "Hz", None, None);
            r.fact("Q = f0/largeur", f[imin] / (fh - fl), "", None, None);
        }
        r.line(format!("Élimine {} ({:.1} dB d'atténuation), passe le reste.", eng(f[imin], "Hz"), dbmin - g0.max(gi)));
    } else if flat(s_lo) && flat(s_hi) {
        r.kind = "flat".into();
        r.title = "Réponse plate (amplificateur, pas de coupure dans la plage)".into();
        r.fact("Gain", g0, "dB", Some(f[0]), None);
        r.fact("Gain linéaire", lin(g0), "V/V", None, None);
        r.line(format!("Gain constant de {:.1} dB (×{}){} sur toute la plage.", g0, sig(lin(g0)), if inv { ", inverseur" } else { "" }));
        if dbmax - g0 > 1.0 {
            r.fact("Bosse", dbmax - g0, "dB", Some(f[imax]), None);
        }
        r.notes.push("Aucune coupure visible : élargis la plage AC pour voir les limites de bande.".into());
    } else {
        r.kind = "other".into();
        r.title = "Réponse fréquentielle".into();
        r.fact("Gain en début de plage", g0, "dB", Some(f[0]), None);
        r.fact("Gain en fin de plage", gi, "dB", Some(f[n - 1]), None);
        r.fact("Maximum", dbmax, "dB", Some(f[imax]), None);
        r.fact("Minimum", dbmin, "dB", Some(f[imin]), None);
        r.fact("Pente basse", s_lo, "dB/déc", Some(f[0]), None);
        r.fact("Pente haute", s_hi, "dB/déc", Some(f[n - 1]), None);
        r.line("Forme non reconnue comme un filtre standard : lis les pentes (±20 dB/déc par pôle/zéro) et les extrema.");
    }
    if mode == "auto" && fc0.is_some() && g0 > 0.0 {
        r.notes.push("Si cette courbe est un gain de boucle ouverte, choisis « Boucle ouverte » pour lire les marges de stabilité.".into());
    }
    r
}

fn bandpass(r: &mut Interp, f: &[f64], db: &[f64], imax: usize, s_lo: f64, s_hi: f64) {
    let n = f.len();
    let dbmax = db[imax];
        let f0 = f[imax];
        let lvl = dbmax - 3.0103;
        let fl = cross_back(f, &db, lvl, imax, true);
        let fh = cross(f, &db, lvl, -1, imax, true);
        r.kind = "bandpass".into();
        r.title = "Filtre passe-bande".into();
        r.sheet("passebande");
        r.fact("Fréquence centrale f0", f0, "Hz", Some(f0), None);
        r.fact("Gain au centre", dbmax, "dB", Some(f0), None);
        if let (Some(fl), Some(fh)) = (fl, fh) {
            let bw = fh - fl;
            r.fact("fc basse (−3 dB)", fl, "Hz", Some(fl), None);
            r.fact("fc haute (−3 dB)", fh, "Hz", Some(fh), None);
            r.fact("Bande passante B", bw, "Hz", None, None);
            r.fact("Facteur de qualité Q = f0/B", f0 / bw, "", None, Some("Q grand = filtre sélectif"));
            r.line(format!(
                "Laisse passer autour de {} (gain {:.1} dB), bande de {} → Q ≈ {:.2}{}.",
                eng(f0, "Hz"),
                dbmax,
                eng(bw, "Hz"),
                f0 / bw,
                if f0 / bw > 5.0 { ", très sélectif" } else if f0 / bw < 0.7 { ", large bande" } else { "" }
            ));
            r.fact("Géométrique √(fl·fh)", (fl * fh).sqrt(), "Hz", None, Some("f0 théorique d'un passe-bande symétrique"));
        }
        r.fact("Pente basse", s_lo, "dB/déc", Some(f[0]), None);
        r.fact("Pente haute", s_hi, "dB/déc", Some(f[n - 1]), None);
}

fn second_order(r: &mut Interp, f: &[f64], db: &[f64], ph: &[f64], gref: f64, phref: f64, quad: f64) {
    let f0 = cross(f, ph, phref + quad, 0, 0, true);
    if let Some(f0) = f0 {
        let q = 10f64.powf((at(f, db, f0, true) - gref) / 20.0);
        let z = 1.0 / (2.0 * q);
        r.fact("Fréquence propre f0 (phase ±90°)", f0, "Hz", Some(f0), None);
        r.fact("Facteur de qualité Q", q, "", Some(f0), Some("Q = |H(f0)|/|H(0)|"));
        r.fact("Amortissement ζ = 1/(2Q)", z, "", None, None);
        let kind = if (q - 0.707).abs() < 0.05 {
            "Butterworth (le plus plat)"
        } else if q < 0.58 {
            "très amorti, pas de résonance"
        } else if q < 0.707 {
            "amorti (type Bessel), pas de résonance"
        } else {
            "résonant (surtension avant la coupure)"
        };
        r.line(format!("2e ordre : f0 ≈ {}, Q ≈ {:.2}, ζ ≈ {:.2} → {}.", eng(f0, "Hz"), q, z, kind));
        if q > 0.707 {
            let mr = q / (1.0 - 1.0 / (4.0 * q * q)).sqrt();
            r.fact("Surtension théorique Mr", 20.0 * mr.log10(), "dB", None, None);
        }
        if z < 1.0 {
            r.line(format!("En temporel, un échelon donnerait ≈ {:.0} % de dépassement.", overshoot_from_zeta(z)));
        }
    }
}

fn open_loop(r: &mut Interp, f: &[f64], c: &[(f64, f64)], db: &[f64], ph: &[f64], s_lo: f64, fc0: Option<f64>) {
    let n = f.len();
    r.kind = "loop".into();
    r.title = "Boucle ouverte : stabilité".into();
    r.sheet("boucle");
    r.sheet("black");
    r.sheet("nyquist");
    let g0 = db[0];
    r.fact("Gain statique de boucle", g0, "dB", Some(f[0]), None);
    let integ = s_lo < -12.0;
    if integ {
        r.line(format!("Pente {:.0} dB/déc en basse fréquence → intégrateur dans la boucle : erreur statique nulle à un échelon.", s_lo));
    } else {
        let k = 10f64.powf(g0 / 20.0);
        let eps = 100.0 / (1.0 + k);
        r.fact("Erreur statique (échelon) 1/(1+K)", eps, "%", None, None);
        r.line(format!("K = {} → erreur statique ≈ {:.2} % sur un échelon.", sig(k), eps));
    }
    let pw: Vec<f64> = ph.iter().map(|&p| wrap_neg(p)).collect();
    let mut pm = None;
    if let Some(fc) = fc0 {
        let p = wrap_neg(at(f, ph, fc, true));
        let m = 180.0 + p;
        pm = Some(m);
        r.fact("Fréquence de coupure à 0 dB", fc, "Hz", Some(fc), None);
        r.fact("Marge de phase", m, "°", Some(fc), Some("180° + phase là où |G| = 0 dB"));
        r.marks.push(Mark { label: format!("Mφ = {:.0}°", m), f: fc, db: 0.0, ph: p });
    } else {
        r.notes.push("Le gain ne passe jamais par 0 dB dans la plage : marge de phase non mesurable.".into());
    }
    let mut f180 = None;
    for i in 1..n {
        let (a, b) = (pw[i - 1], pw[i]);
        if (a - b).abs() < 180.0 && a > -180.0 && b <= -180.0 {
            let t = (a + 180.0) / (a - b);
            f180 = Some(lerp_x(f[i - 1], f[i], t, true));
            break;
        }
    }
    if let Some(f1) = f180 {
        let g = at(f, db, f1, true);
        r.fact("Fréquence à −180°", f1, "Hz", Some(f1), None);
        r.fact("Marge de gain", -g, "dB", Some(f1), Some("de combien on peut augmenter le gain avant oscillation"));
        r.marks.push(Mark { label: format!("MG = {:.1} dB", -g), f: f1, db: g, ph: -180.0 });
    } else {
        r.line("La phase ne franchit pas −180° : marge de gain infinie dans la plage.");
    }
    let gm = f180.map(|f1| -at(f, db, f1, true));
    let verdict = match (pm, gm) {
        (Some(m), _) if m <= 0.0 => "INSTABLE en boucle fermée (marge de phase négative).",
        (_, Some(g)) if g <= 0.0 => "INSTABLE en boucle fermée (marge de gain négative).",
        (Some(m), g) if m >= 45.0 && g.map_or(true, |g| g >= 6.0) => "Stable et bien amorti (Mφ ≥ 45°, MG ≥ 6 dB).",
        (Some(m), _) if m >= 30.0 => "Stable, mais dépassement notable (30° ≤ Mφ < 45°).",
        (Some(_), _) => "Stable mais faiblement amorti, proche de l'oscillation (Mφ < 30°).",
        _ => "Stabilité non déterminée dans cette plage.",
    };
    r.line(verdict);
    if let Some(m) = pm.filter(|m| *m > 0.0 && *m < 75.0) {
        let z = m / 100.0;
        r.fact("ζ boucle fermée ≈ Mφ/100", z, "", None, Some("approximation 2e ordre"));
        r.line(format!("Approximation 2e ordre : ζ ≈ {:.2} → dépassement ≈ {:.0} % en boucle fermée.", z, overshoot_from_zeta(z)));
    }
    let t: Vec<(f64, f64)> = c
        .iter()
        .map(|&(a, b)| {
            let (dr, di) = (1.0 + a, b);
            let d = dr * dr + di * di;
            ((a * dr + b * di) / d, (b * dr - a * di) / d)
        })
        .collect();
    let (tdb, _) = bode(&t);
    let mut it = 0;
    for i in 0..n {
        if tdb[i] > tdb[it] {
            it = i;
        }
    }
    let mr = tdb[it] - tdb[0];
    r.fact("Résonance en boucle fermée (Nichols)", mr, "dB", Some(f[it]), Some("max de |G/(1+G)| relatif au gain BF"));
    if let Some(bw) = cross(f, &tdb, tdb[0] - 3.0103, -1, 0, true) {
        r.fact("Bande passante en boucle fermée", bw, "Hz", Some(bw), None);
    }
    if mr > 2.3 {
        r.line(format!("Pic de {:.1} dB en boucle fermée à {} : la boucle « sonne ».", mr, eng(f[it], "Hz")));
    }
}

pub fn tran(t: &[f64], y: &[f64], u: &str) -> Interp {
    let r = tran_once(t, y, u);
    if r.kind != "other" {
        return r;
    }
    for q in [0.49, 0.24] {
        let end = t[0] + q * (t[t.len() - 1] - t[0]);
        let k = t.partition_point(|&v| v <= end);
        if k < 16 {
            break;
        }
        let mut p = tran_once(&t[..k], &y[..k], u);
        if p.kind == "step" {
            p.notes.insert(0, format!("Analyse du premier front uniquement (jusqu'à {}), le signal change ensuite de sens.", eng(end, "s")));
            return p;
        }
    }
    r
}

fn tran_once(t: &[f64], y: &[f64], u: &str) -> Interp {
    let mut r = Interp { kind: "tran".into(), ..Default::default() };
    let n = t.len();
    if n < 8 {
        r.title = "Pas assez de points".into();
        return r;
    }
    let (t0, t1) = (t[0], t[n - 1]);
    let span = t1 - t0;
    let (mut ymin, mut ymax) = (f64::INFINITY, f64::NEG_INFINITY);
    for &v in y {
        ymin = ymin.min(v);
        ymax = ymax.max(v);
    }
    let pp = ymax - ymin;
    if !(pp > 1e-12 * ymax.abs().max(1e-9)) {
        r.kind = "const".into();
        r.title = "Signal constant".into();
        r.fact("Valeur", y[0], u, None, None);
        return r;
    }
    let mean_over = |a: f64, b: f64| -> f64 {
        let mut s = 0.0;
        let mut w = 0.0;
        for i in 1..n {
            if t[i] <= a || t[i - 1] >= b {
                continue;
            }
            let dt = t[i] - t[i - 1];
            s += 0.5 * (y[i] + y[i - 1]) * dt;
            w += dt;
        }
        if w > 0.0 {
            s / w
        } else {
            f64::NAN
        }
    };
    let rms_over = |a: f64, b: f64| -> f64 {
        let mut s = 0.0;
        let mut w = 0.0;
        for i in 1..n {
            if t[i] <= a || t[i - 1] >= b {
                continue;
            }
            let dt = t[i] - t[i - 1];
            s += 0.5 * (y[i] * y[i] + y[i - 1] * y[i - 1]) * dt;
            w += dt;
        }
        (s / w.max(1e-300)).sqrt()
    };
    let mid = t0 + 0.5 * span;
    let i_mid = t.partition_point(|&v| v < mid);
    let (mut st, mut sy, mut stt, mut sty, mut cn) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for i in i_mid..n {
        let u = t[i] - mid;
        st += u;
        sy += y[i];
        stt += u * u;
        sty += u * y[i];
        cn += 1.0;
    }
    let den = cn * stt - st * st;
    let bt = if den.abs() > 0.0 { (cn * sty - st * sy) / den } else { 0.0 };
    let at0 = (sy - bt * st) / cn.max(1.0);
    let res: Vec<f64> = (0..n).map(|i| y[i] - (at0 + bt * (t[i] - mid))).collect();
    let q3 = t.partition_point(|&v| v < t0 + 0.75 * span);
    let ppr = |a: usize, b: usize| {
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for &v in &res[a..b] {
            lo = lo.min(v);
            hi = hi.max(v);
        }
        hi - lo
    };
    let rpp = ppr(i_mid, n);
    let stationary = {
        let (p3, p4) = (ppr(i_mid, q3.max(i_mid + 1)), ppr(q3.min(n - 1), n));
        p3 > 0.0 && p4 / p3 > 0.85 && p4 / p3 < 1.18
    };
    let hyst = 0.1 * rpp;
    let mut rising = Vec::new();
    let mut falling = Vec::new();
    let mut state = 0i8;
    for i in i_mid.max(1)..n {
        if res[i] > hyst && state <= 0 {
            if state == -1 {
                if let Some(x) = cross_back(t, &res, 0.0, i, false) {
                    rising.push(x);
                }
            }
            state = 1;
        } else if res[i] < -hyst && state >= 0 {
            if state == 1 {
                if let Some(x) = cross_back(t, &res, 0.0, i, false) {
                    falling.push(x);
                }
            }
            state = -1;
        }
    }
    let edges = if rising.len() >= 2 || falling.len() < 2 { &rising } else { &falling };
    let per_pp: Vec<f64> = edges
        .windows(2)
        .map(|w| {
            let (a, b) = (t.partition_point(|&v| v < w[0]), t.partition_point(|&v| v < w[1]));
            if b > a + 1 { ppr(a, b) } else { 0.0 }
        })
        .collect();
    let steady = if per_pp.len() >= 2 {
        let (f, l) = (per_pp[0], per_pp[per_pp.len() - 1]);
        f > 0.0 && l / f > 0.85 && l / f < 1.18
    } else {
        stationary
    };
    let periodic = rpp > 0.02 * pp && edges.len() >= 2 && steady;
    if periodic {
        let mut per: Vec<f64> = edges.windows(2).map(|w| w[1] - w[0]).filter(|d| *d > 0.0).collect();
        per.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let med = per[per.len() / 2];
        let avg = (edges[edges.len() - 1] - edges[0]) / (edges.len() - 1) as f64;
        let tp0 = if (avg - med).abs() < 0.1 * med { avg } else { med };
        let tp = crate::dsp::coherent(t, y, mid, t1).map(|c| 1.0 / c.f1).filter(|v| (v - tp0).abs() < 0.05 * tp0).unwrap_or(tp0);
        let k = ((t1 - mid) / tp).floor().max(1.0);
        let a = t1 - k * tp;
        let drift = if t1 - 2.0 * tp >= t0 { (mean_over(t1 - tp, t1) - mean_over(t1 - 2.0 * tp, t1 - tp)) / tp } else { 0.0 };
        let ia = t.partition_point(|&v| v < a).max(1);
        let yd = |i: usize| y[i] - drift * (t[i] - t1);
        let (mut hmin, mut hmax) = (f64::INFINITY, f64::NEG_INFINITY);
        for i in ia..n {
            hmin = hmin.min(yd(i));
            hmax = hmax.max(yd(i));
        }
        let hpp = hmax - hmin;
        let dc = mean_over(a, t1);
        let rms = rms_over(a, t1);
        let ac_rms = (rms * rms - dc * dc).max(0.0).sqrt();
        let amp = hpp / 2.0;
        let crest = if ac_rms > 0.0 { amp / ac_rms } else { f64::NAN };
        let mut top = 0usize;
        let mut topu = 0usize;
        let mut botu = 0usize;
        let mut cnt = 0usize;
        let mut above = 0.0;
        let mut tot = 0.0;
        for i in ia..n {
            let v = yd(i);
            cnt += 1;
            if v >= hmax - 0.01 * hpp {
                topu += 1;
            }
            if v <= hmin + 0.01 * hpp {
                botu += 1;
            }
            if v >= hmax - 0.01 * hpp || v <= hmin + 0.01 * hpp {
                top += 1;
            }
            let dt = t[i] - t[i - 1];
            tot += dt;
            if v > dc {
                above += dt;
            }
        }
        let flat_frac = top as f64 / cnt.max(1) as f64;
        r.kind = "periodic".into();
        r.sheet("periodique");
        let (fu, fb) = (topu as f64 / cnt.max(1) as f64, botu as f64 / cnt.max(1) as f64);
        let one_sided = (fb > 0.3 && fu < 0.1) || (fu > 0.3 && fb < 0.1);
        let ripple = dc.abs() > 3.0 * amp;
        let shape = if ripple {
            r.sheet("redressement");
            "continu avec ondulation"
        } else if crest < 1.15 {
            "créneau (carré / PWM)"
        } else if one_sided {
            r.sheet("redressement");
            "unipolaire (alternances coupées, ex. redressement)"
        } else if crest < 1.36 && flat_frac > 0.12 {
            r.sheet("ecretage");
            "sinus écrêté (saturation)"
        } else if crest < 1.5 {
            "sinusoïdal"
        } else if crest < 1.85 {
            "triangulaire"
        } else {
            "impulsionnel"
        };
        r.title = format!("Signal périodique {shape}");
        r.fact("Période T", tp, "s", None, None);
        r.fact("Fréquence f = 1/T", 1.0 / tp, "Hz", None, None);
        r.fact("Crête à crête", hpp, u, None, None);
        r.fact("Amplitude (crête)", amp, u, None, None);
        r.fact("Valeur moyenne (DC)", dc, u, None, None);
        r.fact("Valeur efficace totale", rms, u, None, None);
        r.fact("Efficace de l'ondulation (AC)", ac_rms, u, None, Some("pour un sinus : crête/√2"));
        r.fact("Facteur de crête crête/eff AC", crest, "", None, Some("sinus 1,41 · carré 1 · triangle 1,73"));
        if shape.starts_with("créneau") {
            r.fact("Rapport cyclique", 100.0 * above / tot.max(1e-300), "%", None, None);
        }
        if !ripple {
            r.line(format!("Signal {shape} de {} ({}), {} crête à crête autour de {}.", eng(1.0 / tp, "Hz"), eng(tp, "s"), eng(hpp, u), eng(dc, u)));
        }
        if ripple {
            r.fact("Taux d'ondulation Δpp/DC", 100.0 * hpp / dc.abs(), "%", None, None);
            r.line(format!("Tension continue de {} avec une ondulation de {} crête à crête ({:.1} %) à {} : typique d'un redressement filtré par condensateur.", eng(dc, u), eng(hpp, u), 100.0 * hpp / dc.abs(), eng(1.0 / tp, "Hz")));
        }
        if one_sided && !ripple && !shape.starts_with("créneau") {
            r.line(format!("Le signal reste collé à {} une partie de la période : une diode (ou un interrupteur) bloque une alternance.", eng(if fb > fu { hmin } else { hmax }, u)));
        }
        if shape.starts_with("sinus écrêté") {
            r.line(format!("Sommets plats à {} et {} : l'étage sature (rails d'alimentation ou limite de sortie).", eng(hmax, u), eng(hmin, u)));
        }
        let first = mean_over(t0, t0 + tp.min(span / 2.0));
        if (first - dc).abs() > 0.1 * hpp {
            r.notes.push("La valeur moyenne dérive au début : il y a un régime transitoire avant le régime établi (analyse faite sur la 2e moitié).".into());
        }
        return r;
    }
    let tail = (0.02 * span).max(t[n - 1] - t[n - 2]);
    let yf = mean_over(t1 - tail, t1);
    let y0 = y[0];
    let d = yf - y0;
    if d.abs() >= 0.3 * pp {
        let mut ext: Vec<f64> = Vec::new();
        let mut last = y[0];
        let mut dir = 0i8;
        let tol = 0.005 * d.abs();
        for &v in &y[1..] {
            let nd = if v > last + tol { 1 } else if v < last - tol { -1 } else { 0 };
            if nd != 0 {
                if dir != 0 && nd != dir {
                    ext.push(last);
                }
                dir = nd;
                last = v;
            } else if (dir > 0 && v > last) || (dir < 0 && v < last) {
                last = v;
            }
        }
        let mut extrapolated = false;
        let (yf, d) = if ext.len() >= 3 {
            let (e1, e2, e3) = (ext[0], ext[1], ext[2]);
            let den = e1 + e3 - 2.0 * e2;
            let ys = if den.abs() > 1e-15 { (e1 * e3 - e2 * e2) / den } else { f64::NAN };
            let ok = ys.is_finite() && ((ys - y0) / d) > 0.5 && ((ys - y0) / d) < 1.5 && ((ys - yf) / d).abs() > 0.01;
            if ok {
                extrapolated = true;
                (ys, ys - y0)
            } else {
                (yf, d)
            }
        } else {
            (yf, d)
        };
        let z: Vec<f64> = y.iter().map(|&v| (v - y0) / d).collect();
        r.kind = "step".into();
        r.sheet("indicielle");
        let t10 = cross(t, &z, 0.1, 1, 0, false);
        let t90 = cross(t, &z, 0.9, 1, 0, false);
        let t63 = cross(t, &z, 0.632, 1, 0, false);
        let i_on = z.iter().position(|&v| v > 0.01).unwrap_or(0);
        let ts = t[i_on.saturating_sub(1)];
        let mut ip = 0;
        for i in 0..n {
            if z[i] > z[ip] {
                ip = i;
            }
        }
        let over = (z[ip] - 1.0) * 100.0;
        let mut i5 = 0;
        for i in (0..n).rev() {
            if (z[i] - 1.0).abs() > 0.05 {
                i5 = (i + 1).min(n - 1);
                break;
            }
        }
        let tr5 = t[i5] - ts;
        let prev = mean_over(t1 - 6.0 * tail, t1 - 3.0 * tail);
        if extrapolated {
            r.notes.push("Valeur finale pas encore atteinte : estimée à partir de trois extrema successifs (extrapolation d'Aitken).".into());
        } else if ((prev - mean_over(t1 - tail, t1)) / d).abs() > 0.02 {
            r.notes.push("La sortie bouge encore en fin de simulation : allonge la durée pour une valeur finale fiable.".into());
        }
        r.fact("Valeur initiale", y0, u, Some(t0), None);
        r.fact("Valeur finale", yf, u, Some(t1), None);
        r.fact("Variation Δ", d, u, None, None);
        r.fact("Début de la réponse", ts, "s", Some(ts), None);
        if let (Some(a), Some(b)) = (t10, t90) {
            r.fact("Temps de montée 10–90 %", b - a, "s", Some(a), None);
        }
        if !extrapolated {
            r.fact("Temps de réponse à 5 %", tr5, "s", Some(t[i5]), Some("dernière sortie de la bande ±5 %"));
        }
        if over > 1.0 {
            let zeta = zeta_from_overshoot(over / 100.0);
            let tpk = t[ip] - ts;
            let wd = PI / tpk;
            let wn = wd / (1.0 - zeta * zeta).sqrt();
            r.sheet("indicielle2");
            r.title = "Réponse indicielle, 2e ordre sous-amorti".into();
            r.fact("Dépassement D", over, "%", Some(t[ip]), None);
            r.fact("Instant du pic tp", tpk, "s", Some(t[ip]), None);
            r.fact("Amortissement ζ", zeta, "", None, Some("ζ = −ln D / √(π² + ln² D)"));
            r.fact("Pulsation propre ωn", wn, "rad/s", None, None);
            r.fact("Fréquence propre f0 = ωn/2π", wn / (2.0 * PI), "Hz", None, None);
            r.fact("Pseudo-période Td = 2π/ωd", 2.0 * PI / wd, "s", None, None);
            r.fact("Facteur de qualité Q = 1/(2ζ)", 1.0 / (2.0 * zeta), "", None, None);
            let tr5 = if extrapolated {
                let e = 3.0 / (zeta * wn);
                r.fact("Temps de réponse à 5 % ≈ 3/(ζωn)", e, "s", None, Some("estimé : la simulation s'arrête avant"));
                e
            } else {
                tr5
            };
            r.line(format!(
                "Dépassement de {:.1} % → ζ ≈ {:.2}, f0 ≈ {} ; temps de réponse à 5 % ≈ {}.",
                over,
                zeta,
                eng(wn / (2.0 * PI), "Hz"),
                eng(tr5, "s")
            ));
            r.line(
                if zeta < 0.3 {
                    "Très oscillant : augmente l'amortissement (marge de phase, résistance série…)."
                } else if zeta < 0.6 {
                    "Compromis rapidité / dépassement classique."
                } else {
                    "Faible dépassement, proche de l'optimum ζ ≈ 0,7."
                },
            );
        } else if let Some(t63) = t63 {
            let tau = t63 - ts;
            let ratio = match (t10, t90) {
                (Some(a), Some(b)) => (b - a) / tau,
                _ => f64::NAN,
            };
            if (ratio - 2.197).abs() < 0.55 {
                r.sheet("indicielle1");
                r.title = "Réponse indicielle, 1er ordre".into();
                r.fact("Constante de temps τ (63 %)", tau, "s", Some(t63), Some("à t = τ la sortie a fait 63 % du chemin"));
                r.fact("fc équivalente 1/(2πτ)", 1.0 / (2.0 * PI * tau), "Hz", None, None);
                r.line(format!("Montée exponentielle sans dépassement : τ ≈ {}, régime établi à 5 % en ≈ 3τ = {}.", eng(tau, "s"), eng(3.0 * tau, "s")));
            } else {
                r.sheet("indicielle2");
                r.title = "Réponse indicielle apériodique (ordre ≥ 2, ζ ≥ 1)".into();
                r.fact("Temps à 63 %", tau, "s", Some(t63), None);
                r.line(format!("Pas de dépassement mais démarrage en S (tangente nulle à l'origine) : ordre ≥ 2 amorti. Temps de réponse à 5 % ≈ {}.", eng(tr5, "s")));
            }
        } else {
            r.title = "Réponse indicielle".into();
        }
        return r;
    }
    r.kind = "other".into();
    r.title = "Signal transitoire".into();
    r.fact("Minimum", ymin, u, None, None);
    r.fact("Maximum", ymax, u, None, None);
    r.fact("Crête à crête", pp, u, None, None);
    r.fact("Moyenne", mean_over(t0, t1), u, None, None);
    r.fact("Efficace", rms_over(t0, t1), u, None, None);
    r.fact("Valeur finale", yf, u, Some(t1), None);
    r.line("Ni échelon ni signal périodique établi : mesures générales uniquement.");
    r
}

pub fn noise(x: &[f64], y: &[f64], u: &str) -> Interp {
    let mut r = Interp { kind: "noise".into(), ..Default::default() };
    let n = x.len();
    if n < 5 {
        r.title = "Pas assez de points".into();
        return r;
    }
    r.sheet("bruit");
    let u = u.trim_end_matches("/√Hz");
    let du = format!("{u}/√Hz");
    let mut tot = 0.0;
    for i in 1..n {
        tot += 0.5 * (y[i] * y[i] + y[i - 1] * y[i - 1]) * (x[i] - x[i - 1]);
    }
    let lg = |v: f64| v.max(1e-300).log10();
    let slope = |i: usize, j: usize| if x[j] > x[i] && x[i] > 0.0 { (lg(y[j]) - lg(y[i])) / (lg(x[j]) - lg(x[i])) } else { 0.0 };
    let dec1 = (0..n).find(|&i| x[i] >= x[0].max(1e-30) * 10.0).unwrap_or(n / 5).max(1);
    let s_lo = slope(0, dec1);
    let flicker = s_lo < -0.3;
    let floor = if flicker {
        let mut flat: Vec<f64> = (1..n - 1).filter(|&i| slope(i - 1, i + 1).abs() < 0.15).map(|i| y[i]).collect();
        flat.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        if flat.is_empty() { y[n / 2] } else { flat[flat.len() / 2] }
    } else {
        y[0]
    };
    let lo = y[0];
    let hi = y[n - 1];
    let (imax, ymax) = y.iter().enumerate().fold((0, 0.0f64), |a, (i, &v)| if v > a.1 { (i, v) } else { a });
    r.fact("Densité à f min", lo, &du, Some(x[0]), None);
    r.fact("Densité à f max", hi, &du, Some(x[n - 1]), None);
    r.fact("Plancher (bruit blanc)", floor, &du, None, None);
    r.fact("Bruit intégré (RMS)", tot.sqrt(), u, None, Some("√∫ e² df sur toute la plage"));
    if flicker {
        if let Some(fc) = (0..n).find(|&i| y[i] < floor * 1.414).map(|i| x[i]) {
            r.fact("Coin 1/f", fc, "Hz", Some(fc), Some("densité = √2 × plancher"));
        }
    }
    if let Some(fh) = (0..n).find(|&i| x[i] > x[dec1.min(n - 1)] && y[i] < floor / 1.414).map(|i| x[i]) {
        if !flicker || y[n - 1] < floor * 0.5 {
            r.fact("Coupure du bruit (−3 dB)", fh, "Hz", Some(fh), None);
        }
    }
    let flat = y.iter().filter(|&&v| v < floor * 1.41 && v > floor / 1.41).count() as f64 / n as f64;
    if ymax > floor * 2.0 && imax > n / 10 && imax < n - n / 10 {
        r.title = "Bruit avec pic (gain qui résonne)".into();
        r.fact("Pic", ymax, &du, Some(x[imax]), None);
        r.lines.push(format!("Un pic de densité à {} trahit une résonance ou une marge de phase faible : le bruit est amplifié là où le gain monte.", eng(x[imax], "Hz")));
    } else if hi < floor * 0.5 {
        r.title = "Bruit blanc filtré en haute fréquence".into();
        r.lines.push("La densité chute en haute fréquence : la bande passante limite le bruit intégré. Réduire la bande utile réduit le RMS en √B.".into());
    } else if flicker {
        r.title = "Bruit en 1/f puis blanc".into();
        r.lines.push("La densité monte en basse fréquence (bruit de scintillement 1/f) puis se stabilise sur le plancher blanc.".into());
    } else if flat > 0.7 {
        r.title = "Bruit blanc".into();
        r.lines.push("Densité quasi constante : le RMS croît comme √(bande).".into());
    } else {
        r.title = "Spectre de bruit".into();
    }
    r.lines.push(format!("Bruit intégré sur {} → {} : {} RMS, soit environ {} crête-crête (×6,6).", eng(x[0], "Hz"), eng(x[n - 1], "Hz"), eng(tot.sqrt(), u), eng(6.6 * tot.sqrt(), u)));
    r
}

pub fn dc(x: &[f64], y: &[f64], u: &str, xu: &str) -> Interp {
    let mut r = Interp { kind: "dc".into(), ..Default::default() };
    let n = x.len();
    if n < 5 {
        r.title = "Pas assez de points".into();
        return r;
    }
    r.sheet("dc");
    let mut sl = vec![0.0; n];
    for i in 0..n {
        let (a, b) = (i.saturating_sub(1), (i + 1).min(n - 1));
        sl[i] = if x[b] != x[a] { (y[b] - y[a]) / (x[b] - x[a]) } else { 0.0 };
    }
    let (mut ymin, mut ymax) = (f64::INFINITY, f64::NEG_INFINITY);
    for &v in y {
        ymin = ymin.min(v);
        ymax = ymax.max(v);
    }
    let mut im = 0;
    for i in 0..n {
        if sl[i].abs() > sl[im].abs() {
            im = i;
        }
    }
    let smax = sl[im];
    let su = if u == xu { "V/V".to_string() } else if u == "A" && xu == "V" { "S".to_string() } else if u == "V" && xu == "A" { "Ω".to_string() } else { format!("{u}/{xu}") };
    let edge = (n / 20).max(2);
    let s_lo = sl[..edge].iter().map(|v| v.abs()).sum::<f64>() / edge as f64;
    let s_hi = sl[n - edge..].iter().map(|v| v.abs()).sum::<f64>() / edge as f64;
    let mono_up = y.windows(2).all(|w| w[1] >= w[0] - 1e-12 * ymax.abs().max(1e-12));
    let smin_abs = sl.iter().map(|v| v.abs()).fold(f64::INFINITY, f64::min);
    r.fact("Début du balayage", x[0], xu, Some(x[0]), None);
    r.fact("Fin du balayage", x[n - 1], xu, Some(x[n - 1]), None);
    r.fact("Minimum", ymin, u, None, None);
    r.fact("Maximum", ymax, u, None, None);
    let pp = ymax - ymin;
    if smax.abs() > 0.0 && smin_abs / smax.abs() > 0.9 {
        r.title = "Caractéristique linéaire".into();
        r.fact("Pente", smax, &su, None, None);
        if u == "A" && xu == "V" {
            r.fact("Résistance équivalente 1/pente", 1.0 / smax, "Ω", None, None);
            r.line(format!("Droite : I = V/R avec R ≈ {}.", eng(1.0 / smax, "Ω")));
        } else {
            r.line(format!("Droite de pente {} : comportement linéaire sur toute la plage.", eng(smax, &su)));
        }
        return r;
    }
    if mono_up && y[0].abs() < 0.02 * pp && s_hi > 20.0 * s_lo.max(1e-300) && u == "A" {
        r.kind = "dc-exp".into();
        r.title = "Caractéristique exponentielle (jonction PN)".into();
        r.sheet("diode");
        for (lvl, lbl) in [(1e-3, "Tension à 1 mA"), (10e-3, "Tension à 10 mA")] {
            if lvl < ymax {
                if let Some(v) = cross(x, y, lvl, 1, 0, false) {
                    r.fact(lbl, v, xu, Some(v), None);
                }
            }
        }
        let rd = 1.0 / sl[n - 1];
        r.fact("Résistance dynamique en fin de plage", rd, "Ω", Some(x[n - 1]), Some("rd = dV/dI ≈ n·VT/I"));
        let i1 = n * 3 / 4;
        let i2 = n - 1;
        if y[i1] > 0.0 && y[i2] > y[i1] {
            let dec = (x[i2] - x[i1]) / (y[i2] / y[i1]).log10();
            r.fact("Pente logarithmique", dec * 1e3, "mV/déc", None, Some("≈ 60 mV/décade × n à 25 °C"));
            r.fact("Facteur d'idéalité n ≈ pente/59,5 mV", dec / 0.0595, "", None, Some("ignore la résistance série, surestime n à fort courant"));
        }
        let thr = cross(x, y, 0.01 * ymax, 1, 0, false);
        if let Some(t) = thr {
            r.line(format!("Le courant reste quasi nul puis explose au-delà de ≈ {} : c'est le seuil de conduction.", eng(t, xu)));
        }
        r.line(format!("En fin de plage, rd ≈ {} : la diode se comporte comme une source de tension avec une petite résistance série.", eng(rd, "Ω")));
        return r;
    }
    let mid = 0.5 * (ymin + ymax);
    let thr = cross(x, y, mid, 0, 0, false);
    let mut a = im;
    while a > 0 && sl[a - 1].abs() >= 0.5 * smax.abs() {
        a -= 1;
    }
    let mut b = im;
    while b + 1 < n && sl[b + 1].abs() >= 0.5 * smax.abs() {
        b += 1;
    }
    let sat = s_lo < 0.05 * smax.abs() && s_hi < 0.05 * smax.abs();
    if sat {
        r.kind = "dc-sat".into();
        let comp = smax.abs() > 1e3 && u == xu;
        r.title = if comp { "Transfert de comparateur / bascule".into() } else { "Transfert avec saturation".into() };
        r.sheet("ecretage");
        r.fact("Niveau bas", y[0].min(y[n - 1]), u, None, None);
        r.fact("Niveau haut", y[0].max(y[n - 1]), u, None, None);
        r.fact("Gain dans la zone linéaire", smax, &su, Some(x[im]), None);
        r.fact("Zone linéaire de", x[a], xu, Some(x[a]), Some("pente ≥ 50 % du max"));
        r.fact("Zone linéaire à", x[b], xu, Some(x[b]), None);
        if let Some(t) = thr {
            r.fact("Seuil (sortie à mi-course)", t, xu, Some(t), None);
        }
        r.line(format!(
            "Linéaire entre {} et {} avec un gain de {}, puis la sortie sature à {} et {}.",
            eng(x[a], xu),
            eng(x[b], xu),
            eng(smax, &su),
            eng(ymin, u),
            eng(ymax, u)
        ));
        if smax < 0.0 && u == xu {
            r.line("Pente négative : étage inverseur.".to_string());
        }
        return r;
    }
    if s_hi < 0.1 * smax.abs() && s_lo > 5.0 * s_hi && u == "A" && mono_up {
        r.kind = "dc-knee".into();
        r.title = "Caractéristique à coude (zone ohmique puis source de courant)".into();
        r.sheet("transistor");
        r.fact("Pente initiale", sl[1], &su, Some(x[1]), None);
        if sl[1] != 0.0 {
            r.fact("Résistance à l'origine", 1.0 / sl[1], "Ω", None, Some("Rce(sat) ou Rds(on)"));
        }
        let ylast = y[n - 1];
        let se = sl[n - 1];
        let knee = (0..n).find(|&i| y[i] >= 0.95 * (ylast + se * (x[i] - x[n - 1])));
        if let Some(k) = knee {
            r.fact("Coude (95 % de la droite active)", x[k], xu, Some(x[k]), Some("limite saturation / zone active"));
        }
        r.fact("Courant en fin de plage", ylast, u, Some(x[n - 1]), None);
        if s_hi > 0.0 {
            let ro = 1.0 / sl[n - 1].abs().max(1e-300);
            r.fact("Résistance de sortie ro", ro, "Ω", Some(x[n - 1]), Some("effet Early : ro ≈ VA/Ic"));
            let va = ylast / sl[n - 1] - x[n - 1];
            if va.is_finite() && va > 0.0 {
                r.fact("Tension d'Early VA (extrapolée)", va, xu, None, None);
            }
        }
        r.line("Le courant monte d'abord comme une résistance (saturation / zone ohmique), puis se stabilise : le composant se comporte en source de courant (zone active / saturation MOSFET).".to_string());
        return r;
    }
    r.title = "Caractéristique non linéaire".into();
    r.fact("Pente max", smax, &su, Some(x[im]), None);
    if let Some(t) = thr {
        r.fact("Passage à mi-course", t, xu, Some(t), None);
    }
    r.line(format!("Pente maximale {} à {}.", eng(smax, &su), eng(x[im], xu)));
    r
}

fn sig(v: f64) -> String {
    eng(v, "")
}

fn fr(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut o = String::with_capacity(s.len());
    for i in 0..c.len() {
        if c[i] == '.' && i > 0 && i + 1 < c.len() && c[i - 1].is_ascii_digit() && c[i + 1].is_ascii_digit() {
            o.push(',');
        } else {
            o.push(c[i]);
        }
    }
    o.replace("-0,0 ", "0,0 ").replace("(-0,0", "(0,0").replace(" -0,0", " 0,0")
}

fn eng(v: f64, unit: &str) -> String {
    if !v.is_finite() {
        return "—".into();
    }
    if v == 0.0 {
        return format!("0 {unit}").trim().to_string();
    }
    let p = [(1e12, "T"), (1e9, "G"), (1e6, "M"), (1e3, "k"), (1.0, ""), (1e-3, "m"), (1e-6, "µ"), (1e-9, "n"), (1e-12, "p"), (1e-15, "f")];
    let a = v.abs();
    for (s, pre) in p {
        if a >= s * 0.9995 {
            let x = v / s;
            let txt = if x.abs() >= 100.0 { format!("{x:.0}") } else if x.abs() >= 10.0 { format!("{x:.1}") } else { format!("{x:.2}") };
            return format!("{} {pre}{unit}", txt.replace('.', ",")).trim().to_string();
        }
    }
    format!("{v:.3e} {unit}")
}

pub fn interpret(s: &Stored, expr: &str, refs: &HashMap<String, String>, mode: &str, unit: &str) -> Result<Interp, String> {
    interpret_series(s, expr, refs, mode, unit, None)
}

pub fn interpret_series(s: &Stored, expr: &str, refs: &HashMap<String, String>, mode: &str, unit: &str, series: Option<usize>) -> Result<Interp, String> {
    let (unit, xunit) = match unit.split_once('|') {
        Some((a, b)) => (a, b),
        None => (unit, "V"),
    };
    let inner = base_expr(expr);
    let pre = match series {
        Some(i) if !s.kind.freq() && i < s.ys.len() => Some(Val::R(s.ys[i].iter().map(|&v| v as f64).collect())),
        _ => None,
    };
    let v = match pre {
        Some(v) => v,
        None => sim::eval_one(s, &inner, refs)?,
    };
    let mut out = match (s.kind, v) {
        (Kind::Ac, Val::C(c)) => ac(&s.x, &c, mode),
        (Kind::Ac, Val::R(r)) => {
            let c: Vec<(f64, f64)> = r.iter().map(|&a| (a, 0.0)).collect();
            let mut i = ac(&s.x, &c, mode);
            i.notes.push("Expression réelle : la phase est ignorée (donne un rapport complexe comme V(out)/V(in)).".into());
            i
        }
        (Kind::Tran, Val::R(r)) => tran(&s.x, &r, unit),
        (Kind::Dc, Val::R(r)) => dc(&s.x, &r, unit, xunit),
        (Kind::Noise, Val::R(r)) => noise(&s.x, &r, unit),
        (Kind::Noise, Val::C(c)) => noise(&s.x, &c.iter().map(|&(a, b)| (a * a + b * b).sqrt()).collect::<Vec<_>>(), unit),
        (_, Val::S(_)) => return Err("l'expression donne un scalaire, pas une courbe".into()),
        (Kind::Tran, Val::C(_)) | (Kind::Dc, Val::C(_)) => return Err("complexe en transitoire".into()),
        (Kind::Op, _) => return Err("rien à interpréter pour un point de fonctionnement".into()),
    };
    out.title = fr(&out.title);
    out.lines = out.lines.iter().map(|l| fr(l)).collect();
    out.notes = out.notes.iter().map(|l| fr(l)).collect();
    Ok(out)
}

pub fn locus(s: &Stored, expr: &str, refs: &HashMap<String, String>) -> Result<Locus, String> {
    if s.kind != Kind::Ac {
        return Err("Black/Nichols/Nyquist demandent une analyse AC".into());
    }
    let inner = base_expr(expr);
    let c = match sim::eval_one(s, &inner, refs)? {
        Val::C(c) => c,
        Val::R(r) => r.into_iter().map(|a| (a, 0.0)).collect(),
        Val::S(_) => return Err("scalaire".into()),
    };
    let (db, ph) = bode(&c);
    let step = (c.len() / 4000).max(1);
    let pick = |v: &[f64]| v.iter().step_by(step).copied().collect::<Vec<f64>>();
    Ok(Locus { f: pick(&s.x), db: pick(&db), ph: pick(&ph) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn logspace(a: f64, b: f64, n: usize) -> Vec<f64> {
        (0..n).map(|i| 10f64.powf(a + (b - a) * i as f64 / (n - 1) as f64)).collect()
    }
    fn cdiv(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
        let d = b.0 * b.0 + b.1 * b.1;
        ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
    }
    fn cmul(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
        (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
    }

    #[test]
    fn rc_lowpass() {
        let f = logspace(1.0, 6.0, 500);
        let fc = 1591.5;
        let c: Vec<_> = f.iter().map(|&x| cdiv((1.0, 0.0), (1.0, x / fc))).collect();
        let r = ac(&f, &c, "auto");
        assert_eq!(r.kind, "lowpass");
        let v = r.facts.iter().find(|x| x.label.starts_with("Coupure")).unwrap().value.unwrap();
        assert!((v - fc).abs() / fc < 0.01, "{v}");
        assert!(r.title.contains("1er"));
    }

    #[test]
    fn second_order_q() {
        let f = logspace(1.0, 6.0, 800);
        let f0 = 1000.0;
        let q = 2.0;
        let c: Vec<_> = f.iter().map(|&x| { let u = x / f0; cdiv((1.0, 0.0), (1.0 - u * u, u / q)) }).collect();
        let r = ac(&f, &c, "auto");
        assert_eq!(r.kind, "lowpass");
        let qv = r.facts.iter().find(|x| x.label.starts_with("Facteur de qualité")).unwrap().value.unwrap();
        assert!((qv - q).abs() < 0.05, "{qv}");
    }

    #[test]
    fn bandpass_q() {
        let f = logspace(1.0, 6.0, 1000);
        let f0 = 10_000.0;
        let q = 5.0;
        let c: Vec<_> = f.iter().map(|&x| { let u = x / f0; cdiv((0.0, u / q), (1.0 - u * u, u / q)) }).collect();
        let r = ac(&f, &c, "auto");
        assert_eq!(r.kind, "bandpass");
        let qv = r.facts.iter().find(|x| x.label.starts_with("Facteur de qualité")).unwrap().value.unwrap();
        assert!((qv - q).abs() / q < 0.03, "{qv}");
    }

    #[test]
    fn loop_margins() {
        let f = logspace(0.0, 7.0, 1400);
        let k = 1e4;
        let c: Vec<_> = f
            .iter()
            .map(|&x| {
                let p1 = (1.0, x / 10.0);
                let p2 = (1.0, x / 1e5);
                cdiv((k, 0.0), cmul(p1, p2))
            })
            .collect();
        let r = ac(&f, &c, "auto");
        assert_eq!(r.kind, "loop");
        let pm = r.facts.iter().find(|x| x.label == "Marge de phase").unwrap().value.unwrap();
        assert!(pm > 40.0 && pm < 60.0, "{pm}");
    }

    #[test]
    fn step_first_and_second() {
        let t: Vec<f64> = (0..4000).map(|i| i as f64 * 1e-5).collect();
        let tau = 2e-3;
        let y: Vec<f64> = t.iter().map(|&x| 5.0 * (1.0 - (-x / tau).exp())).collect();
        let r = tran(&t, &y, "V");
        assert!(r.title.contains("1er"), "{}", r.title);
        let tv = r.facts.iter().find(|x| x.label.starts_with("Constante")).unwrap().value.unwrap();
        assert!((tv - tau).abs() / tau < 0.03, "{tv}");
        let z: f64 = 0.3;
        let wn = 2.0 * PI * 1000.0;
        let wd = wn * (1.0 - z * z).sqrt();
        let y2: Vec<f64> = t
            .iter()
            .map(|&x| 1.0 - (-z * wn * x).exp() * ((wd * x).cos() + z / (1.0 - z * z).sqrt() * (wd * x).sin()))
            .collect();
        let r2 = tran(&t, &y2, "V");
        let zv = r2.facts.iter().find(|x| x.label.starts_with("Amortissement")).unwrap().value.unwrap();
        assert!((zv - z).abs() < 0.02, "{zv}");
    }

    #[test]
    fn periodic_sine_and_square() {
        let t: Vec<f64> = (0..20000).map(|i| i as f64 * 1e-6).collect();
        let y: Vec<f64> = t.iter().map(|&x| 1.0 + 2.0 * (2.0 * PI * 1000.0 * x).sin()).collect();
        let r = tran(&t, &y, "V");
        assert_eq!(r.kind, "periodic");
        assert!(r.title.contains("sinus"), "{}", r.title);
        let fv = r.facts.iter().find(|x| x.label.starts_with("Fréquence")).unwrap().value.unwrap();
        assert!((fv - 1000.0).abs() < 5.0, "{fv}");
        let sq: Vec<f64> = t.iter().map(|&x| if (x * 1000.0).fract() < 0.3 { 5.0 } else { 0.0 }).collect();
        let r2 = tran(&t, &sq, "V");
        assert!(r2.title.contains("créneau"), "{}", r2.title);
        let d = r2.facts.iter().find(|x| x.label == "Rapport cyclique").unwrap().value.unwrap();
        assert!((d - 30.0).abs() < 2.0, "{d}");
        let cl: Vec<f64> = t.iter().map(|&x| (3.0 * (2.0 * PI * 1000.0 * x).sin()).clamp(-2.0, 2.0)).collect();
        let r3 = tran(&t, &cl, "V");
        assert!(r3.title.contains("écrêté"), "{}", r3.title);
    }

    #[test]
    fn dc_kinds() {
        let x: Vec<f64> = (0..=900).map(|i| i as f64 * 1e-3).collect();
        let y: Vec<f64> = x.iter().map(|&v| 1e-12 * ((v / 0.0257 / 1.8).exp() - 1.0)).collect();
        assert_eq!(dc(&x, &y, "A", "V").kind, "dc-exp");
        let x2: Vec<f64> = (0..=400).map(|i| -2.0 + i as f64 * 0.01).collect();
        let y2: Vec<f64> = x2.iter().map(|&v| (-10.0 * v).clamp(-13.5, 13.5)).collect();
        let r = dc(&x2, &y2, "V", "V");
        assert_eq!(r.kind, "dc-sat");
        let g = r.facts.iter().find(|f| f.label.starts_with("Gain")).unwrap().value.unwrap();
        assert!((g + 10.0).abs() < 0.2, "{g}");
        let y3: Vec<f64> = x.iter().map(|&v| 2e-3 * v).collect();
        assert!(dc(&x, &y3, "A", "V").title.contains("linéaire"));
    }

    #[test]
    fn strip() {
        assert_eq!(base_expr("db(V(OUT)/V(IN))"), "V(OUT)/V(IN)");
        assert_eq!(base_expr("db(V(a))-db(V(b))"), "db(V(a))-db(V(b))");
        assert_eq!(base_expr("ph(V(OUT))"), "V(OUT)");
    }
}
