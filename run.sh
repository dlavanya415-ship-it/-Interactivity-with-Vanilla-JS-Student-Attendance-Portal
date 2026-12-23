#!/usr/bin/env bash
set -euo pipefail

# One-command validate, security audit, test, and run script for Attendance Ledger.
# Usage:
#   ./run.sh               # Validate config, audit sinks, run 45k tests, and start server
#   ./run.sh --check-only  # Run validation, audit, and tests without starting the server

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

CHECK_ONLY=0
if [[ "${1:-}" == "--check-only" ]]; then
  CHECK_ONLY=1
fi

echo "==> 1. Checking Node.js runtime"
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 18+ (22 recommended) is required." >&2
  exit 1
fi
node -v

echo "==> 2. Validating config/attendance.config.json"
node --input-type=module -e "
  import fs from 'node:fs';
  import { validateConfig } from './src/js/config.js';
  const raw = JSON.parse(fs.readFileSync('./config/attendance.config.json', 'utf8'));
  const cfg = validateConfig(raw);
  console.log('Config OK:', cfg.appName, '| datasetSize:', cfg.datasetSize, '| departments:', cfg.departments.length);
"

echo "==> 3. Running static XSS & unsafe-sink hygiene check"
node --input-type=module -e "
  import fs from 'node:fs';
  import path from 'node:path';
  const dir = './src/js';
  const forbidden = [
    ['innerHTML', /\.innerHTML\s*=/],
    ['outerHTML', /\.outerHTML\s*=/],
    ['insertAdjacentHTML', /\.insertAdjacentHTML\s*\(/],
    ['document.write', /document\.write\s*\(/],
    ['eval()', /\beval\s*\(/],
    ['new Function', /new\s+Function\s*\(/],
  ];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const raw = fs.readFileSync(path.join(dir, file), 'utf8');
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '\$1');
    for (const [name, re] of forbidden) {
      if (re.test(code)) {
        console.error('Unsafe sink detected:', name, 'in', file);
        process.exit(1);
      }
    }
  }
  console.log('Security hygiene OK: zero unsafe DOM or eval sinks in src/js/.');
"

echo "==> 4. Executing automated edge-case & 45,000-record timing-budget tests"
node --test tests/engine.test.mjs

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  echo "==> All checks and tests passed."
  exit 0
fi

echo "==> 5. Starting zero-dependency static server on http://127.0.0.1:${PORT:-3000}"
exec node server.mjs
