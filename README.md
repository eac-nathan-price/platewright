# Platewright

A 3D print studio that runs in the browser: arrange parts on build plates, give any part or volume
its own settings, slice on your own computer and preview the result. It can be used headless, so
another application can supply the interface.

Early development: the headless core below works and is tested against the real engine; the
interface is not built yet.

```ts
import { PresetLibrary, projectConflicts, sliceProject, writeProject } from './src/core';
```

- `PresetLibrary`: every printer, process and filament preset, with inheritance resolved.
- `writeProject`: a project as a 3MF, with plates, part types, per-part settings and layer ranges.
- `sliceProject`: print time, grams per filament and the sliced file, for one plate or all.
- `projectConflicts`: settings the engine refuses together, each with a fix.

## Checks

```bash
pnpm install
pnpm typecheck
pnpm test
```

Licensed under the GNU AGPL-3.0 or later. See `LICENSE` and `NOTICE.md`.
