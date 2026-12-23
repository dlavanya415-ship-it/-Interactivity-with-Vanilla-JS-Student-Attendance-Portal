/**
 * Upfront input validation, sanitization, and bounds clamping module.
 * Zero external dependencies.
 */

// Matches ASCII C0 control chars (0x00-0x1F), DEL (0x7F), C1 controls (0x80-0x9F),
// and Unicode bidi override / isolate characters that can spoof displayed text.
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const COLLAPSE_SPACE_REGEX = /\s+/g;

const VALID_RATE_BANDS = Object.freeze(['all', 'high', 'mid', 'risk']);
const VALID_SORT_DIRS = Object.freeze(['asc', 'desc']);
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Strips control/bidi characters, collapses whitespace, and caps length.
 * Reports exact flags so the UI can give transparent, non-alarmist feedback.
 * @param {unknown} rawQuery
 * @param {number} maxQueryLength
 */
export function sanitizeSearchQuery(rawQuery, maxQueryLength) {
  const limit = Number.isInteger(maxQueryLength) && maxQueryLength > 0 ? maxQueryLength : 80;
  const notices = [];

  if (rawQuery === null || rawQuery === undefined) {
    return { value: '', normalized: '', tokens: [], truncated: false, strippedControlChars: false, notices };
  }

  if (typeof rawQuery !== 'string') {
    notices.push('Non-text search input was ignored.');
    return { value: '', normalized: '', tokens: [], truncated: false, strippedControlChars: false, notices };
  }

  let cleaned = rawQuery;
  const strippedControlChars = CONTROL_CHAR_REGEX.test(cleaned);
  if (strippedControlChars) {
    CONTROL_CHAR_REGEX.lastIndex = 0;
    cleaned = cleaned.replace(CONTROL_CHAR_REGEX, ' ');
    notices.push('Control characters were removed from the search query.');
  }

  cleaned = cleaned.replace(COLLAPSE_SPACE_REGEX, ' ').trim();

  let truncated = false;
  if (cleaned.length > limit) {
    cleaned = cleaned.slice(0, limit).trimEnd();
    truncated = true;
    notices.push(`Search query was trimmed to the ${limit}-character limit.`);
  }

  const normalized = cleaned.toLowerCase();
  const tokens = normalized.length > 0 ? normalized.split(' ').filter(Boolean) : [];

  return { value: cleaned, normalized, tokens, truncated, strippedControlChars, notices };
}

/**
 * Clamps page and pageSize values strictly within safe integer bounds.
 * @param {unknown} rawPage
 * @param {unknown} rawPageSize
 * @param {number} totalItems
 * @param {Readonly<object>} config
 */
export function clampPagination(rawPage, rawPageSize, totalItems, config) {
  const safeTotal = Number.isInteger(totalItems) && totalItems >= 0 ? totalItems : 0;

  let pageSize = Number(rawPageSize);
  let pageSizeClamped = false;
  if (!Number.isFinite(pageSize) || Number.isNaN(pageSize)) {
    pageSize = config.defaultPageSize;
    pageSizeClamped = rawPageSize !== undefined && rawPageSize !== null;
  } else {
    pageSize = Math.trunc(pageSize);
    if (pageSize < 1) {
      pageSize = 1;
      pageSizeClamped = true;
    } else if (pageSize > config.maxPageSize) {
      pageSize = config.maxPageSize;
      pageSizeClamped = true;
    }
  }

  const totalPages = Math.max(1, Math.ceil(safeTotal / pageSize));

  let page = Number(rawPage);
  let pageClamped = false;
  if (!Number.isFinite(page) || Number.isNaN(page)) {
    page = 1;
    pageClamped = rawPage !== undefined && rawPage !== null;
  } else {
    page = Math.trunc(page);
    if (page < 1) {
      page = 1;
      pageClamped = true;
    } else if (page > totalPages) {
      page = totalPages;
      pageClamped = true;
    }
  }

  const startIndex = safeTotal === 0 ? 0 : (page - 1) * pageSize;
  const endIndex = safeTotal === 0 ? 0 : Math.min(startIndex + pageSize, safeTotal);

  return {
    page,
    pageSize,
    totalPages,
    startIndex,
    endIndex,
    pageClamped,
    pageSizeClamped,
  };
}

/**
 * Validates and normalizes an entire query state object upfront before filtering/sorting.
 * @param {unknown} rawState
 * @param {Readonly<object>} config
 * @param {number} [datasetLength=config.datasetSize]
 */
export function validateQueryState(rawState, config, datasetLength = config.datasetSize) {
  const input = rawState && typeof rawState === 'object' ? rawState : {};
  const notices = [];

  const queryInfo = sanitizeSearchQuery(input.query, config.maxQueryLength);
  notices.push(...queryInfo.notices);

  // Department allowlist check
  let department = 'All';
  if (typeof input.department === 'string' && input.department !== 'All' && input.department !== '') {
    const trimmed = input.department.trim();
    if (config.departments.includes(trimmed)) {
      department = trimmed;
    } else {
      notices.push('Unrecognized department filter was reset to All.');
    }
  }

  // Status allowlist check
  let status = 'All';
  if (typeof input.status === 'string' && input.status !== 'All' && input.status !== '') {
    const trimmed = input.status.trim();
    if (config.statuses.includes(trimmed)) {
      status = trimmed;
    } else {
      notices.push('Unrecognized status filter was reset to All.');
    }
  }

  // Rate band allowlist check
  let rateBand = 'all';
  if (typeof input.rateBand === 'string') {
    const lower = input.rateBand.trim().toLowerCase();
    if (VALID_RATE_BANDS.includes(lower)) {
      rateBand = lower;
    } else if (lower.length > 0) {
      notices.push('Unrecognized attendance band filter was reset.');
    }
  }

  // Sort field & direction allowlist check
  let sortBy = config.sortFields.includes('id') ? 'id' : config.sortFields[0];
  if (typeof input.sortBy === 'string' && config.sortFields.includes(input.sortBy.trim())) {
    sortBy = input.sortBy.trim();
  } else if (input.sortBy !== undefined && input.sortBy !== null && input.sortBy !== '') {
    notices.push('Unrecognized sort field was reset to ID.');
  }

  let sortDir = 'asc';
  if (typeof input.sortDir === 'string') {
    const dir = input.sortDir.trim().toLowerCase();
    if (VALID_SORT_DIRS.includes(dir)) {
      sortDir = dir;
    }
  }

  const pagination = clampPagination(input.page, input.pageSize, datasetLength, config);
  if (pagination.pageSizeClamped) {
    notices.push(`Page size was adjusted to stay within 1–${config.maxPageSize}.`);
  }

  return {
    query: queryInfo.value,
    normalizedQuery: queryInfo.normalized,
    queryTokens: queryInfo.tokens,
    truncated: queryInfo.truncated,
    strippedControlChars: queryInfo.strippedControlChars,
    department,
    status,
    rateBand,
    sortBy,
    sortDir,
    page: pagination.page,
    pageSize: pagination.pageSize,
    pageClamped: pagination.pageClamped,
    pageSizeClamped: pagination.pageSizeClamped,
    notices,
  };
}

/**
 * Validates a status mutation request against the configured status allowlist.
 * @param {unknown} rawStatus
 * @param {Readonly<object>} config
 * @returns {string | null}
 */
export function validateStatusValue(rawStatus, config) {
  if (typeof rawStatus !== 'string') {
    return null;
  }
  const cleaned = rawStatus.replace(CONTROL_CHAR_REGEX, '').trim();
  return config.statuses.includes(cleaned) ? cleaned : null;
}

/**
 * Sanitizes a single CSV cell value against formula injection (CSV/Excel DDE attacks)
 * and RFC 4180 quoting rules.
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  str = str.replace(CONTROL_CHAR_REGEX, ' ');
  if (FORMULA_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

/**
 * Validates a positive integer seed value entered by the user.
 * Falls back to the configured defaultSeed when invalid.
 * @param {unknown} rawSeed
 * @param {number} fallbackSeed
 */
export function validateSeed(rawSeed, fallbackSeed) {
  const num = Number(rawSeed);
  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return fallbackSeed >>> 0;
  }
  const intVal = Math.trunc(Math.abs(num));
  return intVal > 0 ? intVal >>> 0 : fallbackSeed >>> 0;
}
