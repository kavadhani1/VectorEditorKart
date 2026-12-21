use super::*;

impl CsrIndex {
    /// Two-pass counting-sort CSR builder:
    ///   Pass 1 counts postings per bucket into `offsets` (~4 MB for 1M buckets).
    ///   Pass 2 scatters postings directly into a single flat Vec (eliminates ~25 MB Vec<Vec<Posting>> spike).
    pub(super) fn from_slice(buckets: usize, items: &[(usize, Posting)]) -> Self {
        let mut counts = vec![0u32; buckets + 1];
        for &(bucket, _) in items {
            if bucket < buckets {
                counts[bucket + 1] += 1;
            }
        }
        for i in 1..=buckets {
            counts[i] += counts[i - 1];
        }
        let total = counts[buckets] as usize;
        let mut postings = vec![
            Posting {
                feat_idx: 0,
                pos: 0,
            };
            total
        ];
        let mut cursor = counts[..buckets].to_vec();
        for &(bucket, posting) in items {
            if bucket < buckets {
                let dst = cursor[bucket] as usize;
                postings[dst] = posting;
                cursor[bucket] += 1;
            }
        }
        Self {
            offsets: counts,
            postings,
        }
    }

    #[inline]
    pub(super) fn get(&self, bucket: usize) -> &[Posting] {
        let Some(&start_u32) = self.offsets.get(bucket) else {
            return &[];
        };
        let Some(&end_u32) = self.offsets.get(bucket + 1) else {
            return &[];
        };
        let start = start_u32 as usize;
        let end = end_u32 as usize;
        if start <= end && end <= self.postings.len() {
            &self.postings[start..end]
        } else {
            &[]
        }
    }
}

#[inline]
pub(super) fn dna_bases_match(q: u8, f: u8) -> bool {
    let fq = iupac_mask(q);
    let ff = iupac_mask(f);
    fq != 0 && (fq & ff) != 0
}

/// Standard BLOSUM62 scoring matrix in NCBI A,R,N,D,C,Q,E,G,H,I,L,K,M,F,P,S,T,W,Y,V order.
pub(super) const BLOSUM62: [[i32; 20]; 20] = [
    [ 4,-1,-2,-2, 0,-1,-1, 0,-2,-1,-1,-1,-1,-2,-1, 1, 0,-3,-2, 0], // A
    [-1, 5, 0,-2,-3, 1, 0,-2, 0,-3,-2, 2,-1,-3,-2,-1,-1,-3,-2,-3], // R
    [-2, 0, 6, 1,-3, 0, 0, 0, 1,-3,-3, 0,-2,-3,-2, 1, 0,-4,-2,-3], // N
    [-2,-2, 1, 6,-3, 0, 2,-1,-1,-3,-4,-1,-3,-3,-1, 0,-1,-4,-3,-3], // D
    [ 0,-3,-3,-3, 9,-3,-4,-3,-3,-1,-1,-3,-1,-2,-3,-1,-1,-2,-2,-1], // C
    [-1, 1, 0, 0,-3, 5, 2,-2, 0,-3,-2, 1, 0,-3,-1, 0,-1,-2,-1,-2], // Q
    [-1, 0, 0, 2,-4, 2, 5,-2, 0,-3,-3, 1,-2,-3,-1, 0,-1,-3,-2,-2], // E
    [ 0,-2, 0,-1,-3,-2,-2, 6,-2,-4,-4,-2,-3,-3,-2, 0,-2,-2,-3,-3], // G
    [-2, 0, 1,-1,-3, 0, 0,-2, 8,-3,-3,-1,-2,-1,-2,-1,-2,-2, 2,-3], // H
    [-1,-3,-3,-3,-1,-3,-3,-4,-3, 4, 2,-3, 1, 0,-3,-2,-1,-3,-1, 3], // I
    [-1,-2,-3,-4,-1,-2,-3,-4,-3, 2, 4,-2, 2, 0,-3,-2,-1,-2,-1, 1], // L
    [-1, 2, 0,-1,-3, 1, 1,-2,-1,-3,-2, 5,-1,-3,-1, 0,-1,-3,-2,-2], // K
    [-1,-1,-2,-3,-1, 0,-2,-3,-2, 1, 2,-1, 5, 0,-2,-1,-1,-1,-1, 1], // M
    [-2,-3,-3,-3,-2,-3,-3,-3,-1, 0, 0,-3, 0, 6,-4,-2,-2, 1, 3,-1], // F
    [-1,-2,-2,-1,-3,-1,-1,-2,-2,-3,-3,-1,-2,-4, 7,-1,-1,-4,-3,-2], // P
    [ 1,-1, 1, 0,-1, 0, 0, 0,-1,-2,-2, 0,-1,-2,-1, 4, 1,-3,-2,-2], // S
    [ 0,-1, 0,-1,-1,-1,-1,-2,-2,-1,-1,-1,-1,-2,-1, 1, 5,-2,-2, 0], // T
    [-3,-3,-4,-4,-2,-2,-3,-2,-2,-3,-2,-3,-1, 1,-4,-3,-2,11, 2,-3], // W
    [-2,-2,-2,-3,-2,-1,-2,-3, 2,-1,-1,-2,-1, 3,-3,-2,-2, 2, 7,-1], // Y
    [ 0,-3,-3,-3,-1,-2,-2,-3,-3, 3, 1,-2, 1,-1,-2,-2, 0,-3,-1, 4], // V
];

#[inline]
pub(super) fn blosum62_score(a: u8, b: u8) -> i32 {
    if a < 20 && b < 20 {
        BLOSUM62[a as usize][b as usize]
    } else if a == STOP_AA || b == STOP_AA {
        -8
    } else {
        -1
    }
}

