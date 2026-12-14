//! Reading the services' JSON answers so that one odd record, or one odd field, never costs the
//! page.

use super::Source;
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
/// it back out (so characters that do not belong in a link are percent-encoded).
pub fn web_link(text: Option<String>) -> Option<String> {
    let url = Url::parse(&present(text)?).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.into())
}
