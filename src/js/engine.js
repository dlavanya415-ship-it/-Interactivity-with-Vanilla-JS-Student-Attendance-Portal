/**
 * High-performance Student Attendance Engine.
 * Seeds, validates, filters, sorts, paginates, aggregates, and mutates records
 * with real performance.now() timing measurements.
 * Zero external dependencies.
 */

import { clampPagination, sanitizeCsvCell, validateQueryState, validateStatusValue } from './validator.js';

const FIRST_NAMES = Object.freeze([
  'Aarav', 'Maya', 'Liam', 'Sophia', 'Noah', 'Priya', 'Ethan', 'Zara',
  'Lucas', 'Ananya', 'Mateo', 'Hannah', 'Oliver', 'Nadia', 'Daniel', 'Chloe',
  'Arjun', 'Elena', 'Caleb', 'Mei', 'Rohan', 'Amara', 'Julian', 'Sana',
  'Gabriel', 'Iris', 'Dev', 'Freya', 'Samuel', 'Tessa', 'Kiran', 'Naomi',
  'Isaac', 'Riya', 'Leo', 'Layla', 'Aditya', 'Grace', 'Owen', 'Kavya',
]);

const LAST_NAMES = Object.freeze([
  'Patel', 'Nguyen', 'Smith', 'Garcia', 'Kim', 'Sharma', 'Johnson', 'Ali',
  'Chen', 'Brown', 'Rao', 'Miller', 'Singh', 'Davis', 'Lopez', 'Wilson',
  'Nair', 'Anderson', 'Iyer', 'Thomas', 'Wang', 'Taylor', 'Desai', 'Moore',
  'Khan', 'Martin', 'Reddy', 'Lee', 'Mehta', 'Clark', 'Verma', 'Lewis',
  'Das', 'Walker', 'Bose', 'Hall', 'Joshi', 'Young', 'Gupta', 'Wright',
]);

const ADVISORS = Object.freeze([
  'Dr. R. Subramanian', 'Prof. E. Vance', 'Dr. M. Takahashi', 'Prof. C. Okafor',
  'Dr. S. Lindqvist', 'Prof. A. Kapoor', 'Dr. J. Morales', 'Prof. K. Haddad',
]);

const TERMS = Object.freeze(['Fall 2026', 'Spring 2026']);

// Mulberry32 deterministic PRNG for reproducible 45,000-record datasets.
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Weighted status pick matching realistic university attendance distributions.
function pickWeightedStatus(rngVal, statuses) {
  // Fast path for the canonical 4-status portal configuration
  if (statuses.length === 4) {
    if (rngVal < 0.72) return statuses[0]; // Present
    if (rngVal < 0.84) return statuses[1]; // Late
    if (rngVal < 0.91) return statuses[2]; // Excused
    return statuses[3]; // Absent
  }
  const idx = Math.floor(rngVal * statuses.length);
  return statuses[Math.min(idx, statuses.length - 1)];
}

/**
 * Generates an ISO date string (YYYY-MM-DD) offset backwards from a fixed anchor date
 * so deterministic seeds produce identical records across runs and CI machines.
 */
function buildDateTable(daysBack = 45) {
  const anchorUtc = Date.UTC(2026, 11, 23); // 2026-12-23
  const dates = new Array(daysBack);
  for (let i = 0; i < daysBack; i += 1) {
    const d = new Date(anchorUtc - i * 86400000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    dates[i] = `${y}-${m}-${day}`;
  }
  return dates;
}

const DATE_TABLE = buildDateTable(45);

/**
 * Seeds `count` deterministic student attendance records and returns measured seedMs.
 * Precomputes `_search` lowercase index string and `_dateNum` integer for fast queries/sorting.
 * @param {Readonly<object>} config
 * @param {number} [seed=config.defaultSeed]
 * @param {number} [count=config.datasetSize]
 */
export function seedRecords(config, seed = config.defaultSeed, count = config.datasetSize) {
  const t0 = performance.now();
  const safeCount = Number.isInteger(count) && count >= 0 ? count : config.datasetSize;
  const rng = createRng(seed >>> 0);
  const departments = config.departments;
  const deptLen = departments.length;
  const statuses = config.statuses;
  const statusIndexMap = new Map(statuses.map((s, i) => [s, i]));
  const totalCourses = departments.map((d) => config.coursesByDepartment[d]);
  const records = new Array(safeCount);

  for (let i = 0; i < safeCount; i += 1) {
    const id = 100001 + i;
    const idCode = `STU-${id}`;
    const first = FIRST_NAMES[Math.floor(rng() * FIRST_NAMES.length)];
    const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
    const name = `${first} ${last}`;
    const deptIdx = Math.floor(rng() * deptLen);
    const department = departments[deptIdx];
    const deptCourses = totalCourses[deptIdx];
    const course = deptCourses[Math.floor(rng() * deptCourses.length)];
    const status = pickWeightedStatus(rng(), statuses);
    const sessionsTotal = 32 + Math.floor(rng() * 17); // 32–48 sessions

    // Correlate attendance rate loosely with latest status for realism
    const baseBias =
      status === statuses[0]
        ? 0.78 + rng() * 0.22
        : status === statuses[1]
          ? 0.68 + rng() * 0.24
          : status === statuses[2]
            ? 0.65 + rng() * 0.27
            : 0.42 + rng() * 0.36;
    const sessionsAttended = Math.max(0, Math.min(sessionsTotal, Math.round(sessionsTotal * baseBias)));
    const attendanceRate = Math.round((sessionsAttended / sessionsTotal) * 1000) / 10;

    const dayOffset = Math.floor(rng() * DATE_TABLE.length);
    const lastCheckIn = DATE_TABLE[dayOffset];
    const email = `${first.toLowerCase()}.${last.toLowerCase()}.${id}@campus.edu`;
    const advisor = ADVISORS[Math.floor(rng() * ADVISORS.length)];
    const term = TERMS[i & 1];

    // Precomputed 14-bit recent session bitmask (1=attended, 0=missed) for drawer spark-grid
    const recentMask = Math.floor(rng() * 16384);

    records[i] = {
      id,
      idCode,
      name,
      email,
      department,
      course,
      advisor,
      term,
      status,
      statusOrder: statusIndexMap.get(status) ?? 0,
      sessionsAttended,
      sessionsTotal,
      attendanceRate,
      lastCheckIn,
      lastCheckInOrder: DATE_TABLE.length - dayOffset,
      recentMask,
      // Single normalized haystack avoids allocating lowercase strings per keystroke
      _search: `${idCode} ${name} ${department} ${course} ${status} ${email}`.toLowerCase(),
    };
  }

  const seedMs = roundMs(performance.now() - t0);
  return { records, seedMs };
}

function roundMs(val) {
  return Math.round(val * 100) / 100;
}

/**
 * Computes summary counts and per-department breakdown over a record list.
 * Runs in a single O(N) pass with zero intermediate arrays.
 * @param {Array<object>} records
 * @param {Readonly<object>} config
 */
export function computeSummary(records, config) {
  const statusCounts = {};
  for (const s of config.statuses) {
    statusCounts[s] = 0;
  }

  const deptBuckets = new Map();
  for (const dept of config.departments) {
    deptBuckets.set(dept, { department: dept, count: 0, rateSum: 0, atRisk: 0, avgRate: 0 });
  }

  const total = records.length;
  let rateSum = 0;
  let atRiskCount = 0;

  for (let i = 0; i < total; i += 1) {
    const rec = records[i];
    rateSum += rec.attendanceRate;
    if (rec.attendanceRate < config.atRiskThreshold) {
      atRiskCount += 1;
    }
    if (Object.prototype.hasOwnProperty.call(statusCounts, rec.status)) {
      statusCounts[rec.status] += 1;
    }
    const bucket = deptBuckets.get(rec.department);
    if (bucket) {
      bucket.count += 1;
      bucket.rateSum += rec.attendanceRate;
      if (rec.attendanceRate < config.atRiskThreshold) {
        bucket.atRisk += 1;
      }
    }
  }

  const avgAttendanceRate = total > 0 ? Math.round((rateSum / total) * 10) / 10 : 0;
  const departments = [];
  for (const bucket of deptBuckets.values()) {
    bucket.avgRate = bucket.count > 0 ? Math.round((bucket.rateSum / bucket.count) * 10) / 10 : 0;
    departments.push({
      department: bucket.department,
      count: bucket.count,
      avgRate: bucket.avgRate,
      atRisk: bucket.atRisk,
    });
  }

  return {
    total,
    avgAttendanceRate,
    atRiskCount,
    statusCounts,
    departments,
  };
}

function matchesRateBand(rate, band, atRiskThreshold) {
  if (band === 'all') return true;
  if (band === 'high') return rate >= 90;
  if (band === 'mid') return rate >= atRiskThreshold && rate < 90;
  if (band === 'risk') return rate < atRiskThreshold;
  return true;
}

function matchesTokens(haystack, tokens) {
  for (let t = 0; t < tokens.length; t += 1) {
    if (!haystack.includes(tokens[t])) return false;
  }
  return true;
}

function compareRecords(a, b, sortBy, dirSign) {
  let diff = 0;
  switch (sortBy) {
    case 'id':
      diff = a.id - b.id;
      break;
    case 'attendanceRate':
      diff = a.attendanceRate - b.attendanceRate;
      break;
    case 'sessionsAttended':
      diff = a.sessionsAttended - b.sessionsAttended;
      break;
    case 'status':
      diff = a.statusOrder - b.statusOrder;
      break;
    case 'lastCheckIn':
      diff = a.lastCheckInOrder - b.lastCheckInOrder;
      break;
    case 'name':
      diff = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      break;
    case 'department':
      diff = a.department < b.department ? -1 : a.department > b.department ? 1 : 0;
      break;
    case 'course':
      diff = a.course < b.course ? -1 : a.course > b.course ? 1 : 0;
      break;
    default:
      diff = a.id - b.id;
  }
  if (diff === 0) {
    return (a.id - b.id) * dirSign;
  }
  return diff * dirSign;
}

/**
 * Pure stateless query runner: validates, filters, aggregates, sorts, and paginates records.
 * Returns result slice, summary stats, clamped query state, and exact performance.now() timings.
 * @param {Array<object>} records
 * @param {unknown} rawQueryState
 * @param {Readonly<object>} config
 */
export function runAttendanceQuery(records, rawQueryState, config) {
  const safeRecords = Array.isArray(records) ? records : [];
  const totalStart = performance.now();

  // 1. Validate inputs upfront
  const tVal0 = performance.now();
  const state = validateQueryState(rawQueryState, config, safeRecords.length);
  const validateMs = roundMs(performance.now() - tVal0);

  // 2. Filter records + compute single-pass summary aggregates over matching subset
  const tFilter0 = performance.now();
  const filterByDept = state.department !== 'All';
  const filterByStatus = state.status !== 'All';
  const filterByBand = state.rateBand !== 'all';
  const hasTokens = state.queryTokens.length > 0;
  const noFilters = !filterByDept && !filterByStatus && !filterByBand && !hasTokens;

  const filtered = [];
  if (noFilters) {
    for (let i = 0; i < safeRecords.length; i += 1) {
      filtered.push(safeRecords[i]);
    }
  } else {
    for (let i = 0; i < safeRecords.length; i += 1) {
      const rec = safeRecords[i];
      if (filterByDept && rec.department !== state.department) continue;
      if (filterByStatus && rec.status !== state.status) continue;
      if (filterByBand && !matchesRateBand(rec.attendanceRate, state.rateBand, config.atRiskThreshold)) continue;
      if (hasTokens && !matchesTokens(rec._search, state.queryTokens)) continue;
      filtered.push(rec);
    }
  }
  const summary = computeSummary(filtered, config);
  const filterMs = roundMs(performance.now() - tFilter0);

  // 3. Sort matching records
  const tSort0 = performance.now();
  const dirSign = state.sortDir === 'desc' ? -1 : 1;
  // Records are seeded in strictly ascending id order; skip sort when already ordered by id asc
  const alreadySortedByIdAsc = noFilters && state.sortBy === 'id' && dirSign === 1;
  if (!alreadySortedByIdAsc && filtered.length > 1) {
    if (noFilters && state.sortBy === 'id' && dirSign === -1) {
      filtered.reverse();
    } else {
      filtered.sort((a, b) => compareRecords(a, b, state.sortBy, dirSign));
    }
  }
  const sortMs = roundMs(performance.now() - tSort0);

  // 4. Clamp pagination strictly against filtered.length and slice current page
  const tPage0 = performance.now();
  const rawPagination = clampPagination(state.page, state.pageSize, filtered.length, config);
  const pagination = {
    ...rawPagination,
    pageClamped: rawPagination.pageClamped || state.pageClamped,
    pageSizeClamped: rawPagination.pageSizeClamped || state.pageSizeClamped,
  };
  const rows = filtered.slice(pagination.startIndex, pagination.endIndex);
  const paginateMs = roundMs(performance.now() - tPage0);

  const totalMs = roundMs(performance.now() - totalStart);

  return {
    rows,
    filteredTotal: filtered.length,
    datasetTotal: safeRecords.length,
    filteredRecords: filtered,
    summary,
    state: {
      ...state,
      page: pagination.page,
      pageSize: pagination.pageSize,
    },
    pagination,
    timings: {
      validateMs,
      filterMs,
      sortMs,
      paginateMs,
      totalMs,
    },
  };
}

/**
 * Exports matching records to RFC 4180 CSV with formula-injection neutralization.
 * @param {Array<object>} records
 * @param {number} [maxRows=5000]
 * @returns {string}
 */
export function serializeRecordsToCsv(records, maxRows = 5000) {
  const safeRecords = Array.isArray(records) ? records : [];
  const limit = Math.min(safeRecords.length, Math.max(0, maxRows));
  const header = [
    'Student ID',
    'Name',
    'Email',
    'Department',
    'Course',
    'Status',
    'Attendance Rate (%)',
    'Sessions Attended',
    'Sessions Total',
    'Last Check-In',
  ].join(',');

  const lines = new Array(limit + 1);
  lines[0] = header;
  for (let i = 0; i < limit; i += 1) {
    const r = safeRecords[i];
    lines[i + 1] = [
      sanitizeCsvCell(r.idCode),
      sanitizeCsvCell(r.name),
      sanitizeCsvCell(r.email),
      sanitizeCsvCell(r.department),
      sanitizeCsvCell(r.course),
      sanitizeCsvCell(r.status),
      sanitizeCsvCell(r.attendanceRate.toFixed(1)),
      sanitizeCsvCell(r.sessionsAttended),
      sanitizeCsvCell(r.sessionsTotal),
      sanitizeCsvCell(r.lastCheckIn),
    ].join(',');
  }
  return lines.join('\r\n');
}

/**
 * Stateful attendance store wrapping seedRecords + runAttendanceQuery + safe status mutations.
 */
export class AttendanceEngine {
  /**
   * @param {Readonly<object>} config
   * @param {Array<object>} [initialRecords]
   */
  constructor(config, initialRecords) {
    this.config = config;
    this.statusIndexMap = new Map(config.statuses.map((s, i) => [s, i]));
    this.seed = config.defaultSeed;
    if (Array.isArray(initialRecords)) {
      this.records = initialRecords;
      this.seedMs = 0;
    } else {
      this.records = [];
      this.seedMs = 0;
    }
    this.byId = new Map();
    this._rebuildIndex();
    this.lastTimings = {
      seedMs: this.seedMs,
      validateMs: 0,
      filterMs: 0,
      sortMs: 0,
      paginateMs: 0,
      renderMs: 0,
      totalMs: 0,
    };
  }

  _rebuildIndex() {
    this.byId.clear();
    for (let i = 0; i < this.records.length; i += 1) {
      this.byId.set(this.records[i].id, this.records[i]);
    }
  }

  reseed(seed = this.config.defaultSeed, count = this.config.datasetSize) {
    this.seed = seed >>> 0;
    const { records, seedMs } = seedRecords(this.config, this.seed, count);
    this.records = records;
    this.seedMs = seedMs;
    this._rebuildIndex();
    this.lastTimings.seedMs = seedMs;
    return { count: this.records.length, seedMs, seed: this.seed };
  }

  query(rawQueryState) {
    const result = runAttendanceQuery(this.records, rawQueryState, this.config);
    this.lastTimings = {
      ...this.lastTimings,
      seedMs: this.seedMs,
      ...result.timings,
    };
    return result;
  }

  getById(id) {
    return this.byId.get(Number(id)) ?? null;
  }

  updateStatus(id, rawStatus) {
    const nextStatus = validateStatusValue(rawStatus, this.config);
    if (!nextStatus) {
      return { ok: false, error: 'Status value is not permitted by configuration.' };
    }
    const rec = this.byId.get(Number(id));
    if (!rec) {
      return { ok: false, error: 'Student record not found.' };
    }
    const prevStatus = rec.status;
    if (prevStatus === nextStatus) {
      return { ok: true, record: rec, changed: false };
    }

    rec.status = nextStatus;
    rec.statusOrder = this.statusIndexMap.get(nextStatus) ?? 0;

    // Reflect latest session check-in adjustment in attendance total & recent bitmask
    const wasAttended = prevStatus === this.config.statuses[0] || prevStatus === this.config.statuses[1];
    const nowAttended = nextStatus === this.config.statuses[0] || nextStatus === this.config.statuses[1];
    if (!wasAttended && nowAttended && rec.sessionsAttended < rec.sessionsTotal) {
      rec.sessionsAttended += 1;
      rec.recentMask = (rec.recentMask | 1) & 0x3fff;
    } else if (wasAttended && !nowAttended && rec.sessionsAttended > 0) {
      rec.sessionsAttended -= 1;
      rec.recentMask = (rec.recentMask & ~1) & 0x3fff;
    }
    rec.attendanceRate = Math.round((rec.sessionsAttended / rec.sessionsTotal) * 1000) / 10;
    rec._search = `${rec.idCode} ${rec.name} ${rec.department} ${rec.course} ${rec.status} ${rec.email}`.toLowerCase();

    return { ok: true, record: rec, changed: true };
  }
}
