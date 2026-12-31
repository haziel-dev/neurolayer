// Interfaz: carga de archivos, inferencia, panel de capas, reporte y capturas.
import { SERIES, NOMBRE_SERIE, REGIONES, NOTA } from "./config.js";
import { leerNifti, aMascara, ventanaAutomatica, caja } from "./nifti.js";
import { medir, frases, num, pct } from "./reporte.js";
import { estado, VISTA_INICIAL, alCambiar, avisar, cambiar, cambiarRegion, moverCursor } from "./estado.js";
import { Corte, PLANOS, olvidarContornos, exportarCorte } from "./vista2d.js";
import { Vista3D } from "./vista3d.js";
import { capturarPantalla, descargar } from "./captura.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const crear = (etiqueta, clase = "", texto = "") => Object.assign(document.createElement(etiqueta), { className: clase, textContent: texto });
const DEMO = "/static/demo/paciente_01_";

const volumenes = {};       // {serie | referencia: volumen NIfTI ya leido}
let modeloListo = false;
let ocupado = false;
let idMostrado = null;      // id del ultimo resultado que ya se vio
let v3d = null;
let sinMira = false;
let sinEtiquetaAun = null;

function nota(texto, accion = null) {
  const p = crear("p", "", texto);
  if (accion) {
    const b = crear("button", "boton", accion.texto);
    b.type = "button";
    b.onclick = () => { p.remove(); accion.hacer(); };
    p.append(b);
  }
  $("#notas").replaceChildren(p);
  setTimeout(() => p.remove(), accion ? 15000 : 5000);
}
function mensaje(texto, error = false) {
  $("#mensaje").textContent = texto;
  $("#mensaje").className = `mensaje${error ? " mensaje--error" : ""}`;
}

// ---------- Estado del modelo ----------
async function leerEstado() {
  const e = $("#equipo");
  try {
    const d = await (await fetch("/api/estado")).json();
    modeloListo = d.ready;
    e.dataset.estado = d.ready ? "listo" : "error";
    e.textContent = d.ready ? `Modelo listo en ${d.device_name.replace(/^NVIDIA GeForce /, "").replace(/ Laptop GPU$/, "")}` : "Modelo no disponible";
    e.title = d.ready ? `${d.trainer}, fold ${d.fold}, ${d.checkpoint}` : d.error;
    $("#destino-estado").textContent = d.ready ? `${d.device_name}. Conectado.` : `Modelo no disponible: ${d.error}`;
  } catch {
    modeloListo = false;
    e.dataset.estado = "error";
    e.textContent = "Sin conexión con el servidor";
    $("#destino-estado").textContent = "Sin conexión.";
  }
  revisarBoton();
}

// ---------- Carga de archivos ----------
const entrada = (s) => $(`[data-serie="${s}"] input`);
if (matchMedia("(hover: none) and (pointer: coarse)").matches) {
  $$('input[type="file"]').forEach((i) => i.removeAttribute("accept"));   // Android/iOS ocultan los .gz
}

// paciente_01_t1ce.nii.gz -> t1ce; tambien acepta paciente_01_0002.nii.gz -> t1ce
function adivinar(nombre) {
  const base = nombre.toLowerCase().replace(/\.nii(\.gz)?$/, "");
  if (base.endsWith("_seg")) return "referencia";
  const s = ["t1ce", "flair", "t1", "t2"].find((x) => base.endsWith(`_${x}`));
  if (s) return s;
  const canal = base.match(/_(\d{4})$/);
  return canal ? SERIES[Number(canal[1])] || null : null;
}

async function asignar(archivos) {
  const raros = [];
  mensaje("");
  await Promise.all([...archivos].map((f) => {
    const s = adivinar(f.name);
    if (!s) { raros.push(f.name); return null; }
    const t = new DataTransfer();
    t.items.add(f);
    entrada(s).files = t.files;
    return leerSerie(s);
  }));
  if (raros.length) mensaje(`No reconozco la serie de: ${raros.join(", ")}. Elígela en su recuadro.`, true);
}

async function leerSerie(s) {
  const f = entrada(s).files[0];
  const caja_ = $(`[data-serie="${s}"]`);
  const dato = caja_.querySelector(".serie__dato");
  delete volumenes[s];
  revisarBoton();
  if (!f) { dato.textContent = s === "referencia" ? "Opcional, para medir el Dice" : "Falta"; return; }
  dato.textContent = "Leyendo…";
  try {
    const v = await leerNifti(await f.arrayBuffer());
    if (entrada(s).files[0] !== f) return;
    volumenes[s] = v;
    if (s === "referencia") {
      dato.textContent = f.name;
      caja_.classList.add("extra--lista");
    } else {
      dato.textContent = v.dims.join(" × ");
      dato.title = f.name;
      miniatura(caja_.querySelector("canvas"), v);
    }
    if (s === "flair" && !$("#caso").value) $("#caso").placeholder = f.name.replace(/(_flair|_0000)?\.nii(\.gz)?$/i, "");
  } catch (e) {
    dato.textContent = "No se pudo leer";
    mensaje(`${f.name}: ${e.message}.`, true);
  }
  revisarBoton();
}

// Corte axial real del volumen, a dos tercios de la altura del cerebro
function miniatura(c, v) {
  const [nx, ny] = v.dims;
  const cj = caja(v.datos, v.dims);
  const z = Math.round(cj[2][0] + (cj[2][1] - cj[2][0]) * 0.62);
  const { min, max } = ventanaAutomatica(v.datos);
  c.width = nx; c.height = ny;
  const img = new ImageData(nx, ny);
  for (let y = 0, o = 0; y < ny; y++) for (let x = 0; x < nx; x++, o += 4) {
    img.data[o] = img.data[o + 1] = img.data[o + 2] = ((v.datos[(nx - 1 - x) + nx * ((ny - 1 - y) + ny * z)] - min) / (max - min)) * 255;
    img.data[o + 3] = 255;
  }
  c.getContext("2d").putImageData(img, 0, 0);
}

function revisarBoton() {
  const listas = SERIES.every((s) => volumenes[s]);
  let iguales = true;
  if (listas) {
    const mide = (s) => volumenes[s].dims.join("×");
    const mal = [...SERIES, "referencia"].find((s) => volumenes[s] && mide(s) !== mide("flair"));
    if (mal) { iguales = false; mensaje(`${NOMBRE_SERIE[mal] || "La etiqueta"} mide ${mide(mal)} y FLAIR ${mide("flair")}. Deben estar alineadas.`, true); }
  }
  $("#segmentar").disabled = !(modeloListo && listas && iguales) || ocupado;
}

$("#varios").addEventListener("change", (e) => { asignar(e.target.files); e.target.value = ""; });
for (const s of [...SERIES, "referencia"]) {
  entrada(s).addEventListener("change", () => { mensaje(""); leerSerie(s); });
  $(`[data-serie="${s}"]`).addEventListener("drop", (e) => {
    if (e.dataTransfer.files.length !== 1) return;      // varios juntos: se reparten por nombre
    e.preventDefault(); e.stopPropagation();
    $("#zona").classList.remove("zona--encima");
    entrada(s).files = e.dataTransfer.files;
    mensaje(""); leerSerie(s);
  });
}
// se pueden soltar en cualquier parte de la pantalla de carga
const enCarga = () => document.body.dataset.pantalla === "carga" && !ocupado;
addEventListener("dragover", (e) => { e.preventDefault(); if (enCarga()) $("#zona").classList.add("zona--encima"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("#zona").classList.remove("zona--encima"); });
addEventListener("drop", (e) => {
  e.preventDefault();
  $("#zona").classList.remove("zona--encima");
  if (enCarga()) asignar(e.dataTransfer.files);
});

// ---------- Inferencia ----------
$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#segmentar").disabled) return;
  ocupado = true;
  revisarBoton();
  const cuerpo = new FormData($("#form"));
  if (!cuerpo.get("referencia")?.size) cuerpo.delete("referencia");
  const t0 = Date.now();
  $("#espera").hidden = false;
  $("#espera-tiempo").textContent = "0 s";
  // el servidor no informa etapas: solo se muestra el tiempo real
  const reloj = setInterval(() => { $("#espera-tiempo").textContent = `${Math.floor((Date.now() - t0) / 1000)} s`; }, 250);
  try {
    const r = await fetch("/infer", { method: "POST", body: cuerpo });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof d.detail === "string" ? d.detail : `Error ${r.status} del servidor`);
    idMostrado = d.id;
    await abrirCaso({ datos: d, prediccion: await bajar(d.download_url), series: volumenes, referencia: volumenes.referencia });
    mensaje("");
    leerHistorial();
  } catch (err) {
    mensaje(err instanceof TypeError ? "Se perdió la conexión con el servidor. Revisa que siga encendido e intenta de nuevo." : err.message, true);
  } finally {
    clearInterval(reloj);
    ocupado = false;
    $("#espera").hidden = true;
    revisarBoton();
  }
});

async function bajar(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`No se pudo leer ${url.split("/").pop()}`);
  return leerNifti(await r.arrayBuffer());
}
async function ocupar(texto, tarea) {
  if (ocupado) return;
  ocupado = true;
  $("#espera-tiempo").textContent = "";
  $("#espera-texto").textContent = texto;
  $("#espera").hidden = false;
  try { await tarea(); } catch (e) { mensaje(e.message, true); nota(e.message); } finally {
    ocupado = false;
    $("#espera").hidden = true;
    $("#espera-texto").textContent = "Segmentando";
    revisarBoton();
  }
}

// ---------- Demo, historial y resultados de otros dispositivos ----------
const abrirDemo = () => ocupar("Abriendo caso Demo", async () => {
  const [flair, t1, t1ce, t2, seg, prediccion] = await Promise.all(["flair", "t1", "t1ce", "t2", "seg", "prediccion"].map((n) => bajar(`${DEMO}${n}.nii.gz`)));
  await abrirCaso({
    datos: { case: "paciente_01", download_url: `${DEMO}prediccion.nii.gz`, filename: "paciente_01_prediccion.nii.gz" },
    prediccion, series: { flair, t1, t1ce, t2 }, referencia: seg, precalculado: true,
  });
});
$("#demo").addEventListener("click", abrirDemo);
fetch(`${DEMO}prediccion.nii.gz`, { method: "HEAD" }).then((r) => { $("#demo").hidden = !r.ok; }).catch(() => {});

// Resultados del servidor: solo guarda la FLAIR, asi que las otras series no estan disponibles
const abrirGuardado = (d) => ocupar("Abriendo caso", async () => {
  const [flair, prediccion] = await Promise.all([bajar(d.flair_url), bajar(d.download_url)]);
  await abrirCaso({ datos: d, prediccion, series: { flair }, precalculado: !d.id });
});

async function leerHistorial() {
  const lista = $("#historial");
  try {
    const archivos = await (await fetch("/api/predicciones")).json();
    lista.replaceChildren(...archivos.map((a) => {
      const li = crear("li");
      const caso = a.filename.replace(/_prediccion\.nii\.gz$/, "").replace(/\.nii\.gz$/, "");
      const b = crear("button", "boton", "Abrir");
      b.type = "button";
      b.setAttribute("aria-label", `Abrir ${caso}`);
      b.onclick = () => abrirGuardado({
        case: caso, filename: a.filename, download_url: `/download/${encodeURIComponent(a.filename)}`,
        flair_url: `/flair/${encodeURIComponent(caso)}_flair.nii.gz`,
      });
      li.append(crear("span", "", caso), crear("span", "tenue", a.modified), b);
      return li;
    }));
    if (!archivos.length) lista.append(crear("li", "tenue", "Todavía no hay ninguna."));
  } catch { lista.replaceChildren(crear("li", "tenue", "No se pudo leer la lista.")); }
}

// Si se segmenta desde otro equipo, aqui se abre solo (o se avisa, si ya hay un caso abierto)
let primera = true;
async function revisarUltimo() {
  if (ocupado || document.hidden) return;
  try {
    const d = await (await fetch("/api/ultimo", { cache: "no-store" })).json();
    if (ocupado) return;
    const nuevo = d && d.id !== idMostrado;
    if (nuevo) {
      idMostrado = d.id;
      const libre = enCarga() && !Object.keys(volumenes).length;
      if (!primera && libre) abrirGuardado(d);
      else nota(primera ? `Último resultado: ${d.case}` : `Nuevo resultado desde otro equipo: ${d.case}`, { texto: "Abrir", hacer: () => abrirGuardado(d) });
      leerHistorial();
    }
    primera = false;
  } catch { /* sin conexion por un momento: se reintenta en el siguiente ciclo */ }
}

// ---------- Abrir un caso en la pantalla de trabajo ----------
const cortes = {};
let trabajador = null;
let turno = 0;

async function abrirCaso({ datos, prediccion, series, referencia = null, precalculado = false }) {
  const mide = (v) => v.dims.join("×");
  if (mide(prediccion) !== mide(series.flair)) throw new Error("La segmentación y la FLAIR no miden lo mismo.");
  const mascara = aMascara(prediccion);
  const ref = referencia && mide(referencia) === mide(prediccion) ? aMascara(referencia) : null;
  const { dims, spacing } = prediccion;
  const caso = {
    nombre: datos.case, archivo: datos.filename, url: datos.download_url, segundos: datos.seconds, equipo: datos.device,
    precalculado, fecha: new Date(), mascara, referencia: ref, dims, spacing, orientado: prediccion.orientado,
    caja: caja(series.flair.datos, dims),
    series: Object.fromEntries(SERIES.filter((s) => series[s]).map((s) => [s, { datos: series[s].datos, ventana: ventanaAutomatica(series[s].datos) }])),
  };
  caso.medidas = medir({ mascara, referencia: ref, imagen: series.flair.datos, dims, spacing, orientado: caso.orientado });

  olvidarContornos();
  Object.assign(estado, VISTA_INICIAL(), { caso, cursor: centroTumor(mascara, dims) });
  document.body.dataset.pantalla = "trabajo";
  $("#caso-nombre").textContent = caso.nombre;
  $("#caso-marca").hidden = !precalculado;
  $("#caso-datos").textContent = caso.segundos ? `Segmentado en ${caso.segundos} s` : `${dims.join(" × ")} vóxeles`;
  $("#descargar").href = caso.url;
  $("#descargar").download = caso.archivo;
  $("#observaciones").value = "";
  $("#experto").disabled = !ref;
  $("#experto").title = ref ? "" : "Carga también el archivo _seg";
  ponerVista("todo");
  mostrarReporte(false);
  pintarRegiones();
  pintarSeries();
  pintarReporte();

  if (!v3d) {
    try {
      v3d = new Vista3D($("#c3d"));
      for (const p of Object.keys(PLANOS)) cortes[p] = cortes[p] || new Corte($(`[data-panel="${p}"]`), p, { alAmpliar: ampliar });
    } catch (e) {
      for (const p of Object.keys(PLANOS)) cortes[p] = cortes[p] || new Corte($(`[data-panel="${p}"]`), p, { alAmpliar: ampliar });
      ponerVista("cortes");
      nota("Este navegador no pudo abrir el 3D. Los cortes y el reporte sí funcionan.");
      console.error(e);
    }
  }
  avisar();
  if (v3d) await calcularMallas(caso, series);
}

function centroTumor(m, [nx, ny, nz]) {
  let mejor = 0, z = nz >> 1;
  const porCorte = new Uint32Array(nz);
  for (let i = 0; i < m.length; i++) if (m[i]) porCorte[Math.floor(i / (nx * ny))]++;
  porCorte.forEach((n, k) => { if (n > mejor) { mejor = n; z = k; } });
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (m[x + nx * (y + ny * z)]) { sx += x; sy += y; n++; }
  return n ? [Math.round(sx / n), Math.round(sy / n), z] : [nx >> 1, ny >> 1, z];
}

function calcularMallas(caso, series) {
  const id = ++turno;
  v3d.limpiar();
  $("#aviso-3d").textContent = "Calculando superficies…";
  $("#aviso-3d").hidden = false;
  trabajador?.terminate();
  trabajador = new Worker(new URL("./mallas.worker.js", import.meta.url), { type: "module" });
  return new Promise((listo) => {
    trabajador.onmessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.malla) v3d.poner(data.nombre, data.malla);
      if (data.nombre === "cerebro") {
        trabajador.terminate();
        $("#aviso-3d").hidden = true;
        // la entrada empieza cuando ya no hay nada tapando el visor
        requestAnimationFrame(() => { v3d.animarEntrada(); avisar(); });
        listo();
      }
    };
    trabajador.onerror = () => { $("#aviso-3d").textContent = "No se pudo calcular el 3D."; listo(); };
    trabajador.postMessage({ id, mascara: caso.mascara, imagen: (series.t1 || series.flair).datos, dims: caso.dims, spacing: caso.spacing, cajaCerebro: caso.caja });
  });
}

// ---------- Dibujo: un solo estado para todas las vistas ----------
alCambiar(() => {
  if (!estado.caso) return;
  const alfa = v3d?.entrada?.alfa || null;
  for (const c of Object.values(cortes)) c.dibujar({ mira: !sinMira, alfa });
  v3d?.actualizar();
  sincronizarControles();
});
// durante la entrada, los cortes aparecen al mismo ritmo que el 3D
(function seguirEntrada() {
  const activa = v3d?.entrada;
  if (activa || sinEtiquetaAun) avisar();
  sinEtiquetaAun = activa;
  requestAnimationFrame(seguirEntrada);
})();

const poner = (sel, valor, texto = `${valor}%`) => {
  const i = $(sel);
  i.value = valor;
  const o = i.parentElement.querySelector("output");
  if (o) o.textContent = texto;
};
const presionar = (b, si) => b.setAttribute("aria-pressed", String(Boolean(si)));

function sincronizarControles() {
  for (const r of REGIONES) {
    const e = estado.regiones[r.id], f = $(`[data-region="${r.id}"]`);
    f.querySelector("[type=checkbox]").checked = e.visible;
    f.querySelector("[type=range]").value = e.opacidad * 100;
    f.querySelector("[data-modo2d]").value = e.modo2d;
    f.querySelector("[data-modo3d]").value = e.modo3d;
    presionar(f.querySelector("button"), REGIONES.every((q) => estado.regiones[q.id].visible === (q.id === r.id)));
  }
  const ver = REGIONES.filter((r) => estado.regiones[r.id].visible).map((r) => r.id).join();
  presionar($('[data-preajuste="completo"]'), ver === "edema,realce,necrosis");
  presionar($('[data-preajuste="nucleo"]'), ver === "realce,necrosis");
  presionar($('[data-preajuste="anatomia"]'), ver === "");
  poner("#op-etiqueta", Math.round(estado.opacidadEtiqueta * 100));
  poner("#op-cerebro", Math.round(estado.opacidadCerebro * 100));
  const w = estado.ventana[estado.serie] || {};
  poner("#brillo", w.brillo || 0, String(w.brillo || 0));
  poner("#contraste", w.contraste || 0, String(w.contraste || 0));
  $$("#series-base button").forEach((b) => presionar(b, b.dataset.base === estado.serie));
  presionar($("#cortina"), estado.cortina);
  presionar($("#experto"), estado.experto);
  $("#plano").value = estado.plano || "";
  const pos = $("#plano-pos");
  pos.disabled = !estado.plano;
  if (estado.plano) { const { eje } = PLANOS[estado.plano]; pos.max = estado.caso.dims[eje] - 1; pos.value = estado.cursor[eje]; }
  $("#separar").value = estado.separar * 100;
  $("#aviso-separar").hidden = !(estado.separar > 0);
}

// ---------- Panel de capas ----------
function pintarRegiones() {
  const { volumen, dice } = estado.caso.medidas;
  $("#regiones").replaceChildren(...REGIONES.map((r) => {
    const f = crear("div", "region");
    f.dataset.region = r.id;
    f.innerHTML = `
      <div class="region__linea"><label><input type="checkbox"><span class="muestra" style="background:${r.color}"></span>${r.nombre}</label>
        <strong class="region__valor">${num(volumen.ml[r.id])} mL</strong></div>
      ${dice ? `<div class="region__linea tenue"><span>Dice</span><span class="region__valor">${num(dice[r.id], 3)}</span></div>` : ""}
      <div class="region__linea"><input type="range" min="0" max="100" step="5" aria-label="Opacidad de ${r.nombre.toLowerCase()}">
        <button type="button" class="boton" aria-label="Mostrar solo ${r.nombre.toLowerCase()}">Solo esta</button></div>
      <div class="region__linea">
        <select data-modo2d aria-label="${r.nombre} en 2D"><option value="ambos">2D: ambos</option><option value="relleno">2D: relleno</option><option value="contorno">2D: contorno</option></select>
        <select data-modo3d aria-label="${r.nombre} en 3D"><option value="solida">3D: sólida</option><option value="translucida">3D: translúcida</option></select></div>`;
    f.querySelector("[type=checkbox]").onchange = (e) => cambiarRegion(r.id, { visible: e.target.checked });
    f.querySelector("[type=range]").oninput = (e) => cambiarRegion(r.id, { opacidad: e.target.value / 100 });
    f.querySelector("button").onclick = () => {
      const ya = REGIONES.every((q) => estado.regiones[q.id].visible === (q.id === r.id));
      mostrarSolo(ya ? REGIONES.map((q) => q.id) : [r.id]);
    };
    f.querySelector("[data-modo2d]").onchange = (e) => cambiarRegion(r.id, { modo2d: e.target.value });
    f.querySelector("[data-modo3d]").onchange = (e) => cambiarRegion(r.id, { modo3d: e.target.value });
    return f;
  }));
}
function mostrarSolo(ids) { for (const r of REGIONES) cambiarRegion(r.id, { visible: ids.includes(r.id) }); }
const PREAJUSTES = { completo: ["edema", "realce", "necrosis"], nucleo: ["realce", "necrosis"], anatomia: [] };
$$("[data-preajuste]").forEach((b) => { b.onclick = () => mostrarSolo(PREAJUSTES[b.dataset.preajuste]); });

function pintarSeries() {
  $("#series-base").replaceChildren(...SERIES.map((s) => {
    const b = crear("button", "", NOMBRE_SERIE[s]);
    b.type = "button";
    b.dataset.base = s;
    b.disabled = !estado.caso.series[s];
    if (b.disabled) b.title = "No disponible: el servidor solo guarda la FLAIR";
    b.onclick = () => cambiar({ serie: s });
    return b;
  }));
}
$("#op-etiqueta").oninput = (e) => cambiar({ opacidadEtiqueta: e.target.value / 100 });
$("#op-cerebro").oninput = (e) => cambiar({ opacidadCerebro: e.target.value / 100 });
const ventana = (c) => cambiar({ ventana: { ...estado.ventana, [estado.serie]: { ...estado.ventana[estado.serie], ...c } } });
$("#brillo").oninput = (e) => ventana({ brillo: Number(e.target.value) });
$("#contraste").oninput = (e) => ventana({ contraste: Number(e.target.value) });
$("#auto").onclick = () => ventana({ brillo: 0, contraste: 0 });
$("#restablecer").onclick = () => {
  const { serie, medidas } = estado;
  Object.assign(estado, VISTA_INICIAL(), { serie, medidas });
  v3d?.saltarEntrada();
  v3d?.reiniciarCamara();
  avisar();
};

// ---------- Vistas ----------
function ponerVista(v) {
  const visor = $("#visor");
  delete visor.dataset.ampliado;
  visor.dataset.vista = v;
  $$("[data-vista]").forEach((b) => { if (b.tagName === "BUTTON") presionar(b, b.dataset.vista === v); });
}
function ampliar(plano) {
  const d = $("#visor").dataset;
  if (d.vista === "axial") return;
  if (d.ampliado) delete d.ampliado; else d.ampliado = plano;
}
$$("#vistas button").forEach((b) => { b.onclick = () => { ponerVista(b.dataset.vista); avisar(); }; });
$("#cortina").onclick = () => {
  if (!estado.cortina && $("#visor").dataset.vista === "3d") ponerVista("todo");
  cambiar({ cortina: !estado.cortina });
};
$("#experto").onclick = () => cambiar({ experto: !estado.experto });
$$("[data-camara]").forEach((b) => { b.onclick = () => v3d?.vista(b.dataset.camara); });
$("#plano").onchange = (e) => cambiar({ plano: e.target.value || null });
$("#plano-pos").oninput = (e) => moverCursor(PLANOS[estado.plano].eje, Number(e.target.value));
$("#separar").oninput = (e) => {
  v3d?.saltarEntrada();
  if (!estado.separar) v3d?.fijarEje();
  cambiar({ separar: e.target.value / 100 });
};

// ---------- Reporte ----------
function mostrarReporte(si) {
  $("#panel-reporte").hidden = !si;
  $(".trabajo").classList.toggle("trabajo--reporte", si);
  presionar($("#ver-reporte"), si);
  cambiar({ medidas: si });
  if (si) $("#panel-capas").hidden = false;
  presionar($("#ver-capas"), getComputedStyle($("#panel-capas")).display !== "none");
}
$("#ver-reporte").onclick = () => mostrarReporte($("#panel-reporte").hidden);
$("#ver-capas").onclick = () => {
  const p = $("#panel-capas");
  const visible = getComputedStyle(p).display !== "none";
  if (visible) p.hidden = true;
  else {
    p.hidden = false;
    if (getComputedStyle(p).display === "none") mostrarReporte(false);   // no caben los dos
  }
  presionar($("#ver-capas"), !visible);
};
addEventListener("resize", () => presionar($("#ver-capas"), getComputedStyle($("#panel-capas")).display !== "none"));

function filas(m) {
  const { volumen: v, diametros: d, componentes: c, lado } = m;
  return {
    regiones: REGIONES.map((r) => [r, `${num(v.ml[r.id])} mL`, pct(v.porcentaje[r.id]), m.dice ? num(m.dice[r.id], 3) : null]),
    medidas: [
      ["Necrosis en el núcleo", pct(v.necrosisEnNucleo)],
      ["Relación edema/núcleo", num(v.edemaNucleo)],
      ["Diámetro axial máximo", d ? `${num(d.mayor, 1)} mm` : "No disponible"],
      ["Perpendicular", d ? `${num(d.perpendicular, 1)} mm` : "No disponible"],
      ["Componentes separados", String(c.length)],
      ["Lado con más volumen", lado.texto],
    ],
  };
}
function tabla(m, conComponentes = false) {
  const f = filas(m);
  const caja_ = document.createDocumentFragment();
  const t = crear("table");
  t.innerHTML = `<thead><tr><th>Región</th><th>Volumen</th><th>Del total</th>${m.dice ? "<th>Dice</th>" : ""}</tr></thead><tbody>${
    f.regiones.map(([r, a, b, d]) => `<tr><th><span class="muestra" style="background:${r.color}"></span>${r.nombre}</th><td>${a}</td><td>${b}</td>${d ? `<td>${d}</td>` : ""}</tr>`).join("")}</tbody>`;
  const u = crear("table");
  u.innerHTML = `<tbody>${f.medidas.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join("")}</tbody>`;
  caja_.append(t, u);
  if (conComponentes) {
    const w = crear("table");
    w.innerHTML = `<tbody>${m.componentes.slice(0, 12).map((c, i) => `<tr><th>Componente ${i + 1}</th><td>${c.ml < 0.01 ? "&lt;0.01" : num(c.ml)} mL</td></tr>`).join("")}</tbody>`;
    caja_.append(w);
  }
  return caja_;
}

function pintarReporte() {
  const m = estado.caso.medidas, v = m.volumen;
  const total = crear("div", "total");
  total.innerHTML = `<p>Tumor completo<strong>${num(v.completo)} <small>mL</small></strong></p><p>Núcleo<strong>${num(v.nucleo)} <small>mL</small></strong></p>`;
  const piezas = [crear("p", "nota", NOTA), total, tabla(m)];
  if (m.diametros) {
    const b = crear("button", "enlace", `Ver el diámetro en el corte ${m.diametros.z + 1}`);
    b.type = "button";
    b.style.justifySelf = "start";
    b.onclick = () => { if ($("#visor").dataset.vista === "3d") ponerVista("todo"); moverCursor(2, m.diametros.z); };
    piezas.push(b);
  }
  const det = crear("details");
  det.append(crear("summary", "enlace", `Volumen de cada componente (${m.componentes.length})`));
  const lc = crear("table");
  lc.append(crear("tbody"));
  m.componentes.slice(0, 30).forEach((c, i) => {
    const tr = crear("tr"), th = crear("th"), b = crear("button", "enlace", `Componente ${i + 1}`);
    b.type = "button";
    b.onclick = () => { c.semilla.forEach((q, k) => moverCursor(k, q)); };
    th.append(b);
    tr.append(th, crear("td", "", c.ml < 0.01 ? "<0.01 mL" : `${num(c.ml)} mL`));
    lc.tBodies[0].append(tr);
  });
  det.append(lc);
  if (m.componentes.length) piezas.push(det);
  const ul = crear("ul", "frases");
  for (const f of frases(m)) {
    const li = crear("li", "", f.texto);
    const d = crear("details");
    d.append(crear("summary", "", "Ver cálculo"), crear("p", "", `Fórmula: ${f.formula}`), crear("p", "", `Valores: ${f.valores}`));
    li.append(d);
    ul.append(li);
  }
  piezas.push(ul);
  $("#reporte").replaceChildren(...piezas);
}

// PDF: se arma una hoja aparte y se usa "Guardar como PDF" del navegador (sin dependencias)
$("#pdf").onclick = async () => {
  const { caso } = estado;
  const hoja = $("#impresion");
  v3d?.saltarEntrada();
  const imagenes = [];
  if (v3d) imagenes.push(v3d.exportar(1200, 1000));
  sinMira = true;
  for (const c of Object.values(cortes)) {
    // aunque el corte este oculto, se dibuja con el tamano de la hoja
    const lienzo = c.canvas;
    c.canvas = Object.assign(document.createElement("canvas"), { width: 1 });
    Object.defineProperties(c.canvas, { clientWidth: { value: 420 }, clientHeight: { value: 420 } });
    c.escalaPixel = 2;
    c.dibujar({ mira: false });
    imagenes.push(c.canvas);
    c.canvas = lienzo;
    c.escalaPixel = null;
  }
  sinMira = false;
  avisar();
  const cab = crear("header");
  cab.append(crear("h1", "", "Reporte cuantitativo"),
    crear("p", "", `Caso: ${caso.nombre}. Fecha: ${new Date().toLocaleString("es-MX", { dateStyle: "long", timeStyle: "short" })}`));
  if (caso.precalculado) cab.append(crear("p", "", "Resultado precalculado."));
  const fotos = crear("div", "capturas");
  for (const c of imagenes) { const i = new Image(); i.src = c.toDataURL("image/png"); fotos.append(i); }
  const v = caso.medidas.volumen;
  const tablas = crear("div", "tablas");
  tablas.append(tabla(caso.medidas, true));
  const lista = crear("ul");
  for (const f of frases(caso.medidas)) lista.append(crear("li", "", f.texto));
  hoja.replaceChildren(cab, crear("p", "aviso", NOTA), fotos,
    crear("h2", "", `Medidas: tumor completo ${num(v.completo)} mL, núcleo ${num(v.nucleo)} mL`), tablas,
    crear("h2", "", "Descripción automática"), lista,
    crear("h2", "", "Observaciones del especialista"), crear("p", "obs", $("#observaciones").value));
  await Promise.all([...hoja.querySelectorAll("img")].map((i) => i.decode()));
  const titulo = document.title;
  document.title = `reporte_${caso.nombre}`;       // nombre sugerido del PDF
  print();
  document.title = titulo;
};

// ---------- Capturas ----------
async function pantalla() {
  if (document.body.classList.contains("capturando")) return null;
  document.querySelectorAll(".menu[open]").forEach((m) => { m.open = false; });
  document.body.classList.add("capturando");
  sinMira = true;
  v3d?.saltarEntrada();
  const dpr = Math.max(devicePixelRatio || 1, 1920 / innerWidth, 1080 / innerHeight);
  try {
    if (estado.caso) {
      for (const c of Object.values(cortes)) { c.escalaPixel = dpr; c.dibujar({ mira: false }); }
      if (v3d) { v3d.medir(undefined, undefined, dpr); v3d.dibujar(); }
    }
    return await capturarPantalla();
  } finally {
    for (const c of Object.values(cortes)) c.escalaPixel = null;
    sinMira = false;
    document.body.classList.remove("capturando");
    v3d?.medir();
    avisar();
  }
}
const conAviso = (f) => async () => {
  $$(".menu[open]").forEach((m) => { m.open = false; });
  try { await f(); nota("Captura guardada en Descargas."); } catch (e) { console.error(e); nota(`No se pudo guardar la captura: ${e.message}`); }
};
const nombre = (s) => `${estado.caso?.nombre || "neurolayer"}_${s}.png`;
const guardarPantalla = conAviso(async () => { const c = await pantalla(); if (c) await descargar(c, nombre("pantalla")); });
$("#cap-pantalla").onclick = guardarPantalla;
$("#cap-3d").onclick = conAviso(() => { if (!v3d) throw new Error("el 3D no está disponible"); return descargar(v3d.exportar(), nombre("3d")); });
const TOMAS = { todas: ["edema", "realce", "necrosis"], edema: ["edema"], realce: ["realce"], necrosis: ["necrosis"] };
$("#cap-regiones").onclick = conAviso(async () => {
  for (const [n, solo] of Object.entries(TOMAS)) {
    await descargar(exportarCorte(estado.cursor[2], solo), nombre(`corte${estado.cursor[2] + 1}_${n}`));
    await new Promise((ok) => setTimeout(ok, 250));   // el navegador descarta descargas simultaneas
  }
});
addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); guardarPantalla(); return; }
  if (e.key === "Escape") {
    $$(".menu[open]").forEach((m) => { m.open = false; });
    delete $("#visor").dataset.ampliado;
  }
  v3d?.saltarEntrada();
});
addEventListener("pointerdown", (e) => {
  $$(".menu[open]").forEach((m) => { if (!m.contains(e.target)) m.open = false; });
  v3d?.saltarEntrada();
});

$("#nuevo").onclick = () => {
  document.body.dataset.pantalla = "carga";
  $("#form").reset();
  for (const s of [...SERIES, "referencia"]) {
    leerSerie(s);
    const c = $(`[data-serie="${s}"] canvas`);
    if (c) c.width = c.height = 240;
  }
  $('[data-serie="referencia"]').classList.remove("extra--lista");
  $("#caso").placeholder = "Sin nombre del paciente";
  mensaje("");
  leerHistorial();
};

leerEstado();
leerHistorial();
revisarUltimo();
setInterval(revisarUltimo, 3000);
document.addEventListener("visibilitychange", revisarUltimo);

// Para generar las capturas y los videos de la presentacion (herramientas/capturas.mjs)
window.neurolayer = {
  mira(si) { sinMira = !si; avisar(); },
  estado, cambiar, cambiarRegion, moverCursor, abrirDemo, pantalla, exportarCorte, TOMAS, get v3d() { return v3d; } };
