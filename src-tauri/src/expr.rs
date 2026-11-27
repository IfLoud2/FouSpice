use std::collections::HashMap;

#[derive(Clone, Debug)]
pub enum Val {
    S(f64),
    R(Vec<f64>),
    C(Vec<(f64, f64)>),
}

pub struct Ctx<'a> {
    pub x: &'a [f64],
    pub ac: bool,
    pub refs: &'a HashMap<String, String>,
    pub get: &'a dyn Fn(&str) -> Option<Val>,
}

#[derive(Debug, Clone)]
enum Node {
    Num(f64),
    Var(String),
    Ref(char, Vec<String>),
    Call(String, Vec<Node>),
    Neg(Box<Node>),
    Bin(char, Box<Node>, Box<Node>),
}

struct Parser<'s> {
    src: &'s [char],
    pos: usize,
}

fn suffix_mul(s: &str) -> f64 {
    let l = s.to_ascii_lowercase();
    if l.starts_with("meg") {
        1e6
    } else if l.starts_with("mil") {
        25.4e-6
    } else {
        match l.chars().next() {
            Some('t') => 1e12,
            Some('g') => 1e9,
            Some('k') => 1e3,
            Some('m') => 1e-3,
            Some('u') | Some('µ') => 1e-6,
            Some('n') => 1e-9,
            Some('p') => 1e-12,
            Some('f') => 1e-15,
            _ => 1.0,
        }
    }
}

impl<'s> Parser<'s> {
    fn ws(&mut self) {
        while self.pos < self.src.len() && self.src[self.pos].is_whitespace() {
            self.pos += 1;
        }
    }
    fn peek(&mut self) -> Option<char> {
        self.ws();
        self.src.get(self.pos).copied()
    }
    fn eat(&mut self, c: char) -> bool {
        if self.peek() == Some(c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn expect(&mut self, c: char) -> Result<(), String> {
        if self.eat(c) {
            Ok(())
        } else {
            Err(format!("« {c} » attendu en position {}", self.pos + 1))
        }
    }

    fn expr(&mut self) -> Result<Node, String> {
        let mut a = self.term()?;
        loop {
            if self.eat('+') {
                a = Node::Bin('+', Box::new(a), Box::new(self.term()?));
            } else if self.eat('-') {
                a = Node::Bin('-', Box::new(a), Box::new(self.term()?));
            } else {
                return Ok(a);
            }
        }
    }
    fn term(&mut self) -> Result<Node, String> {
        let mut a = self.unary()?;
        loop {
            if self.eat('*') {
                a = Node::Bin('*', Box::new(a), Box::new(self.unary()?));
            } else if self.eat('/') {
                a = Node::Bin('/', Box::new(a), Box::new(self.unary()?));
            } else {
                return Ok(a);
            }
        }
    }
    fn unary(&mut self) -> Result<Node, String> {
        if self.eat('-') {
            return Ok(Node::Neg(Box::new(self.unary()?)));
        }
        if self.eat('+') {
            return self.unary();
        }
        let base = self.primary()?;
        if self.eat('^') {
            return Ok(Node::Bin('^', Box::new(base), Box::new(self.unary()?)));
        }
        Ok(base)
    }
    fn primary(&mut self) -> Result<Node, String> {
        let c = self.peek().ok_or("expression incomplète")?;
        if c == '(' {
            self.pos += 1;
            let e = self.expr()?;
            self.expect(')')?;
            return Ok(e);
        }
        if c.is_ascii_digit() || c == '.' {
            return self.number();
        }
        if c.is_alphabetic() || c == '_' {
            let start = self.pos;
            while self.pos < self.src.len() && (self.src[self.pos].is_alphanumeric() || self.src[self.pos] == '_') {
                self.pos += 1;
            }
            let id: String = self.src[start..self.pos].iter().collect();
            let up = id.to_ascii_uppercase();
            if self.peek() == Some('(') {
                if up == "V" || up == "I" {
                    self.pos += 1;
                    let s = self.pos;
                    while self.pos < self.src.len() && self.src[self.pos] != ')' {
                        if self.src[self.pos] == '(' {
                            return Err(format!("{up}(…) n'accepte que des noms de nœuds ou de composants"));
                        }
                        self.pos += 1;
                    }
                    if self.pos >= self.src.len() {
                        return Err("« ) » manquante".into());
                    }
                    let inner: String = self.src[s..self.pos].iter().collect();
                    self.pos += 1;
                    let args: Vec<String> = inner.split(',').map(|a| a.trim().to_string()).collect();
                    if args.iter().any(|a| a.is_empty()) || args.len() > 2 || (up == "I" && args.len() != 1) {
                        return Err(format!("arguments invalides dans {up}({inner})"));
                    }
                    return Ok(Node::Ref(up.chars().next().unwrap(), args));
                }
                self.pos += 1;
                let mut args = Vec::new();
                if !self.eat(')') {
                    loop {
                        args.push(self.expr()?);
                        if self.eat(')') {
                            break;
                        }
                        self.expect(',')?;
                    }
                }
                return Ok(Node::Call(id.to_ascii_lowercase(), args));
            }
            return Ok(Node::Var(up));
        }
        Err(format!("caractère inattendu « {c} »"))
    }
    fn number(&mut self) -> Result<Node, String> {
        let s = self.pos;
        while self.pos < self.src.len() && (self.src[self.pos].is_ascii_digit() || self.src[self.pos] == '.') {
            self.pos += 1;
        }
        if self.pos < self.src.len() && (self.src[self.pos] == 'e' || self.src[self.pos] == 'E') {
            let save = self.pos;
            self.pos += 1;
            if self.pos < self.src.len() && (self.src[self.pos] == '+' || self.src[self.pos] == '-') {
                self.pos += 1;
            }
            if self.pos < self.src.len() && self.src[self.pos].is_ascii_digit() {
                while self.pos < self.src.len() && self.src[self.pos].is_ascii_digit() {
                    self.pos += 1;
                }
            } else {
                self.pos = save;
            }
        }
        let num: String = self.src[s..self.pos].iter().collect();
        let mut v: f64 = num.parse().map_err(|_| format!("nombre invalide « {num} »"))?;
        let ss = self.pos;
        while self.pos < self.src.len() && (self.src[self.pos].is_alphabetic()) {
            self.pos += 1;
        }
        let suf: String = self.src[ss..self.pos].iter().collect();
        if !suf.is_empty() {
            v *= suffix_mul(&suf);
        }
        Ok(Node::Num(v))
    }
}

fn parse(src: &str) -> Result<Node, String> {
    let chars: Vec<char> = src.chars().collect();
    let mut p = Parser { src: &chars, pos: 0 };
    let n = p.expr()?;
    p.ws();
    if p.pos < chars.len() {
        return Err(format!("texte inattendu « {} »", chars[p.pos..].iter().collect::<String>()));
    }
    Ok(n)
}

pub fn norm_key(kind: char, arg: &str) -> String {
    format!("{}({})", kind, arg.trim().to_ascii_uppercase())
}

fn mag(c: (f64, f64)) -> f64 {
    (c.0 * c.0 + c.1 * c.1).sqrt()
}

fn real_or_mag(v: &Val, n: usize) -> Vec<f64> {
    match v {
        Val::S(s) => vec![*s; n],
        Val::R(r) => r.clone(),
        Val::C(c) => c.iter().map(|&z| mag(z)).collect(),
    }
}

fn unwrap_deg(p: &mut [f64]) {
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

fn phase_deg(c: &[(f64, f64)]) -> Vec<f64> {
    let mut p: Vec<f64> = c.iter().map(|&(re, im)| im.atan2(re).to_degrees()).collect();
    unwrap_deg(&mut p);
    p
}

fn db_of(v: &Val, n: usize) -> Vec<f64> {
    real_or_mag(v, n).iter().map(|a| 20.0 * a.abs().max(1e-300).log10()).collect()
}

fn map_r(v: Val, f: impl Fn(f64) -> f64) -> Result<Val, String> {
    match v {
        Val::S(s) => Ok(Val::S(f(s))),
        Val::R(r) => Ok(Val::R(r.into_iter().map(f).collect())),
        Val::C(_) => Err("fonction réelle appliquée à un complexe (utilise mag/db/ph/re/im)".into()),
    }
}

fn cmul(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}
fn cdiv(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    let d = b.0 * b.0 + b.1 * b.1;
    ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
}

fn binop(op: char, a: Val, b: Val, n: usize) -> Result<Val, String> {
    use Val::*;
    let rf = |x: f64, y: f64| -> f64 {
        match op {
            '+' => x + y,
            '-' => x - y,
            '*' => x * y,
            '/' => x / y,
            _ => x.powf(y),
        }
    };
    let cf = |x: (f64, f64), y: (f64, f64)| -> (f64, f64) {
        match op {
            '+' => (x.0 + y.0, x.1 + y.1),
            '-' => (x.0 - y.0, x.1 - y.1),
            '*' => cmul(x, y),
            _ => cdiv(x, y),
        }
    };
    match (a, b) {
        (S(x), S(y)) => Ok(S(rf(x, y))),
        (R(x), S(y)) => Ok(R(x.into_iter().map(|v| rf(v, y)).collect())),
        (S(x), R(y)) => Ok(R(y.into_iter().map(|v| rf(x, v)).collect())),
        (R(x), R(y)) => Ok(R(x.iter().zip(&y).map(|(&p, &q)| rf(p, q)).collect())),
        (a, b) => {
            if op == '^' {
                return Err("puissance d'un complexe non supportée".into());
            }
            let ca = to_c(a, n);
            let cb = to_c(b, n);
            Ok(C(ca.iter().zip(&cb).map(|(&p, &q)| cf(p, q)).collect()))
        }
    }
}

fn to_c(v: Val, n: usize) -> Vec<(f64, f64)> {
    match v {
        Val::S(s) => vec![(s, 0.0); n],
        Val::R(r) => r.into_iter().map(|a| (a, 0.0)).collect(),
        Val::C(c) => c,
    }
}

fn cross_x(x: &[f64], y: &[f64], lvl: f64, dir: i8, from: usize, logx: bool) -> Option<(f64, usize)> {
    for i in from..y.len().saturating_sub(1) {
        let (a, b) = (y[i] - lvl, y[i + 1] - lvl);
        let ok = match dir {
            1 => a < 0.0 && b >= 0.0,
            -1 => a > 0.0 && b <= 0.0,
            _ => (a <= 0.0 && b > 0.0) || (a >= 0.0 && b < 0.0),
        };
        if ok && y[i + 1] != y[i] {
            let t = (lvl - y[i]) / (y[i + 1] - y[i]);
            let xv = if logx && x[i] > 0.0 && x[i + 1] > 0.0 {
                10f64.powf(x[i].log10() + t * (x[i + 1].log10() - x[i].log10()))
            } else {
                x[i] + t * (x[i + 1] - x[i])
            };
            return Some((xv, i));
        }
    }
    None
}

fn interp(x: &[f64], y: &[f64], x0: f64) -> Option<f64> {
    if x.is_empty() || x0 < x[0] || x0 > x[x.len() - 1] {
        return None;
    }
    let i = x.partition_point(|&v| v < x0);
    if i == 0 {
        return Some(y[0]);
    }
    let (xa, xb) = (x[i - 1], x[i]);
    if xb == xa {
        return Some(y[i]);
    }
    Some(y[i - 1] + (x0 - xa) / (xb - xa) * (y[i] - y[i - 1]))
}

fn trapz(x: &[f64], y: &[f64]) -> f64 {
    (1..x.len()).map(|i| 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1])).sum()
}

fn scalar(v: &Val) -> Result<f64, String> {
    match v {
        Val::S(s) => Ok(*s),
        _ => Err("argument scalaire attendu".into()),
    }
}

impl<'a> Ctx<'a> {
    fn n(&self) -> usize {
        self.x.len()
    }

    fn lookup(&self, kind: char, arg: &str) -> Result<Val, String> {
        let a = arg.trim();
        if kind == 'V' && (a == "0" || a.eq_ignore_ascii_case("gnd")) {
            return Ok(Val::S(0.0));
        }
        let key = norm_key(kind, a);
        let vec = self.refs.get(&key).ok_or_else(|| format!("{key} inconnu"))?;
        if vec.is_empty() {
            return Ok(Val::S(0.0));
        }
        (self.get)(vec).ok_or_else(|| format!("{key} non enregistré : relance la simulation (F9)"))
    }

    fn eval(&self, n: &Node) -> Result<Val, String> {
        let len = self.n();
        match n {
            Node::Num(v) => Ok(Val::S(*v)),
            Node::Var(v) => match v.as_str() {
                "T" | "TIME" if !self.ac => Ok(Val::R(self.x.to_vec())),
                "F" | "FREQ" if self.ac => Ok(Val::R(self.x.to_vec())),
                "X" => Ok(Val::R(self.x.to_vec())),
                "ONOISE" | "INOISE" => (self.get)(&format!("{}_spectrum", v.to_ascii_lowercase())).ok_or_else(|| format!("{v} n'existe qu'en analyse de bruit")),
                "PI" => Ok(Val::S(std::f64::consts::PI)),
                "J" if self.ac => Ok(Val::C(vec![(0.0, 1.0); len])),
                "S" if self.ac => Ok(Val::C(self.x.iter().map(|f| (0.0, 2.0 * std::f64::consts::PI * f)).collect())),
                _ => Err(format!("variable inconnue « {v} »")),
            },
            Node::Ref(k, args) => {
                let a = self.lookup(*k, &args[0])?;
                if args.len() == 2 {
                    let b = self.lookup(*k, &args[1])?;
                    binop('-', a, b, len)
                } else {
                    Ok(a)
                }
            }
            Node::Neg(a) => match self.eval(a)? {
                Val::S(s) => Ok(Val::S(-s)),
                Val::R(r) => Ok(Val::R(r.into_iter().map(|v| -v).collect())),
                Val::C(c) => Ok(Val::C(c.into_iter().map(|(r, i)| (-r, -i)).collect())),
            },
            Node::Bin(op, a, b) => binop(*op, self.eval(a)?, self.eval(b)?, len),
            Node::Call(f, args) => self.call(f, args),
        }
    }

    fn call(&self, f: &str, args: &[Node]) -> Result<Val, String> {
        let n = self.n();
        let x = self.x;
        let want = |k: usize| -> Result<(), String> {
            if args.len() == k {
                Ok(())
            } else {
                Err(format!("{f}() attend {k} argument(s)"))
            }
        };
        let arg = |i: usize| self.eval(&args[i]);
        match f {
            "abs" | "mag" => {
                want(1)?;
                Ok(match arg(0)? {
                    Val::S(s) => Val::S(s.abs()),
                    v => Val::R(real_or_mag(&v, n).into_iter().map(f64::abs).collect()),
                })
            }
            "db" => {
                want(1)?;
                Ok(match arg(0)? {
                    Val::S(s) => Val::S(20.0 * s.abs().max(1e-300).log10()),
                    v => Val::R(db_of(&v, n)),
                })
            }
            "ph" | "phase" => {
                want(1)?;
                Ok(match arg(0)? {
                    Val::C(c) => Val::R(phase_deg(&c)),
                    Val::R(r) => Val::R(r.iter().map(|&v| if v < 0.0 { 180.0 } else { 0.0 }).collect()),
                    Val::S(s) => Val::S(if s < 0.0 { 180.0 } else { 0.0 }),
                })
            }
            "re" | "real" => {
                want(1)?;
                Ok(match arg(0)? {
                    Val::C(c) => Val::R(c.iter().map(|z| z.0).collect()),
                    v => v,
                })
            }
            "im" | "imag" => {
                want(1)?;
                Ok(match arg(0)? {
                    Val::C(c) => Val::R(c.iter().map(|z| z.1).collect()),
                    Val::R(r) => Val::R(vec![0.0; r.len()]),
                    Val::S(_) => Val::S(0.0),
                })
            }
            "gd" => {
                want(1)?;
                let c = match arg(0)? {
                    Val::C(c) => c,
                    _ => return Err("gd() attend une grandeur AC complexe".into()),
                };
                let p: Vec<f64> = phase_deg(&c).iter().map(|d| d.to_radians()).collect();
                let w: Vec<f64> = x.iter().map(|f| 2.0 * std::f64::consts::PI * f).collect();
                Ok(Val::R(deriv(&w, &p).into_iter().map(|v| -v).collect()))
            }
            "sqrt" => map_r(arg(0)?, f64::sqrt),
            "exp" => map_r(arg(0)?, f64::exp),
            "ln" => map_r(arg(0)?, f64::ln),
            "log" | "log10" => map_r(arg(0)?, f64::log10),
            "sin" => map_r(arg(0)?, f64::sin),
            "cos" => map_r(arg(0)?, f64::cos),
            "tan" => map_r(arg(0)?, f64::tan),
            "atan" => map_r(arg(0)?, f64::atan),
            "sgn" => map_r(arg(0)?, f64::signum),
            "d" | "deriv" => {
                want(1)?;
                let y = real_or_mag(&arg(0)?, n);
                Ok(Val::R(deriv(x, &y)))
            }
            "nrms" => {
                if args.len() != 1 && args.len() != 3 {
                    return Err("nrms(e) ou nrms(e, f1, f2)".into());
                }
                let y = real_or_mag(&arg(0)?, n);
                let (a, b) = if args.len() == 3 {
                    (scalar(&arg(1)?)?, scalar(&arg(2)?)?)
                } else {
                    (f64::NEG_INFINITY, f64::INFINITY)
                };
                let mut acc = 0.0;
                for i in 1..n {
                    let (x0, x1) = (x[i - 1].max(a), x[i].min(b));
                    if x1 > x0 {
                        acc += 0.5 * (y[i] * y[i] + y[i - 1] * y[i - 1]) * (x1 - x0);
                    }
                }
                Ok(Val::S(acc.sqrt()))
            }
            "sd" | "integ" => {
                want(1)?;
                let y = real_or_mag(&arg(0)?, n);
                let mut acc = 0.0;
                let mut out = Vec::with_capacity(n);
                for i in 0..n {
                    if i > 0 {
                        acc += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]);
                    }
                    out.push(acc);
                }
                Ok(Val::R(out))
            }
            "thd" | "fund" => {
                if args.is_empty() || args.len() > 2 {
                    return Err(format!("{f}(e) ou {f}(e, t0) : t0 = début de l'analyse (régime établi)"));
                }
                if self.ac {
                    return Err(format!("{f}() s'applique à un signal transitoire"));
                }
                let y = match arg(0)? {
                    Val::R(r) => r,
                    _ => return Err(format!("{f}() attend un signal réel")),
                };
                let t0 = if args.len() == 2 {
                    match arg(1)? {
                        Val::S(v) => v,
                        _ => return Err("t0 doit être une valeur".into()),
                    }
                } else {
                    x.first().copied().unwrap_or(0.0)
                };
                let sp = crate::dsp::spectrum(x, &y, t0, x.last().copied().unwrap_or(0.0), crate::dsp::Win::Blackman, 256)?;
                match f {
                    "thd" => sp.thd.map(Val::S).ok_or_else(|| "thd() : pas de fondamentale".into()),
                    _ => sp.fund.map(Val::S).ok_or_else(|| "fund() : pas de fondamentale".into()),
                }
            }
            "max" | "min" | "pp" | "avg" | "rms" | "final" | "first" | "xmax" | "xmin" => {
                if (f == "max" || f == "min") && args.len() == 2 {
                    let a = arg(0)?;
                    let b = arg(1)?;
                    let (ya, yb) = (real_or_mag(&a, n), real_or_mag(&b, n));
                    return Ok(Val::R(ya.iter().zip(&yb).map(|(&p, &q)| if f == "max" { p.max(q) } else { p.min(q) }).collect()));
                }
                want(1)?;
                let y = real_or_mag(&arg(0)?, n);
                if y.is_empty() {
                    return Err("aucune donnée".into());
                }
                let (mut imin, mut imax) = (0, 0);
                for i in 0..y.len() {
                    if y[i] < y[imin] {
                        imin = i;
                    }
                    if y[i] > y[imax] {
                        imax = i;
                    }
                }
                let span = x[n - 1] - x[0];
                Ok(Val::S(match f {
                    "max" => y[imax],
                    "min" => y[imin],
                    "pp" => y[imax] - y[imin],
                    "xmax" => x[imax],
                    "xmin" => x[imin],
                    "final" => y[n - 1],
                    "first" => y[0],
                    "avg" => {
                        if span > 0.0 {
                            trapz(x, &y) / span
                        } else {
                            y[0]
                        }
                    }
                    _ => {
                        let sq: Vec<f64> = y.iter().map(|v| v * v).collect();
                        if span > 0.0 {
                            (trapz(x, &sq) / span).sqrt()
                        } else {
                            y[0].abs()
                        }
                    }
                }))
            }
            "at" => {
                want(2)?;
                let x0 = scalar(&arg(1)?)?;
                match arg(0)? {
                    Val::S(s) => Ok(Val::S(s)),
                    v => {
                        let y = real_or_mag(&v, n);
                        interp(x, &y, x0).map(Val::S).ok_or_else(|| format!("at() : {x0} hors de la plage"))
                    }
                }
            }
            "cross" | "rcross" | "fcross" => {
                want(2)?;
                let y = real_or_mag(&arg(0)?, n);
                let lvl = scalar(&arg(1)?)?;
                let dir = match f {
                    "rcross" => 1,
                    "fcross" => -1,
                    _ => 0,
                };
                cross_x(x, &y, lvl, dir, 0, self.ac).map(|p| Val::S(p.0)).ok_or_else(|| format!("{f}() : niveau {lvl} jamais franchi"))
            }
            "rise" | "fall" => {
                want(1)?;
                let y = real_or_mag(&arg(0)?, n);
                let (mn, mx) = y.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| (a.min(v), b.max(v)));
                let (lo, hi) = (mn + 0.1 * (mx - mn), mn + 0.9 * (mx - mn));
                let (l1, l2, dir) = if f == "rise" { (lo, hi, 1) } else { (hi, lo, -1) };
                let (t1, i1) = cross_x(x, &y, l1, dir, 0, false).ok_or_else(|| format!("{f}() : pas de front trouvé"))?;
                let (t2, _) = cross_x(x, &y, l2, dir, i1, false).ok_or_else(|| format!("{f}() : front incomplet"))?;
                Ok(Val::S(t2 - t1))
            }
            "period" | "freq" => {
                want(1)?;
                let y = real_or_mag(&arg(0)?, n);
                let (mn, mx) = y.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| (a.min(v), b.max(v)));
                let mid = 0.5 * (mn + mx);
                let mut cs = Vec::new();
                let mut from = 0;
                while let Some((t, i)) = cross_x(x, &y, mid, 1, from, false) {
                    cs.push(t);
                    from = i + 1;
                }
                if cs.len() < 2 {
                    return Err(format!("{f}() : moins de 2 périodes visibles"));
                }
                let mut d: Vec<f64> = cs.windows(2).map(|w| w[1] - w[0]).collect();
                d.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let p = if d.len() % 2 == 1 { d[d.len() / 2] } else { 0.5 * (d[d.len() / 2 - 1] + d[d.len() / 2]) };
                Ok(Val::S(if f == "period" { p } else { 1.0 / p }))
            }
            "bw" => {
                want(1)?;
                let v = arg(0)?;
                let y = match &v {
                    Val::C(_) => db_of(&v, n),
                    _ => real_or_mag(&v, n),
                };
                let lvl = y[0] - 3.0103;
                cross_x(x, &y, lvl, -1, 0, true).map(|p| Val::S(p.0)).ok_or_else(|| "bw() : pas de chute de -3 dB".into())
            }
            "pm" | "gm" => {
                want(1)?;
                let c = match arg(0)? {
                    Val::C(c) => c,
                    _ => return Err(format!("{f}() attend un gain de boucle AC complexe, ex. V(out)/V(in)")),
                };
                let db = db_of(&Val::C(c.clone()), n);
                let ph = phase_deg(&c);
                if f == "pm" {
                    let (fc, _) = cross_x(x, &db, 0.0, -1, 0, true).ok_or("pm() : le gain ne passe jamais par 0 dB")?;
                    let p = interp_log(x, &ph, fc);
                    Ok(Val::S(180.0 + p))
                } else {
                    let (f180, _) = cross_x(x, &ph, -180.0, 0, 0, true).ok_or("gm() : la phase n'atteint jamais -180°")?;
                    Ok(Val::S(-interp_log(x, &db, f180)))
                }
            }
            _ => Err(format!("fonction inconnue « {f}() »")),
        }
    }
}

fn interp_log(x: &[f64], y: &[f64], x0: f64) -> f64 {
    let i = x.partition_point(|&v| v < x0).clamp(1, x.len() - 1);
    let (a, b) = (x[i - 1].max(1e-300).log10(), x[i].max(1e-300).log10());
    let t = if b != a { (x0.max(1e-300).log10() - a) / (b - a) } else { 0.0 };
    y[i - 1] + t * (y[i] - y[i - 1])
}

fn deriv(x: &[f64], y: &[f64]) -> Vec<f64> {
    let n = y.len();
    if n < 2 {
        return vec![0.0; n];
    }
    (0..n)
        .map(|i| {
            let (a, b) = if i == 0 { (0, 1) } else if i == n - 1 { (n - 2, n - 1) } else { (i - 1, i + 1) };
            let dx = x[b] - x[a];
            if dx != 0.0 {
                (y[b] - y[a]) / dx
            } else {
                0.0
            }
        })
        .collect()
}

pub fn eval_str(src: &str, ctx: &Ctx) -> Result<Val, String> {
    let node = parse(src)?;
    ctx.eval(&node)
}

pub fn to_series(v: Val, n: usize) -> Vec<f32> {
    match v {
        Val::S(s) => vec![s as f32; n],
        Val::R(r) => r.into_iter().map(|a| a as f32).collect(),
        Val::C(c) => db_of(&Val::C(c), n).into_iter().map(|a| a as f32).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx_run(src: &str, x: &[f64], ac: bool, vecs: &HashMap<String, Val>, refs: &HashMap<String, String>) -> Result<Val, String> {
        let get = |name: &str| vecs.get(name).cloned();
        let ctx = Ctx { x, ac, refs, get: &get };
        eval_str(src, &ctx)
    }

    #[test]
    fn tran_measures() {
        let n = 20001;
        let x: Vec<f64> = (0..n).map(|i| i as f64 * 1e-6).collect();
        let y: Vec<f64> = x.iter().map(|t| 2.0 * (2.0 * std::f64::consts::PI * 1000.0 * t).sin() + 1.0).collect();
        let mut vecs = HashMap::new();
        vecs.insert("out".to_string(), Val::R(y));
        let mut refs = HashMap::new();
        refs.insert("V(OUT)".into(), "out".into());
        let s = |e: &str| match ctx_run(e, &x, false, &vecs, &refs).unwrap() {
            Val::S(v) => v,
            _ => panic!("scalar attendu pour {e}"),
        };
        assert!((s("pp(V(out))") - 4.0).abs() < 1e-3);
        assert!((s("avg(V(out))") - 1.0).abs() < 1e-3);
        assert!((s("rms(V(out)-1)") - 2.0 / 2f64.sqrt()).abs() < 1e-3);
        assert!((s("freq(V( out ))") - 1000.0).abs() < 0.5);
        assert!((s("max(V(out))*2k") - 6000.0).abs() < 1.0);
        assert!(ctx_run("V(nope)", &x, false, &vecs, &refs).is_err());
        assert!(ctx_run("V(out) +", &x, false, &vecs, &refs).is_err());
        let r = ctx_run("rise(V(out))", &x, false, &vecs, &refs).unwrap();
        if let Val::S(v) = r {
            assert!(v > 1e-4 && v < 3e-4, "rise {v}");
        }
    }

    #[test]
    fn ac_rc() {
        let f: Vec<f64> = (0..201).map(|i| 10f64.powf(1.0 + i as f64 * 5.0 / 200.0)).collect();
        let fc = 1.0 / (2.0 * std::f64::consts::PI * 1e3 * 100e-9);
        let h: Vec<(f64, f64)> = f.iter().map(|&fr| cdiv((1.0, 0.0), (1.0, fr / fc))).collect();
        let mut vecs = HashMap::new();
        vecs.insert("out".to_string(), Val::C(h));
        vecs.insert("in".to_string(), Val::C(vec![(1.0, 0.0); f.len()]));
        let mut refs = HashMap::new();
        refs.insert("V(OUT)".into(), "out".into());
        refs.insert("V(IN)".into(), "in".into());
        let bw = match ctx_run("bw(V(out)/V(in))", &f, true, &vecs, &refs).unwrap() {
            Val::S(v) => v,
            _ => panic!(),
        };
        assert!((bw - fc).abs() / fc < 0.01, "bw {bw} fc {fc}");
        let ph = match ctx_run("at(ph(V(out)), 1591.55)", &f, true, &vecs, &refs).unwrap() {
            Val::S(v) => v,
            _ => panic!(),
        };
        assert!((ph + 45.0).abs() < 1.0, "ph {ph}");
        let loop3: Vec<(f64, f64)> = f
            .iter()
            .map(|&fr| {
                let p = cdiv((1.0, 0.0), (1.0, fr / 1000.0));
                cmul((1000.0, 0.0), cmul(p, cmul(p, p)))
            })
            .collect();
        vecs.insert("lg".into(), Val::C(loop3));
        refs.insert("V(LG)".into(), "lg".into());
        assert!(ctx_run("pm(V(lg))", &f, true, &vecs, &refs).is_ok());
        assert!(ctx_run("gm(V(lg))", &f, true, &vecs, &refs).is_ok());
    }
}
