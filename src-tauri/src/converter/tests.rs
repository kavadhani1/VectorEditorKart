use super::*;

    use super::*;

    fn sample_seq() -> SequenceInput {
        SequenceInput {
            name: "pTest Vector".to_string(),
            sequence: "ATGCGATCGATCGATCGATCGATCGATCGATAA".to_string(),
            circular: true,
            features: vec![
                FeatureInput {
                    id: Some("feat_1".into()),
                    name: "GFP; reporter".into(),
                    feature_type: "CDS".into(),
                    start: 0,
                    end: 29,
                    strand: 1,
                    color: Some("#34d399".into()),
                    notes: Some(serde_json::json!({ "note": ["green tag"] })),
                    forward: Some(true),
                },
                FeatureInput {
                    id: Some("feat_wrap".into()),
                    name: "OriginWrap".into(),
                    feature_type: "rep_origin".into(),
                    start: 28,
                    end: 4,
                    strand: -1,
                    color: Some("#fbbf24".into()),
                    notes: None,
                    forward: Some(false),
                },
            ],
            primers: vec![FeatureInput {
                id: Some("p1".into()),
                name: "Fwd_GFP".into(),
                feature_type: "primer_bind".into(),
                start: 0,
                end: 17,
                strand: 1,
                color: None,
                notes: None,
                forward: Some(true),
            }],
            parts: vec![],
            description: Some("Test plasmid".into()),
            qualities: None,
        }
    }

    #[test]
    fn test_gff3_escaping_and_circular_and_fasta() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (out, count) = to_gff3(&seq, &opts);

        assert_eq!(count, 3);
        assert!(out.starts_with("##gff-version 3\n##sequence-region pTest_Vector 1 33\n"));
        assert!(out.contains("Is_circular=true"));
        // Escaped semicolon in Name
        assert!(out.contains("Name=GFP%3B reporter"));
        // Circular wrap end = 4 + 1 + 33 = 38, start = 28 + 1 = 29
        assert!(out.contains("origin_of_replication\t29\t38\t.\t-\t."));
        assert!(out.contains("primer_bind\t1\t18\t.\t+\t."));
        assert!(out.contains("##FASTA\n>pTest_Vector\nATGCGATCGATCGATCGATCGATCGATCGATAA"));
    }

    #[test]
    fn test_gff2_and_gtf_formats() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (gff2, c2) = to_gff2(&seq, &opts);
        assert_eq!(c2, 3);
        assert!(gff2.starts_with("##gff-version 2\n"));
        assert!(gff2.contains("\tCDS\t1\t30\t.\t+\t0\tSequence \"GFP; reporter\""));

        let (gtf, c_gtf) = to_gtf(&seq, &opts);
        assert_eq!(c_gtf, 3);
        assert!(gtf.contains("gene_id \"feat_1\"; transcript_id \"feat_1.1\"; gene_name \"GFP; reporter\";"));
    }

    #[test]
    fn test_bed_half_open_and_circular_split() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (bed, count) = to_bed(&seq, &opts);
        // 1 normal CDS + 1 primer + 2 split segments for OriginWrap = 4 BED rows
        assert_eq!(count, 4);
        assert!(bed.contains("track name=\"pTest_Vector\""));
        // GFP: 0..29 inclusive -> 0..30 half-open, #34d399 -> 52,211,153
        assert!(bed.contains("pTest_Vector\t0\t30\tGFP; reporter\t0\t+\t0\t30\t52,211,153"));
        // OriginWrap split: 28..33 and 0..5
        assert!(bed.contains("pTest_Vector\t28\t33\tOriginWrap_part1\t0\t-\t28\t33\t251,191,36"));
        assert!(bed.contains("pTest_Vector\t0\t5\tOriginWrap_part2\t0\t-\t0\t5\t251,191,36"));
    }

    #[test]
    fn test_embl_and_genbank_roundtrip() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (embl, _) = to_embl(&seq, &opts);
        assert!(embl.contains("ID   pTest_Vector; SV 1; circular; genomic DNA; STD; UNC; 33 BP."));
        assert!(embl.contains("complement(join(29..33,1..5))"));
        assert!(embl.contains("SQ   Sequence 33 BP;"));

        let parsed_embl = parse_embl_text("test.embl", &embl).expect("parse EMBL");
        assert_eq!(parsed_embl.sequence, "ATGCGATCGATCGATCGATCGATCGATCGATAA");
        assert!(parsed_embl.circular);
        assert!(!parsed_embl.features.is_empty());

        let (gb, _) = to_genbank(&seq, &opts);
        assert!(gb.contains("LOCUS       pTest_Vector          33 bp    DNA     circular SYN"));
        let parsed_gb = parse_genbank_text("test.gb", &gb).expect("parse GenBank");
        assert_eq!(parsed_gb.sequence, "ATGCGATCGATCGATCGATCGATCGATCGATAA");
        assert!(parsed_gb.circular);
    }

    #[test]
    fn test_gff3_roundtrip_parse() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (gff3, _) = to_gff3(&seq, &opts);
        let parsed = parse_gff_family("test.gff3", &gff3).expect("parse GFF3");
        assert_eq!(parsed.sequence, "ATGCGATCGATCGATCGATCGATCGATCGATAA");
        assert!(parsed.circular);
        assert_eq!(parsed.features.len(), 2);
        assert_eq!(parsed.primers.len(), 1);
        assert_eq!(parsed.features[0].name, "GFP; reporter");
        assert_eq!(parsed.features[1].start, 28);
        assert_eq!(parsed.features[1].end, 4);
    }

    #[test]
    fn test_csv_tsv_tables() {
        let seq = sample_seq();
        let opts = ConversionOptions::default();
        let (tsv, n_tsv) = to_table(&seq, &opts, '\t');
        assert_eq!(n_tsv, 3);
        assert!(tsv.contains("Sequence\tCategory\tName\tType"));
        assert!(tsv.contains("GFP; reporter\tCDS\t1\t30\t30\t+"));

        let (csv, n_csv) = to_table(&seq, &opts, ',');
        assert_eq!(n_csv, 3);
        assert!(csv.contains("Sequence,Category,Name,Type"));
    }

    #[test]
    fn test_alignment_formats() {
        let tracks = vec![
            AlignmentTrackInput { name: "Seq1".into(), sequence: "ATGCG-ATCG".into() },
            AlignmentTrackInput { name: "Seq2".into(), sequence: "ATGCA-ATCG".into() },
        ];
        let (clustal, n1) = alignment_to_clustal(&tracks);
        assert_eq!(n1, 2);
        assert!(clustal.contains("CLUSTAL W"));
        // Index 0..3 match (*), index 4 G vs A are both purines (:), index 5 gap ( ), index 6..9 match (*)
        assert!(clustal.contains("****: ****"));

        let (phy, n2) = alignment_to_phylip(&tracks);
        assert_eq!(n2, 2);
        assert!(phy.starts_with(" 2 10\n"));

        let (sto, n3) = alignment_to_stockholm(&tracks);
        assert_eq!(n3, 2);
        assert!(sto.starts_with("# STOCKHOLM 1.0\n"));
        assert!(sto.ends_with("//\n"));
    }

    #[test]
    fn test_fastq_export_and_roundtrip() {
        let mut seq = sample_seq();
        seq.qualities = Some(vec![30, 35, 40, 20]);
        let opts = ConversionOptions::default();
        let (fq, n) = to_fastq(&seq, &opts);
        assert_eq!(n, 1);
        let lines: Vec<&str> = fq.lines().collect();
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0], "@pTest_Vector Test plasmid");
        assert_eq!(lines[1], "ATGCGATCGATCGATCGATCGATCGATCGATAA");
        assert_eq!(lines[2], "+");
        // First 4 Phred+33 chars: 30+33='?', 35+33='D', 40+33='I', 20+33='5', remainder default Q40='I'
        assert!(lines[3].starts_with("?DI5I"));
        assert_eq!(lines[3].len(), lines[1].len());

        let parsed = parse_fastq_text("read.fastq", &fq).expect("parse FASTQ");
        assert_eq!(parsed.name, "pTest_Vector");
        assert_eq!(parsed.sequence, lines[1]);
        assert_eq!(parsed.qualities.as_ref().unwrap()[0], 30);
        assert_eq!(parsed.qualities.as_ref().unwrap()[3], 20);
    }

    #[test]
    fn test_edge_cases_bounds_wrapping_and_fastq_multiline() {
        // 1. Out-of-bounds clamping (pGEX4T1-style 0..seq_len end)
        let mut seq = sample_seq(); // len 33
        seq.features[0].end = 999;
        let opts = ConversionOptions::default();
        let (bed, _) = to_bed(&seq, &opts);
        assert!(bed.contains("\t0\t33\t"), "BED should clamp end to seq_len=33: {}", bed);
        let (gb, _) = to_genbank(&seq, &opts);
        assert!(gb.contains("1..33"), "GenBank should clamp end to 33: {}", gb);

        // 2. Long LOCUS names preserved without truncation (>16 chars)
        seq.name = "My_Very_Long_Plasmid_Vector_Name_v2".to_string();
        let (gb_long, _) = to_genbank(&seq, &opts);
        let locus_line = gb_long.lines().next().unwrap();
        assert!(locus_line.contains("My_Very_Long_Plasmid_Vector_Name_v2"), "Long LOCUS name preserved: {}", locus_line);
        let parsed_long = parse_genbank_text("long.gb", &gb_long).unwrap();
        assert_eq!(parsed_long.name, "My_Very_Long_Plasmid_Vector_Name_v2");

        // 3. Multi-line GenBank join + join(complement(...)) + remote accession
        let complex_gb = "\
LOCUS       pComplex              40 bp    DNA     circular SYN 01-JAN-2026
FEATURES             Location/Qualifiers
     CDS             join(complement(25..30),
                     complement(35..40))
                     /label=\"RevJoin\"
     misc_feature    NC_000913.3:5..15
                     /label=\"Remote\"
ORIGIN
        1 atgcgatcga tcgatcgatc gatcgatcga tcgatcgata
//";
        let parsed_c = parse_genbank_text("complex.gb", complex_gb).unwrap();
        assert_eq!(parsed_c.features.len(), 2);
        assert_eq!(parsed_c.features[0].strand, -1);
        assert_eq!(parsed_c.features[0].start, 24);
        assert_eq!(parsed_c.features[0].end, 39);
        assert_eq!(parsed_c.features[1].start, 4);
        assert_eq!(parsed_c.features[1].end, 14);

        // 4. Annotation-only circular GFF3 without ##FASTA keeps region length & wraps coords
        let ann_only_gff = "\
##gff-version 3
##sequence-region pCircOnly 1 33
pCircOnly\tVectorEditorKart\tregion\t1\t33\t.\t+\t.\tID=reg1;Is_circular=true
pCircOnly\tVectorEditorKart\tCDS\t29\t38\t.\t+\t0\tID=f1;Name=WrapCDS
";
        let parsed_gff = parse_gff_family("only.gff3", ann_only_gff).unwrap();
        assert!(parsed_gff.circular);
        assert_eq!(parsed_gff.sequence.len(), 33);
        assert_eq!(parsed_gff.features[0].start, 28);
        assert_eq!(parsed_gff.features[0].end, 4);

        // 5. Multi-line and multi-read FASTQ parsing
        let ml_fastq = "\
@Read_One instrument=test
ATGCGATCGA
TCGATAA
+
IIIIIIIIIH
GGGGFFF
@Read_Two
CCCC
+
IIII
";
        let parsed_fq = parse_fastq_text("multi.fastq", ml_fastq).unwrap();
        assert_eq!(parsed_fq.name, "Read_One");
        assert_eq!(parsed_fq.sequence, "ATGCGATCGATCGATAA");
        assert_eq!(parsed_fq.qualities.as_ref().unwrap().len(), 17);
        assert_eq!(parsed_fq.qualities.as_ref().unwrap()[16], b'F' - 33);
    }

    #[test]
    fn test_bom_and_classic_mac_cr_normalization() {
        let bom_mac_fasta = "\u{FEFF}>ClassicMacPlasmid test\rATGCGATC\rGATCGATAA\r";
        let parsed = parse_sequence_text_rust("mac.fasta", bom_mac_fasta).unwrap();
        assert_eq!(parsed.name, "ClassicMacPlasmid");
        assert_eq!(parsed.sequence, "ATGCGATCGATCGATAA");

        let bom_mac_gb = "\u{FEFF}\u{FEFF}LOCUS       pBomMac               16 bp    DNA     circular SYN 01-JAN-2026\rFEATURES             Location/Qualifiers\r     misc_feature    1..8\r                     /label=\"OriPiece\"\rORIGIN\r        1 atgcgatcga tcgatc\r//\r";
        let parsed_gb = parse_sequence_text_rust("bom.gb", bom_mac_gb).unwrap();
        assert_eq!(parsed_gb.name, "pBomMac");
        assert_eq!(parsed_gb.sequence, "ATGCGATCGATCGATC");
        assert_eq!(parsed_gb.features.len(), 1);
        assert_eq!(parsed_gb.features[0].name, "OriPiece");
    }

    #[test]
    fn test_gbff_parse_and_convert() {
        let gbff_text = "\
# NCBI GenBank flatfile header comment
LOCUS       NC_000913_slice       18 bp    DNA     circular CON 01-JAN-2026
FEATURES             Location/Qualifiers
     CDS             1..18
                     /gene=\"thrL\"
                     /transl_table=11
                     /product=\"thr operon leader peptide\"
ORIGIN
        1 atgaaacgca ttagcacc
//
";
        let parsed = parse_sequence_text_rust("genomic.gbff", gbff_text).expect("parse .gbff");
        assert_eq!(parsed.name, "NC_000913_slice");
        assert!(parsed.circular);
        assert_eq!(parsed.sequence, "ATGAAACGCATTAGCACC");
        assert_eq!(parsed.features.len(), 1);
        assert_eq!(parsed.features[0].name, "thrL");

        let converted = convert_request(&ConversionRequest {
            format: "gbff".to_string(),
            sequence_data: Some(parsed),
            alignment_tracks: None,
            options: Some(ConversionOptions::default()),
        })
        .expect("convert to gbff");
        assert!(converted.content.contains("LOCUS       NC_000913_slice"));
        assert!(converted.content.contains("CDS"));
    }
