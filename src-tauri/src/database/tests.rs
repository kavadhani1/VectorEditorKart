use super::*;

    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vek_sqlite_test_{}_{}", tag, nanos));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_sqlite_fts_and_motif_search() {
        let dir = temp_test_dir("search");
        let db_path = dir.join("library.sqlite");

        let gb_content = "\
LOCUS       pUC19_Demo            36 bp    DNA     circular SYN
DEFINITION  Cloning vector with AmpR resistance.
FEATURES             Location/Qualifiers
     CDS             1..24
                     /label=\"AmpR\"
     primer_bind     5..20
                     /label=\"qPCR_AmpR_F\"
ORIGIN
        1 atgcgatcga tcgatcgatg catcgatcga tcgtaa
//
";
        let gff_content = "\
##gff-version 3
##sequence-region pGFP_Test 1 24
pGFP_Test\tVEK\tCDS\t1\t18\t.\t+\t0\tID=g1;Name=eGFP;Note=fluorescent reporter
##FASTA
>pGFP_Test
ATGGTGAGCAAGGGCGAGGAGCTG
";
        std::fs::write(dir.join("pUC19.gb"), gb_content).unwrap();
        std::fs::write(dir.join("pGFP.gff3"), gff_content).unwrap();

        let summary = index_folder(&db_path, dir.to_str().unwrap()).expect("index folder");
        assert_eq!(summary.scanned_files, 2);
        assert_eq!(summary.indexed_files, 2);
        assert_eq!(summary.failed_files.len(), 0);

        let summary2 = index_folder(&db_path, dir.to_str().unwrap()).expect("re-index");
        assert_eq!(summary2.skipped_unchanged, 2);
        assert_eq!(summary2.indexed_files, 0);

        let hits = search_library(
            &db_path,
            &SearchQuery {
                text: "AmpR".into(),
                mode: "smart".into(),
                topology: None,
                annotation_kind: None,
                search_rev_comp: false,
                max_mismatches: 0,
                limit: 20,
            },
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "pUC19_Demo");
        assert!(hits[0].matched_annotations.iter().any(|a| a.name == "AmpR"));

        let motif_hits = search_library(
            &db_path,
            &SearchQuery {
                text: "GCTCACCAT".into(),
                mode: "motif".into(),
                topology: None,
                annotation_kind: None,
                search_rev_comp: true,
                max_mismatches: 0,
                limit: 20,
            },
        )
        .unwrap();
        assert_eq!(motif_hits.len(), 1);
        assert_eq!(motif_hits[0].name, "pGFP_Test");
        assert_eq!(motif_hits[0].motif_matches[0].strand, "-");
        assert_eq!(motif_hits[0].motif_matches[0].position_1bp, 1);
        assert_eq!(motif_hits[0].motif_matches[0].mismatches, 0);

        // Mismatch-tolerant search: GCTCACTAT has 1 mismatch vs GCTCACCAT
        let mm_hits = search_library(
            &db_path,
            &SearchQuery {
                text: "GCTCACTAT".into(),
                mode: "motif".into(),
                topology: None,
                annotation_kind: None,
                search_rev_comp: true,
                max_mismatches: 1,
                limit: 20,
            },
        )
        .unwrap();
        assert_eq!(mm_hits.len(), 1);
        assert_eq!(mm_hits[0].motif_matches[0].mismatches, 1);
        assert_eq!(mm_hits[0].motif_matches[0].strand, "-");

        let loaded = get_sequence_by_id(&db_path, hits[0].id).unwrap();
        assert_eq!(loaded.name, "pUC19_Demo");
        assert_eq!(loaded.features.len(), 1);
        assert_eq!(loaded.primers.len(), 1);

        let stats = get_library_stats(&db_path).unwrap();
        assert_eq!(stats.sequence_count, 2);
        assert_eq!(stats.annotation_count, 2);
        assert_eq!(stats.primer_count, 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_checkpoints_pruning_and_restore() {
        let dir = std::env::temp_dir().join("vek_db_ckpt_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("ckpt.db");

        // 1. Count-cap pruning: insert 55 checkpoints -> keep newest 50
        for i in 1..=55 {
            let payload = format!(r#"{{"sequence":"ATGC","rev":{}}}"#, i);
            let res = record_checkpoint(
                &db_path,
                "doc_count",
                "pUC19.gb",
                &format!("Rev {}", i),
                "manual",
                4,
                i,
                &payload,
            )
            .unwrap();
            assert_eq!(res.feature_count, i);
        }

        let list = list_checkpoints(&db_path, "doc_count", None).unwrap();
        assert_eq!(list.len(), 50);
        assert_eq!(list[0].label, "Rev 55");
        assert_eq!(list[49].label, "Rev 6");

        let restored = get_checkpoint(&db_path, list[0].id).unwrap();
        assert!(restored.payload_json.contains(r#""rev":55"#));

        // 2. Byte-budget pruning: cap at 120 bytes, each payload ~50 bytes -> keeps newest 2
        let p1 = "A".repeat(50);
        let p2 = "C".repeat(50);
        let p3 = "G".repeat(50);
        let p4 = "T".repeat(140); // exceeds max_bytes alone, must still be kept as newest!
        record_checkpoint_with_limits(&db_path, "doc_bytes", "big.gb", "B1", "save", 50, 0, &p1, 50, 120).unwrap();
        record_checkpoint_with_limits(&db_path, "doc_bytes", "big.gb", "B2", "save", 50, 0, &p2, 50, 120).unwrap();
        record_checkpoint_with_limits(&db_path, "doc_bytes", "big.gb", "B3", "save", 50, 0, &p3, 50, 120).unwrap();

        let bytes_list = list_checkpoints(&db_path, "doc_bytes", None).unwrap();
        assert_eq!(bytes_list.len(), 2);
        assert_eq!(bytes_list[0].label, "B3");
        assert_eq!(bytes_list[1].label, "B2");

        record_checkpoint_with_limits(&db_path, "doc_bytes", "big.gb", "B4", "save", 140, 0, &p4, 50, 120).unwrap();
        let newest_only = list_checkpoints(&db_path, "doc_bytes", None).unwrap();
        assert_eq!(newest_only.len(), 1);
        assert_eq!(newest_only[0].label, "B4");

        // 3. Chronological pruning: small oldest must NOT survive if newer intermediate broke budget
        let small_old = "A".repeat(20);
        let big_mid = "C".repeat(90);
        let small_new = "G".repeat(40);
        record_checkpoint_with_limits(&db_path, "doc_chrono", "c.gb", "OldSmall", "save", 20, 0, &small_old, 50, 120).unwrap();
        record_checkpoint_with_limits(&db_path, "doc_chrono", "c.gb", "MidBig", "save", 90, 0, &big_mid, 50, 120).unwrap();
        record_checkpoint_with_limits(&db_path, "doc_chrono", "c.gb", "NewSmall", "save", 40, 0, &small_new, 50, 120).unwrap();
        let chrono = list_checkpoints(&db_path, "doc_chrono", None).unwrap();
        assert_eq!(chrono.len(), 1, "MidBig exceeds budget (40+90>120), so both MidBig and OldSmall must be pruned");
        assert_eq!(chrono[0].label, "NewSmall");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_gbff_in_indexable_extensions() {
        assert!(
            INDEXABLE_EXTENSIONS.contains(&"gbff"),
            "INDEXABLE_EXTENSIONS must include gbff"
        );
    }
