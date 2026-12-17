// Los ajustes del viaje en tres capas (Plan 02 y Plan 03, docs/CONTRATO.md § Plan 02 → «Los ajustes: tres capas»). Puro: sin DOM, sin red y sin reloj.
//
//   ajustes = { general: { coche, margen, redesPreferidas, tarjetas },
//               viaje: { soc0, salidaMs, vueltaMs, velocidadRelativa, velocidadMaxima, minimo, socVuelta, ocupantes, equipajeKg,
//                        potenciaMin, tomasMin, redesAnadidas, redesQuitadas, prioridad, modoTarjetas },
//               soloEsteViaje: { potenciaMin?, tomasMin?, redesAnadidas?, redesQuitadas?, prioridad?, modoTarjetas?, margen?, minimo?, velocidadRelativa?, velocidadMaxima?, exigente?, fijadas? } }
//
// Precedencia (la más específica gana): soloEsteViaje > viaje > general. `soloEsteViaje` se vacía en cada «Calcular» y nunca se escribe en `general` ni se guarda.
// La carga es del VIAJE (potencia mínima, cargadores en el sitio, redes añadidas y quitadas, prioridad y uso de las tarjetas): la pantalla la recuerda como punto de partida del viaje siguiente
// (`guardadoDeAjustes`). Lo general es lo que vale para todos los viajes: margen, redes preferidas y tarjetas. Ninguna función de aquí modifica lo que recibe.
import {
  MARGENES, MARGEN_DEFECTO, MINIMO_DEFECTO, POTENCIAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN, TOMAS_MIN_DEFECTO, PRIORIDADES, PRIORIDAD_DEFECTO, MODOS_TARJETAS, MODO_TARJETAS_DEFECTO, MAX_REDES_ANADIDAS,
} from "./contrato.js";
import { LIMITES_RELATIVA, LIMITES_MAXIMA, RELATIVA_DEFECTO } from "./motor.js";
import { ErrorCalculo } from "./calculo.js";
import { numero } from "./vista.js";

const HORA_MS = 3_600_000;
const finito = (x) => typeof x === "number" && Number.isFinite(x);
const vacio = (x) => x === undefined || x === null || x === "";

/** Los valores de carga del viaje (de `viaje` o de `soloEsteViaje`). */
export const CLAVES_CARGA_VIAJE = ["potenciaMin", "tomasMin", "redesAnadidas", "redesQuitadas", "prioridad", "modoTarjetas"];

/** Las claves que admite `soloEsteViaje` (otra es un error de `validarAjustes`). */
export const CLAVES_SOLO_ESTE_VIAJE = [...CLAVES_CARGA_VIAJE, "margen", "minimo", "velocidadRelativa", "velocidadMaxima", "exigente", "fijadas"];

/** Los ajustes de `general` que se guardan (sin el coche, que tiene su propia ficha). */
export const CLAVES_GENERALES = ["margen", "redesPreferidas", "tarjetas"];

/** Valores de fábrica de la configuración general (primera visita: margen 10 %, sin redes preferidas —todas— y sin tarjetas). */
export const GENERAL_DEFECTO = Object.freeze({ margen: MARGEN_DEFECTO, redesPreferidas: Object.freeze([]), tarjetas: Object.freeze([]) });

/** Valores de fábrica de la carga del viaje (50 kW, 2 cargadores, todas las redes, «menos tiempo», tarjetas con flexibilidad). */
export const CARGA_VIAJE_DEFECTO = Object.freeze({
  potenciaMin: POTENCIA_MIN_KW, tomasMin: TOMAS_MIN_DEFECTO, redesAnadidas: Object.freeze([]), redesQuitadas: Object.freeze([]), prioridad: PRIORIDAD_DEFECTO, modoTarjetas: MODO_TARJETAS_DEFECTO,
});

// ---------------------------------------------------------------------------------------------- redes

/** Una lista de textos sin vacíos ni repetidos (los que no son texto se tiran). */
const textos = (x) => (Array.isArray(x) ? [...new Set(x.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim()))] : []);

/**
 * Las redes que valen: (`preferidas` − `quitadas`) ∪ `anadidas`, sin repetidos y en ese orden (primero las preferidas). Lista vacía = TODAS las redes (sin filtro).
 * Puro; no mira los datos (un nombre que no exista no casa con ninguna estación).
 */
export function redesEfectivas(preferidas, anadidas, quitadas) {
  const q = new Set(textos(quitadas));
  return [...new Set([...textos(preferidas).filter((n) => !q.has(n)), ...textos(anadidas)])];
}

// ---------------------------------------------------------------------------------------------- efectivos

const fijadasVacias = () => ({ ida: [], vuelta: [] });

function fijadasDe(x) {
  const f = fijadasVacias();
  for (const id of ["ida", "vuelta"]) f[id] = Array.isArray(x?.[id]) ? [...new Set(x[id].filter((i) => typeof i === "string" && i))] : [];
  return f;
}

/**
 * Los ajustes con todo resuelto: un objeto plano (`P`, `factorConsumo`, `cargaMaxKw`, `margen`, `redesPreferidas`, `tarjetas` (ids), `potenciaMin`, `tomasMin`, `redesAnadidas`, `redesQuitadas`,
 * `redes` = las redes que valen (`redesEfectivas`; [] = todas), `prioridad`, `modoTarjetas`, `soc0`, `salidaMs`, `vueltaMs`, `velocidadRelativa`, `velocidadMaxima`, `minimo`,
 * `llegadaMinPct` = max(minimo, margen), `socVuelta`, `ocupantes`, `equipajeKg`, `exigente`, `fijadas: { ida: [], vuelta: [] }`) más `origenes`: de qué capa viene cada clave
 * («general» | «viaje» | «soloEsteViaje»), para que la franja diga «Solo este viaje: Todas las redes». Función pura.
 */
export function ajustesEfectivos(ajustes) {
  const g = ajustes?.general ?? {};
  const v = ajustes?.viaje ?? {};
  const s = ajustes?.soloEsteViaje ?? {};
  const coche = g.coche ?? {};
  const origenes = {};
  const dato = (clave, defecto, capas) => {
    for (const [capa, obj] of capas) if (obj[clave] !== undefined) { origenes[clave] = capa; return obj[clave]; }
    origenes[clave] = capas[capas.length - 1][0];
    return defecto;
  };
  const solo = ["soloEsteViaje", s];
  const viaje = ["viaje", v];
  const general = ["general", g];
  const margen = dato("margen", MARGEN_DEFECTO, [solo, general]);
  const minimo = dato("minimo", MINIMO_DEFECTO, [solo, viaje]);
  const redesPreferidas = textos(dato("redesPreferidas", [], [general]));
  const redesAnadidas = textos(dato("redesAnadidas", [], [solo, viaje]));
  const redesQuitadas = textos(dato("redesQuitadas", [], [solo, viaje]));
  const out = {
    P: coche.P, factorConsumo: coche.factorConsumo ?? 1, cargaMaxKw: coche.cargaMaxKw ?? null, consumoRef: coche.consumoRef ?? null, nombre: coche.nombre ?? null,
    margen,
    redesPreferidas,
    tarjetas: textos(dato("tarjetas", [], [general])),
    potenciaMin: dato("potenciaMin", POTENCIA_MIN_KW, [solo, viaje]),
    tomasMin: dato("tomasMin", TOMAS_MIN_DEFECTO, [solo, viaje]),
    redesAnadidas,
    redesQuitadas,
    redes: redesEfectivas(redesPreferidas, redesAnadidas, redesQuitadas),
    prioridad: dato("prioridad", PRIORIDAD_DEFECTO, [solo, viaje]),
    modoTarjetas: dato("modoTarjetas", MODO_TARJETAS_DEFECTO, [solo, viaje]),
    soc0: dato("soc0", undefined, [viaje]),
    salidaMs: dato("salidaMs", undefined, [viaje]),
    vueltaMs: dato("vueltaMs", null, [viaje]),
    velocidadRelativa: dato("velocidadRelativa", RELATIVA_DEFECTO, [solo, viaje]),
    velocidadMaxima: dato("velocidadMaxima", null, [solo, viaje]),
    minimo,
    llegadaMinPct: Math.max(Number.isFinite(minimo) ? minimo : 0, margen),
    socVuelta: dato("socVuelta", null, [viaje]),
    ocupantes: dato("ocupantes", 0, [viaje]),
    equipajeKg: dato("equipajeKg", 50, [viaje]),
    exigente: dato("exigente", false, [solo]) === true,
    fijadas: fijadasDe(s.fijadas),
  };
  origenes.redes = origenes.redesAnadidas === "soloEsteViaje" || origenes.redesQuitadas === "soloEsteViaje" ? "soloEsteViaje"
    : origenes.redesAnadidas === "viaje" || origenes.redesQuitadas === "viaje" ? "viaje" : "general";
  if (s.fijadas === undefined) origenes.fijadas = "soloEsteViaje";
  for (const k of ["P", "factorConsumo", "cargaMaxKw", "consumoRef", "nombre"]) origenes[k] = "general";
  return { ...out, origenes };
}

// ---------------------------------------------------------------------------------------------- validación

function numeroEn(x, nombre, { min, max, entero = false }) {
  if (!finito(x) || (entero && !Number.isInteger(x)) || x < min || x > max) {
    throw new ErrorCalculo(`${nombre}: pon ${entero ? "un número entero" : "un número"} entre ${min} y ${max}.`);
  }
}

const listaDeTextos = (x) => Array.isArray(x) && x.every((n) => typeof n === "string" && n.trim());

/** Lanza ErrorCalculo (servicio «entrada», mensaje en castellano) si una clave de ajustes de lista cerrada o de lista de textos no vale. */
function listaCerrada(clave, x) {
  if (clave === "margen" && !MARGENES.includes(x)) throw new ErrorCalculo(`Margen de seguridad: «${x}» no es ninguno de los valores (${MARGENES.join(", ")} %).`);
  if (clave === "potenciaMin" && !POTENCIAS_MIN.includes(x)) throw new ErrorCalculo(`Potencia mínima del cargador: «${x}» no es ninguno de los valores (${POTENCIAS_MIN.join(", ")} kW).`);
  if (clave === "tomasMin" && !TOMAS_MIN.includes(x)) throw new ErrorCalculo(`Cargadores en el sitio: «${x}» no es ninguno de los valores (${TOMAS_MIN.join(", ")}).`);
  if (clave === "prioridad" && !PRIORIDADES.includes(x)) throw new ErrorCalculo(`Prioridad: «${x}» no es ninguna de las opciones (${PRIORIDADES.join(", ")}).`);
  if (clave === "modoTarjetas" && !MODOS_TARJETAS.includes(x)) throw new ErrorCalculo(`Tarjetas: «${x}» no es ninguno de los modos (${MODOS_TARJETAS.join(", ")}).`);
  if ((clave === "redesPreferidas" || clave === "redesAnadidas" || clave === "redesQuitadas" || clave === "tarjetas") && !listaDeTextos(x)) {
    throw new ErrorCalculo(`${clave === "tarjetas" ? "Tarjetas" : "Redes de carga"}: tiene que ser una lista de nombres.`);
  }
}

/** El aviso de masa por encima de la máxima autorizada del coche (`P`), o null si el peso cabe. Lo comprueban `validarAjustes` (antes de pedir nada a la red) y `evaluarViaje`. */
export function mensajeMasa(P, ocupantes, equipajeKg) {
  if (!P || !finito(P.masa_vacio) || !finito(P.masa_maxima) || !finito(ocupantes) || !finito(equipajeKg)) return null;
  const total = P.masa_vacio + P.peso_ocupante * ocupantes + equipajeKg;
  return total > P.masa_maxima ? `Con ese peso (${numero(total)} kg) se supera la masa máxima autorizada del coche (${numero(P.masa_maxima)} kg). Quita equipaje u ocupantes.` : null;
}

/**
 * Valida los ajustes con los rangos de siempre (batería 0-100, velocidad relativa 50-150, máxima 30-200, ocupantes 0-8, equipaje 0-1.000, «salgo de vuelta con» 0-100 y solo con ida y vuelta)
 * y los de la carga: margen no es 10 | 15 | 20, potencia / cargadores en el sitio fuera de lista, prioridad o modo de tarjetas desconocidos, listas de redes o de tarjetas que no son listas de nombres,
 * más de MAX_REDES_ANADIDAS (5) redes añadidas, clave de `soloEsteViaje` no permitida, instantes que no son finitos, hora que ya pasó y vuelta no posterior a la salida. Lanza ErrorCalculo; no devuelve nada.
 * `ahoraMs` (el reloj de la obtención, nunca el del ordenador) y `manual` (el viaje usa meteo manual): la hora que ya pasó solo se comprueba con `ahoraMs` y sin meteo manual.
 */
export function validarAjustes(ajustes, { ahoraMs, manual = false } = {}) {
  if (!ajustes || typeof ajustes !== "object") throw new ErrorCalculo("Faltan los ajustes del viaje.");
  const g = ajustes.general ?? {};
  const v = ajustes.viaje ?? {};
  const s = ajustes.soloEsteViaje ?? {};
  for (const clave of Object.keys(s)) {
    if (!CLAVES_SOLO_ESTE_VIAJE.includes(clave)) throw new ErrorCalculo(`«${clave}» no se puede cambiar solo para este viaje.`);
  }
  for (const clave of CLAVES_GENERALES) if (g[clave] !== undefined) listaCerrada(clave, g[clave]);
  for (const clave of CLAVES_CARGA_VIAJE) if (v[clave] !== undefined) listaCerrada(clave, v[clave]);
  for (const clave of [...CLAVES_CARGA_VIAJE, "margen"]) if (s[clave] !== undefined) listaCerrada(clave, s[clave]);
  if (s.exigente !== undefined && typeof s.exigente !== "boolean") throw new ErrorCalculo("Tiempo exigente: tiene que ser sí o no.");
  if (s.fijadas !== undefined) {
    for (const id of ["ida", "vuelta"]) {
      if (s.fijadas?.[id] !== undefined && !(Array.isArray(s.fijadas[id]) && s.fijadas[id].every((x) => typeof x === "string" && x))) throw new ErrorCalculo("Las paradas elegidas a mano no son válidas.");
    }
  }
  const e = ajustesEfectivos(ajustes);
  if (e.redesAnadidas.length > MAX_REDES_ANADIDAS) throw new ErrorCalculo(`Redes de carga: puedes añadir como mucho ${MAX_REDES_ANADIDAS} a las preferidas.`);
  numeroEn(e.soc0, "Batería al salir", { min: 0, max: 100 });
  numeroEn(e.velocidadRelativa, "Velocidad relativa", { min: LIMITES_RELATIVA[0], max: LIMITES_RELATIVA[1] });
  if (!vacio(e.velocidadMaxima)) numeroEn(e.velocidadMaxima, "Velocidad máxima", { min: LIMITES_MAXIMA[0], max: LIMITES_MAXIMA[1] });
  numeroEn(e.ocupantes, "Ocupantes", { min: 0, max: 8, entero: true });
  numeroEn(e.equipajeKg, "Equipaje", { min: 0, max: 1000 });
  const masaExcedida = mensajeMasa(e.P, e.ocupantes, e.equipajeKg);
  if (masaExcedida) throw new ErrorCalculo(masaExcedida); // antes de pedir ruta, altitud ni meteo: el resultado de pantalla no se toca
  numeroEn(e.minimo, "Llegar con al menos", { min: 0, max: 100 });
  if (!vacio(e.socVuelta)) {
    if (!finito(e.vueltaMs)) throw new ErrorCalculo("Salgo de vuelta con: solo vale en un viaje de ida y vuelta.");
    numeroEn(e.socVuelta, "Salgo de vuelta con", { min: 0, max: 100 });
  }
  if (!finito(e.salidaMs)) throw new ErrorCalculo("Falta la fecha y la hora de salida.");
  if (e.vueltaMs !== null && e.vueltaMs !== undefined) {
    if (!finito(e.vueltaMs)) throw new ErrorCalculo("Falta la fecha y la hora de la vuelta.");
    if (e.vueltaMs <= e.salidaMs) throw new ErrorCalculo("La vuelta tiene que ser después de la salida.");
  }
  if (finito(ahoraMs) && !manual) {
    const limite = Math.floor(ahoraMs / HORA_MS) * HORA_MS;
    if (e.salidaMs < limite) throw new ErrorCalculo("La hora de salida ya ha pasado: elige una hora a partir de ahora.");
    if (finito(e.vueltaMs) && e.vueltaMs < limite) throw new ErrorCalculo("La hora de la vuelta ya ha pasado: elige una hora a partir de ahora.");
  }
}

// ---------------------------------------------------------------------------------------------- guardado y migración

/** Lo que se guarda en `calcConsumo:ajustes:v1` (la clave no cambia): la `general` sin el coche y la carga del viaje como punto de partida del siguiente. */
export function guardadoDeAjustes(general, carga) {
  const g = { ...GENERAL_DEFECTO, ...general };
  const c = { ...CARGA_VIAJE_DEFECTO, ...carga };
  return {
    v: 2, margen: g.margen, redesPreferidas: textos(g.redesPreferidas), tarjetas: textos(g.tarjetas),
    carga: { potenciaMin: c.potenciaMin, tomasMin: c.tomasMin, redesAnadidas: textos(c.redesAnadidas), redesQuitadas: textos(c.redesQuitadas), prioridad: c.prioridad, modoTarjetas: c.modoTarjetas },
  };
}

/** «menos paradas» de antes → prioridad: rapido y equilibrado → tiempo; minimas → paradas; otra cosa, null. */
export const prioridadDeNivel = (nivel) => (nivel === "rapido" || nivel === "equilibrado" ? "tiempo" : nivel === "minimas" ? "paradas" : null);

/** Las redes añadidas que equivalen a una forma de pago o a un «Dónde cargas» de antes: tesla_app / tesla → ["Tesla"]; zunder_app / zunder → ["Zunder"]; cualquier otra (Toyota, directo, todos), []. */
export const redesDePagoAntiguo = (x) => (x === "tesla_app" || x === "tesla" ? ["Tesla"] : x === "zunder_app" || x === "zunder" ? ["Zunder"] : []);

const PAGOS_ANTIGUOS = ["directo", "toyota_go", "toyota_active", "toyota_activeplus", "zunder_app", "tesla_app"];
const DONDE_ANTIGUAS = ["todos", "tesla", "toyota_go", "toyota_active", "toyota_activeplus", "zunder"];
const NIVELES_ANTIGUOS = ["rapido", "equilibrado", "minimas"];

/** Un guardado v1 (Plan 02: margen, dondeCargas, potenciaMin, tomasMin, menosParadas, preguntaPago) que vale entero. */
const v1Valido = (x) => x && typeof x === "object" && x.v === 1 && MARGENES.includes(x.margen) && DONDE_ANTIGUAS.includes(x.dondeCargas) && POTENCIAS_MIN.includes(x.potenciaMin)
  && TOMAS_MIN.includes(x.tomasMin) && NIVELES_ANTIGUOS.includes(x.menosParadas);

/** La carga del viaje de un guardado v2, campo a campo: lo que no vale, de fábrica. */
function cargaDeV2(c) {
  const o = c && typeof c === "object" ? c : {};
  return {
    potenciaMin: POTENCIAS_MIN.includes(o.potenciaMin) ? o.potenciaMin : CARGA_VIAJE_DEFECTO.potenciaMin,
    tomasMin: TOMAS_MIN.includes(o.tomasMin) ? o.tomasMin : CARGA_VIAJE_DEFECTO.tomasMin,
    redesAnadidas: textos(o.redesAnadidas).slice(0, MAX_REDES_ANADIDAS),
    redesQuitadas: textos(o.redesQuitadas),
    prioridad: PRIORIDADES.includes(o.prioridad) ? o.prioridad : CARGA_VIAJE_DEFECTO.prioridad,
    modoTarjetas: MODOS_TARJETAS.includes(o.modoTarjetas) ? o.modoTarjetas : CARGA_VIAJE_DEFECTO.modoTarjetas,
  };
}

/**
 * Los ajustes guardados, con lo de antes migrado (Plan 03). `guardadoAjustes` = lo de `calcConsumo:ajustes:v1`; `guardadoFormulario` = lo de `calcConsumo:formulario:v1` (con su `valores`).
 *   1. v2 (`{ v: 2, margen, redesPreferidas, tarjetas, carga }`): se usa campo a campo, lo que no vale de fábrica (`escribir: false`).
 *   2. v1 (el de antes: `{ v: 1, margen, dondeCargas, potenciaMin, tomasMin, menosParadas, preguntaPago }`): `margen` se queda en la general; `potenciaMin`, `tomasMin` y `menosParadas` pasan a la CARGA del viaje
 *      (`menosParadas`: rapido y equilibrado → «tiempo», minimas → «paradas»); `dondeCargas` «tesla» → `redesAnadidas: ["Tesla"]`, «zunder» → `["Zunder"]`, cualquier otra (Toyota, todos) → sin restricción de redes y sin tarjeta.
 *      `preguntaPago` desaparece (ya no se pregunta nada). `escribir: true`.
 *   3. Si no hay nada válido: de fábrica y, de `valores` del formulario viejo, solo lo válido: `potencia-min`, `tomas-min`, `menos-paradas` y `pago` (igual que arriba). `escribir: true`.
 * → { general: { margen, redesPreferidas, tarjetas } (sin coche), carga: { potenciaMin, tomasMin, redesAnadidas, redesQuitadas, prioridad, modoTarjetas }, escribir, guardado (lo que hay que escribir si `escribir`) }.
 */
export function ajustesGuardadosDe(guardadoAjustes, guardadoFormulario) {
  const fin = (general, carga, escribir) => ({ general, carga, escribir, guardado: guardadoDeAjustes(general, carga) });
  if (guardadoAjustes && typeof guardadoAjustes === "object" && guardadoAjustes.v === 2) {
    const general = {
      margen: MARGENES.includes(guardadoAjustes.margen) ? guardadoAjustes.margen : GENERAL_DEFECTO.margen,
      redesPreferidas: textos(guardadoAjustes.redesPreferidas), tarjetas: textos(guardadoAjustes.tarjetas),
    };
    return fin(general, cargaDeV2(guardadoAjustes.carga), false);
  }
  if (v1Valido(guardadoAjustes)) {
    const general = { ...GENERAL_DEFECTO, redesPreferidas: [], tarjetas: [], margen: guardadoAjustes.margen };
    const carga = {
      ...CARGA_VIAJE_DEFECTO, potenciaMin: guardadoAjustes.potenciaMin, tomasMin: guardadoAjustes.tomasMin, prioridad: prioridadDeNivel(guardadoAjustes.menosParadas),
      redesAnadidas: redesDePagoAntiguo(guardadoAjustes.dondeCargas), redesQuitadas: [],
    };
    return fin(general, carga, true);
  }
  const valores = guardadoFormulario && typeof guardadoFormulario === "object" && guardadoFormulario.valores && typeof guardadoFormulario.valores === "object" ? guardadoFormulario.valores : {};
  const carga = { ...CARGA_VIAJE_DEFECTO, redesAnadidas: [], redesQuitadas: [] };
  const pot = Number(valores["potencia-min"]);
  if (typeof valores["potencia-min"] === "string" && POTENCIAS_MIN.includes(pot)) carga.potenciaMin = pot;
  const tom = Number(valores["tomas-min"]);
  if (typeof valores["tomas-min"] === "string" && TOMAS_MIN.includes(tom)) carga.tomasMin = tom;
  const prio = prioridadDeNivel(valores["menos-paradas"]);
  if (prio !== null) carga.prioridad = prio;
  if (typeof valores.pago === "string" && PAGOS_ANTIGUOS.includes(valores.pago)) carga.redesAnadidas = redesDePagoAntiguo(valores.pago);
  return fin({ ...GENERAL_DEFECTO, redesPreferidas: [], tarjetas: [] }, carga, true);
}

// ---------------------------------------------------------------------------------------------- «solo este viaje» y paradas a mano

/** Una copia de `ajustes` con `soloEsteViaje` cambiado por `cambios` (nunca toca `general` ni `viaje`). */
const conSolo = (ajustes, cambios) => ({ ...ajustes, soloEsteViaje: { ...(ajustes.soloEsteViaje ?? {}), ...cambios } });

/** Aplica el parche de una sugerencia (o de «Ver plan con tiempo exigente»: `{ exigente: true }`; o «Ver con menos paradas»: `{ prioridad: "paradas" }`) a `soloEsteViaje`. */
export function aplicarSugerencia(ajustes, sugerencia) {
  const parche = sugerencia?.ajustes ?? sugerencia ?? {};
  return conSolo(ajustes, parche);
}

/** Añade `idNuevo` a las paradas a mano del trayecto («Cambiar»); quita `idReemplazada` si era una de ellas. Un conjunto: sin repetidos. */
export function fijarParada(ajustes, trayecto, idNuevo, idReemplazada = null) {
  const f = fijadasDe(ajustes.soloEsteViaje?.fijadas);
  f[trayecto] = [...f[trayecto].filter((x) => x !== idReemplazada && x !== idNuevo), idNuevo];
  return conSolo(ajustes, { fijadas: f });
}

/** Quita una parada a mano del trayecto («Automática»): el plan vuelve a proponer la suya. */
export function soltarParada(ajustes, trayecto, id) {
  const f = fijadasDe(ajustes.soloEsteViaje?.fijadas);
  f[trayecto] = f[trayecto].filter((x) => x !== id);
  return conSolo(ajustes, { fijadas: f });
}
