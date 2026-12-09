// Three.js viewport: the body mesh, per-vertex colours, site markers, picking, views and still renders.
import * as THREE from '../vendor/three/three.module.min.js';
import { OrbitControls } from '../vendor/three/addons/OrbitControls.js';

// sRGB 0..255 -> linear 0..1 lookup, because three.js treats vertex colours as linear
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
export const toLinear = v => LIN[Math.max(0, Math.min(255, Math.round(v)))];

const VIEWS = { front: 0, right: -Math.PI / 2, back: Math.PI, left: Math.PI / 2 };

export class Viewer {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.05, 20);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c0cc, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(1.5, 3, 4);
    this.camera.add(key); // light follows the camera so every side reads the same
    const rim = new THREE.DirectionalLight(0xffffff, 0.35);
    rim.position.set(-2, 1, -1);
    this.camera.add(rim);
    this.scene.add(this.camera);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 9;
    this.controls.addEventListener('change', () => this.requestRender());
    this.markers = new THREE.Group();
    this.scene.add(this.markers);
    this.raycaster = new THREE.Raycaster();
    this.onRender = null;
    this.needs = true;
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      const moved = this.controls.update();
      if (this.needs || moved) { this.needs = false; this.renderer.render(this.scene, this.camera); if (this.onRender) this.onRender(); }
    };
    loop();
  }

  requestRender() { this.needs = true; }

  resize() {
    const w = this.host.clientWidth || 600, h = this.host.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  setBody(body) {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(body.positions, 3));
    g.setIndex(new THREE.BufferAttribute(body.indices, 1));
    g.computeVertexNormals();
    this.colours = new Float32Array(body.positions.length).fill(0.7);
    g.setAttribute('color', new THREE.BufferAttribute(this.colours, 3));
    if (!this.material) this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
    this.mesh = new THREE.Mesh(g, this.material);
    this.scene.add(this.mesh);
    this.body = body;
    this.centre = new THREE.Vector3(0, body.min[1] + body.height * 0.5, 0);
    this.setView('front', true);
  }

  /** rgb: Float32Array of linear colours, 3 per vertex */
  setColours(rgb) {
    this.colours.set(rgb);
    this.mesh.geometry.attributes.color.needsUpdate = true;
    this.requestRender();
  }

  setView(name, instant) {
    const az = VIEWS[name] ?? 0;
    const dist = this.body ? this.body.height * 2.55 : 4.4;
    this.controls.target.copy(this.centre);
    this.camera.position.set(this.centre.x + Math.sin(az) * dist, this.centre.y + 0.05, this.centre.z + Math.cos(az) * dist);
    this.camera.lookAt(this.centre);
    this.controls.update();
    this.requestRender();
  }

  setRotateEnabled(on) {
    // in paint/point modes the left button belongs to the tool; right button still orbits
    this.controls.mouseButtons = on
      ? { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
      : { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  }

  /** Nearest vertex under the pointer, or null. */
  pick(clientX, clientY) {
    if (!this.mesh) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObject(this.mesh, false)[0];
    if (!hit) return null;
    const p = this.body.positions;
    let best = -1, bd = Infinity;
    for (const v of [hit.face.a, hit.face.b, hit.face.c]) {
      const d = (p[3 * v] - hit.point.x) ** 2 + (p[3 * v + 1] - hit.point.y) ** 2 + (p[3 * v + 2] - hit.point.z) ** 2;
      if (d < bd) { bd = d; best = v; }
    }
    return { vertex: best, point: hit.point };
  }

  vertexPosition(v) {
    const p = this.body.positions;
    return new THREE.Vector3(p[3 * v], p[3 * v + 1], p[3 * v + 2]);
  }

  vertexNormal(v) {
    const n = this.mesh.geometry.attributes.normal.array;
    return new THREE.Vector3(n[3 * v], n[3 * v + 1], n[3 * v + 2]);
  }

  /** markers: [{ vertex, colour: css, selected }] */
  setMarkers(markers) {
    for (const m of this.markers.children) m.geometry.dispose();
    this.markers.clear();
    if (!this.sphere) this.sphere = new THREE.SphereGeometry(1, 16, 12);
    for (const m of markers) {
      const pos = this.vertexPosition(m.vertex).add(this.vertexNormal(m.vertex).multiplyScalar(0.004));
      if (m.mirrored) {
        // hollow marker: a navy ring with a white centre, so copies never look measured
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.0055, 0.0095, 24), new THREE.MeshBasicMaterial({ color: 0x1E2A78, side: THREE.DoubleSide }));
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0055, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
        for (const g of [ring, dot]) { g.position.copy(pos); g.lookAt(pos.clone().add(this.vertexNormal(m.vertex))); this.markers.add(g); }
        continue;
      }
      const ball = new THREE.Mesh(this.sphere, new THREE.MeshBasicMaterial({ color: m.selected ? 0xD2456A : 0x1E2A78 }));
      ball.scale.setScalar(m.selected ? 0.011 : 0.0075);
      ball.position.copy(pos);
      this.markers.add(ball);
      if (m.selected) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.016, 0.021, 32), new THREE.MeshBasicMaterial({ color: 0xD2456A, side: THREE.DoubleSide }));
        ring.position.copy(pos);
        ring.lookAt(pos.clone().add(this.vertexNormal(m.vertex)));
        this.markers.add(ring);
      }
    }
    this.requestRender();
  }

  /** Screen position of a vertex in CSS pixels, and whether it faces the camera. */
  project(v, camera = this.camera, w = this.host.clientWidth, h = this.host.clientHeight) {
    const p = this.vertexPosition(v);
    const n = this.vertexNormal(v);
    const toCam = camera.position.clone().sub(p).normalize();
    const s = p.clone().project(camera);
    const dot = n.dot(toCam);
    return { x: (s.x + 1) / 2 * w, y: (1 - s.y) / 2 * h, facing: dot > 0.15, dot };
  }

  /**
   * Render one view to an image for the figure. Orthographic, so front and back share a scale.
   * Returns { url, width, height, project(v) }.
   */
  still(view, width, height) {
    if (!this.stillRenderer) {
      this.stillRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.stillRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    const r = this.stillRenderer;
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    r.setClearColor(0xffffff, 0);
    const b = this.body;
    const halfH = b.height * 0.54, halfW = halfH * (width / height);
    const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 20);
    const az = VIEWS[view] ?? 0;
    cam.position.set(Math.sin(az) * 5, this.centre.y, Math.cos(az) * 5);
    cam.lookAt(this.centre.x, this.centre.y, this.centre.z);
    cam.updateMatrixWorld();
    const lights = [new THREE.DirectionalLight(0xffffff, 1.1), new THREE.DirectionalLight(0xffffff, 0.35)];
    lights[0].position.set(1.5, 3, 4); lights[1].position.set(-2, 1, -1);
    lights.forEach(l => cam.add(l));
    this.scene.add(cam);
    const markersVisible = this.markers.visible;
    this.markers.visible = false;
    r.render(this.scene, cam);
    this.markers.visible = markersVisible;
    const url = r.domElement.toDataURL('image/png');
    this.scene.remove(cam);
    return { url, width, height, project: v => this.project(v, cam, width, height) };
  }
}
