import { readFileSync } from 'node:fs';
import { createServer, type Plugin } from 'vite';
/** Serves the engine a second time, as a host with a copy of its own would, with and without its headers, and answers what was asked for there. */
const hostEngine = (): Plugin => ({ name: 'host-engine', configureServer(server) {
  const asked: string[] = [];
  for (const [path, headers] of [['/host-engine', { 'Cross-Origin-Embedder-Policy': 'credentialless' }], ['/bare-engine', {}]] as const) server.middlewares.use(path, (request, response) => {
    const url = request.url ?? '', name = /^\/(bambu-slicer\.(?:js|wasm))(?:\?|$)/.exec(url)?.[1];
    if (url === '/asked') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(asked)); return; }
    if (!name) { response.statusCode = 404; response.end(); return; }
    asked.push(path + url);
    for (const [header, value] of Object.entries(headers)) response.setHeader(header, value);
    response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'application/wasm');
    response.end(readFileSync(`engine/${name}`));
  });
} });
/** Starts the studio on whatever port is free. */
export default async function start() {
  const server = await createServer({ plugins: [hostEngine()], server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  process.env['STUDIO_URL'] = `http://127.0.0.1:${address.port}/`;
  return () => server.close();
}
