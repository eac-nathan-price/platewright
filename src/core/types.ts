/** Column-major 4x4, the layout three.js uses. */
export type Matrix = readonly number[];
export type Settings = Record<string, string>;
export interface Mesh { positions: Float32Array; indices: Uint32Array }
export type PaintKind = 'color' | 'supports' | 'seam' | 'fuzzy_skin';
/** Painted triangles by their place in the mesh; see paint.ts for the strings. */
export type Paint = Partial<Record<PaintKind, ReadonlyMap<number, string>>>;
export const PART_TYPES = ['normal_part', 'negative_part', 'modifier_part', 'support_blocker', 'support_enforcer'] as const;
export type PartType = (typeof PART_TYPES)[number];
export interface Part { id: number; name: string; type: PartType; mesh: Mesh; matrix: Matrix; settings: Settings; filament?: number; paint?: Paint }
/** `matrix` is relative to the front left corner of the instance's plate. */
export interface Instance { id: number; plate: number; matrix: Matrix; printable: boolean }
export interface LayerRange { min: number; max: number; settings: Settings }
export interface StudioObject { id: number; name: string; parts: Part[]; instances: Instance[]; settings: Settings; filament: number; layerRanges: LayerRange[] }
export interface Plate { id: number; name: string; locked: boolean; settings: Settings }
export interface FilamentSlot { preset: string; colour: string; settings: Settings }
export interface Project {
  name: string; printer: string; process: string; bedType: string;
  /** Changes over the process preset. */
  settings: Settings;
  filaments: FilamentSlot[]; objects: StudioObject[]; plates: Plate[];
}
export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const translation = (x: number, y: number, z: number): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
