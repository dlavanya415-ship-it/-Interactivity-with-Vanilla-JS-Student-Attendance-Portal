# Attendance Ledger — Student Attendance Portal

A zero-dependency **Level 21 Interactivity with Vanilla JS** Student Attendance Portal built with pure **HTML5**, **CSS3**, and **ES2022+ JavaScript**. It loads all operational limits and timing budgets from `config/attendance.config.json` and seeds, validates, filters, sorts, aggregates, paginates, inspects, mutates, and exports **45,000** attendance records in real time with measured `performance.now()` timings.

---

## Quick Start

Run validation, static XSS/sink checks, automated edge-case tests, and the zero-dependency static server in one command:

```bash
./run.sh
```

Run checks and tests only (used by GitHub Actions CI on every push):

```bash
./run.sh --check-only
```

Open `http://127.0.0.1:3000` after `./run.sh` starts. Override the port with `PORT=8080 ./run.sh`.

> Requires only **Node.js 22+** (Node 18+ works). No `npm install`, bundler, or external runtime libraries are needed to test or serve the portal.

---

## Project Layout

```text
├── config/
│   └── attendance.config.json   # Single source of truth (45k size, limits, enums, budgets)
├── src/
│   ├── css/
│   │   └── portal.css           # Pure CSS3 layout, design tokens, tabular numerals, responsive grid
│   └── js/
│       ├── config.js            # Fetch + strict schema validation & Object.freeze
│       ├── validator.js         # Query sanitization, control/bidi stripping, bounds clamping, CSV guard
│       ├── dom.js               # Safe DOM helpers (createElement / createElementNS / DocumentFragment)
│       ├── engine.js            # Deterministic Mulberry32 PRNG, O(N) filter/aggregate, sort, mutate, CSV
│       ├── dashboard.js         # Interactive dashboard, live timing panel, SVG chart, detail drawer
│       └── main.js              # Pure ES2022+ bootstrap entry point
├── tests/
│   └── engine.test.mjs          # Node.js built-in test runner (node:test) edge-case & budget suite
├── .github/workflows/
│   └── ci.yml                   # GitHub Actions CI wired to on: push
├── index.html                   # Pure HTML5 document shell
├── server.mjs                   # Zero-dependency Node.js static server with CSP & path confinement
├── run.sh                       # One-command validate, audit, test, and run script
└── README.md                    # Documentation, measured timings, security check & trade-offs
```

---

## Configuration (`config/attendance.config.json`)

Every operational limit is externalized and validated at startup by `validateConfig()` (and frozen with `Object.freeze`):

| Key | Value | Purpose |
| --- | --- | --- |
| `datasetSize` | `45000` | Number of deterministic attendance records seeded |
| `defaultSeed` | `20261223` | Reproducible Mulberry32 PRNG seed |
| `defaultPageSize` | `25` | Initial visible rows per page |
| `pageSizeOptions` | `[10, 25, 50, 100]` | Selectable page sizes in the pagination bar |
| `maxPageSize` | `200` | Hard upper clamp for `pageSize` |
| `maxQueryLength` | `80` | Hard character cap for search input |
| `debounceMs` | `140` | Keystroke debounce interval before querying |
| `atRiskThreshold` | `75` | Attendance % threshold for at-risk flagging |
| `departments` | 8 departments | Populates dropdown filters, PRNG seeding & SVG chart |
| `statuses` | `Present`, `Late`, `Excused`, `Absent` | Populates segmented tabs, validation allowlist & mutations |
| `timings` | `600 / 150 / 250 / 50 ms` | Seed, filter, sort, and DOM render timing budgets |

---

## Measured Performance (`performance.now()`)

Captured with `node --test tests/engine.test.mjs` on **Node.js v22.24.0** over the full **45,000-record** dataset:

| Operation | Measured Time | Config Budget | Utilization | Status |
| --- | ---: | ---: | ---: | --- |
| Seed 45,000 records (`seedRecords`) | **177.14 ms** | 600 ms | 29.5% | Within budget |
| Filter + single-pass aggregate (query + department on 45k) | **8.78 ms** | 150 ms | 5.9% | Within budget |
| Worst-case full sort (all 45,000 records by `name` asc) | **81.28 ms** | 250 ms | 32.5% | Within budget |
| Paginate slice (45,000 records → clamped page 1,800) | **0.03 ms** | — | — | Instant |
| Full automated test suite (18 tests, 6 suites) | **645.95 ms** | — | — | 18 passed / 0 failed |

In the browser, the **Measured Performance** bar updates live after every seed, search, filter, sort, page change, and status mutation, displaying `Seed`, `Validate`, `Filter & Aggregate`, `Sort`, and `DOM Render` against their configured budgets.

---

## Design Notes

- **Precomputed Search & Sort Keys**: Each seeded record stores a single normalized lowercase `_search` string and integer sort indices (`statusOrder`, `lastCheckInOrder`). Filtering scans 45,000 rows without allocating lowercase copies per keystroke, and numeric comparisons avoid `localeCompare()` overhead inside `Array.prototype.sort`.
- **Single-Pass Aggregation**: Summary KPIs, status counts, at-risk totals, and all 8 department averages are calculated in a single `O(N)` pass over the filtered subset with zero extra array allocations.
- **Deterministic Seeding**: A fixed UTC anchor date (`2026-12-23`) and Mulberry32 PRNG guarantee identical datasets across developer machines and CI runners for any given seed.
- **Accessible, Zero-Pill Interface**: Uses flat single-elevation surfaces, tabular numerals (`font-variant-numeric: tabular-nums`), `aria-sort` on sortable headers, keyboard shortcuts (`/` to focus search, `Esc` to close the detail drawer), `prefers-reduced-motion`, and explicit text labels paired with semantic status colors so state is never conveyed by color alone.
- **Pure SVG Charting**: The interactive department attendance bar chart is constructed using `document.createElementNS("http://www.w3.org/2000/svg", ...)` and supports clicking or keyboard-activating any bar to filter the table immediately.

---

## Security Check

### 1. Cross-Site Scripting (XSS) Prevention
- Every dynamic DOM node is built via `document.createElement`, `document.createElementNS`, `document.createTextNode`, `textContent`, `replaceChildren`, and `DocumentFragment`.
- Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or `new Function` calls exist in `src/js/`. This invariant is automatically enforced on every run by both `run.sh` and `tests/engine.test.mjs`.
- `src/js/dom.js` rejects inline `on*` event handler attributes and blocks `javascript:`, `data:`, and `vbscript:` URL schemes in `href`/`src`.
- Progress bar widths are assigned via CSSOM (`element.style.width`) rather than inline `style` attributes, enabling a strict Content Security Policy without `'unsafe-inline'`.

### 2. Input Hygiene & Bounds Enforcement
- Search queries are validated upfront: `null`, `undefined`, non-string values, and blank strings safely normalize to empty queries.
- ASCII C0/C1 control characters (`\u0000–\u001F`, `\u007F–\u009F`) and Unicode bidi override/isolate characters (`\u202A–\u202E`, `\u2066–\u2069`) are stripped before matching, consecutive whitespace is collapsed, and queries are truncated to `maxQueryLength` (`80`).
- Departments, statuses, attendance bands, sort columns, and sort directions are strictly validated against allowlists derived from `config/attendance.config.json`.
- `page` and `pageSize` are coerced and clamped to `[1, totalPages]` and `[1, maxPageSize]`, with `NaN`, `Infinity`, `0`, and negative values handled safely. Both upfront and post-filter clamp states are preserved (`pageClamped`, `pageSizeClamped`).
- CSV export neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`) and escapes RFC 4180 quotes/delimiters.

### 3. Static Server Hardening (`server.mjs`)
- Path resolution enforces an explicit route allowlist (`/`, `/index.html`, `/src/css/`, `/src/js/`, `/config/`) plus canonical `path.resolve` + trailing `path.sep` confinement to prevent path traversal and avoid exposing dotfiles, source scripts, or tests.
- Responses include `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and a strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`).

### 4. Zero-Dependency Supply-Chain Safety
- The entire runtime (`index.html`, `src/css/portal.css`, `src/js/*.js`), test suite (`tests/engine.test.mjs`), standalone server (`server.mjs`), and GitHub Actions workflow (`.github/workflows/ci.yml`) use **zero third-party runtime packages**, **zero CDN scripts/fonts**, and **zero `npm install` steps** in CI.
- This eliminates transitive supply-chain compromise, lockfile drift, and external network failure modes for the portal.

---

## Trade-Offs Report

| Decision | Benefit | Trade-Off & Mitigation |
| --- | --- | --- |
| **Zero external libraries** (no React/D3/Bundler required) | Minimal attack surface, instant boot, zero network dependencies, auditable codebase | Manual DOM state orchestration in `dashboard.js` requires disciplined event cleanup and modular helpers (`dom.js`). |
| **Precomputed `_search` string per record** | Drops 45,000-row substring filtering to ~8.8 ms without per-keystroke allocations | Slightly higher RAM footprint per record (~100–160 bytes extra, ~5–7 MB total for 45k records). Acceptable for modern desktops and mobile devices. |
| **Deterministic in-memory client dataset** | Instant offline interactivity, reproducible CI timing tests, zero backend DB setup | Status edits reset on page reload or reseed. A production deployment would persist mutations via an authenticated REST API with server-side pagination and validation. |
| **ASCII `<` / `>` comparator for string sorting** | Sorting all 45,000 names takes ~81 ms vs ~300–500 ms with `localeCompare()` | Non-ASCII diacritics follow UTF-16 code unit order rather than locale collation rules. Using `Intl.Collator` is a clean upgrade if international names require locale-aware ordering. |
| **Main-thread query execution** | Keeps architecture simple and avoids `structuredClone` serialization overhead on 45k objects | Very large datasets (250k+ rows) or slower mobile CPUs could briefly jank during full-table string sorts; moving the engine to a Web Worker would protect 60 fps input responsiveness. |
| **CSV export capped at 5,000 rows** | Prevents huge synchronous string assembly and browser tab stalls | Users exporting more than 5,000 matching rows should narrow filters or implement chunked streaming downloads. |
| **System font stack (no webfont CDN)** | Zero external requests and strict `style-src 'self'` CSP compliance | Visual font rendering varies slightly by operating system (`Avenir Next` / `Segoe UI` / system sans). |

---

## Automated Tests & CI

`tests/engine.test.mjs` covers 18 automated checks across 6 suites using Node.js's built-in `node:test` runner:
1. Configuration schema loading and invalid-config rejection
2. Input validation (`null`, `undefined`, non-string, blank, oversized, control/bidi chars, XSS payloads, allowlists, seed/status checks)
3. Empty dataset & `null` record array safety
4. CSV formula-injection neutralization and row-cap enforcement
5. 45,000-record deterministic seeding, multi-filter composition, all-column sorting, status mutation recalculation, and `performance.now()` timing budget assertions
6. Static security hygiene scan verifying zero unsafe DOM/eval sinks or external URLs in `src/js/`

`.github/workflows/ci.yml` executes `./run.sh --check-only` automatically on every `push` (and `pull_request`) using Node.js 22 with read-only repository permissions.
