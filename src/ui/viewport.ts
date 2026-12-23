import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { corners, instanceBounds, paintBrush, paintedPieces, paintFill, plateOrigin, readPaint, withPaint, type Matrix, type Mesh, type PaintKind, type Part, type StudioSession, type Toolpath } from '../core';

/** The tools that move things with handles. The others have bars of their own. */
export type Tool = 'move' | 'rotate' | 'scale';
/** What the pointer paints. `state` is a filament's number for colour; otherwise 1 adds and 2 blocks. 0 erases. */
export interface Brush { kind: PaintKind; state: number; shape: 'brush' | 'fill'; radius: number }
type Marks = ReadonlyMap<number, string>;
export interface Selection { object: number; instance?: number; part?: number }
const TINT = { modifier_part: '#e0a03a', negative_part: '#8a93a3', support_blocker: '#d4574e', support_enforcer: '#4f8fd6' } as const;
/** Colours by what a line is for. */
export const FEATURE_COLOURS: Record<string, string> = { Travel: '#5b6b80', 'Outer wall': '#e07a3f', 'Inner wall': '#e8c268', 'Overhang wall': '#3f6fc4', 'Sparse infill': '#a8443c', 'Internal solid infill': '#8f5bb5', 'Top surface': '#d65f7f', 'Bottom surface': '#5f9ea8', Bridge: '#4a90d9', 'Gap infill': '#c9c3b4', Support: '#5fae6b', 'Support interface': '#2f7f4a', 'Prime tower': '#8fb8a8', Brim: '#4b7f8f', Skirt: '#3e8f7a', Custom: '#7d8794' };
export const featureColour = (name: string): string => FEATURE_COLOURS[name] ?? '#9aa5b1';

export class Viewport {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 1, 8000);
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly plates = new THREE.Group();
  private readonly models = new THREE.Group();
  private readonly paths = new THREE.Group();
  private readonly proxy = new THREE.Object3D();
  private readonly geometries = new WeakMap<Mesh, THREE.BufferGeometry>();
  private readonly resize: ResizeObserver;
  private readonly unsubscribe: () => void;
  private selection?: Selection;
  private pathMaterial?: THREE.ShaderMaterial;
  private frame = 0;
  private drag = 0;
  private plateKey = '';
  private brush?: Brush;
  private painting = false;
  private measured?: THREE.Vector3[];
  /** Painted areas by filament or state, kept while they are on screen. */
  private overlays = new Map<Marks, Map<number, THREE.BufferGeometry>>();
  private shown = new Set<Mesh>();
  private readonly aids = new THREE.Group();
  private readonly cursor = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, depthWrite: false }));
  private readonly knife = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#e07a3f', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
  private readonly ruler = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffd166', depthTest: false }));
  private down?: { x: number; y: number };
  onselect: (selection: Selection | undefined) => void = () => undefined;
  onmeasure: (from: THREE.Vector3, to: THREE.Vector3 | undefined) => void = () => undefined;
  constructor(private readonly host: HTMLElement, private readonly session: StudioSession) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color('#1b2129');
    this.camera.up.set(0, 0, 1);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.orbit.addEventListener('change', () => this.render());
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.addEventListener('change', () => this.render());
    this.gizmo.addEventListener('dragging-changed', (event) => { this.orbit.enabled = !event.value; if (event.value) this.drag++; else this.settle(); });
    this.gizmo.addEventListener('objectChange', () => this.applyDrag());
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(-300, -500, 800);
    this.scene.add(new THREE.HemisphereLight('#f2f5fa', '#39424f', 1.6), sun, this.plates, this.models, this.paths, this.aids, this.proxy, this.gizmo.getHelper());
    for (const aid of [this.cursor, this.knife, this.ruler]) { aid.visible = false; aid.renderOrder = 2; aid.frustumCulled = false; this.aids.add(aid); }
    const canvas = this.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Build plates');
    // Ahead of the camera controls, which listen on the canvas itself: a stroke that starts on a model paints.
    host.addEventListener('pointerdown', (e) => { if (e.target !== canvas || e.button !== 0 || !this.brush || this.paths.visible) return; this.drag++; if (!this.dab(e)) return; this.painting = true; canvas.setPointerCapture(e.pointerId); e.stopPropagation(); }, { capture: true });
    host.addEventListener('pointermove', (e) => { if (!this.brush || e.target !== canvas) return; if (this.painting) { e.stopPropagation(); if (this.brush.shape === 'brush') this.dab(e); } else if (!e.buttons) this.hover(e); }, { capture: true });
    for (const end of ['pointerup', 'pointercancel']) host.addEventListener(end, (e) => { if (!this.painting) return; this.painting = false; e.stopPropagation(); }, { capture: true });
    canvas.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', (e) => { if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 4 && e.button === 0 && !this.gizmo.dragging && !this.gizmo.axis) { if (this.measured) this.measure(e); else this.pick(e); } });
    host.append(canvas);
    this.resize = new ResizeObserver(() => { const { clientWidth: w, clientHeight: h } = host; if (!w || !h) return; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.render(); });
    this.resize.observe(host);
    this.unsubscribe = session.subscribe(() => this.sync());
    this.sync();
    this.view('home');
  }
  private get bed() { return this.session.library.bedSize(this.session.library.printer(this.session.project.printer)); }
  private origin(plate: number) { return plateOrigin(plate, this.session.project.plates.length, this.bed); }
  render(): void { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.renderer.render(this.scene, this.camera); }); }
  private geometry(mesh: Mesh): THREE.BufferGeometry {
    let g = this.geometries.get(mesh);
    if (!g) { const shared = new THREE.BufferGeometry(); shared.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3)); shared.setIndex(new THREE.BufferAttribute(mesh.indices, 1)); g = shared.toNonIndexed(); g.computeVertexNormals(); this.geometries.set(mesh, g); }
    return g;
  }
  private overlay(part: Part, marks: Marks): Map<number, THREE.BufferGeometry> {
    const points = new Map<number, number[]>();
    for (const [triangle, text] of marks) paintedPieces(readPaint(text), corners(part.mesh, triangle), (state, shape) => { let list = points.get(state); if (!list) points.set(state, (list = [])); for (const corner of shape) list.push(...corner); });
    return new Map([...points].map(([state, list]) => { const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3)); g.computeVertexNormals(); return [state, g] as const; }));
  }
  /** The camera's view of the pointer: the nearest solid part under it. */
  private under(event: PointerEvent): THREE.Intersection | undefined {
    const box = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    this.models.updateMatrixWorld(true);
    return ray.intersectObjects(this.models.children, true).find((hit) => hit.object.userData['solid']);
  }
  private hover(event: PointerEvent): void {
    const hit = this.brush?.shape === 'brush' ? this.under(event) : undefined;
    this.cursor.visible = !!hit;
    if (hit) { this.cursor.position.copy(hit.point); this.cursor.scale.setScalar(this.brush!.radius); }
    this.render();
  }
  private dab(event: PointerEvent): boolean {
    const hit = this.under(event), brush = this.brush, part = hit && this.session.project.objects.flatMap((o) => o.parts).find((p) => p.id === hit.object.userData['part']);
    if (!hit || !brush || !part || hit.faceIndex === undefined || hit.faceIndex === null) return false;
    this.hover(event);
    const at = hit.object.worldToLocal(hit.point.clone()).toArray(), scale = Math.cbrt(Math.abs(hit.object.matrixWorld.determinant())), before = part.paint?.[brush.kind];
    const marks = brush.shape === 'fill' ? paintFill(part.mesh, before, hit.faceIndex, 30, brush.state) : paintBrush(part.mesh, before, hit.faceIndex, at, brush.radius / scale, brush.state);
    this.session.editPart(brush.state ? 'Paint' : 'Erase paint', part.id, ({ paint, ...p }) => { const next = withPaint(paint, brush.kind, marks); return next ? { ...p, paint: next } : p; }, `stroke-${this.drag}`);
    return true;
  }
  /** Turns painting on with this brush, or off. */
  setBrush(brush: Brush | undefined): void { this.brush = brush; if (!brush) this.cursor.visible = false; this.renderer.domElement.style.cursor = brush ? 'crosshair' : ''; this.sync(); }
  /** Turns measuring on or off: two clicks on models give a distance. */
  setMeasure(on: boolean): void { this.measured = on ? [] : undefined; this.ruler.visible = false; this.render(); }
  private measure(event: PointerEvent): void {
    const hit = this.under(event), points = this.measured!;
    if (!hit) return;
    if (points.length > 1) points.length = 0;
    points.push(hit.point.clone());
    this.ruler.geometry.dispose(); this.ruler.geometry = new THREE.BufferGeometry().setFromPoints(points); this.ruler.visible = points.length > 1;
    this.onmeasure(points[0]!, points[1]); this.render();
  }
  /** Shows where a cut across X, Y or Z would pass through an object, or hides it. */
  showCut(cut?: { object: number; instance: number; axis: 0 | 1 | 2; at: number }): void {
    const object = this.session.project.objects.find((o) => o.id === cut?.object), copy = object?.instances.find((i) => i.id === cut?.instance);
    this.knife.visible = !!copy && !this.paths.visible;
    if (cut && object && copy) {
      const { min, max } = instanceBounds(object, copy.matrix), origin = this.origin(copy.plate), centre = min.map((v, i) => (v + max[i]!) / 2), size = max.map((v, i) => v - min[i]! + 16);
      centre[cut.axis] = cut.at;
      this.knife.position.set(origin.x + centre[0]!, origin.y + centre[1]!, centre[2]!);
      this.knife.rotation.set(cut.axis === 1 ? Math.PI / 2 : 0, cut.axis === 0 ? Math.PI / 2 : 0, 0);
      this.knife.scale.set(size[cut.axis === 0 ? 2 : 0]!, size[cut.axis === 1 ? 2 : 1]!, 1);
    }
    this.render();
  }
  private empty(group: THREE.Group, geometry: boolean): void {
    group.traverse((child) => { if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) { child.material.dispose(); if (geometry) child.geometry.dispose(); } });
    group.clear();
  }
  sync(): void {
    const { project } = this.session, bed = this.bed, key = `${project.printer}/${project.plates.length}`;
    if (key !== this.plateKey) {
      this.plateKey = key;
      this.empty(this.plates, true);
      project.plates.forEach((_, index) => {
        const at = this.origin(index), points: number[] = [];
        const slab = new THREE.Mesh(new THREE.PlaneGeometry(bed.width, bed.depth), new THREE.MeshBasicMaterial({ color: '#2a323d', side: THREE.DoubleSide }));
        slab.position.set(at.x + bed.width / 2, at.y + bed.depth / 2, -0.15);
        for (let x = 0; x <= bed.width; x += 16) points.push(x, 0, 0, x, bed.depth, 0);
        for (let y = 0; y <= bed.depth; y += 16) points.push(0, y, 0, bed.width, y, 0);
        const grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color: '#3c4756' }));
        grid.position.set(at.x, at.y, -0.05);
        this.plates.add(slab, grid);
      });
    }
    this.empty(this.models, false);
    const overlays = new Map<Marks, Map<number, THREE.BufferGeometry>>(), shown = new Set<Mesh>(), kind = this.brush?.kind ?? 'color';
    for (const object of project.objects) for (const instance of object.instances) {
      const group = new THREE.Group(), at = this.origin(instance.plate), chosen = this.selection?.object === object.id && (this.selection.instance ?? instance.id) === instance.id;
      group.matrixAutoUpdate = false;
      group.matrix.makeTranslation(at.x, at.y, 0).multiply(new THREE.Matrix4().fromArray(instance.matrix));
      for (const part of object.parts) {
        const solid = part.type === 'normal_part', picked = chosen && (!this.selection?.part || this.selection.part === part.id);
        const colour = solid ? project.filaments[(part.filament ?? object.filament) - 1]?.colour ?? '#ffffff' : TINT[part.type as keyof typeof TINT];
        const mesh = new THREE.Mesh(this.geometry(part.mesh), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7, side: THREE.DoubleSide, emissive: picked ? '#c4702a' : '#000000', emissiveIntensity: picked ? 0.35 : 0, transparent: !solid || !instance.printable, opacity: solid ? (instance.printable ? 1 : 0.3) : 0.45, depthWrite: solid }));
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(part.matrix);
        mesh.renderOrder = solid ? 0 : 1;
        mesh.userData = { object: object.id, instance: instance.id, part: part.id, solid };
        group.add(mesh); shown.add(part.mesh);
        const marks = solid ? part.paint?.[kind] : undefined;
        if (!marks) continue;
        const painted = this.overlays.get(marks) ?? overlays.get(marks) ?? this.overlay(part, marks);
        overlays.set(marks, painted);
        for (const [state, geometry] of painted) {
          const cover = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: kind === 'color' ? project.filaments[state - 1]?.colour ?? '#ffffff' : state === 1 ? '#4f8fd6' : '#d4574e', roughness: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, transparent: !instance.printable, opacity: instance.printable ? 1 : 0.3 }));
          cover.matrixAutoUpdate = false; cover.matrix.fromArray(part.matrix); group.add(cover);
        }
      }
      this.models.add(group);
    }
    for (const [marks, painted] of this.overlays) if (!overlays.has(marks)) for (const geometry of painted.values()) geometry.dispose();
    // Undo can bring a mesh back; three.js uploads it again then.
    for (const mesh of this.shown) if (!shown.has(mesh)) this.geometries.get(mesh)?.dispose();
    this.overlays = overlays; this.shown = shown;
    if (!this.gizmo.dragging) this.attach();
    this.render();
  }
  select(selection: Selection | undefined): void { this.selection = selection; this.sync(); }
  setTool(tool: Tool | undefined): void { if (tool) this.gizmo.setMode(tool === 'move' ? 'translate' : tool); this.gizmo.enabled = !!tool; this.gizmo.getHelper().visible = !!tool; this.attach(); }
  private target() {
    const object = this.session.project.objects.find((o) => o.id === this.selection?.object), instance = object?.instances.find((i) => i.id === (this.selection?.instance ?? object.instances[0]?.id));
    return object && instance ? { object, instance, part: object.parts.find((p) => p.id === this.selection?.part) } : undefined;
  }
  private world(instance: { plate: number; matrix: Matrix }): THREE.Matrix4 { const at = this.origin(instance.plate); return new THREE.Matrix4().makeTranslation(at.x, at.y, 0).multiply(new THREE.Matrix4().fromArray(instance.matrix)); }
  private attach(): void {
    const target = this.target();
    if (!target || !this.gizmo.enabled || this.paths.visible) { this.gizmo.detach(); return; }
    const matrix = this.world(target.instance);
    if (target.part) matrix.multiply(new THREE.Matrix4().fromArray(target.part.matrix));
    matrix.decompose(this.proxy.position, this.proxy.quaternion, this.proxy.scale);
    this.proxy.updateMatrixWorld();
    this.gizmo.attach(this.proxy);
  }
  private applyDrag(): void {
    const target = this.target();
    if (!target) return;
    this.proxy.updateMatrix();
    const label = { translate: 'Move', rotate: 'Rotate', scale: 'Scale' }[this.gizmo.mode], group = `drag-${this.drag}`;
    if (target.part) { const local = this.world(target.instance).invert().multiply(this.proxy.matrix).toArray(); this.session.editPart(label, target.part.id, (p) => ({ ...p, matrix: local }), group); return; }
    const at = this.origin(target.instance.plate), matrix = new THREE.Matrix4().makeTranslation(-at.x, -at.y, 0).multiply(this.proxy.matrix).toArray();
    this.session.editObject(label, target.object.id, (o) => ({ ...o, instances: o.instances.map((i) => (i.id === target.instance.id ? { ...i, matrix } : i)) }), group);
  }
  /** After a drag: stand the object on the plate and hand it to the plate it was dropped on. */
  private settle(): void {
    const target = this.target();
    if (!target || target.part) return;
    const b = instanceBounds(target.object, target.instance.matrix), bed = this.bed, from = this.origin(target.instance.plate);
    const cx = from.x + (b.min[0] + b.max[0]) / 2, cy = from.y + (b.min[1] + b.max[1]) / 2;
    const found = this.session.project.plates.findIndex((_, i) => { const o = this.origin(i); return cx >= o.x && cx <= o.x + bed.width && cy >= o.y && cy <= o.y + bed.depth; }), plate = found < 0 ? target.instance.plate : found, to = this.origin(plate);
    const matrix = [...target.instance.matrix]; matrix[12]! += from.x - to.x; matrix[13]! += from.y - to.y; matrix[14]! -= b.min[2];
    this.session.editObject('Move', target.object.id, (o) => ({ ...o, instances: o.instances.map((i) => (i.id === target.instance.id ? { ...i, plate, matrix } : i)) }), `drag-${this.drag}`);
  }
  private pick(event: PointerEvent): void {
    if (this.paths.visible) return;
    const box = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    this.models.updateMatrixWorld(true);
    const hits = ray.intersectObjects(this.models.children, true).filter((h) => h.object.userData['part']), hit = event.altKey ? hits.find((h) => !h.object.userData['solid']) ?? hits[0] : hits.find((h) => h.object.userData['solid']) ?? hits[0];
    const data = hit?.object.userData;
    this.onselect(data ? { object: data['object'], instance: data['instance'], ...(event.altKey || !data['solid'] ? { part: data['part'] } : {}) } : undefined);
  }
  view(name: 'home' | 'top' | 'front' | 'left' | 'right', plate = 0): void {
    const at = this.origin(plate), { width, depth } = this.bed, centre = new THREE.Vector3(at.x + width / 2, at.y + depth / 2, 20), far = Math.max(width, depth) * 1.75;
    const way = { home: [0, -0.8, 0.75], top: [0, -0.001, 1], front: [0, -1, 0.05], left: [-1, 0, 0.05], right: [1, 0, 0.05] }[name];
    this.orbit.target.copy(centre);
    this.camera.position.copy(centre).addScaledVector(new THREE.Vector3(...(way as [number, number, number])).normalize(), far);
    this.orbit.update(); this.render();
  }
  /** Brings the selected object close, or everything when nothing is selected. */
  focus(): void {
    const box = new THREE.Box3();
    this.models.updateMatrixWorld(true);
    for (const group of this.models.children) for (const mesh of group.children) if (!this.selection || mesh.userData['object'] === this.selection.object) box.expandByObject(mesh);
    if (box.isEmpty()) return;
    const ball = box.getBoundingSphere(new THREE.Sphere()), way = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.copy(ball.center); this.camera.position.copy(ball.center).addScaledVector(way, Math.max(40, ball.radius * 3.4)); this.orbit.update(); this.render();
  }
  showToolpath(path: Toolpath | undefined, plate = 0): void {
    for (const child of this.paths.children) (child as THREE.Mesh).geometry.dispose();
    this.pathMaterial?.dispose(); this.pathMaterial = undefined; this.paths.clear();
    this.paths.visible = !!path; this.models.visible = this.aids.visible = !path;
    if (path) {
      const g = new THREE.InstancedBufferGeometry(), box = new THREE.BoxGeometry(1, 1, 1);
      g.index = box.index; g.setAttribute('position', box.getAttribute('position')); g.setAttribute('normal', box.getAttribute('normal'));
      g.setAttribute('a', new THREE.InstancedBufferAttribute(path.starts, 3)); g.setAttribute('b', new THREE.InstancedBufferAttribute(path.ends, 3));
      g.setAttribute('w', new THREE.InstancedBufferAttribute(path.width, 1)); g.setAttribute('h', new THREE.InstancedBufferAttribute(path.height, 1));
      g.setAttribute('kind', new THREE.InstancedBufferAttribute(Float32Array.from(path.feature), 1));
      g.instanceCount = path.feature.length;
      const colours = Array.from({ length: 32 }, (_, i) => new THREE.Color(featureColour(path.features[i] ?? '')));
      this.pathMaterial = new THREE.ShaderMaterial({
        uniforms: { from: { value: 0 }, to: { value: path.feature.length }, colours: { value: colours }, shown: { value: Array.from({ length: 32 }, (_, i) => (i === 0 || path.features[i] === 'Custom' ? 0 : 1)) } },
        vertexShader: `attribute vec3 a; attribute vec3 b; attribute float w; attribute float h; attribute float kind; uniform float from; uniform float to; uniform vec3 colours[32]; uniform float shown[32]; varying vec3 tint; varying vec3 n;
          void main() { int k = int(kind + 0.5); float i = float(gl_InstanceID); vec3 d = b - a; float len = length(d);
            if (i < from || i >= to || shown[k] < 0.5 || len < 1e-5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
            vec3 x = d / len; vec3 side = abs(x.z) > 0.99 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 0.0, 1.0), x)); vec3 up = cross(x, side);
            float wide = k == 0 ? 0.08 : w, tall = k == 0 ? 0.08 : h;
            vec3 p = (a + b) * 0.5 + x * position.x * (len + (k == 0 ? 0.0 : wide * 0.6)) + side * position.y * wide + up * (position.z * tall - (k == 0 ? 0.0 : tall * 0.5));
            n = x * normal.x + side * normal.y + up * normal.z; tint = colours[k]; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
        // three.js expands an #include only when it has a line to itself.
        fragmentShader: `varying vec3 tint; varying vec3 n;
          void main() {
            float light = 0.5 + 0.5 * max(dot(normalize(n), normalize(vec3(-0.4, -0.6, 0.9))), 0.0);
            gl_FragColor = vec4(tint * light, 1.0);
            #include <colorspace_fragment>
          }`,
      });
      const mesh = new THREE.Mesh(g, this.pathMaterial), at = this.origin(plate);
      mesh.frustumCulled = false; mesh.position.set(at.x, at.y, 0);
      this.paths.add(mesh);
    }
    this.attach(); this.render();
  }
  showMoves(from: number, to: number): void { if (!this.pathMaterial) return; this.pathMaterial.uniforms['from']!.value = from; this.pathMaterial.uniforms['to']!.value = to; this.render(); }
  showFeature(index: number, on: boolean): void { if (!this.pathMaterial) return; this.pathMaterial.uniforms['shown']!.value[index] = on ? 1 : 0; this.render(); }
  dispose(): void {
    this.empty(this.plates, true); this.empty(this.models, true); this.showToolpath(undefined); this.empty(this.aids, true);
    this.ruler.geometry.dispose(); this.ruler.material.dispose();
    this.unsubscribe(); this.resize.disconnect(); cancelAnimationFrame(this.frame); this.gizmo.dispose(); this.orbit.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}
