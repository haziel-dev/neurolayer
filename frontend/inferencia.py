# Carga el modelo de nnU-Net una sola vez y segmenta pacientes para el servicio web.
# Hace lo mismo que scripts/inferir.py, pero sin llamar a la terminal:
# el modelo se queda cargado en la GPU y cada paciente tarda solo lo que dura la prediccion.

import os
import re
import shutil
import threading
import time
import uuid
from collections import OrderedDict
from io import BytesIO
from pathlib import Path

import numpy as np
import SimpleITK as sitk
from PIL import Image

# --- Configuracion: carpetas, secuencias y clases (igual que en scripts/) ---
# sequences debe tener el mismo orden que en preparar_dataset.py
root = Path(__file__).parent.parent
nnunet_dir = root / "nnunet"
output_dir = root / "predicciones"
temp_dir = output_dir / "temp_web"
flair_dir = output_dir / "flair"   # FLAIR de cada caso, para el visor de otros dispositivos

dataset_name = "Dataset001_TumorCerebral"
sequences = ["flair", "t1", "t1ce", "t2"]
class_names = {1: "necrosis", 2: "edema", 4: "realce"}
colors = {1: (255, 51, 51), 2: (51, 204, 51), 4: (255, 230, 0)}   # mismos que visualizar.py
valid_endings = (".nii.gz", ".nii")

# Opcional: elegir otro modelo o checkpoint sin tocar el codigo
#   set MODELO_FOLD=nnunet\results\...\fold_0      set MODELO_CHECKPOINT=checkpoint_final.pth
model_fold_env = os.environ.get("MODELO_FOLD")
checkpoint_env = os.environ.get("MODELO_CHECKPOINT", "checkpoint_best.pth")

# nnU-Net lee estas variables al importarse, por eso van antes del import
os.environ["nnUNet_raw"] = str(nnunet_dir / "raw")
os.environ["nnUNet_preprocessed"] = str(nnunet_dir / "preprocessed")
os.environ["nnUNet_results"] = str(nnunet_dir / "results")

import torch  # noqa: E402
from nnunetv2.imageio.simpleitk_reader_writer import SimpleITKIO  # noqa: E402
from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor  # noqa: E402


# Busca la carpeta del modelo: la de MODELO_FOLD o el ultimo fold entrenado (como inferir.py).
# Solo cuenta los que ya tienen el checkpoint: un entrenamiento recien empezado aun no lo tiene.
def find_fold_dir():
    if model_fold_env:
        return Path(model_fold_env).resolve()
    folds = sorted((p for p in (nnunet_dir / "results" / dataset_name).glob("*__3d_fullres/fold_*")
                    if (p / checkpoint_env).exists()),
                   key=lambda p: p.stat().st_mtime)
    if not folds:
        raise RuntimeError(f"No hay modelo entrenado con {checkpoint_env} en nnunet/results/")
    return folds[-1]


# Nombre de archivo seguro: paciente_01_flair.nii.gz -> paciente_01
def case_name(text):
    for ending in valid_endings:
        if text.lower().endswith(ending):
            text = text[:-len(ending)]
    text = re.sub(r"_(flair|t1ce|t1|t2|\d{4})$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"[^A-Za-z0-9_-]", "_", text).strip("_")
    return text[:80] or "caso"


def file_ending(filename):
    for ending in valid_endings:
        if filename.lower().endswith(ending):
            return ending
    raise ValueError(f"'{filename}' no es NIfTI (.nii.gz o .nii)")


# Lleva la FLAIR a 0-255 para dibujarla (recorta el 0.5% de valores extremos)
def to_uint8(volume):
    low, high = np.percentile(volume, [0.5, 99.5])
    scaled = (volume.astype(np.float32) - low) / max(high - low, 1e-6)
    return (np.clip(scaled, 0, 1) * 255).astype(np.uint8)


class Model:
    def __init__(self):
        self.fold_dir = find_fold_dir()
        self.trainer = self.fold_dir.parent.name.split("__")[0]
        self.fold = self.fold_dir.name.replace("fold_", "")
        self.checkpoint = checkpoint_env
        if not (self.fold_dir / self.checkpoint).exists():
            raise RuntimeError(f"No existe {self.fold_dir / self.checkpoint}")

        # GPU si hay; si no, CPU (mucho mas lento, pero funciona)
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.device_name = torch.cuda.get_device_name(0) if self.device.type == "cuda" else "CPU"

        # Mismos ajustes que nnUNetv2_predict: ventana deslizante con solapamiento 0.5,
        # peso gaussiano y espejos (test-time augmentation)
        self.predictor = nnUNetPredictor(tile_step_size=0.5, use_gaussian=True, use_mirroring=True,
                                         perform_everything_on_device=self.device.type == "cuda",
                                         device=self.device, verbose=False, allow_tqdm=False)
        fold = self.fold if self.fold == "all" else int(self.fold)
        self.predictor.initialize_from_trained_model_folder(str(self.fold_dir.parent), use_folds=(fold,),
                                                            checkpoint_name=self.checkpoint)

        # la GPU solo puede atender un paciente a la vez
        self.lock = threading.Lock()
        # ultimos casos en memoria para las vistas previas: {caso: (flair, prediccion)}
        self.previews = OrderedDict()

    def info(self):
        return {"trainer": self.trainer, "fold": self.fold, "checkpoint": self.checkpoint,
                "device": self.device.type, "device_name": self.device_name,
                "sequences": sequences, "classes": class_names}

    # uploads: {secuencia: (nombre_original, archivo_abierto)}; reference es opcional
    def predict(self, uploads, case, reference=None):
        start = time.time()
        job_dir = temp_dir / uuid.uuid4().hex
        job_dir.mkdir(parents=True)
        try:
            # --- 1) Guardar las secuencias con los nombres que pide nnU-Net ---
            channel_files = []
            for channel, sequence in enumerate(sequences):
                filename, stream = uploads[sequence]
                path = job_dir / f"{case}_{channel:04d}{file_ending(filename)}"
                with open(path, "wb") as f:
                    shutil.copyfileobj(stream, f)
                channel_files.append(path)

            # --- 2) Revisar que las secuencias esten alineadas (mismo tamano) ---
            reference_image = sitk.ReadImage(str(channel_files[0]))
            for sequence, path in zip(sequences[1:], channel_files[1:]):
                size = sitk.ReadImage(str(path)).GetSize()
                if size != reference_image.GetSize():
                    raise ValueError(f"{sequence.upper()} mide {size} y FLAIR {reference_image.GetSize()}: "
                                     "las secuencias deben estar alineadas")

            # --- 3) Prediccion: nnU-Net remuestrea, normaliza y aplica la ventana deslizante ---
            # se lee con el mismo lector que uso nnU-Net al entrenar (plans.json: SimpleITKIO)
            images, properties = SimpleITKIO().read_images([str(p) for p in channel_files])
            with self.lock:
                prediction = self.predictor.predict_single_npy_array(images, properties, None, None, False)
            prediction = prediction.astype(np.uint8)

            # --- 4) Regresar a la convencion de BraTS (realce = 4) y guardar ---
            # CopyInformation copia origen, spacing y direccion de la FLAIR original
            prediction[prediction == 3] = 4
            result = sitk.GetImageFromArray(prediction)
            result.CopyInformation(reference_image)
            result_file = output_dir / f"{case}_prediccion.nii.gz"
            sitk.WriteImage(result, str(result_file))

            # copia de la FLAIR para que otros dispositivos (el celular) puedan ver el resultado en 3D
            flair_dir.mkdir(parents=True, exist_ok=True)
            flair_file = flair_dir / f"{case}_flair{file_ending(channel_files[0].name)}"
            shutil.copyfile(channel_files[0], flair_file)

            # --- 5) Volumen de cada clase en mililitros ---
            voxel_ml = float(np.prod(reference_image.GetSpacing())) / 1000
            volumes = {name: round(float((prediction == value).sum()) * voxel_ml, 2)
                       for value, name in class_names.items()}

            # --- 6) Si se subio la etiqueta del experto, medir el Dice ---
            dice = None
            if reference is not None:
                filename, stream = reference
                path = job_dir / f"referencia{file_ending(filename)}"
                with open(path, "wb") as f:
                    shutil.copyfileobj(stream, f)
                expert = sitk.GetArrayFromImage(sitk.ReadImage(str(path)))
                if expert.shape != prediction.shape:
                    raise ValueError("La etiqueta de referencia no tiene el mismo tamano que las imagenes")
                expert[expert == 3] = 4   # por si viene en la convencion de nnU-Net
                dice = {}
                for value, name in class_names.items():
                    a, b = prediction == value, expert == value
                    dice[name] = round(float(2 * (a & b).sum() / max(a.sum() + b.sum(), 1)), 3)

            # --- 7) Guardar en memoria para las vistas previas ---
            flair = to_uint8(sitk.GetArrayFromImage(reference_image))
            self.previews[case] = (flair, prediction)
            self.previews.move_to_end(case)
            while len(self.previews) > 8:
                self.previews.popitem(last=False)

            # corte axial con mas tumor (o el del centro si no encontro nada)
            tumor_per_slice = (prediction > 0).sum(axis=(1, 2))
            best = int(tumor_per_slice.argmax()) if tumor_per_slice.any() else prediction.shape[0] // 2

            return {"case": case, "filename": result_file.name, "flair_filename": flair_file.name,
                    "slices": int(prediction.shape[0]),
                    "best_slice": best, "volumes_ml": volumes, "dice": dice,
                    "spacing": [round(s, 3) for s in reference_image.GetSpacing()],
                    "size": list(reference_image.GetSize()),
                    "seconds": round(time.time() - start, 1), "device": self.device_name}
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)

    # PNG de un corte axial: FLAIR en gris con la prediccion encima
    def preview_png(self, case, z, overlay=True):
        if case not in self.previews:
            raise KeyError(case)
        flair, prediction = self.previews[case]
        z = int(np.clip(z, 0, flair.shape[0] - 1))
        rgb = np.repeat(flair[z][..., None], 3, axis=2).astype(np.float32)
        if overlay:
            for value, color in colors.items():
                mask = prediction[z] == value
                rgb[mask] = 0.5 * rgb[mask] + 0.5 * np.array(color, dtype=np.float32)
        buffer = BytesIO()
        Image.fromarray(rgb.astype(np.uint8)).save(buffer, format="PNG")
        return buffer.getvalue()


# Lista los resultados que ya estan en predicciones/ (tambien los de scripts/inferir.py)
def list_predictions():
    files = sorted(output_dir.glob("*.nii.gz"), key=lambda p: p.stat().st_mtime, reverse=True)
    return [{"filename": p.name, "size_mb": round(p.stat().st_size / 1e6, 2),
             "modified": time.strftime("%Y-%m-%d %H:%M", time.localtime(p.stat().st_mtime))}
            for p in files]
