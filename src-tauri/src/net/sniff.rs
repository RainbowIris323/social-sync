//! A fetched file's kind, decided from its first bytes.
//!
//! A server's `Content-Type` and the link's extension are never trusted: a web page served as
//! `image/png` is still a web page.

/// How many bytes from the start of a file [`sniff`] needs to tell every kind apart.
pub const SNIFF_BYTES: usize = 16;

/// The `ftyp` major brands of files in the MP4 container that are not video: HEIF and HEIC
/// pictures and sequences, AVIF pictures and sequences, and M4A, M4B and M4P audio.
const NOT_VIDEO_BRANDS: [&[u8; 4]; 11] = [
    b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"avif", b"avis", b"M4A ", b"M4B ",
    b"M4P ",
];

/// The names of the first atom of a classic QuickTime file, one written before the `ftyp` box
/// existed: the movie, its media data, or padding. Such a file is taken as QuickTime; the page's
/// own probe still refuses one it cannot decode.
const CLASSIC_QUICKTIME_ATOMS: [&[u8]; 5] = [b"moov", b"mdat", b"wide", b"free", b"skip"];

/// The kinds of file the app fetches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    /// A PNG image.
    Png,
    /// A JPEG image.
    Jpeg,
    /// A WebP image.
    Webp,
    /// An MP4 video (any `ftyp` brand other than QuickTime's and the picture and audio brands).
    Mp4,
    /// A QuickTime video: an `ftyp` box with QuickTime's brand, or a classic file whose first atom
    /// is `moov`, `mdat`, `wide`, `free` or `skip`.
    Mov,
    /// A WebM video (any file in the EBML container).
    Webm,
}

impl FileKind {
    /// The extension a stored file of this kind gets, without the dot.
    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Mp4 => "mp4",
            Self::Mov => "mov",
            Self::Webm => "webm",
        }
    }

    /// Whether this kind is an image rather than a video.
    pub fn is_image(self) -> bool {
        matches!(self, Self::Png | Self::Jpeg | Self::Webp)
    }
}

/// Tells a file's kind from its first bytes, or `None` when it is none of the six kinds or `head`
/// is too short to tell. `head` should hold [`SNIFF_BYTES`] bytes, or the whole file when it is
/// shorter; more is fine.
pub fn sniff(head: &[u8]) -> Option<FileKind> {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(FileKind::Png)
    } else if head.starts_with(b"\xff\xd8\xff") {
        Some(FileKind::Jpeg)
    } else if head.len() >= 12 && head.starts_with(b"RIFF") && &head[8..12] == b"WEBP" {
        Some(FileKind::Webp)
    } else if head.len() >= 12 && &head[4..8] == b"ftyp" {
        // The major brand follows the box type; QuickTime's is `qt  `.
        let brand = &head[8..12];
        if NOT_VIDEO_BRANDS
            .iter()
            .any(|other| brand == other.as_slice())
        {
            None
        } else if brand == b"qt  " {
            Some(FileKind::Mov)
        } else {
            Some(FileKind::Mp4)
        }
    } else if head.len() >= 8 && CLASSIC_QUICKTIME_ATOMS.contains(&&head[4..8]) {
        Some(FileKind::Mov)
    } else if head.starts_with(b"\x1a\x45\xdf\xa3") {
        Some(FileKind::Webm)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniff_tells_the_six_kinds_and_nothing_else() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"), Some(FileKind::Png));
        assert_eq!(
            sniff(b"\xff\xd8\xff\xe0\0\x10JFIF\0\x01\x01\0\0\x01"),
            Some(FileKind::Jpeg)
        );
        assert_eq!(sniff(b"RIFF\x24\0\0\0WEBPVP8 "), Some(FileKind::Webp));
        assert_eq!(sniff(b"\0\0\0\x20ftypisom\0\0\x02\0"), Some(FileKind::Mp4));
        assert_eq!(sniff(b"\0\0\0\x14ftypqt  \0\0\0\0"), Some(FileKind::Mov));
        assert_eq!(
            sniff(b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\xf2\x81"),
            Some(FileKind::Webm)
        );
        assert_eq!(sniff(b"<!DOCTYPE html><html>"), None);
        assert_eq!(sniff(b"RIFF\x24\0\0\0WAVEfmt "), None);
        assert_eq!(sniff(b"GIF89a\x01\0\x01\0\0\0\0\0\0\0"), None);
        assert_eq!(sniff(b"\x89PN"), None);
    }

    #[test]
    fn sniff_tells_a_classic_quicktime_file_by_its_first_atom() {
        for atom in [b"moov", b"mdat", b"wide", b"free", b"skip"] {
            let mut head = b"\0\0\0\x08".to_vec();
            head.extend_from_slice(atom);
            head.extend_from_slice(b"\0\0\x10\0mdat");
            assert_eq!(
                sniff(&head),
                Some(FileKind::Mov),
                "{}",
                String::from_utf8_lossy(atom)
            );
            // Exactly the size and the atom's name is enough to tell.
            assert_eq!(sniff(&head[..8]), Some(FileKind::Mov));
            // One byte short of the name is not.
            assert_eq!(sniff(&head[..7]), None);
        }
        // Another name in the same place is not QuickTime.
        assert_eq!(sniff(b"\0\0\0\x08moof\0\0\0\0\0\0\0\0"), None);
        assert_eq!(sniff(b"\0\0\0\x08MOOV\0\0\0\0\0\0\0\0"), None);
    }

    /// The first 16 bytes of an `ftyp` box with a major brand.
    fn ftyp(brand: &[u8; 4]) -> Vec<u8> {
        let mut head = b"\0\0\0\x20ftyp".to_vec();
        head.extend_from_slice(brand);
        head.extend_from_slice(b"\0\0\0\0");
        head
    }

    #[test]
    fn sniff_leaves_out_ftyp_files_that_are_not_video() {
        for brand in [
            b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"avif", b"avis", b"M4A ",
            b"M4B ", b"M4P ",
        ] {
            assert_eq!(
                sniff(&ftyp(brand)),
                None,
                "{}",
                String::from_utf8_lossy(brand)
            );
        }
        for brand in [b"isom", b"mp42", b"avc1", b"M4V "] {
            assert_eq!(
                sniff(&ftyp(brand)),
                Some(FileKind::Mp4),
                "{}",
                String::from_utf8_lossy(brand)
            );
        }
        assert_eq!(sniff(&ftyp(b"qt  ")), Some(FileKind::Mov));
    }
}
