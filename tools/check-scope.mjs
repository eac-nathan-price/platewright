#!/usr/bin/env node
// Keeps this repository about the studio alone. Fails when a tracked file, a file name or a commit
// message contains a term from the scope list. The list itself lives outside the repository
// (SCOPE_TERMS, comma separated, or an untracked .scope-terms file), so it names nobody here.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const raw = process.env.SCOPE_TERMS ?? (existsSync('.scope-terms') ? readFileSync('.scope-terms', 'utf8') : '');
const terms = raw.split(/[,\n]/).map((term) => term.trim().toLowerCase()).filter(Boolean);
if (!terms.length) {
  console.log('scope: no terms configured, nothing checked');
  process.exit(0);
}
const hits = [];
const scan = (where, text) => {
  const lower = text.toLowerCase();
  for (const term of terms) if (lower.includes(term)) hits.push(where);
};
for (const file of git('ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean)) {
  scan(`file name ${file}`, file);
  if (existsSync(file) && !file.endsWith('.wasm')) scan(file, readFileSync(file, 'utf8'));
}
try {
  scan('a commit message or author', git('log', '--all', '--format=%B%n%an %ae %cn %ce'));
} catch {
  // No commits yet.
}
if (hits.length) {
  console.error(`scope: out-of-scope terms in\n  ${[...new Set(hits)].join('\n  ')}`);
  process.exit(1);
}
console.log('scope: clean');
