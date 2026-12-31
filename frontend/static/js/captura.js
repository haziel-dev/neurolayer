// Captura de la pantalla completa a PNG (minimo 1920 px de ancho), sin servicios externos:
// se copia el documento con sus estilos y los canvas pasan a imagen.
export function descargar(canvas, nombre) {
  return new Promise((ok) => canvas.toBlob((b) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    ok();
  }, "image/png"));
}

export async function capturarPantalla() {
  const w = innerWidth, h = innerHeight;
  const escala = Math.max(1, 1920 / w, 1080 / h);
  const copia = document.documentElement.cloneNode(true);
  const originales = document.querySelectorAll("canvas");
  copia.querySelectorAll("canvas").forEach((c, i) => {
    const o = originales[i], img = document.createElement("img");
    if (o.width && o.height && o.clientWidth) img.src = o.toDataURL("image/png");
    img.className = c.className;
    img.style.cssText = `width:${o.clientWidth}px;height:${o.clientHeight}px;display:block`;
    c.replaceWith(img);
  });
  const campos = document.querySelectorAll("input,textarea,select");
  copia.querySelectorAll("input,textarea,select").forEach((c, i) => {
    const o = campos[i];
    if (o.type === "file") return;
    if (o.type === "checkbox" || o.type === "radio") c.toggleAttribute("checked", o.checked);
    else if (o.tagName === "TEXTAREA") c.textContent = o.value;
    else if (o.tagName === "SELECT") c.querySelectorAll("option").forEach((p, k) => p.toggleAttribute("selected", k === o.selectedIndex));
    else c.setAttribute("value", o.value);
  });
  const paneles = document.querySelectorAll("[data-desliza]");
  copia.querySelectorAll("[data-desliza]").forEach((p, i) => {
    const y = paneles[i].scrollTop;
    if (y && p.firstElementChild) p.firstElementChild.style.marginTop = `-${y}px`;
    p.style.overflow = "hidden";
  });
  copia.querySelectorAll("script,link").forEach((n) => n.remove());
  let css = "";
  for (const hoja of document.styleSheets) for (const r of hoja.cssRules) css += r.cssText;
  const estilo = document.createElement("style");
  estilo.textContent = `${css} html{font-size:${getComputedStyle(document.documentElement).fontSize}!important}`;
  copia.querySelector("head").append(estilo);
  copia.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * escala}" height="${h * escala}" viewBox="0 0 ${w} ${h}">`
    + `<foreignObject width="${w}" height="${h}">${new XMLSerializer().serializeToString(copia)}</foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.round(w * escala); c.height = Math.round(h * escala);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
