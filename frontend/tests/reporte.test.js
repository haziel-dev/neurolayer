import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leerNifti, aMascara } from "../static/js/nifti.js";
import * as R from "../static/js/reporte.js";
import { contornos } from "../static/js/contornos.js";

const abrir = async (n) => {
  const b = readFileSync(new URL(`../static/demo/paciente_01_${n}.nii.gz`, import.meta.url));
  return leerNifti(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const [pred, seg, flair] = await Promise.all(["prediccion", "seg", "flair"].map(abrir));
const m = R.medir({ mascara: aMascara(pred), referencia: aMascara(seg), imagen: flair.datos, dims: pred.dims, spacing: pred.spacing });

test("paciente_01: volumenes y relaciones", () => {
  const v = m.volumen;
  assert.equal(v.ml.necrosis.toFixed(2), "2.78");
  assert.equal(v.ml.edema.toFixed(2), "44.94");
  assert.equal(v.ml.realce.toFixed(2), "19.07");
  assert.equal(v.completo.toFixed(2), "66.79");
  assert.equal(v.nucleo.toFixed(2), "21.85");
  assert.equal(R.pct(v.porcentaje.edema), "67.3%");
  assert.equal(R.pct(v.necrosisEnNucleo), "12.7%");
  assert.equal(v.edemaNucleo.toFixed(2), "2.06");
});

test("paciente_01: Dice igual al de la presentacion", () => {
  assert.equal(m.dice.realce.toFixed(3), "0.779");
  assert.equal(m.dice.edema.toFixed(3), "0.733");
  assert.equal(m.dice.necrosis.toFixed(3), "0.612");
});

test("componentes suman el total de voxeles", () => {
  const total = Object.values(m.volumen.voxeles).reduce((a, b) => a + b);
  assert.equal(m.componentes.reduce((a, c) => a + c.voxeles, 0), total);
});

// Cubo sintetico de 100 x 100 x 40 con cerebro simetrico
const dims = [100, 100, 40], sp = [1, 1, 2];
const caja = (x0, x1, y0, y1, z0, z1, valor, base = new Uint8Array(400000)) => {
  for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) base[x + 100 * (y + 100 * z)] = valor;
  return base;
};
const cerebro = caja(10, 89, 10, 89, 5, 35, 1);

test("diametro, perpendicular y voxel no cubico", () => {
  const mk = caja(60, 79, 40, 44, 10, 12, 4);
  const d = R.diametros(mk, dims, sp);
  assert.ok(Math.abs(d.mayor - Math.hypot(20, 5)) < 1e-6);
  assert.ok(d.perpendicular > 4 && d.perpendicular < 8);
  assert.equal(R.volumenes(mk, sp).ml.realce, 0.6);   // 300 voxeles x 2 mm3
});

test("lado del paciente: x crece hacia la derecha", () => {
  const media = R.lineaMedia(cerebro, dims, sp);
  assert.ok(Math.abs(media.x - 49.5) < 1);
  assert.equal(R.lado(caja(60, 79, 40, 44, 10, 12, 4), dims, media).texto, "Derecho");
  assert.equal(R.lado(caja(20, 39, 40, 44, 10, 12, 4), dims, media).texto, "Izquierdo");
  assert.equal(R.lado(caja(40, 59, 40, 44, 10, 12, 4), dims, media).texto, "Sin predominio claro");
});

test("sin linea media confiable: No determinado", () => {
  const lleno = new Uint8Array(400000).fill(1);
  assert.equal(R.lineaMedia(lleno, dims, sp), null);
  assert.equal(R.lado(cerebro, dims, null).texto, "No determinado");
});

test("componentes separados", () => {
  const mk = caja(20, 29, 20, 29, 10, 10, 2);
  caja(60, 61, 60, 61, 20, 20, 2, mk);
  assert.deepEqual(R.componentes(mk, dims, sp).map((c) => c.voxeles), [100, 4]);
});

test("mascara vacia: datos no disponibles, sin errores", () => {
  const r = R.medir({ mascara: new Uint8Array(400000), imagen: cerebro, dims, spacing: sp });
  assert.equal(R.pct(r.volumen.necrosisEnNucleo), "No disponible");
  assert.equal(r.diametros, null);
  assert.equal(R.frases(r).length, 1);
});

test("las frases no hacen afirmaciones clinicas", () => {
  const t = R.frases(m).map((f) => f.texto).join(" ").toLowerCase();
  for (const p of ["grado", "glioma", "glioblastoma", "pronóstico", "urgen", "tratamiento", "malign", "benign"]) assert.ok(!t.includes(p), p);
  for (const f of R.frases(m)) assert.ok(f.formula && f.valores);
});

// NIfTI minimo en memoria para probar la orientacion del encabezado
function nifti(sx, sy) {
  const b = new ArrayBuffer(352 + 8), v = new DataView(b);
  v.setInt32(0, 348, true);
  [3, 2, 2, 2].forEach((n, i) => v.setInt16(40 + 2 * i, n, true));
  v.setInt16(70, 2, true); v.setInt16(254, 1, true); v.setFloat32(108, 352, true);
  [1, 1, 1, 1].forEach((n, i) => v.setFloat32(76 + 4 * i, n, true));
  v.setFloat32(280, sx, true); v.setFloat32(300, sy, true); v.setFloat32(320, 1, true);
  for (let i = 0; i < 8; i++) v.setUint8(352 + i, i);
  return b;
}
test("la orientacion sale del encabezado", async () => {
  assert.deepEqual([...(await leerNifti(nifti(1, 1))).datos], [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...(await leerNifti(nifti(-1, -1))).datos], [3, 2, 1, 0, 7, 6, 5, 4]);
});

test("contornos cerrados, con hueco y con diagonal", () => {
  const g = ["11100", "10100", "11100", "00010"];
  const c = contornos((x, y) => g[y][x] === "1", 5, 4);
  assert.equal(c.length, 3);
});
