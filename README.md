# Platewright

A 3D print studio that runs in the browser: arrange parts on build plates, give any part or volume
its own settings, slice on your own computer and preview the result. It can be used headless, so
another application can supply the interface.

Sliced on the visitor's computer; nothing is uploaded. Needs Chrome or Edge (see Serving).

## Use it

```bash
pnpm install
pnpm dev            # the full studio
```

In another application, serve `dist/app/` from your own origin and import the small MIT client. The
studio runs in a frame of its own, showing or hidden:

```ts
import { connectStudio } from 'platewright';
const studio = await connectStudio(host, { base: '/studio/', headless: true });
await studio.open('part.stl', bytes);
const { plates, file } = await studio.slice();
```

`StudioCalls` and `StudioEvents` in `src/client/index.ts` list everything it can do.

## Serving

Slicing uses threads, so send `Document-Isolation-Policy: isolate-and-credentialless` with everything
under `dist/app/`. That isolates the studio's frame alone; the page around it is unaffected.
`dist/app/source.tar.gz` is this repository's source at the built commit: keep it reachable.

## What works, and what does not yet

Works: STL, OBJ and 3MF files; all bundled printers, processes and filaments; plates, arranging,
move, rotate, scale; modifiers, cut-outs, support blockers and enforcers; settings per project,
object, part and height range; slicing in the browser; toolpath preview; saving projects and print files.

Not yet: STEP files, painting (supports, seams, colours), cutting, text, measuring, variable layer
height by hand, editing filament and printer presets, thumbnails, calibration prints, and sending
to a printer. Opening a painted 3MF drops the paint and says so.

## Checks

```bash
pnpm typecheck
pnpm test           # includes real slices
pnpm test:browser   # drives the studio in Chromium
pnpm package        # dist/ and a .tgz, from a clean commit
```

Licensed under the GNU AGPL-3.0 or later, except `src/client/`, which is MIT. See `LICENSE` and `NOTICE.md`.
