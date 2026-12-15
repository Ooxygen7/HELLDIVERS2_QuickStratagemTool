//! One-way, bounded display state. This bridge never accepts input commands.
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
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
    radial: Option<(u64, i32, i32)>,
    pointer_stream: bool,
}

// A valid Data Hub snapshot always wins over process detection. When no
// client has responded, keep probing in the background even with HUD hidden.
const HEARTBEAT: Duration = Duration::from_secs(1);
const IDLE_PROBE: Duration = Duration::from_secs(6);
static IDLE: AtomicBool = AtomicBool::new(false);
type WakeSender = mpsc::SyncSender<()>;
static WAKE: OnceLock<std::sync::Weak<WakeSender>> = OnceLock::new();

pub(crate) fn idle() -> bool {
    IDLE.load(Ordering::Acquire)
}
pub(crate) fn wake_if_idle() {
    if idle() {
        if let Some(tx) = WAKE.get().and_then(std::sync::Weak::upgrade) {
            let _ = tx.try_send(());
        }
    }
}

fn should_park(has_snapshot: bool, game_found: Result<bool, String>) -> bool {
    !has_snapshot && matches!(game_found, Ok(false))
}

pub struct Bridge {
    state: Arc<Mutex<Hud>>,
    pub(crate) connected: Arc<AtomicBool>,
    sender: Mutex<Option<Arc<WakeSender>>>,
    path: PathBuf,
    session: String,
}

impl Bridge {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            state: Arc::new(Mutex::new(Hud::default())),
            connected: Arc::new(AtomicBool::new(false)),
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
    pub fn wheel(&self, pointer: Option<(u64, i32, i32)>, stream: bool) -> Result<(), String> {
        self.change(|hud| {
            hud.radial = pointer;
            hud.pointer_stream = stream && pointer.is_some();
        })
    }
    pub fn wheel_slots(&self) -> Option<Vec<u64>> {
        let hud = self.state.lock().ok()?;
        if hud.mode != Mode::Mdl3 || !hud.visible || hud.settings["wheelMode"] != true {
            return None;
        }
        let slots = hud.data.as_array()?;
        if slots.is_empty() || slots.len() > 256 {
            return None;
        }
        slots
            .iter()
            .map(|s| {
                s["strat"]["liveType"]
                    .as_u64()
                    .filter(|id| (1..1_000_000_000).contains(id))
            })
            .collect()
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
                let connected = Arc::clone(&self.connected);
                let path = self.path.clone();
                let session = self.session.clone();
                thread::Builder::new()
                    .name("mdl3-hud".into())
                    .spawn(move || {
                        let mut revision = 0u64;
                        let mut wait = HEARTBEAT;
                        // Allow the mod to observe two revisions before considering standby.
                        let mut probe_at = Instant::now() + IDLE_PROBE;
                        loop {
                            let changed = match rx.recv_timeout(wait) {
                                Ok(()) => true,
                                Err(mpsc::RecvTimeoutError::Timeout) => false,
                                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                            };
                            let responding = connected.load(Ordering::Acquire);
                            if changed || responding {
                                if IDLE.swap(false, Ordering::AcqRel) || responding {
                                    probe_at = Instant::now() + IDLE_PROBE;
                                }
                            } else if Instant::now() >= probe_at {
                                let found = crate::legacy::find_process(|name| {
                                    name.eq_ignore_ascii_case("helldivers2.exe")
                                })
                                .map(|p| p.is_some());
                                probe_at = Instant::now() + IDLE_PROBE;
                                if should_park(connected.load(Ordering::Acquire), found) {
                                    IDLE.store(true, Ordering::Release);
                                    wait = IDLE_PROBE;
                                    continue;
                                }
                                IDLE.store(false, Ordering::Release);
                            }
                            let Ok(hud) = state.lock().map(|s| s.clone()) else {
                                break;
                            };
                            if hud.mode != Mode::Mdl3 {
                                continue;
                            }
                            revision = revision.wrapping_add(1);
                            // One writer; complete frames only. Lua keeps the previous frame during the short rename gap.
                            let _ = write_frame(&path, &encode(&hud, &session, revision));
                            wait = hud
                                .flash
                                .and_then(|(_, end, _)| end.checked_duration_since(Instant::now()))
                                .map(|left| left.min(HEARTBEAT))
                                .unwrap_or(HEARTBEAT);
                            thread::sleep(Duration::from_millis(16));
                        }
                    })
                    .map_err(|e| e.to_string())?;
                let tx = Arc::new(tx);
                let _ = WAKE.set(Arc::downgrade(&tx));
                *sender = Some(tx);
            }
        }
        self.change(|s| {
            s.radial = None;
            s.mode = mode;
            s.visible = false;
            s.data = Value::Null;
            s.selection = 0;
            s.flash = None;
        })
    }
    pub fn toggle(&self) -> Result<bool, String> {
        self.change(|s| {
            s.visible = !s.visible;
            s.radial = None;
        })?;
        Ok(self.visible())
    }
    pub fn event(&self, event: &str, value: &Value) -> Result<(), String> {
        self.change(|s| match event {
            "render-overlay" => s.data = value.clone(),
            "selection-changed" => s.selection = value.as_i64().unwrap_or(0).max(-1),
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
    let slots = hud.data.as_array().into_iter().flatten().take(256);
    let rich = slots
        .clone()
        .any(|s| s["strat"]["liveType"].as_u64().is_some());
    let wheel = active && rich && hud.settings["wheelMode"] == true;
    let version = if wheel && hud.pointer_stream {
        6
    } else if wheel {
        5
    } else if rich {
        4
    } else {
        3
    };
    let mut lines = vec![
        format!("HD2HUD{version}\t{session}\t{revision}"),
        format!(
            "{}\t{}\t{}\t{flash}\t{remaining}\t{duration}",
            u8::from(active),
            u8::from(active && hud.visible),
            hud.selection.clamp(if rich { -1 } else { 0 }, 255),
        ),
    ];
    if wheel {
        let (gesture, x, y) = hud.radial.unwrap_or_default();
        lines.push(format!(
            "R\t{}\t{gesture}\t{x}\t{y}",
            u8::from(hud.radial.is_some())
        ));
    }
    if active {
        for slot in slots {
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
            if rich {
                lines.push(format!(
                    "I\t{icon}\t{}",
                    item["liveType"].as_u64().unwrap_or(0).min(999_999_999)
                ));
            } else {
                lines.push(format!("I\t{icon}"));
            }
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
    fn only_park_when_the_game_and_session_are_both_absent() {
        assert!(should_park(false, Ok(false)));
        assert!(!should_park(true, Ok(false)));
        assert!(!should_park(false, Ok(true)));
        assert!(!should_park(false, Err("process query failed".into())));
    }

    #[test]
    fn radial_frames_bind_the_visible_slot_order_to_one_gesture() {
        let bridge = Bridge::new(Path::new("unused"));
        let mut hud = bridge.state.lock().unwrap();
        hud.mode = Mode::Mdl3;
        hud.visible = true;
        hud.settings = serde_json::json!({"wheelMode":true});
        hud.data = serde_json::json!([{"strat":{"liveType":17,"hudIcon":"laser"}},{"strat":{"liveType":3}}]);
        assert!(encode(&hud, "1-2", 1).contains("R\t0\t0\t0\t0\nI\tlaser\t17\nI\tunknown\t3"));
        drop(hud);
        assert_eq!(bridge.wheel_slots(), Some(vec![17, 3]));
        bridge.wheel(Some((45, 102, -70)), false).unwrap();
        assert!(encode(&bridge.state.lock().unwrap(), "1-2", 2).contains("R\t1\t45\t102\t-70\n"));
        bridge.wheel(Some((45, 102, -70)), true).unwrap();
        assert!(encode(&bridge.state.lock().unwrap(), "1-2", 3).starts_with("HD2HUD6\t"));
        bridge.wheel(None, false).unwrap();
        assert!(encode(&bridge.state.lock().unwrap(), "1-2", 4).starts_with("HD2HUD5\t"));
        bridge.toggle().unwrap();
        assert_eq!(bridge.wheel_slots(), None);
        bridge.toggle().unwrap();
        assert!(bridge.state.lock().unwrap().radial.is_none());
        bridge
            .event("overlay-settings", &serde_json::json!({"wheelMode":false}))
            .unwrap();
        assert!(encode(&bridge.state.lock().unwrap(), "1-2", 3).starts_with("HD2HUD4\t"));
    }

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
