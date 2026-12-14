//! Turning whisper's tokens into words with times.
//!
//! Whisper hears pieces of words (tokens), not words. A token whose text starts with a space
//! begins a new word; one without joins the word before. This module is pure, so it is tested
//! without the model and compiled on every target.

use super::SpokenWord;

/// The longest word kept, in characters; longer text is cut.
pub const MAX_WORD_CHARS: usize = 80;

/// How long a word lasts, in seconds, when whisper's times give it no length.
const SHORTEST_WORD_SECONDS: f32 = 0.05;

/// One token as whisper gave it: its text and its times in seconds from the start of the chunk.
#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    /// The token's text, with the leading space that marks a new word.
    pub text: String,
    /// When the token starts, in seconds.
    pub start: f32,
    /// When the token ends, in seconds.
    pub end: f32,
}

/// Joins tokens into words.
///
/// - Special tokens (text starting with `[_` or `<|`) and empty tokens are skipped. A token of
///   spaces only ends the word before.
/// - A token whose text starts with a space begins a new word; one without joins the word before.
/// - A token of punctuation only (`.`, `,`, `!`, `?`, `"`, `)` and the like) joins the word before
///   without moving its end, and is dropped when there is no word before. An opening mark after a
///   space (` "`, ` (`) is put in front of the next word instead.
/// - A word starts at its first token's start and ends at its last non-punctuation token's end.
/// - Words come out in time order: a word never starts before the word before it, and a word
///   whose end is not after its start ends 0.05 seconds after it.
/// - Text is trimmed and cut to [`MAX_WORD_CHARS`] characters.
pub fn words_from_tokens(tokens: &[Token]) -> Vec<SpokenWord> {
    let mut words: Vec<SpokenWord> = Vec::new();
    // The word being built; `None` before the first word and after a break.
    let mut current: Option<SpokenWord> = None;
    // Opening marks waiting for the word they belong to.
    let mut opening = String::new();

    for token in tokens {
        let text = token.text.as_str();
        if text.is_empty() || text.starts_with("[_") || text.starts_with("<|") {
            continue;
        }
        let trimmed = text.trim();
        let starts_word = text.starts_with(char::is_whitespace);
        if trimmed.is_empty() {
            words.extend(current.take());
            continue;
        }
        if is_punctuation(trimmed) {
            if starts_word && is_opening(trimmed) {
                words.extend(current.take());
                opening.push_str(trimmed);
            } else if let Some(word) = current.as_mut() {
                word.text.push_str(trimmed);
            }
            continue;
        }
        match current.as_mut() {
            Some(word) if !starts_word && opening.is_empty() => {
                word.text.push_str(text);
                word.end = token.end;
            }
            _ => {
                words.extend(current.take());
                current = Some(SpokenWord {
                    text: std::mem::take(&mut opening) + text.trim_start(),
                    start: token.start,
                    end: token.end,
                });
            }
        }
    }
    words.extend(current);

    let mut previous_start = f32::NEG_INFINITY;
    words
        .into_iter()
        .filter_map(|mut word| {
            word.text = word.text.trim().chars().take(MAX_WORD_CHARS).collect();
            if word.text.is_empty() {
                return None;
            }
            word.start = word.start.max(previous_start);
            if word.end <= word.start {
                word.end = word.start + SHORTEST_WORD_SECONDS;
            }
            previous_start = word.start;
            Some(word)
        })
        .collect()
}

/// Whether text is punctuation only: ASCII punctuation and the common typographic marks.
fn is_punctuation(text: &str) -> bool {
    text.chars().all(|c| {
        c.is_ascii_punctuation()
            || matches!(
                c,
                '…' | '“' | '”' | '‘' | '’' | '—' | '–' | '«' | '»' | '¿' | '¡'
            )
    })
}

/// Whether punctuation opens what follows (a quotation, a bracket, `$5`, `#1`) rather than closing
/// what came before.
fn is_opening(text: &str) -> bool {
    text.chars().all(|c| {
        matches!(
            c,
            '"' | '\'' | '(' | '[' | '{' | '“' | '‘' | '«' | '¿' | '¡' | '$' | '#' | '@'
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(text: &str, start: f32, end: f32) -> Token {
        Token {
            text: text.to_string(),
            start,
            end,
        }
    }

    fn word(text: &str, start: f32, end: f32) -> SpokenWord {
        SpokenWord {
            text: text.to_string(),
            start,
            end,
        }
    }

    #[test]
    fn tokens_join_into_words_with_their_punctuation() {
        let tokens = [
            token(" Hello", 0.0, 0.4),
            token(",", 0.4, 0.45),
            token(" wor", 0.5, 0.7),
            token("ld", 0.7, 0.9),
            token(".", 0.9, 1.0),
        ];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("Hello,", 0.0, 0.4), word("world.", 0.5, 0.9)]
        );
    }

    #[test]
    fn special_and_empty_tokens_are_skipped() {
        let tokens = [
            token("[_BEG_]", 0.0, 0.0),
            token(" Yes", 0.1, 0.3),
            token("[_TT_15]", 0.3, 0.3),
            token("", 0.3, 0.3),
            token("<|endoftext|>", 0.3, 0.3),
            token(" no", 0.4, 0.6),
        ];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("Yes", 0.1, 0.3), word("no", 0.4, 0.6)]
        );
    }

    #[test]
    fn a_leading_punctuation_only_token_is_dropped() {
        let tokens = [
            token(" -", 0.0, 0.2),
            token(".", 0.2, 0.3),
            token(" Hi", 0.3, 0.5),
        ];
        assert_eq!(words_from_tokens(&tokens), [word("Hi", 0.3, 0.5)]);
    }

    #[test]
    fn no_tokens_give_no_words() {
        assert_eq!(words_from_tokens(&[]), []);
    }

    #[test]
    fn an_opening_mark_starts_the_next_word() {
        let tokens = [
            token(" said", 0.0, 0.3),
            token(" \"", 0.3, 0.3),
            token("Stop", 0.4, 0.7),
            token(".\"", 0.7, 0.8),
        ];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("said", 0.0, 0.3), word("\"Stop.\"", 0.4, 0.7)]
        );
    }

    #[test]
    fn a_space_only_token_ends_the_word() {
        let tokens = [
            token(" ok", 0.0, 0.2),
            token(" ", 0.2, 0.2),
            token("so", 0.3, 0.5),
        ];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("ok", 0.0, 0.2), word("so", 0.3, 0.5)]
        );
    }

    #[test]
    fn a_word_without_length_gets_a_short_one() {
        let tokens = [token(" a", 1.0, 1.0), token(" b", 2.0, 1.5)];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("a", 1.0, 1.05), word("b", 2.0, 2.05)]
        );
    }

    #[test]
    fn a_word_never_starts_before_the_word_before() {
        let tokens = [token(" one", 1.0, 1.4), token(" two", 0.8, 1.6)];
        assert_eq!(
            words_from_tokens(&tokens),
            [word("one", 1.0, 1.4), word("two", 1.0, 1.6)]
        );
    }

    #[test]
    fn long_text_is_cut_to_80_characters() {
        let long = format!(" {}", "é".repeat(100));
        let words = words_from_tokens(&[token(&long, 0.0, 1.0)]);
        assert_eq!(words.len(), 1);
        assert_eq!(words[0].text, "é".repeat(80));
    }

    #[test]
    fn a_continuation_moves_the_end_but_punctuation_does_not() {
        let tokens = [
            token(" it", 0.0, 0.2),
            token("'s", 0.2, 0.35),
            token("!", 0.35, 0.9),
        ];
        assert_eq!(words_from_tokens(&tokens), [word("it's!", 0.0, 0.35)]);
    }
}
