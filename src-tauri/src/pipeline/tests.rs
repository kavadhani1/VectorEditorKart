use super::*;

    use super::*;

    #[test]
    fn test_muscle_msa_execution() {
        let input = AlignmentInput {
            sequences_to_align: vec![
                InputSequence { name: "seq1".into(), sequence: "ATGCGATCGATCGATCGA".into(), id: None },
                InputSequence { name: "seq2".into(), sequence: "ATGCGATCGATCGATCGA".into(), id: None },
                InputSequence { name: "seq3".into(), sequence: "ATGCGATC----GATCGA".into(), id: None },
            ],
            is_pairwise_alignment: Some(false),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        };
        let res = run_muscle_msa(&input);
        assert!(res.is_ok(), "MUSCLE alignment failed: {:?}", res.err());
        let tracks = res.unwrap().aligned_sequences.unwrap();
        assert_eq!(tracks.len(), 3);
        assert_eq!(tracks[0].sequence.len(), tracks[1].sequence.len());
        assert_eq!(tracks[1].sequence.len(), tracks[2].sequence.len());
    }

    #[test]
    fn test_msa_small() {
        let input = AlignmentInput {
            sequences_to_align: vec![
                InputSequence { name: "seq1".into(), sequence: "ATGCGATCG".into(), id: None },
                InputSequence { name: "seq2".into(), sequence: "ATGCGTCG".into(), id: None },
            ],
            is_pairwise_alignment: Some(false),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        };
        let res = run_msa_pipeline(input);
        let tracks = res.aligned_sequences.unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].sequence.len(), tracks[1].sequence.len());
    }

    #[test]
    fn test_msa_three_seqs() {
        let input = AlignmentInput {
            sequences_to_align: vec![
                InputSequence { name: "temp".into(), sequence: "ACGTACGT".into(), id: None },
                InputSequence { name: "seq1".into(), sequence: "ACGTTCGT".into(), id: None },
                InputSequence { name: "seq2".into(), sequence: "ACGTTACGT".into(), id: None },
            ],
            is_pairwise_alignment: Some(false),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        };
        let res = run_msa_pipeline(input);
        let tracks = res.aligned_sequences.unwrap();
        assert_eq!(tracks.len(), 3);
        assert_eq!(tracks[0].sequence.len(), tracks[1].sequence.len());
        assert_eq!(tracks[1].sequence.len(), tracks[2].sequence.len());
    }

    #[test]
    fn test_msa_proteins() {
        let input = AlignmentInput {
            sequences_to_align: vec![
                InputSequence { name: "prot1".into(), sequence: "MKWVTFISLLFLFSSAYSRGVFRR".into(), id: None },
                InputSequence { name: "prot2".into(), sequence: "MKWVTFISLLFLFSSAYSRGVRR".into(), id: None },
            ],
            is_pairwise_alignment: Some(false),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        };
        let res = run_msa_pipeline(input);
        let tracks = res.aligned_sequences.unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].sequence.len(), tracks[1].sequence.len());
    }

    #[test]
    fn test_pairwise_local_and_custom_params() {
        let input = AlignmentInput {
            sequences_to_align: vec![
                InputSequence { name: "ref".into(), sequence: "NNNNATGCGATCGATCNNNN".into(), id: None },
                InputSequence { name: "query".into(), sequence: "ATGCGATCGATC".into(), id: None },
            ],
            is_pairwise_alignment: Some(true),
            is_align_to_ref_seq: Some(true),
            alignment_mode: Some("pairwise_local".into()),
            parameters: Some(AlignmentParameters {
                gap_open: Some(-8),
                gap_extend: Some(-1),
                match_score: Some(3),
                mismatch_penalty: Some(-4),
            }),
        };
        let res = run_msa_pipeline(input);
        let pairs = res.pairwise_alignments.expect("Expected pairwise alignments");
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0][0].sequence.len(), pairs[0][1].sequence.len());
        assert!(pairs[0][0].score.unwrap_or(0) > 20);
    }

    #[test]
    fn test_biomsa_progressive_and_semiglobal_and_capabilities() {
        let caps = get_aligner_capabilities();
        assert!(caps.biomsa_available);
        assert!(caps.supported_modes.contains(&"pairwise_semiglobal".to_string()));

        // BioMSA progressive UPGMA MSA across 4 DNA sequences with indels
        let msa = run_msa_pipeline_v2(AlignmentV2Input {
            sequences_to_align: vec![
                InputSequence { name: "A".into(), sequence: "ATGCGATCGATCGATAA".into(), id: None },
                InputSequence { name: "B".into(), sequence: "ATGCGATCATCGATAA".into(), id: None },
                InputSequence { name: "C".into(), sequence: "ATGCGGGTCGATCGATAA".into(), id: None },
                InputSequence { name: "D".into(), sequence: "ATGCGATCGATCGTAA".into(), id: None },
            ],
            is_pairwise_alignment: Some(false),
            is_align_to_ref_seq: Some(false),
            alignment_mode: Some("biomsa".into()),
            algorithm: Some("biomsa".into()),
            mafft_strategy: None,
            clustalo_iterations: None,
            allow_fallback: Some(true),
            parameters: None,
        })
        .unwrap();
        assert_eq!(msa.engine_used, "biomsa");
        assert!(!msa.used_fallback);
        let tracks = msa.aligned_sequences.unwrap();
        assert_eq!(tracks.len(), 4);
        assert!(tracks.iter().all(|t| t.sequence.len() == tracks[0].sequence.len()));

        // Semiglobal overlap alignment (overhang-free)
        let sg = run_msa_pipeline_v2(AlignmentV2Input {
            sequences_to_align: vec![
                InputSequence { name: "Left".into(), sequence: "AAAATTTTCCCC".into(), id: None },
                InputSequence { name: "Right".into(), sequence: "CCCCGGGGAAAA".into(), id: None },
            ],
            is_pairwise_alignment: Some(true),
            is_align_to_ref_seq: Some(true),
            alignment_mode: Some("pairwise_semiglobal".into()),
            algorithm: Some("pairwise_semiglobal".into()),
            mafft_strategy: None,
            clustalo_iterations: None,
            allow_fallback: Some(true),
            parameters: None,
        })
        .unwrap();
        let pairs = sg.pairwise_alignments.unwrap();
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0][0].sequence, "AAAATTTTCCCC--------");
        assert_eq!(pairs[0][1].sequence, "--------CCCCGGGGAAAA");
    }
