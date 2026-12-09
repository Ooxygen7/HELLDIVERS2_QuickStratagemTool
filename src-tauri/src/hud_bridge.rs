//! One-way, bounded display state. This bridge never accepts input commands.
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Copy, Default, PartialEq)]
pub enum Mode {
    #[default]
    Pending,
    Ocr,
    Mdl3,
}

#[derive(Default, Clone)]
struct Hud {
    mode: Mode,
    visible: bool,
    locked: bool,
    selection: i64,
    width: f64,
    height: f64,
    settings: Value,
    data: Value,
    flash: Option<(i64, Instant, Duration)>,
}

pub struct Bridge {
    state: Arc<Mutex<Hud>>,
    sender: Mutex<Option<mpsc::SyncSender<()>>>,
    path: PathBuf,
    session: String,
}

impl Bridge {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            state: Arc::new(Mutex::new(Hud::default())),
            sender: Mutex::new(None),
            path: data_dir.join("mdl3-hud.txt"),
            session: format!(
                "{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos()
            ),
        }
    }
    pub fn session(&self) -> &str {
        &self.session
    }
    pub fn mode(&self) -> Mode {
        self.state.lock().map(|s| s.mode).unwrap_or(Mode::Pending)
    }
    pub fn visible(&self) -> bool {
        self.state.lock().is_ok_and(|s| s.visible)
    }
    fn change(&self, edit: impl FnOnce(&mut Hud)) -> Result<(), String> {
        {
            let mut state = self.state.lock().map_err(|_| "HUD state unavailable")?;
            edit(&mut state);
        }
        if let Some(sender) = self
            .sender
            .lock()
            .map_err(|_| "HUD worker unavailable")?
            .as_ref()
        {
            let _ = sender.try_send(());
        }
        Ok(())
    }
    pub fn select(&self, mode: Mode) -> Result<(), String> {
        if mode == Mode::Mdl3 {
            let mut sender = self.sender.lock().map_err(|_| "HUD worker unavailable")?;
            if sender.is_none() {
                let (tx, rx) = mpsc::sync_channel(1);
                let state = Arc::clone(&self.state);
                let path = self.path.clone();
                let session = self.session.clone();
                thread::Builder::new()
                    .name("mdl3-hud".into())
                    .spawn(move || {
                        let mut live = false;
                        let mut revision = 0u64;
                        let mut wait = Duration::from_secs(1);
                        loop {
                            let result = if live {
                                rx.recv_timeout(wait)
                            } else {
                                rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                            };
                            if matches!(result, Err(mpsc::RecvTimeoutError::Disconnected)) {
                                break;
                            }
                            let Ok(hud) = state.lock().map(|s| s.clone()) else {
                                break;
                            };
                            live = hud.mode == Mode::Mdl3;
                            revision = revision.wrapping_add(1);
                            // One writer; complete frames only. Lua keeps the previous frame during the short rename gap.
                            let _ = write_frame(&path, &encode(&hud, &session, revision));
                            wait = hud
                                .flash
                                .and_then(|(_, end, _)| end.checked_duration_since(Instant::now()))
                                .map(|left| left.min(Duration::from_secs(1)))
                                .unwrap_or(Duration::from_secs(1));
                            if live {
                                thread::sleep(Duration::from_millis(16));
                            }
                        }
                    })
                    .map_err(|e| e.to_string())?;
                *sender = Some(tx);
            }
        }
        self.change(|s| {
            s.mode = mode;
            s.visible = false;
            s.data = Value::Null;
            s.selection = 0;
            s.flash = None;
        })
    }
    pub fn toggle(&self) -> Result<bool, String> {
        self.change(|s| s.visible = !s.visible)?;
        Ok(self.visible())
    }
    pub fn event(&self, event: &str, value: &Value) -> Result<(), String> {
        self.change(|s| match event {
            "render-overlay" => s.data = value.clone(),
            "selection-changed" => s.selection = value.as_i64().unwrap_or(0).max(0),
            "overlay-settings" => s.settings = value.clone(),
            "overlay-locked" => s.locked = true,
            "overlay-unlocked" => s.locked = false,
            "highlight-item" => {
                s.flash = value["index"]
                    .as_i64()
                    .filter(|i| (0..256).contains(i))
                    .map(|i| {
                        let duration = Duration::from_millis(
                            value["duration"].as_u64().unwrap_or(200).clamp(100, 10_000),
                        );
                        (i, Instant::now() + duration, duration)
                    })
            }
            _ => {}
        })
    }
    pub fn resize(&self, width: f64, height: f64) -> Result<(), String> {
        self.change(|s| {
            s.width = width.clamp(220.0, 800.0);
            s.height = height.clamp(100.0, 1000.0);
        })
    }
}

fn encode(hud: &Hud, session: &str, revision: u64) -> String {
    let active = hud.mode == Mode::Mdl3;
    let (flash, remaining, duration) = hud
        .flash
        .and_then(|(i, until, total)| {
            until.checked_duration_since(Instant::now()).map(|left| {
                (
                    i,
                    left.as_millis().max(1).min(total.as_millis()),
                    total.as_millis(),
                )
            })
        })
        .unwrap_or((-1, 0, 0));
    let mut lines = vec![
        format!("HD2HUD3\t{session}\t{revision}"),
        format!(
            "{}\t{}\t{}\t{flash}\t{remaining}\t{duration}",
            u8::from(active),
            u8::from(active && hud.visible),
            hud.selection.clamp(0, 255),
        ),
    ];
    if active {
        for slot in hud.data.as_array().into_iter().flatten().take(256) {
            let item = &slot["strat"];
            if !item.is_object() {
                continue;
            }
            // Only a resource key crosses the display bridge. Lua resolves it
            // against the packaged allowlist; no paths, names or key sequences.
            let icon = item["hudIcon"]
                .as_str()
                .filter(|key| {
                    !key.is_empty()
                        && key.len() <= 64
                        && key
                            .bytes()
                            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
                })
                .unwrap_or("unknown");
            lines.push(format!("I\t{icon}"));
        }
    }
    lines.push("END".into());
    lines.join("\n") + "\n"
}

fn write_frame(path: &Path, text: &str) -> std::io::Result<()> {
    let temporary = path.with_extension("pending");
    let mut file = fs::File::create(&temporary)?;
    file.write_all(text.as_bytes())?;
    drop(file);
    if fs::rename(&temporary, path).is_err() {
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        fs::rename(temporary, path)?;
    }
    Ok(())
}

pub fn mode(app: &AppHandle) -> Mode {
    app.state::<super::AppState>().hud_bridge.mode()
}

#[tauri::command]
pub async fn select_runtime_mode(
    app: AppHandle,
    state: State<'_, super::AppState>,
    mode: String,
) -> Result<(), String> {
    let mode = match mode.as_str() {
        "mdl3" => Mode::Mdl3,
        "ocr" => Mode::Ocr,
        _ => return Err("Invalid runtime mode".into()),
    };
    let _guard = state
        .window_creation
        .lock()
        .map_err(|_| "Window creation unavailable")?;
    if state.hud_bridge.mode() != Mode::Pending {
        return Err("Restart the trigger to choose another mode".into());
    }
    // Startup has no active shortcuts. cancel_and_wait is reserved for shutdown:
    // it permanently rejects future input reservations for this process.
    super::windows::destroy_window(&app, "overlay")?;
    state.hud_bridge.select(mode)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn execution_animation_stops_on_completion_or_timeout() {
        let bridge = Bridge::new(Path::new("unused"));
        bridge
            .event(
                "highlight-item",
                &serde_json::json!({"index":1,"duration":500}),
            )
            .unwrap();
        let mut hud = bridge.state.lock().unwrap().clone();
        let encoded = encode(&hud, "1-2", 1);
        assert!(encoded.starts_with("HD2HUD3\t"));
        let fields: Vec<_> = encoded.lines().nth(1).unwrap().split('\t').collect();
        assert_eq!(&fields[..4], &["0", "0", "0", "1"]);
        assert!((1..=500).contains(&fields[4].parse::<u64>().unwrap()));
        assert_eq!(fields[5], "500");
        hud.flash = Some((
            1,
            Instant::now() + Duration::from_millis(250),
            Duration::from_millis(500),
        ));
        let encoded = encode(&hud, "1-2", 2);
        let fields: Vec<_> = encoded.lines().nth(1).unwrap().split('\t').collect();
        assert!((1..=250).contains(&fields[4].parse::<u64>().unwrap()));
        assert_eq!(fields[5], "500");
        hud.flash = Some((
            1,
            Instant::now() - Duration::from_millis(1),
            Duration::from_millis(500),
        ));
        assert!(encode(&hud, "1-2", 3).contains("\n0\t0\t0\t-1\t0\t0\n"));
        bridge
            .event(
                "highlight-item",
                &serde_json::json!({"index":-1,"duration":0}),
            )
            .unwrap();
        assert!(bridge.state.lock().unwrap().flash.is_none());
    }
    #[test]
    fn display_frame_is_bounded_and_separates_visibility_from_mode() {
        let mut hud = Hud {
            mode: Mode::Mdl3,
            visible: true,
            selection: 2,
            data: serde_json::json!([{ "strat": {"hudIcon":"orb_airburst", "name":{"zh":"Test"}, "seq":["W","D"]},"hotkey":"F1"}, {"strat":{"hudIcon":"../../other\nEND"}}]),
            ..Hud::default()
        };
        let frame = encode(&hud, "1-2", 1);
        assert!(frame.contains("I\torb_airburst\nI\tunknown\nEND\n"));
        assert!(!frame.contains("Test") && !frame.contains("F1") && !frame.contains("WD"));
        hud.mode = Mode::Ocr;
        let frame = encode(&hud, "1-2", 2);
        assert!(frame.contains("\n0\t0\t"));
        assert!(!frame.contains("I\t"));
    }

    #[test]
    fn maximum_unicode_loadout_stays_within_reader_limit() {
        let row = serde_json::json!({"strat":{"name":{"zh":"😀".repeat(1000)},"seq":vec!["W";32]},"hotkey":"😀".repeat(1000)});
        let hud = Hud {
            mode: Mode::Mdl3,
            data: Value::Array(vec![row; 256]),
            ..Hud::default()
        };
        assert!(encode(&hud, "1-2", u64::MAX).len() <= 65536);
    }
}
