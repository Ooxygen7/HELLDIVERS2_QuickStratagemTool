use std::{
    fs,
    io::{self, Read},
    path::Path,
    thread,
    time::{Duration, SystemTime},
};
use tauri::State;

const MAX_BYTES: u64 = 64 * 1024;
const MAX_AGE: Duration = Duration::from_secs(4);

fn snapshot(path: &Path, now: SystemTime, session: &str, rich: bool) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let meta = file.metadata()?;
    if meta.len() > MAX_BYTES || now.duration_since(meta.modified()?).unwrap_or_default() > MAX_AGE
    {
        return Ok(String::new());
    }
    let mut raw = String::new();
    (&mut file).take(MAX_BYTES + 1).read_to_string(&mut raw)?;
    let version = if rich { 3 } else { 2 };
    let header = format!("HD2LOADOUT{version}\t{session}\n");
    if raw.len() as u64 > MAX_BYTES || !raw.starts_with(&header) || !raw.ends_with("\nEND\n") {
        raw.clear();
    }
    Ok(if raw.is_empty() {
        raw
    } else {
        format!(
            "HD2LOADOUT{}\n{}",
            if rich { 3 } else { 1 },
            &raw[header.len()..]
        )
    })
}

#[tauri::command]
pub async fn wait_mdl3_loadout(
    state: State<'_, super::AppState>,
    previous: Option<String>,
) -> Result<String, String> {
    let path = state.data_dir.join("mdl3-loadout.txt");
    let rich_path = state.data_dir.join("mdl3-loadout-v3.txt");
    let rich_seen = state.mdl3_rich_seen.clone();
    let connected = state.hud_bridge.connected.clone();
    if state.hud_bridge.mode() != super::hud_bridge::Mode::Mdl3 {
        return Ok(String::new());
    }
    let session = state.hud_bridge.session().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        for attempt in 0..30 {
            let read = || {
                let now = SystemTime::now();
                match snapshot(&rich_path, now, &session, true) {
                    Ok(raw) if !raw.is_empty() => {
                        rich_seen.store(true, std::sync::atomic::Ordering::Relaxed);
                        Ok(raw)
                    }
                    Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                    _ if rich_seen.load(std::sync::atomic::Ordering::Relaxed) => Ok(String::new()),
                    _ => snapshot(&path, now, &session, false),
                }
            };
            let mut result = read();
            if (result.as_ref().is_ok_and(String::is_empty)
                || result
                    .as_ref()
                    .is_err_and(|e| e.kind() == io::ErrorKind::NotFound))
                && previous.as_ref().is_some_and(|s| !s.is_empty())
            {
                thread::sleep(Duration::from_millis(25));
                result = read();
            }
            let online = result.as_ref().is_ok_and(|raw| !raw.is_empty());
            connected.store(online, std::sync::atomic::Ordering::Release);
            if online {
                crate::hud_bridge::wake_if_idle();
            }
            let raw = match result {
                Ok(s) => s,
                Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
                Err(e) => return Err(e.to_string()),
            };
            let idle = !online && crate::hud_bridge::idle();
            if previous.as_ref() != Some(&raw) || attempt == 29 || (idle && attempt >= 7) {
                return Ok(raw);
            }
            thread::sleep(if idle {
                Duration::from_secs(1)
            } else {
                Duration::from_millis(250)
            });
        }
        unreachable!()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_expired_and_partial_snapshots() {
        let file = std::env::temp_dir().join(format!("hd2-mdl3-test-{}.txt", std::process::id()));
        let data = "HD2LOADOUT2\t1-2\nactive\nL\t2\tExample\tWASD\nEND\n";
        fs::write(&file, data).unwrap();
        let time = file.metadata().unwrap().modified().unwrap();
        assert_eq!(
            snapshot(&file, time, "1-2", false).unwrap(),
            data.replace("HD2LOADOUT2\t1-2", "HD2LOADOUT1")
        );
        assert!(
            snapshot(&file, time, "3-4", false).unwrap().is_empty(),
            "previous app sessions must never supply macros"
        );
        assert!(
            snapshot(&file, time + MAX_AGE + Duration::from_secs(1), "1-2", false)
                .unwrap()
                .is_empty()
        );
        fs::write(&file, "HD2LOADOUT1\nactive\n").unwrap();
        assert!(snapshot(&file, time, "1-2", false).unwrap().is_empty());
        fs::remove_file(file).unwrap();
    }
}
