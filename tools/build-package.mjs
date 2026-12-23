#!/usr/bin/env node
// Builds dist/: `app/` to serve as it is, `client/` to import, and the studio's source for the
// people who use a served copy, as the licence asks. Run `pnpm pack` afterwards for a .tgz.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const run = (command, ...args) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 28 });
if (run('git', 'status', '--porcelain').trim()) throw new Error('Commit first: the packaged source is taken from the current commit.');
rmSync('dist', { recursive: true, force: true });
run('pnpm', 'exec', 'vite', 'build', '--logLevel', 'error');
mkdirSync('dist/client', { recursive: true });
run('pnpm', 'exec', 'tsc', '--noEmit', 'false', '--declaration', '--outDir', 'dist/client', '--rootDir', 'src/client', '--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'bundler', '--lib', 'ES2023,DOM,DOM.Iterable', '--strict', '--types', '', 'src/client/index.ts');
copyFileSync('src/client/LICENSE', 'dist/client/LICENSE');
for (const file of ['LICENSE', 'NOTICE.md']) copyFileSync(file, `dist/app/${file}`);
run('git', 'archive', '--format=tar.gz', '--prefix=platewright/', '-o', 'dist/app/source.tar.gz', 'HEAD', '--', '.', ':(exclude)engine/bambu-slicer.wasm', ':(exclude)engine/bambu-slicer.js');
const commit = run('git', 'rev-parse', 'HEAD').trim(), hash = createHash('sha256').update(commit).update(readFileSync('engine/bambu-slicer.wasm')).digest('hex').slice(0, 12);
writeFileSync('dist/client/version.js', `export const STUDIO_VERSION = '${hash}';\nexport const STUDIO_COMMIT = '${commit}';\n`);
writeFileSync('dist/client/version.d.ts', 'export declare const STUDIO_VERSION: string;\nexport declare const STUDIO_COMMIT: string;\n');
console.log(`built ${commit.slice(0, 8)}, version ${hash}`);
