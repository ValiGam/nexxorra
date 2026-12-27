const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const FILES = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'] };
const CHUNK = crypto.randomBytes(65536), MAX = 16 * 1024 * 1024;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  if (url.pathname === '/api/ping') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/api/down') {
    let left = Math.min(Math.max(Number(url.searchParams.get('bytes')) || 0, 0), MAX);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': left });
    const pump = () => {
      while (left > 0) {
        const part = CHUNK.subarray(0, Math.min(left, CHUNK.length));
        left -= part.length;
        if (!res.write(part)) return res.once('drain', pump);
      }
      res.end();
    };
    return pump();
  }
  if (url.pathname === '/api/up' && req.method === 'POST') {
    let got = 0;
    req.on('data', d => { got += d.length; if (got > MAX) req.destroy(); });
    return req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ bytes: got })); });
  }
  const file = FILES[url.pathname];
  if (!file) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(__dirname, file[0]), (err, data) => {
    if (err) { res.writeHead(500); return res.end('Read error'); }
    res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' });
    res.end(data);
  });
}).listen(process.env.PORT || 3000, () => console.log('NEXXORRA on port ' + (process.env.PORT || 3000)));
