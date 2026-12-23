/**
 * Pure ES2022+ browser entry point for the Student Attendance Portal.
 * Loads config/attendance.config.json, validates schema invariants, and mounts the dashboard.
 */

import { loadConfig } from './config.js';
import { AttendanceDashboard } from './dashboard.js';
import { el, replaceSafe } from './dom.js';

function renderBootError(root, error) {
  const message = error instanceof Error ? error.message : 'Unable to initialize portal.';
  const retryBtn = el('button', { type: 'button', className: 'btn btn-primary' }, 'Retry');
  retryBtn.addEventListener('click', () => bootstrap());

  replaceSafe(
    root,
    el('div', { className: 'boot-state', role: 'alert' }, [
      el('h1', { className: 'boot-title' }, 'Configuration Load Failed'),
      el('p', { className: 'state-desc' }, message),
      retryBtn,
    ]),
  );
}

async function bootstrap() {
  const root = document.getElementById('root');
  if (!root) return;

  replaceSafe(
    root,
    el('div', { className: 'boot-state', role: 'status' }, [
      el('h1', { className: 'boot-title' }, 'Loading Attendance Ledger'),
      el('p', { className: 'state-desc' }, 'Reading configuration and preparing the dataset...'),
    ]),
  );

  try {
    const config = await loadConfig('./config/attendance.config.json');
    document.title = `${config.appName} — Student Attendance Portal`;
    const dashboard = new AttendanceDashboard(root, config);
    dashboard.mount();
  } catch (error) {
    renderBootError(root, error);
  }
}

bootstrap();
