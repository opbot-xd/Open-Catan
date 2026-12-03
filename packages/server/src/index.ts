import http from 'node:http';
import { SHARED_VERSION } from '@catan/shared';

const port = Number(process.env.PORT ?? 8080);
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, version: SHARED_VERSION }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Private Catan server skeleton');
});

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  server.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
}
