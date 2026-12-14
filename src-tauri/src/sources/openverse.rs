//! Openverse: the search request and the parser for its answer.
//!
//! Openverse also lists Wikimedia Commons files; those are left out here, because Commons is
//! searched directly.

use super::json::{lenient, present, read_answer, records};
use super::text::{attribution_line, credit_line, openverse_licence, plain_text};
use super::{FetchFrom, ImageResult, PAGE_SIZE, Source};
use crate::storage::Result;
use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;

/// The licences asked for: ones that allow commercial use and changes.
const LICENCE_TYPES: &str = "commercial,modification";

/// The start of a result's own page on Openverse, which stands in for a missing landing page.
const RESULT_PAGE: &str = "https://openverse.org/image/";

/// The search request for one page: `<base>/v1/images/` with the query, the licence filter, the
/// page size, the page and `mature=false`.
pub fn search_url(base: &Url, query: &str, page: u32) -> Url {
    let mut url = base.clone();
    url.set_fragment(None);
    if let Ok(mut segments) = url.path_segments_mut() {
        segments.pop_if_empty().extend(["v1", "images", ""]);
    }
    url.query_pairs_mut()
        .clear()
        .append_pair("q", query)
        .append_pair("license_type", LICENCE_TYPES)
        .append_pair("page_size", &PAGE_SIZE.to_string())
        .append_pair("page", &page.to_string())
        .append_pair("mature", "false");
    url
}

/// A search answer. `results` must be there; everything else may be missing.
#[derive(Deserialize)]
struct Answer {
    results: Vec<Value>,
    #[serde(default, deserialize_with = "lenient")]
    page: Option<u32>,
    #[serde(default, deserialize_with = "lenient")]
    page_count: Option<u32>,
}

/// One result in a search answer, every field optional.
#[derive(Deserialize)]
struct Record {
    #[serde(default, deserialize_with = "lenient")]
    id: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    title: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    creator: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    license: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    license_version: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    license_url: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    url: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    thumbnail: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    foreign_landing_url: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    source: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    mature: Option<bool>,
    #[serde(default, deserialize_with = "lenient")]
    width: Option<u32>,
    #[serde(default, deserialize_with = "lenient")]
    height: Option<u32>,
}

impl Record {
    /// The result this record shows, or `None` when it is left out: a Commons file, a mature
    /// one, or one without an id, a file link or a thumbnail.
    fn into_result(self) -> Option<ImageResult> {
        let from_commons = self
            .source
            .as_deref()
            .is_some_and(|source| source.trim().eq_ignore_ascii_case("wikimedia"));
        if from_commons || self.mature == Some(true) {
            return None;
        }
        let id = present(self.id)?;
        let url = present(self.url)?;
        let thumbnail_url = present(self.thumbnail)?;
        let title = present(self.title.map(|title| plain_text(&title)))
            .unwrap_or_else(|| "Untitled".to_string());
        let creator = present(self.creator.map(|creator| plain_text(&creator)));
        let licence = match present(self.license) {
            Some(code) => openverse_licence(&code, self.license_version.as_deref()),
            None => "See source".to_string(),
        };
        let licence_url = present(self.license_url);
        let landing_url =
            present(self.foreign_landing_url).unwrap_or_else(|| format!("{RESULT_PAGE}{id}"));
        Some(ImageResult {
            source: Source::Openverse,
            credit: credit_line(creator.as_deref(), Source::Openverse, &licence),
            attribution: attribution_line(
                &title,
                creator.as_deref(),
                &licence,
                licence_url.as_deref(),
                &landing_url,
            ),
            id,
            title,
            creator,
            licence,
            landing_url,
            thumbnail_url,
            width: self.width.unwrap_or(0),
            height: self.height.unwrap_or(0),
            pick: FetchFrom::Openverse { url },
        })
    }
}

/// Reads a search answer into its results and whether there is another page (`page` below
/// `page_count`). A record that cannot be used is left out; an answer that is not the JSON
/// expected is a `network` error.
pub fn parse_search(bytes: &[u8]) -> Result<(Vec<ImageResult>, bool)> {
    let answer: Answer = read_answer(bytes, Source::Openverse)?;
    let more =
        matches!((answer.page, answer.page_count), (Some(page), Some(count)) if page < count);
    let results = records::<Record>(answer.results)
        .filter_map(Record::into_result)
        .collect();
    Ok((results, more))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::{FetchFrom, Source};
    use crate::storage::ErrorCode;
    use std::collections::HashMap;

    const FIXTURE: &[u8] = include_bytes!("../../tests/fixtures/sources/openverse-search.json");

    #[test]
    fn openverse_parses_the_saved_answer() {
        let (results, more) = parse_search(FIXTURE).unwrap();
        assert!(more); // page 1 of 12
        assert_eq!(results.len(), 3); // the wikimedia record is left out
        let dawn = &results[1];
        assert_eq!(dawn.source, Source::Openverse);
        assert_eq!(dawn.id, "f9812900-83f8-49a6-9d86-f2185f64e142");
        assert_eq!(dawn.title, "Dawn on a mountain lake — Morskie Oko, Poland");
        assert_eq!(dawn.creator.as_deref(), Some("Gael Varoquaux"));
        assert_eq!(dawn.licence, "CC BY 2.0");
        assert_eq!(dawn.credit, "Gael Varoquaux · CC BY 2.0");
        assert_eq!(
            dawn.attribution,
            "\"Dawn on a mountain lake — Morskie Oko, Poland\" by Gael Varoquaux. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/). Source: https://www.flickr.com/photos/66885349@N03/37504444722"
        );
        assert_eq!(
            dawn.landing_url,
            "https://www.flickr.com/photos/66885349@N03/37504444722"
        );
        assert_eq!(
            dawn.thumbnail_url,
            "https://api.openverse.org/v1/images/f9812900-83f8-49a6-9d86-f2185f64e142/thumb/"
        );
        assert_eq!((dawn.width, dawn.height), (1024, 683));
        assert_eq!(
            dawn.pick,
            FetchFrom::Openverse {
                url: "https://live.staticflickr.com/4459/37504444722_f8220066f5_b.jpg".into()
            }
        );
        assert_eq!(results[0].licence, "Public domain");
        assert_eq!(
            results[0].credit,
            "Onasill - Bill Badzo - 149 Million Views… · Public domain"
        );
        assert_eq!(results[2].licence, "CC BY-SA 2.0");
    }

    #[test]
    fn openverse_survives_ragged_records() {
        let answer = br#"{
            "page": 3,
            "page_count": 3,
            "results": [
                {"id": "a1", "title": null, "creator": null, "license": "by", "license_version": "4.0",
                 "url": "https://example.org/a1.jpg", "thumbnail": "https://api.openverse.org/v1/images/a1/thumb/",
                 "foreign_landing_url": "https://example.org/a1", "width": 10, "height": 20},
                {"id": "a2", "title": "Mature", "mature": true, "license": "by", "license_version": "4.0",
                 "url": "https://example.org/a2.jpg", "thumbnail": "https://api.openverse.org/v1/images/a2/thumb/"},
                {"id": "a3", "title": "No url", "license": "by", "license_version": "4.0",
                 "thumbnail": "https://api.openverse.org/v1/images/a3/thumb/"},
                {"id": "a4", "title": "<b>Bold</b> &amp; plain", "creator": "   ", "license": "cc0",
                 "url": "https://example.org/a4.jpg", "thumbnail": "https://api.openverse.org/v1/images/a4/thumb/",
                 "width": "wide"},
                null,
                {"id": 5, "url": "https://example.org/a5.jpg", "thumbnail": "https://example.org/a5-thumb.jpg"},
                {"id": "a6", "title": "No thumbnail", "url": "https://example.org/a6.jpg"}
            ]
        }"#;
        let (results, more) = parse_search(answer).unwrap();
        assert!(!more); // page 3 of 3
        let ids: Vec<_> = results.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["a1", "a4"]);
        let untitled = &results[0];
        assert_eq!(untitled.title, "Untitled");
        assert_eq!(untitled.creator, None);
        assert_eq!(untitled.credit, "Openverse · CC BY 4.0");
        assert_eq!(
            untitled.attribution,
            "\"Untitled\". Licence: CC BY 4.0. Source: https://example.org/a1"
        );
        assert_eq!((untitled.width, untitled.height), (10, 20));
        let bold = &results[1];
        assert_eq!(bold.title, "Bold & plain");
        assert_eq!(bold.creator, None);
        assert_eq!(bold.licence, "CC0");
        assert_eq!(bold.credit, "Openverse · CC0");
        // With no landing page in the record, its page on Openverse stands in.
        assert_eq!(bold.landing_url, "https://openverse.org/image/a4");
        assert_eq!((bold.width, bold.height), (0, 0));
    }

    #[test]
    fn openverse_rejects_what_is_not_the_expected_json() {
        for answer in [
            &b"<html>"[..],
            b"[]",
            b"{\"results\": 5}",
            b"{\"detail\": \"x\"}",
        ] {
            let error = parse_search(answer).unwrap_err();
            assert_eq!(error.code, ErrorCode::Network);
            assert_eq!(
                error.message,
                "Openverse sent an answer the app could not read."
            );
        }
    }

    #[test]
    fn request_url_carries_the_documented_parameters() {
        let base = Url::parse("https://api.openverse.org").unwrap();
        let url = search_url(&base, "mountain lake", 2);
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("api.openverse.org"));
        assert_eq!(url.path(), "/v1/images/");
        let pairs: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs.len(), 5);
        assert_eq!(pairs["q"], "mountain lake");
        assert_eq!(pairs["license_type"], "commercial,modification");
        assert_eq!(pairs["page_size"], "20");
        assert_eq!(pairs["page"], "2");
        assert_eq!(pairs["mature"], "false");
        // Under the automation origin the path keeps its prefix.
        let stub = Url::parse("http://127.0.0.1:8123/openverse").unwrap();
        assert_eq!(search_url(&stub, "x", 1).path(), "/openverse/v1/images/");
        // A query cannot add parameters of its own.
        let sneaky = search_url(&base, "lake&mature=true", 1);
        let pairs: HashMap<_, _> = sneaky.query_pairs().into_owned().collect();
        assert_eq!(pairs["q"], "lake&mature=true");
        assert_eq!(pairs["mature"], "false");
    }
}
