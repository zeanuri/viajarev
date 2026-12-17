// Cálculo de un viaje (ida y, si se pide, vuelta). Sin DOM y sin node:fs: lo usan la página y la línea de órdenes. Contrato en docs/CONTRATO.md § «Plan 02».
//
//   const obtenido = await obtenerViaje(entrada, { alProgreso, leerJson });   // lo que pide red: rutas, altitud, meteo y datos de carga
//   const evaluacion = evaluarViaje(obtenido, ajustes);                        // simula y planifica, sin red ni reloj
//
// Orden de las peticiones: ruta de ida → meteo de la ida → ruta de vuelta → meteo de la vuelta, UNA DETRÁS DE OTRA (Valhalla público admite 1 petición por segundo).
// La vuelta es un trayecto propio (destino → origen), no la ida al revés, y su meteo se pide con su propia hora.
import { URL as SERVICIOS, DIAS_PREVISION, TOPE_CARGA, PARADA_MINIMO_CERCA_KM } from "./contrato.js";
import { planificar, alternativas, candidatosDe, sesionPlan, indexarCercanos, socNodos, redesDeLista, planesB, filtrosPlanB, esGemelo } from "./carga.js";
import { indexarOperadores, cargadoresDeCenso } from "./censo.js";
import { masa } from "./motor.js";
import { tarifaValida } from "./precios.js";
import { escalarCurva } from "./coche.js";
import { simularEscenarios, llega } from "./veredicto.js";
import { ajustesEfectivos, validarAjustes, aplicarSugerencia, fijarParada, mensajeMasa } from "./ajustes.js";
import { desgloseConsumo } from "./desglose.js";
import { obtenerTrayecto as obtenerTrayectoReal, MAX_POR, claveRuta } from "./ruta.js";
import { obtenerMeteo as obtenerMeteoReal, meteoManual, partesMadrid } from "./meteo.js";
import { hora, numeroCorto, pct, pctAbajo, km as textoKm } from "./vista.js";

const HORA_MS = 3_600_000;
/** La clave de `precios` con la que se calcula el precio de siempre de un cargador (el directo, aproximado). Ya no es un ajuste del usuario (Plan 03): las tarjetas lo sustituyen donde valen. */
const PAGO_PRECIO = "directo";

/** Error para el usuario: `mensaje` en castellano y `servicio` ("valhalla" | "altitud" | "meteo" | "entrada"). */
export class ErrorCalculo extends Error {
  constructor(mensaje, servicio = "entrada", causa) {
    super(mensaje);
    this.name = "ErrorCalculo";
    this.mensaje = mensaje;
    this.servicio = servicio;
    if (causa !== undefined) this.causa = causa;
  }
}

// ---------------------------------------------------------------------------------------------- entrada

const finito = (x) => typeof x === "number" && Number.isFinite(x);

function punto(p, nombre, porDefecto = nombre === "origen" ? "Origen" : "Destino") {
  if (!p || !finito(p.lat) || !finito(p.lon)) {
    throw new ErrorCalculo(`Elige el ${nombre} de la lista de sugerencias o márcalo en el mapa.`);
  }
  return { lat: p.lat, lon: p.lon, nombre: String(p.nombre ?? "").trim() || porDefecto };
}

/** Puntos intermedios («Pasando por»): como mucho MAX_POR, en orden. Solo afectan a la ida. */
function puntosPor(lista) {
  const l = lista === undefined || lista === null ? [] : lista;
  if (!Array.isArray(l)) throw new ErrorCalculo("Los puntos intermedios no son válidos.");
  if (l.length > MAX_POR) throw new ErrorCalculo(`Como mucho ${MAX_POR} puntos intermedios.`);
  return l.map((p, i) => punto(p, `punto intermedio ${i + 1}`, `Punto intermedio ${i + 1}`));
}

// ---------------------------------------------------------------------------------------------- cálculo

function comoErrorCalculo(err, servicioPorDefecto) {
  if (err instanceof ErrorCalculo) return err;
  if (err && typeof err.mensaje === "string") {
    return new ErrorCalculo(err.mensaje, err.servicio ?? servicioPorDefecto, err);
  }
  return new ErrorCalculo(
    `Algo ha fallado en el cálculo${err?.message ? ` (${err.message})` : ""}. Inténtalo de nuevo.`, servicioPorDefecto, err);
}

// ---------------------------------------------------------------------------------------------- carga (parte 2)

/**
 * Carga los datos de las paradas: `leerJson(ruta)` devuelve el JSON de un fichero de datos/ (la página lo hace con `fetch`;
 * la línea de órdenes, con `fs`). → { cargadores, curva, censo, festivos, tarjetas, sinCenso? }. Error para el usuario (servicio "datos") si falta o no sirve
 * la lista revisada o la curva. Las tarjetas de carga (datos/tarjetas.json, Plan 03) son opcionales: `tarjetas` es la lista de las válidas ([] si el fichero falta o no vale; nunca lanza). El censo oficial (datos/censo.json con datos/operadores.json) es opcional: si falta o falla, `censo` queda
 * vacío, `sinCenso` es true y el plan sigue con la lista revisada sola. Los festivos nacionales (datos/festivos.json, para los precios por hora) también son
 * opcionales: `festivos` es un Set de «AAAA-MM-DD» (vacío si falta o no vale; entonces solo cuentan los fines de semana) y nunca lanza ni marca `sinCenso`.
 */
export async function cargarDatosCarga(leerJson) {
  let datos;
  try {
    const [cargadores, curva] = await Promise.all([leerJson("datos/cargadores.json"), leerJson("datos/curva_carga.json")]);
    if (!Array.isArray(cargadores) || !Array.isArray(curva?.puntos)) throw new Error("formato");
    datos = { cargadores, curva, censo: [], festivos: new Set(), tarjetas: [] };
  } catch (err) {
    throw new ErrorCalculo("No se han podido cargar los datos de los cargadores (datos/cargadores.json y datos/curva_carga.json). Recarga la página.", "datos", err);
  }
  try {
    const lista = (await leerJson("datos/festivos.json"))?.festivos;
    datos.festivos = new Set((Array.isArray(lista) ? lista : []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)));
  } catch { /* sin festivos: solo los fines de semana */ }
  try {
    datos.tarjetas = tarjetasValidas(await leerJson("datos/tarjetas.json"));
  } catch { /* sin tarjetas: el plan es el neutro de siempre */ }
  try {
    const [censo, operadores] = await Promise.all([leerJson("datos/censo.json"), leerJson("datos/operadores.json")]);
    datos.censo = cargadoresDeCenso(censo, indexarOperadores(operadores));
    if (!datos.censo.length) throw new Error("vacío");
    // «Todos los cargadores» de verdad (Plan 02): las estaciones de un operador que el censo no reconoce (Costco, InstaVolt, Aena…) no tienen ningún precio; con el pago directo entran
    // con el precio orientativo de por defecto (el de la tarjeta Toyota Go de toda la tabla, ≈ 0,65 €/kWh), marcado aproximado como los demás de este pago. Solo `directo`: con una tarjeta o app concreta siguen sin valer.
    const porDefecto = operadores?.porDefecto?.toyota_go;
    if (typeof porDefecto === "number" && porDefecto > 0) {
      datos.censo = datos.censo.map((c) => (Object.values(c.precios).every((v) => v === null) ? { ...c, precios: { ...c.precios, directo: porDefecto } } : c));
    }
  } catch {
    datos.censo = [];
    datos.sinCenso = true;
  }
  return datos;
}

/** Un precio de tarjeta válido: null/ausente, un número > 0 o un precio horario válido (precios.js). */
const precioTarjeta = (p) => p === null || p === undefined || tarifaValida(p) !== null;
/** Una entrada de precios de tarjeta (`porDefecto` o `porRed[red]`): un precio válido o `{ tramos: [{ desdeKw, precio, aprox? }], aprox? }` con `desdeKw` distintos. */
function entradaTarjetaValida(e) {
  if (!(e !== null && typeof e === "object" && Array.isArray(e.tramos))) return precioTarjeta(e);
  if (!e.tramos.length || (e.aprox !== undefined && typeof e.aprox !== "boolean")) return false;
  const kw = e.tramos.map((t) => t?.desdeKw);
  return e.tramos.every((t) => t && typeof t === "object" && Number.isFinite(t.desdeKw) && t.desdeKw >= 0 && tarifaValida(t.precio) !== null && (t.aprox === undefined || typeof t.aprox === "boolean")) && new Set(kw).size === kw.length;
}

/**
 * Las tarjetas válidas de `datos/tarjetas.json` (`{ tarjetas: [{ id, nombre, tipo, redes: "todas" | [red], excluye?: [red], precios: { porDefecto, porRed, aprox? }, cuota, fuente, fecha }] }`): las que tienen `id` y `nombre` de texto,
 * `redes` «todas» o una lista no vacía de nombres, `excluye` (opcional) una lista de nombres y precios nulos, positivos u horarios, o por tramos de potencia (`entradaTarjetaValida`); una tarjeta mal formada se tira sola.
 * Fichero ausente o con otra forma, []. Los ids repetidos se quedan con la primera. Una red que no existe en los datos no es un error: no casa con ninguna estación.
 */
export function tarjetasValidas(fichero) {
  const lista = Array.isArray(fichero?.tarjetas) ? fichero.tarjetas : [];
  const vistos = new Set();
  const nombres = (x) => Array.isArray(x) && x.every((n) => typeof n === "string" && n);
  return lista.filter((t) => {
    if (!t || typeof t !== "object" || typeof t.id !== "string" || !t.id || typeof t.nombre !== "string" || !t.nombre || vistos.has(t.id)) return false;
    if (!(t.redes === "todas" || (nombres(t.redes) && t.redes.length > 0))) return false;
    if (t.excluye !== undefined && !nombres(t.excluye)) return false;
    const p = t.precios;
    if (!p || typeof p !== "object" || !entradaTarjetaValida(p.porDefecto)) return false;
    if (p.aprox !== undefined && typeof p.aprox !== "boolean") return false;
    if (p.porRed !== undefined && (p.porRed === null || typeof p.porRed !== "object" || !Object.values(p.porRed).every(entradaTarjetaValida))) return false;
    vistos.add(t.id);
    return true;
  });
}

const REDES_LISTA = new WeakMap();
/**
 * Las redes de carga de los datos (Plan 03) y cuántas estaciones tiene cada una: [{ nombre, sitios }] de más a menos sitios (a igualdad, por nombre). La red es el `operador` de la estación partido por « | »
 * (una estación de dos redes suma en las dos); cuenta la lista revisada y el censo. La pantalla usa las 12 primeras como «Redes preferidas» y todas para el buscador. [] sin datos.
 */
export function redesDeDatos(datosCarga) {
  if (!datosCarga) return [];
  let r = REDES_LISTA.get(datosCarga);
  if (!r) { r = redesDeLista(cargadoresDelPlan(datosCarga)); REDES_LISTA.set(datosCarga, r); }
  return r;
}

/** Candidatos de un plan: la lista revisada y, si hay, el censo oficial (sin revisar). */
const cargadoresDelPlan = (datos) => (datos.censo?.length ? [...datos.cargadores, ...datos.censo] : datos.cargadores);

// ==================================================================================================== Plan 02: obtener, evaluar y el resultado por trayecto
// docs/CONTRATO.md § «Plan 02». `obtenerViaje` pide a la red (ruta, altitud, meteo, datos de carga) y `evaluarViaje` simula y planifica SIN red, sin reloj y sin estado.

const DIA_MS = 86_400_000;
const EPS = 1e-9;
/** Ida y vuelta (decisión del usuario, 17-dic-2026): hasta cuántos puntos por encima de la llegada mínima se prueba la llegada de la ida, y de cuánto en cuánto. */
const SUBIDA_LLEGADA_MAX = 10;
const PASO_LLEGADA = 1;
const diaMadrid = (ms) => { const p = partesMadrid(ms); return Date.UTC(p.anio, p.mes - 1, p.dia); };

/** Lo que de la entrada pide red (lo que hoy hace `normalizarEntrada` y no depende del coche ni de los ajustes): puntos, «por», fechas, hora pasada salvo meteo manual. */
function entradaDeRed(e, ahoraMs) {
  if (!e || typeof e !== "object") throw new ErrorCalculo("Faltan los datos del viaje.");
  const idaYVuelta = Boolean(e.idaYVuelta);
  const r = {
    origen: punto(e.origen, "origen"), destino: punto(e.destino, "destino"), por: puntosPor(e.por), idaYVuelta,
    salidaMs: e.salidaMs, vueltaMs: idaYVuelta ? e.vueltaMs : null, meteoManual: e.meteoManual ?? null,
  };
  if (!finito(r.salidaMs)) throw new ErrorCalculo("Falta la fecha y la hora de salida.");
  if (idaYVuelta && !finito(r.vueltaMs)) throw new ErrorCalculo("Falta la fecha y la hora de la vuelta.");
  if (idaYVuelta && r.vueltaMs <= r.salidaMs) throw new ErrorCalculo("La vuelta tiene que ser después de la salida.");
  if (!r.meteoManual) {
    const limite = Math.floor(ahoraMs / HORA_MS) * HORA_MS;
    if (r.salidaMs < limite) throw new ErrorCalculo("La hora de salida ya ha pasado: elige una hora a partir de ahora.");
    if (idaYVuelta && r.vueltaMs < limite) throw new ErrorCalculo("La hora de la vuelta ya ha pasado: elige una hora a partir de ahora.");
  }
  return r;
}

const ERROR_DATOS = "No se han podido cargar los datos de los cargadores (datos/cargadores.json y datos/curva_carga.json). Recarga la página.";

/** Los datos de carga se piden a la vez que la primera ruta: su fallo NO se propaga (queda en `errorDatos`). */
function datosEnSegundoPlano(deps, previo) {
  if (deps.datosCarga !== undefined) return Promise.resolve({ datosCarga: deps.datosCarga, errorDatos: null });
  if (deps.leerJson) {
    return cargarDatosCarga(deps.leerJson).then((datosCarga) => ({ datosCarga, errorDatos: null }), (err) => ({ datosCarga: null, errorDatos: comoErrorCalculo(err, "datos") }));
  }
  if (previo) return Promise.resolve({ datosCarga: previo.datosCarga, errorDatos: previo.errorDatos });
  return Promise.resolve({ datosCarga: null, errorDatos: new ErrorCalculo(ERROR_DATOS, "datos") });
}

/**
 * Lo que pide red, una sola vez por «Calcular»: ruta de ida → meteo de la ida → ruta de vuelta → meteo de la vuelta, UNA DETRÁS DE OTRA (Valhalla público: 1 petición por segundo);
 * los datos de carga (`leerJson`) a la vez que la primera ruta. No necesita el coche ni ningún ajuste. Con `deps.previo` reaprovecha la ruta (y la meteo) que `necesitaRed` dice que no cambian.
 *   entrada = { origen, destino, por: [], idaYVuelta, salidaMs, vueltaMs | null, meteoManual: { T, v, d, p } | null }
 *   deps    = { fetch, cache, ahoraMs, esperar, esperarMeteo, alProgreso, leerJson, datosCarga? (ya leídos: pruebas), previo?, secuencia?, obtenerTrayecto?, obtenerMeteo? }
 * Lanza ErrorCalculo (servicio «entrada» | «valhalla» | «altitud» | «meteo»): un fallo de ruta o de meteo no devuelve un `obtenido` a medias. → `obtenido` (inmutable: ver el contrato).
 */
export async function obtenerViaje(entradaCruda, deps = {}) {
  const { obtenerTrayecto = obtenerTrayectoReal, obtenerMeteo = obtenerMeteoReal, ahoraMs = Date.now(), alProgreso, previo = null, secuencia = null } = deps;
  const entrada = entradaDeRed(entradaCruda, ahoraMs);
  const datosP = datosEnSegundoPlano(deps, previo); // sin await: el fallo de la lectura nunca es un rechazo sin atender
  const baseFetch = deps.fetch ?? ((u, o) => globalThis.fetch(u, o));
  const necesidades = previo ? necesitaRed(previo, { entrada, salidaMs: entrada.salidaMs, vueltaMs: entrada.vueltaMs }) : null;
  const deseados = [{ id: "ida", de: entrada.origen, a: entrada.destino, salidaMs: entrada.salidaMs, por: entrada.por }];
  if (entrada.idaYVuelta) deseados.push({ id: "vuelta", de: entrada.destino, a: entrada.origen, salidaMs: entrada.vueltaMs, por: [] });

  const avisarPaso = (id, trayecto, texto) => alProgreso?.({ id, trayecto, texto });
  const de = (t) => (t.id === "ida" ? "de ida" : "de vuelta");
  const trayectos = [];
  for (const t of deseados) {
    const antes = previo?.trayectos.find((x) => x.id === t.id) ?? null;
    const red = necesidades ? necesidades[t.id]?.red ?? [] : ["ruta", "meteo"];
    let ruta = antes && !red.includes("ruta") ? antes.ruta : null;
    if (!ruta) {
      let avisadaAltitud = false;
      const fetchObservado = (url, init) => {
        if (!avisadaAltitud && String(url).startsWith(SERVICIOS.altitud)) { avisadaAltitud = true; avisarPaso("altitud", t.id, `Altitud de la ruta ${de(t)}…`); }
        return baseFetch(url, init);
      };
      avisarPaso("ruta", t.id, `Buscando la ruta ${de(t)}…`);
      try {
        const opciones = { fetch: fetchObservado };
        if ("cache" in deps) opciones.cache = deps.cache;
        if (deps.esperar) opciones.esperar = deps.esperar;
        if (t.por.length) opciones.por = t.por.map((p) => ({ lat: p.lat, lon: p.lon, nombre: p.nombre }));
        ruta = await obtenerTrayecto({ lat: t.de.lat, lon: t.de.lon }, { lat: t.a.lat, lon: t.a.lon }, opciones);
      } catch (err) {
        throw comoErrorCalculo(err, "valhalla");
      }
    }
    let meteo;
    let salidaMeteoMs = t.salidaMs;
    if (entrada.meteoManual) {
      meteo = meteoManual(entrada.meteoManual); // se construye al momento, sin red
    } else if (antes && !red.includes("meteo") && !red.includes("ruta") && antes.meteo.fuente !== "manual") {
      meteo = antes.meteo; // la guardada: inmutable, se reutiliza
      salidaMeteoMs = antes.salidaMs;
    } else {
      avisarPaso("meteo", t.id, `Tiempo previsto para la ${t.id}…`);
      try {
        const opciones = { fetch: baseFetch, ahoraMs };
        if (deps.esperarMeteo) opciones.esperar = deps.esperarMeteo;
        meteo = await obtenerMeteo(ruta.tramos, t.salidaMs, opciones);
      } catch (err) {
        throw comoErrorCalculo(err, "meteo");
      }
    }
    trayectos.push({
      id: t.id, de: t.de, a: t.a, por: t.por, clave: claveRuta(t.de, t.a, t.por), ruta, meteo, fuente: meteo.fuente, orientativo: Boolean(meteo.orientativo), salidaMs: salidaMeteoMs,
    });
  }
  const { datosCarga, errorDatos } = await datosP;
  return { secuencia, ahoraMs, entrada, trayectos, datosCarga, errorDatos };
}

/**
 * ¿Hay que volver a pedir algo a la red? Una sola función pura (la usan la pantalla y las pruebas; el único reloj es `obtenido.ahoraMs`: nunca mira la hora del ordenador).
 * `entrada` (opcional) trae lo que cambió del formulario (origen, destino, por, idaYVuelta, meteoManual); `salidaMs` y `vueltaMs` son los instantes que el usuario quiere ahora.
 * → { hay, ida: Motivo | null, vuelta: Motivo | null }, `Motivo = { motivo: "origen" | "destino" | "por" | "trayecto_nuevo" | "meteo_manual" | "dia" | "umbral", red: ["ruta"?, "meteo"?] }`.
 * Ruta (y con ella la meteo): cambia la clave (origen, destino o «por»; «por» solo mueve la ida) o el trayecto no existía. Meteo: la fuente que toca ahora (previsión si `salidaMs ≤ ahoraMs + 15 días`,
 * normal si no) no es la guardada (umbral); es «normal» y cambia el día de Madrid de la salida (día); se pasa de meteo manual a no manual (con red) o al revés (sin red).
 * No piden red: batería, hora (con previsión cualquiera; con normales, la del mismo día), velocidades, mínimo, exigente, margen, coche, preferencias, ocupantes, equipaje, paradas a mano.
 */
export function necesitaRed(obtenido, { entrada, salidaMs, vueltaMs } = {}) {
  const ent = { ...obtenido.entrada, ...(entrada ?? {}) };
  const salidas = { ida: salidaMs ?? ent.salidaMs, vuelta: vueltaMs ?? ent.vueltaMs };
  const deseados = [{ id: "ida", de: ent.origen, a: ent.destino, por: ent.por ?? [] }];
  if (ent.idaYVuelta) deseados.push({ id: "vuelta", de: ent.destino, a: ent.origen, por: [] });
  const out = { hay: false, ida: null, vuelta: null };
  const mismoPunto = (p, q) => claveRuta(p, p) === claveRuta(q, q);
  for (const t of deseados) {
    const antes = obtenido.trayectos.find((x) => x.id === t.id);
    let motivo = null;
    if (!antes) {
      motivo = { motivo: t.id === "vuelta" ? "trayecto_nuevo" : "origen", red: ["ruta", "meteo"] };
    } else if (antes.clave !== claveRuta(t.de, t.a, t.por)) {
      const o = obtenido.entrada;
      const razon = !mismoPunto(o.origen, ent.origen) ? "origen" : !mismoPunto(o.destino, ent.destino) ? "destino" : "por";
      motivo = { motivo: razon, red: ["ruta", "meteo"] };
    } else {
      const quiereManual = Boolean(ent.meteoManual);
      const eraManual = antes.fuente === "manual";
      const salida = salidas[t.id];
      if (quiereManual) {
        if (!eraManual || JSON.stringify(antes.meteo.en?.(0, 0)) !== JSON.stringify(meteoManual(ent.meteoManual).en(0, 0))) motivo = { motivo: "meteo_manual", red: [] };
      } else if (eraManual) {
        motivo = { motivo: "meteo_manual", red: ["meteo"] };
      } else {
        const toca = salida <= obtenido.ahoraMs + DIAS_PREVISION * DIA_MS ? "prevision" : "normal";
        if (toca !== antes.fuente) motivo = { motivo: "umbral", red: ["meteo"] };
        else if (toca === "normal" && diaMadrid(salida) !== diaMadrid(antes.salidaMs)) motivo = { motivo: "dia", red: ["meteo"] };
      }
    }
    out[t.id] = motivo;
    if (motivo && motivo.red.length) out.hay = true;
  }
  return out;
}

/**
 * Vuelve a leer SOLO los datos de carga («Reintentar» del censo o de un fallo de descarga): conserva por referencia `ruta` y `meteo` de cada trayecto (0 peticiones de ruta, altitud ni meteo)
 * y devuelve un `obtenido` nuevo con `datosCarga` / `errorDatos` al día. Si solo falta el censo, `datosCarga.sinCenso === true`; si faltan los cargadores o la curva, `datosCarga` es null y `errorDatos` lleva el error.
 */
export async function reintentarDatos(obtenido, leerJson, { secuencia = obtenido.secuencia } = {}) {
  let datosCarga = null;
  let errorDatos = null;
  try { datosCarga = await cargarDatosCarga(leerJson); } catch (err) { errorDatos = comoErrorCalculo(err, "datos"); }
  return { ...obtenido, secuencia, datosCarga, errorDatos };
}

// ---------------------------------------------------------------------------------------------- evaluar

const ESCENARIOS = ["previsto", "exigente"];
const porcentajeFinal = (sim, ef) => ({ llega: llega(sim, ef.minimo, ef.margen), minPct: sim.socMin, kmMin: sim.kmSocMin, finalPct: sim.socFin });
const acotar = (x) => Math.min(100, Math.max(0, x));

// Cachés por identidad, solo para no repetir trabajo entre evaluaciones del MISMO obtenido (no cambian ningún resultado)
const LISTAS = new WeakMap();     // datosCarga → lista de candidatos (revisados + censo)
const INDICES = new WeakMap();    // tramos → WeakMap(lista → indice de cercanos)
const NOMBRES = new WeakMap();    // lista → Map(id → cargador)
const INTERNO = new WeakMap();    // evaluación → { plan, args } (para `alternativasDeParada`)

function listaDe(datosCarga) {
  let l = LISTAS.get(datosCarga);
  if (!l) { l = cargadoresDelPlan(datosCarga); LISTAS.set(datosCarga, l); }
  return l;
}
function indiceDe(tramos, lista) {
  let porLista = INDICES.get(tramos);
  if (!porLista) { porLista = new WeakMap(); INDICES.set(tramos, porLista); }
  let ind = porLista.get(lista);
  if (!ind) { ind = indexarCercanos(tramos, lista); porLista.set(lista, ind); }
  return ind;
}
function cargadorPorId(lista, id) {
  let m = NOMBRES.get(lista);
  if (!m) { m = new Map(lista.map((c) => [c.id, c])); NOMBRES.set(lista, m); }
  return m.get(String(id).replace(/^destino:/, "")) ?? null;
}

const MOTIVO_TEXTO = {
  filtro: "ya no cumple lo que has pedido (redes, tarjetas, potencia o cargadores en el sitio)",
  inalcanzable: "ya no se alcanza con la batería y el margen de ahora",
  innecesaria: "ya no hace falta parar",
  choque: "no cabe junto a otra parada que has elegido",
};

/**
 * Plan 02: evalúa el viaje entero SIN RED, sin reloj y sin estado (mismas entradas → mismo resultado, avisos incluidos). `obtenido` es inmutable; `datosCarga` se pasa aparte para poder
 * sustituirlo (`reintentarDatos`, pruebas). Lanza ErrorCalculo (servicio «entrada») solo por ajustes inválidos o masa por encima de la máxima: que no haya plan es un ESTADO, no un error.
 * → { secuencia, ajustes (los efectivos), parcial, trayectos: [Resultado], avisos } (ver el contrato).
 */
export function evaluarViaje(obtenido, ajustes, datosCarga = obtenido.datosCarga, { secuencia = null } = {}) {
  return evaluarInterno(obtenido, ajustes, datosCarga, { secuencia, sugerencias: true, desglose: true });
}

/**
 * `memo` (opcional, solo `alternativasDeParada`): un Map que vive lo que dura UNA llamada y guarda lo que no cambia de un candidato a otro (los planes de un trayecto con las mismas paradas a mano, la misma batería de salida
 * y la misma llegada pedida, y la sesión de la vuelta de la regla de la llegada de la ida). Solo ahorra trabajo: el resultado es el mismo con y sin él.
 */
function evaluarInterno(obtenido, ajustes, datosCarga, { secuencia = null, sugerencias = true, desglose = true, planB = true, memo = null } = {}) {
  validarAjustes(ajustes, { ahoraMs: obtenido.ahoraMs, manual: Boolean(obtenido.entrada.meteoManual) });
  const ef = ajustesEfectivos(ajustes);
  const hayVuelta = obtenido.trayectos.length > 1;
  if (hayVuelta !== finito(ef.vueltaMs)) throw new ErrorCalculo(hayVuelta ? "Falta la hora de la vuelta." : "Este viaje es solo de ida: no hay hora de vuelta.");
  if (!ef.P) throw new ErrorCalculo("Faltan los parámetros del coche.");
  let masaKg;
  try {
    masaKg = masa(ef.P, ef.ocupantes, ef.equipajeKg);
  } catch (err) {
    throw new ErrorCalculo(mensajeMasa(ef.P, ef.ocupantes, ef.equipajeKg) ?? err.message, "entrada", err);
  }
  const e = ef.exigente ? "exigente" : "previsto";
  const velocidad = { relativa: ef.velocidadRelativa, maxima: ef.velocidadMaxima };
  const lista = datosCarga ? listaDe(datosCarga) : null;
  const curva = datosCarga ? (memo ? (memo.get(`curva|${ef.cargaMaxKw}`) ?? memo.set(`curva|${ef.cargaMaxKw}`, escalarCurva(datosCarga.curva, ef.cargaMaxKw ?? undefined)).get(`curva|${ef.cargaMaxKw}`)) : escalarCurva(datosCarga.curva, ef.cargaMaxKw ?? undefined)) : null;
  // Con `memo`, lo que comparten los contextos del planificador de un mismo escenario (candidatos, tramos entre candidatos…): ver `compartido` en `carga.js`
  const bases = memo ? (memo.get("bases") ?? memo.set("bases", new WeakMap()).get("bases")) : null;
  const compartidoDe = (escenario) => (bases ? (bases.get(escenario) ?? bases.set(escenario, new Map()).get(escenario)) : undefined);
  // Las tarjetas del usuario que están en los datos (un id desconocido se ignora en silencio) y los ajustes de carga que entiende `carga.js`
  const tarjetas = datosCarga ? (datosCarga.tarjetas ?? []).filter((t) => ef.tarjetas.includes(t.id)) : [];
  const cargaArgs = { pago: PAGO_PRECIO, potenciaMin: ef.potenciaMin, tomasMin: ef.tomasMin, prioridad: ef.prioridad, redes: ef.redes, tarjetas, modoTarjetas: ef.modoTarjetas };
  const comun = { P: ef.P, velocidad, masaKg, factorConsumo: ef.factorConsumo };

  // Un contexto por trayecto: su meteo se consulta en UNA sesión (los avisos son de esta evaluación y no se heredan)
  const ctxs = obtenido.trayectos.map((t) => ({
    id: t.id, t, tramos: t.ruta.tramos, salidaMs: t.id === "ida" ? ef.salidaMs : ef.vueltaMs,
    sesion: typeof t.meteo.sesion === "function" ? t.meteo.sesion() : { en: (km, ms) => t.meteo.en(km, ms), avisos: [...(t.meteo.avisos ?? [])] },
    indice: lista ? indiceDe(t.ruta.tramos, lista) : null,
  }));
  const simular2 = (c, soc0, soc0Exigente = soc0) => {
    if (!memo) return simularEscenarios({ ...comun, tramos: c.tramos, meteo: c.sesion, salidaMs: c.salidaMs, soc0, soc0Exigente });
    // En «Cambiar» la misma simulación (trayecto, batería de salida) se pide una vez por cada candidato: se hace una vez, con una consulta de meteo propia, y sus avisos se suman a los de esta evaluación
    const clave = `sim|${c.id}|${soc0}|${soc0Exigente}`;
    let hecho = memo.get(clave);
    if (!hecho) {
      const propia = typeof c.t.meteo.sesion === "function" ? c.t.meteo.sesion() : { en: (km, ms) => c.t.meteo.en(km, ms), avisos: [...(c.t.meteo.avisos ?? [])] };
      hecho = { sim: simularEscenarios({ ...comun, tramos: c.tramos, meteo: propia, salidaMs: c.salidaMs, soc0, soc0Exigente }), avisos: propia.avisos };
      memo.set(clave, hecho);
    }
    for (const aviso of hecho.avisos) if (!c.sesion.avisos.includes(aviso)) c.sesion.avisos.push(aviso);
    return hecho.sim;
  };

  // Una pasada por trayecto: qué pasa sin parar y, si no llega, el plan del escenario activo
  function resolver(c, sim, soc0Plan, { cargaDestino = null, objetivoLlegada = null, forzar = false } = {}) {
    const sinParar = { previsto: porcentajeFinal(sim.previsto, ef), exigente: porcentajeFinal(sim.exigente, ef) };
    const fijadas = ef.fijadas[c.id];
    const r = { c, sim, soc0: soc0Plan, sinParar, tipo: null, plan: null, args: null, descartadas: [], vigentes: [], fijadasPedidas: fijadas };
    if (sinParar[e].llega && !forzar) {
      r.tipo = "sin_parar";
      r.descartadas = fijadas.map((id) => ({ id, motivo: "innecesaria" }));
      return r;
    }
    if (!datosCarga) { r.tipo = "fallo_datos"; return r; }
    r.args = {
      tramos: c.tramos, escenario: sim[e], soc0: soc0Plan, cargadores: lista, curva, ...cargaArgs,
      minimo: ef.minimo, P: ef.P, festivos: datosCarga.festivos, margen: ef.margen, indice: c.indice,
      ...(fijadas.length ? { fijadas } : {}), ...(cargaDestino ? { cargaDestino } : {}), ...(objetivoLlegada !== null ? { objetivoLlegada } : {}), ...(bases ? { compartido: compartidoDe(sim[e]) } : {}),
    };
    if (soc0Plan <= ef.margen + EPS) { r.tipo = "sin_plan"; r.plan = null; r.bajoMargen = true; return r; }
    const claveMemo = memo ? `${c.id}|${soc0Plan}|${objetivoLlegada ?? ""}|${cargaDestino ? 1 : 0}|${fijadas.join(",")}` : null;
    let plan = claveMemo === null ? undefined : memo.get(claveMemo);
    if (plan === undefined) { plan = planificar(r.args); if (claveMemo !== null) memo.set(claveMemo, plan); }
    // Parada solo para cumplir el mínimo, casi en el destino (usuario, 17-dic-2026): sin parar la batería nunca baja del margen, solo la llegada queda por debajo del mínimo y la única parada del plan
    // está a ≤ PARADA_MINIMO_CERCA_KM del destino: no se para, y el aviso lo dice. No vale con paradas a mano ni cuando la ida sube su llegada para la vuelta (`forzar`),
    // ni si con el tiempo exigente la batería sin parar sí baja del margen (17-dic-2026): entonces el trayecto sigue como antes, con su parada y sus avisos.
    const unica = plan.paradas?.length === 1 ? plan.paradas[0] : null;
    if (!forzar && objetivoLlegada === null && !fijadas.length && unica && !unica.enDestino && sim[e].km - unica.km <= PARADA_MINIMO_CERCA_KM + EPS
      && sinParar[e].minPct >= ef.margen - EPS && sinParar.exigente.minPct >= ef.margen - EPS && sinParar[e].finalPct < ef.minimo - EPS) {
      r.tipo = "sin_parar";
      r.sinParadaMinimo = { parada: unica, kmAlDestino: sim[e].km - unica.km };
      return r;
    }
    r.plan = plan;
    r.descartadas = plan.fijadasDescartadas ?? [];
    r.vigentes = plan.fijadasVigentes ?? [];
    r.tipo = plan.sinPlan ? "sin_plan" : plan.paradas.length ? "con_paradas" : "sin_parar";
    return r;
  }

  // ---- ida
  const cIda = ctxs[0];
  const simIda = simular2(cIda, ef.soc0);
  const cargaDestino = hayVuelta && ef.socVuelta === null ? { lat: cIda.t.a.lat, lon: cIda.t.a.lon } : null;
  let rIda = resolver(cIda, simIda, ef.soc0);
  let objetivoLlegadaPct = null;
  let idaNoAlcanza = false;
  let sesionVuelta = null;
  let simBaseVuelta = null;

  const argsVuelta = (cV, soc0, fijadas = []) => ({
    tramos: cV.tramos, escenario: simBaseVuelta[e], soc0, cargadores: lista, curva, ...cargaArgs,
    minimo: ef.minimo, P: ef.P, festivos: datosCarga?.festivos, margen: ef.margen, indice: cV.indice, ...(cargaDestino ? { cargaDestino } : {}), ...(fijadas.length ? { fijadas } : {}), ...(bases ? { compartido: compartidoDe(simBaseVuelta[e]) } : {}),
  });

  // Decisión A (16-dic-2026) y su regla de tiempo (17-dic-2026): la carga junto al destino respeta el margen. Se prueban las llegadas de la ida desde la mínima con la que la vuelta tiene plan
  // (la llegada natural del plan de la ida si la vuelta ya lo tiene; si no, la MENOR con la que lo tiene) hasta `SUBIDA_LLEGADA_MAX` puntos más, de `PASO_LLEGADA` en `PASO_LLEGADA` puntos, y se
  // queda la que da MENOR TIEMPO TOTAL ida + vuelta (con la cuenta del planificador, paradas incluidas; empate: la llegada más baja). Si ninguna vale, la vuelta queda sin plan con `ida_no_alcanza`.
  if (hayVuelta && ef.socVuelta === null && datosCarga && (rIda.tipo === "con_paradas" || rIda.tipo === "sin_parar")) {
    const cV = ctxs[1];
    const idaConPlan = rIda.tipo === "con_paradas";
    const llegadaIda = idaConPlan ? rIda.plan.llegadaPct : rIda.sinParar[e].finalPct;
    const simDesdeIda = idaConPlan ? null : simular2(cV, rIda.sinParar.previsto.finalPct, rIda.sinParar.exigente.finalPct);
    // una vuelta que llega sin parar desde donde la deja la ida no necesita nada más
    if (idaConPlan || !porcentajeFinal(simDesdeIda[e], ef).llega) {
      // la sesión de la vuelta y lo que se pregunta a ella (¿tiene plan desde `llegadaIda`? ¿cuál es la menor llegada con la que lo tiene?) no dependen de la ida: se reutilizan entre candidatos
      let previa = memo?.get("sesion-vuelta");
      if (!previa) { simBaseVuelta = simular2(cV, 100); previa = { sesion: sesionPlan(argsVuelta(cV, llegadaIda)), simBase: simBaseVuelta, preguntas: new Map() }; memo?.set("sesion-vuelta", previa); }
      simBaseVuelta = previa.simBase;
      sesionVuelta = previa.sesion;
      const preguntar = (clave, f) => { if (!memo) return f(); if (!previa.preguntas.has(clave)) previa.preguntas.set(clave, f()); return previa.preguntas.get(clave); };
      let inicio = llegadaIda;
      let hayInicio = true;
      let forzarInicio = false;
      if (!preguntar(`f|${llegadaIda}`, () => { sesionVuelta.fijarSoc0(llegadaIda); return sesionVuelta.factible(); })) {
        const S = preguntar(`s|${llegadaIda}`, () => sesionVuelta.socMinimo(llegadaIda));
        if (S === null) hayInicio = false; else { inicio = S; forzarInicio = true; }
      }
      if (hayInicio) {
        const minutosDe = (r) => (r.tipo === "con_paradas" ? r.plan.minutosTotal : r.sim[e].tCondH * 60);
        let mejor = null;
        for (let k = 0; k <= SUBIDA_LLEGADA_MAX + EPS; k += PASO_LLEGADA) {
          const L = inicio + k;
          if (L > 100 + EPS) break;
          const natural = k === 0 && !forzarInicio;
          const rI = natural ? rIda : resolver(cIda, simIda, ef.soc0, { cargaDestino: null, objetivoLlegada: Math.min(100, L), forzar: true });
          if (rI.tipo !== "con_paradas" && !(natural && rI.tipo === "sin_parar")) continue;
          const conPlan = rI.tipo === "con_paradas";
          const fin = { previsto: rI.sinParar.previsto.finalPct, exigente: rI.sinParar.exigente.finalPct };
          const soc0P = conPlan ? rI.plan.llegadaPct : fin.previsto;
          const soc0X = conPlan ? soc0P : fin.exigente;
          const rV = resolver(cV, simular2(cV, soc0P, soc0X), e === "exigente" ? soc0X : soc0P, { cargaDestino });
          if (rV.tipo !== "con_paradas" && rV.tipo !== "sin_parar") continue;
          const total = minutosDe(rI) + minutosDe(rV);
          if (mejor === null || total < mejor.total - 1e-6) mejor = { rI, total, objetivo: natural ? null : Math.min(100, L) };
        }
        if (mejor) { rIda = mejor.rI; objetivoLlegadaPct = mejor.objetivo; } else if (forzarInicio) idaNoAlcanza = true;
      }
    }
  }

  // ---- vuelta
  let rVuelta = null;
  let dependeDeIda = false;
  if (hayVuelta) {
    const cV = ctxs[1];
    const idaPlan = rIda.tipo === "con_paradas";
    const idaFin = { previsto: rIda.sinParar.previsto.finalPct, exigente: rIda.sinParar.exigente.finalPct };
    let soc0P;
    let soc0X;
    if (ef.socVuelta !== null) { soc0P = ef.socVuelta; soc0X = ef.socVuelta; }
    else if (idaPlan) { soc0P = rIda.plan.llegadaPct; soc0X = soc0P; }
    else if (rIda.tipo === "sin_parar") { soc0P = idaFin.previsto; soc0X = idaFin.exigente; }
    else { soc0P = acotar(idaFin.previsto); soc0X = acotar(idaFin.exigente); dependeDeIda = true; }
    const simV = simular2(cV, soc0P, soc0X);
    const soc0Plan = e === "exigente" ? soc0X : soc0P;
    if (dependeDeIda) {
      rVuelta = { c: cV, sim: simV, soc0: soc0Plan, sinParar: { previsto: porcentajeFinal(simV.previsto, ef), exigente: porcentajeFinal(simV.exigente, ef) }, tipo: "sin_plan", plan: null, args: null, descartadas: [], vigentes: [], fijadasPedidas: ef.fijadas.vuelta, dependeDeIda: true };
    } else {
      rVuelta = resolver(cV, simV, soc0Plan, { cargaDestino });
      if (idaNoAlcanza && rVuelta.tipo === "sin_plan") rVuelta.idaNoAlcanza = true;
    }
  }

  // ---- los Resultados (ya con todas las consultas de meteo hechas, así los avisos están completos)
  const sinCenso = Boolean(datosCarga?.sinCenso);
  const resultados = [rIda, ...(rVuelta ? [rVuelta] : [])].map((r) => construirResultado(r, {
    ef, e, obtenido, lista, masaKg, comun, desglose, planB, sinCenso, objetivoLlegadaPct: r === rIda ? objetivoLlegadaPct : null, hayTarjetas: tarjetas.length > 0,
  }));
  void sesionVuelta;

  // ---- avisos del viaje: la vuelta sale antes de que termine la ida (con la llegada del PLAN de la ida)
  const avisos = [];
  if (resultados[1]) {
    const llegada = resultados[0].tiempos.llegadaMs;
    if (llegada !== null && resultados[1].salidaMs < llegada) {
      avisos.push(`La vuelta sale a las ${hora(resultados[1].salidaMs)}, antes de que termine la ida (llegarías a las ${hora(llegada)}). `
        + (ef.socVuelta === null ? "La vuelta se calcula igualmente con la batería que queda de la ida." : `La vuelta se calcula igualmente con el ${numeroCorto(ef.socVuelta)} % que has indicado.`));
    }
  }
  const evaluacion = { secuencia, ajustes: ef, parcial: sinCenso, trayectos: resultados, avisos };
  INTERNO.set(evaluacion, { plan: Object.fromEntries([rIda, rVuelta].filter(Boolean).map((r) => [r.c.id, r.plan])), args: Object.fromEntries([rIda, rVuelta].filter(Boolean).map((r) => [r.c.id, r.args])), lista });

  if (sugerencias && resultados.some((r) => r.estado === "sin_plan" && r.diagnostico && !r.diagnostico.dependeDeIda)) {
    anadirSugerencias(evaluacion, obtenido, ajustes, datosCarga);
  }
  return evaluacion;
}

const tienePlan = (estado) => estado === "sin_parar" || estado === "justo" || estado === "con_paradas";

/** El `Resultado` de un trayecto (contrato). */
function construirResultado(r, { ef, e, obtenido, lista, masaKg, comun, desglose, planB, sinCenso, objetivoLlegadaPct, hayTarjetas }) {
  const { c, sim, sinParar, tipo } = r;
  const t = c.t;
  const simE = sim[e];
  const plan = r.plan && !r.plan.sinPlan ? r.plan : null;
  const conParadas = tipo === "con_paradas" && plan !== null;
  const vigentes = conParadas ? r.vigentes : [];
  // Plan B de cada parada (§ «Plan B» del contrato): función pura del plan ya calculado; `planB: false` solo en las pruebas internas de las sugerencias, que no lo muestran
  const planesDeB = conParadas && planB ? planesB(plan, r.args) : [];
  // Sin plan B: ¿no hay otro al alcance, o lo quitan los requisitos del viaje? `planBFiltros` (solo si hay alguno) nombra los que, quitados, lo darían
  const filtrosDeB = conParadas && planB ? filtrosPlanB(plan, r.args, planesDeB) : [];
  const paradas = conParadas ? plan.paradas.map((p, k) => ({
    ...p, manual: vigentes.includes(p.id),
    ...(planB && !p.enDestino ? { planB: planesDeB[k] ?? null, ...(filtrosDeB[k]?.length ? { planBFiltros: filtrosDeB[k] } : {}) } : {}),
  })) : [];
  const llegaP = sinParar.previsto.llega;
  const llegaX = sinParar.exigente.llega;
  let estado;
  let carga;
  if (tipo === "sin_parar") { estado = e === "exigente" || llegaX || r.sinParadaMinimo ? "sin_parar" : "justo"; carga = "ninguna"; }
  else if (tipo === "con_paradas") { estado = "con_paradas"; carga = e === "exigente" && llegaP ? "recomendada" : "necesaria"; }
  else { estado = tipo; carga = "necesaria"; }
  void llegaP;

  // la serie (el gráfico): un tramo por trozo entre paradas, con saltos verticales en cada carga
  const serie = { escenario: e, tramos: null, saltos: [], sinParar: { previsto: { kmNodo: sim.previsto.kmNodo, socNodo: sim.previsto.socNodo }, exigente: { kmNodo: sim.exigente.kmNodo, socNodo: sim.exigente.socNodo } } };
  let bateria;
  if (conParadas) {
    const bat = ef.P.bateria_util;
    const en = simE.filas.map((f) => f.e);
    const tramos = [];
    let inicio = 0;
    let arranque = plan.salidaPct;
    let minPct = Infinity;
    let kmMin = 0;
    const mira = (pct, km) => { if (pct < minPct) { minPct = pct; kmMin = km; } };
    paradas.forEach((p, k) => {
      const fin = p.nodo;
      const kmNodo = simE.kmNodo.slice(inicio, fin + 1);
      const socNodo = socNodos(en.slice(inicio, fin), bat, arranque);
      socNodo[0] = arranque;
      socNodo[socNodo.length - 1] = p.antesPct;
      tramos.push({ desdeKm: kmNodo[0], hastaKm: p.km, kmNodo, socNodo });
      socNodo.forEach((x, i) => mira(x, kmNodo[i]));
      mira(p.llegaPct, p.km);
      serie.saltos.push({ parada: p.id, km: p.km, antesPct: p.antesPct, llegaPct: p.llegaPct, salePct: p.salePct, despuesPct: p.despuesPct });
      arranque = p.despuesPct;
      inicio = fin;
      void k;
    });
    const kmNodo = simE.kmNodo.slice(inicio);
    const socNodo = socNodos(en.slice(inicio), bat, arranque);
    socNodo[0] = arranque;
    socNodo[socNodo.length - 1] = plan.llegadaPct;
    tramos.push({ desdeKm: kmNodo[0], hastaKm: kmNodo[kmNodo.length - 1], kmNodo, socNodo });
    socNodo.forEach((x, i) => mira(x, kmNodo[i]));
    serie.tramos = tramos;
    bateria = { salidaPct: plan.salidaPct, minPct, kmMin, finalPct: plan.llegadaPct };
  } else {
    serie.tramos = [{ desdeKm: 0, hastaKm: simE.km, kmNodo: simE.kmNodo, socNodo: simE.socNodo }];
    bateria = { salidaPct: r.soc0, minPct: simE.socMin, kmMin: simE.kmSocMin, finalPct: simE.socFin };
  }

  const kwhKm = simE.kwh / simE.km;
  const sum = (f) => paradas.reduce((s, p) => s + f(p), 0);
  const tiempos = {
    conducirMin: simE.tCondH * 60, conducirLentoMin: simE.tCondLentoH * 60,
    cargarMin: conParadas ? plan.minutosCargar : 0, desvioMin: conParadas ? plan.minutosDesvio : 0, gestionMin: conParadas ? plan.minutosGestion : 0,
    totalMin: conParadas ? plan.minutosTotal : simE.tCondH * 60, salidaMs: c.salidaMs,
    llegadaMs: conParadas ? plan.llegadaMs : tipo === "sin_parar" ? simE.llegadaMs : null,
  };
  const avisosMotor = [];
  const descartadas = r.descartadas.map((d) => {
    const cargador = cargadorPorId(lista ?? [], d.id);
    const nombre = cargador?.nombre ?? d.id;
    let sustituidaPor = d.sustituidaPor;
    if (!sustituidaPor && (d.motivo === "filtro" || d.motivo === "inalcanzable") && conParadas) {
      const kmD = c.indice?.find((x) => x.id === String(d.id).replace(/^destino:/, ""))?.km;
      const auto = paradas.filter((p) => !p.manual);
      if (kmD !== undefined && auto.length) sustituidaPor = auto.reduce((a, b) => (Math.abs(b.km - kmD) < Math.abs(a.km - kmD) ? b : a)).id;
    }
    const nueva = sustituidaPor ? paradas.find((p) => p.id === sustituidaPor)?.cargador?.nombre ?? cargadorPorId(lista ?? [], sustituidaPor)?.nombre ?? null : null;
    avisosMotor.push(`La parada «${nombre}» que elegiste ${MOTIVO_TEXTO[d.motivo]}${nueva ? `; se usa «${nueva}»` : ""}.`);
    return { id: d.id, nombre, motivo: d.motivo, ...(sustituidaPor ? { sustituidaPor } : {}) };
  });

  if (r.sinParadaMinimo) {
    const { parada, kmAlDestino } = r.sinParadaMinimo;
    const aqui = Math.max(1, Math.round(kmAlDestino + parada.desvioKm / 2)); // km de ruta que faltan + el desvío de ida al cargador
    avisosMotor.push(`Llegas con el ${pctAbajo(simE.socFin)}, por debajo de tu mínimo del ${pct(ef.minimo)}: carga al llegar; hay un cargador a ${textoKm(aqui)} del destino.`);
  }

  const diagnostico = tipo === "sin_plan" ? diagnosticar(r, { ef, sinCenso }) : null;
  const falloDatos = tipo === "fallo_datos";
  const resultado = {
    id: c.id, de: t.de, a: t.a, por: t.por, km: t.ruta.km, salidaMs: c.salidaMs,
    escenario: e, estado, carga, margen: ef.margen, llegadaMinPct: ef.llegadaMinPct,
    meteo: { fuente: t.meteo.fuente, orientativo: Boolean(t.meteo.orientativo), manual: t.meteo.fuente === "manual" ? obtenido.entrada.meteoManual : null },
    parcial: sinCenso && (tipo === "con_paradas" || tipo === "sin_plan"),
    sinParar, bateria, paradas, tiempos,
    coste: { euros: conParadas ? plan.euros : 0, aproximado: paradas.some((p) => p.precioAprox) },
    otraPrioridad: conParadas ? otraPrioridadDe(plan) : null,
    resumenTarjetas: conParadas && hayTarjetas ? resumenTarjetasDe(paradas) : null,
    energia: { consumidaKwh: simE.kwh + sum((p) => p.desvioKm * kwhKm), cargadaKwh: sum((p) => p.kwhBateria), facturadaKwh: sum((p) => p.kwhFacturados) },
    serie,
    avisos: [...new Set([...(t.ruta.avisos ?? []), ...c.sesion.avisos, ...avisosMotor])],
    fijadas: { vigentes, descartadas },
    objetivoLlegadaPct,
    topeUsado: conParadas ? plan.topeUsado : null,
    diagnostico,
    error: falloDatos ? { servicio: "datos", mensaje: obtenido.errorDatos?.mensaje ?? ERROR_DATOS } : null,
    sim,
    desglose: null,
  };
  if (desglose) {
    resultado.desglose = desgloseConsumo({ tramos: c.tramos, P: comun.P, velocidad: comun.velocidad, meteo: c.sesion, salidaMs: c.salidaMs, soc0: simE.socNodo[0], masaKg, factorConsumo: comun.factorConsumo, escenario: e });
    // los avisos de la meteo se completan al simular: el desglose es una simulación más
    resultado.avisos = [...new Set([...(t.ruta.avisos ?? []), ...c.sesion.avisos, ...avisosMotor])];
  }
  return resultado;
}

/**
 * Lo que daría la OTRA prioridad (Plan 03), para decir «Con menos paradas: 2 en vez de 3, llegas 12 min más tarde»: { prioridad, paradas, minutosTotal, difMinutos, difParadas, ajustes } con `difMinutos` =
 * minutos totales de la otra − los de este plan (positivo = la otra tarda más) y `difParadas` = paradas de la otra − las de este plan (negativo = tiene menos). `ajustes` es el parche de `soloEsteViaje` que
 * la activa (botón «Ver»). null si el plan es el mismo, o si la otra prioridad da el mismo número de paradas (este plan ya es a la vez el más rápido y el de menos paradas).
 */
function otraPrioridadDe(plan) {
  const o = plan.otra;
  if (!o) return null;
  const difParadas = o.paradas - plan.paradas.length;
  if (difParadas === 0) return null;
  return { prioridad: o.prioridad, paradas: o.paradas, minutosTotal: o.minutosTotal, difMinutos: o.minutosTotal - plan.minutosTotal, difParadas, ajustes: { prioridad: o.prioridad } };
}

/**
 * Qué paradas se pagan con tarjeta (Plan 03): { conTarjeta, sinTarjeta, ahorroEuros } (en `Resultado` es null si el usuario no tiene ninguna tarjeta de las que están en los datos). `ahorroEuros` = lo que cuesta de menos pagar con la tarjeta que
 * con el precio de siempre en las paradas con precio de tarjeta (kWh facturados × diferencia, al céntimo; puede ser ≤ 0 si la tarjeta no abarata: la pantalla lo dice solo si es positivo).
 */
function resumenTarjetasDe(paradas) {
  const conTarjeta = paradas.filter((p) => p.pago.tarjeta !== null).length;
  const ahorro = paradas.reduce((s, p) => s + (p.pago.tarjeta !== null && !p.pago.aprox && p.precioSinTarjeta !== null ? p.kwhFacturados * (p.precioSinTarjeta - p.precio) : 0), 0);
  return { conTarjeta, sinTarjeta: paradas.length - conTarjeta, ahorroEuros: Math.round(ahorro * 100) / 100 };
}

const FILTRO_DE = { redes: "redes", potencia: "potenciaMin", tomas: "tomasMin", tarjetas: "modoTarjetas" };

/** Por qué no hay plan, con la causa comprobable (contrato § «Sin plan»). Las sugerencias las añade `anadirSugerencias`. */
function diagnosticar(r, { ef, sinCenso }) {
  const base = { sugerencias: [] };
  if (r.dependeDeIda) return { causa: "sin_itinerario", detalle: "ida_sin_plan", dependeDeIda: true, ...base };
  if (r.bajoMargen) return { causa: "bajo_margen_al_salir", detalle: "salida", socSalidaPct: r.soc0, margen: ef.margen, ...base };
  const plan = r.plan;
  if (sinCenso) return { causa: "datos", detalle: "censo", ...base };
  if (r.idaNoAlcanza) return { causa: "sin_itinerario", detalle: "ida_no_alcanza", ...base };
  if (plan.sinCargaDestino) return { causa: "sin_itinerario", detalle: "destino_sin_cargadores", ...base };
  switch (plan.sinPlan) {
    case "pago": return { causa: "sin_itinerario", detalle: "ruta_sin_cargadores", ...base }; // hay cargadores en la ruta pero ninguno con precio
    case "sin_cargadores": return { causa: "sin_itinerario", detalle: "ruta_sin_cargadores", ...base };
    case "redes": case "potencia": case "tomas": case "tarjetas": case "potencia_tomas": case "redes_potencia": case "redes_tomas": case "redes_tarjetas": case "potencia_tarjetas": case "tomas_tarjetas":
    case "redes_potencia_tomas": case "redes_potencia_tarjetas": case "redes_tomas_tarjetas": case "potencia_tomas_tarjetas": case "redes_potencia_tomas_tarjetas":
      return { causa: "filtro_sin_cargadores", detalle: plan.sinPlan, filtros: plan.sinPlan.split("_").map((x) => FILTRO_DE[x]), ...base };
    default: {
      const f = plan.frontera;
      return { causa: "sin_itinerario", detalle: "no_encadenan", ...(f ? { km: f.km, ...(f.kmSiguiente !== null && f.kmSiguiente !== undefined ? { kmSiguiente: f.kmSiguiente } : {}) } : {}), ...base };
    }
  }
}

const PASOS_SUGERENCIA = [
  // «Todas las redes»: el parche quita todas las preferidas y las añadidas del viaje, así que no queda ninguna red elegida (= todas)
  { aplica: (ef) => ef.redes.length > 0, parche: (ef) => ({ redesAnadidas: [], redesQuitadas: [...ef.redesPreferidas] }), etiqueta: "Todas las redes" },
  { aplica: (ef) => ef.modoTarjetas === "solo" && ef.tarjetas.length > 0, parche: () => ({ modoTarjetas: "flexible" }), etiqueta: "Con flexibilidad" },
  { aplica: (ef) => ef.potenciaMin > 50, parche: { potenciaMin: 50 }, etiqueta: "Aceptar cargadores de 50 kW o más" },
  { aplica: (ef) => ef.tomasMin > 1, parche: { tomasMin: 1 }, etiqueta: "Aceptar sitios con un solo cargador" },
  { aplica: (ef) => ef.margen > 10, parche: { margen: 10 }, etiqueta: "Bajar el margen de seguridad al 10 %" },
  { aplica: (ef) => ef.minimo > ef.margen, parche: { minimo: 0 }, etiqueta: "Llegar solo con el margen, sin mínimo" },
  { aplica: (ef) => ef.exigente, parche: { exigente: false }, etiqueta: "Calcular con el tiempo previsto" },
  { aplica: (ef) => ef.velocidadRelativa > 90, parche: { velocidadRelativa: 90 }, etiqueta: "Ir al 90 % del límite" },
];

/**
 * Sugerencias de un «sin plan»: cambios YA PROBADOS que dan plan, solo para este viaje (parche de `soloEsteViaje`). Se prueban en silencio de menor a mayor cambio y se muestran como mucho 2:
 * los dos primeros pasos 1-8 que dan plan; si ninguno, la combinación de todos los que se aplican (un solo botón). Una sugerencia no vale si otro trayecto pasa de tener plan a no tenerlo.
 */
function anadirSugerencias(evaluacion, obtenido, ajustes, datosCarga) {
  const ef = evaluacion.ajustes;
  const objetivos = evaluacion.trayectos.map((r, i) => ({ r, i })).filter(({ r }) => r.estado === "sin_plan" && r.diagnostico && !r.diagnostico.dependeDeIda);
  const antes = evaluacion.trayectos.map((r) => tienePlan(r.estado));
  const probar = (parche) => {
    const nueva = evaluarInterno(obtenido, aplicarSugerencia(ajustes, { ajustes: parche }), datosCarga, { sugerencias: false, desglose: false, planB: false });
    const regresion = nueva.trayectos.some((x, k) => antes[k] && !tienePlan(x.estado));
    return { nueva, regresion };
  };
  const resumenDe = (x) => ({ paradas: x.paradas.length, totalMin: x.tiempos.totalMin, finalPct: x.bateria.finalPct });
  const pasos = PASOS_SUGERENCIA.filter((p) => p.aplica(ef)).map((p) => ({ ...p, parche: typeof p.parche === "function" ? p.parche(ef) : p.parche }));
  for (const p of pasos) {
    if (objetivos.every(({ r }) => r.diagnostico.sugerencias.length >= 2)) break;
    const { nueva, regresion } = probar(p.parche);
    if (regresion) continue;
    for (const { r, i } of objetivos) {
      if (r.diagnostico.sugerencias.length < 2 && tienePlan(nueva.trayectos[i].estado)) {
        r.diagnostico.sugerencias.push({ etiqueta: p.etiqueta, ajustes: { ...p.parche }, resumen: resumenDe(nueva.trayectos[i]) });
      }
    }
  }
  const sin = objetivos.filter(({ r }) => r.diagnostico.sugerencias.length === 0);
  if (sin.length && pasos.length > 1) {
    const parche = Object.assign({}, ...pasos.map((p) => p.parche));
    const { nueva, regresion } = probar(parche);
    if (!regresion) {
      for (const { r, i } of sin) {
        if (tienePlan(nueva.trayectos[i].estado)) {
          r.diagnostico.sugerencias.push({ etiqueta: "Probar con estos cambios a la vez", ajustes: parche, cambios: pasos.map((p) => p.etiqueta), resumen: resumenDe(nueva.trayectos[i]) });
        }
      }
    }
  }
}

/**
 * «Cambiar» una parada (decisión del usuario, 17-dic: «todo el viaje debería recalcularse»): cada alternativa es EXACTAMENTE lo que saldrá al elegirla. Para cada
 * cargador del tramo (entre la parada anterior y la siguiente, o el destino) se fija en lugar de esta parada y se recalcula el viaje entero con las reglas de
 * siempre (prioridad del viaje; tope del 80 %, y más solo si ahorra tiempo frente a otra parada). Vale si el plan lleva ese cargador y ya no lleva el de antes.
 * Cada una dice qué otras paradas cambian, si hay que cargar por encima del 80 % en alguna (solo si el plan de partida del trayecto no lo hacía), cuántas paradas son y cuánto se llega antes o después;
 * en ida y vuelta, los minutos son los de todo el viaje (ida + vuelta) y `replanifica.otro` dice qué cambia en el otro trayecto.
 * Se prueban los `MAX_PROBAR` más cercanos a la parada y se dan los `MAX_ALTERNATIVAS` que llegan antes.
 */
export function alternativasDeParada(obtenido, ajustes, datosCarga, id, indice) {
  const MAX_PROBAR = 30;
  const MAX_ALTERNATIVAS = 8;
  const ALT_LLEGADA_MAX = 50; // %: llegar con más no es necesitar cargar
  const ALT_CARGA_MIN = 20;   // puntos de batería: cargar menos no compensa parar
  const memo = new Map();
  const ev = evaluarInterno(obtenido, ajustes, datosCarga, { sugerencias: false, desglose: false, memo });
  const interno = INTERNO.get(ev);
  const r = ev.trayectos.find((x) => x.id === id);
  const parada = r?.paradas[indice];
  const plan = interno?.plan[id];
  const args = interno?.args[id];
  if (!parada || !plan || !args) return [];
  const desde = indice > 0 ? r.paradas[indice - 1].km : -Infinity;
  const hasta = indice < r.paradas.length - 1 ? r.paradas[indice + 1].km : Infinity;
  const propias = new Set(r.paradas.map((p) => p.id));
  const cands = candidatosDe(plan, { ...args, fijadas: [] })
    .filter((c) => !c.enDestino && !propias.has(c.id) && c.km > desde && c.km < hasta && !esGemelo(parada.cargador, c.cargador)) // el gemelo del otro sentido de la autovía no es una alternativa
    .sort((x, y) => Math.abs(x.km - parada.km) - Math.abs(y.km - parada.km))
    .slice(0, MAX_PROBAR);
  const yaPasaba = r.paradas.some((p) => p.salePct > TOPE_CARGA + 0.5);
  // En ida y vuelta, elegir una parada de un trayecto puede cambiar el OTRO (la llegada de la ida se elige por el menor tiempo total ida + vuelta): los minutos son los de todo el viaje y, si el otro cambia, se dice qué cambia (17-dic-2026)
  const otroBase = ev.trayectos.find((x) => x.id !== id) ?? null;
  const totalDe = (e2) => e2.trayectos.reduce((suma, x) => suma + x.tiempos.totalMin, 0);
  const totalBase = totalDe(ev);
  const pctAbajo = (x) => Math.floor(Math.min(100, x) + 1e-9);
  const out = [];
  for (const c of cands) {
    const ajustes2 = fijarParada(ajustes, id, c.id, parada.manual ? parada.id : null);
    // Para elegir, la evaluación va «en ligero» (sin desglose ni plan B: nada de eso entra en la clasificación); las que se ofrecen se vuelven a evaluar enteras más abajo
    const ev2 = evaluarInterno(obtenido, ajustes2, datosCarga, { sugerencias: false, desglose: false, planB: false, memo });
    const r2 = ev2.trayectos.find((x) => x.id === id);
    const p2 = INTERNO.get(ev2)?.plan[id];
    const k = r2?.paradas.findIndex((p) => p.id === c.id) ?? -1;
    if (!r2 || !p2 || k < 0 || r2.paradas.some((p) => p.id === parada.id)) continue;
    const q = r2.paradas[k];
    // Una parada que no es una parada de verdad no se ofrece (usuario, 17-dic: opciones de la primera recarga «a poco de iniciar el viaje con un alto % de
    // carga… deberían desaparecer»): se llega con más del 50 % o se cargan menos de 20 puntos (cifras del usuario, 17-dic)
    if (q.llegaPct > ALT_LLEGADA_MAX || q.salePct - q.llegaPct < ALT_CARGA_MIN) continue;
    const cambian = r2.paradas.filter((p, j) => j !== k && !propias.has(p.id)).map((p) => p.cargador);
    // «obliga a cargar hasta el N %»: solo si el plan de partida de este trayecto no cargaba por encima del 80 % en ninguna parada (si ya lo hacía, no es una novedad; 17-dic-2026)
    const s = yaPasaba ? undefined : r2.paradas.filter((p) => p.salePct > TOPE_CARGA + 0.5).sort((x, y) => y.salePct - x.salePct)[0];
    let otro = null;
    const otro2 = otroBase ? ev2.trayectos.find((x) => x.id === otroBase.id) : null;
    if (otroBase && otro2) {
      const antesIds = otroBase.paradas.map((p) => p.id);
      const ahoraIds = otro2.paradas.map((p) => p.id);
      const quitan = otroBase.paradas.filter((p) => !ahoraIds.includes(p.id)).map((p) => p.cargador);
      const ponen = otro2.paradas.filter((p) => !antesIds.includes(p.id)).map((p) => p.cargador);
      const llegaAntes = otroBase.bateria.finalPct;
      const llegaAhora = otro2.bateria.finalPct;
      if (quitan.length || ponen.length || pctAbajo(llegaAntes) !== pctAbajo(llegaAhora) || Math.abs(otro2.tiempos.totalMin - otroBase.tiempos.totalMin) >= 0.5) {
        otro = { id: otroBase.id, antes: otroBase.paradas.length, paradas: otro2.paradas.length, quitan, ponen, llegaAntesPct: llegaAntes, llegaAhoraPct: llegaAhora };
      }
    }
    out.push({
      id: c.id, enDestino: false, cargador: c.cargador, km: c.km, desvioKm: c.desvioKm, precio: q.precio, precioFranja: q.precioFranja ?? null, precioRango: q.precioRango ?? null,
      precioAprox: q.precioAprox ?? true, precioVariable: q.precioVariable ?? false, pago: q.pago ?? null, conTarjeta: q.conTarjeta ?? false,
      cargaMas: s ? { cargador: s.cargador, pct: s.salePct } : null,
      replanifica: { paradas: r2.paradas.length, antes: r.paradas.length, cambian, difMinutos: totalDe(ev2) - totalBase, viajeCompleto: otroBase !== null, otro },
      resultado: null,
      ajustes2,
    });
  }
  return out.sort((x, y) => x.replanifica.difMinutos - y.replanifica.difMinutos).slice(0, MAX_ALTERNATIVAS).map(({ ajustes2, ...a }) => ({
    ...a, resultado: evaluarInterno(obtenido, ajustes2, datosCarga, { sugerencias: false, desglose: true, memo }).trayectos.find((x) => x.id === id),
  }));
}
