// Lee NIfTI-1 (.nii o .nii.gz) y lo reordena a RAS+: el indice x crece hacia la derecha
// del paciente, y hacia adelante (anterior), z hacia arriba (superior).
// Asi todas las vistas y medidas usan la orientacion del encabezado, no una supuesta.

const TIPOS = {
  2: ["getUint8", 1], 4: ["getInt16", 2], 8: ["getInt32", 4], 16: ["getFloat32", 4],
  64: ["getFloat64", 8], 256: ["getInt8", 1], 512: ["getUint16", 2], 768: ["getUint32", 4],
};

async function descomprimir(buffer) {
  const b = new Uint8Array(buffer, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buffer;
  const flujo = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(flujo).arrayBuffer();
}

function matriz(v, le) {
  const f = (o) => v.getFloat32(o, le);
  if (v.getInt16(254, le) > 0) {          // sform
    return [0, 1, 2].map((r) => [0, 1, 2].map((c) => f(280 + r * 16 + c * 4)));
  }
  const p = [f(80), f(84), f(88)];
  if (v.getInt16(252, le) > 0) {          // qform
    const [b, c, d] = [f(256), f(260), f(264)];
    const a = Math.sqrt(Math.max(0, 1 - b * b - c * c - d * d));
    const q = f(76) < 0 ? -1 : 1;
    const R = [
      [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
      [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
      [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - b * b - c * c],
    ];
    return R.map((r) => [r[0] * p[0], r[1] * p[1], r[2] * p[2] * q]);
  }
  return null;                            // sin orientacion en el encabezado
}

export async function leerNifti(entrada) {
  const buffer = await descomprimir(entrada);
  if (buffer.byteLength < 348) throw new Error("el archivo no es NIfTI");
  const v = new DataView(buffer);
  const le = v.getInt32(0, true) === 348;
  if (!le && v.getInt32(0, false) !== 348) throw new Error("el archivo no es NIfTI-1");
  const n = [42, 44, 46].map((o) => Math.max(1, v.getInt16(o, le)));
  const tipo = TIPOS[v.getInt16(70, le)];
  if (!tipo) throw new Error("tipo de dato NIfTI no soportado");
  const inicio = v.getFloat32(108, le);
  if (inicio + n[0] * n[1] * n[2] * tipo[1] > buffer.byteLength) throw new Error("el archivo está incompleto");
  let pendiente = v.getFloat32(112, le);
  let corte = v.getFloat32(116, le);
  if (!Number.isFinite(pendiente) || pendiente === 0) { pendiente = 1; corte = 0; }

  const M = matriz(v, le);
  const pix = [80, 84, 88].map((o) => Math.abs(v.getFloat32(o, le)) || 1);
  // eje[r] = eje del archivo que corresponde a R, A y S; signo[r] = sentido
  const eje = [0, 1, 2];
  const signo = [1, 1, 1];
  if (M) {
    let mejor = -1;
    for (const p of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const s = p.reduce((t, c, r) => t + Math.abs(M[r][c]) / pix[c], 0);
      if (s > mejor + 1e-6) { mejor = s; p.forEach((c, r) => { eje[r] = c; }); }
    }
    eje.forEach((c, r) => { signo[r] = M[r][c] < 0 ? -1 : 1; });
  }
  const dims = eje.map((c) => n[c]);
  const paso = [1, n[0], n[0] * n[1]];
  const salto = eje.map((c, r) => paso[c] * signo[r]);
  const base = eje.reduce((t, c, r) => t + (signo[r] < 0 ? (n[c] - 1) * paso[c] : 0), 0);

  const datos = new Float32Array(dims[0] * dims[1] * dims[2]);
  const [leer, bytes] = tipo;
  let o = 0;
  for (let z = 0; z < dims[2]; z++) {
    for (let y = 0; y < dims[1]; y++) {
      let i = base + z * salto[2] + y * salto[1];
      for (let x = 0; x < dims[0]; x++, i += salto[0]) {
        datos[o++] = v[leer](inicio + i * bytes, le) * pendiente + corte;
      }
    }
  }
  return { dims, spacing: eje.map((c) => pix[c]), datos, orientado: Boolean(M) };
}

// Mascara entera; el 3 de nnU-Net pasa a 4 (BraTS), igual que en inferencia.py
export function aMascara(vol) {
  const m = new Uint8Array(vol.datos.length);
  for (let i = 0; i < m.length; i++) {
    const x = Math.round(vol.datos[i]);
    m[i] = x === 3 ? 4 : x;
  }
  return m;
}

// Ventana automatica: percentiles 0.5 y 99.5 de los voxeles distintos de cero
export function ventanaAutomatica(datos) {
  const muestra = [];
  const paso = Math.max(1, Math.floor(datos.length / 400000));
  for (let i = 0; i < datos.length; i += paso) if (datos[i] !== 0) muestra.push(datos[i]);
  if (!muestra.length) return { min: 0, max: 1 };
  const s = Float32Array.from(muestra).sort();
  const min = s[Math.floor(s.length * 0.005)];
  const max = s[Math.floor((s.length - 1) * 0.995)];
  return { min, max: max > min ? max : min + 1 };
}

// Caja que contiene los voxeles distintos de cero: [[x0,x1],[y0,y1],[z0,z1]]
export function caja(datos, [nx, ny, nz]) {
  const c = [[nx, -1], [ny, -1], [nz, -1]];
  let i = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
    if (datos[i] === 0) continue;
    if (x < c[0][0]) c[0][0] = x; if (x > c[0][1]) c[0][1] = x;
    if (y < c[1][0]) c[1][0] = y; if (y > c[1][1]) c[1][1] = y;
    if (z < c[2][0]) c[2][0] = z; if (z > c[2][1]) c[2][1] = z;
  }
  return c[0][1] < 0 ? [[0, nx - 1], [0, ny - 1], [0, nz - 1]] : c;
}
