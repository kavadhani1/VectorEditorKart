use super::*;

    use super::*;

    fn extract_js_string_literal(source: &str, marker: &str) -> String {
        let idx = source.find(marker).expect("marker present in samplePlasmids.js");
        let after = &source[idx + marker.len()..];
        let seq_marker = "sequence: \"";
        let s_idx = after.find(seq_marker).expect("sequence literal after marker");
        let rest = &after[s_idx + seq_marker.len()..];
        let q_end = rest.find('"').expect("closing quote");
        rest[..q_end].to_string()
    }

    #[test]
    fn test_load_feature_library_counts() {
        let stats = get_stats().expect("stats load cleanly");
        assert!(stats.dna_count >= 1800, "expected >=1800 DNA features, got {}", stats.dna_count);
        assert!(stats.protein_count >= 900, "expected >=900 FPbase proteins, got {}", stats.protein_count);
    }

    #[test]
    fn test_puc19_and_pet28a_sample_plasmids() {
        let js_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("src")
            .join("utils")
            .join("samplePlasmids.js");
        let js_text = fs::read_to_string(js_path).expect("read samplePlasmids.js");

        let puc19_seq = extract_js_string_literal(&js_text, "name: \"pUC19\"");
        let puc19_res = annotate_sequence(AutoAnnotateRequest {
            sequence: puc19_seq.clone(),
            circular: true,
            min_identity: Some(85.0),
            min_coverage: Some(50.0),
            min_length: Some(15),
            include_short_motifs: Some(false),
            include_proteins: Some(true),
            include_fragments: Some(true),
            resolve_overlaps: Some(true),
        })
        .expect("pUC19 annotation succeeds");

        let names: Vec<&str> = puc19_res.hits.iter().map(|h| h.name.as_str()).collect();
        assert!(
            names.iter().any(|n| n.eq_ignore_ascii_case("AmpR") || n.eq_ignore_ascii_case("Amp")),
            "expected AmpR/Amp in pUC19 hits, got: {:?}",
            names
        );
        assert!(
            names.iter().any(|n| n.to_lowercase().contains("ori")),
            "expected ori in pUC19 hits, got: {:?}",
            names
        );
        assert!(
            names.iter().any(|n| n.to_lowercase().contains("lac")),
            "expected lac feature in pUC19 hits, got: {:?}",
            names
        );

        let pet28_seq = extract_js_string_literal(&js_text, "name: \"pET-28a(+)\"");
        let pet28_res = annotate_sequence(AutoAnnotateRequest {
            sequence: pet28_seq,
            circular: true,
            min_identity: Some(85.0),
            min_coverage: Some(50.0),
            min_length: Some(15),
            include_short_motifs: Some(false),
            include_proteins: Some(true),
            include_fragments: Some(true),
            resolve_overlaps: Some(true),
        })
        .expect("pET-28a(+) annotation succeeds");

        let pet_names: Vec<&str> = pet28_res.hits.iter().map(|h| h.name.as_str()).collect();
        eprintln!(
            "pET-28a(+) ({} ms, {} hits): {:?}",
            pet28_res.elapsed_ms,
            pet28_res.hits.len(),
            pet28_res
                .hits
                .iter()
                .map(|h| format!("{}[{}..{},id={:.1}%,cov={:.1}%,s={}]", h.name, h.start, h.end, h.percent_identity, h.percent_coverage, h.strand))
                .collect::<Vec<_>>()
        );
        assert!(
            pet_names.iter().any(|n| n.eq_ignore_ascii_case("KanR") || n.eq_ignore_ascii_case("Kan")),
            "expected KanR/Kan in pET-28a(+) hits, got: {:?}",
            pet_names
        );
        assert!(
            pet_names.iter().any(|n| n.eq_ignore_ascii_case("lacI")),
            "expected lacI in pET-28a(+) hits, got: {:?}",
            pet_names
        );
        assert!(
            pet_names.iter().any(|n| n.to_lowercase().contains("t7")),
            "expected T7 feature in pET-28a(+) hits, got: {:?}",
            pet_names
        );
    }

    #[test]
    fn test_circular_origin_wrap_and_codon_divergent_protein() {
        let lib = get_library().expect("library loaded");
        // Grab AmpR DNA sequence to wrap across origin, and EGFP AA sequence to reverse-translate with wobble changes.
        let ampr_idx = lib
            .dna_features
            .iter()
            .position(|f| f.name == "AmpR")
            .expect("AmpR in DB");
        let ampr_seq = String::from_utf8(lib.dna_seqs[ampr_idx].clone()).unwrap();
        let ampr_rc = reverse_complement_str(&ampr_seq);

        let egfp_idx = lib
            .protein_features
            .iter()
            .position(|f| f.name == "EGFP")
            .expect("EGFP in DB");
        const AA_CHARS: &[u8; 22] = b"ARNDCQEGHILKMFPSTWYV*X";
        let egfp_aas = &lib.protein_aas[egfp_idx];

        // Build degenerate/alternate codons for EGFP so nucleotide similarity drops (~65%) while AA stays 100%.
        let mut alt_egfp_dna = String::with_capacity(egfp_aas.len() * 3);
        for (i, &aa_idx) in egfp_aas.iter().enumerate() {
            let ch = AA_CHARS.get(aa_idx as usize).copied().unwrap_or(b'X');
            let codon = match (ch, i % 2) {
                (b'A', 0) => "GCG",
                (b'A', _) => "GCT",
                (b'R', 0) => "CGG",
                (b'R', _) => "AGA",
                (b'N', 0) => "AAT",
                (b'N', _) => "AAC",
                (b'D', 0) => "GAT",
                (b'D', _) => "GAC",
                (b'C', 0) => "TGT",
                (b'C', _) => "TGC",
                (b'Q', 0) => "CAA",
                (b'Q', _) => "CAG",
                (b'E', 0) => "GAA",
                (b'E', _) => "GAG",
                (b'G', 0) => "GGT",
                (b'G', _) => "GGG",
                (b'H', 0) => "CAT",
                (b'H', _) => "CAC",
                (b'I', 0) => "ATT",
                (b'I', _) => "ATA",
                (b'L', 0) => "TTA",
                (b'L', _) => "CTT",
                (b'K', 0) => "AAA",
                (b'K', _) => "AAG",
                (b'M', _) => "ATG",
                (b'F', 0) => "TTT",
                (b'F', _) => "TTC",
                (b'P', 0) => "CCG",
                (b'P', _) => "CCT",
                (b'S', 0) => "AGT",
                (b'S', _) => "TCG",
                (b'T', 0) => "ACT",
                (b'T', _) => "ACG",
                (b'W', _) => "TGG",
                (b'Y', 0) => "TAT",
                (b'Y', _) => "TAC",
                (b'V', 0) => "GTA",
                (b'V', _) => "GTC",
                _ => "NNN",
            };
            alt_egfp_dna.push_str(codon);
        }

        // Rotate sequence so AmpR_RC spans the circular origin.
        let spacer = "ATGCGTACCGTTAGCATCGACTAGCTGATCGTAGCTAGCATCGATCGTAG";
        let split = ampr_rc.len() / 2;
        let constructed = format!(
            "{}{}{}{}",
            &ampr_rc[split..],
            spacer,
            alt_egfp_dna,
            &ampr_rc[..split]
        );

        let res = annotate_sequence(AutoAnnotateRequest {
            sequence: constructed.clone(),
            circular: true,
            min_identity: Some(85.0),
            min_coverage: Some(50.0),
            min_length: Some(15),
            include_short_motifs: Some(false),
            include_proteins: Some(true),
            include_fragments: Some(true),
            resolve_overlaps: Some(true),
        })
        .expect("annotation succeeds");

        let wrapped_ampr = res
            .hits
            .iter()
            .find(|h| h.name == "AmpR" && h.strand == -1 && h.end < h.start);
        assert!(
            wrapped_ampr.is_some(),
            "expected origin-wrapping AmpR (-1) with end < start, hits: {:?}",
            res.hits.iter().map(|h| (&h.name, h.start, h.end, h.strand)).collect::<Vec<_>>()
        );

        let egfp_hit = res.hits.iter().find(|h| h.name.contains("GFP"));
        assert!(
            egfp_hit.is_some(),
            "expected codon-divergent EGFP match via 6-frame translation, hits: {:?}",
            res.hits.iter().map(|h| (&h.name, &h.match_kind, h.percent_identity)).collect::<Vec<_>>()
        );
    }

    #[test]
    fn test_parse_feature_db_csv_fasta_and_genbank() {
        let csv = "name,type,sequence,color,notes\n\"lacZ_test\",CDS,ATGCGTACGTAGCTAGCTAGC,#38bdf8,\"Synthetic, lacZ\"\n\"GFP_aa\",CDS,MSKGEELFTGVVPILVELDGDVNGHK,#22c55e,Fluorescent";
        let csv_json = parse_feature_db_any_format("custom_features.csv", csv).expect("CSV parse");
        let parsed_csv: FeatureDbFile = serde_json::from_str(&csv_json).expect("CSV JSON valid");
        assert_eq!(parsed_csv.dna_features.len(), 1);
        assert_eq!(parsed_csv.dna_features[0].name, "lacZ_test");
        assert_eq!(parsed_csv.protein_features.len(), 1);
        assert_eq!(parsed_csv.protein_features[0].name, "GFP_aa");

        let fasta = ">T7_promoter | promoter | T7 RNA pol\nTAATACGACTCACTATAGGG\n>mCherry_test | CDS\nMVSKGEEDNMAIIKEFMRFKVHMEGSV";
        let fasta_json = parse_feature_db_any_format("parts.fasta", fasta).expect("FASTA parse");
        let parsed_fasta: FeatureDbFile = serde_json::from_str(&fasta_json).expect("FASTA JSON valid");
        assert_eq!(parsed_fasta.dna_features.len(), 1);
        assert_eq!(parsed_fasta.protein_features.len(), 1);

        let gb = "LOCUS       pMini        24 bp    DNA     circular     SYN 01-JAN-2026\nFEATURES             Location/Qualifiers\n     promoter        1..12\n                     /label=\"P_custom\"\nORIGIN\n        1 atgcgtacgt agctagctag ctaa\n//\n";
        let gb_json = parse_feature_db_any_format("vector.gb", gb).expect("GB parse");
        let parsed_gb: FeatureDbFile = serde_json::from_str(&gb_json).expect("GB JSON valid");
        assert_eq!(parsed_gb.dna_features.len(), 1);
        assert_eq!(parsed_gb.dna_features[0].name, "P_custom");
        assert_eq!(parsed_gb.dna_features[0].seq, "ATGCGTACGTAG");

        let (merged_json, added_dna, added_prot) =
            merge_feature_db_json(&csv_json, &fasta_json).expect("merge ok");
        assert_eq!(added_dna, 1);
        assert_eq!(added_prot, 1);
        let merged: FeatureDbFile = serde_json::from_str(&merged_json).unwrap();
        assert_eq!(merged.dna_features.len(), 2);
        assert_eq!(merged.protein_features.len(), 2);

        let multiline_csv = "name,type,sequence,notes\n\"masked_dna\",misc_feature,ATGCGTACGTNNXXATGC,\"line one\nline two\"\n";
        let ml_json = parse_feature_db_any_format("multiline.csv", multiline_csv).expect("multiline CSV");
        let parsed_ml: FeatureDbFile = serde_json::from_str(&ml_json).unwrap();
        assert_eq!(parsed_ml.dna_features.len(), 1);
        assert_eq!(parsed_ml.dna_features[0].blurb, "line one\nline two");
    }

    #[test]
    fn test_hit_populates_oriented_dna_sequence() {
        let linear = b"AAACCCGGGTTT";
        assert_eq!(extract_oriented_dna_slice(linear, 3, 5, 1), "CCC");
        assert_eq!(extract_oriented_dna_slice(linear, 3, 5, -1), "GGG");
        // Circular wrap across end->start on strand +1 and -1
        assert_eq!(extract_oriented_dna_slice(linear, 9, 2, 1), "TTTAAA");
        assert_eq!(extract_oriented_dna_slice(linear, 9, 2, -1), "TTTAAA");

        let db = r##"{
            "metadata": {
                "sources": ["TestDB"],
                "snapgene_version": "test",
                "fpbase_version": "test",
                "dna_count": 1,
                "protein_count": 0
            },
            "dna_features": [
                {
                    "id": "t7_1",
                    "name": "T7_prom",
                    "feature_type": "promoter",
                    "seq": "TAATACGACTCACTATAGGG",
                    "blurb": "",
                    "color": "#38bdf8",
                    "source": "TestDB",
                    "priority": 100
                }
            ],
            "protein_features": []
        }"##;
        let db_parsed: FeatureDbFile = serde_json::from_str(db).expect("parse synthetic library");
        let lib = compile_feature_library(db_parsed).expect("compile synthetic library");
        assert_eq!(lib.dna_features.len(), 1);

        let rev = reverse_complement_str("TAATACGACTCACTATAGGG");
        let seq = format!("AAAAA{}TTTTT", rev);
        let hits = {
            let norm = normalize_dna_input(&seq);
            let ext_fwd = norm.clone();
            let fwd_str = std::str::from_utf8(&ext_fwd).unwrap().to_string();
            let ext_rc_str = reverse_complement_str(&fwd_str);
            let mut ws = DpWorkspace::new();
            let mut raw = Vec::new();
            scan_dna_strand(&lib, &ext_fwd, norm.len(), 1, 15, 85.0, 50.0, false, &mut ws, &mut raw);
            scan_dna_strand(&lib, ext_rc_str.as_bytes(), norm.len(), -1, 15, 85.0, 50.0, false, &mut ws, &mut raw);
            select_hits(&lib, &norm, raw, norm.len(), true)
        };
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].strand, -1);
        assert_eq!(hits[0].sequence, "TAATACGACTCACTATAGGG");
    }
