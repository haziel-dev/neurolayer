// Calcula las superficies en segundo plano para no congelar la pagina.
import { desenfocar, superficie } from "./superficie.js";
import { REGIONES } from "./config.js";

// Recorta el campo a la caja de la region (mas un margen de fondo) para ir mas rapido
function recortar(leer, [nx, ny, nz], cj) {
  const m = 3;
  const a = cj.map(([i]) => i - m);
  const d = cj.map(([i, j]) => j - i + 1 + 2 * m);
  const campo = new Float32Array(d[0] * d[1] * d[2]);
  let o = 0;
  for (let z = 0; z < d[2]; z++) for (let y = 0; y < d[1]; y++) for (let x = 0; x < d[0]; x++, o++) {
    const X = x + a[0], Y = y + a[1], Z = z + a[2];
    if (X >= 0 && Y >= 0 && Z >= 0 && X < nx && Y < ny && Z < nz) campo[o] = leer(X + nx * (Y + ny * Z));
  }
  return { campo, d, a };
}

onmessage = ({ data }) => {
  const { id, mascara, imagen, dims, spacing, cajaCerebro } = data;
  const centro = dims.map((n) => (n - 1) / 2);
  const enviar = (nombre, malla) => postMessage({ id, nombre, malla }, malla
    ? [malla.posiciones.buffer, malla.normales.buffer, malla.triangulos.buffer] : []);
  const [nx, ny] = dims;
  for (const r of REGIONES) {
    const c = [[Infinity, -1], [Infinity, -1], [Infinity, -1]];
    for (let i = 0; i < mascara.length; i++) if (mascara[i] === r.valor) {
      [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))].forEach((q, k) => {
        if (q < c[k][0]) c[k][0] = q;
        if (q > c[k][1]) c[k][1] = q;
      });
    }
    if (c[0][1] < 0) { enviar(r.id, null); continue; }
    const { campo, d, a } = recortar((i) => (mascara[i] === r.valor ? 1 : 0), dims, c);
    enviar(r.id, superficie(desenfocar(campo, d), d, 0.42, { spacing, origen: centro.map((q, k) => q - a[k]) }));
  }
  // Cerebro: el liquido es oscuro en T1 y FLAIR, por eso un nivel medio marca los surcos
  const vals = [];
  for (let i = 0; i < imagen.length; i += 37) if (imagen[i] > 0) vals.push(imagen[i]);
  vals.sort((p, q) => p - q);
  const nivel = (vals[vals.length >> 1] || 1) * 0.55;
  const { campo, d, a } = recortar((i) => imagen[i], dims, cajaCerebro);
  enviar("cerebro", superficie(desenfocar(campo, d), d, nivel, { spacing, origen: centro.map((q, k) => q - a[k]), suavizado: 4 }));
};
