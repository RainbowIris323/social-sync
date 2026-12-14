//! The text rules every result follows: catalogue text made plain, licence names, and the short
//! credit and full attribution lines.
//!
//! Catalogue fields such as a Commons `Artist` are HTML. [`plain_text`] turns them into text, so
//! no markup ever reaches a credit.

use super::{MAX_CREDIT_CREATOR_CHARS, Source};

/// The longest entity reference [`plain_text`] reads, between `&` and `;`.
const MAX_ENTITY_CHARS: usize = 10;

/// Turns catalogue HTML into plain text: every tag is dropped, the entities `&amp;`, `&lt;`,
/// `&gt;`, `&quot;`, `&#39;` and `&nbsp;` and numeric references are decoded, runs of white space
/// become one space, and the ends are trimmed.
///
/// A tag is `<` followed by a letter, `/`, `!` or `?`, up to the next `>`; a tag with no end drops
/// the rest of the text. Any other `<` is kept as a character. An entity the list does not name is
/// kept as written, and a numeric reference to no character becomes `U+FFFD`.
pub fn plain_text(html: &str) -> String {
    let mut decoded = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find(['<', '&']) {
        decoded.push_str(&rest[..start]);
        let tail = &rest[start..];
        if let Some(after) = tail.strip_prefix('<') {
            let opens_tag = after
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?'));
            if !opens_tag {
                decoded.push('<');
                rest = after;
            } else if let Some(end) = tail.find('>') {
                rest = &tail[end + 1..];
            } else {
                rest = "";
            }
        } else if let Some((character, length)) = entity(tail) {
            decoded.push(character);
            rest = &tail[length..];
        } else {
            decoded.push('&');
            rest = &tail[1..];
        }
    }
    decoded.push_str(rest);
    collapse_white_space(&decoded)
}

/// Reads the entity reference at the start of `text` (which starts with `&`), returning the
/// character and the reference's length in bytes, or `None` when it is not one [`plain_text`]
/// decodes.
fn entity(text: &str) -> Option<(char, usize)> {
    let body = &text[1..];
    let end = body
        .char_indices()
        .take(MAX_ENTITY_CHARS + 1)
        .find(|&(_, c)| c == ';')?
        .0;
    let name = &body[..end];
    let character = match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "#39" => '\'',
        "nbsp" => '\u{a0}',
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse::<u32>().ok()?,
            };
            char::from_u32(code)
                .filter(|&c| c != '\0')
                .unwrap_or('\u{fffd}')
        }
    };
    Some((character, end + 2))
}

/// Replaces every run of white space with one space and trims both ends.
fn collapse_white_space(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Names an Openverse licence from its code and version: `pdm` is `Public domain`, `cc0` is
/// `CC0 <version>`, and any other code is `CC <CODE IN CAPITALS> <version>`. A missing or blank
/// version leaves the number out.
pub fn openverse_licence(code: &str, version: Option<&str>) -> String {
    let code = code.trim();
    if code.eq_ignore_ascii_case("pdm") {
        return "Public domain".to_string();
    }
    let name = if code.eq_ignore_ascii_case("cc0") {
        "CC0".to_string()
    } else {
        format!("CC {}", code.to_ascii_uppercase())
    };
    match version.map(str::trim).filter(|version| !version.is_empty()) {
        Some(version) => format!("{name} {version}"),
        None => name,
    }
}

/// The short credit shown under a picture: `<creator> · <licence>`, the creator cut to
/// [`MAX_CREDIT_CREATOR_CHARS`] characters with `…` in place of the rest. With no creator the
/// service is named instead.
pub fn credit_line(creator: Option<&str>, source: Source, licence: &str) -> String {
    let Some(creator) = creator else {
        return format!("{} · {licence}", source.name());
    };
    if creator.chars().count() <= MAX_CREDIT_CREATOR_CHARS {
        return format!("{creator} · {licence}");
    }
    let kept: String = creator.chars().take(MAX_CREDIT_CREATOR_CHARS).collect();
    format!("{}… · {licence}", kept.trim_end())
}

/// The full attribution kept with a picture:
/// `"<title>" by <creator>. Licence: <licence> (<licence link>). Source: <landing page>`.
/// With no creator the ` by <creator>` part is left out, and with no licence link the licence
/// ends the sentence. The creator is never cut.
pub fn attribution_line(
    title: &str,
    creator: Option<&str>,
    licence: &str,
    licence_url: Option<&str>,
    landing_url: &str,
) -> String {
    let by = creator
        .map(|creator| format!(" by {creator}"))
        .unwrap_or_default();
    let licence = match licence_url {
        Some(link) => format!("{licence} ({link})"),
        None => licence.to_string(),
    };
    format!("\"{title}\"{by}. Licence: {licence}. Source: {landing_url}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::Source;

    #[test]
    fn plain_text_strips_markup_and_entities() {
        assert_eq!(
            plain_text(
                "<a href=\"//commons.wikimedia.org/wiki/User:Gorgo\" title=\"User:Gorgo\">Gorgo</a>"
            ),
            "Gorgo"
        );
        assert_eq!(
            plain_text("Jerrye &amp; Roy  Klotz,\n MD"),
            "Jerrye & Roy Klotz, MD"
        );
        assert_eq!(plain_text("<span>A</span>&nbsp;&#66;&#x43; <br/>"), "A BC");
        assert_eq!(plain_text("<script>"), "");
    }

    #[test]
    fn plain_text_decodes_every_listed_entity_once() {
        assert_eq!(
            plain_text("&lt;b&gt; &quot;Q&quot; &#39;s&#39; &amp;amp;"),
            "<b> \"Q\" 's' &amp;"
        );
        // An unknown name, a reference with no end and one that names no character.
        assert_eq!(
            plain_text("&eacute; & &amp &#0; &#xD800;"),
            "&eacute; & &amp \u{fffd} \u{fffd}"
        );
    }

    #[test]
    fn plain_text_keeps_a_lone_angle_bracket_and_drops_an_unclosed_tag() {
        assert_eq!(plain_text("I <3 lakes, 2 < 3"), "I <3 lakes, 2 < 3");
        assert_eq!(plain_text("Kenny <a href=\"x"), "Kenny");
        assert_eq!(plain_text("A<!-- note -->B</p>"), "AB");
        assert_eq!(plain_text("   \t\n "), "");
    }

    #[test]
    fn openverse_licence_names() {
        assert_eq!(openverse_licence("by", Some("2.0")), "CC BY 2.0");
        assert_eq!(openverse_licence("by-sa", Some("3.0")), "CC BY-SA 3.0");
        assert_eq!(openverse_licence("cc0", Some("1.0")), "CC0 1.0");
        assert_eq!(openverse_licence("pdm", Some("1.0")), "Public domain");
        assert_eq!(openverse_licence("by", None), "CC BY");
        assert_eq!(openverse_licence("cc0", None), "CC0");
        assert_eq!(openverse_licence("by-nc", Some(" ")), "CC BY-NC");
    }

    #[test]
    fn credit_and_attribution_lines() {
        assert_eq!(
            credit_line(Some("Kenny Muir"), Source::Commons, "CC BY 2.0"),
            "Kenny Muir · CC BY 2.0"
        );
        assert_eq!(
            credit_line(None, Source::Commons, "CC BY-SA 3.0"),
            "Wikimedia Commons · CC BY-SA 3.0"
        );
        assert_eq!(
            credit_line(None, Source::Openverse, "CC0 1.0"),
            "Openverse · CC0 1.0"
        );
        assert_eq!(
            credit_line(
                Some("Onasill - Bill Badzo - 149 Million Views - Thank Y"),
                Source::Openverse,
                "Public domain"
            ),
            "Onasill - Bill Badzo - 149 Million Views… · Public domain"
        );
        assert_eq!(
            attribution_line(
                "Jokulsarlon lake, Iceland",
                Some("Kenny Muir"),
                "CC BY 2.0",
                Some("https://creativecommons.org/licenses/by/2.0"),
                "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
            ),
            "\"Jokulsarlon lake, Iceland\" by Kenny Muir. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
        );
        assert_eq!(
            attribution_line(
                "RAM n",
                None,
                "Public domain",
                None,
                "https://example.org/x"
            ),
            "\"RAM n\". Licence: Public domain. Source: https://example.org/x"
        );
    }

    #[test]
    fn the_credit_cuts_only_a_creator_over_forty_characters() {
        let forty = "a".repeat(40);
        assert_eq!(
            credit_line(Some(&forty), Source::Openverse, "CC BY 4.0"),
            format!("{forty} · CC BY 4.0")
        );
        // Characters, not bytes: forty-one letters with accents are cut after the fortieth.
        let accented = "é".repeat(41);
        assert_eq!(
            credit_line(Some(&accented), Source::Commons, "CC0"),
            format!("{}… · CC0", "é".repeat(40))
        );
        // A cut that ends on a space leaves the space out.
        let spaced = format!("{} {}", "b".repeat(39), "c".repeat(10));
        assert_eq!(
            credit_line(Some(&spaced), Source::Commons, "CC0"),
            format!("{}… · CC0", "b".repeat(39))
        );
    }

    #[test]
    fn the_attribution_never_cuts_the_creator() {
        let long = "Onasill - Bill Badzo - 149 Million Views - Thank Y";
        let line = attribution_line("T", Some(long), "CC BY 2.0", None, "https://example.org/t");
        assert_eq!(
            line,
            format!("\"T\" by {long}. Licence: CC BY 2.0. Source: https://example.org/t")
        );
    }
}
