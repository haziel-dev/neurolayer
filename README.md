# Neurolayer: interfaz web

Visor 2D y 3D para segmentar tumores cerebrales en resonancia magnética con un modelo nnU-Net v2.
Hecho con FastAPI y JavaScript, sin React ni compilación.

Prototipo de investigación: no sirve para diagnóstico.

## Instalar y abrir

Con Python 3.10, en PowerShell:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r frontend/requirements-web.txt
.venv\Scripts\python.exe frontend/app.py
```

Abre http://localhost:8000.

## Modelo

Este repositorio contiene solo la interfaz. Sin un modelo entrenado la página abre, pero no puede segmentar.
Coloca el modelo de nnU-Net así:

```
nnunet/results/Dataset001_TumorCerebral/<entrenador>__nnUNetPlans__3d_fullres/
├── dataset.json
├── plans.json
└── fold_0/checkpoint_best.pth
```

Para segmentar se suben cuatro secuencias alineadas del mismo paciente: FLAIR, T1, T1ce y T2 (`.nii` o `.nii.gz`).

## Datos

No se incluyen estudios de pacientes. Por eso el botón Demo no aparece, y las pruebas (`npm test`) y el
script de capturas necesitan un caso propio en `frontend/static/demo/`.

Detalles de cada archivo en [frontend/LEEME.md](frontend/LEEME.md).
