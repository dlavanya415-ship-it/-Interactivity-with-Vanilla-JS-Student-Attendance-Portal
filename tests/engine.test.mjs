/**
 * Automated edge-case, security hygiene, and 45,000-record timing-budget tests.
 * Uses only Node.js built-in modules (zero external dependencies).
 * Run with: node --test tests/engine.test.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { validateConfig } from '../src/js/config.js';
import { AttendanceEngine, runAttendanceQuery, seedRecords, serializeRecordsToCsv } from '../src/js/engine.js';
import {
  clampPagination,
  sanitizeCsvCell,
  sanitizeSearchQuery,
  validateQueryState,
  validateSeed,
  validateStatusValue,
} from '../src/js/validator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const RAW_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/attendance.config.json'), 'utf8'));
const CONFIG = validateConfig(RAW_CONFIG);

describe('Configuration validation', () => {
  it('loads and validates config/attendance.config.json with expected invariants', () => {
    assert.equal(CONFIG.datasetSize, 45000);
    assert.ok(CONFIG.defaultPageSize >= 1 && CONFIG.defaultPageSize <= CONFIG.maxPageSize);
    assert.ok(CONFIG.maxQueryLength > 0);
    assert.ok(CONFIG.debounceMs >= 0);
    assert.ok(CONFIG.departments.length >= 4);
    assert.ok(CONFIG.statuses.length >= 3);
    assert.ok(CONFIG.timings.seedBudgetMs > 0);
    assert.ok(CONFIG.timings.filterBudgetMs > 0);
    assert.ok(CONFIG.timings.sortBudgetMs > 0);
    assert.ok(CONFIG.timings.renderBudgetMs > 0);
    assert.equal(Object.isFrozen(CONFIG), true);
  });

  it('rejects malformed or out-of-range configuration values', () => {
    assert.throws(() => validateConfig(null), TypeError);
    assert.throws(() => validateConfig({ ...RAW_CONFIG, datasetSize: 0 }), RangeError);
    assert.throws(() => validateConfig({ ...RAW_CONFIG, defaultPageSize: RAW_CONFIG.maxPageSize + 1 }), RangeError);
    assert.throws(() => validateConfig({ ...RAW_CONFIG, departments: [] }), TypeError);
    assert.throws(() => validateConfig({ ...RAW_CONFIG, timings: { seedBudgetMs: 100 } }), RangeError);
  });
});

describe('Input validation & sanitization', () => {
  it('handles null, undefined, non-string, and blank queries safely', () => {
    for (const bad of [null, undefined, '', '   \t\n  ', 12345, { a: 1 }, ['foo']]) {
      const res = sanitizeSearchQuery(bad, CONFIG.maxQueryLength);
      assert.equal(res.value, '');
      assert.equal(res.normalized, '');
      assert.deepEqual(res.tokens, []);
    }
  });

  it('strips ASCII control chars and Unicode bidi overrides', () => {
    const dirty = 'Maya\u0000\u0007\u001b[31m\u007f\u202e   Patel\n\tCS';
    const res = sanitizeSearchQuery(dirty, CONFIG.maxQueryLength);
    assert.equal(res.strippedControlChars, true);
    assert.equal(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/.test(res.value), false);
    assert.ok(res.notices.length >= 1);
  });

  it('truncates oversized queries strictly to maxQueryLength', () => {
    const longQuery = 'a'.repeat(CONFIG.maxQueryLength + 120);
    const res = sanitizeSearchQuery(longQuery, CONFIG.maxQueryLength);
    assert.equal(res.truncated, true);
    assert.equal(res.value.length, CONFIG.maxQueryLength);
    assert.ok(res.notices.some((n) => n.includes(String(CONFIG.maxQueryLength))));
  });

  it('clamps out-of-bounds page and pageSize values strictly', () => {
    const neg = clampPagination(-10, -5, 100, CONFIG);
    assert.equal(neg.page, 1);
    assert.equal(neg.pageSize, 1);
    assert.equal(neg.pageClamped, true);
    assert.equal(neg.pageSizeClamped, true);

    const over = clampPagination(99999, CONFIG.maxPageSize + 500, 100, CONFIG);
    assert.equal(over.pageSize, CONFIG.maxPageSize);
    assert.equal(over.page, 1); // 100 items fit on 1 page of size 200
    assert.equal(over.pageClamped, true);
    assert.equal(over.pageSizeClamped, true);

    const nan = clampPagination(Number.NaN, Number.POSITIVE_INFINITY, 100, CONFIG);
    assert.equal(nan.page, 1);
    assert.equal(nan.pageSize, CONFIG.defaultPageSize);
  });

  it('enforces allowlists for department, status, rateBand, and sort fields', () => {
    const state = validateQueryState(
      {
        query: '<script>alert(1)</script>',
        department: 'Unknown Dept',
        status: 'Hacked',
        rateBand: 'bogus',
        sortBy: '__proto__',
        sortDir: 'sideways',
        page: -2,
        pageSize: 9999,
      },
      CONFIG,
      45000,
    );
    assert.equal(state.department, 'All');
    assert.equal(state.status, 'All');
    assert.equal(state.rateBand, 'all');
    assert.equal(state.sortBy, 'id');
    assert.equal(state.sortDir, 'asc');
    assert.equal(state.page, 1);
    assert.equal(state.pageSize, CONFIG.maxPageSize);
    assert.ok(state.notices.length >= 4);
  });

  it('validates status mutations and seed inputs', () => {
    assert.equal(validateStatusValue('Present', CONFIG), 'Present');
    assert.equal(validateStatusValue('Present\u0000', CONFIG), 'Present');
    assert.equal(validateStatusValue('SUPERUSER', CONFIG), null);
    assert.equal(validateStatusValue(null, CONFIG), null);

    assert.equal(validateSeed(-42, CONFIG.defaultSeed), 42);
    assert.equal(validateSeed(0, CONFIG.defaultSeed), CONFIG.defaultSeed);
    assert.equal(validateSeed('invalid', CONFIG.defaultSeed), CONFIG.defaultSeed);
  });
});

describe('Empty dataset edge cases', () => {
  it('returns empty rows, zero aggregates, and clamped page 1/1 for empty datasets', () => {
    const res = runAttendanceQuery([], { query: 'test', page: 5, pageSize: 25 }, CONFIG);
    assert.deepEqual(res.rows, []);
    assert.equal(res.filteredTotal, 0);
    assert.equal(res.datasetTotal, 0);
    assert.equal(res.summary.avgAttendanceRate, 0);
    assert.equal(res.summary.atRiskCount, 0);
    assert.equal(res.pagination.page, 1);
    assert.equal(res.pagination.totalPages, 1);
    assert.equal(res.pagination.startIndex, 0);
    assert.equal(res.pagination.endIndex, 0);
  });

  it('handles null/invalid records argument safely', () => {
    const res = runAttendanceQuery(null, {}, CONFIG);
    assert.equal(res.filteredTotal, 0);
    assert.deepEqual(res.rows, []);
  });
});

describe('CSV export formula-injection neutralization', () => {
  it('prefixes formula-triggering characters and escapes RFC 4180 quotes/commas', () => {
    assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
    assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
    assert.equal(sanitizeCsvCell('-2+3'), "'-2+3");
    assert.equal(sanitizeCsvCell('@HYPERLINK("x")'), `"'@HYPERLINK(""x"")"`);
    assert.equal(sanitizeCsvCell('Normal, Name'), '"Normal, Name"');
  });

  it('serializes records with headers and respects row cap', () => {
    const { records } = seedRecords(CONFIG, 123, 5);
    const csv = serializeRecordsToCsv(records, 3);
    const lines = csv.split('\r\n');
    assert.equal(lines.length, 4); // header + 3 rows
    assert.ok(lines[0].startsWith('Student ID,Name,Email,'));
  });
});

describe('45,000-record deterministic engine & timing budgets', () => {
  const { records, seedMs } = seedRecords(CONFIG, CONFIG.defaultSeed, CONFIG.datasetSize);

  it('seeds exactly 45,000 deterministic records within seedBudgetMs', () => {
    assert.equal(records.length, CONFIG.datasetSize);
    const check = seedRecords(CONFIG, CONFIG.defaultSeed, 200);
    assert.equal(check.records[0].name, records[0].name);
    assert.equal(check.records[0].department, records[0].department);
    assert.equal(check.records[199].idCode, records[199].idCode);

    const diff = seedRecords(CONFIG, CONFIG.defaultSeed + 1, 20);
    assert.notEqual(diff.records[0].attendanceRate === records[0].attendanceRate && diff.records[0].name === records[0].name, true);

    console.info(`  [TIMING] seed(${CONFIG.datasetSize}): ${seedMs.toFixed(2)} ms (budget: ${CONFIG.timings.seedBudgetMs} ms)`);
    assert.ok(
      seedMs <= CONFIG.timings.seedBudgetMs,
      `Seed exceeded budget: ${seedMs.toFixed(2)} ms > ${CONFIG.timings.seedBudgetMs} ms`,
    );
  });

  it('filters and aggregates 45,000 records within filterBudgetMs and sortBudgetMs', () => {
    const res = runAttendanceQuery(
      records,
      {
        query: 'maya',
        department: CONFIG.departments[0],
        status: 'All',
        rateBand: 'all',
        sortBy: 'attendanceRate',
        sortDir: 'desc',
        page: 1,
        pageSize: CONFIG.defaultPageSize,
      },
      CONFIG,
    );
    assert.ok(res.filteredTotal > 0);
    assert.ok(res.rows.every((r) => r.department === CONFIG.departments[0]));
    assert.ok(res.rows.every((r) => r._search.includes('maya')));
    for (let i = 1; i < res.rows.length; i += 1) {
      assert.ok(res.rows[i - 1].attendanceRate >= res.rows[i].attendanceRate);
    }

    // Worst-case full-dataset sort benchmark
    const fullSort = runAttendanceQuery(
      records,
      {
        query: '',
        department: 'All',
        status: 'All',
        rateBand: 'all',
        sortBy: 'name',
        sortDir: 'asc',
        page: 99999, // also verify out-of-bounds clamp on 45k dataset
        pageSize: CONFIG.defaultPageSize,
      },
      CONFIG,
    );
    assert.equal(fullSort.filteredTotal, CONFIG.datasetSize);
    assert.equal(fullSort.pagination.page, Math.ceil(CONFIG.datasetSize / CONFIG.defaultPageSize));
    assert.equal(fullSort.pagination.pageClamped, true);
    for (let i = 1; i < fullSort.rows.length; i += 1) {
      assert.ok(fullSort.rows[i - 1].name <= fullSort.rows[i].name);
    }

    console.info(`  [TIMING] filter(query+dept on 45k): ${res.timings.filterMs.toFixed(2)} ms (budget: ${CONFIG.timings.filterBudgetMs} ms)`);
    console.info(`  [TIMING] sort(all 45k by name asc): ${fullSort.timings.sortMs.toFixed(2)} ms (budget: ${CONFIG.timings.sortBudgetMs} ms)`);
    console.info(`  [TIMING] paginate(45k -> page ${fullSort.pagination.page}): ${fullSort.timings.paginateMs.toFixed(2)} ms`);

    assert.ok(
      res.timings.filterMs <= CONFIG.timings.filterBudgetMs,
      `Filter exceeded budget: ${res.timings.filterMs.toFixed(2)} ms > ${CONFIG.timings.filterBudgetMs} ms`,
    );
    assert.ok(
      fullSort.timings.sortMs <= CONFIG.timings.sortBudgetMs,
      `Sort exceeded budget: ${fullSort.timings.sortMs.toFixed(2)} ms > ${CONFIG.timings.sortBudgetMs} ms`,
    );
  });

  it('handles XSS payloads in search query gracefully without throwing or leaking matches', () => {
    const t0 = performance.now();
    const res = runAttendanceQuery(records, { query: '<script>alert("xss")</script>' }, CONFIG);
    const dt = performance.now() - t0;
    assert.equal(res.filteredTotal, 0);
    assert.deepEqual(res.rows, []);
    assert.ok(dt <= CONFIG.timings.filterBudgetMs);
  });

  it('supports every configured sort column in both directions', () => {
    const subset = records.slice(0, 250);
    for (const field of CONFIG.sortFields) {
      const asc = runAttendanceQuery(subset, { sortBy: field, sortDir: 'asc', pageSize: 200 }, CONFIG);
      const desc = runAttendanceQuery(subset, { sortBy: field, sortDir: 'desc', pageSize: 200 }, CONFIG);
      assert.equal(asc.rows.length, 200);
      assert.equal(desc.rows.length, 200);
    }
  });

  it('updates student status and recalculates aggregates accurately', () => {
    const engine = new AttendanceEngine(CONFIG, records.slice(0, 50).map((r) => ({ ...r })));
    const first = engine.getById(100001);
    const beforeSummary = engine.query({}).summary;
    const targetStatus = first.status === 'Absent' ? 'Present' : 'Absent';

    assert.equal(engine.updateStatus(100001, 'INVALID_STATUS').ok, false);
    const mut = engine.updateStatus(100001, targetStatus);
    assert.equal(mut.ok, true);
    assert.equal(mut.changed, true);
    assert.equal(engine.getById(100001).status, targetStatus);

    const afterSummary = engine.query({}).summary;
    assert.equal(afterSummary.statusCounts[targetStatus], beforeSummary.statusCounts[targetStatus] + 1);
  });
});

describe('Static security hygiene (zero unsafe DOM sinks or external deps)', () => {
  const jsDir = path.join(ROOT, 'src/js');
  const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));

  const FORBIDDEN_PATTERNS = [
    { name: 'innerHTML', regex: /\.innerHTML\s*=/ },
    { name: 'outerHTML', regex: /\.outerHTML\s*=/ },
    { name: 'insertAdjacentHTML', regex: /\.insertAdjacentHTML\s*\(/ },
    { name: 'document.write', regex: /document\.write\s*\(/ },
    { name: 'eval()', regex: /\beval\s*\(/ },
    { name: 'new Function', regex: /new\s+Function\s*\(/ },
    { name: 'external CDN import', regex: /https?:\/\/(?!www\.w3\.org\/2000\/svg)/ },
  ];

  it('confirms src/js modules contain zero unsafe DOM/code sinks or external URLs', () => {
    assert.ok(files.length >= 4);
    for (const file of files) {
      const raw = fs.readFileSync(path.join(jsDir, file), 'utf8');
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      for (const pattern of FORBIDDEN_PATTERNS) {
        assert.equal(
          pattern.regex.test(code),
          false,
          `Forbidden pattern "${pattern.name}" detected in src/js/${file}`,
        );
      }
    }
  });
});
