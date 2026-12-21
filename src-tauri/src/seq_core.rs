use std::borrow::Cow;

pub const STOP_AA: u8 = 20;
pub const UNKNOWN_AA: u8 = 21;

pub fn normalize_line_endings_and_bom(text: &str) -> Cow<'_, str> {
    let without_bom = text.trim_start_matches('\u{FEFF}');
    if !without_bom.contains('\r') {
        return Cow::Borrowed(without_bom);
    }
    Cow::Owned(without_bom.replace("\r\n", "\n").replace('\r', "\n"))
}

pub fn reverse_complement_str(s: &str) -> String {
    s.chars()
        .rev()
        .map(|c| match c {
            'A' => 'T',
            'a' => 't',
            'T' => 'A',
            't' => 'a',
            'U' => 'A',
            'u' => 'a',
            'C' => 'G',
            'c' => 'g',
            'G' => 'C',
            'g' => 'c',
            'R' => 'Y',
            'r' => 'y',
            'Y' => 'R',
            'y' => 'r',
            'M' => 'K',
            'm' => 'k',
            'K' => 'M',
            'k' => 'm',
            'B' => 'V',
            'b' => 'v',
            'V' => 'B',
            'v' => 'b',
            'D' => 'H',
            'd' => 'h',
            'H' => 'D',
            'h' => 'd',
            other => other,
        })
        .collect()
}

pub fn compute_gc_percent(seq: &str) -> f64 {
    let mut gc = 0usize;
    let mut valid = 0usize;
    for b in seq.bytes() {
        match b.to_ascii_uppercase() {
            b'G' | b'C' => {
                gc += 1;
                valid += 1;
            }
            b'A' | b'T' | b'U' => {
                valid += 1;
            }
            _ => {}
        }
    }
    if valid == 0 {
        0.0
    } else {
        ((gc as f64 / valid as f64) * 1000.0).round() / 10.0
    }
}

#[inline]
pub fn base_to_2bit(b: u8) -> Option<usize> {
    match b {
        b'A' | b'a' => Some(0),
        b'C' | b'c' => Some(1),
        b'G' | b'g' => Some(2),
        b'T' | b't' | b'U' | b'u' => Some(3),
        _ => None,
    }
}

#[inline]
pub fn iupac_mask(b: u8) -> u8 {
    match b.to_ascii_uppercase() {
        b'A' => 0b0001,
        b'C' => 0b0010,
        b'G' => 0b0100,
        b'T' | b'U' => 0b1000,
        b'R' => 0b0101,
        b'Y' => 0b1010,
        b'S' => 0b0110,
        b'W' => 0b1001,
        b'K' => 0b1100,
        b'M' => 0b0011,
        b'B' => 0b1110,
        b'D' => 0b1101,
        b'H' => 0b1011,
        b'V' => 0b0111,
        b'N' => 0b1111,
        _ => 0,
    }
}

#[inline]
pub fn aa_to_idx(b: u8) -> u8 {
    match b.to_ascii_uppercase() {
        b'A' => 0,
        b'R' => 1,
        b'N' => 2,
        b'D' => 3,
        b'C' => 4,
        b'Q' => 5,
        b'E' => 6,
        b'G' => 7,
        b'H' => 8,
        b'I' => 9,
        b'L' => 10,
        b'K' => 11,
        b'M' => 12,
        b'F' => 13,
        b'P' => 14,
        b'S' => 15,
        b'T' => 16,
        b'W' => 17,
        b'Y' => 18,
        b'V' => 19,
        b'*' => STOP_AA,
        _ => UNKNOWN_AA,
    }
}

#[inline]
pub fn translate_codon(b0: u8, b1: u8, b2: u8) -> u8 {
    let i0 = match base_to_2bit(b0) {
        Some(v) => v,
        None => return UNKNOWN_AA,
    };
    let i1 = match base_to_2bit(b1) {
        Some(v) => v,
        None => return UNKNOWN_AA,
    };
    let i2 = match base_to_2bit(b2) {
        Some(v) => v,
        None => return UNKNOWN_AA,
    };
    const TABLE: [u8; 64] = [
        11, 2, 11, 2, 16, 16, 16, 16, 1, 15, 1, 15, 9, 9, 12, 9,
        5, 8, 5, 8, 14, 14, 14, 14, 1, 1, 1, 1, 10, 10, 10, 10,
        6, 3, 6, 3, 0, 0, 0, 0, 7, 7, 7, 7, 19, 19, 19, 19,
        STOP_AA, 18, STOP_AA, 18, 15, 15, 15, 15, STOP_AA, 4, 17, 4, 10, 13, 10, 13,
    ];
    TABLE[(i0 << 4) | (i1 << 2) | i2]
}
