// Genera capturas/ (7 grupos de PNG y 2 clips MP4) con el caso Demo.
// Requisitos: servidor encendido, Microsoft Edge, ffmpeg y `npm i playwright-core`.
//   node herramientas/capturas.mjs            todo
//   node herramientas/capturas.mjs fotos | clip-cortes | clip-3d
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const salida = process.env.CAPTURAS || fileURLToPath(new URL("../../capturas/", import.meta.url));
const url = process.env.NEUROLAYER || "http://127.0.0.1:8000/";
const datos = fileURLToPath(new URL("../static/demo/paciente_01_", import.meta.url));
const que = process.argv[2] || "todo";
const CORTE = 101;            // indice 101 = corte axial 102, el del diametro maximo
mkdirSync(salida, { recursive: true });

const navegador = await chromium.launch({ channel: "msedge", headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await navegador.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => { console.error(e); process.exitCode = 1; });
const guardar = (nombre, dataUrl) => { writeFileSync(`${salida}/${nombre}`, Buffer.from(dataUrl.split(",")[1], "base64")); console.log(nombre); };
const pantalla = async (nombre) => { await p.waitForTimeout(300); guardar(nombre, await p.evaluate(async () => (await neurolayer.pantalla()).toDataURL())); };
const demo = async () => {
  await p.evaluate(() => neurolayer.abrirDemo());
  await p.waitForFunction(() => neurolayer.v3d?.mallas.cerebro);
  await p.waitForTimeout(200);
  await p.evaluate((c) => { neurolayer.v3d.saltarEntrada(); neurolayer.moverCursor(2, c); }, CORTE);
  await p.waitForTimeout(300);
};
await p.goto(url);
await p.waitForFunction(() => window.neurolayer);

if (que === "todo" || que === "fotos") {
  await p.setInputFiles("#varios", ["flair", "t1", "t1ce", "t2", "seg"].map((s) => `${datos}${s}.nii.gz`));
  await p.waitForSelector("#segmentar:enabled");
  await pantalla("03-carga.png");
  await demo();
  guardar("01-cerebro-3d.png", await p.evaluate(() => neurolayer.v3d.exportar(2400, 2000).toDataURL()));
  for (const n of ["todas", "edema", "realce", "necrosis"]) {
    guardar(n === "todas" ? "02-regiones-todas.png" : `02-${n}.png`,
      await p.evaluate(([c, t]) => neurolayer.exportarCorte(c, neurolayer.TOMAS[t]).toDataURL(), [CORTE, n]));
  }
  await pantalla("04-trabajo.png");
  await p.click('#vistas [data-vista="axial"]');
  await p.evaluate(() => { neurolayer.cambiar({ experto: true, serie: "t1ce" }); for (const r of ["edema", "realce", "necrosis"]) neurolayer.cambiarRegion(r, { modo2d: "contorno" }); });
  await pantalla("05-comparacion.png");
  await p.click("#restablecer");
  await p.click("#ver-reporte");
  await pantalla("06-reporte.png");
  await p.click("#ver-reporte");
  await p.click('#vistas [data-vista="3d"]');
  await p.click('[data-camara="frontal"]');
  await p.evaluate(() => { neurolayer.v3d.fijarEje(); neurolayer.cambiar({ separar: 1 }); });
  await pantalla("07-capas-separadas.png");
}

// Clips de 10 s a 30 cuadros, dibujados cuadro por cuadro para que no haya saltos
async function clip(nombre, cuadro) {
  await p.evaluate(() => document.body.classList.add("capturando"));   // sin avisos emergentes
  const N = 300;
  const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-r", "30", "-i", "-", "-c:v", "libx264", "-crf", "17", "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p", "-color_range", "tv", "-movflags", "+faststart", `${salida}/${nombre}`], { stdio: ["pipe", "inherit", "inherit"] });
  for (let i = 0; i < N; i++) {
    await p.evaluate(([f, t]) => new Promise((ok) => { new Function("t", f)(t); requestAnimationFrame(() => requestAnimationFrame(ok)); }), [cuadro, i / (N - 1)]);
    if (!ff.stdin.write(await p.screenshot({ type: "jpeg", quality: 95 }))) await new Promise((ok) => ff.stdin.once("drain", ok));
  }
  ff.stdin.end();
  await new Promise((ok) => ff.on("close", ok));
  console.log(nombre);
}
if (que === "todo" || que === "clip-cortes") {
  await demo();
  await p.click('#vistas [data-vista="cortes"]');
  await p.evaluate(() => neurolayer.mira(false));
  await clip("clip-cortes.mp4", `const s = (1 - Math.cos(t * Math.PI)) / 2;
    neurolayer.moverCursor(2, 40 + s * 95); neurolayer.moverCursor(1, 45 + s * 150); neurolayer.moverCursor(0, 75 + s * 95);`);
}
if (que === "todo" || que === "clip-3d") {
  await demo();
  await p.click('#vistas [data-vista="3d"]');
  await p.click('[data-camara="frontal"]');
  await p.evaluate(() => neurolayer.v3d.fijarEje());
  await clip("clip-3d-capas.mp4", `const v = neurolayer.v3d, giro = 0.9 * Math.sin(t * Math.PI * 2);
    v.girar(giro - (window._giro || 0), 0); window._giro = giro;
    const x = Math.min(1, Math.max(0, (t - 0.3) / 0.4)); neurolayer.cambiar({ separar: x * x * (3 - 2 * x) });`);
}
await navegador.close();
