import mimetypes
import socket
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

import inferencia

sys.stdout.reconfigure(line_buffering=True)

# En algunos Windows el registro dice que .js es texto y el navegador rechaza los modulos
mimetypes.add_type("text/javascript", ".js")

frontend_dir = Path(__file__).parent
templates = Jinja2Templates(directory=frontend_dir / "templates")
state = {"model": None, "error": None, "last": None}
port = 8000


def local_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return None


def print_urls():
    ip = local_ip()
    print("\n" + "=" * 56)
    print(f"  En esta computadora:  http://127.0.0.1:{port}")
    if ip:
        print(f"  Desde el celular:     http://{ip}:{port}")
        print("  (el celular debe estar en la misma red Wi-Fi)")
    else:
        print("  No se encontro red Wi-Fi: solo funciona en esta computadora")
    print("=" * 56 + "\n")


# El modelo se carga una sola vez al arrancar; si falla, la pagina muestra el error
@asynccontextmanager
async def lifespan(app):
    inferencia.output_dir.mkdir(exist_ok=True)
    try:
        state["model"] = await run_in_threadpool(inferencia.Model)
        info = state["model"].info()
        print(f"Modelo: {info['trainer']}, fold {info['fold']}, {info['checkpoint']} en {info['device_name']}")
    except Exception as error:
        state["error"] = str(error)
        print(f"No se pudo cargar el modelo: {error}")
    print_urls()
    yield


app = FastAPI(title="Segmentacion de tumores cerebrales - nnU-Net", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=frontend_dir / "static"), name="static")


def get_model():
    if state["model"] is None:
        raise HTTPException(503, f"El modelo no esta cargado: {state['error']}")
    return state["model"]


@app.get("/", response_class=HTMLResponse)
def index(request: Request):
    return templates.TemplateResponse(request, "index.html", {"sequences": inferencia.sequences})


@app.get("/api/estado")
def status():
    if state["model"] is None:
        return {"ready": False, "error": state["error"]}
    return {"ready": True, **state["model"].info()}


@app.get("/api/predicciones")
def predictions():
    return inferencia.list_predictions()


# Las 4 secuencias van en el orden de inferencia.sequences (canal 0 = flair, ...)
@app.post("/infer")
def infer(flair: UploadFile = File(...), t1: UploadFile = File(...),
          t1ce: UploadFile = File(...), t2: UploadFile = File(...),
          referencia: UploadFile | None = File(None), caso: str = Form("")):
    model = get_model()
    files = {"flair": flair, "t1": t1, "t1ce": t1ce, "t2": t2}
    uploads = {sequence: (f.filename or "", f.file) for sequence, f in files.items()}
    reference = (referencia.filename, referencia.file) if referencia and referencia.filename else None
    case = inferencia.case_name(caso or flair.filename or "caso")
    try:
        result = model.predict(uploads, case, reference)
    except ValueError as error:
        raise HTTPException(400, str(error))
    except Exception as error:
        raise HTTPException(500, f"Fallo la inferencia: {error}")
    result["download_url"] = f"/download/{result['filename']}"
    result["flair_url"] = f"/flair/{result['flair_filename']}"
    result["id"] = uuid.uuid4().hex   # cada pagina sabe si ya mostro este resultado
    state["last"] = result
    return result


# La pagina pregunta cada pocos segundos; si el id cambio, muestra el resultado nuevo
@app.get("/api/ultimo")
def last_result():
    return state["last"]


@app.get("/flair/{filename}")
def flair(filename: str):
    path = inferencia.flair_dir / filename
    if Path(filename).name != filename or not path.is_file():
        raise HTTPException(404, "No existe esa FLAIR")
    return FileResponse(path, media_type="application/gzip", filename=filename)


# Solo entrega archivos que esten directamente dentro de predicciones/
@app.get("/download/{filename}")
def download(filename: str):
    path = inferencia.output_dir / filename
    if Path(filename).name != filename or not filename.endswith(".nii.gz") or not path.is_file():
        raise HTTPException(404, "No existe esa prediccion")
    return FileResponse(path, media_type="application/gzip", filename=filename)


@app.get("/preview/{case}/{z}.png")
def preview(case: str, z: int, overlay: bool = True):
    try:
        png = get_model().preview_png(case, z, overlay)
    except KeyError:
        raise HTTPException(404, "La vista previa ya no esta en memoria; vuelve a segmentar el caso")
    return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})


if __name__ == "__main__":
    # 0.0.0.0 = acepta conexiones de otros dispositivos de la red (el celular)
    uvicorn.run(app, host="0.0.0.0", port=port)
