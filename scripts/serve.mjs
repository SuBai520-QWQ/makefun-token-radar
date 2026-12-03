import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Serve only the generated output, on loopback. No dependencies or internet access. */
export async function serveOutput(directory = 'out', port = 0) {
  const root = resolve(directory);
  if (!existsSync(resolve(root, 'dashboard/index.html'))) {
    throw new Error(`No generated dashboard in ${directory}; run node main.ts first.`);
  }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png' };
  const server = createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    let file;
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      file = resolve(root, `.${pathname === '/' ? '/dashboard/' : pathname}`);
      if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      if (existsSync(file) && statSync(file).isDirectory()) file = resolve(file, 'index.html');
      if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    } catch { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'Content-Type': `${types[extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', accept);
  });
  return { server, url: `http://127.0.0.1:${server.address().port}/dashboard/` };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { url } = await serveOutput(process.argv[2] ?? 'out', Number(process.env.PORT ?? 4173));
  console.log(`Token Radar: ${url} (Ctrl+C to stop)`);
}
