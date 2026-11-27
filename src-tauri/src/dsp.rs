use serde::Serialize;
use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Win {
    Rect,
    Hann,
    Blackman,
    FlatTop,
}

impl Win {
    pub fn parse(s: &str) -> Win {
        match s.to_ascii_lowercase().as_str() {
            "rect" | "rectangular" | "none" => Win::Rect,
            "blackman" | "bh" | "blackman-harris" => Win::Blackman,
            "flattop" | "flat" => Win::FlatTop,
            _ => Win::Hann,
        }
    }
    fn coef(self) -> &'static [f64] {
        match self {
            Win::Rect => &[1.0],
            Win::Hann => &[0.5, 0.5],
            Win::Blackman => &[0.35875, 0.48829, 0.14128, 0.01168],
            Win::FlatTop => &[0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
        }
    }
    fn lobe(self) -> usize {
        match self {
            Win::Rect => 1,
            Win::Hann => 2,
            Win::Blackman => 4,
            Win::FlatTop => 5,
        }
    }
    fn values(self, n: usize) -> Vec<f64> {
        let c = self.coef();
        (0..n)
            .map(|i| {
                let x = 2.0 * PI * i as f64 / n as f64;
                c.iter().enumerate().map(|(k, &a)| (if k % 2 == 0 { a } else { -a }) * (k as f64 * x).cos()).sum()
            })
            .collect()
    }
}

pub fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        let (wr, wi) = (ang.cos(), ang.sin());
        for s in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0, 0.0);
            for k in 0..len / 2 {
                let (a, b) = (s + k, s + k + len / 2);
                let tr = re[b] * cr - im[b] * ci;
                let ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                let ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
        len <<= 1;
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Harm {
    pub h: usize,
    pub f: f64,
    pub amp: f64,
    pub dbc: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Spectrum {
    pub f: Vec<f64>,
    pub amp: Vec<f32>,
    pub n: usize,
    pub df: f64,
    pub fs: f64,
    pub dc: f64,
    pub fund: Option<f64>,
    pub amp1: Option<f64>,
    pub thd: Option<f64>,
    pub harmonics: Vec<Harm>,
    pub window: String,
    pub periods: usize,
    pub t0: f64,
    pub t1: f64,
}

fn resample(t: &[f64], y: &[f64], t0: f64, t1: f64, n: usize) -> Vec<f64> {
    let dt = (t1 - t0) / n as f64;
    let mut out = Vec::with_capacity(n);
    let mut j = 1usize;
    for i in 0..n {
        let tt = t0 + i as f64 * dt;
        while j < t.len() - 1 && t[j] < tt {
            j += 1;
        }
        let (a, b) = (j - 1, j);
        let v = if t[b] > t[a] { y[a] + (y[b] - y[a]) * ((tt - t[a]) / (t[b] - t[a])).clamp(0.0, 1.0) } else { y[b] };
        out.push(v);
    }
    out
}

pub struct Tone {
    pub dc: f64,
    pub f1: f64,
    pub a1: f64,
    pub thd: f64,
    pub harmonics: Vec<Harm>,
    pub periods: usize,
}

pub fn coherent(t: &[f64], y: &[f64], t0: f64, t1: f64) -> Option<Tone> {
    let m = 1 << 16;
    let x = resample(t, y, t0, t1, m);
    let dt = (t1 - t0) / m as f64;
    let mean = x.iter().sum::<f64>() / m as f64;
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for &v in &x {
        lo = lo.min(v);
        hi = hi.max(v);
    }
    let hyst = 0.1 * (hi - lo);
    if !(hyst > 0.0) {
        return None;
    }
    let mut cr = Vec::new();
    let mut st = 0i8;
    for i in 1..m {
        if x[i] > mean + hyst && st <= 0 {
            if st == -1 {
                let mut j = i;
                while j > 0 && x[j - 1] > mean {
                    j -= 1;
                }
                if j > 0 {
                    let (a, b) = (x[j - 1] - mean, x[j] - mean);
                    cr.push(t0 + (j as f64 - 1.0 + a / (a - b)) * dt);
                }
            }
            st = 1;
        } else if x[i] < mean - hyst && st >= 0 {
            st = -1;
        }
    }
    if cr.len() < 2 {
        return None;
    }
    let k = cr.len() - 1;
    let tp = (cr[k] - cr[0]) / k as f64;
    let n = ((k * 512).max(4096)).next_power_of_two().min(1 << 20);
    let z = resample(t, y, cr[0], cr[0] + k as f64 * tp, n);
    let mut re = z.clone();
    let z = z;
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let a = |b: usize| 2.0 * (re[b] * re[b] + im[b] * im[b]).sqrt() / n as f64;
    let a1 = a(k);
    if !(a1 > 0.0) {
        return None;
    }
    let f1 = 1.0 / tp;
    let mut harmonics = vec![Harm { h: 1, f: f1, amp: a1, dbc: 0.0 }];
    let mut s2 = 0.0;
    for h in 2..=20 {
        if h * k >= n / 2 {
            break;
        }
        let ah = a(h * k);
        s2 += ah * ah;
        if h <= 10 {
            harmonics.push(Harm { h, f: f1 * h as f64, amp: ah, dbc: 20.0 * (ah / a1).max(1e-15).log10() });
        }
    }
    Some(Tone { dc: z.iter().sum::<f64>() / n as f64, f1, a1, thd: 100.0 * s2.sqrt() / a1, harmonics, periods: k })
}

pub fn spectrum(t: &[f64], y: &[f64], t0: f64, t1: f64, win: Win, max_out: usize) -> Result<Spectrum, String> {
    if t.len() < 4 {
        return Err("pas assez de points".into());
    }
    let t0 = t0.max(t[0]);
    let t1 = t1.min(t[t.len() - 1]);
    if !(t1 > t0) {
        return Err("plage de temps vide".into());
    }
    let inside = t.iter().filter(|&&v| v >= t0 && v <= t1).count();
    let n = (inside.max(64) * 2).next_power_of_two().clamp(1024, 1 << 20);
    let x = resample(t, y, t0, t1, n);
    let w = win.values(n);
    let sw: f64 = w.iter().sum();
    let sw2: f64 = w.iter().map(|v| v * v).sum();
    let mean = x.iter().sum::<f64>() / n as f64;
    let mut re: Vec<f64> = x.iter().zip(&w).map(|(a, b)| (a - mean) * b).collect();
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let half = n / 2;
    let dt = (t1 - t0) / n as f64;
    let df = 1.0 / (n as f64 * dt);
    let p: Vec<f64> = (0..half).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
    let amp: Vec<f64> = (0..half).map(|k| if k == 0 { 0.0 } else { 2.0 * p[k].sqrt() / sw }).collect();
    let lobe = win.lobe();
    let tone = |k: usize| -> (f64, f64) {
        let a = k.saturating_sub(lobe).max(1);
        let b = (k + lobe).min(half - 1);
        let (mut s, mut sf) = (0.0, 0.0);
        for j in a..=b {
            s += p[j];
            sf += p[j] * j as f64;
        }
        let a_est = (4.0 * s / (n as f64 * sw2)).sqrt();
        (a_est, if s > 0.0 { sf / s * df } else { k as f64 * df })
    };
    let mut out = Spectrum { n, df, fs: 1.0 / dt, dc: mean, window: format!("{win:?}"), t0, t1, ..Default::default() };
    if let Some(c) = coherent(t, y, t0, t1) {
        out.fund = Some(c.f1);
        out.amp1 = Some(c.a1);
        out.thd = Some(c.thd);
        out.harmonics = c.harmonics;
        out.periods = c.periods;
        out.dc = c.dc;
    }
    let start = 1usize.min(half - 1);
    let k1 = (start..half).max_by(|&a, &b| p[a].partial_cmp(&p[b]).unwrap_or(std::cmp::Ordering::Equal));
    if let Some(k1) = k1 {
        let (a1, f1) = tone(k1);
        let total: f64 = p.iter().sum();
        if out.fund.is_none() && a1 > 0.0 && p[k1] > 1e-30 && total > 0.0 {
            out.fund = Some(f1);
            out.amp1 = Some(a1);
            out.harmonics.push(Harm { h: 1, f: f1, amp: a1, dbc: 0.0 });
            let mut s2 = 0.0;
            for h in 2..=20 {
                let fh = f1 * h as f64;
                let k = (fh / df).round() as usize;
                if k + lobe >= half {
                    break;
                }
                let (ah, _) = tone(k);
                s2 += ah * ah;
                if h <= 10 {
                    out.harmonics.push(Harm { h, f: fh, amp: ah, dbc: 20.0 * (ah / a1).max(1e-15).log10() });
                }
            }
            out.thd = Some(100.0 * s2.sqrt() / a1);
        }
    }
    let m = max_out.max(256);
    if half <= m {
        out.f = (0..half).map(|k| k as f64 * df).collect();
        out.amp = amp.iter().map(|&v| v as f32).collect();
    } else {
        let step = half as f64 / m as f64;
        for b in 0..m {
            let (a, e) = ((b as f64 * step) as usize, (((b + 1) as f64 * step) as usize).min(half));
            let mut kb = a;
            for k in a..e {
                if amp[k] > amp[kb] {
                    kb = k;
                }
            }
            out.f.push(kb as f64 * df);
            out.amp.push(amp[kb] as f32);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sine_amp_and_thd() {
        let n = 20000;
        let t: Vec<f64> = (0..n).map(|i| i as f64 * 1e-6).collect();
        let y: Vec<f64> = t.iter().map(|&x| 0.5 + 2.0 * (2.0 * PI * 1000.0 * x).sin() + 0.2 * (2.0 * PI * 3000.0 * x).sin()).collect();
        for w in [Win::Hann, Win::Blackman, Win::FlatTop] {
            let s = spectrum(&t, &y, 0.0, 1.0, w, 4096).unwrap();
            assert!((s.fund.unwrap() - 1000.0).abs() < 2.0, "{w:?} f={}", s.fund.unwrap());
            assert!((s.amp1.unwrap() - 2.0).abs() < 0.03, "{w:?} a={}", s.amp1.unwrap());
            assert!((s.thd.unwrap() - 10.0).abs() < 0.3, "{w:?} thd={}", s.thd.unwrap());
            assert!((s.dc - 0.5).abs() < 0.01);
        }
    }

    #[test]
    fn square_odd_harmonics() {
        let n = 40000;
        let t: Vec<f64> = (0..n).map(|i| i as f64 * 1e-6).collect();
        let y: Vec<f64> = t.iter().map(|&x| if (x * 1000.0).fract() < 0.5 { 1.0 } else { -1.0 }).collect();
        let s = spectrum(&t, &y, 0.0, 1.0, Win::Hann, 4096).unwrap();
        let a1 = s.amp1.unwrap();
        assert!((a1 - 4.0 / PI).abs() < 0.03, "{a1}");
        let h3 = s.harmonics.iter().find(|h| h.h == 3).unwrap().amp;
        let h2 = s.harmonics.iter().find(|h| h.h == 2).unwrap().amp;
        assert!((h3 / a1 - 1.0 / 3.0).abs() < 0.02, "{}", h3 / a1);
        assert!(h2 / a1 < 0.01);
        assert!((s.thd.unwrap() - 45.7).abs() < 2.0, "{}", s.thd.unwrap());
    }
}
