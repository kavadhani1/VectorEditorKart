# Third-Party Licenses & Notices

**VectorEditorKart** is licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** — either version 3 of the License, or (at your option) any later version (see the verbatim license text in [`LICENSE`](LICENSE)).

VectorEditorKart bundles the open-source frontend and Rust libraries listed in Sections 1–2 below. Optional third-party CLI tools and user-supplied annotation databases (Section 4) are **not bundled** with the software.

---

## 1. Bundled Frontend npm Dependencies

| Package | Version | License | Upstream / Copyright |
| :--- | :--- | :--- | :--- |
| `@teselagen/ove` | `0.8.42` | **MIT** | Copyright (c) 2023 TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/bio-parsers` | `0.4.37` | **MIT** | Copyright (c) 2023 TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/sequence-utils` | `0.3.42` | **MIT** | Copyright (c) 2023 TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/file-utils` | `0.3.23` | **MIT** | TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/range-utils` | `0.3.20` | **MIT** | TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/ui` | `0.10.20` | **MIT** | TeselaGen Biotechnology, Inc. — <https://github.com/TeselaGen/tg-oss> |
| `@teselagen/react-list` | `0.8.18` | **MIT** | Copyright (c) 2017 Casey Foster |
| `@teselagen/react-table` | `6.10.18` | **MIT** | MIT License |
| `react` / `react-dom` | `18.3.1` | **MIT** | Copyright (c) Facebook, Inc. and its affiliates |
| `@blueprintjs/core` | `3.54.0` | **Apache-2.0** | Palantir Technologies (transitive via `@teselagen/ove`) |
| `@tauri-apps/api` / `@tauri-apps/cli` | `2.11.x` | **Apache-2.0 OR MIT** | Copyright (c) 2017 - Present Tauri Apps Contributors |
| `typescript` | `7.1.2` | **Apache-2.0** | Microsoft Corporation (build-time type checking) |
| `vite` / `@vitejs/plugin-react` | `5.4.21` / `4.7.0` | **MIT** | Evan You & Vite Contributors (build-time tooling) |

---

## 2. Bundled Rust Backend Crates (`src-tauri/Cargo.toml`)

| Crate | Version | License | Upstream / Copyright |
| :--- | :--- | :--- | :--- |
| `bio` | `1.6.0` | **MIT** | Copyright (c) 2016 Johannes Köster, the Rust-Bio team, Google Inc. |
| `rfd` | `0.15.4` | **MIT** | Rust File Dialogs Contributors |
| `zip` | `2.6.1` | **MIT** | Zip-rs Contributors |
| `tauri` / `tauri-build` / `tauri-plugin-log` | `2.11.5` / `2.6.3` / `2.9.0` | **Apache-2.0 OR MIT** | Tauri Apps Contributors |
| `flate2` | `1.1.9` | **MIT OR Apache-2.0** | Alex Crichton & flate2 Contributors |
| `rayon` | `1.12.0` | **MIT OR Apache-2.0** | Rayon Contributors |
| `serde` / `serde_json` | `1.0.229` / `1.0.151` | **MIT OR Apache-2.0** | Erick Tryzelaar & David Tolnay |
| `sha2` | `0.10.9` | **MIT OR Apache-2.0** | RustCrypto Developers |
| `ureq` | `2.12.1` | **MIT OR Apache-2.0** | Martin Algesten & ureq Contributors |
| `log` | `0.4.34` | **MIT OR Apache-2.0** | The Rust Project Developers |

Full transitive Rust and npm dependency license trees can be inspected via `cargo metadata` and `npm ls` / `node_modules/*/LICENSE*`.

---

## 3. Citations for Included Scientific Libraries

- **Rust-Bio (`bio` crate):**
  > Köster, J. (2016). Rust-Bio: a fast and safe bioinformatics library. *Bioinformatics*, 32(3), 444–446. DOI: <https://doi.org/10.1093/bioinformatics/btv573>

---

## 4. Optional External Tools & User-Supplied Databases (Not Bundled)

VectorEditorKart does **not** bundle external alignment/primer binaries or third-party sequence feature databases in its source repository or release builds. If you choose to download or import them separately via **External Tools & Databases**, they remain governed by their respective upstream terms:

| Component | Upstream | License / Terms |
| :--- | :--- | :--- |
| **MUSCLE v5** (`muscle`) | <https://github.com/rcedgar/muscle> | **GNU GPL v3.0** |
| **Primer3** (`primer3_core`) | <https://github.com/primer3-org/primer3> | **GNU GPL v2.0 or later** |
| **Auto-Annotate Feature DB** (`auto_annotate_features.json`) | User-supplied (e.g. pLannotate / SnapGene / FPbase / REPP) | Governed by the dataset provider's own terms (not distributed with VectorEditorKart) |
| **Windows SQLite System Library** (`winsqlite3.dll`) | Microsoft Windows OS built-in runtime (`src-tauri/src/sqlite_ffi.rs`) | SQLite core is Public Domain; dynamically loaded from the host OS rather than bundled |

---

## 5. Standard Permissive License Texts (Bundled Dependencies)

### MIT License (TeselaGen, React, Rust-Bio, rfd, zip, Vite, Tauri)

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Apache License, Version 2.0 (`@blueprintjs/core`, Tauri, TypeScript, Rust crates)

Licensed under the Apache License, Version 2.0 (January 2004). You may obtain a copy of the License at <https://www.apache.org/licenses/LICENSE-2.0>. Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License; all existing copyright, patent, trademark, and attribution notices in upstream `LICENSE` / `NOTICE` files remain intact in distributed builds.
