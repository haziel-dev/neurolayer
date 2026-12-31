// Estado unico de la pantalla de trabajo. El panel de capas lo cambia y todas las
// vistas (2D y 3D) se dibujan a partir de el: por eso siempre coinciden.
import { REGIONES } from "./config.js";

export const VISTA_INICIAL = () => ({
  serie: "flair",
  ventana: {},                        // {serie: {brillo, contraste}} de -100 a 100
  regiones: Object.fromEntries(REGIONES.map((r) => [r.id, {
    visible: true, opacidad: 1, modo2d: "ambos", modo3d: r.id === "necrosis" ? "solida" : "translucida",
  }])),
  opacidadEtiqueta: 1,
  opacidadCerebro: 0.35,
  plano: null,                        // null | "axial" | "coronal" | "sagital"
  separar: 0,                         // 0 a 1, solo visual
  cortina: false, cortinaX: 0.5,
  experto: false,
  medidas: false,                     // lineas del diametro sobre el corte
});

export const estado = { caso: null, cursor: [0, 0, 0], ...VISTA_INICIAL() };

const oyentes = new Set();
export const alCambiar = (f) => oyentes.add(f);
let pendiente = false;
export function avisar() {
  if (pendiente) return;
  pendiente = true;
  requestAnimationFrame(() => { pendiente = false; oyentes.forEach((f) => f()); });
}
export function cambiar(cambios) { Object.assign(estado, cambios); avisar(); }
export function cambiarRegion(id, cambios) { Object.assign(estado.regiones[id], cambios); avisar(); }
export function moverCursor(eje, valor) {
  const n = estado.caso.dims[eje];
  estado.cursor[eje] = Math.min(n - 1, Math.max(0, Math.round(valor)));
  avisar();
}
// Limites de la serie en pantalla, a partir de la ventana automatica
export function limites(serie = estado.serie) {
  const { min, max } = estado.caso.series[serie].ventana;
  const { brillo = 0, contraste = 0 } = estado.ventana[serie] || {};
  const ancho = (max - min) * 2 ** (-contraste / 50);
  const centro = (min + max) / 2 - (brillo / 100) * (max - min);
  return [centro - ancho / 2, centro + ancho / 2];
}
