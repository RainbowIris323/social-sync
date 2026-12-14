fn main() {
    speech_engine_cfg();
    tauri_build::build()
}

/// Sets `cfg(speech_engine)` on the targets the on-device speech engine (whisper.cpp) is compiled
/// for. The list must match the cfg of the `whisper-rs` dependency in Cargo.toml: to leave a
/// target out, narrow both.
fn speech_engine_cfg() {
    println!("cargo::rustc-check-cfg=cfg(speech_engine)");
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if matches!(
        os.as_str(),
        "windows" | "linux" | "macos" | "ios" | "android"
    ) {
        println!("cargo::rustc-cfg=speech_engine");
    }
}
