// سيرفر Node بسيط يلف الـ Worker (نفس الكود) + يخدم الملفات الثابتة
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import worker from './src/index.js';
import { ASSETS } from './src/assets.js';

const PORT = process.env.PORT || 3000;
const ROOT = path.join(process.cwd(), 'public');
const MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const embedded = ASSETS[url.pathname];
    if (embedded) {
      const b64 = embedded.split(',')[1];
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return res.end(Buffer.from(b64, 'base64'));
    }
    const filePath = path.join(ROOT, decodeURIComponent(url.pathname));
    if (filePath.startsWith(ROOT) && path.extname(filePath)) {
      try {
        const data = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
        return res.end(data);
      } catch { /* fall through to worker */ }
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(url.toString(), {
      method: req.method,
      headers: req.headers,
      body: (req.method === 'GET' || req.method === 'HEAD') ? undefined : body,
      redirect: 'manual',
      duplex: 'half',
    });
    const response = await worker.fetch(request, {}, {});
    const headers = {};
    response.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
    const sc = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : null;
    if (sc && sc.length) headers['set-cookie'] = sc;
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('خطأ: ' + (err && err.message ? err.message : err));
  }
});

server.listen(PORT, () => console.log('alfaris listening on ' + PORT));
