/**
 * Pure ES2022+ configuration loader and strict validator.
 * Zero external dependencies. Works in both browser and Node.js runtimes.
 */

const REQUIRED_TIMING_KEYS = [
  'seedBudgetMs',
  'filterBudgetMs',
  'sortBudgetMs',
  'renderBudgetMs',
];

function isPositiveFiniteInt(value) {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validates and freezes a raw configuration object loaded from config/attendance.config.json.
 * Throws descriptive TypeError/RangeError when invariants fail.
 * @param {unknown} raw
 * @returns {Readonly<object>}
 */
export function validateConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('Configuration must be a plain JSON object.');
  }

  if (!isNonEmptyString(raw.appName)) {
    throw new TypeError('config.appName must be a non-empty string.');
  }
  if (!isPositiveFiniteInt(raw.datasetSize) || raw.datasetSize > 500000) {
    throw new RangeError('config.datasetSize must be an integer between 1 and 500000.');
  }
  if (!isPositiveFiniteInt(raw.defaultSeed)) {
    throw new RangeError('config.defaultSeed must be a positive integer.');
  }
  if (!isPositiveFiniteInt(raw.maxPageSize) || raw.maxPageSize > 1000) {
    throw new RangeError('config.maxPageSize must be an integer between 1 and 1000.');
  }
  if (!isPositiveFiniteInt(raw.defaultPageSize) || raw.defaultPageSize > raw.maxPageSize) {
    throw new RangeError('config.defaultPageSize must be a positive integer <= maxPageSize.');
  }
  if (!Array.isArray(raw.pageSizeOptions) || raw.pageSizeOptions.length === 0) {
    throw new TypeError('config.pageSizeOptions must be a non-empty array of integers.');
  }
  const pageSizeOptions = Object.freeze(
    [...new Set(raw.pageSizeOptions)]
      .filter((n) => isPositiveFiniteInt(n) && n <= raw.maxPageSize)
      .sort((a, b) => a - b),
  );
  if (pageSizeOptions.length === 0) {
    throw new RangeError('config.pageSizeOptions must contain at least one value <= maxPageSize.');
  }
  if (!isPositiveFiniteInt(raw.maxQueryLength) || raw.maxQueryLength > 512) {
    throw new RangeError('config.maxQueryLength must be an integer between 1 and 512.');
  }
  if (!isNonNegativeFiniteNumber(raw.debounceMs) || raw.debounceMs > 5000) {
    throw new RangeError('config.debounceMs must be a number between 0 and 5000.');
  }
  if (
    typeof raw.atRiskThreshold !== 'number' ||
    !Number.isFinite(raw.atRiskThreshold) ||
    raw.atRiskThreshold < 0 ||
    raw.atRiskThreshold > 100
  ) {
    throw new RangeError('config.atRiskThreshold must be a number between 0 and 100.');
  }

  if (!Array.isArray(raw.departments) || raw.departments.length === 0 || !raw.departments.every(isNonEmptyString)) {
    throw new TypeError('config.departments must be a non-empty array of strings.');
  }
  if (!Array.isArray(raw.statuses) || raw.statuses.length === 0 || !raw.statuses.every(isNonEmptyString)) {
    throw new TypeError('config.statuses must be a non-empty array of strings.');
  }
  if (!Array.isArray(raw.sortFields) || raw.sortFields.length === 0 || !raw.sortFields.every(isNonEmptyString)) {
    throw new TypeError('config.sortFields must be a non-empty array of strings.');
  }

  if (!raw.coursesByDepartment || typeof raw.coursesByDepartment !== 'object') {
    throw new TypeError('config.coursesByDepartment must be an object mapping department names to course lists.');
  }
  const coursesByDepartment = {};
  for (const dept of raw.departments) {
    const courses = raw.coursesByDepartment[dept];
    if (!Array.isArray(courses) || courses.length === 0 || !courses.every(isNonEmptyString)) {
      throw new TypeError(`config.coursesByDepartment["${dept}"] must be a non-empty array of strings.`);
    }
    coursesByDepartment[dept] = Object.freeze([...courses]);
  }

  if (!raw.timings || typeof raw.timings !== 'object') {
    throw new TypeError('config.timings must be an object containing timing budget keys.');
  }
  const timings = {};
  for (const key of REQUIRED_TIMING_KEYS) {
    if (!isNonNegativeFiniteNumber(raw.timings[key]) || raw.timings[key] === 0) {
      throw new RangeError(`config.timings.${key} must be a positive finite number.`);
    }
    timings[key] = raw.timings[key];
  }

  return Object.freeze({
    appName: raw.appName.trim(),
    datasetSize: raw.datasetSize,
    defaultSeed: raw.defaultSeed,
    defaultPageSize: raw.defaultPageSize,
    pageSizeOptions,
    maxPageSize: raw.maxPageSize,
    maxQueryLength: raw.maxQueryLength,
    debounceMs: raw.debounceMs,
    atRiskThreshold: raw.atRiskThreshold,
    departments: Object.freeze(raw.departments.map((d) => d.trim())),
    statuses: Object.freeze(raw.statuses.map((s) => s.trim())),
    coursesByDepartment: Object.freeze(coursesByDepartment),
    sortFields: Object.freeze(raw.sortFields.map((f) => f.trim())),
    timings: Object.freeze(timings),
  });
}

/**
 * Fetches and validates config/attendance.config.json in browser environments.
 * @param {string} [configUrl='./config/attendance.config.json']
 * @returns {Promise<Readonly<object>>}
 */
export async function loadConfig(configUrl = './config/attendance.config.json') {
  const response = await fetch(configUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Failed to load configuration (${response.status} ${response.statusText}) from ${configUrl}`);
  }
  const raw = await response.json();
  return validateConfig(raw);
}
