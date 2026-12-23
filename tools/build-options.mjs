#!/usr/bin/env node
// Writes presets/options.json: each engine option's type, page, label, unit, range and choices.
// Help text is not taken from the engine source; the studio writes its own.
//   node tools/build-options.mjs <checkout>/src/libslic3r/PrintConfig.cpp
import { readFileSync, writeFileSync } from 'node:fs';
const source = readFileSync(process.argv[2], 'utf8');
const text = (body, field) => body.match(new RegExp(`def->${field}\\s*=\\s*(?:L\\()?"([^"]*)"`))?.[1];
const number = (body, field) => {
  const value = body.match(new RegExp(`def->${field}\\s*=\\s*(-?[0-9.]+)f?;`))?.[1];
  return value === undefined ? undefined : Number(value);
};
/** The first value of a list option's built-in default, for presets that leave the option out. */
const fallback = (body) => {
  const list = body.match(/set_default_value\(\s*new\s+ConfigOption(Floats|Ints|Bools|Percents|Strings)(?:Nullable)?\s*[({]+\s*([^,)}]*)/);
  if (!list) return undefined;
  const value = list[2].trim();
  if (list[1] === 'Strings') return value.match(/^"([^"]*)"$/)?.[1] ?? (value === '' ? '' : undefined);
  if (list[1] === 'Bools') return { true: '1', false: '0', 1: '1', 0: '0' }[value];
  const amount = value.match(/^(-?[0-9]*\.?[0-9]+)\.?f?$/)?.[1];
  return amount === undefined ? undefined : `${Number(amount)}${list[1] === 'Percents' ? '%' : ''}`;
};
const options = {};
for (const block of source.split(/(?=def\s*=\s*this->add(?:_nullable)?\(")/).slice(1)) {
  const head = block.match(/^def\s*=\s*this->add(_nullable)?\("([a-z_0-9]+)",\s*(co\w+)\)/);
  if (!head) continue;
  const values = [...block.matchAll(/enum_values\.(?:push|emplace)_back\("([^"]*)"\)/g)].map((m) => m[1]);
  const labels = [...block.matchAll(/enum_labels\.(?:push|emplace)_back\((?:L\()?"([^"]*)"/g)].map((m) => m[1]);
  options[head[2]] = {
    type: head[3].slice(2), nullable: head[1] ? true : undefined, category: text(block, 'category')?.trim() || undefined,
    label: text(block, 'full_label') || text(block, 'label'), unit: text(block, 'sidetext'), fallback: fallback(block), min: number(block, 'min'), max: number(block, 'max'),
    choices: values.length ? values.map((value, i) => [value, labels[i] ?? value]) : undefined,
  };
}
writeFileSync('presets/options.json', JSON.stringify(options));
console.log(`${Object.keys(options).length} options`);
