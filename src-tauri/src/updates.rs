use semver::Version;
use serde::{Deserialize, Serialize};

use crate::network;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

const UPDATE_ENDPOINT_HOST: &str = "update.unsnow.online";
const UPDATE_ENDPOINT_PATH: &str = "/api/v1/releases/latest";
const REPOSITORY: &str = "/Ooxygen7/HELLDIVERS2_QuickStratagemTool";
const MAX_RESPONSE_BYTES: usize = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub version: String,
    pub release_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ReleasePayload {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Debug, Deserialize)]
struct Asset {
    name: String,
    size: usize,
    digest: Option<String>,
    browser_download_url: String,
}

#[derive(Clone)]
pub struct Package {
    pub version: String,
    pub path: PathBuf,
    sha256: String,
    size: usize,
    url_path: String,
}

impl Package {
    fn select(
        release: &ReleasePayload,
        current: &str,
        cache: &Path,
    ) -> Result<Option<Self>, String> {
        let Some(info) = available_update(release, current)? else {
            return Ok(None);
        };
        let filename = format!("HD2.Macro.Terminal.Rust_{}_x64-setup.exe", info.version);
        let spaced = filename.replacen("HD2.Macro.Terminal.Rust", "HD2 Macro Terminal Rust", 1);
        let asset = release
            .assets
            .iter()
            .find(|a| a.name == filename || a.name == spaced)
            .ok_or("No matching Windows x64 installer")?;
        let sha256 = asset
            .digest
            .as_deref()
            .and_then(|d| d.strip_prefix("sha256:"))
            .filter(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("Missing release SHA-256")?;
        let url_path = format!(
            "{REPOSITORY}/releases/download/{}/{}",
            release.tag_name,
            asset.name.replace(' ', "%20")
        );
        if asset.browser_download_url != format!("https://github.com{url_path}")
            || !(1..=256 * 1024 * 1024).contains(&asset.size)
        {
            return Err("Invalid release asset".into());
        }
        Ok(Some(Self {
            path: cache.join(format!("hd2-{}-{}.exe", info.version, &sha256[..12])),
            version: info.version,
            size: asset.size,
            sha256: sha256.to_ascii_lowercase(),
            url_path,
        }))
    }

    pub fn verified_file(&self) -> Result<File, String> {
        // Keep the read handle (deny writes/deletes) until CreateProcess has opened the same executable.
        let mut file = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&self.path)
            .map_err(|e| e.to_string())?;
        if file.metadata().map_err(|e| e.to_string())?.len() != self.size as u64 {
            return Err("Incomplete update".into());
        }
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let n = file.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        if format!("{:x}", hasher.finalize()) != self.sha256 {
            return Err("Update checksum mismatch".into());
        }
        Ok(file)
    }

    pub fn download(&self, mut progress: impl FnMut(u8)) -> Result<(), String> {
        progress(0);
        if self.verified_file().is_ok() {
            return Ok(());
        }
        let parent = self.path.parent().ok_or("Missing cache directory")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let part = self.path.with_extension("part");
        if self.path.exists() {
            fs::remove_file(&self.path).map_err(|e| e.to_string())?;
        }
        let result = (|| {
            let mut file = File::create(&part).map_err(|e| e.to_string())?;
            let mut received = 0;
            let mut percent = 0;
            let mut hash = Sha256::new();
            network::stream_https(
                "github.com",
                &self.url_path,
                "application/octet-stream",
                self.size,
                |chunk| {
                    file.write_all(chunk).map_err(|e| e.to_string())?;
                    hash.update(chunk);
                    received += chunk.len();
                    let next = (received * 100 / self.size) as u8;
                    if next != percent {
                        percent = next;
                        progress(percent);
                    }
                    Ok(())
                },
            )?;
            if received != self.size || format!("{:x}", hash.finalize()) != self.sha256 {
                return Err("Invalid installer size or digest".into());
            }
            file.sync_all().map_err(|e| e.to_string())?;
            drop(file);
            fs::rename(&part, &self.path).map_err(|e| e.to_string())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&part);
        }
        result
    }
}

pub fn latest(cache: &Path) -> Result<Option<Package>, String> {
    let proxy = fetch_latest_release();
    if let Ok(release) = &proxy {
        if available_update(release, env!("CARGO_PKG_VERSION"))?.is_none() {
            return Ok(None);
        }
    }
    // Anchor the executable digest and location to the project's own GitHub release.
    let body = network::fetch_https(
        "api.github.com",
        &format!("/repos{REPOSITORY}/releases/latest"),
        "application/vnd.github+json",
        MAX_RESPONSE_BYTES,
    )?;
    let release =
        serde_json::from_slice(&body).map_err(|e| format!("Invalid GitHub release: {e}"))?;
    Package::select(&release, env!("CARGO_PKG_VERSION"), cache)
}

pub fn installed_here(product: &str) -> Result<(), String> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_64KEY},
        RegKey,
    };
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(
            format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{product}"),
            KEY_READ | KEY_WOW64_64KEY,
        )
        .map_err(|_| "请先安装客户端。 / Install the client before applying an update.")?;
    let folder: String = key
        .get_value("InstallLocation")
        .map_err(|e| e.to_string())?;
    let binary: String = key.get_value("MainBinaryName").map_err(|e| e.to_string())?;
    let current = std::env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|e| e.to_string())?;
    let installed = fs::canonicalize(Path::new(folder.trim_matches('"')).join(binary))
        .map_err(|e| e.to_string())?;
    if installed != current {
        return Err("请从安装位置启动客户端。 / Open the installed client to update.".into());
    }
    Ok(())
}

pub fn open_repository_page() -> Result<(), String> {
    crate::windows::open_in_shell(
        "https://github.com/Ooxygen7/HELLDIVERS2_QuickStratagemTool".as_ref(),
    )
}

fn fetch_latest_release() -> Result<ReleasePayload, String> {
    let body = network::fetch_https(
        UPDATE_ENDPOINT_HOST,
        UPDATE_ENDPOINT_PATH,
        "application/vnd.github+json",
        MAX_RESPONSE_BYTES,
    )?;
    serde_json::from_slice(&body).map_err(|error| format!("Invalid update response: {error}"))
}

fn available_update(payload: &ReleasePayload, current: &str) -> Result<Option<UpdateInfo>, String> {
    if payload.draft || payload.prerelease {
        return Ok(None);
    }
    let current_version = Version::parse(current)
        .map_err(|error| format!("Invalid application version {current:?}: {error}"))?;
    let latest_version = parse_release_tag(&payload.tag_name)?;
    if latest_version <= current_version {
        return Ok(None);
    }

    let release_name = payload
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| name.chars().take(160).collect());
    Ok(Some(UpdateInfo {
        current_version: current_version.to_string(),
        version: latest_version.to_string(),
        release_name,
    }))
}

fn parse_release_tag(tag: &str) -> Result<Version, String> {
    let tag = tag.trim();
    let tag = tag
        .strip_prefix('v')
        .or_else(|| tag.strip_prefix('V'))
        .unwrap_or(tag);
    let tag = tag.strip_prefix('.').unwrap_or(tag);
    Version::parse(tag).map_err(|error| format!("Invalid GitHub Release tag {tag:?}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload(tag_name: &str) -> ReleasePayload {
        ReleasePayload {
            tag_name: tag_name.to_owned(),
            name: Some("Stable release".to_owned()),
            draft: false,
            prerelease: false,
            assets: Vec::new(),
        }
    }

    #[test]
    fn accepts_both_repository_tag_styles() {
        assert_eq!(parse_release_tag("v.2.0.2").unwrap(), Version::new(2, 0, 2));
        assert_eq!(parse_release_tag("v2.1.0").unwrap(), Version::new(2, 1, 0));
    }

    #[test]
    fn reports_only_strictly_newer_releases() {
        let update = available_update(&payload("v.2.0.2"), "2.0.1")
            .unwrap()
            .expect("a newer release should be reported");
        assert_eq!(update.current_version, "2.0.1");
        assert_eq!(update.version, "2.0.2");
        assert!(available_update(&payload("v.2.0.1"), "2.0.1")
            .unwrap()
            .is_none());
        assert!(available_update(&payload("v.1.9.9"), "2.0.1")
            .unwrap()
            .is_none());
    }

    #[test]
    fn ignores_drafts_and_prereleases_even_if_the_version_is_newer() {
        let mut draft = payload("v.3.0.0");
        draft.draft = true;
        assert!(available_update(&draft, "2.0.1").unwrap().is_none());

        let mut prerelease = payload("v.3.0.0-beta.1");
        prerelease.prerelease = true;
        assert!(available_update(&prerelease, "2.0.1").unwrap().is_none());
    }

    #[test]
    fn rejects_non_semver_release_tags() {
        assert!(available_update(&payload("latest"), "2.0.1").is_err());
    }

    #[test]
    fn cached_update_requires_expected_length_and_digest() {
        let folder = std::env::temp_dir().join(format!("hd2-verify-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let mut release = payload("v.2.1.9");
        let name = "HD2.Macro.Terminal.Rust_2.1.9_x64-setup.exe";
        release.assets.push(Asset {
            name: name.into(),
            size: 3,
            digest: Some(format!("sha256:{:x}", Sha256::digest(b"abc"))),
            browser_download_url: format!(
                "https://github.com{REPOSITORY}/releases/download/v.2.1.9/{name}"
            ),
        });
        let package = Package::select(&release, "2.1.8", &folder)
            .unwrap()
            .unwrap();
        for invalid in [&b"short"[..], b"bad"] {
            fs::write(&package.path, invalid).unwrap();
            assert!(package.verified_file().is_err());
        }
        fs::write(&package.path, b"abc").unwrap();
        package.download(|_| {}).unwrap();
        release.assets[0].browser_download_url = "https://example.org/fake.exe".into();
        assert!(Package::select(&release, "2.1.8", &folder).is_err());
        fs::remove_file(package.path).unwrap();
        fs::remove_dir(folder).unwrap();
    }

    #[test]
    #[ignore = "requires the published GitHub Windows release"]
    fn downloads_and_verifies_published_asset() {
        let proxy = fetch_latest_release().unwrap();
        let body = network::fetch_https(
            "api.github.com",
            &format!("/repos{REPOSITORY}/releases/latest"),
            "application/vnd.github+json",
            MAX_RESPONSE_BYTES,
        )
        .unwrap();
        let release: ReleasePayload = serde_json::from_slice(&body).unwrap();
        assert_eq!(proxy.tag_name, release.tag_name);
        let dir =
            std::env::temp_dir().join(format!("hd2-published-download-{}", std::process::id()));
        let package = Package::select(&release, "0.0.0", &dir).unwrap().unwrap();
        let mut progress = Vec::new();
        package.download(|p| progress.push(p)).unwrap();
        assert_eq!(progress.first(), Some(&0));
        assert_eq!(progress.last(), Some(&100));
        assert!(progress.windows(2).all(|w| w[0] < w[1]));
        drop(package.verified_file().unwrap());
        fs::remove_file(package.path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    #[ignore = "requires the public update.unsnow.online endpoint"]
    fn public_endpoint_returns_a_valid_github_release() {
        let release = fetch_latest_release().expect("the public update endpoint should respond");
        assert!(!release.draft);
        assert!(!release.prerelease);
        parse_release_tag(&release.tag_name).expect("the latest Release tag should be SemVer");
        assert!(
            available_update(&release, env!("CARGO_PKG_VERSION"))
                .expect("the live release should be comparable")
                .is_none(),
            "the build version must not lag behind the currently published Release"
        );
    }
}
