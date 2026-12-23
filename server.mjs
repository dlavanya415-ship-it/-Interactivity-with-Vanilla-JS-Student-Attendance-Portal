/**
 * Zero-dependency Node.js static server for standalone execution (`./run.sh`).
 * Enforces strict path confinement, extension allowlisting, and security headers.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
});

// Strict allowlist of public files/prefixes so dotfiles, server.mjs, and tests are never exposed.
const ALLOWED_PREFIXES = ['/src/css/', '/src/js/', '/config/'];
const ALLOWED_EXACT = new Set(['/', '/index.html']);

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
});

function resolveSafePath(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const isAllowed =
    ALLOWED_EXACT.has(decoded) || ALLOWED_PREFIXES.some((prefix) => decoded.startsWith(prefix));
  if (!isAllowed) return null;

  const relative = decoded === '/' ? 'index.html' : decoded.slice(1);
  const resolved = path.resolve(ROOT, relative);
  if (!resolved.startsWith(ROOT + path.sep)) return null;

  const ext = path.extname(resolved).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MIME_TYPES, ext)) return null;

  return { resolved, mime: MIME_TYPES[ext] };
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
    res.end('Method Not Allowed');
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
    res.end('Bad Request');
    return;
  }

  const target = resolveSafePath(pathname);
  if (!target) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
    res.end('Not Found');
    return;
  }

  fs.stat(target.resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': target.mime,
      'Content-Length': stat.size,
      'Cache-Control': pathname.startsWith('/config/') ? 'no-store' : 'public, max-age=300',
      ...SECURITY_HEADERS,
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(target.resolved).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Attendance Ledger running at http://${HOST}:${PORT}`);
});
