import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { instanceBounds, plateOrigin, type Matrix, type Mesh, type StudioSession, type Toolpath } from '../core';

export type Tool = 'move' | 'rotate' | 'scale';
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
  private down?: { x: number; y: number };
  onselect: (selection: Selection | undefined) => void = () => undefined;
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
    this.scene.add(new THREE.HemisphereLight('#f2f5fa', '#39424f', 1.6), sun, this.plates, this.models, this.paths, this.proxy, this.gizmo.getHelper());
    const canvas = this.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Build plates');
    canvas.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', (e) => { if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 4 && e.button === 0 && !this.gizmo.dragging && !this.gizmo.axis) this.pick(e); });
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
  sync(): void {
    const { project } = this.session, bed = this.bed, key = `${project.printer}/${project.plates.length}`;
    if (key !== this.plateKey) {
      this.plateKey = key;
      this.plates.clear();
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
    this.models.clear();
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
        group.add(mesh);
      }
      this.models.add(group);
    }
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
    const hits = ray.intersectObjects(this.models.children, true), hit = event.altKey ? hits.find((h) => !h.object.userData['solid']) ?? hits[0] : hits.find((h) => h.object.userData['solid']) ?? hits[0];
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
    this.paths.visible = !!path; this.models.visible = !path;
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
  dispose(): void { this.unsubscribe(); this.resize.disconnect(); cancelAnimationFrame(this.frame); this.gizmo.dispose(); this.orbit.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}
