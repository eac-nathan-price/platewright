import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { instanceBounds, withPaint, type PaintKind, type PartType, type Project, type StudioSession } from '../core';
import { IconButton } from './icons';
import type { Brush, Viewport } from './viewport';
type Object3 = Project['objects'][number];
const AXES = [['Height (Z)', 2], ['Width (X)', 0], ['Depth (Y)', 1]] as const;
const KINDS: [PaintKind, string][] = [['color', 'Colour'], ['supports', 'Supports'], ['seam', 'Seam'], ['fuzzy_skin', 'Fuzzy skin']];
const STATES: Partial<Record<PaintKind, [number, string][]>> = { supports: [[1, 'Add supports'], [2, 'Block supports']], seam: [[1, 'Seam here'], [2, 'No seam here']], fuzzy_skin: [[1, 'Fuzzy here']] };

// The view follows each bar at once, not after the next paint, or a quick click still gets the last choice.
/** Colours, supports and seams painted straight on the models. */
export function PaintBar({ session, view, object }: { session: StudioSession; view: Viewport; object?: Object3 }) {
  const { filaments, objects } = session.project;
  const [brush, setBrush] = useState<Brush>({ kind: 'color', state: Math.min(2, filaments.length), shape: 'brush', radius: 4 });
  useLayoutEffect(() => { view.setBrush(brush); return () => view.setBrush(undefined); }, [view, brush]);
  const states: [number, string][] = STATES[brush.kind] ?? filaments.map((_, i) => [i + 1, `Filament ${i + 1}`]), targets = object ? [object] : objects;
  const clear = () => { const ids = new Set(targets.map((o) => o.id)); session.edit('Clear paint', (p) => ({ ...p, objects: p.objects.map((o) => (ids.has(o.id) ? { ...o, parts: o.parts.map(({ paint, ...part }) => { const left = withPaint(paint, brush.kind, undefined); return left ? { ...part, paint: left } : part; }) } : o)) })); };
  return <div class="tools second" role="toolbar" aria-label="Paint">
    <select aria-label="What to paint" value={brush.kind} onChange={(e) => { const kind = e.currentTarget.value as PaintKind; setBrush({ ...brush, kind, state: kind === 'color' ? Math.min(2, filaments.length) : 1 }); }}>{KINDS.map(([kind, name]) => <option value={kind}>{name}</option>)}</select>
    {states.map(([state, name]) => (brush.kind === 'color'
      ? <button class="act chip" aria-label={name} data-tip={name} aria-pressed={brush.state === state} onClick={() => setBrush({ ...brush, state })}><i style={{ background: filaments[state - 1]?.colour }} />{state}</button>
      : <button aria-pressed={brush.state === state} onClick={() => setBrush({ ...brush, state })}>{name}</button>))}
    <IconButton icon="erase" label="Erase" aria-pressed={brush.state === 0} onClick={() => setBrush({ ...brush, state: 0 })} />
    <span class="rule" />
    {(['brush', 'fill'] as const).map((shape) => <IconButton icon={shape} label={shape === 'brush' ? 'Brush' : 'Fill'} tip={shape === 'fill' ? 'Fill a whole face' : 'Brush'} aria-pressed={brush.shape === shape} onClick={() => setBrush({ ...brush, shape })} />)}
    <label>Size<input type="range" min={0.5} max={25} step={0.5} disabled={brush.shape === 'fill'} value={brush.radius} aria-label="Brush size" onInput={(e) => setBrush({ ...brush, radius: e.currentTarget.valueAsNumber })} /></label>
    <button disabled={!targets.some((o) => o.parts.some((p) => p.paint?.[brush.kind]))} onClick={clear}>Clear</button>
  </div>;
}

export function CutBar({ session, view, object, instance, attempt, onCut }: { session: StudioSession; view: Viewport; object?: Object3; instance?: Object3['instances'][number]; attempt: (work: () => void) => void; onCut: (object: number) => void }) {
  const [axis, setAxis] = useState<0 | 1 | 2>(2), [keep, setKeep] = useState<'both' | 'above' | 'below'>('both'), [picked, setPicked] = useState<{ key: string; at: number }>();
  const bounds = object && instance && instanceBounds(object, instance.matrix), low = bounds?.min[axis] ?? 0, high = bounds?.max[axis] ?? 0, key = `${object?.id}/${instance?.id}/${axis}`;
  const at = picked?.key === key ? Math.min(high, Math.max(low, picked.at)) : (low + high) / 2;
  useLayoutEffect(() => { view.showCut(object && instance ? { object: object.id, instance: instance.id, axis, at } : undefined); return () => view.showCut(undefined); }, [view, object, instance, axis, at]);
  if (!object || !instance) return <div class="tools second" role="toolbar" aria-label="Cut"><span>Select an object to cut.</span></div>;
  const move = (value: number) => { if (Number.isFinite(value)) setPicked({ key, at: low + value }); }, sides = [['left', 'right'], ['front', 'back'], ['bottom', 'top']][axis]!;
  return <div class="tools second" role="toolbar" aria-label="Cut">
    <select aria-label="Cut across" value={axis} onChange={(e) => setAxis(Number(e.currentTarget.value) as 0 | 1 | 2)}>{AXES.map(([name, value]) => <option value={value}>{name}</option>)}</select>
    <input type="range" aria-label="Cut position" min={0} max={high - low} step={0.01} value={at - low} onInput={(e) => move(e.currentTarget.valueAsNumber)} />
    <label><input type="number" aria-label="Cut position in mm" min={0} max={high - low} step={0.1} value={Number((at - low).toFixed(2))} onChange={(e) => move(e.currentTarget.valueAsNumber)} /> mm</label>
    <select aria-label="Keep" value={keep} onChange={(e) => setKeep(e.currentTarget.value as typeof keep)}><option value="both">Keep both</option><option value="below">Keep {sides[0]}</option><option value="above">Keep {sides[1]}</option></select>
    <IconButton icon="cut" label="Cut" tip="Cut here" class="go" onClick={() => attempt(() => onCut(session.cut(object.id, instance.id, axis, at, keep)[0]!))}>Cut</IconButton>
  </div>;
}

export function MeasureBar({ view }: { view: Viewport }) {
  const [text, setText] = useState('Click two points on your models.');
  useLayoutEffect(() => {
    view.onmeasure = (from, to) => { if (!to) { setText('Click the second point.'); return; } const d = to.clone().sub(from), mm = (v: number) => `${Math.abs(v).toFixed(2)} mm`; setText(`${mm(d.length())} (X ${mm(d.x)}, Y ${mm(d.y)}, Z ${mm(d.z)})`); };
    view.setMeasure(true);
    return () => { view.setMeasure(false); view.onmeasure = () => undefined; };
  }, [view]);
  return <div class="tools second" role="status" aria-label="Measure"><span>{text}</span></div>;
}

export function TextBar({ session, object, instance, plate, fail, onAdd }: { session: StudioSession; object?: Object3; instance?: Object3['instances'][number]; plate: number; fail: (message: string) => void; onAdd: (selection: { object: number; part?: number }) => void }) {
  const [text, setText] = useState(''), [size, setSize] = useState(10), [depth, setDepth] = useState(2), [as, setAs] = useState<'object' | PartType>('object'), box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  const add = async () => {
    try {
      onAdd(await (await import('../text')).addText(session, text, { size, depth, plate, ...(as === 'object' || !object || !instance ? {} : { object: object.id, type: as }) }));
    } catch (error) { fail((error as Error).message); }
  };
  const amount = (label: string, value: number, set: (value: number) => void) => <label>{label}<input type="number" min={0.2} step="any" value={value} aria-label={`Text ${label.toLowerCase()} in mm`} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (v > 0) set(v); else e.currentTarget.value = String(value); }} /></label>;
  return <form class="tools second" aria-label="Text" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void add(); }}>
    <input ref={box} aria-label="Text to add" maxLength={80} value={text} onInput={(e) => setText(e.currentTarget.value)} />
    {amount('Height', size, setSize)}{amount('Depth', depth, setDepth)}
    <select aria-label="Add text as" value={object ? as : 'object'} onChange={(e) => setAs(e.currentTarget.value as typeof as)}><option value="object">New object</option>{object && <><option value="normal_part">Raised on {object.name}</option><option value="negative_part">Cut into {object.name}</option><option value="modifier_part">Modifier in {object.name}</option></>}</select>
    <button class="go" disabled={!text.trim()}>Add</button>
  </form>;
}
