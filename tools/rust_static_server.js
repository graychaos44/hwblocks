#!/usr/bin/env node
'use strict';
// Tiny static file server for the browser check: node tools/rust_static_server.js <root> <port-file>. Serves .wasm as application/wasm.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(process.argv[2]), types = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm'};
http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root + path.sep) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', types[path.extname(p)] || 'application/octet-stream'); res.end(fs.readFileSync(p));
}).listen(0, '127.0.0.1', function () { fs.writeFileSync(process.argv[3], String(this.address().port)); });
