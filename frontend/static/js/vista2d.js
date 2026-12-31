// Cortes axial, coronal y sagital en canvas 2D. Convencion radiologica:
// la derecha del paciente queda a la izquierda de la pantalla.
import { REGIONES } from "./config.js";
import { contornos } from "./contornos.js";
import { estado, avisar, cambiar, moverCursor, limites } from "./estado.js";

// u y v: ejes RAS que van a lo ancho y a lo alto. Los dos se dibujan invertidos.
export const PLANOS = {
  axial: { eje: 2, u: 0, v: 1, nombre: "Axial", letras: ["R", "L", "A", "P"] },
  coronal: { eje: 1, u: 0, v: 2, nombre: "Coronal", letras: ["R", "L", "S", "I"] },
  sagital: { eje: 0, u: 1, v: 2, nombre: "Sagital", letras: ["A", "P", "S", "I"] },
};

const paso = (dims) => [1, dims[0], dims[0] * dims[1]];
let memoria = new Map();     // contornos ya calculados: "quien|plano|corte|valor"
export const olvidarContornos = () => { memoria = new Map(); };

function trazo(quien, mascara, plano, corte, valor) {
  const clave = `${quien}|${plano}|${corte}|${valor}`;
  if (memoria.has(clave)) return memoria.get(clave);
  const { dims } = estado.caso;
  const p = PLANOS[plano], s = paso(dims);
  const nu = dims[p.u], nv = dims[p.v], base = corte * s[p.eje];
  const camino = new Path2D();
  for (const poli of contornos((x, y) => mascara[base + (nu - 1 - x) * s[p.u] + (nv - 1 - y) * s[p.v]] === valor, nu, nv)) {
    poli.forEach(([x, y], i) => (i ? camino.lineTo(x + .5, y + .5) : camino.moveTo(x + .5, y + .5)));
    camino.closePath();
  }
  if (memoria.size > 1500) memoria.clear();
  memoria.set(clave, camino);
  return camino;
}

const lienzo = document.createElement("canvas");
// Imagen en gris de un corte, un pixel por voxel. El fondo (0) queda transparente.
function imagenCorte(plano, corte, serie) {
  const { dims, series } = estado.caso;
  const datos = series[serie].datos;
  const p = PLANOS[plano], s = paso(dims);
  const nu = dims[p.u], nv = dims[p.v], base = corte * s[p.eje];
  lienzo.width = nu; lienzo.height = nv;
  const ctx = lienzo.getContext("2d");
  const img = ctx.createImageData(nu, nv);
  const [a, b] = limites(serie);
  const f = 255 / Math.max(b - a, 1e-6);
  let o = 0;
  for (let y = nv - 1; y >= 0; y--) for (let x = nu - 1; x >= 0; x--, o += 4) {
    const d = datos[base + x * s[p.u] + y * s[p.v]];
    if (d === 0) continue;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = (d - a) * f;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return lienzo;
}

// Dibuja imagen + segmentacion en unidades de voxel; ctx ya trae escala y posicion.
// grosor: ancho de linea en voxeles. desde: x a partir de donde se ve la segmentacion.
export function dibujarCorte(ctx, plano, corte, { grosor = 0.5, desde = null, experto = false, solo = null, alfa = null } = {}) {
  const { caso, regiones, opacidadEtiqueta, serie } = estado;
  const p = PLANOS[plano], nu = caso.dims[p.u], nv = caso.dims[p.v];
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(imagenCorte(plano, corte, serie), 0, 0);
  ctx.save();
  if (desde !== null) { ctx.beginPath(); ctx.rect(desde, -1, nu * 2, nv + 2); ctx.clip(); }
  ctx.lineJoin = "round";
  for (const r of REGIONES) {
    const e = regiones[r.id];
    if (solo ? !solo.includes(r.id) : !e.visible) continue;
    const camino = trazo("modelo", caso.mascara, plano, corte, r.valor);
    const op = e.opacidad * opacidadEtiqueta * (alfa ? alfa[r.id] ?? 1 : 1);
    if (e.modo2d !== "contorno") {
      ctx.globalAlpha = op * (e.modo2d === "ambos" ? 0.42 : 0.6);
      ctx.fillStyle = r.color;
      ctx.fill(camino, "evenodd");
    }
    if (e.modo2d !== "relleno") {
      ctx.globalAlpha = op;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = grosor;
      ctx.stroke(camino);
    }
  }
  if (experto && caso.referencia) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = grosor;
    for (const r of REGIONES) if (regiones[r.id].visible) ctx.stroke(trazo("experto", caso.referencia, plano, corte, r.valor));
  }
  ctx.restore();
}

export class Corte {
  constructor(caja, plano, { alAmpliar }) {
    this.plano = plano;
    this.p = PLANOS[plano];
    this.canvas = caja.querySelector("canvas");
    this.rango = caja.querySelector("input[type=range]");
    this.texto = caja.querySelector("output");
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("role", "img");
    this.escalaPixel = null;
    this.rango.addEventListener("input", () => moverCursor(this.p.eje, Number(this.rango.value)));
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (estado.caso) moverCursor(this.p.eje, estado.cursor[this.p.eje] + (e.deltaY < 0 ? 1 : -1));
    }, { passive: false });
    this.canvas.addEventListener("dblclick", () => alAmpliar(plano));
    this.canvas.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 1, ArrowRight: 1, PageUp: 10, ArrowDown: -1, ArrowLeft: -1, PageDown: -10 }[e.key];
      if (d) { e.preventDefault(); moverCursor(this.p.eje, estado.cursor[this.p.eje] + d); }
      if (e.key === "Enter") alAmpliar(plano);
    });
    let arrastre = null;
    this.canvas.addEventListener("pointerdown", (e) => {
      if (!estado.caso || e.button) return;
      this.canvas.setPointerCapture(e.pointerId);
      const x = this.aVoxel(e)[0];
      arrastre = estado.cortina && Math.abs(x - this.xCortina()) * this.t.sx < 16 ? "cortina" : "mira";
      this.mover(e, arrastre);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (arrastre) this.mover(e, arrastre);
      else if (estado.caso && this.t) {
        const cerca = estado.cortina && Math.abs(this.aVoxel(e)[0] - this.xCortina()) * this.t.sx < 16;
        this.canvas.style.cursor = cerca ? "ew-resize" : "crosshair";
      }
    });
    for (const t of ["pointerup", "pointercancel"]) this.canvas.addEventListener(t, () => { arrastre = null; });
    new ResizeObserver(avisar).observe(this.canvas);
  }

  aVoxel(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left - this.t.x) / this.t.sx, (e.clientY - r.top - this.t.y) / this.t.sy];
  }

  xCortina() { return this.area.x0 + estado.cortinaX * (this.area.x1 - this.area.x0); }

  mover(e, que) {
    const [x, y] = this.aVoxel(e);
    if (que === "cortina") {
      cambiar({ cortinaX: Math.min(1, Math.max(0, (x - this.area.x0) / (this.area.x1 - this.area.x0))) });
      return;
    }
    moverCursor(this.p.u, estado.caso.dims[this.p.u] - 0.5 - x);
    moverCursor(this.p.v, estado.caso.dims[this.p.v] - 0.5 - y);
  }

  // Encuadre fijo sobre el cerebro (no sobre todo el volumen) para verlo mas grande
  encuadre(w, h, margen) {
    const { dims, spacing, caja } = estado.caso;
    const { u, v } = this.p;
    const m = 3;
    const a = { x0: dims[u] - 1 - caja[u][1] - m, x1: dims[u] - caja[u][0] + m, y0: dims[v] - 1 - caja[v][1] - m, y1: dims[v] - caja[v][0] + m };
    const k = Math.min((w - margen * 2) / ((a.x1 - a.x0) * spacing[u]), (h - margen * 2) / ((a.y1 - a.y0) * spacing[v]));
    const sx = k * spacing[u], sy = k * spacing[v];
    this.area = a;
    this.t = { sx, sy, x: w / 2 - sx * (a.x0 + a.x1) / 2, y: h / 2 - sy * (a.y0 + a.y1) / 2 };
    return this.t;
  }

  dibujar({ mira = true, alfa = null } = {}) {
    const c = this.canvas, w = c.clientWidth, h = c.clientHeight;
    if (!estado.caso || !w || !h) return;
    const { caso, cursor } = estado;
    const { u, v, eje, nombre, letras } = this.p;
    const corte = cursor[eje], n = caso.dims[eje];
    this.rango.max = n - 1;
    this.rango.value = corte;
    this.texto.textContent = `${corte + 1} / ${n}`;
    c.setAttribute("aria-label", `Corte ${nombre.toLowerCase()} ${corte + 1} de ${n}`);
    const dpr = this.escalaPixel || window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const t = this.encuadre(w, h, rem * 1.5);
    const aplicar = () => ctx.setTransform(t.sx * dpr, 0, 0, t.sy * dpr, t.x * dpr, t.y * dpr);
    aplicar();
    dibujarCorte(ctx, this.plano, corte, {
      grosor: 1.6 / t.sx, desde: estado.cortina ? this.xCortina() : null, experto: estado.experto, alfa,
    });

    const X = (i) => t.x + t.sx * (caso.dims[u] - 0.5 - i), Y = (j) => t.y + t.sy * (caso.dims[v] - 0.5 - j);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (mira) {
      const x = X(cursor[u]), y = Y(cursor[v]);
      ctx.strokeStyle = "rgba(255,255,255,.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x, y - 7); ctx.moveTo(x, y + 7); ctx.lineTo(x, h);
      ctx.moveTo(0, y); ctx.lineTo(x - 7, y); ctx.moveTo(x + 7, y); ctx.lineTo(w, y);
      ctx.stroke();
    }
    const d = caso.medidas?.diametros;
    if (estado.medidas && d && this.plano === "axial" && d.z === corte) {
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      for (const [[ax, ay], [bx, by]] of [d.lineaMayor, d.lineaPerpendicular]) {
        ctx.beginPath(); ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(bx), Y(by)); ctx.stroke();
        for (const [px, py] of [[ax, ay], [bx, by]]) { ctx.beginPath(); ctx.arc(X(px), Y(py), 3, 0, 7); ctx.fillStyle = "#fff"; ctx.fill(); }
      }
    }
    const fuente = getComputedStyle(document.body).fontFamily;
    const rotulo = (s, x, y, alinear, peso = 600) => {
      ctx.font = `${peso} ${rem}px ${fuente}`;
      ctx.textAlign = alinear; ctx.textBaseline = "middle";
      ctx.lineWidth = 4; ctx.strokeStyle = "rgba(5,6,9,.85)"; ctx.strokeText(s, x, y);
      ctx.fillStyle = "#e9ebf0"; ctx.fillText(s, x, y);
    };
    if (estado.cortina) {
      const x = t.x + t.sx * this.xCortina();
      ctx.fillStyle = "#fff"; ctx.fillRect(x - 1, 0, 2, h);
      ctx.beginPath(); ctx.arc(x, h / 2, 11, 0, 7); ctx.fill();
      ctx.strokeStyle = "#111"; ctx.lineWidth = 2; ctx.beginPath();
      ctx.moveTo(x - 3, h / 2 - 4); ctx.lineTo(x - 7, h / 2); ctx.lineTo(x - 3, h / 2 + 4);
      ctx.moveTo(x + 3, h / 2 - 4); ctx.lineTo(x + 7, h / 2); ctx.lineTo(x + 3, h / 2 + 4); ctx.stroke();
      if (w > 420) {
        rotulo("Sin segmentar", x - 18, h - rem * 2.2, "right", 500);
        rotulo("Segmentada", x + 18, h - rem * 2.2, "left", 500);
      }
    }
    if (estado.experto && caso.referencia && w > 420) rotulo("Blanco: especialista. Color: modelo.", rem, rem * 1.4, "left", 500);
    if (caso.orientado) {
      rotulo(letras[0], rem * .9, h / 2, "center"); rotulo(letras[1], w - rem * .9, h / 2, "center");
      rotulo(letras[2], w / 2, rem * .9, "center"); rotulo(letras[3], w / 2, h - rem * .9, "center");
    }
  }
}

// Un corte axial con fondo transparente, para la presentacion
export function exportarCorte(corte, solo, lado = 1600) {
  const { dims, spacing, caja } = estado.caso;
  const c = document.createElement("canvas");
  const m = 4;
  const w = caja[0][1] - caja[0][0] + 1 + 2 * m, h = caja[1][1] - caja[1][0] + 1 + 2 * m;
  const k = lado / Math.max(w * spacing[0], h * spacing[1]);
  c.width = Math.round(w * spacing[0] * k); c.height = Math.round(h * spacing[1] * k);
  const ctx = c.getContext("2d");
  ctx.setTransform(k * spacing[0], 0, 0, k * spacing[1], -k * spacing[0] * (dims[0] - 1 - caja[0][1] - m), -k * spacing[1] * (dims[1] - 1 - caja[1][1] - m));
  dibujarCorte(ctx, "axial", corte, { grosor: 0.5, solo });
  return c;
}
