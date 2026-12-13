//! The command surface the interface calls through Tauri's `invoke`.

use serde::Serialize;

/// Static facts about the running app, shown on the main screen.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// The package version from `Cargo.toml`.
    pub version: String,
    /// The operating system the app was built for (`std::env::consts::OS`).
    pub platform: String,
}

/// Returns the app version and the platform it is running on.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_package_version() {
        let info = app_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.platform.is_empty());
    }
}
