//! Wikimedia Commons: the search and file requests, and the parsers for their answers.
//!
//! Both requests go to the MediaWiki action API. A search lists files with their size, type,
//! thumbnail and licence metadata; the file request asks for one file's rendering at
//! [`COMMONS_PICK_WIDTH`] pixels, which is what a picked result fetches.

use super::json::{lenient, present, read_answer, records, unreadable, web_link};
use super::text::{attribution_line, credit_line, plain_text, shorten};
use super::{
    COMMONS_PICK_WIDTH, COMMONS_THUMB_WIDTH, FetchFrom, ImageResult, MAX_CREATOR_CHARS,
    MAX_LICENCE_CHARS, MAX_RECORDS, MAX_TITLE_CHARS, PAGE_SIZE, Source,
};
use crate::storage::Result;
use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;

/// The file types a search keeps: pictures the app can show once fetched (SVG and TIFF files are
/// fetched as Commons' renderings of them).
const PICTURE_TYPES: [&str; 5] = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/svg+xml",
    "image/tiff",
];

/// The search request for one page: files (namespace 6) matching the query, with their
/// `imageinfo` and the four metadata fields the credit needs.
pub fn search_url(api: &Url, query: &str, page: u32) -> Url {
    let offset = u64::from(page.saturating_sub(1)) * u64::from(PAGE_SIZE);
    let mut url = api.clone();
    url.set_fragment(None);
    url.query_pairs_mut()
        .clear()
        .append_pair("action", "query")
        .append_pair("format", "json")
        .append_pair("formatversion", "2")
        .append_pair("generator", "search")
        .append_pair("gsrsearch", query)
        .append_pair("gsrnamespace", "6")
        .append_pair("gsrlimit", &PAGE_SIZE.to_string())
        .append_pair("gsroffset", &offset.to_string())
        .append_pair("prop", "imageinfo")
        .append_pair("iiprop", "url|size|mime|extmetadata")
        .append_pair("iiurlwidth", &COMMONS_THUMB_WIDTH.to_string())
        .append_pair(
            "iiextmetadatafilter",
            "ObjectName|Artist|LicenseShortName|LicenseUrl",
        );
    url
}

/// The request for one file's rendering at [`COMMONS_PICK_WIDTH`] pixels wide (or the file itself
/// when it is narrower).
pub fn file_url(api: &Url, title: &str) -> Url {
    let mut url = api.clone();
    url.set_fragment(None);
    url.query_pairs_mut()
        .clear()
        .append_pair("action", "query")
        .append_pair("format", "json")
        .append_pair("formatversion", "2")
        .append_pair("titles", title)
        .append_pair("prop", "imageinfo")
        .append_pair("iiprop", "url|size|mime")
        .append_pair("iiurlwidth", &COMMONS_PICK_WIDTH.to_string());
    url
}

/// An answer from the action API. `query` is missing when a search finds nothing; `error` is
/// there when the API refused the request.
#[derive(Deserialize)]
struct Answer {
    #[serde(default, deserialize_with = "lenient")]
    query: Option<Query>,
    #[serde(default, rename = "continue", deserialize_with = "lenient")]
    next: Option<Continue>,
    #[serde(default)]
    error: Option<Value>,
}

/// The pages an answer lists.
#[derive(Deserialize)]
struct Query {
    #[serde(default, deserialize_with = "lenient")]
    pages: Option<Vec<Value>>,
}

/// Where the next page of a search starts.
#[derive(Deserialize)]
struct Continue {
    #[serde(default, deserialize_with = "lenient")]
    gsroffset: Option<Value>,
}

/// One file page, every field optional.
#[derive(Deserialize)]
struct Page {
    #[serde(default, deserialize_with = "lenient")]
    title: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    index: Option<i64>,
    #[serde(default, deserialize_with = "lenient")]
    imageinfo: Option<Vec<Value>>,
}

/// A page's `imageinfo` entry.
#[derive(Deserialize)]
struct ImageInfo {
    #[serde(default, deserialize_with = "lenient")]
    mime: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    width: Option<u32>,
    #[serde(default, deserialize_with = "lenient")]
    height: Option<u32>,
    #[serde(default, deserialize_with = "lenient")]
    thumburl: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    descriptionurl: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    extmetadata: Option<ExtMetadata>,
}

/// The metadata fields a search asks for. Their values are HTML.
#[derive(Deserialize, Default)]
struct ExtMetadata {
    #[serde(default, rename = "ObjectName", deserialize_with = "lenient")]
    object_name: Option<Field>,
    #[serde(default, rename = "Artist", deserialize_with = "lenient")]
    artist: Option<Field>,
    #[serde(default, rename = "LicenseShortName", deserialize_with = "lenient")]
    licence: Option<Field>,
    #[serde(default, rename = "LicenseUrl", deserialize_with = "lenient")]
    licence_url: Option<Field>,
}

/// One metadata field.
#[derive(Deserialize)]
struct Field {
    #[serde(default, deserialize_with = "lenient")]
    value: Option<String>,
}

/// A metadata field's value as plain text, when it is there and not blank.
fn text(field: Option<Field>) -> Option<String> {
    present(
        field
            .and_then(|field| field.value)
            .map(|value| plain_text(&value)),
    )
}

/// The title a file shows when its metadata names none: the page title without `File:` and the
/// extension, made plain.
fn title_from_page(page_title: &str) -> String {
    let name = page_title.strip_prefix("File:").unwrap_or(page_title);
    let name = match name.rsplit_once('.') {
        Some((stem, _)) if !stem.trim().is_empty() => stem,
        _ => name,
    };
    present(Some(plain_text(name))).unwrap_or_else(|| "Untitled".to_string())
}

impl Page {
    /// The result this page shows, or `None` when it is left out: no title, no `imageinfo`, a file
    /// type that is not a picture, no thumbnail, or no description page that is a web link.
    ///
    /// Every metadata field is made plain; the title, creator and licence name are cut to
    /// [`MAX_TITLE_CHARS`], [`MAX_CREATOR_CHARS`] and [`MAX_LICENCE_CHARS`], and the licence link
    /// is kept only when it is a web link of at most [`super::MAX_LINK_CHARS`] characters.
    fn into_result(self) -> Option<ImageResult> {
        let page_title = present(self.title)?;
        let info = records::<ImageInfo>(self.imageinfo?).next()?;
        let picture = info
            .mime
            .as_deref()
            .is_some_and(|mime| PICTURE_TYPES.contains(&mime.trim()));
        if !picture {
            return None;
        }
        let thumbnail_url = present(info.thumburl)?;
        let landing_url = web_link(info.descriptionurl)?;
        let metadata = info.extmetadata.unwrap_or_default();
        let title = text(metadata.object_name).unwrap_or_else(|| title_from_page(&page_title));
        let title = shorten(&title, MAX_TITLE_CHARS);
        let creator = text(metadata.artist).map(|creator| shorten(&creator, MAX_CREATOR_CHARS));
        let licence = text(metadata.licence).map_or_else(
            || "See source".to_string(),
            |licence| shorten(&licence, MAX_LICENCE_CHARS),
        );
        let licence_url = web_link(text(metadata.licence_url));
        Some(ImageResult {
            source: Source::Commons,
            credit: credit_line(creator.as_deref(), Source::Commons, &licence),
            attribution: attribution_line(
                &title,
                creator.as_deref(),
                &licence,
                licence_url.as_deref(),
                &landing_url,
            ),
            id: page_title.clone(),
            title,
            creator,
            licence,
            landing_url,
            thumbnail_url,
            width: info.width.unwrap_or(0),
            height: info.height.unwrap_or(0),
            pick: FetchFrom::Commons { title: page_title },
        })
    }
}

/// Reads a search answer into its results, in the search's own order (each page's `index`), and
/// whether there is another page (`continue.gsroffset`). Only the first [`MAX_RECORDS`] pages
/// listed are read. A page that cannot be used is left out; an answer that is not the JSON
/// expected, or an API error, is a `network` error.
pub fn parse_search(bytes: &[u8]) -> Result<(Vec<ImageResult>, bool)> {
    let answer: Answer = read_answer(bytes, Source::Commons)?;
    if answer.error.is_some() {
        return Err(unreadable(Source::Commons));
    }
    let more = answer
        .next
        .is_some_and(|next| next.gsroffset.is_some_and(|offset| !offset.is_null()));
    let mut pages = answer
        .query
        .and_then(|query| query.pages)
        .unwrap_or_default();
    pages.truncate(MAX_RECORDS);
    let mut pages: Vec<Page> = records(pages).collect();
    // A stable sort, so pages without an index keep their order, after the others.
    pages.sort_by_key(|page| page.index.unwrap_or(i64::MAX));
    let results = pages.into_iter().filter_map(Page::into_result).collect();
    Ok((results, more))
}

/// Reads a file answer into the link of the file to fetch: the first page's first `imageinfo`
/// entry's `thumburl`. A missing file, or an answer that is not the JSON expected, is a `network`
/// error.
pub fn parse_file(bytes: &[u8]) -> Result<Url> {
    let answer: Answer = read_answer(bytes, Source::Commons)?;
    let pages = answer
        .query
        .and_then(|query| query.pages)
        .unwrap_or_default();
    records::<Page>(pages)
        .next()
        .and_then(|page| page.imageinfo)
        .and_then(|info| records::<ImageInfo>(info).next())
        .and_then(|info| present(info.thumburl))
        .and_then(|link| Url::parse(&link).ok())
        .ok_or_else(|| unreadable(Source::Commons))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::{FetchFrom, Source};
    use crate::storage::ErrorCode;
    use std::collections::HashMap;

    const FIXTURE: &[u8] = include_bytes!("../../tests/fixtures/sources/commons-search.json");
    const FILE_FIXTURE: &[u8] = include_bytes!("../../tests/fixtures/sources/commons-file.json");

    #[test]
    fn commons_parses_the_saved_answer() {
        let (results, more) = parse_search(FIXTURE).unwrap();
        assert!(more); // continue.gsroffset is 20
        assert_eq!(
            results.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(),
            [
                "Jokulsarlon lake, Iceland",
                "Lake Tenaya in Yosemite NP",
                "Moraine Lake 17092005",
                "Lake Kinney mit Mount Whitehorn",
                "RAM n"
            ]
        );
        let first = &results[0];
        assert_eq!(first.source, Source::Commons);
        assert_eq!(first.id, "File:Jokulsarlon lake, Iceland.jpg");
        assert_eq!(first.creator.as_deref(), Some("Kenny Muir"));
        assert_eq!(first.licence, "CC BY 2.0");
        assert_eq!(first.credit, "Kenny Muir · CC BY 2.0");
        assert_eq!(
            first.attribution,
            "\"Jokulsarlon lake, Iceland\" by Kenny Muir. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
        );
        assert_eq!(
            first.landing_url,
            "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
        );
        assert!(
            first
                .thumbnail_url
                .starts_with("https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/")
        );
        assert_eq!((first.width, first.height), (2921, 1931));
        assert_eq!(
            first.pick,
            FetchFrom::Commons {
                title: "File:Jokulsarlon lake, Iceland.jpg".into()
            }
        );
        // The creator given as a link comes out as its text.
        assert_eq!(results[2].creator.as_deref(), Some("Gorgo"));
        assert_eq!(results[2].licence, "Public domain");
        assert!(
            results[2]
                .attribution
                .contains("Licence: Public domain. Source:")
        ); // no licence link in the record
        assert_eq!(results[4].creator, None);
        assert_eq!(results[4].credit, "Wikimedia Commons · CC BY-SA 3.0");
    }

    #[test]
    fn commons_survives_ragged_records() {
        let answer = br#"{
            "batchcomplete": true,
            "query": {"pages": [
                {"title": "File:Report.pdf", "index": 1, "imageinfo": [{"mime": "application/pdf",
                  "thumburl": "https://thumb.wikimedia.org/r.png", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Report.pdf"}]},
                {"title": "File:Spin.gif", "index": 2, "imageinfo": [{"mime": "image/gif",
                  "thumburl": "https://thumb.wikimedia.org/s.gif", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Spin.gif"}]},
                {"title": "File:Gone.jpg", "index": 3, "missing": true},
                {"title": "File:Old map.svg", "index": 4, "imageinfo": [{"mime": "image/svg+xml", "width": 800, "height": 600,
                  "thumburl": "https://thumb.wikimedia.org/o.png", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Old_map.svg"}]},
                {"title": "File:Blank artist.png", "index": 0, "imageinfo": [{"mime": "image/png",
                  "thumburl": "https://thumb.wikimedia.org/b.png", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Blank_artist.png",
                  "extmetadata": {"ObjectName": {"value": "  "}, "Artist": {"value": "<span> </span>"},
                                  "LicenseShortName": {"value": "CC BY-SA 4.0"}, "LicenseUrl": {"value": 7}}}]},
                null,
                {"title": "File:No thumb.webp", "index": 5, "imageinfo": [{"mime": "image/webp",
                  "descriptionurl": "https://commons.wikimedia.org/wiki/File:No_thumb.webp"}]}
            ]}
        }"#;
        let (results, more) = parse_search(answer).unwrap();
        assert!(!more); // no "continue"
        let ids: Vec<_> = results.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["File:Blank artist.png", "File:Old map.svg"]);
        let blank = &results[0];
        assert_eq!(blank.title, "Blank artist");
        assert_eq!(blank.creator, None);
        assert_eq!(blank.credit, "Wikimedia Commons · CC BY-SA 4.0");
        assert!(blank.attribution.contains("Licence: CC BY-SA 4.0. Source:"));
        let map = &results[1];
        assert_eq!(map.title, "Old map");
        assert_eq!(map.licence, "See source");
        assert_eq!(map.credit, "Wikimedia Commons · See source");
        assert_eq!((map.width, map.height), (800, 600));

        let (results, more) = parse_search(br#"{"batchcomplete":true}"#).unwrap();
        assert!(results.is_empty());
        assert!(!more);
    }

    /// One Commons page with the given `imageinfo` fields and metadata over a usable base.
    fn page(title: &str, info: &str, metadata: &str) -> Vec<ImageResult> {
        let answer = format!(
            r#"{{"query": {{"pages": [{{"title": "{title}", "index": 1, "imageinfo": [{{
                "mime": "image/jpeg", "thumburl": "https://thumb.wikimedia.org/t.jpg",
                {info} "extmetadata": {{{metadata}}}}}]}}]}}}}"#
        );
        parse_search(answer.as_bytes()).unwrap().0
    }

    const LANDING: &str = r#""descriptionurl": "https://commons.wikimedia.org/wiki/File:A.jpg","#;

    #[test]
    fn commons_keeps_only_web_links() {
        let results = page(
            "File:A.jpg",
            LANDING,
            r#""LicenseShortName": {"value": "CC BY 4.0"}, "LicenseUrl": {"value": "javascript:alert(1)"}"#,
        );
        assert_eq!(
            results[0].attribution,
            "\"A\". Licence: CC BY 4.0. Source: https://commons.wikimedia.org/wiki/File:A.jpg"
        );
        for landing in [
            r#""descriptionurl": "ftp://commons.wikimedia.org/x","#,
            r#""descriptionurl": "not a link","#,
            "",
        ] {
            assert!(page("File:A.jpg", landing, "").is_empty(), "{landing}");
        }
    }

    #[test]
    fn commons_cleans_and_cuts_every_shown_field() {
        let results = page(
            "File:\u{202e}Evil\u{200b}.jpg",
            LANDING,
            r#""Artist": {"value": "<b>Ann</b>\u2066 Example\u0000"},
               "LicenseShortName": {"value": "CC BY\u202e 4.0&#x200F;"}"#,
        );
        let result = &results[0];
        assert_eq!(result.title, "Evil");
        assert_eq!(result.creator.as_deref(), Some("Ann Example"));
        assert_eq!(result.licence, "CC BY 4.0");
        assert_eq!(result.credit, "Ann Example · CC BY 4.0");

        let long = format!(
            r#""ObjectName": {{"value": "{}"}}, "Artist": {{"value": "{}"}}"#,
            "o".repeat(400),
            "a".repeat(400)
        );
        let result = &page("File:A.jpg", LANDING, &long)[0];
        let cut_title = format!("{}…", "o".repeat(300));
        let cut_creator = format!("{}…", "a".repeat(300));
        assert_eq!(result.title, cut_title);
        assert_eq!(result.creator.as_deref(), Some(cut_creator.as_str()));
        assert_eq!(
            result.attribution,
            format!(
                "\"{cut_title}\" by {cut_creator}. Licence: See source. Source: https://commons.wikimedia.org/wiki/File:A.jpg"
            )
        );
    }

    #[test]
    fn commons_cuts_a_long_licence_name() {
        let eighty = "L".repeat(80);
        let results = page(
            "File:A.jpg",
            LANDING,
            &format!(r#""LicenseShortName": {{"value": "{eighty}"}}"#),
        );
        assert_eq!(results[0].licence, eighty);
        let results = page(
            "File:A.jpg",
            LANDING,
            &format!(r#""LicenseShortName": {{"value": "{}"}}"#, "L".repeat(81)),
        );
        assert_eq!(MAX_LICENCE_CHARS, 80);
        assert_eq!(results[0].licence, format!("{eighty}…"));
        assert_eq!(results[0].credit, format!("Wikimedia Commons · {eighty}…"));
    }

    #[test]
    fn commons_leaves_out_an_overlong_link() {
        let long = format!("https://commons.wikimedia.org/{}", "a".repeat(2019));
        assert_eq!(long.len(), 2049);
        let landing = format!(r#""descriptionurl": "{long}","#);
        assert!(page("File:A.jpg", &landing, "").is_empty());
        let results = page(
            "File:A.jpg",
            LANDING,
            &format!(
                r#""LicenseShortName": {{"value": "CC BY 4.0"}}, "LicenseUrl": {{"value": "{long}"}}"#
            ),
        );
        assert_eq!(
            results[0].attribution,
            "\"A\". Licence: CC BY 4.0. Source: https://commons.wikimedia.org/wiki/File:A.jpg"
        );
    }

    #[test]
    fn commons_reads_at_most_forty_records_of_an_answer() {
        let one = |n: usize| {
            format!(
                r#"{{"title": "File:R{n}.jpg", "index": {n}, "imageinfo": [{{"mime": "image/jpeg",
                    "thumburl": "https://thumb.wikimedia.org/t.jpg",
                    "descriptionurl": "https://commons.wikimedia.org/wiki/File:R.jpg"}}]}}"#
            )
        };
        let all: Vec<_> = (0..50).map(one).collect();
        let answer = format!(r#"{{"query": {{"pages": [{}]}}}}"#, all.join(","));
        let (results, _) = parse_search(answer.as_bytes()).unwrap();
        assert_eq!(results.len(), 40);
        assert_eq!(results[39].id, "File:R39.jpg");
    }

    #[test]
    fn commons_rejects_what_is_not_the_expected_json() {
        let error_answer = br#"{"error": {"code": "badvalue", "info": "No."}}"#;
        for answer in [&b"<html>"[..], b"[]", error_answer] {
            let error = parse_search(answer).unwrap_err();
            assert_eq!(error.code, ErrorCode::Network);
            assert_eq!(
                error.message,
                "Wikimedia Commons sent an answer the app could not read."
            );
        }
        for answer in [
            &b"<html>"[..],
            br#"{"query": {"pages": [{"title": "File:Gone.jpg", "missing": true}]}}"#,
            br#"{"query": {"pages": [{"imageinfo": [{"thumburl": "not a link"}]}]}}"#,
        ] {
            let error = parse_file(answer).unwrap_err();
            assert_eq!(error.code, ErrorCode::Network);
            assert_eq!(
                error.message,
                "Wikimedia Commons sent an answer the app could not read."
            );
        }
    }

    #[test]
    fn commons_file_url_comes_from_the_saved_answer() {
        assert_eq!(
            parse_file(FILE_FIXTURE).unwrap().as_str(),
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/97/LTO-3_cartridge_memory_chip.jpg/1920px-LTO-3_cartridge_memory_chip.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
        );
    }

    #[test]
    fn request_urls_carry_the_documented_parameters() {
        let api = Url::parse("https://commons.wikimedia.org/w/api.php").unwrap();
        let url = search_url(&api, "a&b", 3);
        assert_eq!(url.host_str(), Some("commons.wikimedia.org"));
        assert_eq!(url.path(), "/w/api.php");
        let pairs: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs.len(), 12);
        assert_eq!(pairs["action"], "query");
        assert_eq!(pairs["format"], "json");
        assert_eq!(pairs["formatversion"], "2");
        assert_eq!(pairs["generator"], "search");
        assert_eq!(pairs["gsrsearch"], "a&b");
        assert_eq!(pairs["gsrnamespace"], "6");
        assert_eq!(pairs["gsrlimit"], "20");
        assert_eq!(pairs["gsroffset"], "40");
        assert_eq!(pairs["prop"], "imageinfo");
        assert_eq!(pairs["iiprop"], "url|size|mime|extmetadata");
        assert_eq!(pairs["iiurlwidth"], "330");
        assert_eq!(
            pairs["iiextmetadatafilter"],
            "ObjectName|Artist|LicenseShortName|LicenseUrl"
        );
        assert_eq!(
            search_url(&api, "x", 1)
                .query_pairs()
                .find(|(k, _)| k == "gsroffset")
                .unwrap()
                .1,
            "0"
        );

        let url = file_url(&api, "File:A b.jpg");
        let pairs: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs.len(), 7);
        assert_eq!(pairs["action"], "query");
        assert_eq!(pairs["format"], "json");
        assert_eq!(pairs["formatversion"], "2");
        assert_eq!(pairs["titles"], "File:A b.jpg");
        assert_eq!(pairs["prop"], "imageinfo");
        assert_eq!(pairs["iiprop"], "url|size|mime");
        assert_eq!(pairs["iiurlwidth"], "1920");
    }
}
