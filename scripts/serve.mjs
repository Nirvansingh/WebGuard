import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import adviseHandler from '../api/advise.mjs';

const envPath = path.resolve(process.cwd(), '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore malformed local .env safely
  }
}

const distDir = path.resolve(process.cwd(), 'dist');
const port = Number(process.env.PORT || 4173);

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.zip', 'application/zip'],
  ['.webmanifest', 'application/manifest+json'],
]);

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);

    if (reqUrl.pathname === '/api/advise') {
      await adviseHandler(req, res);
      return;
    }

    const cleanPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
    const relativePath = cleanPath === '' ? 'index.html' : cleanPath;
    const resolved = path.resolve(distDir, relativePath);

    if (!resolved.startsWith(distDir + path.sep) && resolved !== path.join(distDir, 'index.html')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let targetFile = resolved;
    try {
      const info = await stat(targetFile);
      if (info.isDirectory()) {
        targetFile = path.join(targetFile, 'index.html');
      }
    } catch {
      targetFile = path.join(distDir, 'index.html');
    }

    const body = await readFile(targetFile);
    const ext = path.extname(targetFile).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES.get(ext) ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal server error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`MaaAI Preview + API serving at http://127.0.0.1:${port}`);
});
