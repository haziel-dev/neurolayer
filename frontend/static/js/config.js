// Valores fijos de la aplicacion.

// Orden de canales del modelo (igual que inferencia.py): FLAIR 0, T1 1, T1ce 2, T2 3
export const SERIES = ["flair", "t1", "t1ce", "t2"];
export const NOMBRE_SERIE = { flair: "FLAIR", t1: "T1", t1ce: "T1ce", t2: "T2" };

// Valores de la etiqueta en convencion BraTS (inferencia.py: class_names).
// El orden es de afuera hacia adentro del tumor.
export const REGIONES = [
  { valor: 2, id: "edema", nombre: "Edema", color: "#3CD746" },
  { valor: 4, id: "realce", nombre: "Realce", color: "#FFE200" },
  { valor: 1, id: "necrosis", nombre: "Necrosis", color: "#FF3A34" },
];

// Criterios de REVISION definidos por el equipo. No son criterios clinicos.
export const UMBRALES = {
  componenteMenorMl: 0.5,     // un componente mas chico que esto se sugiere revisar
  ladoPredominante: 0.6,      // fraccion minima del volumen para decir que predomina un lado
  simetriaMinima: 0.9,        // simetria minima del cerebro para confiar en la linea media
  desacuerdoLineaMediaMm: 4,  // diferencia maxima entre los dos calculos de la linea media
};

export const NOTA = "Medidas de apoyo. No es un diagnóstico; requiere revisión de un especialista.";
