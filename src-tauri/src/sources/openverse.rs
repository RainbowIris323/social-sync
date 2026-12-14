//! Openverse: the search request and the parser for its answer.
//!
//! Openverse also lists Wikimedia Commons files; those are left out here, because Commons is
//! searched directly.

use super::json::{lenient, present, read_answer, records, web_link};
use super::text::{attribution_line, credit_line, openverse_licence, plain_text, shorten};
use super::{
    FetchFrom, ImageResult, MAX_CREATOR_CHARS, MAX_LICENCE_CODE_CHARS, MAX_RECORDS,
    MAX_TITLE_CHARS, PAGE_SIZE, Source,
};
use crate::storage::Result;
use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;

/// The licences asked for: ones that allow commercial use and changes.
const LICENCE_TYPES: &str = "commercial,modification";

/// The licence codes a record may carry to be kept: the ones that allow commercial use and
/// changes, which is what the search asks for. The answer is checked, not trusted.
const ALLOWED_LICENCES: [&str; 4] = ["by", "by-sa", "cc0", "pdm"];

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
    /// one, one whose licence code is not one of [`ALLOWED_LICENCES`], or one without an id, a
    /// file link, a thumbnail or a landing page that is a web link.
    ///
    /// The title and creator are made plain and cut to [`MAX_TITLE_CHARS`] and
    /// [`MAX_CREATOR_CHARS`]. The licence's version is named only when it is digits and dots of at
    /// most [`MAX_LICENCE_CODE_CHARS`] characters; a longer one makes the licence `See source`. A
    /// link is kept only when it is a web link of at most [`super::MAX_LINK_CHARS`] characters.
    fn into_result(self) -> Option<ImageResult> {
        let from_commons = self
            .source
            .as_deref()
            .is_some_and(|source| source.trim().eq_ignore_ascii_case("wikimedia"));
        if from_commons || self.mature == Some(true) {
            return None;
        }
        // Any code over the length cap is also not on the list.
        let code =
            present(self.license).filter(|code| ALLOWED_LICENCES.contains(&code.as_str()))?;
        let id = present(self.id)?;
        let url = present(self.url)?;
        let thumbnail_url = present(self.thumbnail)?;
        let landing_url = web_link(self.foreign_landing_url)?;
        let title = present(self.title.map(|title| plain_text(&title))).map_or_else(
            || "Untitled".to_string(),
            |title| shorten(&title, MAX_TITLE_CHARS),
        );
        let creator = present(self.creator.map(|creator| plain_text(&creator)))
            .map(|creator| shorten(&creator, MAX_CREATOR_CHARS));
        let version = present(self.license_version);
        let licence = match version {
            Some(version) if version.chars().count() > MAX_LICENCE_CODE_CHARS => {
                "See source".to_string()
            }
            version => {
                let version = version
                    .filter(|version| version.bytes().all(|b| b.is_ascii_digit() || b == b'.'));
                openverse_licence(&code, version.as_deref())
            }
        };
        let licence_url = web_link(self.license_url);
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
/// `page_count`). Only the first [`MAX_RECORDS`] records are read. A record that cannot be used
/// is left out; an answer that is not the JSON expected is a `network` error.
pub fn parse_search(bytes: &[u8]) -> Result<(Vec<ImageResult>, bool)> {
    let mut answer: Answer = read_answer(bytes, Source::Openverse)?;
    let more =
        matches!((answer.page, answer.page_count), (Some(page), Some(count)) if page < count);
    answer.results.truncate(MAX_RECORDS);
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
                 "foreign_landing_url": "https://example.org/a4", "width": "wide"},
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
        assert_eq!(bold.landing_url, "https://example.org/a4");
        assert_eq!((bold.width, bold.height), (0, 0));
    }

    /// One Openverse record with the given fields over a usable base.
    fn record(extra: &str) -> String {
        format!(
            r#"{{"results": [{{"id": "r", "url": "https://example.org/r.jpg",
                "thumbnail": "https://api.openverse.org/v1/images/r/thumb/",
                "foreign_landing_url": "https://example.org/r", "license": "by", "license_version": "4.0",
                "title": "T", {extra}}}]}}"#
        )
    }

    fn parse_one(extra: &str) -> Option<ImageResult> {
        parse_search(record(extra).as_bytes())
            .unwrap()
            .0
            .into_iter()
            .next()
    }

    #[test]
    fn openverse_keeps_only_web_links() {
        // A licence link that is not a web link is left out of the attribution.
        for bad in ["javascript:alert(1)", "not a link", "ftp://example.org/l"] {
            let result = parse_one(&format!(r#""license_url": "{bad}""#)).unwrap();
            assert_eq!(
                result.attribution, "\"T\". Licence: CC BY 4.0. Source: https://example.org/r",
                "{bad}"
            );
        }
        let result = parse_one(r#""license_url": "http://creativecommons.org/licenses/by/4.0/""#);
        assert!(
            result
                .unwrap()
                .attribution
                .contains("(http://creativecommons.org/licenses/by/4.0/)")
        );
        // A record whose landing page is missing or not a web link is left out.
        for landing in [
            r#""foreign_landing_url": null"#,
            r#""foreign_landing_url": "javascript:alert(1)""#,
        ] {
            let answer = record("\"creator\": \"c\"")
                .replace(r#""foreign_landing_url": "https://example.org/r""#, landing);
            assert!(
                parse_search(answer.as_bytes()).unwrap().0.is_empty(),
                "{landing}"
            );
        }
    }

    /// The licence named for a record with a licence code and version, or `None` when the record
    /// is left out.
    fn licence(code: &str, version: &str) -> Option<String> {
        let answer = record("\"creator\": \"c\"")
            .replace(r#""license": "by""#, &format!(r#""license": "{code}""#))
            .replace(
                r#""license_version": "4.0""#,
                &format!(r#""license_version": "{version}""#),
            );
        parse_search(answer.as_bytes())
            .unwrap()
            .0
            .into_iter()
            .next()
            .map(|result| result.licence)
    }

    #[test]
    fn openverse_names_only_plain_licence_versions() {
        assert_eq!(licence("by-sa", "3.0").as_deref(), Some("CC BY-SA 3.0"));
        assert_eq!(licence("by", "3.0<i>").as_deref(), Some("CC BY"));
        assert_eq!(licence("by", "v3").as_deref(), Some("CC BY"));
        // A version of twenty characters is named; a longer one is not believed.
        let twenty = "1.".repeat(10);
        assert_eq!(licence("by", &twenty), Some(format!("CC BY {twenty}")));
        let longer = format!("{twenty}1");
        assert_eq!(licence("by", &longer).as_deref(), Some("See source"));
    }

    #[test]
    fn openverse_keeps_only_licences_for_commercial_use_and_changes() {
        assert_eq!(licence("by", "4.0").as_deref(), Some("CC BY 4.0"));
        assert_eq!(licence("by-sa", "4.0").as_deref(), Some("CC BY-SA 4.0"));
        assert_eq!(licence("cc0", "1.0").as_deref(), Some("CC0 1.0"));
        assert_eq!(licence("pdm", "1.0").as_deref(), Some("Public domain"));
        // Any other code is left out, as a mature record is, however it is written.
        for code in [
            "by-nc",
            "by-nd",
            "by-nc-sa",
            "sampling+",
            "BY",
            "by<b>",
            "",
            &"by".repeat(11),
        ] {
            assert_eq!(licence(code, "4.0"), None, "{code}");
        }
        let without = record("\"creator\": \"c\"").replace(r#""license": "by","#, "");
        assert!(parse_search(without.as_bytes()).unwrap().0.is_empty());
    }

    #[test]
    fn openverse_reads_at_most_forty_records_of_an_answer() {
        let one = |n: usize| {
            format!(
                r#"{{"id": "r{n}", "url": "https://example.org/r.jpg", "license": "by",
                    "thumbnail": "https://api.openverse.org/v1/images/r{n}/thumb/",
                    "foreign_landing_url": "https://example.org/r"}}"#
            )
        };
        let all: Vec<_> = (0..50).map(one).collect();
        let answer = format!(r#"{{"results": [{}]}}"#, all.join(","));
        let (results, _) = parse_search(answer.as_bytes()).unwrap();
        assert_eq!(MAX_RECORDS, 40);
        assert_eq!(results.len(), 40);
        assert_eq!(results[39].id, "r39");
    }

    #[test]
    fn openverse_leaves_out_an_overlong_link() {
        let long = format!("https://example.org/{}", "a".repeat(2029));
        assert_eq!(long.len(), 2049);
        // A landing page that long leaves the record out.
        let answer =
            record("\"creator\": \"c\"").replace("https://example.org/r\"", &format!("{long}\""));
        assert!(parse_search(answer.as_bytes()).unwrap().0.is_empty());
        // A licence link that long is left out of the attribution.
        let result = parse_one(&format!(r#""license_url": "{long}""#)).unwrap();
        assert_eq!(
            result.attribution,
            "\"T\". Licence: CC BY 4.0. Source: https://example.org/r"
        );
    }

    #[test]
    fn openverse_cleans_and_cuts_titles_and_creators() {
        let title = "t".repeat(400);
        let creator = "c".repeat(400);
        let answer = record(&format!(r#""creator": "{creator}""#)).replace(
            r#""title": "T""#,
            &format!(r#""title": "\u202e{title}\u0007""#),
        );
        let result = &parse_search(answer.as_bytes()).unwrap().0[0];
        let cut_title = format!("{}…", "t".repeat(300));
        let cut_creator = format!("{}…", "c".repeat(300));
        assert_eq!(result.title, cut_title);
        assert_eq!(result.creator.as_deref(), Some(cut_creator.as_str()));
        assert_eq!(result.credit, format!("{}… · CC BY 4.0", "c".repeat(40)));
        assert_eq!(
            result.attribution,
            format!(
                "\"{cut_title}\" by {cut_creator}. Licence: CC BY 4.0. Source: https://example.org/r"
            )
        );
        let hidden =
            parse_one(r#""creator": "Gael\u200b \u2066Varoquaux\u2069 &#x202E;""#).unwrap();
        assert_eq!(hidden.creator.as_deref(), Some("Gael Varoquaux"));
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
