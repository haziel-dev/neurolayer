// Reporte cuantitativo: funciones puras, sin DOM, sin red y sin modelos de lenguaje.
// Entradas en RAS+ (nifti.js): mascara Uint8Array con 1 necrosis, 2 edema, 4 realce.

import { REGIONES, UMBRALES } from "./config.js";

const r2 = (x) => Math.round(x * 100) / 100;
const cociente = (a, b) => (b > 0 ? a / b : null);
export const num = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "No disponible" : x.toFixed(d));
export const pct = (x) => (x === null || x === undefined ? "No disponible" : `${(x * 100).toFixed(1)}%`);

// Volumen por region. Se redondea a 0.01 mL (como el servidor) y los totales suman
// esos valores, para que las cifras en pantalla siempre cuadren entre si.
export function volumenes(mascara, spacing) {
  const cuenta = { 1: 0, 2: 0, 4: 0 };
  for (let i = 0; i < mascara.length; i++) if (mascara[i]) cuenta[mascara[i]]++;
  const voxelMl = (spacing[0] * spacing[1] * spacing[2]) / 1000;
  const ml = {};
  const voxeles = {};
  for (const r of REGIONES) {
    voxeles[r.id] = cuenta[r.valor];
    ml[r.id] = r2(cuenta[r.valor] * voxelMl);
  }
  const completo = r2(ml.edema + ml.realce + ml.necrosis);
  const nucleo = r2(ml.realce + ml.necrosis);
  return {
    voxelMl, voxeles, ml, completo, nucleo,
    porcentaje: Object.fromEntries(REGIONES.map((r) => [r.id, cociente(ml[r.id], completo)])),
    necrosisEnNucleo: cociente(ml.necrosis, nucleo),
    edemaNucleo: cociente(ml.edema, nucleo),
  };
}

// Dice por region: 2|A∩B| / (|A|+|B|). Si la region no existe en ninguna, no hay valor.
export function dice(mascara, referencia) {
  const a = {}, b = {}, ab = {};
  for (const { valor } of REGIONES) a[valor] = b[valor] = ab[valor] = 0;
  for (let i = 0; i < mascara.length; i++) {
    const p = mascara[i], q = referencia[i];
    if (p) a[p]++;
    if (q) b[q]++;
    if (p && p === q) ab[p]++;
  }
  return Object.fromEntries(REGIONES.map(({ id, valor }) => [id, cociente(2 * ab[valor], a[valor] + b[valor])]));
}

// Componentes separados del tumor completo (vecindad de 26), de mayor a menor, en mL
export function componentes(mascara, [nx, ny, nz], spacing) {
  const visto = new Uint8Array(mascara.length);
  const voxelMl = (spacing[0] * spacing[1] * spacing[2]) / 1000;
  const salida = [];
  for (let s = 0; s < mascara.length; s++) {
    if (!mascara[s] || visto[s]) continue;
    const pila = [s];
    visto[s] = 1;
    let voxeles = 0;
    while (pila.length) {
      const i = pila.pop();
      voxeles++;
      const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, Z = z + dz;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const j = X + nx * (Y + ny * Z);
        if (mascara[j] && !visto[j]) { visto[j] = 1; pila.push(j); }
      }
    }
    salida.push({ voxeles, ml: voxeles * voxelMl, semilla: [s % nx, Math.floor(s / nx) % ny, Math.floor(s / (nx * ny))] });
  }
  return salida.sort((a, b) => b.voxeles - a.voxeles);
}

function envolvente(puntos) {
  const p = [...puntos].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cruz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const mitad = (lista) => {
    const h = [];
    for (const q of lista) {
      while (h.length > 1 && cruz(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...mitad(p), ...mitad(p.reverse())];
}

// Diametro axial maximo del nucleo (realce + necrosis) y su perpendicular, en mm.
// Se mide de borde a borde, dentro de una misma isla de un mismo corte axial.
export function diametros(mascara, [nx, ny, nz], [sx, sy]) {
  let mejor = null;
  const area = nx * ny;
  const visto = new Uint8Array(area);
  for (let z = 0; z < nz; z++) {
    visto.fill(0);
    const es = (i) => mascara[z * area + i] === 1 || mascara[z * area + i] === 4;
    for (let s = 0; s < area; s++) {
      if (visto[s] || !es(s)) continue;
      const pila = [s], isla = [];
      visto[s] = 1;
      while (pila.length) {
        const i = pila.pop();
        const x = i % nx, y = (i - x) / nx;
        isla.push([x, y]);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
          const j = X + nx * Y;
          if (!visto[j] && es(j)) { visto[j] = 1; pila.push(j); }
        }
      }
      const esquinas = isla.flatMap(([x, y]) => [[x - .5, y - .5], [x + .5, y - .5], [x - .5, y + .5], [x + .5, y + .5]]
        .map(([a, b]) => [a * sx, b * sy]));
      const h = envolvente(esquinas);
      for (let a = 0; a < h.length; a++) for (let b = a + 1; b < h.length; b++) {
        const d = Math.hypot(h[a][0] - h[b][0], h[a][1] - h[b][1]);
        if (!mejor || d > mejor.mayor + 1e-9) mejor = { mayor: d, z, a: h[a], b: h[b], isla };
      }
    }
  }
  if (!mejor) return null;
  // perpendicular: la cuerda mas larga a 90 grados del diametro mayor
  const u = [(mejor.b[0] - mejor.a[0]) / mejor.mayor, (mejor.b[1] - mejor.a[1]) / mejor.mayor];
  const v = [-u[1], u[0]];
  const ancho = Math.min(sx, sy);
  const medio = (Math.abs(v[0]) * sx + Math.abs(v[1]) * sy) / 2;
  const franjas = new Map();
  for (const [x, y] of mejor.isla) {
    const t = Math.round((x * sx * u[0] + y * sy * u[1]) / ancho);
    const q = x * sx * v[0] + y * sy * v[1];
    const f = franjas.get(t) || [Infinity, -Infinity];
    franjas.set(t, [Math.min(f[0], q), Math.max(f[1], q)]);
  }
  let perp = { largo: 0, t: 0, f: [0, 0] };
  for (const [t, f] of franjas) {
    const largo = f[1] - f[0] + 2 * medio;
    if (largo > perp.largo) perp = { largo, t: t * ancho, f: [f[0] - medio, f[1] + medio] };
  }
  const punto = (q) => [(perp.t * u[0] + q * v[0]) / sx, (perp.t * u[1] + q * v[1]) / sy];
  return {
    mayor: mejor.mayor, perpendicular: Math.min(perp.largo, mejor.mayor), z: mejor.z,
    lineaMayor: [mejor.a, mejor.b].map(([x, y]) => [x / sx, y / sy]),
    lineaPerpendicular: [punto(perp.f[0]), punto(perp.f[1])],
  };
}

// Linea media del cerebro (indice x). Dos calculos independientes deben coincidir;
// si no, o si el fondo no es cero (cerebro sin extraer), regresa null.
export function lineaMedia(imagen, [nx, ny, nz], spacing, umbrales = UMBRALES) {
  const centros = [];
  const perfil = [];
  let borde = 0, bordeLleno = 0;
  for (let z = 0; z < nz; z += 2) for (let y = 0; y < ny; y += 2) {
    const f = nx * (y + ny * z);
    borde += 2;
    if (imagen[f]) bordeLleno++;
    if (imagen[f + nx - 1]) bordeLleno++;
    let a = 0, b = nx - 1;
    while (a < nx && !imagen[f + a]) a++;
    if (a === nx) continue;
    while (!imagen[f + b]) b--;
    if ((b - a) * spacing[0] < 60) continue;   // filas chicas: poco confiables
    centros.push((a + b) / 2);
    perfil.push([a, b]);
  }
  if (centros.length < 50 || bordeLleno / borde > 0.05) return null;
  const orden = [...centros].sort((p, q) => p - q);
  const porCentros = orden[Math.floor(orden.length / 2)];
  let mejor = { s: -1, x: 0 };
  for (let x = nx * 0.3; x <= nx * 0.7; x += 0.5) {
    let comun = 0, total = 0;
    for (const [a, b] of perfil) {
      comun += Math.max(0, Math.min(b, 2 * x - a) - Math.max(a, 2 * x - b));
      total += b - a;
    }
    if (comun / total > mejor.s) mejor = { s: comun / total, x };
  }
  const desacuerdo = Math.abs(mejor.x - porCentros) * spacing[0];
  if (mejor.s < umbrales.simetriaMinima || desacuerdo > umbrales.desacuerdoLineaMediaMm) return null;
  return { x: (mejor.x + porCentros) / 2, simetria: mejor.s, desacuerdoMm: desacuerdo };
}

// Lado del PACIENTE con mas volumen. En RAS+ el indice x crece hacia la derecha.
export function lado(mascara, [nx], media, umbrales = UMBRALES) {
  if (!media) return { texto: "No determinado", derecho: null, izquierdo: null };
  let d = 0, i = 0;
  for (let k = 0; k < mascara.length; k++) if (mascara[k]) { if (k % nx > media.x) d++; else i++; }
  if (d + i === 0) return { texto: "No disponible", derecho: null, izquierdo: null };
  const derecho = d / (d + i), izquierdo = i / (d + i);
  let texto = "Sin predominio claro";
  if (derecho >= umbrales.ladoPredominante) texto = "Derecho";
  if (izquierdo >= umbrales.ladoPredominante) texto = "Izquierdo";
  return { texto, derecho, izquierdo };
}

export function medir({ mascara, referencia = null, imagen, dims, spacing, orientado = true }) {
  const media = orientado ? lineaMedia(imagen, dims, spacing) : null;
  return {
    volumen: volumenes(mascara, spacing),
    dice: referencia ? dice(mascara, referencia) : null,
    componentes: componentes(mascara, dims, spacing),
    diametros: diametros(mascara, dims, spacing),
    media, lado: lado(mascara, dims, media),
  };
}

// Frases por plantilla: solo describen lo medido. Cada una trae su calculo.
export function frases(m, umbrales = UMBRALES) {
  const { volumen: v, componentes: c, diametros: d, lado: l, media } = m;
  if (v.completo === 0 && c.length === 0) {
    return [{ texto: "La segmentación no contiene vóxeles de tumor.", formula: "edema + realce + necrosis", valores: "0 vóxeles" }];
  }
  const s = [];
  s.push({
    texto: `El volumen segmentado total es de ${num(v.completo)} mL.`,
    formula: "tumor completo = edema + realce + necrosis",
    valores: `${num(v.ml.edema)} + ${num(v.ml.realce)} + ${num(v.ml.necrosis)} = ${num(v.completo)} mL. `
      + `Cada región = vóxeles × ${v.voxelMl} mL (${v.voxeles.edema}, ${v.voxeles.realce} y ${v.voxeles.necrosis} vóxeles).`,
  });
  if (v.porcentaje.edema !== null) s.push({
    texto: `El edema representa ${pct(v.porcentaje.edema)} del volumen segmentado.`,
    formula: "edema ÷ tumor completo × 100",
    valores: `${num(v.ml.edema)} ÷ ${num(v.completo)} × 100 = ${pct(v.porcentaje.edema)}`,
  });
  if (v.necrosisEnNucleo !== null) s.push({
    texto: `La necrosis ocupa ${pct(v.necrosisEnNucleo)} del núcleo.`,
    formula: "necrosis ÷ (realce + necrosis) × 100",
    valores: `${num(v.ml.necrosis)} ÷ ${num(v.nucleo)} × 100 = ${pct(v.necrosisEnNucleo)}`,
  });
  if (v.edemaNucleo !== null) s.push({
    texto: `Hay ${num(v.edemaNucleo)} mL de edema por cada mL de núcleo.`,
    formula: "edema ÷ (realce + necrosis)",
    valores: `${num(v.ml.edema)} ÷ ${num(v.nucleo)} = ${num(v.edemaNucleo)}`,
  });
  if (d) s.push({
    texto: `El núcleo mide ${num(d.mayor, 1)} × ${num(d.perpendicular, 1)} mm en el corte axial ${d.z + 1}.`,
    formula: "distancia máxima de borde a borde dentro de un corte axial × cuerda perpendicular más larga",
    valores: `Mayor: ${num(d.mayor, 1)} mm. Perpendicular: ${num(d.perpendicular, 1)} mm. Se revisaron todos los cortes.`,
  });
  const chicos = c.filter((x) => x.ml < umbrales.componenteMenorMl).length;
  s.push({
    texto: c.length === 1 ? "Se detectó 1 solo componente."
      : `Se detectaron ${c.length} componentes separados.` + (chicos
        ? ` Conviene revisar los menores a ${umbrales.componenteMenorMl} mL (${chicos}), porque pueden ser falsos positivos.` : ""),
    formula: "grupos de vóxeles del tumor completo que no se tocan (vecindad de 26)",
    valores: `Volúmenes: ${c.slice(0, 6).map((x) => (x.ml < 0.01 ? "<0.01" : num(x.ml))).join(", ")} mL${c.length > 6 ? ` y ${c.length - 6} más` : ""}. `
      + `Umbral de revisión del equipo: ${umbrales.componenteMenorMl} mL.`,
  });
  const lados = l.derecho === null ? null : `Derecho ${pct(l.derecho)}, izquierdo ${pct(l.izquierdo)}.`;
  s.push({
    texto: l.derecho === null ? "Lado con mayor volumen: No determinado."
      : l.texto === "Sin predominio claro" ? "Ningún lado concentra claramente el volumen segmentado."
        : `La mayor parte del volumen está en el lado ${l.texto.toLowerCase()} del paciente.`,
    formula: "vóxeles del tumor a cada lado de la línea media estimada ÷ total",
    valores: lados ? `${lados} Simetría del cerebro usada para estimar la línea media: ${pct(media.simetria)}.`
      : "No se pudo estimar la línea media con confianza.",
  });
  return s;
}
