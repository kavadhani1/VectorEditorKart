# VectorEditorKart (`v1.0.2`)

I developed VectorEditorKart as a desktop plasmid, cloning, and sequence analysis workbench built with **Tauri v2**, **React**, and a **Rust** bioinformatics backend. I designed it primarily for visualizing and working with plasmids and short sequences, and I have also tested it with RefSeq sequences up to ~4 MB.

- **Repository:** <https://github.com/kavadhani1/VectorEditorKart>
- **Releases:** <https://github.com/kavadhani1/VectorEditorKart/releases>
- **License:** GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`) — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)
- **Copyright:** Copyright (C) 2026 `kavadhani1`

---

## Overview & Capabilities

- **Isolated Multi-Tab Workspace:** Supports Chrome-style multi-tab editing with isolated per-tab editor/Redux state, LRU tab hibernation for lower memory footprint, Light / Dark / System themes, and local SQLite version-history checkpoints.
- **Auto-Annotate & Custom Feature Libraries:** Performs DNA k-mer matching (`K=10`) alongside 6-frame BLOSUM62 translated protein matching with circular origin-wrapping and overlap resolution. Because third-party feature datasets are excluded from distribution, the tool supports uploading and merging `.json`, `.csv`, `.tsv`, `.fasta`/`.fa`/`.fna`/`.faa`, `.gb`/`.gbk`/`.ape`, `.gff3`/`.gtf`, and `.bed` annotation libraries directly.
- **On-Demand External Tools & Databases:** External CLI executables (`Primer3`, `MUSCLE v5`) and annotation databases are not bundled in the repository or installers. When a feature requires an external tool for the first time, the in-app **External Tools & Databases** dialog prompts to download it (with SHA-256 verification where supported), fetch from a custom URL, or import a local file.
- **4-Step Cloning Wizard & Primer3 Design:** Simulates restriction digests across 267 REBASE enzymes, detects MCS regions, models Gibson Assembly, and designs overhang-aware primers with junction reading-frame inspection.
- **Sanger (`.ab1`) & FASTQ / `.fastq.gz` Analysis:** Provides a 4-channel ABIF chromatogram trace viewer with modified Mott quality trimming, mixed-peak detection, Sanger-to-reference alignment, and multithreaded FASTQ QC inspection.
- **Sequence Alignment & Large-Genome Indexing:** Includes a built-in progressive `BioMSA` aligner and semiglobal pairwise alignment (Rust + Web Worker fallback), optional runners for **MUSCLE v5**, **MAFFT**, and **Clustal Omega**, and `Int32Array` Web Worker cut-site indexing for sequences `>= 100 kb`.
- **SQLite FTS5 Library & Format Conversion:** Enables indexed local sequence/motif search, NCBI/iGEM accession lookup, and conversion/export across GenBank, FASTA, GFF3/GFF2, GTF, BED, EMBL, SnapGene (`.dna`), ClustalW, PHYLIP, Stockholm, and JSON with annotation-loss and read-only save guards.

---

## Release Installers

Prebuilt Windows installers (`VectorEditorKart_1.0.2_x64_en-US.msi`, `VectorEditorKart_1.0.2_x64-setup.exe`) and the standalone executable (`VectorEditorKart.exe`) are distributed via [GitHub Releases](https://github.com/kavadhani1/VectorEditorKart/releases). Complete corresponding source code for every release tag is hosted in this repository under `AGPL-3.0-or-later`.

---

## Acknowledgments & Licensing

I would like to thank **TeselaGen Biotechnology, Inc.** and the contributors behind **OpenVectorEditor** ([`@teselagen/ove`](https://github.com/TeselaGen/tg-oss)) and `@teselagen/bio-parsers` (MIT License) for making their vector editor and sequence parsing libraries open source—they form the foundation of the sequence editing and visualization experience in VectorEditorKart. I am also grateful to the maintainers of **Tauri v2**, **React**, and **Rust-Bio**.

- **Rust-Bio citation:** Köster J. (2016). *Rust-Bio: a fast and safe bioinformatics library.* **Bioinformatics**, 32(3), 444–446. `doi:10.1093/bioinformatics/btv573`.

VectorEditorKart itself is licensed under **`AGPL-3.0-or-later`** (verbatim text in [`LICENSE`](LICENSE)). Third-party library notices and upstream license details for optional external tools are listed in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
