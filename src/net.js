'use strict';
// LAN link between the computers (port 4545). Plain HTTP + JSON.
const http = require('http');

function startServer(port, handlers, onError) {
  const server = http.createServer((req, res) => {
    const send = (code, obj) => {
      const body = JSON.stringify(obj);
      res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    const route = req.method + ' ' + req.url.split('?')[0];
    if (route === 'GET /ping') return send(200, { ok: true, name: handlers.name ? handlers.name() : 'main' });
    if (route === 'GET /records') return send(200, { records: handlers.records() });
    if (req.method !== 'POST') return send(404, { error: 'not found' });
    let data = '';
    req.on('data', c => { data += c; if (data.length > 5e6) req.destroy(); });
    req.on('end', async () => {
      try {
        const body = data ? JSON.parse(data) : {};
        if (route === 'POST /entry') return send(200, await handlers.entry(body.record, body.from));
        if (route === 'POST /patch') return send(200, await handlers.patch(body.id, body.patch, body.from));
        if (route === 'POST /answer') return send(200, await handlers.answer(body.recId, body.itemIdx, body.key, body.from));
        return send(404, { error: 'not found' });
      } catch (e) { send(500, { error: String(e && e.message || e) }); }
    });
  });
  server.on('error', e => onError && onError(e));
  server.listen(port, '0.0.0.0');
  return server;
}

function request(host, port, method, path, body, timeout) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host, port, method, path, timeout: timeout || 4000,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { const j = JSON.parse(d); if (res.statusCode >= 400) reject(new Error(j.error || ('HTTP ' + res.statusCode))); else resolve(j); }
        catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

module.exports = { startServer, request };
