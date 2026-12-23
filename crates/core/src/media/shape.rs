//! An image's width and height from its first bytes, so the thread keeps its place before it loads.

use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

/// Null for formats without a plain size, and for a photo the camera held sideways: the browser
/// turns that one, so its own numbers would keep the wrong room.
pub fn shape(path: &Path) -> Option<[u32; 2]> {
    let mut file = BufReader::new(std::fs::File::open(path).ok()?);
    let mut head = Vec::new();
    file.by_ref().take(30).read_to_end(&mut head).ok()?;
    let shape = match head.as_slice() {
        [0x89, b'P', b'N', b'G', ..] => [be(head.get(16..20)?), be(head.get(20..24)?)],
        [b'G', b'I', b'F', ..] => [le(head.get(6..8)?), le(head.get(8..10)?)],
        [b'R', b'I', b'F', b'F', ..] if head.get(8..12) == Some(b"WEBP") => webp(&head)?,
        [0xff, 0xd8, ..] => jpeg(&mut file)?,
        _ => return None,
    };
    (shape[0] > 0 && shape[1] > 0).then_some(shape)
}

fn be(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .fold(0, |all, byte| (all << 8) | u32::from(*byte))
}

fn le(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .rev()
        .fold(0, |all, byte| (all << 8) | u32::from(*byte))
}

fn webp(head: &[u8]) -> Option<[u32; 2]> {
    match head.get(12..16)? {
        b"VP8X" => Some([le(head.get(24..27)?) + 1, le(head.get(27..30)?) + 1]),
        b"VP8L" => {
            let bits = le(head.get(21..25)?);
            Some([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1])
        }
        b"VP8 " => Some([
            le(head.get(26..28)?) & 0x3fff,
            le(head.get(28..30)?) & 0x3fff,
        ]),
        _ => None,
    }
}

fn jpeg(file: &mut (impl Read + Seek)) -> Option<[u32; 2]> {
    file.seek(SeekFrom::Start(2)).ok()?;
    loop {
        let mut part = [0; 4];
        file.read_exact(&mut part).ok()?;
        let [0xff, kind, high, low] = part else {
            return None;
        };
        let length = u16::from_be_bytes([high, low]).checked_sub(2)?;
        match kind {
            // The frame header: precision, height, width.
            0xc0..=0xcf if ![0xc4, 0xc8, 0xcc].contains(&kind) => {
                let mut size = [0; 5];
                file.read_exact(&mut size).ok()?;
                return Some([be(&size[3..5]), be(&size[1..3])]);
            }
            // Exif may turn the picture.
            0xe1 | 0xd9 | 0xda => return None,
            _ => file.seek(SeekFrom::Current(i64::from(length))).ok()?,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(bytes: &[u8]) -> Option<[u32; 2]> {
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), bytes).unwrap();
        shape(file.path())
    }

    #[test]
    fn reads_the_common_formats_and_leaves_the_rest() {
        let png = [
            b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(),
            &[0, 0, 5, 0, 0, 0, 3, 32],
        ]
        .concat();
        assert_eq!(of(&png), Some([1280, 800]));
        assert_eq!(of(b"GIF89a\x40\x01\xf0\x00"), Some([320, 240]));
        let vp8x = [
            b"RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0".as_slice(),
            &[0x3f, 1, 0, 0xef, 0, 0],
        ]
        .concat();
        assert_eq!(of(&vp8x), Some([320, 240]));
        let jpeg = [
            0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 7, 8, 0, 240, 1, 64,
        ];
        assert_eq!(of(&jpeg), Some([320, 240]));
        let photo = [
            0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 1, 0xff, 0xc0, 0, 7, 8, 0, 240, 1, 64,
        ];
        assert_eq!(of(&photo), None);
        for broken in [
            b"".as_slice(),
            b"\x89PNG",
            b"\xff\xd8\xff\xc0\0",
            b"\xff\xd8\xff\xe0\0\0",
            b"<svg/>",
            b"RIFF\0\0\0\0WEBP",
        ] {
            assert_eq!(of(broken), None);
        }
    }
}
