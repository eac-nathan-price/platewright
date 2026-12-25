import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import * as THREE from 'three';
import { BEDS, boxMesh, coneMesh, cylinderMesh, FILAMENT_ROWS, filamentOption, filamentsUsed, filamentValue, instanceBounds, PAGES, plateGcode, processRows, readToolpath, sphereMesh, valueAt, writeProject, type Mesh, type Page, type PartType, type Project, type Settings, type SliceOutcome, type StudioSession, type Toolpath } from '../core';
import { Icon, IconButton, IconMenu, type IconName } from './icons';
import { CutBar, MeasureBar, PaintBar, TextBar } from './tools';
import { featureColour, Viewport, type Selection, type Tool } from './viewport';

export interface StudioProps { session: StudioSession; canSlice: boolean; onProgress: (listener: (fraction: number) => void) => void; onSliced?: (outcome: SliceOutcome) => void; onSave?: (name: string, file: Uint8Array) => void }
const SHAPES: [string, IconName, () => Mesh][] = [['Cube', 'cube', () => boxMesh(20, 20, 20)], ['Cylinder', 'cylinder', () => cylinderMesh(10, 20)], ['Sphere', 'sphere', () => sphereMesh(10)], ['Cone', 'cone', () => coneMesh(10, 20)]];
const VOLUMES: [PartType, string][] = [['modifier_part', 'Modifier'], ['negative_part', 'Cut-out'], ['support_blocker', 'Support blocker'], ['support_enforcer', 'Support enforcer'], ['normal_part', 'Solid part']];
const HANDLES = [['move', 'Move', 'M'], ['rotate', 'Rotate', 'R'], ['scale', 'Scale', 'S']] as const, WORK = [['paint', 'Paint', 'N'], ['cut', 'Cut', 'C'], ['text', 'Text', 'T'], ['measure', 'Measure', 'U']] as const;
const duration = (seconds: number): string => { const m = Math.max(1, Math.round(seconds / 60)), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
const short = (preset: string) => preset.split(' @')[0]!;
function download(name: string, file: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([file as BlobPart])), link = document.createElement('a');
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App({ session, canSlice, onProgress, onSliced, onSave }: StudioProps) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [selection, select] = useState<Selection>();
  const [tool, setTool] = useState<Tool | 'paint' | 'cut' | 'measure' | 'text'>('move');
  const [filament, setFilament] = useState<number>();
  const [plate, setPlate] = useState(0);
  const [mode, setMode] = useState<'prepare' | 'preview'>('prepare');
  const [sliced, setSliced] = useState<{ outcome: SliceOutcome; project: Project }>();
  const [progress, setProgress] = useState<number>();
  const [notice, setNotice] = useState('');
  const [path, setPath] = useState<Toolpath>();
  const host = useRef<HTMLDivElement>(null), view = useRef<Viewport>(null), files = useRef<HTMLInputElement>(null);
  const project = session.project, current = sliced?.project === project;
  const result = current ? sliced.outcome.plates.find((p) => p.plate === plate) : undefined;
  const object = project.objects.find((o) => o.id === selection?.object), part = object?.parts.find((p) => p.id === selection?.part), instance = object?.instances.find((i) => i.id === (selection?.instance ?? object.instances[0]?.id));

  // Before the first paint: a host can change the project as soon as the studio is mounted.
  useLayoutEffect(() => session.subscribe(() => redraw(0)), [session]);
  useEffect(() => { const v = new Viewport(host.current!, session); view.current = v; v.onselect = select; v.setTool('move'); return () => v.dispose(); }, [session]);
  useLayoutEffect(() => { view.current?.select(selection); }, [selection]);
  useEffect(() => { if (plate >= project.plates.length) setPlate(project.plates.length - 1); }, [project.plates.length, plate]);
  useEffect(() => { if (selection && !object) select(undefined); }, [selection, object]);
  useEffect(() => { if (mode === 'preview' && !current) setMode('prepare'); }, [mode, current]);
  useEffect(() => {
    if (mode !== 'preview' || !result || !sliced) { setPath(undefined); view.current?.showToolpath(undefined); return; }
    try { const next = readToolpath(plateGcode(sliced.outcome.file, plate)); setPath(next); view.current?.showToolpath(next, plate); } catch (error) { setNotice((error as Error).message); }
  }, [mode, plate, sliced, result]);

  const attempt = (work: () => void) => { try { setNotice(''); work(); } catch (error) { setNotice((error as Error).message); } };
  const slice = async (only?: number) => {
    const asked = session.project;
    setNotice(''); setProgress(0); onProgress(setProgress);
    try { const outcome = await session.slice(only); setSliced({ outcome, project: asked }); if (session.project !== asked) return; onSliced?.(outcome); setMode('preview'); }
    catch (error) { if ((error as Error).name !== 'AbortError') setNotice((error as Error).message); }
    finally { setProgress(undefined); }
  };
  const open = async (list: FileList | File[] | null) => { for (const file of list ?? []) { const bytes = new Uint8Array(await file.arrayBuffer()); attempt(() => { const { notes } = session.open(file.name, bytes); if (notes.length) setNotice(notes.join(' ')); }); } };
  const save = () => attempt(() => { const name = `${project.name || 'project'}.3mf`, file = writeProject(session.library, project); if (onSave) onSave(name, file); else download(name, file); });
  const remove = () => { if (!selection) return; session.remove([selection.part ?? (object && object.instances.length > 1 && selection.instance ? selection.instance : selection.object)]); };
  const copy = () => { if (!object || !instance) return; const id = session.newId(); session.editObject('Duplicate', object.id, (o) => ({ ...o, instances: [...o.instances, { ...instance, id, matrix: instance.matrix.map((v, i) => (i === 12 ? v + 25 : v)) }] })); select({ object: object.id, instance: id }); };
  const addVolume = (type: PartType, name: string) => { if (!object) return; const b = instanceBounds(object, new THREE.Matrix4().toArray()); const id = session.addPart(object.id, type, boxMesh(20, 20, 20), name, { x: (b.min[0] + b.max[0]) / 2, y: (b.min[1] + b.max[1]) / 2, z: Math.max(0, (b.min[2] + b.max[2]) / 2 - 10) }); select({ ...selection!, part: id }); };
  useEffect(() => {
    const root = host.current!.closest<HTMLElement>('.studio')!;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input,select,textarea') || root.querySelector(':popover-open')) return;
      const k = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey;
      const run: (() => void) | undefined = command
        ? { z: () => (e.shiftKey ? session.redo() : session.undo()), y: () => session.redo(), o: () => files.current?.click(), s: save, d: copy, r: () => void slice(plate) }[k]
        : { delete: remove, backspace: remove, m: () => setTool('move'), r: () => setTool('rotate'), s: () => setTool('scale'), n: () => setTool('paint'), c: () => setTool('cut'), t: () => setTool('text'), u: () => setTool('measure'), a: () => attempt(() => session.arrange()), escape: () => select(undefined), f: () => view.current?.focus(), 0: () => view.current?.view('home', plate), 1: () => view.current?.view('top', plate), 2: () => view.current?.view('front', plate), 3: () => view.current?.view('left', plate), 4: () => view.current?.view('right', plate) }[k];
      if (run) { e.preventDefault(); run(); }
    };
    root.addEventListener('keydown', key);
    return () => root.removeEventListener('keydown', key);
  });
  useLayoutEffect(() => { view.current?.setTool(tool === 'move' || tool === 'rotate' || tool === 'scale' ? tool : undefined); }, [tool]);
  useEffect(() => { if (filament !== undefined && filament >= project.filaments.length) setFilament(undefined); }, [filament, project.filaments.length]);

  return (
    <div class="studio" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void open(e.dataTransfer?.files ?? null); }}>
      <header>
        <strong class="brand">Thin Slice</strong>
        <IconButton icon="open" label="Open" keys="Ctrl+O" onClick={() => files.current?.click()} /><IconButton icon="save" label="Save" tip="Save project" keys="Ctrl+S" onClick={save} disabled={!project.objects.length} /><span class="rule" />
        <IconButton icon="undo" label="Undo" tip={session.undoLabel && `Undo ${session.undoLabel}`} keys="Ctrl+Z" onClick={() => session.undo()} disabled={!session.undoLabel} /><IconButton icon="redo" label="Redo" tip={session.redoLabel && `Redo ${session.redoLabel}`} keys="Ctrl+Shift+Z" onClick={() => session.redo()} disabled={!session.redoLabel} />
        <nav role="tablist"><button role="tab" aria-selected={mode === 'prepare'} onClick={() => setMode('prepare')}><Icon name="prepare" />Prepare</button><button role="tab" aria-selected={mode === 'preview'} disabled={!current} onClick={() => setMode('preview')}><Icon name="preview" />Preview</button></nav>
        {progress === undefined ? <>
          <IconButton icon="slice" label={`Slice plate ${plate + 1}`} keys="Ctrl+R" class="go" disabled={!canSlice || !project.objects.length} onClick={() => void slice(plate)}>Slice plate {plate + 1}</IconButton>
          {project.plates.length > 1 && <IconButton icon="slice" label="Slice all" tip="Slice every plate" disabled={!canSlice} onClick={() => void slice()}>Slice all</IconButton>}
          <IconButton icon="export" label="Export print file" disabled={!current} onClick={() => sliced && download(`${project.name || 'print'}.gcode.3mf`, sliced.outcome.file)} />
        </> : <><progress value={progress} aria-label="Slicing" /><IconButton icon="stop" label="Stop" tip="Stop slicing" onClick={() => session.cancel()} /></>}
        <IconButton icon="fullscreen" label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : host.current!.closest('.studio')!.requestFullscreen())} />
        <a href="./source.tar.gz" download title="Free software under the GNU AGPL 3.0. Not made by Bambu Lab.">Source</a>
        <input ref={files} type="file" hidden multiple accept=".stl,.obj,.3mf" aria-label="Open files" onChange={(e) => { void open([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
      </header>
      <aside>
        <Setup session={session} editing={filament} onEdit={setFilament} />
        {filament !== undefined && project.filaments[filament] ? <FilamentSettings session={session} at={filament} onClose={() => setFilament(undefined)} /> : <Process session={session} object={object} part={part} />}
      </aside>
      <main>
        <div class="canvas" ref={host} />
        <div class="over">
        {mode === 'prepare' && <div class="tools" role="toolbar" aria-label="Tools">
          <IconMenu icon="shape" label="Add shape" items={SHAPES.map(([name, icon, make]) => ({ name, icon, run: () => select({ object: session.addMesh(name, make(), plate) }) }))} />
          <IconMenu icon="volume" label="Add volume" disabled={!object} items={VOLUMES.map(([type, name]) => ({ name, icon: type, run: () => addVolume(type, name) }))} />
          <span class="rule" />
          {HANDLES.map(([t, name, keys]) => <IconButton icon={t} label={name} keys={keys} aria-pressed={tool === t} onClick={() => setTool(t)} />)}
          <IconButton icon="arrange" label="Arrange" tip="Arrange on plates" keys="A" onClick={() => attempt(() => session.arrange())} disabled={!project.objects.length} />
          <span class="rule" />
          {WORK.map(([t, name, keys]) => <IconButton icon={t} label={name} keys={keys} aria-pressed={tool === t} onClick={() => setTool(tool === t ? 'move' : t)} />)}
          <span class="rule" />
          <IconButton icon="duplicate" label="Duplicate" keys="Ctrl+D" onClick={copy} disabled={!object} /><IconButton icon="delete" label="Delete" keys="Del" onClick={remove} disabled={!object} />
        </div>}
        {mode === 'prepare' && view.current && (tool === 'paint' ? <PaintBar session={session} view={view.current} object={object} />
          : tool === 'cut' ? <CutBar session={session} view={view.current} object={object} instance={instance} attempt={attempt} onCut={(id) => select({ object: id })} />
            : tool === 'measure' ? <MeasureBar view={view.current} />
              : tool === 'text' ? <TextBar session={session} object={object} instance={instance} plate={plate} fail={setNotice} onAdd={(next) => { setNotice(''); select(next); setTool('move'); }} /> : null)}
        {(notice || !canSlice || session.problems().length > 0) && <div class="notice" role="status">{[notice, canSlice ? '' : 'This browser cannot slice here. Use Chrome or Edge.', ...session.problems()].filter(Boolean).map((line) => <p>{line}</p>)}</div>}
        </div>
        {mode === 'preview' && path && view.current && <Preview key={`${plate}`} path={path} view={view.current} />}
        <footer>
          {project.plates.map((p, i) => <button aria-pressed={i === plate} onClick={() => { setPlate(i); view.current?.view('home', i); }}>{p.name || `Plate ${i + 1}`}{p.locked ? ' (locked)' : ''}</button>)}
          <IconButton icon="plate" label="Add plate" onClick={() => session.edit('Add plate', (p) => ({ ...p, plates: [...p.plates, { id: session.newId(), name: '', locked: false, settings: {} }] }))} />
          <IconButton icon={project.plates[plate]?.locked ? 'locked' : 'unlocked'} label={project.plates[plate]?.locked ? 'Unlock' : 'Lock'} tip={project.plates[plate]?.locked ? 'Unlock this plate' : 'Lock this plate'} aria-pressed={!!project.plates[plate]?.locked} onClick={() => session.edit('Lock plate', (p) => ({ ...p, plates: p.plates.map((x, i) => (i === plate ? { ...x, locked: !x.locked } : x)) }))} />
          {project.plates.length > 1 && <IconButton icon="delete" label="Delete plate" tip="Delete this empty plate" disabled={project.objects.some((o) => o.instances.some((i) => i.plate === plate))} onClick={() => session.edit('Delete plate', (p) => ({ ...p, plates: p.plates.filter((_, i) => i !== plate), objects: p.objects.map((o) => ({ ...o, instances: o.instances.map((i) => (i.plate > plate ? { ...i, plate: i.plate - 1 } : i)) })) }))} />}
          {result && <output>{duration(result.seconds)} · {result.grams.toFixed(1)} g{result.warning ? ` · ${result.warning}` : ''}</output>}
        </footer>
      </main>
      <aside class="right">
        <h2>Objects</h2>
        <ul class="tree">{project.objects.map((o) => <li>
          <button aria-pressed={selection?.object === o.id && !selection.part} onClick={() => select({ object: o.id })}>{o.name}{o.instances.length > 1 ? ` × ${o.instances.length}` : ''}</button>
          {(o.parts.length > 1 || o.id === object?.id) && <ul>{o.parts.map((p) => <li><button aria-pressed={selection?.part === p.id} onClick={() => select({ object: o.id, part: p.id })}><Icon name={p.type} class={p.type} />{p.name}{Object.keys(p.settings).length ? ' •' : ''}</button></li>)}</ul>}
        </li>)}</ul>
        {object && instance && <Details session={session} object={object} instance={instance} part={part} />}
      </aside>
    </div>
  );
}

function Setup({ session, editing, onEdit }: { session: StudioSession; editing: number | undefined; onEdit: (at: number | undefined) => void }) {
  const { project, library } = session, printer = library.printer(project.printer), models = [...new Set(library.printers.map((p) => p.model))];
  const change = (at: number, next: Partial<Project['filaments'][number]>, group?: string) => session.edit('Filament', (p) => ({ ...p, filaments: p.filaments.map((f, i) => (i === at ? { ...f, ...next } : f)) }), group);
  const pick = (model: string, nozzle: string) => { const list = library.printers.filter((p) => p.model === model); session.setPrinter((list.find((p) => p.nozzle === nozzle) ?? list[0]!).name); };
  return <section>
    <h2>Printer</h2>
    <label>Model<select value={printer.model} onChange={(e) => pick(e.currentTarget.value, printer.nozzle)}>{models.map((m) => <option>{m}</option>)}</select></label>
    <label>Nozzle<select value={printer.nozzle} onChange={(e) => pick(printer.model, e.currentTarget.value)}>{library.printers.filter((p) => p.model === printer.model).map((p) => <option value={p.nozzle}>{p.nozzle} mm</option>)}</select></label>
    <label>Plate<select value={project.bedType} onChange={(e) => { const bedType = e.currentTarget.value; session.edit('Plate type', (p) => ({ ...p, bedType })); }}>{BEDS.map((b) => <option>{b}</option>)}</select></label>
    <h2>Filaments</h2>
    {project.filaments.map((f, i) => <div class="slot"><input type="color" aria-label={`Filament ${i + 1} colour`} value={f.colour} onInput={(e) => change(i, { colour: e.currentTarget.value }, `colour-${i}`)} />
      <select aria-label={`Filament ${i + 1}`} value={f.preset} onChange={(e) => change(i, { preset: e.currentTarget.value, settings: {} })}>{printer.filaments.map((name) => <option value={name}>{short(name)}</option>)}</select>
      <IconButton icon="settings" label={`Filament ${i + 1} settings`} tip={Object.keys(f.settings).length ? 'Filament settings, edited' : 'Filament settings'} class={Object.keys(f.settings).length ? 'edited' : ''} aria-pressed={editing === i} onClick={() => onEdit(editing === i ? undefined : i)} />
      {project.filaments.length > 1 && i === project.filaments.length - 1 && <IconButton icon="close" label={`Remove filament ${i + 1}`} tip={project.objects.some((o) => filamentsUsed(o) > i) ? 'In use, so it cannot be removed' : 'Remove filament'} disabled={project.objects.some((o) => filamentsUsed(o) > i)} onClick={() => session.edit('Remove filament', (p) => ({ ...p, filaments: p.filaments.slice(0, -1) }))} />}</div>)}
    {project.filaments.length < 16 && <IconButton icon="add" label="Add filament" onClick={() => session.edit('Add filament', (p) => ({ ...p, filaments: [...p.filaments, { ...p.filaments[0]!, colour: ['#c12e1f', '#0a2ca5', '#f4ee2a', '#2f7f4a'][(p.filaments.length - 1) % 4]! }] }))}>Add filament</IconButton>}
  </section>;
}

type Option = StudioSession['library']['data']['options'][string];
/** One setting: a tick, a list or a value, with a way back to the preset once it is changed. */
function Setting({ label, option, value, own, set }: { label: string; option: Option | undefined; value: string; own: boolean; set: (value: string | undefined) => void }) {
  const type = option?.type ?? 'Floats';
  return <label class={own ? 'own' : ''}><span>{label}{option?.unit ? <small> {option.unit}</small> : null}</span>
    {option?.choices ? <select value={value} onChange={(e) => set(e.currentTarget.value)}>{option.choices.map(([v, name]) => <option value={v}>{name}</option>)}</select>
      : /^Bools?$/.test(type) ? <input type="checkbox" checked={value === '1'} onChange={(e) => set(e.currentTarget.checked ? '1' : '0')} />
        : <input value={value} onChange={(e) => { const text = e.currentTarget.value.trim(), number = Number.parseFloat(text); if (/^(Float|Int|Percent)/.test(type) && !Number.isFinite(number)) { e.currentTarget.value = value; return; } set(type.startsWith('Percent') && !text.endsWith('%') ? `${text}%` : text); }} />}
    {own && <IconButton icon="reset" label={`Reset ${label}`} tip="Back to the preset" onClick={(e) => { e.preventDefault(); set(undefined); }} />}</label>;
}
const changed = (settings: Settings, key: string, value: string | undefined): Settings => { const next = { ...settings }; if (value === undefined) delete next[key]; else next[key] = value; return next; };

function FilamentSettings({ session, at, onClose }: { session: StudioSession; at: number; onClose: () => void }) {
  const { project, library } = session, slot = project.filaments[at]!;
  return <section class="process">
    <h2>Filament {at + 1}: {short(slot.preset)}</h2>
    <IconButton icon="back" label="Back to process settings" onClick={onClose}>Back to process settings</IconButton>
    <div class="settings">{FILAMENT_ROWS.map(([group, keys]) => <><h3>{group}</h3>{keys.map(([key, label]) => <Setting key={key} label={label} option={filamentOption(library, key)} value={filamentValue(library, slot, key)} own={slot.settings[key] !== undefined}
      set={(value) => session.edit('Filament setting', (p) => ({ ...p, filaments: p.filaments.map((f, i) => (i === at ? { ...f, settings: changed(f.settings, key, value) } : f)) }))} />)}</>)}</div>
  </section>;
}

function Process({ session, object, part }: { session: StudioSession; object?: Project['objects'][number]; part?: Project['objects'][number]['parts'][number] }) {
  const { project, library } = session, [page, setPage] = useState<Page>('Quality'), [find, setFind] = useState(''), [scope, setScope] = useState<'project' | 'selection'>('project');
  useEffect(() => { if (part && part.type !== 'normal_part') setScope('selection'); }, [part?.id]);
  const list = useMemo(() => processRows(library, project), [library, project.process]), local = scope === 'selection' && !!object;
  const shown = list.filter((r) => (find ? `${r.label} ${r.key}`.toLowerCase().includes(find.toLowerCase()) : r.page === page) && !(local && r.page === 'Other'));
  const set = (key: string, value: string | undefined) => {
    const apply = (settings: Settings) => changed(settings, key, value);
    if (local && part) session.editPart('Setting', part.id, (p) => ({ ...p, settings: apply(p.settings) }));
    else if (local) session.editObject('Setting', object!.id, (o) => ({ ...o, settings: apply(o.settings) }));
    else session.edit('Setting', (p) => ({ ...p, settings: apply(p.settings) }));
  };
  return <section class="process">
    <h2>Process</h2>
    <select aria-label="Process preset" value={project.process} onChange={(e) => { const process = e.currentTarget.value; session.edit('Process', (p) => ({ ...p, process })); }}>{library.printer(project.printer).processes.map((name) => <option value={name}>{short(name)}</option>)}</select>
    <div class="scope" role="group" aria-label="Settings for"><button aria-pressed={!local} onClick={() => setScope('project')}>Everything</button><button aria-pressed={local} disabled={!object} onClick={() => setScope('selection')}>{part?.name ?? object?.name ?? 'Selection'}</button></div>
    <input type="search" placeholder="Find a setting" aria-label="Find a setting" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
    {!find && <div class="pages" role="tablist">{PAGES.filter((p) => !(local && p === 'Other')).map((p) => <button role="tab" aria-selected={p === page} onClick={() => setPage(p)}>{p}</button>)}</div>}
    <div class="settings">{shown.map(({ key, label, group }, at) => {
      const option = library.data.options[key]!, { value, own } = valueAt(library, project, key, local ? object : undefined, local ? part : undefined);
      return <>{group !== shown[at - 1]?.group && <h3>{group}</h3>}<Setting label={label} option={option} value={value} own={own} set={(next) => set(key, next)} /></>;
    })}</div>
  </section>;
}

function Details({ session, object, instance, part }: { session: StudioSession; object: Project['objects'][number]; instance: Project['objects'][number]['instances'][number]; part?: Project['objects'][number]['parts'][number] }) {
  const matrix = new THREE.Matrix4().fromArray(part?.matrix ?? instance.matrix), at = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3();
  matrix.decompose(at, turn, size);
  const angle = new THREE.Euler().setFromQuaternion(turn, 'ZYX');
  const write = (label: string) => { const m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(angle), size).toArray(); if (part) session.editPart(label, part.id, (p) => ({ ...p, matrix: m })); else session.editObject(label, object.id, (o) => ({ ...o, instances: o.instances.map((i) => (i.id === instance.id ? { ...i, matrix: m } : i)) })); };
  const fields = (label: string, get: (axis: 'x' | 'y' | 'z') => number, set: (axis: 'x' | 'y' | 'z', value: number) => void) => <div class="xyz"><span>{label}</span>{(['x', 'y', 'z'] as const).map((axis) => <input type="number" step="any" aria-label={`${label} ${axis.toUpperCase()}`} value={Number(get(axis).toFixed(2))} onChange={(e) => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value)) { set(axis, value); write(label); } }} />)}</div>;
  const filament = part ? part.filament ?? 0 : object.filament;
  return <section class="details">
    <h2>{part?.name ?? object.name}</h2>
    {fields('Position', (a) => at[a], (a, v) => { at[a] = v; })}
    {fields('Rotation', (a) => THREE.MathUtils.radToDeg(angle[a]), (a, v) => { angle[a] = THREE.MathUtils.degToRad(v); })}
    {fields('Scale %', (a) => size[a] * 100, (a, v) => { if (v) size[a] = v / 100; })}
    <label>Name<input value={part?.name ?? object.name} onChange={(e) => { const name = e.currentTarget.value; if (part) session.editPart('Rename', part.id, (p) => ({ ...p, name })); else session.editObject('Rename', object.id, (o) => ({ ...o, name })); }} /></label>
    {part && <label>Type<select value={part.type} onChange={(e) => { const type = e.currentTarget.value as PartType; if (type === 'normal_part' || object.parts.some((p) => p.id !== part.id && p.type === 'normal_part')) session.editPart('Type', part.id, (p) => ({ ...p, type })); else e.currentTarget.value = part.type; }}>{VOLUMES.map(([type, name]) => <option value={type}>{name}</option>)}</select></label>}
    <label>Filament<select value={filament} onChange={(e) => { const n = Number(e.currentTarget.value); if (part) session.editPart('Filament', part.id, ({ filament: _, ...p }) => (n ? { ...p, filament: n } : p)); else session.editObject('Filament', object.id, (o) => ({ ...o, filament: n })); }}>{part && <option value={0}>Same as object</option>}{session.project.filaments.map((f, i) => <option value={i + 1}>{i + 1} · {short(f.preset)}</option>)}</select></label>
    {!part && <><label>Print<input type="checkbox" checked={instance.printable} onChange={(e) => { const printable = e.currentTarget.checked; session.editObject('Print', object.id, (o) => ({ ...o, instances: o.instances.map((i) => (i.id === instance.id ? { ...i, printable } : i)) })); }} /></label>
      <h2>Height ranges</h2>
      {object.layerRanges.map((range, at) => { const change = (next: Partial<typeof range>) => session.editObject('Height range', object.id, (o) => ({ ...o, layerRanges: o.layerRanges.map((r, i) => (i === at ? { ...r, ...next } : r)) })); const field = (name: string, value: string, apply: (v: string) => void) => <input aria-label={`Range ${at + 1} ${name}`} title={name} value={value} onChange={(e) => { const n = Number.parseFloat(e.currentTarget.value); if (Number.isFinite(n) && n >= 0) apply(String(n)); }} />;
        return <div class="range">{field('from, mm', String(range.min), (v) => change({ min: Number(v) }))}{field('to, mm', String(range.max), (v) => change({ max: Number(v) }))}{field('layer height, mm', range.settings['layer_height'] ?? '', (v) => change({ settings: { ...range.settings, layer_height: v } }))}{field('infill, %', (range.settings['sparse_infill_density'] ?? '').replace('%', ''), (v) => change({ settings: { ...range.settings, sparse_infill_density: `${v}%` } }))}<IconButton icon="close" label={`Remove range ${at + 1}`} tip="Remove range" onClick={() => session.editObject('Remove range', object.id, (o) => ({ ...o, layerRanges: o.layerRanges.filter((_, i) => i !== at) }))} /></div>; })}
      <IconButton icon="add" label="Add range" onClick={() => session.editObject('Add range', object.id, (o) => { const min = Math.max(0, ...o.layerRanges.map((r) => r.max)); return { ...o, layerRanges: [...o.layerRanges, { min, max: min + 5, settings: { layer_height: valueAt(session.library, session.project, 'layer_height', o).value } }] }; })}>Add range</IconButton></>}
  </section>;
}

function Preview({ path, view }: { path: Toolpath; view: Viewport }) {
  const last = path.layers.length - 1, [low, setLow] = useState(0), [high, setHigh] = useState(last), end = (at: number) => path.layers[at + 1]?.first ?? path.feature.length, start = path.layers[high]?.first ?? 0;
  const [move, setMove] = useState(1), [hidden, setHidden] = useState(() => new Set(path.features.flatMap((name, i) => (i === 0 || name === 'Custom' ? [i] : []))));
  useEffect(() => { view.showMoves(low === 0 ? 0 : path.layers[low]!.first, start + Math.round((end(high) - start) * move)); }, [low, high, move, path]);
  const toggle = (i: number) => { const next = new Set(hidden); if (!next.delete(i)) next.add(i); setHidden(next); view.showFeature(i, !next.has(i)); };
  return <>
    <div class="legend"><h2>Line type</h2>{path.features.map((name, i) => <label><input type="checkbox" checked={!hidden.has(i)} onChange={() => toggle(i)} /><i style={{ background: featureColour(name) }} />{name}</label>)}</div>
    <div class="layers"><output>{path.layers[high]?.z.toFixed(2)} mm<br />Layer {high + 1}</output><input type="range" aria-label="Top layer" min={0} max={last} value={high} onInput={(e) => { const v = e.currentTarget.valueAsNumber; setHigh(v); setLow(Math.min(low, v)); setMove(1); }} /><input type="range" aria-label="Bottom layer" min={0} max={last} value={low} onInput={(e) => { const v = e.currentTarget.valueAsNumber; setLow(v); setHigh(Math.max(high, v)); }} /></div>
    <div class="moves"><input type="range" aria-label="Moves in layer" min={0} max={1} step={0.001} value={move} onInput={(e) => setMove(e.currentTarget.valueAsNumber)} /></div>
  </>;
}
