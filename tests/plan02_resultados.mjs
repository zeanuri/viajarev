// Resultados y evaluaciones del Plan 02 armados a mano, con la forma EXACTA de docs/CONTRATO.md § «Plan 02» (Resultado, Parada, Serie, Diagnostico, Evaluacion).
// No es una prueba (no acaba en .test.mjs): lo importan las pruebas de textos, gráfico y pantalla, y la comprobación en navegador.
// Las cifras son las de la tabla «Valores de hoy» del contrato (Bilbao → Catedral de Barcelona, 95 %, jue 17-dic-2026 08:00; Bilbao → Burgos, 75 %): el motor de hoy da
// el mismo plan de 2 paradas. Donde el contrato no da cifra (km del fallo, vuelta con el motor nuevo) están marcadas «inventado» y solo sirven para probar textos.
// Sin dependencias de Node: se puede servir tal cual al navegador.

export const SALIDA = 1797490800000;            // jue 17-dic-2026 08:00 de Madrid (07:00 UTC)
export const VUELTA = SALIDA + 9 * 3_600_000;   // 17:00
const MIN = 60_000;

const BILBAO = { lat: 43.2627, lon: -2.9253, nombre: "Bilbao" };
const BARCELONA = { lat: 41.384, lon: 2.1762, nombre: "Catedral de Barcelona" };
const BURGOS = { lat: 42.3408, lon: -3.6997, nombre: "Burgos" };

// ------------------------------------------------------------------------------------------------ cargadores y paradas

const cargador = (id, nombre, operador, potenciaKw, tomasCc, lat, lon) => ({ id, nombre, operador, potenciaKw, tomasCc, lat, lon, sinRevisar: true });
export const CARGADORES = {
  gallur: cargador("censo-2XQSM9OR0LVTTBHT8LMN", "Gallur", "Repsol", 180, 2, 41.8625, -1.3144),
  fraga: cargador("censo-JWTK8JHHUVJSAJE5EXVI", "Fraga", "Iberdrola", 180, 8, 41.5205, 0.3496),
  pancorbo: cargador("zunder-pancorbo", "Pancorbo", "Zunder", 340, 4, 42.5373, -3.0398),
  marina: cargador("censo-MARINAVELA", "Marina Vela Capitania", "Atlante", 120, 4, 41.3715, 2.1853),
  fontellas: cargador("censo-FONTELLAS", "Fontellas", "IONITY", 350, 6, 42.0063, -1.5995),
};

/** Una Parada de la forma del contrato. `m` = lo que cambia: lo demás son los valores de un cargador del censo con precio aproximado. */
function parada(cargadorX, m) {
  const mitad = (m.desvioKm ?? 0) / 2 * 0.2218 / 0.72; // % de batería que cuesta la media vuelta (inventado, pequeño)
  return {
    id: m.id ?? cargadorX.id, enDestino: false, cargador: cargadorX, nodo: Math.round(m.km * 4), km: m.km, desvioKm: 0, distanciaKm: 0.3,
    llegaPct: 10, salePct: 60, sobre80: false, antesPct: null, despuesPct: null,
    kwhBateria: 30, kwhFacturados: 32, minutosCarga: 15, minutosDesvio: 0,
    euros: 20, precio: 0.65, precioFranja: null, precioRango: null, precioAprox: true, precioVariable: false,
    llegadaMs: null, salidaMs: null, manual: false,
    ...m,
    antesPct: m.antesPct ?? (m.enDestino ? m.salidaPct : m.llegaPct + mitad),
    despuesPct: m.despuesPct ?? (m.salePct - mitad),
  };
}

// ------------------------------------------------------------------------------------------------ series y simulaciones

/** Serie del contrato: una curva lineal por tramo entre paradas (nodos cada `paso` km), con los saltos de cada parada. */
export function serieDe({ escenario, salidaPct, finalPct, kmTotal, paradas, sinParar }) {
  const nodos = (k0, p0, k1, p1, paso = 20) => {
    const n = Math.max(1, Math.round((k1 - k0) / paso));
    const kmNodo = [], socNodo = [];
    for (let i = 0; i <= n; i++) { kmNodo.push(k0 + (k1 - k0) * i / n); socNodo.push(p0 + (p1 - p0) * i / n); }
    return { kmNodo, socNodo };
  };
  const tramos = [];
  let k = 0, p = salidaPct;
  for (const x of paradas) {
    tramos.push({ desdeKm: k, hastaKm: x.km, ...nodos(k, p, x.km, x.antesPct) });
    k = x.km; p = x.despuesPct;
  }
  tramos.push({ desdeKm: k, hastaKm: kmTotal, ...nodos(k, p, kmTotal, finalPct) });
  const saltos = paradas.map((x) => ({ parada: x.id, km: x.km, antesPct: x.antesPct, llegaPct: x.llegaPct, salePct: x.salePct, despuesPct: x.despuesPct }));
  return { escenario, tramos, saltos, sinParar };
}

const sim = (km, soc0, finalPct, extra = {}) => {
  const n = Math.round(km / 20);
  const kmNodo = Array.from({ length: n + 1 }, (_, i) => km * i / n);
  const socNodo = kmNodo.map((x) => soc0 + (finalPct - soc0) * x / km);
  return {
    kmNodo, socNodo, socFin: finalPct, socMin: Math.min(soc0, finalPct), kwh100: 22.2, kwh: 22.2 * km / 100, subidaM: 3100, bajadaM: 3300, velMedia: 112,
    tCondH: km / 112, tCondLentoH: km / 104, filas: [{ T: 4 }, { T: 9 }], llegadaMs: SALIDA + (km / 112) * 3_600_000, ...extra,
  };
};

// ------------------------------------------------------------------------------------------------ Resultado

const base = (id, de, a, km, salidaMs) => ({
  id, de, a, por: [], km, salidaMs, escenario: "previsto", margen: 10, llegadaMinPct: 10,
  meteo: { fuente: "prevision", orientativo: false, manual: null }, parcial: false,
  fijadas: { vigentes: [], descartadas: [] }, objetivoLlegadaPct: null, topeUsado: null, diagnostico: null, error: null, avisos: [], desglose: null,
});

/** El plan de 2 paradas de Bilbao → Catedral de Barcelona con el 95 % (Gallur y Fraga): 395,9 min, 51,42 €, llegada 14:35 con 10,0 %. */
export function resultadoBarcelonaConParadas(extra = {}) {
  const g = parada(CARGADORES.gallur, { km: 258.3, llegaPct: 10.4, salePct: 58.9, kwhBateria: 35.0, kwhFacturados: 36.8, minutosCarga: 17.6, euros: 22.44, precio: 0.61 });
  const f = parada(CARGADORES.fraga, { km: 415.5, llegaPct: 10.0, salePct: 67.1, desvioKm: 5.6, minutosDesvio: 4.4, kwhBateria: 41.1, kwhFacturados: 43.3, minutosCarga: 21.7, euros: 28.98, precio: 0.67 });
  g.llegadaMs = SALIDA + 138 * MIN; g.salidaMs = g.llegadaMs + 17.6 * MIN + 10 * MIN;
  f.llegadaMs = SALIDA + 249 * MIN; f.salidaMs = f.llegadaMs + 21.7 * MIN + 10 * MIN;
  const paradas = [g, f];
  const sinParar = { previsto: { llega: false, minPct: -93.8, kmMin: 612.9, finalPct: -93.8 }, exigente: { llega: false, minPct: -118.7, kmMin: 612.9, finalPct: -118.7 } };
  const total = 395.9;
  return {
    ...base("ida", BILBAO, BARCELONA, 612.9, SALIDA),
    estado: "con_paradas", carga: "necesaria",
    sinParar,
    bateria: { salidaPct: 95, minPct: 10, kmMin: 258.3, finalPct: 10.0 },
    paradas,
    tiempos: { conducirMin: 328.0, conducirLentoMin: 352.0, cargarMin: 39.3, desvioMin: 8.7, gestionMin: 20, totalMin: total, salidaMs: SALIDA, llegadaMs: SALIDA + total * MIN },
    coste: { euros: 51.42, aproximado: true },
    energia: { consumidaKwh: 136, cargadaKwh: 76.1, facturadaKwh: 80.1 },
    topeUsado: 80,
    serie: serieDe({ escenario: "previsto", salidaPct: 95, finalPct: 10.0, kmTotal: 612.9, paradas, sinParar: { previsto: sim(612.9, 95, -93.8), exigente: sim(612.9, 95, -118.7) } }),
    sim: { previsto: sim(612.9, 95, -93.8), exigente: sim(612.9, 95, -118.7) },
    ...extra,
  };
}

/** Bilbao → Burgos con el 75 %, margen 10: llega sin parar con 16,8 % (con el tiempo exigente, 10,1 %). */
export function resultadoBurgosSinParar(extra = {}) {
  const sinParar = { previsto: { llega: true, minPct: 16.8, kmMin: 162.9, finalPct: 16.8 }, exigente: { llega: true, minPct: 10.1, kmMin: 162.9, finalPct: 10.1 } };
  const s = { previsto: sim(162.9, 75, 16.8), exigente: sim(162.9, 75, 10.1) };
  return {
    ...base("ida", BILBAO, BURGOS, 162.9, SALIDA),
    estado: "sin_parar", carga: "ninguna", sinParar,
    bateria: { salidaPct: 75, minPct: 16.8, kmMin: 162.9, finalPct: 16.8 }, paradas: [],
    tiempos: { conducirMin: 87.2, conducirLentoMin: 94, cargarMin: 0, desvioMin: 0, gestionMin: 0, totalMin: 87.2, salidaMs: SALIDA, llegadaMs: SALIDA + 87.2 * MIN },
    coste: { euros: 0, aproximado: false }, energia: { consumidaKwh: 41.9, cargadaKwh: 0, facturadaKwh: 0 },
    serie: serieDe({ escenario: "previsto", salidaPct: 75, finalPct: 16.8, kmTotal: 162.9, paradas: [], sinParar: s }), sim: s,
    ...extra,
  };
}

/** Lo mismo con margen 15 %: «justo» (previsto 16,8 % ≥ 15; exigente 10,1 % < 15). */
export function resultadoBurgosJusto(extra = {}) {
  const r = resultadoBurgosSinParar();
  return { ...r, estado: "justo", margen: 15, llegadaMinPct: 15, sinParar: { ...r.sinParar, exigente: { llega: false, minPct: 10.1, kmMin: 162.9, finalPct: 10.1 } }, ...extra };
}

/** Burgos con margen 15 y tiempo exigente: «Carga recomendada · 1 parada (tiempo exigente)» (Pancorbo, Zunder, precio variable). */
export function resultadoBurgosRecomendada(extra = {}) {
  const p = parada(CARGADORES.pancorbo, { km: 94.0, llegaPct: 35.9, salePct: 41.0, kwhBateria: 3.7, kwhFacturados: 3.9, minutosCarga: 1.9, euros: 2.71, precio: 0.69, precioVariable: true, precioAprox: true });
  p.llegadaMs = SALIDA + 55 * MIN; p.salidaMs = p.llegadaMs + 12 * MIN;
  const sinParar = { previsto: { llega: true, minPct: 16.8, kmMin: 162.9, finalPct: 16.8 }, exigente: { llega: false, minPct: 10.1, kmMin: 162.9, finalPct: 10.1 } };
  const s = { previsto: sim(162.9, 75, 16.8), exigente: sim(162.9, 75, 10.1) };
  const total = 105.6;
  return {
    ...base("ida", BILBAO, BURGOS, 162.9, SALIDA),
    estado: "con_paradas", carga: "recomendada", escenario: "exigente", margen: 15, llegadaMinPct: 15, sinParar,
    bateria: { salidaPct: 75, minPct: 15, kmMin: 162.9, finalPct: 15 }, paradas: [p],
    tiempos: { conducirMin: 93.1, conducirLentoMin: 100, cargarMin: 1.9, desvioMin: 0.6, gestionMin: 10, totalMin: total, salidaMs: SALIDA, llegadaMs: SALIDA + total * MIN },
    coste: { euros: 2.71, aproximado: true }, energia: { consumidaKwh: 44, cargadaKwh: 3.7, facturadaKwh: 3.9 }, topeUsado: 80,
    serie: serieDe({ escenario: "exigente", salidaPct: 75, finalPct: 15, kmTotal: 162.9, paradas: [p], sinParar: s }), sim: s,
    ...extra,
  };
}

/** «Solo Tesla» en Bilbao → Barcelona: no encadena (km y kmSiguiente inventados) y la 1.ª sugerencia es «Todas las redes». */
export function resultadoBarcelonaSinPlan(diagnostico = {}, extra = {}) {
  const sinParar = { previsto: { llega: false, minPct: -93.8, kmMin: 612.9, finalPct: -93.8 }, exigente: { llega: false, minPct: -118.7, kmMin: 612.9, finalPct: -118.7 } };
  const s = { previsto: sim(612.9, 95, -93.8), exigente: sim(612.9, 95, -118.7) };
  return {
    ...base("ida", BILBAO, BARCELONA, 612.9, SALIDA),
    estado: "sin_plan", carga: "necesaria", sinParar,
    bateria: { salidaPct: 95, minPct: -93.8, kmMin: 612.9, finalPct: -93.8 }, paradas: [],
    tiempos: { conducirMin: 328, conducirLentoMin: 352, cargarMin: 0, desvioMin: 0, gestionMin: 0, totalMin: 328, salidaMs: SALIDA, llegadaMs: null },
    coste: { euros: 0, aproximado: false }, energia: { consumidaKwh: 136, cargadaKwh: 0, facturadaKwh: 0 },
    serie: serieDe({ escenario: "previsto", salidaPct: 95, finalPct: -93.8, kmTotal: 612.9, paradas: [], sinParar: s }), sim: s,
    diagnostico: {
      causa: "sin_itinerario", detalle: "no_encadenan", km: 258, kmSiguiente: 330,
      sugerencias: [{ etiqueta: "Todas las redes", ajustes: { redesAnadidas: [], redesQuitadas: ["Tesla"] }, resumen: { paradas: 2, totalMin: 395.9, finalPct: 10.0 } }],
      ...diagnostico,
    },
    ...extra,
  };
}

export function resultadoBarcelonaFalloDatos(extra = {}) {
  return { ...resultadoBarcelonaSinPlan(), estado: "fallo_datos", diagnostico: null, error: { servicio: "datos", mensaje: "No se han podido cargar los datos de carga." }, ...extra };
}

/** La vuelta de Barcelona con el motor nuevo: sale con lo que deja la ida (10,0 %), carga en el destino (decisión A), Fraga y Fontellas. Cifras inventadas salvo los nombres del contrato. */
export function resultadoBarcelonaVuelta(extra = {}) {
  const d = parada(CARGADORES.marina, { id: `destino:${CARGADORES.marina.id}`, enDestino: true, km: 0, desvioKm: 5.4, salidaPct: 10, llegaPct: 10.0, salePct: 58, minutosCarga: 14, euros: 21.3, kwhBateria: 34, kwhFacturados: 36 });
  const f = parada(CARGADORES.fraga, { km: 194.8, llegaPct: 10, salePct: 62, desvioKm: 5.6, minutosCarga: 19, euros: 25.1, kwhBateria: 37, kwhFacturados: 39 });
  const t = parada(CARGADORES.fontellas, { km: 383.5, llegaPct: 10.3, salePct: 52, minutosCarga: 16, euros: 24.9, precio: 0.64, kwhBateria: 30, kwhFacturados: 32 });
  d.llegadaMs = VUELTA; d.salidaMs = VUELTA + 24 * MIN; f.llegadaMs = VUELTA + 190 * MIN; f.salidaMs = f.llegadaMs + 29 * MIN; t.llegadaMs = VUELTA + 330 * MIN; t.salidaMs = t.llegadaMs + 26 * MIN;
  const paradas = [d, f, t];
  const s = { previsto: sim(610, 10, -90), exigente: sim(610, 10, -110) };
  const total = 447.4;
  return {
    ...base("vuelta", BARCELONA, BILBAO, 610, VUELTA),
    estado: "con_paradas", carga: "necesaria",
    sinParar: { previsto: { llega: false, minPct: -90, kmMin: 610, finalPct: -90 }, exigente: { llega: false, minPct: -110, kmMin: 610, finalPct: -110 } },
    bateria: { salidaPct: 10, minPct: 10, kmMin: 194.8, finalPct: 10 }, paradas,
    tiempos: { conducirMin: 328, conducirLentoMin: 352, cargarMin: 49, desvioMin: 9, gestionMin: 30, totalMin: total, salidaMs: VUELTA, llegadaMs: VUELTA + total * MIN },
    coste: { euros: 71.3, aproximado: true }, energia: { consumidaKwh: 134, cargadaKwh: 101, facturadaKwh: 107 }, topeUsado: 80,
    serie: serieDe({ escenario: "previsto", salidaPct: 10, finalPct: 10, kmTotal: 610, paradas, sinParar: s }), sim: s,
    ...extra,
  };
}

// ------------------------------------------------------------------------------------------------ ajustes efectivos y Evaluacion

/** `ajustesEfectivos` con los valores por defecto (primera visita, salida del jueves 17 a las 08:00). `extra` sobrescribe. */
export function efectivo(extra = {}) {
  return {
    margen: 10, redes: [], tarjetas: [], prioridad: "tiempo", modoTarjetas: "flexible", potenciaMin: 50, tomasMin: 2,
    soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, llegadaMinPct: 10, socVuelta: null,
    ocupantes: 0, equipajeKg: 50, exigente: false, fijadas: { ida: [], vuelta: [] }, origenes: {},
    ...extra,
  };
}

export function evaluacion(trayectos, ajustes = efectivo(), extra = {}) {
  return { secuencia: 1, ajustes, parcial: trayectos.some((t) => t.parcial), trayectos, avisos: [], ...extra };
}

/** Un `obtenido` mínimo para la pantalla: la ruta (puntos y tramos) de cada trayecto. La línea es recta entre origen y destino (basta para dibujar). */
export function obtenidoDe(trayectos, extra = {}) {
  return {
    secuencia: 1, ahoraMs: SALIDA - 3_600_000, entrada: {},
    trayectos: trayectos.map((t) => {
      const puntos = Array.from({ length: 31 }, (_, i) => [t.de.lat + (t.a.lat - t.de.lat) * i / 30, t.de.lon + (t.a.lon - t.de.lon) * i / 30]);
      const tramos = Array.from({ length: 30 }, (_, i) => ({ km0: t.km * i / 30, L: t.km * 1000 / 30, alt: 300 + 250 * Math.sin(i / 4), clase: i % 5 ? "autopista" : "nacional" }));
      return { id: t.id, de: t.de, a: t.a, por: t.por, clave: t.id, ruta: { tramos, km: t.km, puntos, sinLimiteKm: 0, avisos: [] }, meteo: {}, fuente: "prevision", orientativo: false, salidaMs: t.salidaMs };
    }),
    datosCarga: {}, errorDatos: null,
    ...extra,
  };
}
