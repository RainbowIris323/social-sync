//! Captions from speech: words with times, heard on the device by whisper.cpp.
//!
//! The page hands the core one chunk of sound at a time: 16 kHz mono, signed 16-bit samples, at
//! most [`MAX_CHUNK_SAMPLES`] of them. The core answers with the [`SpokenWord`]s it heard, timed
//! from the start of the chunk. No sound leaves the device.
//!
//! The engine ([`engine`]) is compiled only where whisper.cpp builds (`cfg(speech_engine)`, set by
//! `build.rs`); elsewhere [`SUPPORTED`] is `false` and the app says captions are not available.
//! Turning whisper's tokens into words ([`words`]) is pure and compiled everywhere.

#[cfg(speech_engine)]
pub mod engine;
pub mod words;

use serde::Serialize;

/// The sample rate of the sound the engine takes, in samples per second.
pub const SAMPLE_RATE: u32 = 16_000;

/// The most samples one call takes: 28 seconds at [`SAMPLE_RATE`].
pub const MAX_CHUNK_SAMPLES: usize = 448_000;

/// `true` where the speech engine is compiled in.
pub const SUPPORTED: bool = cfg!(speech_engine);

/// The sentence for a speech model that cannot be loaded.
pub const MODEL_NOT_OPENED: &str = "The speech model could not be opened. Download it again.";

/// The sentence for a chunk the engine could not turn into words.
pub const NOT_TRANSCRIBED: &str = "Captions could not be made from this part of the video.";

/// The sentence for a run the person cancelled.
pub const CANCELLED: &str = "Making captions was cancelled.";

/// One word heard in a chunk of sound.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpokenWord {
    /// The word as written, with the punctuation that follows it; at most 80 characters.
    pub text: String,
    /// When the word starts, in seconds from the start of the chunk.
    pub start: f32,
    /// When the word ends, in seconds from the start of the chunk; always after `start`.
    pub end: f32,
}

/// Sends whisper.cpp's own log output nowhere, so nothing it prints reaches a person. Safe to call
/// more than once; does nothing where the engine is not compiled in.
pub fn silence_engine_logs() {
    #[cfg(speech_engine)]
    whisper_rs::install_logging_hooks();
}
