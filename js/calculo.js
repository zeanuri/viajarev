// Cálculo de un viaje (ida y, si se pide, vuelta): une ruta, meteo, motor y veredicto.
// Sin DOM y sin node:fs: lo usan la página y la línea de órdenes. Contrato en docs/CONTRATO.md.
//
//   const viaje = await calcularViaje(entrada, { P, alProgreso });
//
// Orden de las peticiones: ruta de ida → meteo de la ida → ruta de vuelta → meteo de la vuelta, UNA
// DETRÁS DE OTRA (Valhalla público admite 1 petición por segundo). La vuelta es un trayecto propio
// (destino → origen), no la ida al revés, y su meteo se pide con su propia hora.
import { URL as SERVICIOS, PAGOS, PAGO_DEFECTO, POTENCIAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN, TOMAS_MIN_DEFECTO, NIVELES_PARADAS, NIVEL_PARADAS_DEFECTO } from "./contrato.js";
import { planificar, cambiarParada, alternativas } from "./carga.js";
import { indexarOperadores, cargadoresDeCenso } from "./censo.js";
import { masa, velocidadDeModoLegado, LIMITES_RELATIVA, LIMITES_MAXIMA, RELATIVA_DEFECTO } from "./motor.js";
import { escalarCurva } from "./coche.js";
import { evaluarViaje } from "./veredicto.js";
import { desgloseConsumo } from "./desglose.js";
import { obtenerTrayecto as obtenerTrayectoReal, MAX_POR } from "./ruta.js";
import { obtenerMeteo as obtenerMeteoReal, meteoManual } from "./meteo.js";
import { hora, numero, numeroCorto } from "./vista.js";

const HORA_MS = 3_600_000;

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

function numeroEn(x, nombre, { min, max, entero = false, defecto } = {}) {
  const v = x === undefined || x === null || x === "" ? defecto : x;
  if (!finito(v) || (entero && !Number.isInteger(v)) || v < min || v > max) {
    throw new ErrorCalculo(`${nombre}: pon ${entero ? "un número entero" : "un número"} entre ${min} y ${max}.`);
  }
  return v;
}

/**
 * «Salgo de vuelta con N %» (opcional): el % con el que el usuario sale de vuelta porque habrá cargado en el destino por su cuenta (hotel, casa de un familiar).
 * Vacío (undefined, null o "") → null: la vuelta sale con lo que deja la ida, como siempre. Con valor, mismos límites que «Batería al salir» (0-100; el 0 es un valor,
 * no «vacío»); solo vale con ida y vuelta (con «Solo ida» un valor es un error: la página no lo envía).
 */
export function socVueltaDe(x, idaYVuelta) {
  if (x === undefined || x === null || x === "") return null;
  if (!idaYVuelta) throw new ErrorCalculo("Salgo de vuelta con: solo vale en un viaje de ida y vuelta.");
  return numeroEn(x, "Salgo de vuelta con", { min: 0, max: 100 });
}

const vacio = (x) => x === undefined || x === null || x === "";

/**
 * Velocidad de la entrada: `velocidadRelativa` (% del límite de cada tramo, 50-150; 100 por defecto) y `velocidadMaxima` (km/h, 30-200; vacía = sin tope) → { relativa, maxima }.
 * ENTRADA LEGADO: una llamada de antes de la velocidad relativa que trae `modo` y/o `crucero` (y ninguno de los dos campos nuevos) se convierte con `velocidadDeModoLegado`
 * de motor.js, sin fallar (un modo desconocido da los valores por defecto). Si llega algún campo nuevo, mandan los nuevos y el legado se ignora.
 */
function velocidadDeEntrada(e) {
  const nuevo = e.velocidadRelativa !== undefined || e.velocidadMaxima !== undefined;
  const { relativa, maxima } = nuevo ? { relativa: e.velocidadRelativa, maxima: e.velocidadMaxima } : velocidadDeModoLegado({ modo: e.modo, crucero: e.crucero });
  return {
    relativa: numeroEn(relativa, "Velocidad relativa", { min: LIMITES_RELATIVA[0], max: LIMITES_RELATIVA[1], defecto: RELATIVA_DEFECTO }),
    maxima: vacio(maxima) ? null : numeroEn(maxima, "Velocidad máxima", { min: LIMITES_MAXIMA[0], max: LIMITES_MAXIMA[1] }),
  };
}

/** Valida y completa la entrada; lanza ErrorCalculo (servicio "entrada") antes de tocar la red. */
export function normalizarEntrada(e, ahoraMs = Date.now()) {
  if (!e || typeof e !== "object") throw new ErrorCalculo("Faltan los datos del viaje.");
  const idaYVuelta = Boolean(e.idaYVuelta);
  const { relativa, maxima } = velocidadDeEntrada(e);
  const r = {
    origen: punto(e.origen, "origen"),
    destino: punto(e.destino, "destino"),
    por: puntosPor(e.por),
    idaYVuelta,
    salidaMs: e.salidaMs,
    vueltaMs: idaYVuelta ? e.vueltaMs : null,
    soc0: numeroEn(e.soc0, "Batería al salir", { min: 0, max: 100 }),
    socVuelta: socVueltaDe(e.socVuelta, idaYVuelta), // null = la vuelta sale con lo que deja la ida
    velocidadRelativa: relativa, // % del límite de cada tramo (100 = respetar todas las señales)
    velocidadMaxima: maxima,     // km/h, tope de cualquier tramo; null = sin tope
    ocupantes: numeroEn(e.ocupantes, "Ocupantes", { min: 0, max: 8, entero: true, defecto: 0 }),
    equipajeKg: numeroEn(e.equipajeKg, "Equipaje", { min: 0, max: 1000, defecto: 50 }),
    minimo: numeroEn(e.minimo, "Llegar con al menos", { min: 0, max: 100, defecto: 0 }),
    factorConsumo: numeroEn(e.factorConsumo, "Factor de consumo", { min: 0.5, max: 2, defecto: 1 }),
    // consumo de referencia de la ficha (Wh/km): solo sirve para el texto del resultado; lo que calcula es `factorConsumo` (= consumoRef ÷ el del motor). null si no viene
    consumoRef: e.consumoRef === undefined || e.consumoRef === null || e.consumoRef === "" ? null : numeroEn(e.consumoRef, "Consumo de referencia", { min: 90, max: 360 }),
    // nombre del coche («Mi coche»): solo sirve para el texto del resultado
    coche: typeof e.coche === "string" && e.coche.trim() ? e.coche.replace(/\s+/g, " ").trim() : null,
    meteoManual: e.meteoManual ?? null,
  };
  if (!finito(r.salidaMs)) throw new ErrorCalculo("Falta la fecha y la hora de salida.");
  if (idaYVuelta && !finito(r.vueltaMs)) throw new ErrorCalculo("Falta la fecha y la hora de la vuelta.");
  if (idaYVuelta && r.vueltaMs <= r.salidaMs) throw new ErrorCalculo("La vuelta tiene que ser después de la salida.");
  // Fecha pasada: con tiempo manual no hace falta previsión, así que se deja; si no, error de entrada (no de servicio:
  // meteo.js lo lanzaría con servicio "meteo" y la página ofrecería el tiempo manual sin que sirva de nada).
  if (!r.meteoManual) {
    const limite = Math.floor(ahoraMs / HORA_MS) * HORA_MS;
    if (r.salidaMs < limite) throw new ErrorCalculo("La hora de salida ya ha pasado: elige una hora a partir de ahora.");
    if (idaYVuelta && r.vueltaMs < limite) throw new ErrorCalculo("La hora de la vuelta ya ha pasado: elige una hora a partir de ahora.");
  }
  return r;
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

const sinRepetidos = (lista) => [...new Set(lista)];

/**
 * Calcula el viaje. `entrada.por` (opcional): hasta 2 puntos intermedios [{ lat, lon, nombre }], solo para la ida. `deps` (todas opcionales salvo P):
 *   P                 parámetros del coche (`parametros(vehiculo.json)` de motor.js)
 *   obtenerTrayecto   por defecto ruta.js
 *   obtenerMeteo      por defecto meteo.js
 *   fetch             por defecto globalThis.fetch
 *   cache             se pasa a obtenerTrayecto (null = sin localStorage)
 *   ahoraMs           reloj (para validar «hora pasada»)
 *   alProgreso(paso)  { id, trayecto: "ida" | "vuelta", texto }
 *
 * Devuelve { entrada, masaKg, trayectos: [{ id, de, a, por, salidaMs, km, tramos, puntos, evaluacion, desglose (de desgloseConsumo), meteoFuente,
 * meteoOrientativo, meteoManual, avisos }], avisos } con los avisos de ruta y de meteo leídos DESPUÉS de simular.
 */
export async function calcularViaje(entradaCruda, deps = {}) {
  const {
    P, obtenerTrayecto = obtenerTrayectoReal, obtenerMeteo = obtenerMeteoReal,
    ahoraMs = Date.now(), alProgreso,
  } = deps;
  if (!P) throw new ErrorCalculo("Faltan los parámetros del coche.");
  const entrada = normalizarEntrada(entradaCruda, ahoraMs);
  let masaKg;
  try {
    masaKg = masa(P, entrada.ocupantes, entrada.equipajeKg);
  } catch (err) {
    const total = P.masa_vacio + P.peso_ocupante * entrada.ocupantes + entrada.equipajeKg;
    throw new ErrorCalculo(`Con ese peso (${numero(total)} kg) se supera la masa máxima autorizada del coche (${numero(P.masa_maxima)} kg). Quita equipaje u ocupantes.`, "entrada", err);
  }

  const baseFetch = deps.fetch ?? ((u, o) => globalThis.fetch(u, o));
  // Los puntos intermedios solo valen para la ida (con «Solo ida» también); la vuelta va de destino a origen sin ellos.
  const plan = [{ id: "ida", de: entrada.origen, a: entrada.destino, salidaMs: entrada.salidaMs, por: entrada.por }];
  if (entrada.idaYVuelta) plan.push({ id: "vuelta", de: entrada.destino, a: entrada.origen, salidaMs: entrada.vueltaMs, por: [] });

  const avisarPaso = (id, trayecto, texto) => alProgreso?.({ id, trayecto, texto });
  const de = (t) => (t.id === "ida" ? "de ida" : "de vuelta");

  const datos = [];
  for (const t of plan) {
    // La altitud va dentro de obtenerTrayecto: se nota por la primera petición a Open-Meteo Elevation
    let avisadaAltitud = false;
    const fetchObservado = (url, init) => {
      if (!avisadaAltitud && String(url).startsWith(SERVICIOS.altitud)) {
        avisadaAltitud = true;
        avisarPaso("altitud", t.id, `Altitud de la ruta ${de(t)}…`);
      }
      return baseFetch(url, init);
    };
    avisarPaso("ruta", t.id, `Buscando la ruta ${de(t)}…`);
    let ruta;
    try {
      const opciones = { fetch: fetchObservado };
      if ("cache" in deps) opciones.cache = deps.cache;
      if (deps.esperar) opciones.esperar = deps.esperar;
      if (t.por.length) opciones.por = t.por.map((p) => ({ lat: p.lat, lon: p.lon, nombre: p.nombre }));
      ruta = await obtenerTrayecto({ lat: t.de.lat, lon: t.de.lon }, { lat: t.a.lat, lon: t.a.lon }, opciones);
    } catch (err) {
      throw comoErrorCalculo(err, "valhalla");
    }
    let meteo;
    if (entrada.meteoManual) {
      meteo = meteoManual(entrada.meteoManual);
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
    datos.push({ ...t, ruta, meteo });
  }

  avisarPaso("calculo", "ida", "Calculando el consumo…");
  const comun = { P, velocidad: { relativa: entrada.velocidadRelativa, maxima: entrada.velocidadMaxima }, masaKg, minimo: entrada.minimo, factorConsumo: entrada.factorConsumo };
  const argumentos = (d) => ({ ...comun, tramos: d.ruta.tramos, meteo: d.meteo, salidaMs: d.salidaMs, soc0: entrada.soc0 });
  let evaluado;
  try {
    evaluado = evaluarViaje({ ida: argumentos(datos[0]), vuelta: datos[1] ? argumentos(datos[1]) : undefined, socVuelta: entrada.socVuelta });
  } catch (err) {
    throw comoErrorCalculo(err, "entrada");
  }

  // «¿Por qué gasta más que la referencia?»: el consumo central de cada trayecto repartido en términos (6 simulaciones más por trayecto; ver desglose.js)
  let desgloses;
  try {
    desgloses = datos.map((d) => {
      const a = argumentos(d);
      return desgloseConsumo({ tramos: a.tramos, P, velocidad: comun.velocidad, meteo: a.meteo, salidaMs: a.salidaMs, soc0: evaluado[d.id].central.socNodo[0], masaKg, factorConsumo: entrada.factorConsumo });
    });
  } catch (err) {
    throw comoErrorCalculo(err, "entrada");
  }

  // Los avisos de la meteo se completan al simular (horas fuera de la serie, datos vacíos): se leen ahora.
  const trayectos = datos.map((d, i) => ({
    id: d.id, de: d.de, a: d.a, por: d.por, salidaMs: d.salidaMs,
    km: d.ruta.km, tramos: d.ruta.tramos, puntos: d.ruta.puntos,
    evaluacion: evaluado[d.id], desglose: desgloses[i],
    meteoFuente: d.meteo.fuente, meteoOrientativo: Boolean(d.meteo.orientativo),
    meteoManual: d.meteo.fuente === "manual" ? entrada.meteoManual : null,
    avisos: sinRepetidos([...(d.ruta.avisos ?? []), ...(d.meteo.avisos ?? [])]),
  }));

  const avisos = [];
  const [ida, vuelta] = trayectos;
  if (vuelta && vuelta.salidaMs < ida.evaluacion.central.llegadaMs) {
    avisos.push(`La vuelta sale a las ${hora(vuelta.salidaMs)}, antes de que termine la ida (llegarías a las ${hora(ida.evaluacion.central.llegadaMs)}). `
      + (entrada.socVuelta === null ? "La vuelta se calcula igualmente con la batería que queda de la ida." : `La vuelta se calcula igualmente con el ${numeroCorto(entrada.socVuelta)} % que has indicado.`));
  }
  return { entrada, masaKg, trayectos, avisos };
}

// ---------------------------------------------------------------------------------------------- carga (parte 2)

/**
 * Carga los datos de las paradas: `leerJson(ruta)` devuelve el JSON de un fichero de datos/ (la página lo hace con `fetch`;
 * la línea de órdenes, con `fs`). → { cargadores, curva, censo, festivos, sinCenso? }. Error para el usuario (servicio "datos") si falta o no sirve
 * la lista revisada o la curva. El censo oficial (datos/censo.json con datos/operadores.json) es opcional: si falta o falla, `censo` queda
 * vacío, `sinCenso` es true y el plan sigue con la lista revisada sola. Los festivos nacionales (datos/festivos.json, para los precios por hora) también son
 * opcionales: `festivos` es un Set de «AAAA-MM-DD» (vacío si falta o no vale; entonces solo cuentan los fines de semana) y nunca lanza ni marca `sinCenso`.
 */
export async function cargarDatosCarga(leerJson) {
  let datos;
  try {
    const [cargadores, curva] = await Promise.all([leerJson("datos/cargadores.json"), leerJson("datos/curva_carga.json")]);
    if (!Array.isArray(cargadores) || !Array.isArray(curva?.puntos)) throw new Error("formato");
    datos = { cargadores, curva, censo: [], festivos: new Set() };
  } catch (err) {
    throw new ErrorCalculo("No se han podido cargar los datos de los cargadores (datos/cargadores.json y datos/curva_carga.json). Recarga la página.", "datos", err);
  }
  try {
    const lista = (await leerJson("datos/festivos.json"))?.festivos;
    datos.festivos = new Set((Array.isArray(lista) ? lista : []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)));
  } catch { /* sin festivos: solo los fines de semana */ }
  try {
    const [censo, operadores] = await Promise.all([leerJson("datos/censo.json"), leerJson("datos/operadores.json")]);
    datos.censo = cargadoresDeCenso(censo, indexarOperadores(operadores));
    if (!datos.censo.length) throw new Error("vacío");
  } catch {
    datos.censo = [];
    datos.sinCenso = true;
  }
  return datos;
}

/** Candidatos de un plan: la lista revisada y, si hay, el censo oficial (sin revisar). */
const cargadoresDelPlan = (datos) => (datos.censo?.length ? [...datos.cargadores, ...datos.censo] : datos.cargadores);

const comprobarPago = (pago) => {
  if (!PAGOS.includes(pago)) throw new ErrorCalculo(`Cómo pagas: «${pago}» no es ninguna de las formas de pago (${PAGOS.join(", ")}).`);
  return pago;
};

const comprobarPotencia = (kw) => {
  if (!POTENCIAS_MIN.includes(kw)) throw new ErrorCalculo(`Potencia mínima del cargador: «${kw}» no es ninguno de los valores (${POTENCIAS_MIN.join(", ")} kW).`);
  return kw;
};

const comprobarTomas = (n) => {
  if (!TOMAS_MIN.includes(n)) throw new ErrorCalculo(`Cargadores en el sitio: «${n}» no es ninguno de los valores (${TOMAS_MIN.join(", ")}).`);
  return n;
};

const comprobarNivelParadas = (nivel) => {
  if (!NIVELES_PARADAS.includes(nivel)) throw new ErrorCalculo(`Paradas: «${nivel}» no es ninguno de los niveles (${NIVELES_PARADAS.join(", ")}).`);
  return nivel;
};

/** «Salgo de vuelta con N %» de un viaje calculado (`entrada.socVuelta`): el número, o null si está vacío (o el viaje se armó sin él: pruebas con `entrada` a mano). */
export const socVueltaFijo = (viaje) => (typeof viaje?.entrada?.socVuelta === "number" && Number.isFinite(viaje.entrada.socVuelta) ? viaje.entrada.socVuelta : null);

// Argumentos de carga.js para un trayecto: la ida sale con su batería; la vuelta, con la que deja el plan de la ida o, si el usuario ha indicado «Salgo de vuelta con N %», con N
function argumentosPlan(viaje, estado, id, datos) {
  const t = viaje.trayectos.find((x) => x.id === id);
  const fijo = id === "vuelta" ? socVueltaFijo(viaje) : null;
  // Escenario del plan (usuario, 28-nov): el tiempo PREVISTO (central), no «más frío y viento»; el margen del 10 % hace de colchón
  const soc0 = id === "ida" ? t.evaluacion.central.socNodo[0] : fijo ?? estado.ida.llegadaPct;
  const args = { tramos: t.tramos, escenario: t.evaluacion.central, soc0, cargadores: cargadoresDelPlan(datos), curva: escalarCurva(datos.curva, datos.cargaMaxKw), pago: estado.pago, potenciaMin: estado.potenciaMin ?? POTENCIA_MIN_KW, tomasMin: estado.tomasMin ?? TOMAS_MIN_DEFECTO, menosParadas: estado.menosParadas ?? NIVEL_PARADAS_DEFECTO, minimo: viaje.entrada.minimo, P: datos.P, festivos: datos.festivos };
  // La vuelta, si no tiene plan con las reglas normales, empieza con una carga en el destino de la ida (= su origen). Con «Salgo de vuelta con N %» el usuario
  // ya ha cargado en el destino por su cuenta: no se ofrece esa carga y, si N no basta, rige el plan normal de la vuelta.
  if (id === "vuelta" && fijo === null) {
    const d = viaje.trayectos.find((x) => x.id === "ida")?.a;
    if (Number.isFinite(d?.lat) && Number.isFinite(d?.lon)) args.cargaDestino = { lat: d.lat, lon: d.lon };
  }
  return args;
}

const sinIda = { paradas: [], llegadaPct: null, topeUsado: null, sinPlan: "ida" };
const ids = (plan) => (plan?.paradas ?? []).map((p) => p.id);

function planVuelta(viaje, estado, datos, previa) {
  if (!viaje.trayectos.some((t) => t.id === "vuelta")) return null;
  // Con «Salgo de vuelta con N %» la vuelta no depende de cómo acabe la ida: se planifica aunque la ida no tenga plan
  if (estado.ida.sinPlan && socVueltaFijo(viaje) === null) return sinIda;
  return planificar({ ...argumentosPlan(viaje, estado, "vuelta", datos), preferir: ids(previa) });
}

/**
 * Plan de carga de un viaje ya calculado, sin volver a pedir nada a los servicios: cada trayecto se planifica con el escenario
 * central (el tiempo previsto). La vuelta sale con el % con el que acaba el plan de la ida (si la ida no tiene plan, la vuelta
 * queda con sinPlan "ida") o, si `viaje.entrada.socVuelta` («Salgo de vuelta con N %») tiene valor, con N, sin carga en el destino y sin depender de la ida. `datos` = { cargadores, curva, P, cargaMaxKw?, censo?, festivos?, sinCenso? } (lo de `cargarDatosCarga` más P, que lleva la batería de «Mi coche», y `cargaMaxKw`,
 * su potencia máxima de carga: escala la curva respecto de los 150 kW del C-HR+; sin ella, la curva tal cual). `previo` (opcional): un estado anterior cuyas paradas de la vuelta se mantienen si siguen valiendo.
 * `potenciaMin` (kW, uno de POTENCIAS_MIN; 50 por defecto): solo cuentan los cargadores de al menos esa potencia, también al cambiar una parada.
 * `tomasMin` (cargadores en el sitio, uno de TOMAS_MIN; TOMAS_MIN_DEFECTO = 2 por defecto): solo cuentan los sitios con al menos esas tomas de carga rápida (`tomasCc`; sin dato numérico, 1), también al cambiar una parada.
 * `menosParadas` («Paradas», uno de NIVELES_PARADAS; NIVEL_PARADAS_DEFECTO = "rapido"): cuánto pesa tener menos paradas AL ELEGIR entre planes (cada parada cuenta 10, 20 o 40 min; ver `puntuacion` de carga.js); los minutos mostrados no cambian.
 * → { pago, potenciaMin, tomasMin, menosParadas, ida: plan, vuelta: plan | null } (forma del plan en carga.js).
 */
export function planificarViaje(viaje, datos, { pago = PAGO_DEFECTO, potenciaMin = POTENCIA_MIN_KW, tomasMin = TOMAS_MIN_DEFECTO, menosParadas = NIVEL_PARADAS_DEFECTO, previo } = {}) {
  comprobarPago(pago);
  comprobarPotencia(potenciaMin);
  comprobarTomas(tomasMin);
  comprobarNivelParadas(menosParadas);
  const estado = { pago, potenciaMin, tomasMin, menosParadas, ida: null, vuelta: null };
  estado.ida = planificar({ ...argumentosPlan(viaje, { pago, potenciaMin, tomasMin, menosParadas, ida: null }, "ida", datos), preferir: ids(previo?.ida) });
  estado.vuelta = planVuelta(viaje, estado, datos, previo?.vuelta);
  if (datos.sinCenso) estado.sinCenso = true; // el censo no se ha podido cargar: el plan es solo con la lista revisada
  return estado;
}

/** Cambia la parada `indice` del trayecto `id` ("ida" | "vuelta") por el cargador `idNuevo` y recalcula. Devuelve el estado nuevo, o null si no cumple las reglas. */
export function cambiarParadaViaje(viaje, estado, id, indice, idNuevo, datos) {
  const plan = cambiarParada(estado[id], indice, idNuevo, argumentosPlan(viaje, estado, id, datos));
  if (!plan) return null;
  const nuevo = { ...estado, [id]: plan };
  // La vuelta depende de cómo acabe la ida: si cambia el % de llegada, se recalcula (con sus paradas si todavía valen)
  if (id === "ida" && viaje.trayectos.length > 1 && socVueltaFijo(viaje) === null && !(Math.abs(plan.llegadaPct - estado.ida.llegadaPct) < 1e-9)) {
    nuevo.vuelta = planVuelta(viaje, nuevo, datos, estado.vuelta);
  }
  return nuevo;
}

/** Cargadores que pueden sustituir a la parada `indice` del trayecto `id` dejando un plan válido (ver `alternativas` de carga.js). */
export function alternativasViaje(viaje, estado, id, indice, datos) {
  return alternativas(estado[id], indice, argumentosPlan(viaje, estado, id, datos));
}
