//! XInput polling is independent of the low-level keyboard/mouse hooks.
//! Keep physical input and our optional virtual output in separate slots.
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};
use vigem_client::{Client, TargetId, XButtons, XGamepad, Xbox360Wired};
use windows::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_GAMEPAD, XINPUT_STATE};

const LT: u32 = 1 << 16;
const RT: u32 = 1 << 17;
const RECORD: u32 = 1 << 31;
const SLOTS: u32 = 4;
pub const BUTTONS: &[(&str, u32)] = &[
    ("PadLB", 0x100),
    ("PadRB", 0x200),
    ("PadLT", LT),
    ("PadRT", RT),
    ("PadBack", 32),
    ("PadStart", 16),
    ("PadLS", 64),
    ("PadRS", 128),
    ("PadUp", 1),
    ("PadDown", 2),
    ("PadLeft", 4),
    ("PadRight", 8),
    ("PadA", 0x1000),
    ("PadB", 0x2000),
    ("PadX", 0x4000),
    ("PadY", 0x8000),
];

pub fn button(name: &str) -> Option<(&'static str, u32)> {
    if !name.starts_with("Pad") {
        return None;
    }
    BUTTONS.iter().copied().find(|(key, _)| *key == name)
}

fn buttons(state: &XINPUT_GAMEPAD, previous: u32) -> u32 {
    // Hysteresis keeps a partially squeezed trigger from generating repeats.
    let mut mask = u32::from(state.wButtons.0) & 0xf3ff;
    for (bit, value) in [(LT, state.bLeftTrigger), (RT, state.bRightTrigger)] {
        if value >= if previous & bit == 0 { 64 } else { 32 } {
            mask |= bit;
        }
    }
    mask
}

fn read(slot: u32) -> Option<XINPUT_GAMEPAD> {
    let mut state = XINPUT_STATE::default();
    // SAFETY: slot is an XInput index and state is writable for this call.
    (unsafe { XInputGetState(slot, &mut state) } == 0).then_some(state.Gamepad)
}

static POLLER: OnceLock<thread::Thread> = OnceLock::new();
static FILTER: AtomicU32 = AtomicU32::new(0);
static STOP: AtomicBool = AtomicBool::new(false);
static PRESSED: AtomicU32 = AtomicU32::new(0);
static VIRTUAL_SLOT: AtomicU32 = AtomicU32::new(SLOTS);

pub fn pressed() -> u32 {
    PRESSED.load(Ordering::Acquire)
}

// Called under the shortcut configuration writer lock. Without any pad
// bindings the worker sleeps indefinitely, including after recording.
pub fn configure(mask: u32, capture: bool) -> Result<(), String> {
    let filter = if capture { RECORD } else { mask };
    if filter != 0 && POLLER.get().is_none() {
        let worker = thread::Builder::new()
            .name("xinput".into())
            .spawn(poll)
            .map_err(|e| format!("XInput: {e}"))?;
        let _ = POLLER.set(worker.thread().clone());
    }
    if FILTER.swap(filter, Ordering::AcqRel) != filter {
        if let Some(worker) = POLLER.get() {
            worker.unpark();
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Default)]
struct Slot {
    previous: Option<u32>,
    retry: Option<Instant>,
}

impl Slot {
    fn sample(&mut self, state: &XINPUT_GAMEPAD) -> (u32, u32) {
        let held = buttons(state, self.previous.unwrap_or_default());
        // Start and hot-plug establish a baseline, never a synthetic press.
        let rising = self.previous.replace(held).map_or(0, |old| held & !old);
        (held, rising)
    }
}

fn poll() {
    let mut slots = [Slot::default(); SLOTS as usize];
    let mut last_filter = 0;
    let mut owner = SLOTS;
    let mut recording_slot = None;
    while !STOP.load(Ordering::Acquire) {
        let filter = FILTER.load(Ordering::Acquire);
        if filter != last_filter {
            recording_slot = None;
            last_filter = filter;
        }
        if filter == 0 {
            slots.fill(Slot::default());
            PRESSED.store(0, Ordering::Release);
            owner = SLOTS;
            thread::park();
            continue;
        }
        let now = Instant::now();
        let mut online = false;
        for (index, slot) in slots.iter_mut().enumerate() {
            let id = index as u32;
            if slot.retry.is_some_and(|t| t > now) {
                continue;
            }
            let state = read(id).filter(|_| id != VIRTUAL_SLOT.load(Ordering::Acquire));
            let Some(state) = state else {
                if slot.previous.take().is_some() {
                    crate::radial::gamepad_lost(id);
                    if owner == id {
                        PRESSED.store(0, Ordering::Release);
                        owner = SLOTS;
                    }
                }
                if recording_slot == Some(id) {
                    // Abort the pending chord. Losing the controller must
                    // never be interpreted as a deliberate release.
                    crate::hooks::gamepad_edge("Escape", 0, true);
                    recording_slot = None;
                }
                slot.retry = Some(now + Duration::from_millis(500));
                continue;
            };
            slot.retry = None;
            online = true;
            let (held, rising) = slot.sample(&state);
            if recording_slot.is_some_and(|recording| recording != id) {
                continue;
            }
            if rising != 0 {
                owner = id;
            }
            if owner == id {
                PRESSED.store(held, Ordering::Release);
            }
            if FILTER.load(Ordering::Acquire) != filter {
                break;
            }
            let recording = filter == RECORD;
            if !recording {
                crate::radial::gamepad_sample(id, held, rising, state.sThumbRX, state.sThumbRY);
            }
            if recording_slot == Some(id) && held == 0 {
                crate::hooks::gamepad_edge("Enter", 0, true);
                recording_slot = None;
            }
            let relevant = if recording { rising } else { rising & filter };
            if relevant != 0 {
                recording_slot = recording.then_some(id);
                for &(name, bit) in BUTTONS {
                    if relevant & bit != 0 {
                        crate::hooks::gamepad_edge(name, held, recording);
                    }
                }
            }
        }
        thread::park_timeout(Duration::from_millis(if online { 5 } else { 500 }));
    }
}

struct Output {
    device: Xbox360Wired<Client>,
    held: u32,
}

static OUTPUT: Mutex<Option<Output>> = Mutex::new(None);
const UNAVAILABLE: &str = "ViGEmBus: virtual Xbox controller unavailable";

// Some ViGEmBus versions report user index 0 for *every* target.
// Verify a newly attached slot by round-tripping a sub-dead-zone stick
// pattern. Never press real buttons or suppress an existing device to probe.
fn probe() -> XGamepad {
    XGamepad {
        thumb_lx: 3,
        thumb_ly: -5,
        thumb_rx: 7,
        thumb_ry: -9,
        ..Default::default()
    }
}

fn has_probe(state: &XINPUT_GAMEPAD) -> bool {
    (
        state.sThumbLX,
        state.sThumbLY,
        state.sThumbRX,
        state.sThumbRY,
    ) == (3, -5, 7, -9)
}

fn report(held: u32) -> XGamepad {
    XGamepad {
        buttons: XButtons(held as u16),
        left_trigger: if held & LT != 0 { 255 } else { 0 },
        right_trigger: if held & RT != 0 { 255 } else { 0 },
        ..Default::default()
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.device.update(&report(0));
        let _ = self.device.unplug();
        VIRTUAL_SLOT.store(SLOTS, Ordering::Release);
    }
}

// Only used on the macro worker. Never send a partial keyboard sequence
// when a later step needs a virtual device which cannot be created.
pub fn prepare(cancel: &AtomicBool) -> Result<(), String> {
    let mut output = OUTPUT
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if cancel.load(Ordering::Acquire) {
        return Err("Macro was cancelled".into());
    }
    if let Some(pad) = output.as_mut() {
        let index = VIRTUAL_SLOT.load(Ordering::Acquire);
        if pad.held == 0 && pad.device.update(&report(0)).is_ok() && read(index).is_some() {
            return Ok(());
        }
        *output = None;
    }
    let client = Client::connect().map_err(|_| UNAVAILABLE)?;
    let occupied: [bool; SLOTS as usize] = std::array::from_fn(|id| read(id as u32).is_some());
    if occupied.iter().all(|&used| used) {
        return Err(UNAVAILABLE.into());
    }
    let mut device = Xbox360Wired::new(client, TargetId::XBOX360_WIRED);
    device.plugin().map_err(|_| UNAVAILABLE)?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(2) {
        if cancel.load(Ordering::Acquire) {
            return Err("Macro was cancelled".into());
        }
        if device.update(&probe()).is_ok() {
            if let Some(id) = (0..SLOTS).find(|&slot| {
                !occupied[slot as usize] && read(slot).as_ref().is_some_and(has_probe)
            }) {
                device.update(&report(0)).map_err(|_| UNAVAILABLE)?;
                VIRTUAL_SLOT.store(id, Ordering::Release);
                *output = Some(Output { device, held: 0 });
                return Ok(());
            }
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err(UNAVAILABLE.into())
}

pub fn send(bit: u32, down: bool) -> Result<(), String> {
    let mut output = OUTPUT
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let pad = output.as_mut().ok_or(UNAVAILABLE)?;
    if down {
        pad.held |= bit;
    } else {
        pad.held &= !bit;
    }
    if pad.device.update(&report(pad.held)).is_err() {
        *output = None;
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

pub fn stop() {
    STOP.store(true, Ordering::Release);
    if let Some(worker) = POLLER.get() {
        worker.unpark();
    }
    if let Ok(mut output) = OUTPUT.try_lock() {
        *output = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn button_codes_round_trip_without_aliases() {
        let mut seen = 0;
        for &(name, bit) in BUTTONS {
            assert_eq!(bit.count_ones(), 1);
            assert_eq!(seen & bit, 0);
            assert_eq!(button(name), Some((name, bit)));
            seen |= bit;
            let output = report(bit);
            let mut state = XINPUT_GAMEPAD::default();
            state.wButtons.0 = output.buttons.raw;
            state.bLeftTrigger = output.left_trigger;
            state.bRightTrigger = output.right_trigger;
            assert_eq!(buttons(&state, 0), bit);
        }
        assert_eq!(seen, 0x3f3ff);
        assert!(button("PadUnknown").is_none());
        let combo = report(0x101 | RT);
        assert_eq!(combo.buttons.raw, 0x101);
        assert_eq!(combo.right_trigger, 255);
    }

    #[test]
    fn reconnect_hold_and_analog_noise_do_not_repeat() {
        let mut pad = Slot::default();
        let mut state = XINPUT_GAMEPAD {
            bLeftTrigger: 210,
            ..Default::default()
        };
        assert_eq!(pad.sample(&state), (LT, 0));
        for (value, expected) in [(52, LT), (30, 0), (47, 0)] {
            state.bLeftTrigger = value;
            assert_eq!(pad.sample(&state), (expected, 0));
        }
        state.bLeftTrigger = 110;
        assert_eq!(pad.sample(&state), (LT, LT));
        assert_eq!(pad.sample(&state), (LT, 0));
        assert_eq!(Slot::default().sample(&state), (LT, 0));
    }

    #[test]
    #[ignore = "temporarily attaches a virtual Xbox controller via an installed ViGEmBus"]
    fn xinput_virtual_roundtrip() {
        let mut physical = Xbox360Wired::new(Client::connect().unwrap(), TargetId::XBOX360_WIRED);
        let occupied: [bool; SLOTS as usize] = std::array::from_fn(|id| read(id as u32).is_some());
        physical.plugin().unwrap();
        let start = Instant::now();
        let first = loop {
            if physical.update(&probe()).is_ok() {
                if let Some(id) = (0..SLOTS).find(|&slot| {
                    !occupied[slot as usize] && read(slot).as_ref().is_some_and(has_probe)
                }) {
                    break id;
                }
            }
            assert!(start.elapsed() < Duration::from_secs(3));
            thread::sleep(Duration::from_millis(10));
        };
        physical.update(&report(0x200)).unwrap();
        thread::sleep(Duration::from_millis(100));
        assert_eq!(buttons(&read(first).unwrap(), 0), 0x200);
        prepare(&AtomicBool::new(false)).expect("ViGEmBus availability");
        let index = VIRTUAL_SLOT.load(Ordering::Acquire);
        let result = std::panic::catch_unwind(|| {
            assert_ne!(first, index);
            for (bit, down, expected) in [
                (0x100, true, 0x100),
                (1, true, 0x101),
                (1, false, 0x100),
                (RT, true, RT | 0x100),
                (RT, false, 0x100),
                (0x100, false, 0),
            ] {
                send(bit, down).unwrap();
                thread::sleep(Duration::from_millis(50));
                assert_eq!(buttons(&read(index).expect("virtual device"), 0), expected);
                assert_eq!(buttons(&read(first).unwrap(), 0), 0x200);
            }
            prepare(&AtomicBool::new(false)).unwrap();
            assert_eq!(VIRTUAL_SLOT.load(Ordering::Acquire), index);
        });
        physical.update(&report(0)).unwrap();
        stop();
        assert_eq!(VIRTUAL_SLOT.load(Ordering::Acquire), SLOTS);
        result.unwrap();
    }
}
