# Thin Slice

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
import { connectStudio } from 'thin-slice';
const studio = await connectStudio(host, { base: '/studio/', headless: true });
await studio.open('part.stl', bytes);
const { plates, file } = await studio.slice();
```

`StudioCalls` and `StudioEvents` in `src/client/index.ts` list everything it can do: shapes, volumes,
text, cutting, painting, arranging, every setting with its label and type (`catalog`), what is wrong
and what fixes it (`problems`), and the moves of a sliced plate (`toolpath`).

An application that keeps the document itself passes whole projects as plain data. Meshes and
painting are only named in them, so each is sent once:

```ts
const project = await studio.project();
const data = await studio.data(names);              // the ones you do not have yet

const missing = await studio.load(project);         // answers the names it has no data for
if (missing.length) await studio.load(project, dataFor(missing));
```

The same content always gets the same name, unless you load it under one of your own. `load` and
`clear` start over, so undo is then yours to keep; the studio holds on to recent data for it. Ids are
random in a headless studio, so projects from different people can be joined.

If your page already serves the same engine, pass its address as `engine` and it is not downloaded
twice. `bambu-slicer.wasm` has to be beside it, under the same `?v=`.

## Serving

Slicing uses threads, so send `Document-Isolation-Policy: isolate-and-credentialless` with everything
under `dist/app/`. That isolates the studio's frame alone; the page around it is unaffected.
If you also send `Cross-Origin-Embedder-Policy`, send it with an `engine` of your own too.
`dist/app/source.tar.gz` is this repository's source at the built commit: keep it reachable.

## What works, and what does not yet

Works: STL, OBJ and 3MF files; all bundled printers, processes and filaments; plates, arranging,
move, rotate, scale; modifiers, cut-outs, support blockers and enforcers; painting colours, supports,
seams and fuzzy skin with a brush or by face; cutting; raised and cut-in text; measuring; settings per
project, object, part, height range and filament; slicing in the browser; toolpath preview; saving
projects and print files. Painting and filament changes survive a round trip through desktop files. A
project for a printer it does not know keeps its plates and places when they fit the one chosen. A
slice that fails says why. All of it but measuring works headless too.

Not yet: STEP files, variable layer height by hand, connectors and tilted planes when cutting, fonts
for text, editing printer presets, saving presets of your own, thumbnails, calibration prints, and
sending to a printer.

Files are read with limits (500 MB unpacked, 10 million faces, 2,000 parts), since they can come from
anyone.

## Checks

```bash
pnpm typecheck
pnpm test           # includes real slices
pnpm test:browser   # drives the studio in Chromium
pnpm package        # dist/ and a .tgz, from a clean commit
```

Licensed under the GNU AGPL-3.0 or later, except `src/client/`, which is MIT. See `LICENSE` and `NOTICE.md`.
