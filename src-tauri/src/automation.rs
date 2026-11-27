use serde_json::{json, Value};
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const DEFAULT_PORT: u16 = 47321;

static PENDING: OnceLock<Mutex<HashMap<u64, mpsc::Sender<String>>>> = OnceLock::new();
static NEXT: AtomicU64 = AtomicU64::new(1);

fn pending() -> &'static Mutex<HashMap<u64, mpsc::Sender<String>>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn token() -> String {
    let mut s = String::new();
    for i in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(i ^ std::process::id() as u64);
        s.push_str(&format!("{:016x}", h.finish()));
    }
    s
}

#[tauri::command]
pub fn auto_reply(id: u64, payload: String) {
    if let Some(tx) = pending().lock().unwrap().remove(&id) {
        let _ = tx.send(payload);
    }
}

fn serve(app: AppHandle, stream: TcpStream, tok: String) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(600)));
    let mut out = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let reader = BufReader::new(stream);
    for line in reader.lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Err(e) => json!({"ok": false, "error": format!("JSON invalide: {e}")}).to_string(),
            Ok(req) if req.get("token").and_then(Value::as_str) != Some(tok.as_str()) => {
                json!({"ok": false, "error": "token invalide"}).to_string()
            }
            Ok(req) => {
                let id = NEXT.fetch_add(1, Ordering::SeqCst);
                let (tx, rx) = mpsc::channel();
                pending().lock().unwrap().insert(id, tx);
                let msg = json!({"id": id, "cmd": req.get("cmd").cloned().unwrap_or(Value::Null), "args": req.get("args").cloned().unwrap_or(json!({}))});
                if let Err(e) = app.emit_to("main", "fs-auto", msg) {
                    pending().lock().unwrap().remove(&id);
                    json!({"ok": false, "error": e.to_string()}).to_string()
                } else {
                    match rx.recv_timeout(Duration::from_secs(600)) {
                        Ok(s) => s,
                        Err(_) => {
                            pending().lock().unwrap().remove(&id);
                            json!({"ok": false, "error": "timeout de l'interface"}).to_string()
                        }
                    }
                }
            }
        };
        if out.write_all(reply.as_bytes()).and_then(|_| out.write_all(b"\n")).is_err() {
            break;
        }
    }
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let listener = TcpListener::bind(("127.0.0.1", DEFAULT_PORT)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)));
        let Ok(listener) = listener else { return };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let tok = token();
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = std::fs::create_dir_all(&dir);
            let info = json!({"port": port, "token": tok, "pid": std::process::id()});
            let _ = std::fs::write(dir.join("automation.json"), info.to_string());
        }
        for conn in listener.incoming().flatten() {
            let app = app.clone();
            let tok = tok.clone();
            std::thread::spawn(move || serve(app, conn, tok));
        }
    });
}
