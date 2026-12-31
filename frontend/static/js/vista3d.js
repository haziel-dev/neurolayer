// Vista 3D con three.js: superficies de cada region, cerebro translucido y plano de corte.
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { REGIONES } from "./config.js";
import { estado, cambiar, moverCursor } from "./estado.js";
import { PLANOS, dibujarCorte } from "./vista2d.js";

const VERTICE = `
  varying vec3 vN; varying vec3 vV; varying vec3 vMundo;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vMundo = w.xyz;
    vec4 v = viewMatrix * w;
    vV = -v.xyz;
    vN = normalMatrix * normal;
    gl_Position = projectionMatrix * v;
  }`;
const FRAGMENTO = `
  uniform vec3 color; uniform float alfa; uniform float velo; uniform vec4 corte; uniform bool cortar;
  varying vec3 vN; varying vec3 vV; varying vec3 vMundo;
  void main() {
    if (cortar && dot(corte.xyz, vMundo) > corte.w) discard;
    vec3 n = normalize(vN), v = normalize(vV);
    if (!gl_FrontFacing) n = -n;
    float frente = max(dot(n, normalize(vec3(-0.45, 0.7, 0.75))), 0.0);
    float relleno = max(dot(n, normalize(vec3(0.8, -0.2, 0.4))), 0.0);
    float brillo = pow(max(dot(n, normalize(normalize(vec3(-0.45, 0.7, 0.75)) + v)), 0.0), 40.0);
    vec3 c = color * (0.30 + 0.72 * frente + 0.20 * relleno) + 0.16 * brillo;
    float orilla = pow(1.0 - abs(dot(n, v)), 1.6);
    float a = mix(alfa, alfa * (0.35 + 1.5 * orilla), velo);
    gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
    #include <colorspace_fragment>
  }`;

const VISTAS = { frontal: [0, 0.06, -1], lateral: [1, 0.06, 0], superior: [0, 1, 0.001], inferior: [0, -1, 0.001] };
const INICIAL = [0.75, 0.38, -0.8];

export class Vista3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0, 0);
    this.escena = new THREE.Scene();
    this.camara = new THREE.PerspectiveCamera(28, 1, 10, 3000);
    this.controles = new OrbitControls(this.camara, canvas);
    this.controles.enableDamping = true;
    this.controles.dampingFactor = 0.12;
    this.controles.minDistance = 90;
    this.controles.maxDistance = 1200;
    this.controles.addEventListener("change", () => { this.sucio = true; });
    this.mallas = {};
    this.entrada = null;         // animacion de entrada: {t0, alfa}
    this.corteUniforme = { value: new THREE.Vector4() };
    this.cortar = { value: false };
    this.radio = 100;
    this.eje = new THREE.Vector3(1, 0, 0);

    // imagen de resonancia sobre el plano de corte
    this.lienzo = document.createElement("canvas");
    this.textura = new THREE.CanvasTexture(this.lienzo);
    this.textura.colorSpace = THREE.SRGBColorSpace;
    this.hoja = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
      map: this.textura, side: THREE.DoubleSide, transparent: true, alphaTest: 0.5, toneMapped: false,
    }));
    this.hoja.visible = false;
    this.hoja.renderOrder = -1;
    this.escena.add(this.hoja);

    let inicio = null;
    canvas.addEventListener("pointerdown", (e) => { inicio = [e.clientX, e.clientY]; this.saltarEntrada(); });
    canvas.addEventListener("pointerup", (e) => {
      if (inicio && Math.hypot(e.clientX - inicio[0], e.clientY - inicio[1]) < 5 && e.button === 0) this.elegir(e);
      inicio = null;
    });
    canvas.addEventListener("wheel", () => this.saltarEntrada(), { passive: true });
    canvas.tabIndex = 0;
    canvas.addEventListener("keydown", (e) => {
      const g = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key];
      if (g) { e.preventDefault(); this.girar(...g); }
      if (e.key === "+" || e.key === "-") this.acercar(e.key === "+" ? 0.9 : 1.1);
    });
    new ResizeObserver(() => { this.medir(); this.dibujar(); }).observe(canvas);
    const ciclo = () => {
      requestAnimationFrame(ciclo);
      if (this.manual) return;
      if (this.entrada) this.pasoEntrada((performance.now() - this.entrada.t0) / 1000);
      this.controles.update();
      if (this.sucio) this.dibujar();
    };
    ciclo();
  }

  medir(ancho = this.canvas.clientWidth, alto = this.canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
    if (!ancho || !alto) return;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(ancho, alto, false);
    this.camara.aspect = ancho / alto;
    this.camara.updateProjectionMatrix();
    this.sucio = true;
  }

  limpiar() {
    for (const m of Object.values(this.mallas)) { m.grupo.removeFromParent(); m.geo.dispose(); }
    this.mallas = {};
    this.sucio = true;
  }

  // Cada superficie se dibuja dos veces: primero solo profundidad y luego color. Asi una
  // superficie translucida muestra una sola capa limpia, sin sus caras internas.
  poner(nombre, malla) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(malla.posiciones, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(malla.normales, 3));
    geo.setIndex(new THREE.BufferAttribute(malla.triangulos, 1));
    geo.computeBoundingSphere();
    const r = REGIONES.find((x) => x.id === nombre);
    const uniformes = {
      color: { value: new THREE.Color(r ? r.color : "#e4e8f4") }, alfa: { value: 1 }, velo: { value: 0 },
      corte: this.corteUniforme, cortar: this.cortar,
    };
    const base = { vertexShader: VERTICE, fragmentShader: FRAGMENTO, uniforms: uniformes, side: THREE.DoubleSide };
    const fondo = new THREE.Mesh(geo, new THREE.ShaderMaterial({ ...base, colorWrite: false, transparent: true }));
    const color = new THREE.Mesh(geo, new THREE.ShaderMaterial({ ...base, transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth }));
    const orden = { necrosis: 0, realce: 2, edema: 4, cerebro: 6 }[nombre];
    fondo.renderOrder = orden; color.renderOrder = orden + 1;
    const grupo = new THREE.Group();
    grupo.add(fondo, color);
    this.escena.add(grupo);
    this.mallas[nombre] = { grupo, geo, uniformes, fondo, color };
    if (nombre === "cerebro") {
      this.radio = geo.boundingSphere.radius;
      this.centro = geo.boundingSphere.center.clone();
      this.reiniciarCamara();
    }
    this.sucio = true;
  }

  colocar(direccion) {
    const d = new THREE.Vector3(...direccion).normalize();
    const mitad = Math.tan(THREE.MathUtils.degToRad(this.camara.fov / 2)) * Math.min(1, this.camara.aspect);
    const centro = this.centro || new THREE.Vector3();
    this.controles.target.copy(centro);
    this.camara.position.copy(centro).addScaledVector(d, (this.radio * 0.98) / Math.sin(Math.atan(mitad)));
    this.controles.update();
    this.sucio = true;
  }
  vista(nombre) { this.saltarEntrada(); this.colocar(VISTAS[nombre]); }
  reiniciarCamara() { this.colocar(INICIAL); }
  girar(az, el) {
    const o = this.camara.position.clone().sub(this.controles.target);
    const e = new THREE.Spherical().setFromVector3(o);
    e.theta += az; e.phi = Math.min(3.1, Math.max(0.04, e.phi - el));
    this.camara.position.setFromSpherical(e).add(this.controles.target);
    this.controles.update(); this.sucio = true;
  }
  acercar(f) {
    this.camara.position.sub(this.controles.target).multiplyScalar(f).add(this.controles.target);
    this.controles.update(); this.sucio = true;
  }
  // Direccion en que se separan las capas: horizontal segun la camara al empezar a separar
  fijarEje() { this.eje.setFromMatrixColumn(this.camara.matrixWorld, 0).setY(0).normalize(); }

  aEscena(eje, indice) {
    const { dims, spacing } = estado.caso;
    const mm = (indice - (dims[eje] - 1) / 2) * spacing[eje];
    return eje === 1 ? -mm : mm;
  }

  actualizar() {
    if (!estado.caso) return;
    const { regiones, opacidadEtiqueta, opacidadCerebro, separar, plano } = estado;
    const animar = (n) => (this.entrada ? this.entrada.alfa[n] ?? 0 : 1);
    REGIONES.forEach((r, i) => {
      const m = this.mallas[r.id];
      if (!m) return;
      const e = regiones[r.id];
      const a = e.opacidad * opacidadEtiqueta * (e.modo3d === "solida" ? 1 : r.id === "edema" ? 0.42 : 0.6) * animar(r.id);
      m.uniformes.alfa.value = a;
      m.uniformes.velo.value = e.modo3d === "solida" ? 0 : 0.55;
      m.grupo.visible = e.visible && a > 0.01;
      m.grupo.position.copy(this.eje).multiplyScalar((i - 1) * separar * this.radio * 0.85);
    });
    const c = this.mallas.cerebro;
    if (c) {
      const a = opacidadCerebro * animar("cerebro") * (1 - 0.6 * separar);
      c.uniformes.alfa.value = a;
      c.uniformes.velo.value = 1 - opacidadCerebro ** 3;
      c.grupo.visible = a > 0.01;
    }
    this.cortar.value = Boolean(plano);
    this.hoja.visible = Boolean(plano);
    if (plano) this.pintarHoja(plano);
    this.sucio = true;
  }

  pintarHoja(plano) {
    const { caso: { dims, spacing }, cursor } = estado;
    const p = PLANOS[plano], k = 4;
    const nu = dims[p.u], nv = dims[p.v];
    if (this.lienzo.width !== nu * k || this.lienzo.height !== nv * k) {
      this.lienzo.width = nu * k; this.lienzo.height = nv * k;
      this.textura.dispose();
    }
    const ctx = this.lienzo.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, nu * k, nv * k);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    dibujarCorte(ctx, plano, cursor[p.eje], { grosor: 0.7, solo: estado.separar > 0 ? [] : null });
    this.textura.needsUpdate = true;
    // esquinas del corte; a lo ancho y a lo alto los ejes van invertidos (ver vista2d.js)
    const h = (e) => (dims[e] * spacing[e]) / 2;
    const w = this.aEscena(p.eje, cursor[p.eje]);
    const punto = (u, v) => {
      const r = []; r[p.u] = u * h(p.u); r[p.v] = v * h(p.v);
      const q = [r[0] ?? 0, r[2] ?? 0, -(r[1] ?? 0)];
      q[[0, 2, 1][p.eje]] = w;
      return q;
    };
    const g = this.hoja.geometry;
    g.setAttribute("position", new THREE.Float32BufferAttribute([...punto(1, 1), ...punto(-1, 1), ...punto(-1, -1), ...punto(1, -1)], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeBoundingSphere();
    this.planoEje = [0, 2, 1][p.eje];
    this.planoPos = w;
  }

  dibujar() {
    this.sucio = false;
    if (this.cortar.value) {     // se quita siempre la mitad que da a la camara
      const lado = this.camara.position.getComponent(this.planoEje) >= this.planoPos ? 1 : -1;
      const n = new THREE.Vector4(0, 0, 0, lado * this.planoPos + 0.05);
      n.setComponent(this.planoEje, lado);
      this.corteUniforme.value.copy(n);
    }
    this.renderer.render(this.escena, this.camara);
  }

  // Clic en una region: la mira 2D salta a ese punto. Si hay varias, gana la mas opaca.
  elegir(e) {
    if (!estado.caso) return;
    const r = this.canvas.getBoundingClientRect();
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camara);
    const q = this.corteUniforme.value;
    let mejor = null;
    for (const reg of REGIONES) {
      const m = this.mallas[reg.id];
      if (!m?.grupo.visible) continue;
      const choque = rayo.intersectObject(m.color).find((h) => !this.cortar.value || q.x * h.point.x + q.y * h.point.y + q.z * h.point.z <= q.w);
      if (!choque) continue;
      const a = m.uniformes.alfa.value;
      if (!mejor || a > mejor.a + 0.05 || (Math.abs(a - mejor.a) <= 0.05 && choque.distance < mejor.d)) {
        mejor = { a, d: choque.distance, p: choque.point.clone().sub(m.grupo.position) };
      }
    }
    if (!mejor) return;
    const { dims, spacing } = estado.caso;
    [mejor.p.x, -mejor.p.z, mejor.p.y].forEach((mm, k) => moverCursor(k, mm / spacing[k] + (dims[k] - 1) / 2));
  }

  // Entrada: cerebro, edema, realce, necrosis y un giro lento. 3.8 s; se puede saltar.
  animarEntrada() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.reiniciarCamara();
    this.entrada = { t0: performance.now(), alfa: {}, giro: 0 };
    this.girar(-0.9, 0);
    this.entrada.giro = -0.9;
    this.pasoEntrada(0);
  }
  pasoEntrada(t) {
    if (!this.entrada) return;
    const s = (a, b) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
    this.entrada.alfa = { cerebro: s(0, 0.9), edema: s(0.8, 1.6), realce: s(1.6, 2.4), necrosis: s(2.3, 3) };
    const giro = -0.9 * (1 - s(0, 3.8));
    const paso = giro - this.entrada.giro;
    this.entrada.giro = giro;
    this.girar(paso, 0);
    if (t >= 3.8) this.entrada = null;
    this.actualizar();
  }
  saltarEntrada() { if (this.entrada) this.pasoEntrada(3.8); }

  // PNG del 3D sin interfaz y con fondo transparente
  exportar(ancho = 2400, alto = 2000) {
    this.saltarEntrada();
    this.medir(ancho, alto, 1);
    this.dibujar();
    const c = document.createElement("canvas");
    c.width = ancho; c.height = alto;
    c.getContext("2d").drawImage(this.canvas, 0, 0);
    this.medir(); this.dibujar();
    return c;
  }
}
