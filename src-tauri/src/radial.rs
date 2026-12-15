//! MDL3 draws a virtual pointer. Only mouse motion and the dedicated hold
//! key are consumed; the game keeps focus and receives physical movement keys.
use std::{
    f64::consts::TAU,
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
        mpsc, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use windows::{
    core::{w, PWSTR},
    Win32::{
        Foundation::{CloseHandle, COLORREF, HANDLE, HWND, POINT, RECT},
        Graphics::Gdi::ClientToScreen,
        System::Threading::{
            CreateWaitableTimerExW, OpenProcess, QueryFullProcessImageNameW, SetWaitableTimer,
            WaitForSingleObject, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, PROCESS_NAME_FORMAT,
            PROCESS_QUERY_LIMITED_INFORMATION, TIMER_ALL_ACCESS,
        },
        UI::{
            Accessibility::HWINEVENTHOOK, Input::KeyboardAndMouse::GetAsyncKeyState,
            WindowsAndMessaging::*,
        },
    },
};

static BINDING: AtomicU32 = AtomicU32::new(0);
static LOCK_CAMERA: AtomicBool = AtomicBool::new(false);
static SHIELD: AtomicUsize = AtomicUsize::new(0);
static CONSUMED: AtomicBool = AtomicBool::new(false);
// VK codes fit in a byte. Pad holds also encode their originating slot
// so a second controller cannot steer or release the gesture.
const PAD_FLAG: u32 = 1 << 24;
static PAD_POINTER: AtomicU64 = AtomicU64::new(0);
static HELD: AtomicU32 = AtomicU32::new(0);
static GAME: AtomicUsize = AtomicUsize::new(0);
static CAPTURE: AtomicUsize = AtomicUsize::new(0);
static POINTER: AtomicU64 = AtomicU64::new(0);
static NEXT_GESTURE: AtomicU64 = AtomicU64::new(0);
enum Work {
    Open(Hold),
    Refresh,
    Stop,
}
static WORKER: OnceLock<mpsc::SyncSender<Work>> = OnceLock::new();

#[derive(Clone, Copy)]
struct Hold {
    key: &'static str,
    game: usize,
    generation: u64,
    gesture: u64,
}

pub fn prepare(app: &AppHandle) -> Result<(), String> {
    if WORKER.get().is_some() {
        return Ok(());
    }
    let (tx, rx) = mpsc::sync_channel(8);
    let app = app.clone();
    thread::Builder::new()
        .name("mdl3-wheel".into())
        .spawn(move || worker_loop(&app, rx))
        .map_err(|e| e.to_string())?;
    // Concurrent initializations drop the redundant sender and its worker exits.
    let _ = WORKER.set(tx);
    Ok(())
}
pub fn shutdown() {
    cancel();
    set_binding(None);
    if let Some(tx) = WORKER.get() {
        let _ = tx.send(Work::Stop);
    }
}
fn wake_worker() {
    if let Some(tx) = WORKER.get() {
        let _ = tx.try_send(Work::Refresh);
    }
}
pub fn set_camera_lock(locked: bool) {
    if LOCK_CAMERA.swap(locked, Ordering::AcqRel) != locked {
        cancel();
        wake_worker();
    }
}
pub fn set_binding(key: Option<&str>) {
    let vk = key
        .and_then(crate::input::filter_virtual_key)
        .map(u32::from)
        .or_else(|| {
            key.and_then(crate::gamepad::button)
                .map(|(_, bit)| PAD_FLAG | bit)
        })
        .unwrap_or(0);
    if BINDING.swap(vk, Ordering::AcqRel) != vk {
        cancel();
        refresh_foreground();
        wake_worker();
    }
}
// Called on foreground changes, never on every key or mouse movement.
pub fn refresh_foreground() {
    let bound = BINDING.load(Ordering::Acquire) != 0;
    let game = if bound || crate::hud_bridge::idle() {
        game_window()
    } else {
        None
    };
    if game.is_some() {
        crate::hud_bridge::wake_if_idle();
    }
    let window = game.filter(|_| bound).map(|h| h.0 as usize).unwrap_or(0);
    if GAME.swap(window, Ordering::AcqRel) != window {
        cancel();
        wake_worker();
    }
}
pub unsafe extern "system" fn foreground_changed(
    _: HWINEVENTHOOK,
    _: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    let shield = SHIELD.load(Ordering::Acquire);
    if shield != 0 && hwnd.0 as usize == shield {
        return;
    }
    // Cancel even on a quick switch away and back before the worker polls.
    if active() && CAPTURE.load(Ordering::Acquire) != hwnd.0 as usize {
        cancel();
    }
    refresh_foreground();
}
// Only camera-lock mode needs a Windows activation grant. In movement mode the
// worker sleeps until the existing keyboard hook sees the configured physical key.
fn worker_loop(app: &AppHandle, rx: mpsc::Receiver<Work>) {
    use tauri::Emitter;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_NOREPEAT, MOD_SHIFT,
    };
    let mut bound = 0;
    let mut registered = [false; 2];
    loop {
        let binding = BINDING.load(Ordering::Acquire);
        let vk = if binding < PAD_FLAG
            && GAME.load(Ordering::Acquire) != 0
            && LOCK_CAMERA.load(Ordering::Acquire)
        {
            binding
        } else {
            0
        };
        if vk != bound {
            for (i, flags) in [MOD_NOREPEAT, MOD_NOREPEAT | MOD_SHIFT]
                .into_iter()
                .enumerate()
            {
                // SAFETY: each registration and its message queue belong to this worker.
                unsafe {
                    if registered[i] {
                        let _ = UnregisterHotKey(None, 1 + i as i32);
                    }
                    registered[i] =
                        vk != 0 && RegisterHotKey(None, 1 + i as i32, flags, vk).is_ok();
                }
            }
            if vk != 0 && registered.contains(&false) {
                let _ = app.emit_to("main", "wheel-binding-error", ());
            }
            bound = vk;
        }
        if bound != 0 && registered.contains(&true) {
            let mut msg = MSG::default();
            // SAFETY: only retrieve this thread's WM_HOTKEY messages.
            if unsafe { PeekMessageW(&mut msg, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE) }.as_bool()
                && (1..=2).contains(&msg.wParam.0)
            {
                let key = crate::hooks::wheel_key();
                if let Some(key) = key.filter(|key| {
                    crate::input::filter_virtual_key(key).map(u32::from) == Some(bound)
                }) {
                    let game = GAME.load(Ordering::Acquire);
                    if game != 0 && foreground_is(game) && HELD.load(Ordering::Acquire) == bound {
                        let hold = new_hold(key, game);
                        run(app, hold);
                    }
                }
            }
        }
        let work = if registered.contains(&true) {
            match rx.recv_timeout(Duration::from_millis(10)) {
                Ok(w) => w,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            }
        } else {
            match rx.recv() {
                Ok(w) => w,
                Err(_) => break,
            }
        };
        match work {
            Work::Open(hold) => {
                run(app, hold);
            }
            Work::Refresh => {}
            Work::Stop => break,
        }
    }
    // The OS also releases these when their registering thread exits.
}
fn new_hold(key: &'static str, game: usize) -> Hold {
    Hold {
        key,
        game,
        generation: GENERATION.load(Ordering::Acquire),
        gesture: NEXT_GESTURE.fetch_add(1, Ordering::AcqRel) + 1,
    }
}
pub fn active() -> bool {
    CAPTURE.load(Ordering::Acquire) != 0
}
static GENERATION: AtomicU64 = AtomicU64::new(0);
pub fn cancel() {
    GENERATION.fetch_add(1, Ordering::AcqRel);
    let _ = HELD.fetch_update(Ordering::AcqRel, Ordering::Acquire, |code| {
        (code >= PAD_FLAG).then_some(0)
    });
    CAPTURE.store(0, Ordering::Release);
}
fn stick_pointer(x: i16, y: i16) -> (i32, i32) {
    let x = f64::from(x);
    let y = -f64::from(y);
    let radius = x.hypot(y);
    if radius < 10000.0 {
        return (0, 0);
    }
    (
        (148.0 * x / radius).round() as i32,
        (148.0 * y / radius).round() as i32,
    )
}

pub fn gamepad_lost(slot: u32) {
    let held = HELD.load(Ordering::Acquire);
    if held >= PAD_FLAG && held >> 25 == slot {
        cancel();
    }
}

pub fn gamepad_sample(slot: u32, held: u32, rising: u32, x: i16, y: i16) {
    let binding = BINDING.load(Ordering::Acquire);
    if binding < PAD_FLAG {
        return;
    }
    let bit = binding & !PAD_FLAG;
    let code = binding | (slot << 25);
    let current = HELD.load(Ordering::Acquire);
    if current == code {
        let (x, y) = stick_pointer(x, y);
        PAD_POINTER.store(packed(x, y), Ordering::Release);
        if held & bit == 0 {
            let _ = HELD.compare_exchange(code, 0, Ordering::AcqRel, Ordering::Acquire);
        }
        return;
    }
    if current != 0 || rising & bit == 0 {
        return;
    }
    let Some(sender) = WORKER.get() else {
        return;
    };
    let Some(&(key, _)) = crate::gamepad::BUTTONS
        .iter()
        .find(|(_, mask)| *mask == bit)
    else {
        return;
    };
    let game = GAME.load(Ordering::Acquire);
    if game == 0 || !foreground_is(game) {
        return;
    }
    let gesture = new_hold(key, game);
    let (x, y) = stick_pointer(x, y);
    PAD_POINTER.store(packed(x, y), Ordering::Release);
    HELD.store(code, Ordering::Release);
    if binding != BINDING.load(Ordering::Acquire) || sender.try_send(Work::Open(gesture)).is_err() {
        let _ = HELD.compare_exchange(code, 0, Ordering::AcqRel, Ordering::Acquire);
    }
}

pub fn key_edge(key: &'static str, code: u32, down: bool) -> bool {
    if code == 0 {
        return false;
    }
    if HELD.load(Ordering::Acquire) == code {
        if !down {
            HELD.store(0, Ordering::Release);
        }
        return CONSUMED.load(Ordering::Acquire);
    }
    if !down || BINDING.load(Ordering::Acquire) != code {
        return false;
    }
    let game = GAME.load(Ordering::Acquire);
    if game == 0 || !foreground_is(game) {
        return false;
    }
    let Some(sender) = WORKER.get() else {
        return false;
    };
    let consume = !LOCK_CAMERA.load(Ordering::Acquire);
    CONSUMED.store(consume, Ordering::Release);
    HELD.store(code, Ordering::Release);
    if consume && sender.try_send(Work::Open(new_hold(key, game))).is_err() {
        HELD.store(0, Ordering::Release);
        return false;
    }
    consume
}

pub fn foreground_is(window: usize) -> bool {
    // SAFETY: this read-only desktop query takes no arguments.
    unsafe { GetForegroundWindow().0 as usize == window }
}
fn game_window() -> Option<HWND> {
    // SAFETY: the foreground handle is borrowed. The process is opened only
    // for its image name; the buffer is live and the handle closed on all paths.
    unsafe {
        let w = GetForegroundWindow();
        if w.is_invalid() {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(w, Some(&mut pid));
        let proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let result = QueryFullProcessImageNameW(
            proc,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(proc);
        result.ok()?;
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit('\\')
            .next()?
            .eq_ignore_ascii_case("helldivers2.exe")
            .then_some(w)
    }
}

// Coordinates are published as one pair. The low-level mouse hook is the
// single writer during a capture. Keep target-window checks off the idle path.
fn packed(x: i32, y: i32) -> u64 {
    ((x as u32 as u64) << 32) | y as u32 as u64
}
fn unpack(p: u64) -> (i32, i32) {
    ((p >> 32) as i32, p as i32)
}
pub fn mouse_move(next: POINT) -> bool {
    let game = CAPTURE.load(Ordering::Acquire);
    if game == 0
        || BINDING.load(Ordering::Acquire) >= PAD_FLAG
        || SHIELD.load(Ordering::Acquire) != 0
        || !foreground_is(game)
    {
        return false;
    }
    let mut current = POINT::default();
    // SAFETY: Windows fills our local POINT before the pending move is delivered.
    if unsafe { GetCursorPos(&mut current) }.is_err() {
        return false;
    }
    let dx = next.x.saturating_sub(current.x);
    let dy = next.y.saturating_sub(current.y);
    POINTER
        .fetch_update(Ordering::AcqRel, Ordering::Acquire, |p| {
            let (x, y) = unpack(p);
            Some(packed(
                x.saturating_add(dx).clamp(-65536, 65536),
                y.saturating_add(dy).clamp(-65536, 65536),
            ))
        })
        .ok();
    true
}
// The optional camera lock retains the previous focus-based behavior for
// games that read raw mouse input independently of legacy mouse messages.
struct FocusShield {
    window: HWND,
    game: HWND,
    center: POINT,
    original: POINT,
    moved: bool,
}
impl FocusShield {
    fn open(game: HWND, width: i32, height: i32) -> Option<Self> {
        // SAFETY: create a predefined window on this thread, only while the
        // game owns focus. Drop restores the original cursor and window.
        unsafe {
            let mut pos = POINT::default();
            ClientToScreen(game, &mut pos).ok().ok()?;
            let mut original = POINT::default();
            GetCursorPos(&mut original).ok()?;
            let window = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
                w!("STATIC"),
                w!("HD2 radial input"),
                WS_POPUP,
                pos.x,
                pos.y,
                width,
                height,
                None,
                None,
                None,
                None,
            )
            .ok()?;
            let center = POINT {
                x: pos.x + width / 2,
                y: pos.y + height / 2,
            };
            let mut shield = Self {
                window,
                game,
                center,
                original,
                moved: false,
            };
            SetLayeredWindowAttributes(window, COLORREF(0), 1, LWA_ALPHA).ok()?;
            SHIELD.store(window.0 as usize, Ordering::Release);
            let _ = ShowWindow(window, SW_SHOWNOACTIVATE);
            if !foreground_is(game.0 as usize)
                || !SetForegroundWindow(window).as_bool()
                || !foreground_is(window.0 as usize)
            {
                return None;
            }
            SetCursorPos(center.x, center.y).ok()?;
            ShowCursor(false);
            shield.moved = true;
            Some(shield)
        }
    }
    fn pointer(&self) -> Option<(i32, i32)> {
        // SAFETY: only dispatch messages for the window that this thread owns.
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, Some(self.window), 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&msg);
            }
            if !foreground_is(self.window.0 as usize) || IsIconic(self.game).as_bool() {
                return None;
            }
            let mut pos = POINT::default();
            GetCursorPos(&mut pos).ok()?;
            Some((pos.x - self.center.x, pos.y - self.center.y))
        }
    }
}
impl Drop for FocusShield {
    fn drop(&mut self) {
        // SAFETY: never reclaim focus after the player switches applications.
        unsafe {
            if self.moved {
                ShowCursor(true);
            }
            if foreground_is(self.window.0 as usize) {
                if self.moved {
                    let _ = SetCursorPos(self.original.x, self.original.y);
                }
                let _ = SetForegroundWindow(self.game);
            }
            let _ = DestroyWindow(self.window);
        }
        SHIELD.store(0, Ordering::Release);
    }
}
struct Capture {
    game: usize,
    scale: f64,
    shield: Option<FocusShield>,
}
impl Capture {
    fn open(game: usize) -> Option<Self> {
        let hwnd = HWND(game as *mut _);
        let mut rect = RECT::default();
        // SAFETY: query a borrowed window without changing its state.
        unsafe { GetClientRect(hwnd, &mut rect) }.ok()?;
        if rect.bottom < 200 || rect.right < 200 || !foreground_is(game) {
            return None;
        }
        let shield =
            if BINDING.load(Ordering::Acquire) < PAD_FLAG && LOCK_CAMERA.load(Ordering::Acquire) {
                Some(FocusShield::open(hwnd, rect.right, rect.bottom)?)
            } else {
                None
            };
        POINTER.store(0, Ordering::Release);
        CAPTURE.store(game, Ordering::Release);
        Some(Self {
            game,
            scale: 1080.0 / f64::from(rect.bottom),
            shield,
        })
    }
    fn pointer(&self) -> Option<(i32, i32)> {
        if !active() {
            return None;
        }
        let (x, y) = if let Some(shield) = &self.shield {
            shield.pointer()?
        } else {
            if !foreground_is(self.game) {
                return None;
            }
            if BINDING.load(Ordering::Acquire) >= PAD_FLAG {
                return Some(unpack(PAD_POINTER.load(Ordering::Acquire)));
            }
            unpack(POINTER.load(Ordering::Acquire))
        };
        Some((
            (f64::from(x) * self.scale).round() as i32,
            (f64::from(y) * self.scale).round() as i32,
        ))
    }
}
impl Drop for Capture {
    fn drop(&mut self) {
        CAPTURE.store(0, Ordering::Release);
    }
}

fn sector(x: i32, y: i32, count: usize) -> Option<usize> {
    let distance = f64::from(x).hypot(f64::from(y));
    if count == 0 || !(64.0..=232.0).contains(&distance) {
        return None;
    }
    let turn = f64::from(x).atan2(-f64::from(y)) / TAU;
    Some(((turn * count as f64 + 0.5).floor() as i32).rem_euclid(count as i32) as usize)
}
fn held(vk: i32) -> bool {
    // SAFETY: queries a supported virtual-key code, no pointers are passed.
    unsafe { GetAsyncKeyState(vk) < 0 }
}

// Only an open wheel owns a timer. A private waitable timer avoids changing
// the timer resolution of the whole process or the desktop.
struct PointerTimer(Option<HANDLE>);
impl PointerTimer {
    fn new() -> Self {
        // SAFETY: unnamed timer, no callbacks, strictly local handle lifetime.
        let timer = unsafe {
            CreateWaitableTimerExW(
                None,
                None,
                CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                TIMER_ALL_ACCESS.0,
            )
        }
        .ok();
        Self(timer)
    }
    fn wait(&self) {
        if let Some(timer) = self.0 {
            // SAFETY: the owned timer uses a relative due time in 100 ns units.
            unsafe {
                if SetWaitableTimer(timer, &-40_000i64, 0, None, None, false).is_ok() {
                    WaitForSingleObject(timer, 12);
                    return;
                }
            }
        }
        thread::sleep(Duration::from_millis(4));
    }
}
impl Drop for PointerTimer {
    fn drop(&mut self) {
        if let Some(timer) = self.0 {
            // SAFETY: release the timer created and owned by this gesture.
            let _ = unsafe { CloseHandle(timer) };
        }
    }
}

fn wheel_gain(path: &Path, session: &str) -> Option<u16> {
    let file = fs::File::open(path).ok()?;
    let mut text = String::new();
    file.take(129).read_to_string(&mut text).ok()?;
    if text.len() > 128 {
        return None;
    }
    let (token, value) = text.strip_suffix('\n')?.split_once('\t')?;
    let gain = value.parse::<u16>().ok()?;
    (token == session && (25..=300).contains(&gain)).then_some(gain)
}

fn scaled_pointer(x: i32, y: i32, gain: u16) -> (i32, i32) {
    let scale = |n: i32| {
        (f64::from(n) * f64::from(gain) / 100.)
            .round()
            .clamp(-4096., 4096.) as i32
    };
    (scale(x), scale(y))
}

struct PointerStream {
    file: fs::File,
    prefix: String,
    record: String,
    sequence: u32,
}
impl PointerStream {
    fn open(path: &Path, session: &str, gesture: u64) -> std::io::Result<Self> {
        Ok(Self {
            file: fs::File::create(path)?,
            prefix: format!("{session}\t{gesture}\t"),
            record: String::with_capacity(128),
            sequence: 0,
        })
    }
    fn publish(&mut self, x: i32, y: i32) -> std::io::Result<()> {
        use std::fmt::Write as _;
        self.sequence = self.sequence.wrapping_add(1);
        self.record.clear();
        let seq = self.sequence;
        writeln!(
            self.record,
            "{}{seq:08x}\t{x:+05}\t{y:+05}\t{seq:08x}",
            self.prefix
        )
        .expect("format into string");
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(self.record.as_bytes())
    }
}

fn run(app: &AppHandle, hold: Hold) -> Option<()> {
    let Hold {
        key,
        game,
        gesture,
        generation,
    } = hold;
    let same_hold = || {
        generation == GENERATION.load(Ordering::Acquire)
            && gesture == NEXT_GESTURE.load(Ordering::Acquire)
    };
    let state = app.state::<crate::AppState>();
    let bridge = &state.hud_bridge;
    if !crate::hooks::wheel_enabled(key) {
        return None;
    }
    let ids = bridge.wheel_slots()?;
    if !same_hold() || !foreground_is(game) {
        return None;
    }
    // Older HUDs cannot draw a wheel. Require an acknowledgement from the
    // current game/client session before capturing the player's pointer.
    let lease = state.data_dir.join("mdl3-wheel-ready.txt");
    let ready = || {
        fs::metadata(&lease).ok().is_some_and(|m| {
            m.len() < 128
                && m.modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|a| a < Duration::from_secs(3))
        }) && fs::read_to_string(&lease).ok().as_deref() == Some(bridge.session())
    };
    if !ready() || HELD.load(Ordering::Acquire) == 0 || !same_hold() {
        return None;
    }
    let gain_file = state.data_dir.join("mdl3-wheel-settings.txt");
    let gain = wheel_gain(&gain_file, bridge.session());
    let mut stream = gain.and_then(|_| {
        PointerStream::open(
            &state.data_dir.join("mdl3-wheel-pointer.txt"),
            bridge.session(),
            gesture,
        )
        .ok()
    });
    let gain = if crate::gamepad::button(key).is_some() {
        100
    } else {
        gain.unwrap_or(100)
    };
    let mut streaming = false;
    let timer = PointerTimer::new();
    let capture = Capture::open(game)?;
    let shown = state.data_dir.join("mdl3-wheel-shown.txt");
    let opened = Instant::now();
    let acknowledgement = format!("{}\t{gesture}", bridge.session());
    let mut drawn = false;
    let mut last = None;
    let mut checked = Instant::now();
    let picked = loop {
        if !same_hold() || held(0x1b) {
            break None;
        }
        if !drawn && opened.elapsed() > Duration::from_millis(750) {
            break None;
        }
        if checked.elapsed() >= Duration::from_millis(150) {
            if bridge.wheel_slots().as_ref() != Some(&ids) || !ready() {
                break None;
            }
            checked = Instant::now();
        }
        let Some((x, y)) = capture.pointer() else {
            break None;
        };
        let (x, y) = scaled_pointer(x, y, gain);
        if HELD.load(Ordering::Acquire) == 0 {
            if !drawn && fs::read_to_string(&shown).ok().as_ref() != Some(&acknowledgement) {
                break None;
            }
            break sector(x, y, ids.len()).map(|idx| ids[idx]);
        }
        let pos = (x, y);
        if last != Some(pos) {
            if let Some(writer) = &mut stream {
                if writer.publish(x, y).is_err() {
                    stream = None;
                }
            }
            // HUD6 carries the gesture and inventory once. The fast pointer
            // channel has exactly one writer; old HUDs still receive HUD5.
            if (last.is_none() || stream.is_none())
                && bridge
                    .wheel(Some((gesture, x, y)), stream.is_some())
                    .is_err()
            {
                break None;
            }
            streaming = stream.is_some();
            last = Some(pos);
        }
        if !drawn {
            drawn = fs::read_to_string(&shown).ok().as_ref() == Some(&acknowledgement);
        }
        if streaming {
            timer.wait()
        } else {
            thread::sleep(Duration::from_millis(8));
        }
    };
    let _ = bridge.wheel(None, false);
    drop(capture);
    if let Some(id) = picked {
        if same_hold()
            && foreground_is(game)
            && bridge.wheel_slots().as_ref() == Some(&ids)
            && ready()
        {
            crate::hooks::commit_wheel(app, key, id, game);
        }
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "uses a foreground Windows test window and real system keyboard/mouse input"]
    fn running_and_strafing_keep_foreground_input_during_wheel() {
        use windows::{
            core::w,
            Win32::{
                Foundation::{LPARAM, WPARAM},
                System::Threading::GetCurrentThreadId,
                UI::Input::{
                    KeyboardAndMouse::*, RegisterRawInputDevices, RAWINPUTDEVICE,
                    RAWINPUTDEVICE_FLAGS,
                },
            },
        };
        fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        dwFlags: if up {
                            KEYEVENTF_KEYUP
                        } else {
                            Default::default()
                        },
                        ..Default::default()
                    },
                },
            }
        }
        fn movement() -> INPUT {
            INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dx: 12,
                        dy: -4,
                        dwFlags: MOUSEEVENTF_MOVE,
                        ..Default::default()
                    },
                },
            }
        }
        fn send(events: &[INPUT]) {
            // SAFETY: every union payload above matches the INPUT discriminant.
            let sent = unsafe { SendInput(events, std::mem::size_of::<INPUT>() as i32) };
            assert_eq!(sent, events.len() as u32);
        }
        fn pump() -> Vec<MSG> {
            let mut out = Vec::new();
            let start = Instant::now();
            while start.elapsed() < Duration::from_millis(50) {
                let mut msg = MSG::default();
                // SAFETY: MSG belongs to this thread and is filled before dispatch.
                unsafe {
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        out.push(msg);
                        DispatchMessageW(&msg);
                    }
                }
                thread::sleep(Duration::from_millis(1));
            }
            out
        }
        const W: VIRTUAL_KEY = VIRTUAL_KEY(0x57);
        const D: VIRTUAL_KEY = VIRTUAL_KEY(0x44);
        // SAFETY: windows and mouse registration belong only to this test process.
        unsafe {
            // The test window models a game without a text input/IME context.
            #[link(name = "imm32")]
            extern "system" {
                fn ImmDisableIME(thread_id: u32) -> i32;
            }
            ImmDisableIME(GetCurrentThreadId());
            assert!(
                game_window().is_none(),
                "run interactive wheel tests after leaving the game"
            );
            let saved = GetForegroundWindow();
            let mut cursor = POINT::default();
            GetCursorPos(&mut cursor).unwrap();
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("HD2 keyboard input test"),
                WS_POPUP | WS_VISIBLE,
                200,
                200,
                640,
                480,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let (tx, rx) = mpsc::channel();
            let (ready, started) = mpsc::sync_channel(1);
            let worker = thread::spawn(move || {
                // SAFETY: this call returns the id of this hook thread.
                tx.send(GetCurrentThreadId()).unwrap();
                crate::hooks::run_message_loop(ready);
            });
            let tid = rx.recv().unwrap();
            struct Cleanup(HWND, HWND, POINT, u32);
            impl Drop for Cleanup {
                fn drop(&mut self) {
                    cancel();
                    BINDING.store(0, Ordering::Release);
                    HELD.store(0, Ordering::Release);
                    // SAFETY: restore test-owned input, window, and hook thread.
                    unsafe {
                        let keys = [
                            key(W, true),
                            key(D, true),
                            key(VK_LSHIFT, true),
                            key(VK_F23, true),
                        ];
                        SendInput(&keys, std::mem::size_of::<INPUT>() as i32);
                        let _ = PostThreadMessageW(self.3, WM_QUIT, WPARAM(0), LPARAM(0));
                        let _ = DestroyWindow(self.0);
                        let _ = SetForegroundWindow(self.1);
                        let _ = SetCursorPos(self.2.x, self.2.y);
                    }
                }
            }
            let cleanup = Cleanup(hwnd, saved, cursor, tid);
            started.recv().unwrap().unwrap();
            // Grant this test process foreground activation through a separate,
            // test-only F24 hotkey before sending any movement keys.
            RegisterHotKey(None, 77, MOD_NOREPEAT, u32::from(VK_F24.0)).unwrap();
            send(&[key(VK_F24, false), key(VK_F24, true)]);
            assert!(pump().iter().any(|m| m.message == WM_HOTKEY));
            UnregisterHotKey(None, 77).unwrap();
            assert!(SetForegroundWindow(hwnd).as_bool() || foreground_is(hwnd.0 as usize));
            SetCursorPos(430, 390).unwrap();
            RegisterRawInputDevices(
                &[RAWINPUTDEVICE {
                    usUsagePage: 1,
                    usUsage: 2,
                    dwFlags: RAWINPUTDEVICE_FLAGS(0),
                    hwndTarget: hwnd,
                }],
                std::mem::size_of::<RAWINPUTDEVICE>() as u32,
            )
            .unwrap();
            pump();
            let (sender, gestures) = mpsc::sync_channel(1);
            assert!(WORKER.set(sender).is_ok());
            BINDING.store(u32::from(VK_F23.0), Ordering::Release);
            GAME.store(hwnd.0 as usize, Ordering::Release);
            let keyboard = |messages: &[MSG]| {
                messages
                    .iter()
                    .filter(|m| m.message == WM_KEYDOWN || m.message == WM_KEYUP)
                    .map(|m| (m.wParam.0 as u16, m.message == WM_KEYDOWN))
                    .collect::<Vec<_>>()
            };
            send(&[
                movement(),
                key(VK_LSHIFT, false),
                key(W, false),
                key(VK_F23, false),
                key(VK_F23, false),
            ]);
            let baseline = pump();
            assert!(
                baseline.iter().any(|m| m.message == WM_INPUT),
                "baseline raw mouse"
            );
            assert_eq!(keyboard(&baseline), vec![(VK_SHIFT.0, true), (W.0, true)]);
            let Work::Open(gesture) = gestures.try_recv().unwrap() else {
                panic!("missing wheel gesture")
            };
            assert_eq!(gesture.key, "F23");
            assert!(gestures.try_recv().is_err(), "repeat");
            let cap = Capture::open(gesture.game).unwrap();
            assert!(held(VK_SHIFT.0 as i32) && held(W.0 as i32));
            assert_eq!(cap.pointer(), Some((0, 0)));
            send(&[
                movement(),
                key(W, true),
                key(D, false),
                key(VK_LSHIFT, true),
                key(VK_LSHIFT, false),
            ]);
            let during = pump();
            assert_eq!(
                keyboard(&during),
                vec![
                    (W.0, false),
                    (D.0, true),
                    (VK_SHIFT.0, false),
                    (VK_SHIFT.0, true)
                ]
            );
            assert!(
                !during.iter().any(|m| m.message == WM_MOUSEMOVE),
                "movement-mode suppresses legacy camera motion"
            );
            // Windows raw input is a separate path, so keep an explicit focus
            // shield for installations where the game uses it for camera look.
            let (x, y) = cap.pointer().unwrap();
            assert!(x > 0 && y < 0);
            assert!(foreground_is(gesture.game));
            send(&[key(VK_F23, true)]);
            assert!(keyboard(&pump()).is_empty());
            assert_eq!(HELD.load(Ordering::Acquire), 0);
            drop(cap);
            send(&[movement(), key(D, true), key(VK_LSHIFT, true)]);
            let after = pump();
            assert!(
                after.iter().any(|m| m.message == WM_INPUT),
                "raw mouse restored"
            );
            assert_eq!(keyboard(&after), vec![(D.0, false), (VK_SHIFT.0, false)]);
            LOCK_CAMERA.store(true, Ordering::Release);
            let shield = Capture::open(gesture.game).expect("camera lock");
            assert!(!foreground_is(gesture.game));
            drop(shield);
            assert!(foreground_is(gesture.game));

            // A pad hold does not activate the keyboard focus shield. Only
            // the pad which opened the wheel can steer, release, or cancel.
            // Let the foreground callback clear the mock game after the
            // shield closes. This test HWND is not a real game process.
            pump();
            while let Ok(message) = gestures.try_recv() {
                assert!(matches!(message, Work::Refresh));
            }
            GAME.store(hwnd.0 as usize, Ordering::Release);
            BINDING.store(PAD_FLAG | 128, Ordering::Release);
            gamepad_sample(1, 128, 128, 0, i16::MAX);
            let Work::Open(pad) = gestures.try_recv().unwrap() else {
                panic!("pad wheel");
            };
            let capture = Capture::open(pad.game).unwrap();
            assert_eq!(capture.pointer(), Some((0, -148)));
            gamepad_sample(0, 0, 0, 0, 0);
            gamepad_lost(0);
            assert_eq!(capture.pointer(), Some((0, -148)));
            gamepad_sample(1, 128, 0, i16::MAX, 0);
            assert_eq!(capture.pointer(), Some((148, 0)));
            gamepad_sample(1, 0, 0, 0, 0);
            assert_eq!(capture.pointer(), Some((0, 0)));
            assert_eq!(HELD.load(Ordering::Acquire), 0);
            drop(capture);
            gamepad_sample(1, 128, 128, i16::MAX, 0);
            let Work::Open(pad) = gestures.try_recv().unwrap() else {
                panic!("reopen");
            };
            let capture = Capture::open(pad.game).unwrap();
            gamepad_lost(1);
            assert_eq!(capture.pointer(), None);
            assert_ne!(GENERATION.load(Ordering::Acquire), pad.generation);
            assert_eq!(HELD.load(Ordering::Acquire), 0);
            drop(capture);
            drop(cleanup);
            worker.join().unwrap();
        }
    }

    #[test]
    fn wheel_stream_and_release_use_the_same_scaled_coordinates() {
        let path = std::env::temp_dir().join(format!("hd2-wheel-sample-{}", std::process::id()));
        fs::write(&path, "1-2\t25\n").unwrap();
        assert_eq!(wheel_gain(&path, "1-2"), Some(25));
        assert_eq!(wheel_gain(&path, "1-3"), None);
        for bad in ["1-2\t301\n", "1-2\t0\n", "1-2\tinfinite\n", "1-2\t300"] {
            fs::write(&path, bad).unwrap();
            assert_eq!(wheel_gain(&path, "1-2"), None);
        }
        let mut writer = PointerStream::open(&path, "1-2", 42).unwrap();
        for (gain, x, y, expected) in [
            (25, 0, -200, None),
            (100, 0, -200, Some(0)),
            (300, 0, -40, Some(0)),
            (300, 0, -150, None),
        ] {
            let pos = scaled_pointer(x, y, gain);
            writer.publish(pos.0, pos.1).unwrap();
            let record = fs::read_to_string(&path).unwrap();
            let cols: Vec<_> = record.trim_end().split('\t').collect();
            assert_eq!(cols.len(), 6);
            assert_eq!(cols[0], "1-2");
            assert_eq!(cols[1], "42");
            assert_eq!(cols[2], cols[5]);
            assert_eq!(cols[2].len(), 8);
            assert_eq!(cols[3].len(), 5);
            assert_eq!(cols[4].len(), 5);
            assert_eq!(
                sector(cols[3].parse().unwrap(), cols[4].parse().unwrap(), 5),
                expected
            );
        }
        assert_eq!(scaled_pointer(i32::MAX, i32::MIN, 300), (4096, -4096));
        drop(writer);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn right_stick_maps_to_ring_independent_of_diagonal_magnitude() {
        for (x, y, expected) in [
            (3000, -2000, None),
            (0, 32000, Some(0)),
            (30000, 30000, Some(1)),
            (12000, 0, Some(2)),
            (0, i16::MIN, Some(4)),
            (i16::MIN, 0, Some(6)),
        ] {
            let (px, py) = stick_pointer(x, y);
            assert_eq!(sector(px, py, 8), expected);
        }
    }

    #[test]
    fn wheel_sectors_match_clockwise_icons_and_cancel_zones() {
        for n in 1..=256 {
            for i in 0..n {
                let a = i as f64 * TAU / n as f64;
                assert_eq!(
                    sector(
                        (190. * a.sin()).round() as i32,
                        (-190. * a.cos()).round() as i32,
                        n
                    ),
                    Some(i)
                );
            }
        }
        assert_eq!(sector(0, 0, 8), None);
        assert_eq!(sector(233, 0, 8), None);
        assert_eq!(sector(0, 64, 0), None);
    }
}
