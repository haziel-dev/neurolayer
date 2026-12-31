# Neurolayer: interfaz web

FastAPI + HTML + JavaScript (módulos, sin compilar). No usa React ni necesita internet.

## Ejecutar

```powershell
# desde la carpeta que contiene frontend/
.venv\Scripts\python.exe frontend/app.py
```

Abre http://localhost:8000. **Abrir caso Demo** muestra `paciente_01` ya calculado, sin usar la GPU.

## Archivos (`static/js/`)

| Archivo | Qué hace |
|---|---|
| `config.js` | Etiquetas, colores y umbrales de revisión del equipo (no son criterios clínicos) |
| `nifti.js` | Lee NIfTI y lo orienta según su encabezado |
| `reporte.js` | Medidas y frases por reglas. Funciones puras, sin IA |
| `estado.js` | Estado único: lo que cambia en el panel se refleja en 2D y 3D |
| `vista2d.js`, `contornos.js` | Cortes, cortina, contornos y mira |
| `vista3d.js`, `superficie.js`, `mallas.worker.js` | 3D con three.js, superficies y plano de corte |
| `captura.js` | Pantalla a PNG |
| `app.js` | Une todo |

three.js (en `static/vendor/`) reemplaza a NiiVue porque se necesitaba recortar las superficies con
un plano, separar capas y exportar sin fondo.

## Pruebas del reporte

Con Node 22 o más nuevo, en `frontend/`: `npm test`

## Capturas y clips para la presentación

```powershell
npm i --no-save playwright-core
node herramientas/capturas.mjs
```

Necesita el servidor encendido, Microsoft Edge y ffmpeg. Guarda en `capturas/`.

## Qué es prototipo

Solo **Huawei Cloud ECS**: aparece como "Propuesto", sin conexión.

## Datos

`static/demo/` contiene un estudio de paciente. No lo publiques sin revisar la licencia del dataset.
`empaquetar_jetson.ps1 -SoloServidor` no lo incluye; ahí el botón Demo se oculta solo.
