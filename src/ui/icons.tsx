import type { ComponentChildren, JSX } from 'preact';
import { useId, useRef } from 'preact/hooks';

// Drawn for this studio on a 24-unit grid. `line` is the thing itself; `mark` is what the tool does
// to it and takes the accent colour, so the icons read as one set.
const ICONS = {
  open: { line: 'M3.5 18V6.3c0-.7.5-1.2 1.2-1.2h4.1l2.2 2.4h7.6c.7 0 1.2.5 1.2 1.2v1.8', mark: 'M3.8 19 6.3 11.6c.2-.6.6-.9 1.2-.9h12.3c.8 0 1.3.7 1.1 1.4l-2 6c-.2.6-.6.9-1.2.9z' },
  save: { line: 'M5.2 4.5h10.6l3.7 3.7v10.1c0 .7-.5 1.2-1.2 1.2H5.7c-.7 0-1.2-.5-1.2-1.2V5.2c0-.4.3-.7.7-.7zM8.3 4.8v4h6.4v-4', mark: 'M8 19.2v-5.7h8v5.7' },
  undo: { line: 'M5 9.2h9.3a5 5 0 0 1 0 10H9.5', mark: 'M9 5 4.8 9.2 9 13.4' },
  redo: { line: 'M19 9.2H9.7a5 5 0 0 0 0 10h4.8', mark: 'm15 5 4.2 4.2-4.2 4.2' },
  prepare: { line: 'm12 3 6 3.1v6.4l-6 3.1-6-3.1V6.1zM6.2 6.2 12 9.3l5.8-3.1M12 9.3v6.1', mark: 'm3.5 16.6 8.5 4.4 8.5-4.4' },
  preview: { line: 'M9.5 5h5M5.8 13h12.4M4.5 17h15M3.5 21h17', mark: 'M7.5 9h9' },
  slice: { line: 'm12 2.8 7.2 3.7v3L12 13.2 4.8 9.5v-3zM5 6.6l7 3.6 7-3.6M4.8 16v2.2l7.2 3.6 7.2-3.6V16', mark: 'm2.6 13.4 9.4 4.8 9.4-4.8' },
  export: { line: 'M4.5 14.8v3.5c0 .7.5 1.2 1.2 1.2h12.6c.7 0 1.2-.5 1.2-1.2v-3.5', mark: 'M12 4v10.8M7.8 10.8 12 15l4.2-4.2' },
  stop: { line: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z', mark: 'M9.3 9.3h5.4v5.4H9.3z' },
  fullscreen: { line: 'M4.5 9V4.5H9M19.5 15v4.5H15', mark: 'M15 4.5h4.5V9M9 19.5H4.5V15' },
  shape: { line: 'm10 3.5 6.2 3.2v3.8M10 3.5 3.8 6.7v6.8L10 16.7M4 6.8l6 3.2 6-3.2M10 10v6.5', mark: 'M17.5 13.5v7M14 17h7' },
  volume: { line: 'M18 9.8V5.7c0-.7-.5-1.2-1.2-1.2H5.7c-.7 0-1.2.5-1.2 1.2v11.1c0 .7.5 1.2 1.2 1.2h4.1M8.2 14.3V8.2h6.1', mark: 'M17 13.5v7M13.5 17h7' },
  move: { line: 'M12 4v16M9.3 6.5 12 3.8l2.7 2.7M9.3 17.5l2.7 2.7 2.7-2.7', mark: 'M4 12h16M6.5 9.3 3.8 12l2.7 2.7M17.5 9.3l2.7 2.7-2.7 2.7' },
  rotate: { line: 'M19.5 12.2a7.5 7.5 0 1 1-2.6-5.8M12 12.2h.01', mark: 'M17.6 2.8v4.1h-4.1' },
  scale: { line: 'M4.5 13.2h6.3v6.3H4.5zM4.5 9.5V4.5h5M13.8 4.5h5.7v5.7M19.5 14.2v5.3h-5', mark: 'm12.8 11.2 4-4M13.4 7h3.6v3.6' },
  arrange: { line: 'M4.5 4.5h6.7v8.7H4.5zM4.5 16.5h6.7v3H4.5zM14.5 4.5h5v5h-5z', mark: 'M14.5 12.8h5v6.7h-5z' },
  paint: { line: 'M19.9 4.1a1.7 1.7 0 0 0-2.4 0l-8 8.4 2.2 2.2 8.2-8.2a1.7 1.7 0 0 0 0-2.4z', mark: 'M8.8 13.3c-2 .1-3 1.3-3.3 3-.2 1.3-.8 2.2-2.2 2.7 1.4 1.2 6 1.6 7.7-.5 1.1-1.4 1-3 .1-4.1' },
  cut: { line: 'M5.5 8.6V5.7c0-.7.5-1.2 1.2-1.2h10.6c.7 0 1.2.5 1.2 1.2v2.9M5.5 15.4v2.9c0 .7.5 1.2 1.2 1.2h10.6c.7 0 1.2-.5 1.2-1.2v-2.9', mark: 'M2.5 12h3.6M10.2 12h3.6M17.9 12h3.6' },
  text: { line: 'M5 7.8V4.8h14v3M12 4.8V16', mark: 'M6.5 19.5h11' },
  measure: { line: 'M3.6 16.2 16.2 3.6l4.2 4.2L7.8 20.4z', mark: 'm7 12.8 2 2M10 9.8l3 3M13 6.8l2 2' },
  duplicate: { line: 'M15.2 5.6v-.4c0-.4-.3-.7-.7-.7H5.2c-.4 0-.7.3-.7.7v9.3c0 .4.3.7.7.7h.4', mark: 'M9.2 8.8h9.6c.4 0 .7.3.7.7v9.3c0 .4-.3.7-.7.7H9.2c-.4 0-.7-.3-.7-.7V9.5c0-.4.3-.7.7-.7z' },
  delete: { line: 'M4.5 7h15M9.2 6.8V4.5h5.6v2.3M6.3 7.2l.8 11.2c0 .6.5 1.1 1.2 1.1h7.4c.7 0 1.2-.5 1.2-1.1l.8-11.2', mark: 'M10.2 10.8v5M13.8 10.8v5' },
  brush: { line: 'M16 7.3a4.7 4.7 0 1 1 0 9.4 4.7 4.7 0 0 1 0-9.4z', mark: 'M12.4 8.8h-6a3.2 3.2 0 0 0 0 6.4h6M16 12h.01' },
  fill: { line: 'm10.8 3.8 8 8-6.7 6.8c-.6.6-1.5.6-2.1 0l-5.4-5.4c-.6-.6-.6-1.5 0-2.1l6.8-6.7M4.4 12h14.2', mark: 'M20.6 15.6c1 1.4 1.5 2.3 1.5 3a1.5 1.5 0 0 1-3 0c0-.7.5-1.6 1.5-3z' },
  erase: { line: 'M8.6 19.5 4 14.9c-.5-.5-.5-1.3 0-1.8l8.7-8.7c.5-.5 1.3-.5 1.8 0l5.1 5.1c.5.5.5 1.3 0 1.8l-8.2 8.2zM8.3 8.8l6.9 6.9', mark: 'M13.8 19.5h6.4' },
  plate: { line: 'm10.8 8.8 7.8 4-7.8 4L3 12.8zM3 16l7.8 4 7.8-4', mark: 'M18.5 3v6.4M15.3 6.2h6.4' },
  locked: { line: 'M8.3 10.8V8a3.7 3.7 0 0 1 7.4 0v2.8', mark: 'M6 10.8h12v8.7H6zM12 14.2v2' },
  unlocked: { line: 'M8.3 10.8V7.2a3.7 3.7 0 0 1 7.2-1.2', mark: 'M6 10.8h12v8.7H6zM12 14.2v2' },
  settings: { line: 'M4 7.5h7.8M18 7.5h2M4 16.5h2M12.2 16.5H20', mark: 'M14.9 4.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8zM9.1 13.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8z' },
  reset: { line: 'M4.8 12.2a7.3 7.3 0 1 0 2.5-5.7', mark: 'M6.4 2.9v4.2h4.2' },
  back: { line: 'M19.5 12H5', mark: 'M10.5 6 4.5 12l6 6' },
  add: { line: '', mark: 'M12 5v14M5 12h14' },
  close: { line: 'm6.5 6.5 11 11M17.5 6.5l-11 11', mark: '' },
  cube: { line: 'm12 3.5 7.5 3.9v9.2L12 20.5l-7.5-3.9V7.4z', mark: 'm4.8 7.6 7.2 3.8 7.2-3.8M12 11.4v8.8' },
  cylinder: { line: 'M5.5 6.5v11c0 1.7 2.9 3 6.5 3s6.5-1.3 6.5-3v-11', mark: 'M12 3.5c3.6 0 6.5 1.3 6.5 3s-2.9 3-6.5 3-6.5-1.3-6.5-3 2.9-3 6.5-3z' },
  sphere: { line: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z', mark: 'M3.6 12c0 1.9 3.8 3.4 8.4 3.4s8.4-1.5 8.4-3.4' },
  cone: { line: 'M12 3.5 5 17.3M12 3.5l7 13.8', mark: 'M12 14.6c3.9 0 7 1.3 7 2.9s-3.1 3-7 3-7-1.4-7-3 3.1-2.9 7-2.9z' },
  normal_part: { line: 'm12 3.5 7.5 3.9v9.2L12 20.5l-7.5-3.9V7.4z', mark: 'm4.8 7.6 7.2 3.8 7.2-3.8M12 11.4v8.8' },
  modifier_part: { line: 'M4.5 8.5v-4h4M15.5 4.5h4v4M19.5 15.5v4h-4M8.5 19.5h-4v-4', mark: 'M8.3 8.3h7.4v7.4H8.3z' },
  negative_part: { line: 'M19.5 11.2V5.7c0-.7-.5-1.2-1.2-1.2H5.7c-.7 0-1.2.5-1.2 1.2v12.6c0 .7.5 1.2 1.2 1.2h5.5', mark: 'M11.2 19.5v-8.3h8.3' },
  support_enforcer: { line: 'M3.8 4.5h16.4v3.8H3.8z', mark: 'M6.8 8.6v10.9M12 8.6v10.9M17.2 8.6v10.9' },
  support_blocker: { line: 'M3.8 4.5h16.4v3.8H3.8zM6.8 8.6v2.8M12 8.6v2.8M17.2 8.6v2.8', mark: 'm8.6 13.8 6.8 6.4M15.4 13.8l-6.8 6.4' },
} satisfies Record<string, { line: string; mark: string }>;
export type IconName = keyof typeof ICONS;

export function Icon({ name, class: extra = '' }: { name: IconName; class?: string }) {
  const { line, mark } = ICONS[name];
  return <svg class={`icon ${extra}`} viewBox="0 0 24 24" aria-hidden="true">{line && <path d={line} />}{mark && <path class="mark" d={mark} />}</svg>;
}

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
/** `Ctrl+Z` as this computer writes it. */
const written = (keys: string) => (mac ? keys.replace('Ctrl+', '⌘').replace('Shift+', '⇧') : keys);

type Press = Omit<JSX.IntrinsicElements['button'], 'icon' | 'label'> & { icon: IconName; label: string; keys?: string; tip?: string; children?: ComponentChildren };
/** A button known by its icon. Its name is always there for a screen reader and, on hover or focus, for everyone else. */
export function IconButton({ icon, label, keys, tip, children, class: extra, ...rest }: Press) {
  return <button type="button" aria-label={label} data-tip={[tip ?? label, keys && written(keys)].filter(Boolean).join('  ')} class={`act ${children ? 'worded' : ''} ${(extra as string | undefined) ?? ''}`} {...rest}><Icon name={icon} />{children && <span>{children}</span>}</button>;
}

/** An icon that opens a list of things to add. */
export function IconMenu({ icon, label, items, disabled }: { icon: IconName; label: string; items: { name: string; icon: IconName; run: () => void }[]; disabled?: boolean }) {
  const id = useId(), list = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null);
  const opening = (e: Event) => (e as ToggleEvent).newState === 'open';
  const place = (e: Event) => {
    if (!opening(e)) return;
    const from = opener.current!.getBoundingClientRect(), box = list.current!;
    box.style.left = `${Math.max(8, Math.min(from.left, innerWidth - 200))}px`; box.style.top = `${from.bottom + 6}px`;
  };
  const step = (e: KeyboardEvent) => {
    const all = [...list.current!.querySelectorAll('button')], at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: (at + 1) % all.length, ArrowUp: (at + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (next !== undefined) { e.preventDefault(); all[next]!.focus(); }
  };
  return <>
    <button ref={opener} type="button" class="act opens" aria-label={label} aria-haspopup="menu" data-tip={label} disabled={disabled} popovertarget={id}><Icon name={icon} /><svg class="more" viewBox="0 0 8 8" aria-hidden="true"><path d="m1.5 3 2.5 2.5L6.5 3" /></svg></button>
    <div ref={list} id={id} class="menu" popover="auto" role="menu" aria-label={label} onBeforeToggle={(e) => place(e as unknown as Event)} onToggle={(e) => { if (opening(e as unknown as Event)) list.current!.querySelector('button')?.focus(); }} onKeyDown={step}>
      {items.map((item) => <button type="button" role="menuitem" onClick={() => { list.current!.hidePopover(); item.run(); }}><Icon name={item.icon} class={item.icon} />{item.name}</button>)}
    </div>
  </>;
}
