use libloading::Library;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[repr(C)]
struct NgComplex {
    re: f64,
    im: f64,
}

#[repr(C)]
struct VectorInfo {
    v_name: *mut c_char,
    v_type: c_int,
    v_flags: i16,
    v_realdata: *mut f64,
    v_compdata: *mut NgComplex,
    v_length: c_int,
}

type SendChar = unsafe extern "C" fn(*mut c_char, c_int, *mut c_void) -> c_int;
type SendStat = unsafe extern "C" fn(*mut c_char, c_int, *mut c_void) -> c_int;
type ControlledExit = unsafe extern "C" fn(c_int, bool, bool, c_int, *mut c_void) -> c_int;
type BgThreadRunning = unsafe extern "C" fn(bool, c_int, *mut c_void) -> c_int;

type FnInit = unsafe extern "C" fn(
    Option<SendChar>,
    Option<SendStat>,
    Option<ControlledExit>,
    *mut c_void,
    *mut c_void,
    Option<BgThreadRunning>,
    *mut c_void,
) -> c_int;
type FnCommand = unsafe extern "C" fn(*mut c_char) -> c_int;
type FnCirc = unsafe extern "C" fn(*mut *mut c_char) -> c_int;
type FnVecInfo = unsafe extern "C" fn(*mut c_char) -> *mut VectorInfo;
type FnCurPlot = unsafe extern "C" fn() -> *mut c_char;
type FnAllVecs = unsafe extern "C" fn(*mut c_char) -> *mut *mut c_char;
type FnRunning = unsafe extern "C" fn() -> bool;

static LOG: Mutex<Vec<String>> = Mutex::new(Vec::new());
static PROGRESS: AtomicU32 = AtomicU32::new(0);
static EXITED: AtomicBool = AtomicBool::new(false);
static BG_DONE: AtomicBool = AtomicBool::new(false);
const LOG_CAP: usize = 400;

unsafe extern "C" fn cb_char(s: *mut c_char, _id: c_int, _u: *mut c_void) -> c_int {
    if s.is_null() {
        return 0;
    }
    let line = CStr::from_ptr(s).to_string_lossy().into_owned();
    if let Ok(mut log) = LOG.lock() {
        if log.len() >= LOG_CAP {
            log.drain(..LOG_CAP / 2);
        }
        log.push(line);
    }
    0
}

unsafe extern "C" fn cb_stat(s: *mut c_char, _id: c_int, _u: *mut c_void) -> c_int {
    if s.is_null() {
        return 0;
    }
    let txt = CStr::from_ptr(s).to_string_lossy();
    if let Some(pos) = txt.find(':') {
        let tail = txt[pos + 1..].trim().trim_end_matches('%');
        if let Ok(p) = tail.parse::<f32>() {
            PROGRESS.store((p * 10.0) as u32, Ordering::Relaxed);
        }
    }
    0
}

unsafe extern "C" fn cb_exit(_st: c_int, _imm: bool, _quit: bool, _id: c_int, _u: *mut c_void) -> c_int {
    EXITED.store(true, Ordering::SeqCst);
    0
}

unsafe extern "C" fn cb_bg(ended: bool, _id: c_int, _u: *mut c_void) -> c_int {
    if ended {
        BG_DONE.store(true, Ordering::SeqCst);
    }
    0
}

pub struct RawVector {
    pub name: String,
    pub real: Option<Vec<f64>>,
    pub complex: Option<Vec<(f64, f64)>>,
}

pub struct RawPlot {
    pub plot: String,
    pub vectors: Vec<RawVector>,
    pub totals: Vec<(String, f64)>,
}

pub struct Ngspice {
    _lib: Library,
    command: FnCommand,
    circ: FnCirc,
    vec_info: FnVecInfo,
    cur_plot: FnCurPlot,
    all_vecs: FnAllVecs,
    running: FnRunning,
    pub path: PathBuf,
}

unsafe impl Send for Ngspice {}

impl Ngspice {
    pub fn load(path: &Path) -> Result<Self, String> {
        unsafe {
            let lib = open_library(path).map_err(|e| format!("{}: {e}", path.display()))?;
            let init: FnInit = *lib.get(b"ngSpice_Init\0").map_err(|e| e.to_string())?;
            let command: FnCommand = *lib.get(b"ngSpice_Command\0").map_err(|e| e.to_string())?;
            let circ: FnCirc = *lib.get(b"ngSpice_Circ\0").map_err(|e| e.to_string())?;
            let vec_info: FnVecInfo = *lib.get(b"ngGet_Vec_Info\0").map_err(|e| e.to_string())?;
            let cur_plot: FnCurPlot = *lib.get(b"ngSpice_CurPlot\0").map_err(|e| e.to_string())?;
            let all_vecs: FnAllVecs = *lib.get(b"ngSpice_AllVecs\0").map_err(|e| e.to_string())?;
            let running: FnRunning = *lib.get(b"ngSpice_running\0").map_err(|e| e.to_string())?;
            let rc = init(
                Some(cb_char),
                Some(cb_stat),
                Some(cb_exit),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                Some(cb_bg),
                std::ptr::null_mut(),
            );
            if rc != 0 {
                return Err(format!("ngSpice_Init returned {rc}"));
            }
            let ng = Ngspice {
                _lib: lib,
                command,
                circ,
                vec_info,
                cur_plot,
                all_vecs,
                running,
                path: path.to_path_buf(),
            };
            ng.cmd("set nomoremode");
            Ok(ng)
        }
    }

    pub fn cmd(&self, c: &str) -> i32 {
        let cs = CString::new(c).unwrap_or_default();
        unsafe { (self.command)(cs.as_ptr() as *mut c_char) }
    }

    fn is_running(&self) -> bool {
        unsafe { (self.running)() }
    }

    pub fn progress() -> f32 {
        PROGRESS.load(Ordering::Relaxed) as f32 / 10.0
    }

    pub fn take_log() -> Vec<String> {
        LOG.lock().map(|mut l| std::mem::take(&mut *l)).unwrap_or_default()
    }

    pub fn run(&self, lines: &[String], cancel: &AtomicBool) -> Result<RawPlot, String> {
        if EXITED.load(Ordering::SeqCst) {
            return Err("ngspice s'est arrêté, relance l'application".into());
        }
        Self::take_log();
        PROGRESS.store(0, Ordering::Relaxed);
        self.cmd("destroy all");

        let owned: Vec<CString> = lines
            .iter()
            .map(|l| CString::new(l.replace('\0', "")).unwrap_or_default())
            .collect();
        let mut ptrs: Vec<*mut c_char> = owned.iter().map(|c| c.as_ptr() as *mut c_char).collect();
        ptrs.push(std::ptr::null_mut());
        let rc = unsafe { (self.circ)(ptrs.as_mut_ptr()) };
        if rc != 0 {
            let e = self.error_text("Netlist refusée par ngspice");
            self.cmd("remcirc");
            return Err(e);
        }

        BG_DONE.store(false, Ordering::SeqCst);
        self.cmd("bg_run");
        let t0 = Instant::now();
        let mut wait = Duration::from_micros(200);
        loop {
            if BG_DONE.load(Ordering::SeqCst) {
                let t1 = Instant::now();
                while self.is_running() && t1.elapsed() < Duration::from_millis(500) {
                    std::thread::sleep(Duration::from_micros(200));
                }
                break;
            }
            if !self.is_running() && t0.elapsed() > Duration::from_secs(2) {
                break;
            }
            std::thread::sleep(wait);
            wait = (wait * 2).min(Duration::from_millis(10));
            if cancel.load(Ordering::Relaxed) {
                self.cmd("bg_halt");
                let t1 = Instant::now();
                while self.is_running() && t1.elapsed() < Duration::from_secs(3) {
                    std::thread::sleep(Duration::from_millis(10));
                }
                self.cmd("destroy all");
                return Err("Simulation annulée".into());
            }
        }
        PROGRESS.store(1000, Ordering::Relaxed);

        let mut plot = self.collect()?;
        if let Some(num) = plot.plot.strip_prefix("noise").and_then(|n| n.parse::<u32>().ok()) {
            let short = plot.vectors.iter().all(|v| v.real.as_ref().map(|r| r.len() <= 1).unwrap_or(false));
            let other = if short { num.saturating_sub(1) } else { num + 1 };
            let alt = self.collect_named(&format!("noise{other}")).ok();
            let (spec, tot) = if short { (alt, Some(plot)) } else { (Some(plot), alt) };
            let mut spec = spec.ok_or_else(|| "spectre de bruit introuvable".to_string())?;
            if let Some(t) = tot {
                spec.totals = t.vectors.iter().filter_map(|v| v.real.as_ref().and_then(|r| r.first()).map(|x| (v.name.to_ascii_lowercase(), *x))).collect();
            }
            plot = spec;
        }
        self.cmd("destroy all");
        self.cmd("remcirc");
        if plot.vectors.is_empty() || plot.plot.starts_with("const") {
            return Err(self.error_text("Aucun résultat"));
        }
        Ok(plot)
    }

    fn error_text(&self, head: &str) -> String {
        let log = Self::take_log();
        let errs: Vec<&String> = log
            .iter()
            .filter(|l| {
                let s = l.to_ascii_lowercase();
                s.contains("error") || s.contains("singular") || s.contains("abort") || s.contains("warning") || s.contains("unknown")
            })
            .collect();
        let pick: Vec<String> = if errs.is_empty() {
            log.iter().rev().take(8).rev().cloned().collect()
        } else {
            errs.into_iter().take(12).cloned().collect()
        };
        let body = pick
            .iter()
            .map(|l| l.trim_start_matches("stderr ").trim_start_matches("stdout ").to_string())
            .collect::<Vec<_>>()
            .join("\n");
        if body.is_empty() {
            head.to_string()
        } else {
            format!("{head}\n{body}")
        }
    }

    fn collect(&self) -> Result<RawPlot, String> {
        unsafe {
            let cp = (self.cur_plot)();
            if cp.is_null() {
                return Err("Pas de plot courant".into());
            }
            let plot = CStr::from_ptr(cp).to_string_lossy().into_owned();
            self.collect_named(&plot)
        }
    }

    fn collect_named(&self, plot: &str) -> Result<RawPlot, String> {
        unsafe {
            let plot = plot.to_string();
            let cname = CString::new(plot.clone()).unwrap_or_default();
            let cp = cname.as_ptr() as *mut c_char;
            let arr = (self.all_vecs)(cp);
            let mut vectors = Vec::new();
            if !arr.is_null() {
                let mut i = 0;
                loop {
                    let p = *arr.add(i);
                    if p.is_null() {
                        break;
                    }
                    let name = CStr::from_ptr(p).to_string_lossy().into_owned();
                    let full = CString::new(format!("{plot}.{name}")).unwrap_or_default();
                    let vi = (self.vec_info)(full.as_ptr() as *mut c_char);
                    if !vi.is_null() {
                        let v = &*vi;
                        let n = v.v_length.max(0) as usize;
                        if !v.v_realdata.is_null() {
                            let s = std::slice::from_raw_parts(v.v_realdata, n);
                            vectors.push(RawVector { name, real: Some(s.to_vec()), complex: None });
                        } else if !v.v_compdata.is_null() {
                            let s = std::slice::from_raw_parts(v.v_compdata, n);
                            vectors.push(RawVector {
                                name,
                                real: None,
                                complex: Some(s.iter().map(|c| (c.re, c.im)).collect()),
                            });
                        }
                    }
                    i += 1;
                }
            }
            Ok(RawPlot { plot, vectors, totals: vec![] })
        }
    }
}

fn describe(e: &libloading::Error) -> String {
    match std::error::Error::source(e) {
        Some(src) => format!("{e} ({src})"),
        None => e.to_string(),
    }
}

#[cfg(windows)]
unsafe fn open_library(path: &Path) -> Result<Library, String> {
    use libloading::os::windows::{
        Library as WinLib, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_WITH_ALTERED_SEARCH_PATH,
    };
    let raw = path.to_string_lossy().replace('/', "\\");
    let clean = PathBuf::from(raw.strip_prefix(r"\\?\").unwrap_or(raw.as_str()));
    match WinLib::load_with_flags(&clean, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS) {
        Ok(l) => Ok(Library::from(l)),
        Err(e1) => WinLib::load_with_flags(&clean, LOAD_WITH_ALTERED_SEARCH_PATH)
            .map(Library::from)
            .map_err(|e2| format!("{} | {}", describe(&e1), describe(&e2))),
    }
}

#[cfg(not(windows))]
unsafe fn open_library(path: &Path) -> Result<Library, String> {
    Library::new(path).map_err(|e| describe(&e))
}

pub fn candidates(extra: &[PathBuf]) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("FOUSPICE_NGSPICE") {
        v.push(PathBuf::from(p));
    }
    let rels: &[&str] = if cfg!(windows) {
        &[
            "ngspice/Spice64_dll/dll-vs/ngspice.dll",
            "ngspice/dll-vs/ngspice.dll",
            "ngspice/ngspice.dll",
            "ngspice.dll",
        ]
    } else if cfg!(target_os = "macos") {
        &["ngspice/libngspice.dylib", "libngspice.dylib"]
    } else {
        &["ngspice/libngspice.so", "libngspice.so"]
    };
    let mut roots: Vec<PathBuf> = extra.to_vec();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            roots.push(d.to_path_buf());
        }
    }
    roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")));
    for r in &roots {
        for rel in rels {
            v.push(r.join(rel));
        }
    }
    if cfg!(target_os = "linux") {
        v.push(PathBuf::from("/usr/lib/x86_64-linux-gnu/libngspice.so.0"));
        v.push(PathBuf::from("/usr/lib/libngspice.so.0"));
    }
    if cfg!(target_os = "macos") {
        v.push(PathBuf::from("/opt/homebrew/lib/libngspice.dylib"));
        v.push(PathBuf::from("/usr/local/lib/libngspice.dylib"));
    }
    v
}

pub fn load_first(extra: &[PathBuf]) -> Result<Ngspice, String> {
    let mut tried = Vec::new();
    for c in candidates(extra) {
        if c.exists() {
            match Ngspice::load(&c) {
                Ok(ng) => return Ok(ng),
                Err(e) => tried.push(e),
            }
        }
    }
    if tried.is_empty() {
        Err("ngspice introuvable. Lance `npm run setup:ngspice` ou définis FOUSPICE_NGSPICE.".into())
    } else {
        Err(tried.join("\n"))
    }
}
