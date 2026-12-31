// Contorno de una region en un corte (marching squares sobre la mascara binaria).
// Regresa poligonos cerrados en coordenadas de voxel: [[x,y], ...]
export function contornos(dentro, ancho, alto) {
  const sig = new Map();
  const W = 2 * ancho + 4;
  const clave = (x, y) => (y + 2) * W + x + 2;     // coordenadas dobles, para usar enteros
  const v = (x, y) => (x >= 0 && y >= 0 && x < ancho && y < alto && dentro(x, y) ? 1 : 0);
  for (let y = -1; y < alto; y++) for (let x = -1; x < ancho; x++) {
    const a = v(x, y), b = v(x + 1, y), c = v(x + 1, y + 1), d = v(x, y + 1);
    const caso = a | (b << 1) | (c << 2) | (d << 3);
    if (caso === 0 || caso === 15) continue;
    const N = clave(2 * x + 1, 2 * y), E = clave(2 * x + 2, 2 * y + 1);
    const S = clave(2 * x + 1, 2 * y + 2), O = clave(2 * x, 2 * y + 1);
    // cada lado se recorre con la region siempre del mismo lado
    const une = (p, q) => sig.set(p, q);
    switch (caso) {
      case 1: une(N, O); break;
      case 2: une(E, N); break;
      case 3: une(E, O); break;
      case 4: une(S, E); break;
      case 5: une(N, O); une(S, E); break;
      case 6: une(S, N); break;
      case 7: une(S, O); break;
      case 8: une(O, S); break;
      case 9: une(N, S); break;
      case 10: une(E, N); une(O, S); break;
      case 11: une(E, S); break;
      case 12: une(O, E); break;
      case 13: une(N, E); break;
      case 14: une(O, N); break;
    }
  }
  const salida = [];
  while (sig.size) {
    const inicio = sig.keys().next().value;
    const poligono = [];
    let p = inicio;
    while (sig.has(p)) {
      poligono.push([((p % W) - 2) / 2, (Math.floor(p / W) - 2) / 2]);
      const q = sig.get(p);
      sig.delete(p);
      p = q;
    }
    salida.push(poligono);
  }
  return salida;
}
