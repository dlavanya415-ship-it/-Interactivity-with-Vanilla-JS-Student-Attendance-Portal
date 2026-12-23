/**
 * Interactive Student Attendance Portal Dashboard component (Vanilla ES2022+).
 * Zero external libraries. Strictly uses textContent, createElement, createElementNS,
 * and DocumentFragment for XSS-safe DOM updates.
 */

import { el, fragment, replaceSafe, svgEl } from './dom.js';
import { AttendanceEngine, serializeRecordsToCsv } from './engine.js';
import { validateSeed } from './validator.js';

const SORT_COLUMNS = Object.freeze([
  { key: 'id', label: 'ID', cls: 'col-id', right: false },
  { key: 'name', label: 'Student', cls: 'col-name', right: false },
  { key: 'department', label: 'Department / Course', cls: 'col-dept', right: false },
  { key: 'attendanceRate', label: 'Rate', cls: 'col-rate', right: true },
  { key: 'sessionsAttended', label: 'Sessions', cls: 'col-sessions', right: true },
  { key: 'status', label: 'Status', cls: 'col-status', right: false },
  { key: 'lastCheckIn', label: 'Last Check-In', cls: 'col-date', right: true },
]);

const INT_FMT = new Intl.NumberFormat('en-US');

function fmtMs(value) {
  const num = Number(value) || 0;
  return `${num.toFixed(2)} ms`;
}

function fmtPct(value) {
  const num = Number(value) || 0;
  return `${num.toFixed(1)}%`;
}

export class AttendanceDashboard {
  /**
   * @param {HTMLElement} root
   * @param {Readonly<object>} config
   */
  constructor(root, config) {
    this.root = root;
    this.config = config;
    this.engine = new AttendanceEngine(config);

    this.state = {
      query: '',
      department: 'All',
      status: 'All',
      rateBand: 'all',
      sortBy: 'id',
      sortDir: 'asc',
      page: 1,
      pageSize: config.defaultPageSize,
    };

    this.lastResult = null;
    this.selectedRecordId = null;
    this.lastFocusedBeforeDrawer = null;
    this.debounceTimer = null;
    this.refs = {};

    this._onKeyDown = this._handleKeyDown.bind(this);
  }

  mount() {
    this._buildShell();
    document.addEventListener('keydown', this._onKeyDown);

    // Seed initial 45,000-record dataset with measured timing
    this.engine.reseed(this.config.defaultSeed, this.config.datasetSize);
    this.refs.seedInput.value = String(this.config.defaultSeed);
    this._refresh();
  }

  destroy() {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    document.removeEventListener('keydown', this._onKeyDown);
  }

  _buildShell() {
    const skipLink = el('a', { className: 'skip-link', href: '#records-section' }, 'Skip to attendance records');

    // Top bar (Strict 3-zone contract)
    const exportBtn = el(
      'button',
      { type: 'button', className: 'btn btn-primary', id: 'export-csv-btn' },
      'Export CSV',
    );
    exportBtn.addEventListener('click', () => this._handleExportCsv());

    const topbar = el('header', { className: 'topbar' }, [
      el('div', { className: 'topbar-inner' }, [
        el('a', { className: 'brand-mark', href: '#top' }, this.config.appName),
        el('nav', { className: 'topnav', 'aria-label': 'Primary' }, [
          el('a', { className: 'topnav-link', href: '#records-section', 'aria-current': 'page' }, 'Records'),
          el('a', { className: 'topnav-link', href: '#departments-section' }, 'Departments'),
          el('a', { className: 'topnav-link', href: '#performance-section' }, 'Performance'),
          el('a', { className: 'topnav-link', href: '#about-section' }, 'About'),
        ]),
        el('div', { className: 'topbar-actions' }, [exportBtn]),
      ]),
    ]);

    // Workspace header
    const seedInput = el('input', {
      type: 'number',
      min: '1',
      step: '1',
      id: 'seed-input',
      className: 'seed-input',
      'aria-label': 'Deterministic PRNG seed',
    });
    const reseedBtn = el(
      'button',
      { type: 'button', className: 'btn btn-secondary', id: 'reseed-btn' },
      'Reseed Dataset',
    );
    reseedBtn.addEventListener('click', () => this._handleReseed());

    const workspaceHeader = el('div', { className: 'workspace-header' }, [
      el('div', null, [
        el('h1', { className: 'workspace-title' }, 'Student Attendance Portal'),
        el('p', { className: 'workspace-subtitle' }, [
          el('span', { className: 'tabular' }, `${INT_FMT.format(this.config.datasetSize)} records`),
          el('span', { className: 'meta-sep', 'aria-hidden': 'true' }, '·'),
          el('span', null, `${this.config.departments.length} departments`),
          el('span', { className: 'meta-sep', 'aria-hidden': 'true' }, '·'),
          el('span', null, 'Zero external dependencies'),
        ]),
      ]),
      el('div', { className: 'workspace-controls' }, [
        el('div', { className: 'seed-group' }, [
          el('label', { className: 'seed-label', for: 'seed-input' }, 'Seed'),
          seedInput,
        ]),
        reseedBtn,
      ]),
    ]);

    // 4-Column KPI strip
    const kpiNodes = this._buildKpiStrip();

    // Performance budget panel
    const perfNodes = this._buildPerfPanel();

    // Filter toolbar
    const filterNodes = this._buildFilterToolbar();

    // Main data table
    const theadRow = el(
      'tr',
      null,
      SORT_COLUMNS.map((col) => {
        const sortBtn = el(
          'button',
          {
            type: 'button',
            className: col.right ? 'sort-btn is-right' : 'sort-btn',
            dataset: { sortKey: col.key },
          },
          [
            el('span', null, col.label),
            el('span', { className: 'sort-indicator', 'aria-hidden': 'true' }, ''),
          ],
        );
        sortBtn.addEventListener('click', () => this._handleSort(col.key));
        return el('th', { scope: 'col', className: col.cls, 'aria-sort': 'none', dataset: { thKey: col.key } }, [
          sortBtn,
        ]);
      }),
    );

    const tbody = el('tbody', { id: 'attendance-tbody' });
    const table = el('table', { className: 'data-table', 'aria-label': 'Student attendance records' }, [
      el('thead', null, [theadRow]),
      tbody,
    ]);

    const emptyResetBtn = el(
      'button',
      { type: 'button', className: 'btn btn-secondary' },
      'Reset Filters',
    );
    emptyResetBtn.addEventListener('click', () => this._resetFilters());

    const emptyPanel = el('div', { className: 'state-panel', hidden: true, role: 'status' }, [
      el('p', { className: 'state-title' }, 'No attendance records match the current filters'),
      el('p', { className: 'state-desc' }, 'Try broadening your search terms or clearing department, status, and attendance band filters.'),
      emptyResetBtn,
    ]);

    // Pagination bar
    const paginationNodes = this._buildPaginationBar();

    const tableFrame = el('div', { className: 'table-frame' }, [
      el('div', { className: 'table-scroll' }, [table]),
      emptyPanel,
      paginationNodes.bar,
    ]);

    const tableSection = el('section', { className: 'table-section', id: 'records-section', 'aria-label': 'Attendance records table' }, [
      filterNodes.panel,
      tableFrame,
    ]);

    // Right rail: Department bar chart + Status breakdown
    const deptSvg = svgEl('svg', {
      className: 'dept-chart-svg',
      viewBox: '0 0 280 280',
      role: 'img',
      'aria-label': 'Average attendance rate by department',
    });

    const statusList = el('ul', { className: 'breakdown-list', 'aria-label': 'Status breakdown' });

    const sideRail = el('aside', { className: 'side-rail', id: 'departments-section' }, [
      el('div', { className: 'rail-card' }, [
        el('h2', { className: 'rail-title' }, 'Department Attendance'),
        el('p', { className: 'rail-caption' }, 'Average rate for matching records. Click a bar to filter.'),
        deptSvg,
      ]),
      el('div', { className: 'rail-card' }, [
        el('h2', { className: 'rail-title' }, 'Status Distribution'),
        el('p', { className: 'rail-caption' }, 'Counts across the active filtered subset.'),
        statusList,
      ]),
    ]);

    const contentSplit = el('div', { className: 'content-split' }, [tableSection, sideRail]);

    // About / architecture note section
    const aboutSection = el('section', { className: 'about-section', id: 'about-section', 'aria-label': 'Engineering notes' }, [
      el('div', { className: 'about-col' }, [
        el('h3', null, 'Config-Driven Runtime'),
        el('p', null, `Dataset size (${INT_FMT.format(this.config.datasetSize)}), page bounds (max ${this.config.maxPageSize}), query cap (${this.config.maxQueryLength} chars), debounce (${this.config.debounceMs} ms), and timing budgets are loaded from config/attendance.config.json.`),
      ]),
      el('div', { className: 'about-col' }, [
        el('h3', null, 'Input Hygiene & Safe DOM'),
        el('p', null, 'All queries strip control and bidi override characters, collapse whitespace, and clamp pagination. Every dynamic node renders via textContent, createElementNS, and DocumentFragment with zero innerHTML.'),
      ]),
      el('div', { className: 'about-col' }, [
        el('h3', null, 'Measured Client Speed'),
        el('p', null, 'Records include a precomputed lowercase search index string and integer sort keys so 45,000-row filtering, sorting, and single-pass aggregation stay responsive without frameworks.'),
      ]),
    ]);

    const main = el('main', { className: 'page-shell', id: 'top' }, [
      workspaceHeader,
      kpiNodes.grid,
      perfNodes.panel,
      contentSplit,
      aboutSection,
    ]);

    const footer = el('footer', { className: 'portal-footer' }, [
      el('span', null, 'Attendance Ledger · Pure HTML5, CSS3 & ES2022+ JavaScript'),
      el('span', null, 'Press / to search · Esc to close detail drawer'),
    ]);

    // Slide-over drawer
    const drawerNodes = this._buildDrawer();

    // Live announcer for screen readers
    const liveRegion = el('div', { className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });

    replaceSafe(
      this.root,
      skipLink,
      topbar,
      main,
      footer,
      drawerNodes.backdrop,
      drawerNodes.drawer,
      liveRegion,
    );

    this.refs = {
      seedInput,
      kpi: kpiNodes.refs,
      perf: perfNodes.refs,
      searchInput: filterNodes.searchInput,
      searchCount: filterNodes.searchCount,
      searchClear: filterNodes.searchClear,
      deptSelect: filterNodes.deptSelect,
      rateSelect: filterNodes.rateSelect,
      statusButtons: filterNodes.statusButtons,
      resetBtn: filterNodes.resetBtn,
      validationBanner: filterNodes.validationBanner,
      validationText: filterNodes.validationText,
      theadRow,
      tbody,
      emptyPanel,
      pagination: paginationNodes.refs,
      deptSvg,
      statusList,
      drawer: drawerNodes,
      liveRegion,
      exportBtn,
    };
  }

  _buildKpiStrip() {
    const matchingVal = el('div', { className: 'kpi-value tabular' }, '0');
    const matchingFoot = el('div', { className: 'kpi-foot tabular' }, '—');
    const avgVal = el('div', { className: 'kpi-value tabular' }, '0.0%');
    const avgFoot = el('div', { className: 'kpi-foot tabular' }, '—');
    const riskVal = el('div', { className: 'kpi-value tabular' }, '0');
    const riskFoot = el('div', { className: 'kpi-foot tabular' }, '—');
    const absentVal = el('div', { className: 'kpi-value tabular' }, '0');
    const absentFoot = el('div', { className: 'kpi-foot tabular' }, '—');

    const grid = el('section', { className: 'kpi-grid', 'aria-label': 'Attendance summary metrics' }, [
      el('div', { className: 'kpi-cell' }, [
        el('div', { className: 'kpi-label' }, 'Matching Records'),
        matchingVal,
        matchingFoot,
      ]),
      el('div', { className: 'kpi-cell' }, [
        el('div', { className: 'kpi-label' }, 'Average Attendance'),
        avgVal,
        avgFoot,
      ]),
      el('div', { className: 'kpi-cell' }, [
        el('div', { className: 'kpi-label' }, `At-Risk (< ${this.config.atRiskThreshold}%)`),
        riskVal,
        riskFoot,
      ]),
      el('div', { className: 'kpi-cell' }, [
        el('div', { className: 'kpi-label' }, 'Absent Latest Check-In'),
        absentVal,
        absentFoot,
      ]),
    ]);

    return {
      grid,
      refs: { matchingVal, matchingFoot, avgVal, avgFoot, riskVal, riskFoot, absentVal, absentFoot },
    };
  }

  _buildPerfPanel() {
    const summaryEl = el('span', { className: 'perf-summary' }, 'Measuring...');
    const defs = [
      { key: 'seed', label: 'Seed', budget: this.config.timings.seedBudgetMs },
      { key: 'validate', label: 'Validate', budget: 10 },
      { key: 'filter', label: 'Filter & Aggregate', budget: this.config.timings.filterBudgetMs },
      { key: 'sort', label: 'Sort', budget: this.config.timings.sortBudgetMs },
      { key: 'render', label: 'DOM Render', budget: this.config.timings.renderBudgetMs },
    ];

    const refs = { summaryEl, metrics: {} };
    const cells = defs.map((d) => {
      const valNode = el('span', { className: 'perf-metric-val' }, '0.00 ms');
      const fillNode = el('div', { className: 'perf-fill' });
      const subNode = el('div', { className: 'perf-metric-sub' }, `Budget: ${d.budget} ms`);
      const cell = el('div', { className: 'perf-metric' }, [
        el('div', { className: 'perf-metric-top' }, [
          el('span', { className: 'perf-metric-name' }, d.label),
          valNode,
        ]),
        el('div', { className: 'perf-track' }, [fillNode]),
        subNode,
      ]);
      refs.metrics[d.key] = { cell, valNode, fillNode, subNode, budget: d.budget };
      return cell;
    });

    const panel = el('section', { className: 'perf-panel', id: 'performance-section', 'aria-label': 'Performance timings' }, [
      el('div', { className: 'perf-header' }, [
        el('h2', { className: 'perf-title' }, 'Measured Performance (performance.now())'),
        summaryEl,
      ]),
      el('div', { className: 'perf-grid' }, cells),
    ]);

    return { panel, refs };
  }

  _buildFilterToolbar() {
    const searchInput = el('input', {
      type: 'search',
      id: 'attendance-search',
      className: 'search-input',
      placeholder: 'Search by ID, student name, department, course, or email',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Search attendance records',
    });
    const searchCount = el('span', { className: 'search-count' }, `0/${this.config.maxQueryLength}`);
    const searchClear = el('button', {
      type: 'button',
      className: 'search-clear',
      'aria-label': 'Clear search query',
      hidden: true,
    }, '×');

    searchInput.addEventListener('input', (e) => {
      const val = e.target.value;
      this.refs.searchCount.textContent = `${val.length}/${this.config.maxQueryLength}`;
      this.refs.searchClear.hidden = val.length === 0;
      if (this.debounceTimer !== null) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        this.state.query = val;
        this.state.page = 1;
        this._refresh();
      }, this.config.debounceMs);
    });

    searchClear.addEventListener('click', () => {
      if (this.debounceTimer !== null) {
        clearTimeout(this.debounceTimer);
      }
      searchInput.value = '';
      searchCount.textContent = `0/${this.config.maxQueryLength}`;
      searchClear.hidden = true;
      this.state.query = '';
      this.state.page = 1;
      this._refresh();
      searchInput.focus();
    });

    // Department dropdown populated strictly from config
    const deptSelect = el(
      'select',
      { id: 'dept-filter', className: 'select-field', 'aria-label': 'Filter by department' },
      [
        el('option', { value: 'All' }, 'All departments'),
        ...this.config.departments.map((d) => el('option', { value: d }, d)),
      ],
    );
    deptSelect.addEventListener('change', (e) => {
      this.state.department = e.target.value;
      this.state.page = 1;
      this._refresh();
    });

    // Attendance band dropdown
    const rateSelect = el(
      'select',
      { id: 'rate-filter', className: 'select-field', 'aria-label': 'Filter by attendance rate' },
      [
        el('option', { value: 'all' }, 'All attendance rates'),
        el('option', { value: 'high' }, '90% and above'),
        el('option', { value: 'mid' }, `${this.config.atRiskThreshold}% – 89.9%`),
        el('option', { value: 'risk' }, `Below ${this.config.atRiskThreshold}% (At-Risk)`),
      ],
    );
    rateSelect.addEventListener('change', (e) => {
      this.state.rateBand = e.target.value;
      this.state.page = 1;
      this._refresh();
    });

    // Segmented status tabs (interactive filter buttons)
    const statusChoices = ['All', ...this.config.statuses];
    const statusButtons = statusChoices.map((statusName) => {
      const btn = el(
        'button',
        {
          type: 'button',
          className: statusName === 'All' ? 'seg-btn is-active' : 'seg-btn',
          'aria-pressed': statusName === 'All' ? 'true' : 'false',
          dataset: { statusFilter: statusName },
        },
        statusName,
      );
      btn.addEventListener('click', () => {
        this.state.status = statusName;
        this.state.page = 1;
        this._refresh();
      });
      return btn;
    });

    const resetBtn = el(
      'button',
      { type: 'button', className: 'btn btn-ghost btn-sm', disabled: true },
      'Reset Filters',
    );
    resetBtn.addEventListener('click', () => this._resetFilters());

    const validationText = el('span', null, '');
    const validationDismiss = el('button', { type: 'button', className: 'btn btn-ghost btn-sm' }, 'Dismiss');
    const validationBanner = el('div', { className: 'validation-banner', role: 'status', hidden: true }, [
      validationText,
      validationDismiss,
    ]);
    validationDismiss.addEventListener('click', () => {
      validationBanner.hidden = true;
    });

    const panel = el('div', { className: 'filter-panel' }, [
      el('div', { className: 'filter-row' }, [
        el('div', { className: 'search-wrap' }, [
          searchInput,
          el('div', { className: 'search-meta' }, [searchCount, searchClear]),
        ]),
        deptSelect,
        rateSelect,
      ]),
      el('div', { className: 'filter-row' }, [
        el('div', { className: 'segmented-group', role: 'group', 'aria-label': 'Filter by status' }, statusButtons),
        resetBtn,
      ]),
      validationBanner,
    ]);

    return {
      panel,
      searchInput,
      searchCount,
      searchClear,
      deptSelect,
      rateSelect,
      statusButtons,
      resetBtn,
      validationBanner,
      validationText,
    };
  }

  _buildPaginationBar() {
    const info = el('div', { className: 'pagination-info tabular' }, 'Showing 0 records');

    const pageSizeSelect = el(
      'select',
      { id: 'page-size-select', className: 'select-compact', 'aria-label': 'Rows per page' },
      this.config.pageSizeOptions.map((n) => el('option', { value: String(n), selected: n === this.state.pageSize }, String(n))),
    );
    pageSizeSelect.addEventListener('change', (e) => {
      this.state.pageSize = Number(e.target.value);
      this.state.page = 1;
      this._refresh();
    });

    const prevBtn = el('button', { type: 'button', className: 'btn btn-secondary btn-sm' }, 'Previous');
    prevBtn.addEventListener('click', () => {
      if (this.state.page > 1) {
        this.state.page -= 1;
        this._refresh();
      }
    });

    const nextBtn = el('button', { type: 'button', className: 'btn btn-secondary btn-sm' }, 'Next');
    nextBtn.addEventListener('click', () => {
      if (this.lastResult && this.state.page < this.lastResult.pagination.totalPages) {
        this.state.page += 1;
        this._refresh();
      }
    });

    const jumpInput = el('input', {
      type: 'number',
      min: '1',
      step: '1',
      id: 'page-jump-input',
      className: 'page-jump-input',
      'aria-label': 'Jump to page number',
    });
    const jumpTotal = el('span', { className: 'tabular' }, 'of 1');
    const jumpForm = el('form', { className: 'page-jump-form' }, [
      el('label', { for: 'page-jump-input' }, 'Page'),
      jumpInput,
      jumpTotal,
    ]);
    jumpForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.state.page = Number(jumpInput.value);
      this._refresh();
    });

    const bar = el('div', { className: 'pagination-bar' }, [
      info,
      el('div', { className: 'pagination-controls' }, [
        el('div', { className: 'page-size-wrap' }, [
          el('label', { for: 'page-size-select' }, 'Rows'),
          pageSizeSelect,
        ]),
        jumpForm,
        prevBtn,
        nextBtn,
      ]),
    ]);

    return { bar, refs: { info, pageSizeSelect, prevBtn, nextBtn, jumpInput, jumpTotal } };
  }

  _buildDrawer() {
    const backdrop = el('div', { className: 'drawer-backdrop', 'aria-hidden': 'true' });
    backdrop.addEventListener('click', () => this._closeDrawer());

    const idEl = el('div', { className: 'drawer-id' }, '');
    const nameEl = el('h2', { className: 'drawer-name', id: 'drawer-title' }, '');
    const closeBtn = el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close student details' }, 'Close');
    closeBtn.addEventListener('click', () => this._closeDrawer());

    const detailsList = el('dl', { className: 'detail-list' });
    const sparkGrid = el('div', { className: 'spark-grid', 'aria-label': 'Recent 14 session attendance' });
    const statusGrid = el('div', { className: 'status-action-grid', role: 'group', 'aria-label': 'Update attendance status' });
    const feedback = el('div', { className: 'drawer-feedback', role: 'status' }, '');

    const drawer = el(
      'aside',
      {
        className: 'drawer',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'drawer-title',
        'aria-hidden': 'true',
      },
      [
        el('div', { className: 'drawer-head' }, [
          el('div', null, [idEl, nameEl]),
          closeBtn,
        ]),
        el('div', { className: 'drawer-body' }, [
          detailsList,
          el('div', null, [
            el('h3', { className: 'drawer-block-title' }, 'Recent 14 Sessions'),
            sparkGrid,
          ]),
          el('div', null, [
            el('h3', { className: 'drawer-block-title' }, 'Update Latest Status'),
            statusGrid,
            feedback,
          ]),
        ]),
      ],
    );

    return { backdrop, drawer, idEl, nameEl, closeBtn, detailsList, sparkGrid, statusGrid, feedback };
  }

  _handleSort(columnKey) {
    if (this.state.sortBy === columnKey) {
      this.state.sortDir = this.state.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.state.sortBy = columnKey;
      this.state.sortDir = columnKey === 'attendanceRate' || columnKey === 'sessionsAttended' || columnKey === 'lastCheckIn' ? 'desc' : 'asc';
    }
    this.state.page = 1;
    this._refresh();
  }

  _handleReseed() {
    const nextSeed = validateSeed(this.refs.seedInput.value, this.config.defaultSeed);
    this.refs.seedInput.value = String(nextSeed);
    this.engine.reseed(nextSeed, this.config.datasetSize);
    this.state.page = 1;
    this._closeDrawer();
    this._refresh();
    this.refs.liveRegion.textContent = `Dataset reseeded with seed ${nextSeed} (${INT_FMT.format(this.config.datasetSize)} records in ${fmtMs(this.engine.seedMs)}).`;
  }

  _resetFilters() {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.state.query = '';
    this.state.department = 'All';
    this.state.status = 'All';
    this.state.rateBand = 'all';
    this.state.page = 1;
    this.refs.searchInput.value = '';
    this.refs.searchCount.textContent = `0/${this.config.maxQueryLength}`;
    this.refs.searchClear.hidden = true;
    this._refresh();
  }

  _handleExportCsv() {
    if (!this.lastResult || this.lastResult.filteredRecords.length === 0) return;
    const csv = serializeRecordsToCsv(this.lastResult.filteredRecords, 5000);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `attendance-export-${this.engine.seed}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const exportedCount = Math.min(this.lastResult.filteredRecords.length, 5000);
    this.refs.liveRegion.textContent = `Exported ${INT_FMT.format(exportedCount)} records to CSV.`;
  }

  _handleKeyDown(e) {
    if (e.key === 'Escape' && this.selectedRecordId !== null) {
      e.preventDefault();
      this._closeDrawer();
      return;
    }
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      this.refs.searchInput.focus();
    }
  }

  _refresh() {
    const result = this.engine.query(this.state);
    this.lastResult = result;

    // Sync normalized/clamped state back into dashboard state
    this.state.page = result.state.page;
    this.state.pageSize = result.state.pageSize;
    this.state.department = result.state.department;
    this.state.status = result.state.status;
    this.state.rateBand = result.state.rateBand;
    this.state.sortBy = result.state.sortBy;
    this.state.sortDir = result.state.sortDir;

    // Measure actual DOM render time with performance.now()
    const renderStart = performance.now();
    this._renderValidationNotices(result.state.notices);
    this._renderControlsState(result.state);
    this._renderKpis(result.summary, result.datasetTotal);
    this._renderTable(result.rows);
    this._renderPagination(result.pagination, result.filteredTotal);
    this._renderDepartmentChart(result.summary.departments, result.state.department);
    this._renderStatusBreakdown(result.summary);
    const renderMs = Math.round((performance.now() - renderStart) * 100) / 100;

    this.engine.lastTimings.renderMs = renderMs;
    this._renderPerformance({
      seed: this.engine.seedMs,
      validate: result.timings.validateMs,
      filter: result.timings.filterMs,
      sort: result.timings.sortMs,
      render: renderMs,
      total: Math.round((result.timings.totalMs + renderMs) * 100) / 100,
    });

    if (this.selectedRecordId !== null) {
      const rec = this.engine.getById(this.selectedRecordId);
      if (rec) this._populateDrawer(rec, false);
    }

    this.refs.exportBtn.disabled = result.filteredTotal === 0;
  }

  _renderValidationNotices(notices) {
    if (!notices || notices.length === 0) {
      this.refs.validationBanner.hidden = true;
      this.refs.validationText.textContent = '';
      return;
    }
    this.refs.validationText.textContent = notices.join(' ');
    this.refs.validationBanner.hidden = false;
  }

  _renderControlsState(state) {
    this.refs.deptSelect.value = state.department;
    this.refs.rateSelect.value = state.rateBand;

    const currentLen = this.refs.searchInput.value.length;
    this.refs.searchCount.textContent = `${currentLen}/${this.config.maxQueryLength}`;
    this.refs.searchClear.hidden = currentLen === 0;

    for (const btn of this.refs.statusButtons) {
      const active = btn.dataset.statusFilter === state.status;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const hasFilters =
      state.normalizedQuery.length > 0 ||
      state.department !== 'All' ||
      state.status !== 'All' ||
      state.rateBand !== 'all';
    this.refs.resetBtn.disabled = !hasFilters;

    // Update header sort indicators & aria-sort
    const ths = this.refs.theadRow.querySelectorAll('th[data-th-key]');
    for (const th of ths) {
      const key = th.dataset.thKey;
      const isSorted = key === state.sortBy;
      th.setAttribute('aria-sort', isSorted ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
      const btn = th.querySelector('button');
      if (btn) {
        btn.dataset.active = isSorted ? 'true' : 'false';
        const indicator = btn.querySelector('.sort-indicator');
        if (indicator) {
          indicator.textContent = isSorted ? (state.sortDir === 'asc' ? '▲' : '▼') : '';
        }
      }
    }
  }

  _renderKpis(summary, datasetTotal) {
    const share = datasetTotal > 0 ? (summary.total / datasetTotal) * 100 : 0;
    this.refs.kpi.matchingVal.textContent = INT_FMT.format(summary.total);
    this.refs.kpi.matchingFoot.textContent = `${fmtPct(share)} of ${INT_FMT.format(datasetTotal)} total`;

    this.refs.kpi.avgVal.textContent = fmtPct(summary.avgAttendanceRate);
    const delta = summary.avgAttendanceRate - 85;
    this.refs.kpi.avgFoot.textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} pts vs 85.0% target`;

    const riskShare = summary.total > 0 ? (summary.atRiskCount / summary.total) * 100 : 0;
    this.refs.kpi.riskVal.textContent = INT_FMT.format(summary.atRiskCount);
    this.refs.kpi.riskFoot.textContent = `${fmtPct(riskShare)} of matching students`;

    const absentKey = this.config.statuses[3] ?? 'Absent';
    const presentKey = this.config.statuses[0] ?? 'Present';
    const lateKey = this.config.statuses[1] ?? 'Late';
    const absentCount = summary.statusCounts[absentKey] ?? 0;
    const presentCount = summary.statusCounts[presentKey] ?? 0;
    const lateCount = summary.statusCounts[lateKey] ?? 0;
    this.refs.kpi.absentVal.textContent = INT_FMT.format(absentCount);
    this.refs.kpi.absentFoot.textContent = `${INT_FMT.format(presentCount)} present · ${INT_FMT.format(lateCount)} late`;
  }

  _renderPerformance(timings) {
    let overCount = 0;
    for (const [key, ref] of Object.entries(this.refs.perf.metrics)) {
      const val = timings[key] ?? 0;
      const ratio = ref.budget > 0 ? val / ref.budget : 0;
      const clampedScale = Math.min(1, Math.max(0.02, ratio));
      ref.valNode.textContent = fmtMs(val);
      ref.fillNode.style.transform = `scaleX(${clampedScale})`;
      ref.cell.classList.toggle('is-warn', ratio >= 0.8 && ratio <= 1);
      ref.cell.classList.toggle('is-over', ratio > 1);
      const statusText = ratio > 1 ? 'Over budget' : ratio >= 0.8 ? 'Near budget' : 'Within budget';
      ref.subNode.textContent = `${ref.budget} ms budget · ${statusText}`;
      if (ratio > 1) overCount += 1;
    }

    const totalText = `Cycle total: ${fmtMs(timings.total)}`;
    this.refs.perf.summaryEl.textContent =
      overCount === 0
        ? `${totalText} · All timing budgets met`
        : `${totalText} · ${overCount} budget exceeded`;
  }

  _renderTable(rows) {
    if (rows.length === 0) {
      replaceSafe(this.refs.tbody);
      this.refs.emptyPanel.hidden = false;
      return;
    }

    this.refs.emptyPanel.hidden = true;
    const rowNodes = rows.map((rec) => {
      const rateClass =
        rec.attendanceRate < this.config.atRiskThreshold
          ? 'is-risk'
          : rec.attendanceRate < 90
            ? 'is-mid'
            : 'is-high';

      const rateBarFill = el('div', { className: `rate-bar-fill ${rateClass}` });
      rateBarFill.style.width = `${Math.min(100, Math.max(0, rec.attendanceRate))}%`;
      const rateBar = el('div', { className: 'rate-bar-track', 'aria-hidden': 'true' }, [rateBarFill]);

      const tr = el(
        'tr',
        {
          className: rec.id === this.selectedRecordId ? 'is-selected' : '',
          tabIndex: '0',
          dataset: { recordId: String(rec.id) },
          'aria-label': `Inspect ${rec.name}, ${rec.idCode}`,
        },
        [
          el('td', { className: 'cell-id' }, rec.idCode),
          el('td', null, [el('span', { className: 'cell-student-name' }, rec.name)]),
          el('td', null, [
            el('span', { className: 'cell-dept-main' }, rec.department),
            el('span', { className: 'cell-dept-course' }, rec.course),
          ]),
          el('td', { className: 'cell-rate' }, [
            el('div', { className: 'rate-inline' }, [
              rateBar,
              el('span', null, fmtPct(rec.attendanceRate)),
            ]),
          ]),
          el('td', { className: 'cell-sessions' }, `${rec.sessionsAttended}/${rec.sessionsTotal}`),
          el('td', null, [
            el('span', { className: 'status-label', dataset: { status: rec.status } }, rec.status),
          ]),
          el('td', { className: 'cell-date' }, rec.lastCheckIn),
        ],
      );

      tr.addEventListener('click', () => this._openDrawer(rec.id));
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this._openDrawer(rec.id);
        }
      });

      return tr;
    });

    this.refs.tbody.replaceChildren(fragment(rowNodes));
  }

  _renderPagination(pagination, filteredTotal) {
    const startDisplay = filteredTotal === 0 ? 0 : pagination.startIndex + 1;
    this.refs.pagination.info.textContent = `Showing ${INT_FMT.format(startDisplay)}–${INT_FMT.format(pagination.endIndex)} of ${INT_FMT.format(filteredTotal)}`;
    this.refs.pagination.jumpInput.value = String(pagination.page);
    this.refs.pagination.jumpInput.max = String(pagination.totalPages);
    this.refs.pagination.jumpTotal.textContent = `of ${INT_FMT.format(pagination.totalPages)}`;
    this.refs.pagination.prevBtn.disabled = pagination.page <= 1;
    this.refs.pagination.nextBtn.disabled = pagination.page >= pagination.totalPages;
    if (this.config.pageSizeOptions.includes(pagination.pageSize)) {
      this.refs.pagination.pageSizeSelect.value = String(pagination.pageSize);
    }
  }

  _renderDepartmentChart(departments, activeDept) {
    const rowHeight = 36;
    const height = Math.max(120, departments.length * rowHeight + 8);
    this.refs.deptSvg.setAttribute('viewBox', `0 0 280 ${height}`);

    const nodes = departments.map((dept, index) => {
      const y = index * rowHeight + 4;
      const isActive = activeDept === dept.department;
      const isDimmed = activeDept !== 'All' && !isActive;
      const barWidth = Math.max(0, Math.min(280, (dept.avgRate / 100) * 280));

      const rectClass = isActive
        ? 'dept-bar-rect is-active'
        : isDimmed
          ? 'dept-bar-rect is-dimmed'
          : 'dept-bar-rect';

      const g = svgEl('g', {
        className: 'dept-bar-row',
        role: 'button',
        tabIndex: '0',
        'aria-label': `${dept.department}: ${fmtPct(dept.avgRate)} average across ${INT_FMT.format(dept.count)} students`,
        transform: `translate(0, ${y})`,
      }, [
        svgEl('text', {
          x: '0',
          y: '12',
          className: isActive ? 'dept-bar-label is-active' : 'dept-bar-label',
        }, dept.department),
        svgEl('text', {
          x: '280',
          y: '12',
          'text-anchor': 'end',
          className: 'dept-bar-meta',
        }, `${fmtPct(dept.avgRate)} (${INT_FMT.format(dept.count)})`),
        svgEl('rect', {
          x: '0',
          y: '18',
          width: '280',
          height: '8',
          rx: '2',
          className: 'dept-bar-bg',
        }),
        svgEl('rect', {
          x: '0',
          y: '18',
          width: String(barWidth),
          height: '8',
          rx: '2',
          className: rectClass,
        }),
      ]);

      const toggleDept = () => {
        this.state.department = isActive ? 'All' : dept.department;
        this.state.page = 1;
        this._refresh();
      };
      g.addEventListener('click', toggleDept);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleDept();
        }
      });

      return g;
    });

    this.refs.deptSvg.replaceChildren(fragment(nodes));
  }

  _renderStatusBreakdown(summary) {
    const items = this.config.statuses.map((statusName) => {
      const count = summary.statusCounts[statusName] ?? 0;
      const pct = summary.total > 0 ? (count / summary.total) * 100 : 0;
      return el('li', { className: 'breakdown-item' }, [
        el('span', { className: 'status-label', dataset: { status: statusName } }, statusName),
        el('span', { className: 'breakdown-right' }, [
          el('span', null, INT_FMT.format(count)),
          el('span', { className: 'breakdown-share' }, fmtPct(pct)),
        ]),
      ]);
    });
    this.refs.statusList.replaceChildren(fragment(items));
  }

  _openDrawer(recordId) {
    const rec = this.engine.getById(recordId);
    if (!rec) return;
    if (this.selectedRecordId === null) {
      this.lastFocusedBeforeDrawer = document.activeElement;
    }
    this.selectedRecordId = rec.id;
    this._populateDrawer(rec, true);

    this.refs.drawer.backdrop.classList.add('is-open');
    this.refs.drawer.backdrop.setAttribute('aria-hidden', 'false');
    this.refs.drawer.drawer.classList.add('is-open');
    this.refs.drawer.drawer.setAttribute('aria-hidden', 'false');

    // Highlight active row without re-running full 45k query
    const rows = this.refs.tbody.querySelectorAll('tr');
    for (const tr of rows) {
      tr.classList.toggle('is-selected', Number(tr.dataset.recordId) === rec.id);
    }

    this.refs.drawer.closeBtn.focus();
  }

  _populateDrawer(rec, clearFeedback) {
    this.refs.drawer.idEl.textContent = rec.idCode;
    this.refs.drawer.nameEl.textContent = rec.name;

    const pairs = [
      ['Email', rec.email],
      ['Department', rec.department],
      ['Course', rec.course],
      ['Advisor', rec.advisor],
      ['Term', rec.term],
      ['Attendance', `${fmtPct(rec.attendanceRate)} (${rec.sessionsAttended}/${rec.sessionsTotal} sessions)`],
      ['Status', rec.status],
      ['Last Check-In', rec.lastCheckIn],
    ];

    const detailNodes = [];
    for (const [term, desc] of pairs) {
      detailNodes.push(el('dt', null, term));
      if (term === 'Status') {
        detailNodes.push(el('dd', null, [el('span', { className: 'status-label', dataset: { status: desc } }, desc)]));
      } else {
        detailNodes.push(el('dd', { className: term === 'Attendance' || term === 'Last Check-In' ? 'mono' : '' }, desc));
      }
    }
    this.refs.drawer.detailsList.replaceChildren(fragment(detailNodes));

    // Recent 14-session spark grid built strictly with div elements
    const sparkNodes = [];
    for (let i = 13; i >= 0; i -= 1) {
      const attended = ((rec.recentMask >> i) & 1) === 1;
      sparkNodes.push(el('div', {
        className: attended ? 'spark-cell is-attended' : 'spark-cell is-missed',
        title: `Session -${i + 1}: ${attended ? 'Attended' : 'Missed'}`,
        'aria-label': `Session minus ${i + 1}: ${attended ? 'Attended' : 'Missed'}`,
      }));
    }
    this.refs.drawer.sparkGrid.replaceChildren(fragment(sparkNodes));

    // Status update action buttons
    const statusButtons = this.config.statuses.map((s) => {
      const isCurrent = s === rec.status;
      const btn = el(
        'button',
        {
          type: 'button',
          className: isCurrent ? 'status-action-btn is-current' : 'status-action-btn',
          'aria-pressed': isCurrent ? 'true' : 'false',
        },
        s,
      );
      btn.addEventListener('click', () => {
        const res = this.engine.updateStatus(rec.id, s);
        if (res.ok && res.changed) {
          this.refs.drawer.feedback.textContent = `Updated status to ${res.record.status}. KPIs recalculated.`;
          this._refresh();
        } else if (!res.ok) {
          this.refs.drawer.feedback.textContent = res.error;
        }
      });
      return btn;
    });
    this.refs.drawer.statusGrid.replaceChildren(fragment(statusButtons));

    if (clearFeedback) {
      this.refs.drawer.feedback.textContent = '';
    }
  }

  _closeDrawer() {
    if (this.selectedRecordId === null) return;
    this.selectedRecordId = null;
    this.refs.drawer.backdrop.classList.remove('is-open');
    this.refs.drawer.backdrop.setAttribute('aria-hidden', 'true');
    this.refs.drawer.drawer.classList.remove('is-open');
    this.refs.drawer.drawer.setAttribute('aria-hidden', 'true');

    const rows = this.refs.tbody.querySelectorAll('tr.is-selected');
    for (const tr of rows) {
      tr.classList.remove('is-selected');
    }

    if (this.lastFocusedBeforeDrawer && typeof this.lastFocusedBeforeDrawer.focus === 'function') {
      this.lastFocusedBeforeDrawer.focus();
      this.lastFocusedBeforeDrawer = null;
    }
  }
}
