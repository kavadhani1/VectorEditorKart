# VectorEditorKart (Desktop Edition)

A desktop plasmid, cloning, and genome analysis workbench built on **Tauri v2**, **React**, and a **Rust bioinformatics backend**.

- **Repository:** <https://github.com/kavadhani1/VectorEditorKart>
- **License:** GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`) — either version 3 of the License, or (at your option) any later version (see [`LICENSE`](LICENSE) and [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)).
- **Copyright:** Copyright (C) 2026 `kavadhani1`

---

## 🌟 Key Features

- **Multi-Tab Workspace**: Chrome-style tab strip with full process and Redux state isolation per tab (LRU tab hibernation), SnapGene-inspired Light / Dark / System theme, and per-file SQLite version history checkpoints.
- **Auto-Annotate & Custom Feature Libraries**: Fast `K=10` DNA and 6-frame BLOSUM62 translated protein matching with circular origin-wrapping and overlap resolution; supports uploading and merging `.json`, `.csv`, `.tsv`, `.fasta`/`.fa`/`.fna`/`.faa`, `.gb`/`.gbk`/`.ape`, `.gff3`/`.gtf`, and `.bed` feature libraries.
- **On-Demand External Tools & Databases Manager**: Clean, non-bundled distribution — prompt-driven download, custom URL fetch (with SHA-256 verification), or local import for `Primer3`, `MUSCLE v5`, and feature databases at your convenience.
- **4-Step Cloning Wizard & Primer3 Designer**: Gibson Assembly and restriction/ligation (267 REBASE enzymes) cloning simulation, MCS detection, overhang-aware primer design, and junction reading-frame inspection.
- **Large-DNA Typed-Array Engine**: Web Worker + `Int32Array` cut-site indexing (`>= 100 kb` genomes) and virtualized feature/history lists.
- **Multiple Sequence Alignment (MSA) & Pairwise Alignment**:
  - Built-in progressive UPGMA + affine-gap `BioMSA` aligner (Rust + JS fallback) and overhang-free semiglobal alignment.
  - External runner support for **MUSCLE v5**, **MAFFT**, and **Clustal Omega** with collapsible statistical alignment summary reports.
- **Sanger `.ab1` & FASTQ Lab**: Interactive chromatogram viewer with Mott trimming and `.fastq`/`.fastq.gz` QC inspection.
- **Local SQLite FTS5 Library & NCBI/iGEM Fetch**: Instant indexed local sequence + motif search alongside GenBank/iGEM accession fetching.
- **Safe File I/O & Format Conversion**: GenBank, FASTA, GFF3/GFF2, GTF, BED, EMBL, SnapGene (`.dna`), ClustalW, PHYLIP, Stockholm, and JSON with BOM/CR normalization and annotation-loss / read-only save guards.

Note: This is meant for visualizing and working with plasmids and short sequences although it has been tested for refseq sequences up to 4MB.
---

## 🙏 Acknowledgments & Third-Party Notices

VectorEditorKart is an independent Tauri/React/Rust application built using [@teselagen/ove](https://github.com/TeselaGen/tg-oss) and `@teselagen/bio-parsers` (MIT License, TeselaGen Biotechnology, Inc.), together with **Tauri v2**, **React**, and **rust-bio**.

Optional external CLI tools (`Primer3`, `MUSCLE v5`, `MAFFT`, `Clustal Omega`) and annotation feature databases (`auto_annotate_features.json`) are **not bundled** with VectorEditorKart; users can download or point to them on demand inside the app. See [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) for full dependency notices.

### Citation for Included Scientific Libraries
- **Rust-Bio (`bio` crate):** Köster J. (2016). *Rust-Bio: a fast and safe bioinformatics library.* **Bioinformatics**, 32(3), 444–446. `doi:10.1093/bioinformatics/btv573`.

---

## 📁 Directory Structure

```text
VectorEditorKart/
├── release/                        # Gitignored compiled Windows deliverables (publish to GitHub Releases)
├── samples/                        # Sample sequence files (.seq, .dna)
├── scripts/
│   └── patch_ove.cjs               # Prebuild patches for @teselagen/ove & parsers
├── src/                            # Frontend React application, Web Workers & cloning/MSA engines
├── src-tauri/                      # Rust Desktop Backend (Tauri v2, bio, SQLite FTS5, parsers, pipeline)
│   ├── Cargo.toml                  # Rust dependencies & AGPL-3.0-or-later metadata
│   └── tauri.conf.json             # Tauri window, security & bundle configuration
├── .gitignore                      # Excludes node_modules, target, dist, release, external binaries/DBs
├── LICENSE                         # GNU Affero General Public License v3.0 (AGPL-3.0-or-later)
├── THIRD_PARTY_LICENSES.md         # Third-party license notices & runtime dependency details
├── index.html                      # HTML root template
├── package.json                    # Node dependencies & scripts
├── package-lock.json               # Locked npm dependency graph
├── tsconfig.json                   # TypeScript checking configuration
└── vite.config.js                  # Vite build & worker configuration
```

---

## 🚀 Getting Started

### Prerequisites
- **Node.js**: v18+ (`npm`)
- **Rust**: `rustc` / `cargo` (MSVC 64-bit on Windows)

### Development
```bash
npm install
npm run tauri dev
```

### Production & GitHub Releases
```bash
npm run tauri build
```
Compiled executables/installers are generated under `src-tauri/target/release/`. Place distribution bundles in `release/` locally and upload them to **GitHub Releases** on <https://github.com/kavadhani1/VectorEditorKart/releases> (`release/` is excluded from Git commits via `.gitignore`). Complete corresponding source code for every release tag is hosted in this repository under `AGPL-3.0-or-later`.
