// Superficie 3D de un campo escalar (surface nets) con suavizado ligero.
// Es solo para dibujar: las medidas siempre salen de la mascara original.

export function desenfocar(campo, [nx, ny, nz]) {
  let a = campo;
  for (const [paso, n] of [[1, nx], [nx, ny], [nx * ny, nz]]) {
    const b = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) {
      const c = Math.floor(i / paso) % n;
      b[i] = (a[i] * 2 + (c > 0 ? a[i - paso] : 0) + (c < n - 1 ? a[i + paso] : 0)) / 4;
    }
    a = b;
  }
  return a;
}

// Regresa posiciones en mm con ejes de three.js: X = derecha, Y = arriba, Z = -anterior
export function superficie(campo, dims, nivel, { spacing, origen, suavizado = 6 }) {
  const [nx, ny, nz] = dims;
  const paso = [1, nx, nx * ny];
  const indice = new Int32Array(campo.length).fill(-1);
  const pos = [];
  const esq = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const aristas = [];
  for (let i = 0; i < 8; i++) for (const b of [1, 2, 4]) if (!(i & b)) aristas.push([i, i | b]);

  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const o = x + nx * (y + ny * z);
    let m = 0;
    for (let i = 0; i < 8; i++) if (campo[o + esq[i]] > nivel) m |= 1 << i;
    if (m === 0 || m === 255) continue;
    let px = 0, py = 0, pz = 0, n = 0;
    for (const [i, j] of aristas) {
      if (((m >> i) & 1) === ((m >> j) & 1)) continue;
      const a = campo[o + esq[i]], b = campo[o + esq[j]];
      const t = (nivel - a) / (b - a);
      px += (i & 1) + t * ((j & 1) - (i & 1));
      py += ((i >> 1) & 1) + t * (((j >> 1) & 1) - ((i >> 1) & 1));
      pz += ((i >> 2) & 1) + t * (((j >> 2) & 1) - ((i >> 2) & 1));
      n++;
    }
    indice[o] = pos.length / 3;
    pos.push(x + px / n, y + py / n, z + pz / n);
  }

  const tri = [];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const o = x + nx * (y + ny * z);
    const d = campo[o] > nivel;
    for (let a = 0; a < 3; a++) {
      if (d === campo[o + paso[a]] > nivel) continue;
      const u = paso[(a + 1) % 3], v = paso[(a + 2) % 3];
      const q = [indice[o - u - v], indice[o - v], indice[o], indice[o - u]];
      if (q.some((i) => i < 0)) continue;
      if (d) tri.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else tri.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
  }

  // Suavizado de Taubin: quita los escalones de los voxeles sin encoger la figura
  let p = Float32Array.from(pos);
  const cuenta = new Uint16Array(p.length / 3);
  for (let t = 0; t < tri.length; t++) cuenta[tri[t]] += 2;
  for (let k = 0; k < suavizado; k++) {
    const f = k % 2 ? -0.53 : 0.5;
    const s = new Float32Array(p.length);
    for (let t = 0; t < tri.length; t += 3) for (let e = 0; e < 3; e++) {
      const i = tri[t + e] * 3, j = tri[t + ((e + 1) % 3)] * 3;
      for (let c = 0; c < 3; c++) { s[i + c] += p[j + c]; s[j + c] += p[i + c]; }
    }
    for (let i = 0; i < p.length; i++) {
      const n = cuenta[(i / 3) | 0];
      if (n) p[i] += f * (s[i] / n - p[i]);
    }
  }

  const xyz = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    xyz[i] = (p[i] - origen[0]) * spacing[0];
    xyz[i + 1] = (p[i + 2] - origen[2]) * spacing[2];
    xyz[i + 2] = -(p[i + 1] - origen[1]) * spacing[1];
  }
  const nor = new Float32Array(p.length);
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3];
    const ux = xyz[b] - xyz[a], uy = xyz[b + 1] - xyz[a + 1], uz = xyz[b + 2] - xyz[a + 2];
    const vx = xyz[c] - xyz[a], vy = xyz[c + 1] - xyz[a + 1], vz = xyz[c + 2] - xyz[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) nor[i + k] += n[k];
  }
  for (let i = 0; i < nor.length; i += 3) {
    const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1;
    nor[i] /= l; nor[i + 1] /= l; nor[i + 2] /= l;
  }
  return { posiciones: xyz, normales: nor, triangulos: Uint32Array.from(tri) };
}
