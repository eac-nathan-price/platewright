import { expect, it } from 'vitest';
import { projectConfig } from '../src/core';
import { library, project } from './support';
it('builds a configuration for every printer with each of its filaments beside its default', { timeout: 60_000 }, () => {
  const problems: string[] = [];
  for (const printer of library.printers) for (const filament of printer.filaments) {
    try { projectConfig(library, project([], { printer: printer.name, process: printer.processes[0]!, filaments: [printer.filaments[0]!, filament].map((preset) => ({ preset, colour: '#ffffff', settings: {} })) })); }
    catch (error) { problems.push(`${printer.name}: ${(error as Error).message}`); }
  }
  expect(problems.slice(0, 8)).toEqual([]);
});
