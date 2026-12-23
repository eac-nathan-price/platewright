import { createServer } from 'vite';
/** Starts the studio on whatever port is free. */
export default async function start() {
  const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  process.env['STUDIO_URL'] = `http://127.0.0.1:${address.port}/`;
  return () => server.close();
}
