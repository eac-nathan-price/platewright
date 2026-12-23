import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'test/browser', fullyParallel: true, workers: 2, timeout: 60_000, globalSetup: './test/browser/server.ts', use: { viewport: { width: 1600, height: 900 }, launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } } });
