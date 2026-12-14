//! Loading the speech model and turning one chunk of sound into words, with whisper.cpp through
//! the `whisper-rs` crate, on the CPU only.
//!
//! Compiled only where `cfg(speech_engine)` is set (see `build.rs`).

use super::words::{Token, words_from_tokens};
use super::{
    CANCELLED, MAX_CHUNK_SAMPLES, MODEL_NOT_OPENED, NOT_TRANSCRIBED, SpokenWord,
    silence_engine_logs,
};
use crate::storage::{ErrorCode, StorageError};
use std::ffi::{c_int, c_void};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use whisper_rs::{
    DtwMode, DtwModelPreset, DtwParameters, FullParams, SamplingStrategy, WhisperContext,
    WhisperContextParameters, WhisperState,
};

/// Words the model is shown before each chunk. Whisper tends to leave filler sounds out of what
/// it writes; a prompt that has them makes it keep them more often.
const INITIAL_PROMPT: &str = "Um, uh, so, like, you know, I mean... okay.";

/// The most threads one transcription uses.
const MAX_THREADS: usize = 4;

/// The first four bytes of a whisper.cpp model file: `GGML_FILE_MAGIC` (`0x67676d6c`), little
/// endian.
const MODEL_MAGIC: [u8; 4] = 0x6767_6d6c_u32.to_le_bytes();

/// Whisper's times are in hundredths of a second.
const TICKS_PER_SECOND: f32 = 100.0;

/// A loaded speech model, ready to transcribe one chunk at a time.
///
/// It owns whisper's model and its working memory (the state), and frees both when dropped.
pub struct Engine {
    /// Whisper's working memory for one transcription at a time. It holds the model it was made
    /// from, so the model lives as long as the state does.
    state: WhisperState,
    /// The threads a transcription uses: [`MAX_THREADS`] or the cores there are, if fewer.
    threads: c_int,
}

impl Engine {
    /// Loads the model file at `model`.
    ///
    /// A missing file, a file that is not a whisper.cpp model and a model whisper cannot load all
    /// give the `refused` error with the sentence [`MODEL_NOT_OPENED`].
    ///
    /// Only load a file that passed its size and SHA-256 check: whisper.cpp's loader trusts the
    /// numbers in a file that starts like a model, and one cut short or damaged after its first
    /// bytes can make it allocate without bound or end the app.
    pub fn load(model: &Path) -> Result<Engine, StorageError> {
        silence_engine_logs();
        if !has_model_magic(model) || !whisper_can_open(model) {
            return Err(not_opened());
        }
        let mut parameters = WhisperContextParameters::default();
        parameters.use_gpu(false);
        // Word ends from the cross-attention alignment (DTW) of the base English model's heads.
        parameters.dtw_parameters(DtwParameters {
            mode: DtwMode::ModelPreset {
                model_preset: DtwModelPreset::BaseEn,
            },
            ..DtwParameters::default()
        });
        let context =
            WhisperContext::new_with_params(model, parameters).map_err(|_| not_opened())?;
        let state = context.create_state().map_err(|_| not_opened())?;
        let cores = std::thread::available_parallelism().map_or(1, usize::from);
        let threads = c_int::try_from(cores.min(MAX_THREADS)).unwrap_or(1);
        Ok(Engine { state, threads })
    }

    /// Transcribes one chunk of 16 kHz mono sound and returns the words heard in it, timed from
    /// the start of the chunk.
    ///
    /// `cancelled` is read while whisper works; once it is `true` the run stops and the
    /// `cancelled` error comes back. More than [`MAX_CHUNK_SAMPLES`] samples are refused. An
    /// empty chunk has no words.
    pub fn transcribe(
        &mut self,
        samples: &[i16],
        cancelled: &AtomicBool,
    ) -> Result<Vec<SpokenWord>, StorageError> {
        if samples.len() > MAX_CHUNK_SAMPLES {
            return Err(not_transcribed());
        }
        if cancelled.load(Ordering::Relaxed) {
            return Err(cancelled_error());
        }
        if samples.is_empty() {
            return Ok(Vec::new());
        }
        let mut audio = vec![0.0_f32; samples.len()];
        whisper_rs::convert_integer_to_float_audio(samples, &mut audio)
            .map_err(|_| not_transcribed())?;

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 5 });
        params.set_language(Some("en"));
        params.set_detect_language(false);
        params.set_translate(false);
        params.set_no_context(true);
        params.set_token_timestamps(true);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_n_threads(self.threads);
        params.set_initial_prompt(INITIAL_PROMPT);
        // SAFETY: the callback only reads the `AtomicBool` behind the pointer, which `cancelled`
        // borrows for this whole call; `params` is used only by `full` below, which returns before
        // this function does.
        unsafe {
            params.set_abort_callback(Some(should_abort));
            params.set_abort_callback_user_data(
                std::ptr::from_ref(cancelled).cast_mut().cast::<c_void>(),
            );
        }

        let ran = self.state.full(params, &audio);
        if cancelled.load(Ordering::Relaxed) {
            return Err(cancelled_error());
        }
        ran.map_err(|_| not_transcribed())?;
        Ok(words_from_tokens(&self.tokens()))
    }

    /// The tokens of the last transcription, with their times in seconds.
    ///
    /// A token's end is its DTW time, which in whisper.cpp 1.8 marks where the token ends; its
    /// start is the end of the token before it (or the segment's start, for a segment's first
    /// token). A token without a DTW time keeps whisper's own token times.
    fn tokens(&self) -> Vec<Token> {
        let mut tokens = Vec::new();
        let mut text = Utf8Joiner::default();
        let mut previous_end = 0.0_f32;
        for segment in self.state.as_iter() {
            let segment_start = seconds(segment.start_timestamp());
            let mut first_in_segment = true;
            for index in 0..segment.n_tokens() {
                let Some(token) = segment.get_token(index) else {
                    continue;
                };
                let Ok(bytes) = token.to_bytes() else {
                    continue;
                };
                // Special tokens ([_BEG_], [_TT_150], <|endoftext|>) are no words and have no DTW
                // time; they leave the times alone.
                if bytes.starts_with(b"[_") || bytes.starts_with(b"<|") {
                    continue;
                }
                let data = token.token_data();
                let (start, end) = if data.t_dtw >= 0 {
                    let end = seconds(data.t_dtw);
                    let start = if first_in_segment {
                        previous_end.max(segment_start)
                    } else {
                        previous_end
                    };
                    (start, end)
                } else {
                    (seconds(data.t0), seconds(data.t1))
                };
                previous_end = end;
                first_in_segment = false;
                tokens.push(Token {
                    text: text.push(bytes),
                    start,
                    end,
                });
            }
        }
        tokens
    }
}

/// Whisper's abort callback: `true` once the person has cancelled.
///
/// # Safety
///
/// `cancelled` must point to an `AtomicBool` that is alive for the call.
unsafe extern "C" fn should_abort(cancelled: *mut c_void) -> bool {
    // SAFETY: `transcribe` passes a pointer to the `AtomicBool` it borrows for the whole run.
    let cancelled = unsafe { &*cancelled.cast::<AtomicBool>() };
    cancelled.load(Ordering::Relaxed)
}

/// Whether the file at `path` starts like a whisper.cpp model. Checked before whisper sees the
/// file, so a file that is plainly something else never reaches its loader.
fn has_model_magic(path: &Path) -> bool {
    let mut magic = [0_u8; 4];
    File::open(path)
        .and_then(|mut file| file.read_exact(&mut magic))
        .is_ok_and(|()| magic == MODEL_MAGIC)
}

/// Whether whisper.cpp can open the path. On Windows it turns the UTF-8 path into UCS-2 with
/// `std::codecvt_utf8`, which throws (and so ends the app) on a character outside the Basic
/// Multilingual Plane, such as an emoji in a folder name.
fn whisper_can_open(path: &Path) -> bool {
    if cfg!(windows) {
        path.to_str()
            .is_some_and(|path| path.chars().all(|c| u32::from(c) <= 0xFFFF))
    } else {
        true
    }
}

/// Whisper's hundredths of a second as seconds.
fn seconds(ticks: i64) -> f32 {
    // A chunk is at most 28 seconds (2 800 ticks), far inside f32's exact range.
    ticks as f32 / TICKS_PER_SECOND
}

/// Joins token bytes into text. Whisper can split one character's UTF-8 bytes over two tokens;
/// the unfinished bytes wait for the next token instead of becoming replacement characters.
#[derive(Default)]
struct Utf8Joiner {
    pending: Vec<u8>,
}

impl Utf8Joiner {
    /// Adds a token's bytes and returns the text that is complete so far.
    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let complete = match std::str::from_utf8(&self.pending) {
            Ok(_) => self.pending.len(),
            // Bytes that cannot start a character are not waited for.
            Err(error) if error.error_len().is_some() => {
                let text = String::from_utf8_lossy(&self.pending).into_owned();
                self.pending.clear();
                return text;
            }
            Err(error) => error.valid_up_to(),
        };
        let rest = self.pending.split_off(complete);
        String::from_utf8(std::mem::replace(&mut self.pending, rest))
            .expect("the bytes before `valid_up_to` are UTF-8")
    }
}

/// The error for a model that cannot be loaded.
fn not_opened() -> StorageError {
    StorageError::new(ErrorCode::Refused, MODEL_NOT_OPENED)
}

/// The error for a chunk that could not be transcribed.
fn not_transcribed() -> StorageError {
    StorageError::new(ErrorCode::Refused, NOT_TRANSCRIBED)
}

/// The error for a run the person cancelled.
fn cancelled_error() -> StorageError {
    StorageError::new(ErrorCode::Cancelled, CANCELLED)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speech::SAMPLE_RATE;
    use std::io::Write;

    #[test]
    fn a_missing_model_is_not_opened() {
        let dir = tempfile::tempdir().unwrap();
        let error = Engine::load(&dir.path().join("missing.bin")).err().unwrap();
        assert_eq!(error, not_opened());
    }

    #[test]
    fn random_bytes_are_not_opened() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("random.bin");
        // Bytes from a fixed xorshift, so the test is the same on every run.
        let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
        let bytes: Vec<u8> = (0..65_536)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                seed.to_le_bytes()[0]
            })
            .collect();
        File::create(&path).unwrap().write_all(&bytes).unwrap();
        let error = Engine::load(&path).err().unwrap();
        assert_eq!(error, not_opened());
    }

    #[test]
    fn an_engine_can_move_to_another_thread() {
        fn is_send<T: Send>() {}
        is_send::<Engine>();
    }

    #[test]
    fn split_characters_wait_for_their_last_byte() {
        let mut joiner = Utf8Joiner::default();
        let bytes = " café".as_bytes();
        let (first, second) = bytes.split_at(bytes.len() - 1);
        assert_eq!(joiner.push(first), " caf");
        assert_eq!(joiner.push(second), "é");
        assert_eq!(joiner.push(b" ok"), " ok");
        assert_eq!(joiner.push(&[0xff, b'a']), "\u{fffd}a");
    }

    /// Transcribes a real recording. Needs the model and a 16 kHz mono 16-bit WAV file from
    /// outside the repository:
    ///
    /// ```sh
    /// SOCIAL_SYNC_TEST_MODEL=<ggml-base.en-q5_1.bin> SOCIAL_SYNC_TEST_SPEECH=<speech.wav> \
    ///   cargo test speech::engine -- --ignored --nocapture
    /// ```
    #[test]
    #[ignore = "needs the speech model and a recording, from SOCIAL_SYNC_TEST_MODEL and SOCIAL_SYNC_TEST_SPEECH"]
    fn transcribes_a_recording() {
        let model = std::env::var("SOCIAL_SYNC_TEST_MODEL").expect("SOCIAL_SYNC_TEST_MODEL");
        let speech = std::env::var("SOCIAL_SYNC_TEST_SPEECH").expect("SOCIAL_SYNC_TEST_SPEECH");
        let samples = read_wav_samples(Path::new(&speech));
        let samples = &samples[..samples.len().min(MAX_CHUNK_SAMPLES)];

        let loading = std::time::Instant::now();
        let mut engine = Engine::load(Path::new(&model)).expect("the model loads");
        println!("loaded in {:?}", loading.elapsed());

        let listening = std::time::Instant::now();
        let words = engine
            .transcribe(samples, &AtomicBool::new(false))
            .expect("the recording is transcribed");
        println!(
            "{} seconds of sound transcribed in {:?}",
            samples.len() as f32 / SAMPLE_RATE as f32,
            listening.elapsed()
        );
        for word in &words {
            println!("{:7.2} {:7.2}  {}", word.start, word.end, word.text);
        }
        assert!(!words.is_empty(), "no word was heard");
    }

    /// The samples of a 16 kHz mono 16-bit PCM WAV file. Panics on any other kind of file.
    fn read_wav_samples(path: &Path) -> Vec<i16> {
        let bytes = std::fs::read(path).expect("the WAV file reads");
        assert!(
            bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE",
            "not a WAV file"
        );
        let mut at = 12;
        let mut format_ok = false;
        while at + 8 <= bytes.len() {
            let id = &bytes[at..at + 4];
            let size = u32::from_le_bytes(bytes[at + 4..at + 8].try_into().unwrap()) as usize;
            let body = &bytes[at + 8..(at + 8 + size).min(bytes.len())];
            if id == b"fmt " {
                let format = u16::from_le_bytes([body[0], body[1]]);
                let channels = u16::from_le_bytes([body[2], body[3]]);
                let rate = u32::from_le_bytes(body[4..8].try_into().unwrap());
                let bits = u16::from_le_bytes([body[14], body[15]]);
                format_ok = format == 1 && channels == 1 && rate == SAMPLE_RATE && bits == 16;
            } else if id == b"data" {
                assert!(format_ok, "the WAV file must be 16 kHz mono 16-bit PCM");
                let (pairs, _) = body.as_chunks::<2>();
                return pairs.iter().map(|pair| i16::from_le_bytes(*pair)).collect();
            }
            at += 8 + size + size % 2;
        }
        panic!("the WAV file has no data");
    }
}
