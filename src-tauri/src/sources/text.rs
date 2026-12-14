//! The text rules every result follows: catalogue text made plain, licence names, and the short
//! credit and full attribution lines.
//!
//! Catalogue fields such as a Commons `Artist` are HTML. [`plain_text`] turns them into text, so
//! no markup ever reaches a credit.

use super::{MAX_CREDIT_CREATOR_CHARS, Source};

/// The longest entity reference [`plain_text`] reads, between `&` and `;`.
const MAX_ENTITY_CHARS: usize = 10;

/// Turns catalogue HTML into plain text: every tag is dropped, the entities `&amp;`, `&lt;`,
/// `&gt;`, `&quot;`, `&#39;` and `&nbsp;` and numeric references are decoded, hidden characters
/// are dropped, runs of white space become one space, and the ends are trimmed.
///
/// A tag is `<` followed by a letter, `/`, `!` or `?`, up to the next `>`; a tag with no end drops
/// the rest of the text. Any other `<` is kept as a character. A numeric reference is `&#` and
/// decimal digits, or `&#x` and hex digits, then `;`. An entity the list does not name is kept as
/// written, and a numeric reference to no character becomes `U+FFFD`. The hidden characters are
/// control characters other than white space, and the bidirectional and zero-width formatting
/// characters (see [`is_hidden`]), whether written as they are or as references.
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
            // Digits only: `u32`'s parsers would also take a leading `+`.
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) if !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit()) => {
                    u32::from_str_radix(hex, 16).ok()?
                }
                None if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) => {
                    number.parse::<u32>().ok()?
                }
                _ => return None,
            };
            char::from_u32(code)
                .filter(|&c| c != '\0')
                .unwrap_or('\u{fffd}')
        }
    };
    Some((character, end + 2))
}

/// Whether a character is one [`plain_text`] drops: a control character that is not white space,
/// a bidirectional mark, embedding, override or isolate (U+061C, U+200E, U+200F, U+202A to
/// U+202E, U+2066 to U+2069), a zero-width or invisible formatting character (U+00AD, U+180E,
/// U+200B to U+200D, U+2060 to U+2064, U+206A to U+206F, U+FEFF, U+FFF9 to U+FFFB), a Hangul
/// filler (U+115F, U+1160, U+3164, U+FFA0), or a tag character (U+E0000 to U+E007F).
pub(crate) fn is_hidden(c: char) -> bool {
    (c.is_control() && !c.is_whitespace())
        || matches!(
            c,
            '\u{00ad}'
                | '\u{061c}'
                | '\u{115f}'
                | '\u{1160}'
                | '\u{180e}'
                | '\u{200b}'..='\u{200f}'
                | '\u{202a}'..='\u{202e}'
                | '\u{2060}'..='\u{2064}'
                | '\u{2066}'..='\u{206f}'
                | '\u{3164}'
                | '\u{feff}'
                | '\u{ffa0}'
                | '\u{fff9}'..='\u{fffb}'
                | '\u{e0000}'..='\u{e007f}'
        )
}

/// Drops hidden characters, replaces every run of white space with one space and trims both ends.
fn collapse_white_space(text: &str) -> String {
    let visible: String = text.chars().filter(|&c| !is_hidden(c)).collect();
    visible.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Cuts text to `max_chars` characters, with `…` in place of the rest and no white space before
/// it. Text that fits is returned as it is.
pub fn shorten(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let kept: String = text.chars().take(max_chars).collect();
    format!("{}…", kept.trim_end())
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
    format!("{} · {licence}", shorten(creator, MAX_CREDIT_CREATOR_CHARS))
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
                "<a href=\"//commons.wikimedia.org/wiki/User:Ann_Example\" title=\"User:Ann Example\">Ann Example</a>"
            ),
            "Ann Example"
        );
        assert_eq!(
            plain_text("Ann &amp; Bo  Example,\n MD"),
            "Ann & Bo Example, MD"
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
    fn plain_text_drops_control_bidi_and_zero_width_characters() {
        // As written in the text.
        assert_eq!(
            plain_text(
                "\u{0}A\u{7}B\u{202E}C\u{200B}D\u{2066}E\u{feff}F\u{2060}G\u{200f}H\u{9f}I\u{2069}"
            ),
            "ABCDEFGHI"
        );
        // As references.
        assert_eq!(
            plain_text("&#x202E;x&#8203;y&#7;z&#x2067;&#65279;!"),
            "xyz!"
        );
        // A sign is not part of a numeric reference.
        assert_eq!(plain_text("&#+5;&#-5;&#x+41;"), "&#+5;&#-5;&#x+41;");
        // Control characters that are white space still separate words.
        assert_eq!(plain_text("a\tb\r\nc\u{85}d"), "a b c d");
    }

    #[test]
    fn is_hidden_knows_every_invisible_character() {
        for c in [
            '\u{0}',
            '\u{7}',
            '\u{9f}',
            '\u{ad}',
            '\u{61c}',
            '\u{115f}',
            '\u{1160}',
            '\u{180e}',
            '\u{200b}',
            '\u{200f}',
            '\u{202a}',
            '\u{202e}',
            '\u{2060}',
            '\u{2061}',
            '\u{2064}',
            '\u{2066}',
            '\u{2069}',
            '\u{206a}',
            '\u{206f}',
            '\u{3164}',
            '\u{feff}',
            '\u{ffa0}',
            '\u{fff9}',
            '\u{fffb}',
            '\u{e0000}',
            '\u{e0001}',
            '\u{e007f}',
        ] {
            assert!(is_hidden(c), "U+{:04X}", u32::from(c));
        }
        for c in [
            'a',
            'é',
            ' ',
            '\t',
            '\u{a0}',
            '\u{3163}',
            '\u{ffa1}',
            '\u{fffc}',
            '\u{e0080}',
        ] {
            assert!(!is_hidden(c), "U+{:04X}", u32::from(c));
        }
        assert_eq!(
            plain_text("Ann\u{ad} Ex\u{e0041}ample\u{3164}"),
            "Ann Example"
        );
    }

    #[test]
    fn shorten_cuts_on_a_character_boundary() {
        assert_eq!(shorten("abc", 3), "abc");
        assert_eq!(shorten("abcd", 3), "abc…");
        assert_eq!(shorten("éééé", 2), "éé…");
        assert_eq!(shorten("ab cd", 3), "ab…");
    }

    #[test]
    fn plain_text_keeps_a_lone_angle_bracket_and_drops_an_unclosed_tag() {
        assert_eq!(plain_text("I <3 lakes, 2 < 3"), "I <3 lakes, 2 < 3");
        assert_eq!(plain_text("Ann <a href=\"x"), "Ann");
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
            credit_line(Some("Ann Example"), Source::Commons, "CC BY 2.0"),
            "Ann Example · CC BY 2.0"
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
                Some("Ann Example and the Lakeside Camera Club - Thank You"),
                Source::Openverse,
                "Public domain"
            ),
            "Ann Example and the Lakeside Camera Club… · Public domain"
        );
        assert_eq!(
            attribution_line(
                "Jokulsarlon lake, Iceland",
                Some("Ann Example"),
                "CC BY 2.0",
                Some("https://creativecommons.org/licenses/by/2.0"),
                "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
            ),
            "\"Jokulsarlon lake, Iceland\" by Ann Example. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"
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
        let long = "Ann Example and the Lakeside Camera Club - Thank You";
        let line = attribution_line("T", Some(long), "CC BY 2.0", None, "https://example.org/t");
        assert_eq!(
            line,
            format!("\"T\" by {long}. Licence: CC BY 2.0. Source: https://example.org/t")
        );
    }
}
