import { defineConfig } from 'vitest/config';
// Each slice is a process of about 1 GB that uses every core, so only a few run at once.
export default defineConfig({ test: { include: ['test/*.test.ts'], maxConcurrency: 3 } });
