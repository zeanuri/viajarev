// Servidor falso de los casos de aceptación del Plan 02 (docs/CONTRATO.md § «Plan 02»): sirve SIN RED las respuestas reales grabadas
// por tools/grabar_plan02.mjs (Valhalla /route, /trace_attributes y /height, y la previsión de Open-Meteo) y los datos de carga congelados.
// No es una prueba (no acaba en .test.mjs): lo importan las pruebas.
//
//   import { servidorGrabado, depsGrabadas, leerDatosCarga, CASOS, AHORA, ENTRADAS } from "./casos/plan02/servidor.mjs";
//   const s = servidorGrabado();                                   // s.fetch falso, s.llamadas (cada petición: { servicio, url, ... })
//   const obtenido = await obtenerViaje(ENTRADAS.barcelona(), { ...depsGrabadas(P, s), datosCarga: await leerDatosCarga() });
//
// Cada petición se reparte entre las cuatro grabaciones por sus extremos (primer y último punto de la forma, de las localizaciones o de la
// lista de coordenadas de la previsión), sin guardar estado: sirve igual si las peticiones llegan en paralelo o en otro orden.
import { readFileSync } from "node:fs";
import { cargarDatosCarga } from "../../../js/calculo.js";
import { instanteMadrid } from "../../../js/meteo.js";
import { decodificarPolyline, vaciarCacheMemoria } from "../../../js/ruta.js";

const DIR = new URL("./", import.meta.url);
const leer = (nombre) => JSON.parse(readFileSync(new URL(nombre, DIR), "utf8"));

/** Las cuatro grabaciones: `bilbao_barcelona` y `bilbao_burgos`, cada una con `ida` y `vuelta`. */
export const CASOS = {
  bilbao_barcelona: { ida: leer("bilbao_barcelona_ida.json"), vuelta: leer("bilbao_barcelona_vuelta.json") },
  bilbao_burgos: { ida: leer("bilbao_burgos_ida.json"), vuelta: leer("bilbao_burgos_vuelta.json") },
};
const TODAS = Object.values(CASOS).flatMap((c) => [c.ida, c.vuelta]);
/** Normales de 10 años (archivo de Open-Meteo) de Bilbao → Burgos con salida a 30 días: lo que pide `obtenerMeteo` cuando la salida pasa de ahora + 15 días. */
export const NORMALES = leer("bilbao_burgos_ida_normales.json");
const ARCHIVO = new Map(NORMALES.peticiones.map((p) => [p.url, p.respuesta]));

/** El «ahora» del cálculo: el instante en que se grabó la previsión (jueves 17-dic-2026 a las 08:00 de Madrid cae dentro de sus 16 días). */
export const AHORA = CASOS.bilbao_barcelona.ida.meteo.ahoraMs;
export const SALIDA = instanteMadrid("2026-12-17T08:00");
export const VUELTA = instanteMadrid("2026-12-17T17:00");
/** Viernes 15-ene-2027 a las 08:00: 30 días después de la grabación, así que la meteo sale de las normales (solo Bilbao → Burgos, ida). */
export const SALIDA_30D = NORMALES.salidaMs;

export const BILBAO = { ...CASOS.bilbao_barcelona.ida.origen };
export const BARCELONA = { ...CASOS.bilbao_barcelona.ida.destino };
export const BURGOS = { ...CASOS.bilbao_burgos.ida.destino };

/** Entradas de `obtenerViaje` de los casos de aceptación (§ 6 del plan): Bilbao → Catedral de Barcelona (95 %, 08:00) y Bilbao → Burgos (75 %, 08:00). */
export const ENTRADAS = {
  barcelona: (extra = {}) => ({ origen: BILBAO, destino: BARCELONA, idaYVuelta: false, salidaMs: SALIDA, soc0: 95, velocidadRelativa: 100, ocupantes: 0, equipajeKg: 50, minimo: 0, factorConsumo: 1, ...extra }),
  burgos30d: (extra = {}) => ({ origen: BILBAO, destino: BURGOS, idaYVuelta: false, salidaMs: SALIDA_30D, soc0: 75, velocidadRelativa: 100, ocupantes: 0, equipajeKg: 50, minimo: 0, factorConsumo: 1, ...extra }),
  burgos: (extra = {}) => ({ origen: BILBAO, destino: BURGOS, idaYVuelta: false, salidaMs: SALIDA, soc0: 75, velocidadRelativa: 100, ocupantes: 0, equipajeKg: 50, minimo: 0, factorConsumo: 1, ...extra }),
};

// Extremos de la petición frente a origen y destino de cada grabación. La previsión se pide cada ~25 km, así que su último punto puede quedar a 20 km del destino: tolerancia mayor
const cerca = (a, b, tol) => Math.abs(a.lat - b.lat) < tol && Math.abs(a.lon - b.lon) < tol;
const grabacion = (primero, ultimo, tol = 0.02) => TODAS.find((f) => cerca(primero, f.origen, tol) && cerca(ultimo, f.destino, tol));
const json = (x, estado = 200) => new Response(JSON.stringify(x), { status: estado });
const noGrabada = (que) => new Response(`${que}: no hay grabación de esta petición`, { status: 404 });

/**
 * `fetch` falso. `llamadas` apunta cada petición como { servicio: "ruta" | "traza" | "altura" | "prevision" | "normales" | "otro", url, metodo, caso }, para que las pruebas cuenten peticiones
 * (p. ej. «recalcular no pide nada»). `antes(registro)` (opcional) puede devolver una `Response` para forzar un fallo.
 */
export function servidorGrabado({ antes } = {}) {
  // `ruta.js` guarda las rutas en memoria aunque `cache` sea null: sin vaciarla, un segundo cálculo no haría ninguna petición de ruta y
  // las pruebas que cuentan peticiones («recalcular pide 0») no distinguirían un acierto de caché de un recálculo sin red. Cada servidor nuevo empieza en frío.
  vaciarCacheMemoria();
  const llamadas = [];
  const f = async (url, init = {}) => {
    const u = String(url);
    const reg = { servicio: "otro", url: u, metodo: init.method ?? "GET", caso: null };
    llamadas.push(reg);
    const forzada = antes?.(reg, llamadas);
    if (forzada) return forzada;
    if (u.startsWith("https://valhalla1.openstreetmap.de/")) {
      const cuerpo = init.body ? JSON.parse(init.body) : {};
      // /route: `locations`; /trace_attributes: `encoded_polyline` (la forma de la ruta); /height: `shape`
      const pts = cuerpo.locations ?? cuerpo.shape
        ?? (cuerpo.encoded_polyline ? decodificarPolyline(cuerpo.encoded_polyline).map(([lat, lon]) => ({ lat, lon })) : []);
      const g = pts.length ? grabacion(pts[0], pts[pts.length - 1]) : null;
      reg.caso = g?.id ?? null;
      if (u.endsWith("/route")) { reg.servicio = "ruta"; return g ? json(g.valhalla.route) : noGrabada("/route"); }
      if (u.endsWith("/trace_attributes")) { reg.servicio = "traza"; return g ? json(g.valhalla.trace) : noGrabada("/trace_attributes"); }
      if (u.endsWith("/height")) {
        reg.servicio = "altura";
        const h = g ? cuerpo.shape.map((p) => g.alturaValhalla[`${p.lat},${p.lon}`]) : [];
        return g && h.every((x) => x !== undefined) ? json({ height: h }) : noGrabada("/height");
      }
    }
    if (u.startsWith("https://api.open-meteo.com/v1/forecast")) {
      reg.servicio = "prevision";
      const q = new globalThis.URL(u).searchParams;
      const la = q.get("latitude").split(",").map(Number);
      const lo = q.get("longitude").split(",").map(Number);
      const g = grabacion({ lat: la[0], lon: lo[0] }, { lat: la[la.length - 1], lon: lo[lo.length - 1] }, 0.25);
      reg.caso = g?.id ?? null;
      return g ? json(g.meteo.respuesta) : noGrabada("previsión");
    }
    if (u.startsWith("https://archive-api.open-meteo.com/v1/archive")) {
      reg.servicio = "normales";
      reg.caso = NORMALES.id;
      return ARCHIVO.has(u) ? json(ARCHIVO.get(u)) : noGrabada("normales (solo hay las de la salida a 30 días de Bilbao → Burgos)");
    }
    return noGrabada(u);
  };
  return { fetch: f, llamadas };
}

const sinEsperas = async () => {};

/** `deps` de `obtenerViaje` para reproducir sin red: el fetch falso, sin caché de ruta, sin esperas y con el `ahoraMs` de la grabación. */
/** Vacía la caché de rutas en memoria de `ruta.js` (la llama `servidorGrabado()`; exportada por si una prueba la necesita entre dos cálculos con el mismo servidor). */
export const reiniciar = () => vaciarCacheMemoria();

export const depsGrabadas = (P, servidor = servidorGrabado()) => ({ P, fetch: servidor.fetch, cache: null, esperar: sinEsperas, esperarMeteo: sinEsperas, ahoraMs: AHORA });

/** Los datos de carga congelados, leídos con `cargarDatosCarga` del propio módulo: { cargadores, curva, censo, festivos, sinCenso? } (sin `P` ni `cargaMaxKw`: los pone quien llama). */
export async function leerDatosCarga() {
  const d = leer("datos_carga.json");
  return cargarDatosCarga(async (ruta) => {
    if (!(ruta in d)) throw new Error(`datos_carga.json no trae ${ruta}`);
    return structuredClone(d[ruta]);
  });
}
