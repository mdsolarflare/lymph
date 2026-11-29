# Environment

Windows host + git-bash (MSYS); repo at C:\Users\dalton\StudioProjects\lymph (/c/Users/dalton/... in bash).
Use Windows where appropriate, prefer git bash everywhere you are able.
Backend can flip mid-session between git-bash and the Docker sandbox — after any "backend degraded" error, re-verify uname -a/pwd/repo location before running commands (paths and tools differ completely).
Node.js (>=22.18.0) and pnpm (pinned via root package.json `packageManager`) are required for the frontend; root `pnpm-workspace.yaml` covers `frontend/`.
Rust toolchain + wasm32-unknown-unknown target + wasm-pack are on PATH. Edge at C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe (used by gen-icons.ts — override via `LYMPH_BROWSER` on Linux/macOS — and browser E2E).

# Build & test (v2: Rust core → WASM + pnpm/Vite/Preact frontend)

```bash
# Core gate — all must pass before touching the frontend
cd core && cargo test          # 72/72 baseline
cargo clippy --all-targets     # zero warnings
wasm-pack build crates/lymph-core --target web --out-dir ../../pkg --release   # out-dir is RELATIVE TO THE CRATE

# Frontend gate (run from repo root or frontend/)
cd ..
pnpm install --frozen-lockfile
pnpm check                     # tsc -p tsconfig.json && tsc -p tsconfig.scripts.json (excludes dist/)
pnpm build                     # vite build (base: ./) → closeBundle runs gen-revision.ts (hashes + stamps sw.js)
pnpm preview                   # serves dist/ on :8080 with Cache-Control: no-store (`pnpm serve` aliases preview)
pnpm dev                       # Vite HMR dev server on :8080 (SW disabled in dev)
```

CRITICAL ordering: after ANY Rust change, rebuild wasm-pack BEFORE `pnpm check` / `pnpm build` / `pnpm dev` — the frontend bundles `core/pkg/` and a stale pkg causes silent runtime bugs (seen once: serde field rename missed → weightKg read as 0). `vite.config.ts` includes a preflight check if `core/pkg/` is missing.

# Hard-won gotchas

- Nothing may call wasm exports before `await init()` resolves. Store hydration + persistence-effect arming live in `initStore()` (called from main.tsx after init). Symptom if violated: `Cannot read properties of undefined (reading '__wbindgen_malloc')`, and write-through effects would OVERWRITE stored data with empty CSVs.
- Chart geometry is derived at render time in chart.tsx (signals × props). Never move it into a useSignalEffect — effects track signals but NOT props, so inserts/imports stopped refreshing the chart.
- wasm-pack's generated .d.ts is all `any` → strict-mode pain. The typed wrapper `frontend/src/lymph-core.ts` is the single cast site; `"lymph-core"` must stay mapped in BOTH `frontend/tsconfig.json` (`paths`) and `frontend/vite.config.ts` (`resolve.alias`) because Vite does not read `tsconfig.json` paths.
- Vite + WASM + GitHub Pages subpath (`/lymph/`): `vite.config.ts` MUST keep `base: "./"`, `build.target: "es2022"` (top-level `await` in `main.tsx`), `server.fs.allow: [".."]` (for `../core/pkg/`), and `assetsInlineLimit` returning `false` for `.wasm`. `lymph-core.ts` loads the binary via `../../core/pkg/lymph_core_bg.wasm?url`.
- Split TypeScript configs: `frontend/tsconfig.json` uses `"types": ["vite/client"]` so `@types/node` never leaks into browser `src/`; `frontend/tsconfig.scripts.json` checks `vite.config.ts`, `gen-revision.ts`, and `gen-icons.ts` with `"types": ["node"]` and `"erasableSyntaxOnly": true`.
- i64 across the wasm boundary becomes BigInt — keep epoch-millis params/returns as f64 in wasm-bindgen signatures.
- Preact: `useEffect` lives in `preact/hooks` (NOT `preact`, NOT `@preact/signals`). One-expression signal-write arrows trip strict TS (`boolean` not assignable to `void`) — use brace bodies.
- JSX: bare `<`/`>` as text children must be `{"<"}`. Snackbar strings use a true em-dash `—` (U+2014).
- serde field names cross the wasm boundary as data (NOT visible in the JS glue) — verify renames by running the app, not grepping lymph_core.js.

# PWA (taskman-consistent)

- `frontend/public/sw.js` is zero-dep, cache-first, precaches the shell. `gen-revision.ts` (invoked by `vite.config.ts` `closeBundle` hook) walks `dist/` dynamically (including Vite's hashed `assets/*` JS/CSS/WASM, excluding `sw.js`, `cache-manifest.js`, and `*.map`), SHA-256-hashes every shell file → `dist/cache-manifest.js` + STAMPS `buildId` into `dist/sw.js`. Keep `build.emptyOutDir: true` so stale hashed assets never accumulate in the precache. The stamp is load-bearing: Chromium byte-compares only the MAIN sw script — an unstamped changed manifest never triggers an update.
- Registration: guarded by `import.meta.env.PROD`, `updateViaCache: "none"`, scope `"./"`, after first render in `main.tsx` (skipped during `vite dev` so SW never intercepts HMR).
- Update UX: `pwa.ts` (`usePWA`) — updatefound → waiting → toast → SKIP_WAITING → controllerchange → reload (guarded so first activation never reloads a fresh visitor).
- Expected snackbars (exact): `EXPORT OK — zip generated`, `IMPORT OK — N added`, `IMPORT OK — 0 added, N duplicates`. Weight CSV stores Java-style `70.0`.

# Storage contract

localStorage keys: `lymph.weight_records` / `lymph.period_records` / `lymph.bowel_records` / `lymph.hydrate_records` — each a full CSV WITH header, identical to the export ZIP's entries. Same keys the old Kotlin app used, so legacy browser data inherits itself. Plus `lymph.theme` (dark|light). To reset state in a test: `localStorage.clear()` then reload.

# E2E patterns (browser_exec, DOM queries — no OCR)

- Click: `document.querySelector(sel).click()`; assert snackbars by polling `[data-testid=snackbar]` (~700ms; auto-dismiss 4s).
- Export capture: hook `URL.createObjectURL` (match type `application/zip`), pull the b64 to PYTHON before any reload, re-inject later via `window.__PY_ZIP_B64 = <json>`.
- Import delivery: DataTransfer + change event on `#__lymph_file_input` (the app's persistent hidden input).
- Update-cycle testing: serve production `dist/` via `pnpm preview` (`:8080`); the page must be LIVE and SW-controlled; rebuild mid-session (`pnpm build` works inside browser_exec). A fresh tab just loads the newest build — no toast.
- Compose LONG driver scripts in a file first; inline heredoc-style strings in tool calls got corrupted twice.
- The Hermes browser harness on this host wedges (WinError 5 on stale .port/.pid in ~/.config/browser-harness/runtime) at turn boundaries — just use a NEW session name per batch.

# Commits

You manage all commits — never commit/push without an explicit request; advise only.
Plus a header note: GOAL.md is the canonical session-status doc (read at start, update when done); AGENTS.md holds environment/gotchas only, not project state.
