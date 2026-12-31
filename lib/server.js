'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const TYPES = { '.webm': 'video/webm', '.ogv': 'video/ogg' };

/** Returns {start, end}, undefined for "send everything", or null if it cannot be satisfied. */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return undefined;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

/**
 * Streams chosen files over loopback with Range support, so long videos can
 * seek without being loaded into memory. Each file gets an unguessable URL.
 */
class MediaServer {
  constructor() {
    this.files = new Map();
  }

  async start() {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    this.origin = `http://127.0.0.1:${this.server.address().port}`;
  }

  add(file) {
    const token = crypto.randomBytes(24).toString('hex');
    this.files.set(token, file);
    return { url: `${this.origin}/${token}`, dispose: () => this.files.delete(token) };
  }

  async handle(req, res) {
    const file = this.files.get(new URL(req.url, this.origin).pathname.slice(1));
    if (!file) return void res.writeHead(404).end();
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();

    const st = await fs.promises.stat(file).catch(() => undefined);
    if (!st) return void res.writeHead(404).end();
    const range = parseRange(req.headers.range, st.size);
    if (range === null) return void res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();

    const headers = {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'video/mp4',
      'Content-Length': range ? range.end - range.start + 1 : st.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${st.size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD' || st.size === 0) return void res.end();

    const stream = fs.createReadStream(file, range);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  dispose() {
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

module.exports = { MediaServer, parseRange };
