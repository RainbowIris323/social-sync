//! Reading the services' JSON answers so that one odd record, or one odd field, never costs the
//! page.

use super::{MAX_LINK_CHARS, Source};
use crate::storage::{ErrorCode, Result, StorageError};
use reqwest::Url;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};
use serde_json::Value;

/// The `network` error for an answer a service sent that is not the JSON expected.
pub fn unreadable(source: Source) -> StorageError {
    StorageError::new(
        ErrorCode::Network,
        format!("{} sent an answer the app could not read.", source.name()),
    )
}

/// Reads an answer that must be a JSON object, then its expected shape.
pub fn read_answer<T: DeserializeOwned>(bytes: &[u8], source: Source) -> Result<T> {
    serde_json::from_slice::<Value>(bytes)
        .ok()
        .filter(Value::is_object)
        .and_then(|answer| T::deserialize(answer).ok())
        .ok_or_else(|| unreadable(source))
}

/// Reads the records of an answer, leaving out each one that is not an object.
pub fn records<T: DeserializeOwned>(values: Vec<Value>) -> impl Iterator<Item = T> {
    values
        .into_iter()
        .filter(Value::is_object)
        .filter_map(|value| T::deserialize(value).ok())
}

/// Reads one field of a record, taking a value of the wrong type as missing, so one odd field
/// never costs the record or the page. Used with `#[serde(default, deserialize_with = …)]`.
pub fn lenient<'de, D, T>(deserializer: D) -> std::result::Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: DeserializeOwned,
{
    let value = Value::deserialize(deserializer)?;
    Ok(T::deserialize(value).ok())
}

/// A text field that is there and not blank, trimmed.
pub fn present(text: Option<String>) -> Option<String> {
    text.map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

/// A link from a record that is there and is an `http` or `https` link, as the URL parser writes
/// it back out (so characters that do not belong in a link are percent-encoded), and is at most
/// [`MAX_LINK_CHARS`] long as written out.
pub fn web_link(text: Option<String>) -> Option<String> {
    let url = Url::parse(&present(text)?).ok()?;
    let web = matches!(url.scheme(), "http" | "https");
    let link: String = url.into();
    (web && link.len() <= MAX_LINK_CHARS).then_some(link)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_link_keeps_web_links_of_at_most_2048_characters() {
        let at = |len: usize| format!("https://example.org/{}", "a".repeat(len - 20));
        assert_eq!(MAX_LINK_CHARS, 2048);
        assert_eq!(web_link(Some(at(2048))), Some(at(2048)));
        assert_eq!(web_link(Some(at(2049))), None);
        // Measured as written out, after characters are percent-encoded.
        let spaced = format!("https://example.org/{}x", " ".repeat(700));
        assert!(spaced.len() < 2048);
        assert_eq!(web_link(Some(spaced)), None);
        assert_eq!(web_link(Some("ftp://example.org/a".to_string())), None);
        assert_eq!(web_link(None), None);
    }
}
