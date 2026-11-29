# lymph

Offline-first biometric data sanctuary. Zero servers. Zero telemetry. Your body's data stays on your device.

```
┌──────────────────────────────────────────────┐
│  LYMPH                                       │
│  STATUS: NOMINAL                             │
│  RECORDS: 0 WEIGHT | 0 PERIOD | 0 BOWEL      │
│                                              │
│  > AWAITING INPUT                            │
└──────────────────────────────────────────────┘
```

## Architecture

Lymph is a **100% client-side** application: a Rust core compiled to WebAssembly, driven by a TypeScript/Preact frontend built with Vite and managed with pnpm. No backend, no cloud sync, no network calls after first load. Data persists in `localStorage` as CSVs (same format as the export ZIP) and is portable via explicit export/import — you own the migration path.

| Layer | Technology |
|-------|-----------|
| Core logic | Rust → WebAssembly (`wasm-bindgen`, `serde-wasm-bindgen`) — entities, validation, CSV/ZIP encode/decode, insert-only import semantics, chart geometry, weight math |
| Frontend | Node.js + pnpm + Vite + TypeScript + Preact + `@preact/signals` |
| Persistence | `localStorage` CSV mirror — keys `lymph.weight_records` / `lymph.period_records` / `lymph.bowel_records` / `lymph.hydrate_records`, schema-identical to the export ZIP |
| Distribution | Installable PWA — zero-dependency service worker with build-time cache revisioning; Android via TWA is a planned milestone |

```
lymph/
├── package.json             # Root pnpm workspace scripts + pinned packageManager
├── pnpm-workspace.yaml      # pnpm workspace definition (frontend)
├── pnpm-lock.yaml           # Single workspace lockfile
├── core/                    # Rust workspace
│   ├── crates/lymph-core/   # Pure logic: entity, csv, zip, crc32, importer, weight, chart (+ wasm bindings)
│   └── pkg/                 # wasm-pack output (gitignored; built by wasm-pack)
├── frontend/                # Vite + Preact app
│   ├── public/              # Static PWA shell copied into dist/ (sw.js, manifest.webmanifest, favicon.svg, icons/)
│   ├── src/                 # main, app, panels, charts, input modal, store, pwa, io, lymph-core
│   ├── vite.config.ts       # Vite config (base: ./, wasm preflight, closeBundle → gen-revision.ts)
│   ├── tsconfig.json        # Browser TS config (src/, vite/client types, lymph-core alias)
│   ├── tsconfig.scripts.json# Node/Vite script TS config (vite.config.ts, gen-revision.ts, gen-icons.ts)
│   ├── gen-revision.ts      # Hashes dist/ shell files → cache-manifest.js + stamps dist/sw.js
│   └── gen-icons.ts         # One-shot: rasterizes public/favicon.svg → public/icons/*.png
└── docs/
    ├── SPEC.md              # Product contract (stack-agnostic; canonical)
    └── DATA-EXCHANGE.md     # Export/import ZIP+CSV format spec (frozen)
```

## Prerequisites

- **Rust** (rustup) + `wasm32-unknown-unknown` target + **wasm-pack**
- **Node.js** (`>=22.18.0`) + **pnpm** (pinned via root `package.json`'s `packageManager`)
- **Edge** at `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` (or set `LYMPH_BROWSER`, only needed for `pnpm gen-icons`)

## Build & run

```bash
# 1. Core: test + build the wasm artifact (only needed after Rust changes)
cd core
cargo test                                                    # 72/72 must pass
cargo clippy --all-targets                                    # must be clean
wasm-pack build crates/lymph-core --target web --out-dir ../../pkg --release

# 2. Frontend: install, type-check, build (Vite + gen-revision SW stamp)
cd ..
pnpm install --frozen-lockfile
pnpm check                                                    # 0 errors
pnpm build

# 3. Preview production dist/ (with SW + offline) → http://localhost:8080/
pnpm preview                                                  # or `pnpm serve`
```

For interactive development with HMR (service worker disabled in dev): `pnpm dev`.

**Order matters:** after any Rust change, run `wasm-pack build` **before** `pnpm check` / `pnpm build` / `pnpm dev` — the frontend bundles `core/pkg/`, and a stale pkg produces silent runtime bugs.

## Deployment

Pushes to `main` build and deploy automatically to **https://heyy.foo/lymph/** (GitHub Pages, custom domain).

- [`.github/workflows/test-build.yml`](.github/workflows/test-build.yml) — PR/push gate: core `cargo test` + `clippy` → wasm-pack 0.15.0 → pnpm + Node 22 `pnpm install --frozen-lockfile` + `pnpm check` + `pnpm build`.
- [`.github/workflows/static.yml`](.github/workflows/static.yml) — the same gate, then deploys `frontend/dist/` to Pages.

CI enforces the wasm-pack-before-frontend ordering above; `rust-toolchain.toml` pins the toolchain (1.95.0) so CI builds match local ones.

## Testing

- **Unit**: `cargo test` in `core/` — the data contract (CSV round-trips, ZIP corruption fuzz, insert-only import semantics, weight integer-hundredths math incl. exact lb↔kg factor and Kotlin-parity tie rounding, chart geometry) is fully unit-tested in Rust.
- **Manual E2E** (the round trip that matters): add a record of each type → **EXPORT DATA** (downloads `lymph-export.zip`) → reload (data survives) → wipe localStorage (DevTools → Application) → reload → **IMPORT DATA** with the zip → `IMPORT OK — 4 added` → import again → `IMPORT OK — 0 added, 4 duplicates`.
- **PWA**: install via the drawer's "Install App…" (Edge/Chrome); after install the app runs fully offline. Rebuild while the app is open → "A new version is ready" toast → RELOAD → new build active, old cache deleted.

The browser E2E flows above were verified live in session (real browser, DOM assertions, exact snackbar strings) but are **not yet a persisted test suite** — that's the next milestone (`frontend/e2e/` using `node:test`, raw CDP, no OCR).

## Data model & exchange format

Four record types, never merged. Full frozen spec: [`docs/DATA-EXCHANGE.md`](docs/DATA-EXCHANGE.md); product contract: [`docs/SPEC.md`](docs/SPEC.md).

| Record | CSV entry | Header |
|--------|-----------|--------|
| Weight | `weight_records.csv` | `id,timestamp,weightKg,note` |
| Period | `period_records.csv` | `id,timestamp,durationDays,flowIntensity,symptoms` |
| Bowel | `bowel_records.csv` | `id,timestamp,bristolType,effortLevel,note` |
| Hydrate | `hydrate_records.csv` | `id,timestamp,volumeMl,note` |

Import is insert-only (existing UUIDs skipped, first occurrence wins); only structural archive failure aborts. Validation ranges are shared by UI and import (0.1–1000 kg; 1–14 days; flow 1–4; bristol-like 1–5; effort 1–3; 1–10000 ml) — one source of truth in the Rust core.

## Design language

Clinical command-line interface: strict monospace, sharp corners (no rounded cards, no shadows, no gradients), tabular data, glacial cyan `#D6F9FF` on true black `#111111` (+ amber `#FFB454` as the second chart series — color-blind-safe pair). Theming is exactly two modes: dark (default) and light.

## Development conventions

- **No new dependencies without justification** — the SW and icon pipeline are zero-dependency on purpose.
- **Chart geometry derives at render time** (signals × props) — never inside an effect (an earlier effect-based version went stale on insert/import).
- **Nothing may call wasm exports before `await init()` resolves**; store hydration + persistence arming live in `initStore()`.
- **After any Rust change, rebuild wasm-pack before the frontend.**
- **SW update model**: `gen-revision.ts` hashes `dist/` (via Vite's `closeBundle` hook) → new buildId → new cache name; the buildId is stamped into `dist/sw.js` because Chromium byte-compares only the main SW script.
- **Preact hooks**: `useEffect` lives in `preact/hooks`; one-expression signal-write arrows trip strict TS — use brace bodies.
- **UUID primary keys.** All records use UUID v4 strings; timestamps are epoch millis, UTC.
- **Explicit multi-table design.** Never merge biometric types; each domain gets its own entity, storage key, and CSV file.

## Session status

`GOAL.md` is the canonical session-status doc (read at start, update when done). `AGENTS.md` holds environment/gotchas only.
