#!/usr/bin/env node
// Línea de órdenes de ViajarEV: el mismo cálculo que la página, en Node ≥ 24.
//
//   node cli/calcular.mjs --origen "43.263,-2.935" --destino "42.340,-3.704" --salida "2026-12-01 08:00"
//        [--por "lat,lon[,nombre]"]... [--vuelta "2026-12-01 17:00" [--soc-vuelta 80]] [--soc 95] [--velocidad 100] [--maxima 110]
//        [--ocupantes 0] [--equipaje 50] [--minimo 20] [--referencia 180] [--bateria 72] [--carga-max 150] [--marca M] [--modelo M] [--version V] [--coche "nombre"] [--tramos fichero.json]
//        [--redes "Iberdrola,Repsol"] [--tarjetas "id1,id2" [--solo-tarjetas]] [--prioridad tiempo|paradas] [--potencia-min 50|100|150|200|300] [--tomas-min 1|2|4|8]
//        [--margen 10|15|20] [--exigente] [--planificar]
//
// Imprime el plan de cada trayecto (Plan 02: siempre se planifica; --planificar se acepta y no hace nada). Con --tramos vuelca los tramos y la meteo usada en cada uno
// (para compararlos con el prototipo de Python). Las horas son de Madrid. Un punto puede llevar un nombre
// detrás de las coordenadas: "43.263,-2.935,Bilbao". --por (hasta 2 veces) añade puntos intermedios: solo afectan a la ida,
// en el orden en que se escriben.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje, evaluarViaje, redesDeDatos, cargarDatosCarga } from "../js/calculo.js";
import { POTENCIAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN, TOMAS_MIN_DEFECTO, PRIORIDADES, PRIORIDAD_DEFECTO, MARGENES, MARGEN_DEFECTO, MINIMO_DEFECTO, MAX_REDES_PREFERIDAS } from "../js/contrato.js";
import { prioridadDeNivel } from "../js/ajustes.js";
import { parametros, RELATIVA_DEFECTO, LIMITES_RELATIVA, LIMITES_MAXIMA, masa, cruceSoc } from "../js/motor.js";
import { validarNumeros, errorIdentidad, nombreCoche, aplicarCoche, cocheDefecto, LIMITES, limpiarTexto, TEXTO_MAX, AJUSTES, AJUSTE_DEFECTO, ajusteValido, factorUsado, FACTOR_LIMITES, consumoRefMotor, factorDeReferencia } from "../js/coche.js";
import { instanteMadrid } from "../js/meteo.js";
import { MAX_POR } from "../js/ruta.js";
import {
  lineaPeso, textoVelocidad, numero, NB, textoCoche, tituloTrayecto, NOTA_CENSO, NOTA_DIRECTO, AVISO_SIN_CENSO, notaPrecioVariable,
  textoParada, textoPlanB, textoTotales, pctAbajo, hora, duracion, km as textoKm, euros,
} from "../js/vista.js";

// Los parámetros del C-HR+ (datos/vehiculo.json): de ellos sale el consumo de referencia del motor, que convierte --referencia en el factor del cálculo
const P_DEFECTO = parametros(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "datos", "vehiculo.json"), "utf8")));

const AYUDA = `Uso: node cli/calcular.mjs --origen "lat,lon[,nombre]" --destino "lat,lon[,nombre]" --salida "AAAA-MM-DD HH:MM"
       [--por "lat,lon[,nombre]"] [--por "lat,lon[,nombre]"] [--vuelta "AAAA-MM-DD HH:MM" [--soc-vuelta 80]] [--soc 95]
       [--velocidad 100] [--maxima 110] [--ocupantes 0] [--equipaje 50] [--minimo 20] [--referencia 180] [--tramos fichero.json]
       [--bateria 72] [--carga-max 150] [--marca M] [--modelo M] [--version V] [--coche "nombre"]
       [--redes "Iberdrola,Repsol"] [--tarjetas "id1,id2" [--solo-tarjetas]] [--prioridad ${PRIORIDADES.join("|")}]
       [--potencia-min ${POTENCIAS_MIN.join("|")}] [--tomas-min ${TOMAS_MIN.join("|")}]
       [--margen ${MARGENES.join("|")}] [--exigente] [--planificar]
Las horas son de Madrid. Sin --vuelta, solo ida. --por (hasta 2 veces): puntos intermedios de la ida, en ese orden;
la vuelta va de destino a origen sin pasar por ellos.
--soc-vuelta N (%, de 0 a 100; solo con --vuelta): «Salgo de vuelta con N %». Sin él, la vuelta sale con la batería que deja la ida. Con él, la vuelta sale con ese %
(has cargado en el destino por tu cuenta: hotel, casa de un familiar) en los dos escenarios y en el plan; no se ofrece carga rápida en el destino, y la energía y el coste de esa carga no se cuentan.
Velocidad: --velocidad N (%, de 50 a 150; por defecto 100) es un porcentaje del límite de cada tramo: 100 = al límite, respetando todas las señales; 90 = un 10 % por debajo; 110 = un 10 % por encima.
En ciudad no cambia: la velocidad habitual de cada calle, sin pasar del límite. --maxima N (km/h, de 30 a 200; por defecto sin tope): velocidad que no se supera aunque el límite lo permita.
--minimo N (%): batería mínima al llegar al destino (por defecto ${MINIMO_DEFECTO}). En el camino, la batería nunca baja del margen de seguridad (--margen ${MARGENES.join("|")}, por defecto ${MARGEN_DEFECTO} %).
Tu coche (lo mismo que la ficha «Mi coche» de la página; sin estos flags, el Toyota C-HR+): --bateria N (kWh disponibles, el 100 %; por defecto 72, de ${LIMITES.bateriaKwh[0]} a ${LIMITES.bateriaKwh[1]}),
--referencia N (consumo de referencia en Wh/km: a 110 km/h constantes, en llano, a 23 °C y sin viento; por defecto ${consumoRefMotor(P_DEFECTO)} = el del C-HR+; de ${LIMITES.consumoRef[0]} a ${LIMITES.consumoRef[1]}), --carga-max N (kW máximos de carga rápida; por defecto 150, de ${LIMITES.cargaMaxKw[0]} a ${LIMITES.cargaMaxKw[1]}:
escala la curva de carga del C-HR+; el tope de cada cargador sigue mandando) y la identidad, solo para el texto del resultado: --marca, --modelo y --version (de 1 a ${TEXTO_MAX} caracteres; el nombre sale «Marca Modelo Versión») o --coche "nombre" (texto libre).
La manera de antes, que sigue valiendo para los guiones viejos: --factor N (1 = como un C-HR+; 1,1 = un 10 % más; de ${String(FACTOR_LIMITES[0]).replace(".", ",")} a ${FACTOR_LIMITES[1]}) y --ajuste N (que multiplica el factor: uno de ${AJUSTES.map((x) => String(x).replace(".", ",")).join(", ")}; por defecto 1 = sin ajuste). Con --referencia no se pueden usar.
Siempre se imprime el plan de paradas de carga de cada trayecto (con el tiempo previsto, o el exigente con --exigente); --planificar se acepta y no cambia nada.
--redes "Iberdrola,Repsol": solo se usan cargadores de esas redes (el nombre como sale de la lista de redes de los datos; sin --redes, todas). --tarjetas "id1,id2": las tarjetas o apps de carga que tienes (los ids de datos/tarjetas.json);
cada parada dice con cuál se paga y a qué precio. Con ellas, el plan prefiere los cargadores donde valen sin añadir paradas (cada parada sin tarjeta puede alargar el viaje hasta 10 min); con --solo-tarjetas, solo se usan cargadores donde vale alguna.
--potencia-min ${POTENCIAS_MIN.join("|")} (kW, por defecto ${POTENCIA_MIN_KW}): solo se proponen cargadores de al menos esa potencia. --tomas-min ${TOMAS_MIN.join("|")} (por defecto ${TOMAS_MIN_DEFECTO}):
solo se proponen sitios con al menos esos cargadores de carga rápida (sin dato, un sitio cuenta 1; 1 = sin filtro).
--prioridad ${PRIORIDADES.join("|")} (por defecto ${PRIORIDAD_DEFECTO}): «tiempo» = el plan que llega antes; «paradas» = el menor número de paradas y, entre esos, el más rápido. Siempre se imprime también lo que daría la otra.
(--paradas rapido|equilibrado|minimas, de antes, se acepta y se convierte: rapido y equilibrado = tiempo, minimas = paradas.)
--margen ${MARGENES.join("|")} (%, por defecto ${MARGEN_DEFECTO}): la batería no baja de él en ningún punto del viaje. --exigente: planifica con el tiempo exigente (5 °C menos y 10 km/h más de viento de cara).
Los cargadores son la lista revisada (datos/cargadores.json) y el censo oficial de toda España (datos/censo.json: «sin revisar» y con precio aproximado «≈»;
se regenera con node tools/censo.mjs).`;

const CLAVES = new Set(["origen", "destino", "por", "salida", "vuelta", "soc", "soc-vuelta", "velocidad", "maxima", "modo", "crucero", "ocupantes", "equipaje", "minimo", "referencia", "factor", "ajuste", "bateria", "carga-max", "coche", "marca", "modelo", "version", "tramos", "planificar", "pago", "redes", "tarjetas", "solo-tarjetas", "prioridad", "potencia-min", "tomas-min", "paradas", "margen", "exigente", "ayuda"]);

// --modo y --crucero (los modos de conducción de antes) se retiraron: se reconocen solo para decir qué usar ahora (una línea)
const FLAGS_VELOCIDAD_RETIRADOS = ["modo", "crucero"];
// --pago (la forma de pago, «Dónde cargas») se retiró con el Plan 03: se reconoce solo para decir qué usar ahora
const MENSAJE_PAGO_RETIRADO = "--pago ya no existe: elige las redes con --redes \"Iberdrola,Repsol\" y las tarjetas que tienes con --tarjetas \"id1,id2\" (y --solo-tarjetas).";
const errorFlagRetirado = (flag) => `--${flag} ya no existe: usa --velocidad N (% del límite de cada tramo; 100 = al límite) y --maxima N (km/h); por ejemplo, --crucero 110 equivale a --velocidad 100 --maxima 110.`;

export function leerArgumentos(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+(?:-[a-z]+)?)$/.exec(argv[i]);
    if (!m || !CLAVES.has(m[1])) throw new Error(`Opción desconocida: ${argv[i]}`);
    if (FLAGS_VELOCIDAD_RETIRADOS.includes(m[1])) throw new Error(errorFlagRetirado(m[1]));
    if (m[1] === "pago") throw new Error(MENSAJE_PAGO_RETIRADO);
    if (m[1] === "ayuda") { a.ayuda = true; continue; }
    if (m[1] === "planificar") { a.planificar = true; continue; }
    if (m[1] === "exigente") { a.exigente = true; continue; }
    if (m[1] === "solo-tarjetas") { a["solo-tarjetas"] = true; continue; }
    if (i + 1 >= argv.length) throw new Error(`Falta el valor de --${m[1]}`);
    if (m[1] === "por") {
      a.por ??= [];
      if (a.por.length >= MAX_POR) throw new Error(`--por: como mucho ${MAX_POR} puntos intermedios`);
      a.por.push(argv[++i]);
      continue;
    }
    a[m[1]] = argv[++i];
  }
  return a;
}

const nu = (txt, nombre) => {
  const x = Number(String(txt).replace(",", "."));
  if (!Number.isFinite(x)) throw new Error(`--${nombre}: «${txt}» no es un número`);
  return x;
};

/**
 * El `factorConsumo` que usa el cálculo, de los argumentos. Con --referencia N (Wh/km, de LIMITES.consumoRef): N ÷ consumoRefMotor(P). La manera de antes (--factor, de FACTOR_LIMITES, y
 * --ajuste) sigue valiendo para los guiones viejos; con --referencia es un error mezclarlas. Sin ninguno, 1 (el C-HR+).
 */
export function factorDeArgumentos(a, P = P_DEFECTO) {
  if (a.referencia !== undefined) {
    if (a.factor !== undefined || a.ajuste !== undefined) throw new Error("--referencia no se puede usar junto con --factor ni con --ajuste: elige una sola manera de dar el consumo");
    const n = nu(a.referencia, "referencia");
    const [min, max] = LIMITES.consumoRef;
    if (n < min || n > max) throw new Error(`--referencia: Consumo de referencia: tiene que estar entre ${min} y ${max} Wh/km.`);
    return factorDeReferencia(n, P);
  }
  const factor = nu(a.factor ?? 1, "factor");
  if (factor < FACTOR_LIMITES[0] || factor > FACTOR_LIMITES[1]) throw new Error(`--factor: Factor de consumo: tiene que estar entre ${String(FACTOR_LIMITES[0]).replace(".", ",")} y ${FACTOR_LIMITES[1]}.`);
  const ajuste = ajusteDeArgumentos(a);
  return ajuste === AJUSTE_DEFECTO ? factor : factorUsado({ factor, ajuste });
}

/** El ajuste por la experiencia de los argumentos (--ajuste): uno de la lista ×0,75 a ×1,25 en saltos de 0,05; sin el flag, ×1. */
export function ajusteDeArgumentos(a) {
  if (a.ajuste === undefined) return AJUSTE_DEFECTO;
  const x = nu(a.ajuste, "ajuste");
  const v = ajusteValido(x);
  if (v === null) throw new Error(`--ajuste: «${a.ajuste}» no es uno de ${AJUSTES.map((y) => String(y).replace(".", ",")).join(", ")}`);
  return v;
}

export function lugar(txt, porDefecto, nombre) {
  const [lat, lon, ...resto] = String(txt).split(",");
  const p = { lat: Number(lat), lon: Number(lon), nombre: resto.join(",").trim() || porDefecto };
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) throw new Error(`--${nombre}: usa «lat,lon» (p. ej. 43.263,-2.935)`);
  return p;
}

const sn = (s) => s.replaceAll(NB, " ");

function volcarTramos(ruta, obtenido, evaluacion, masaKg) {
  const salida = {
    entrada: obtenido.entrada, masaKg,
    trayectos: evaluacion.trayectos.map((r, i) => {
      const c = r.sim.previsto;
      return {
        id: r.id, salidaMs: r.salidaMs, km: r.km, meteoFuente: r.meteo.fuente,
        tramos: obtenido.trayectos[i].ruta.tramos.map((tr, j) => ({
          ...tr,
          meteo: { T: c.filas[j].T, vientoKmh: c.filas[j].viento, vientoDesde: c.filas[j].vientoDesde, lluvia: c.filas[j].lluvia },
          vKmh: c.filas[j].v, eKwh: c.filas[j].e, socInicio: c.socNodo[j], socFin: c.socNodo[j + 1],
        })),
      };
    }),
  };
  writeFileSync(ruta, JSON.stringify(salida, null, 1));
}

/**
 * Velocidad de los argumentos: --velocidad N (% del límite de cada tramo, de 50 a 150; sin él, 100) y --maxima N (km/h, de 30 a 200; sin él, sin tope).
 * Los flags de antes, --modo y --crucero, ya no existen: `leerArgumentos` da un error que dice qué usar ahora (y esta función, si le llegan a mano).
 * → { velocidadRelativa, velocidadMaxima } (null si no hay tope), listo para la entrada de calcularViaje.
 */
export function velocidadDeArgumentos(a) {
  for (const viejo of FLAGS_VELOCIDAD_RETIRADOS) if (a[viejo] !== undefined) throw new Error(errorFlagRetirado(viejo));
  const rango = (txt, nombre, [min, max]) => {
    const x = nu(txt, nombre);
    if (x < min || x > max) throw new Error(`--${nombre}: pon un número entre ${min} y ${max}`);
    return x;
  };
  return {
    velocidadRelativa: a.velocidad === undefined ? RELATIVA_DEFECTO : rango(a.velocidad, "velocidad", LIMITES_RELATIVA),
    velocidadMaxima: a.maxima === undefined ? null : rango(a.maxima, "maxima", LIMITES_MAXIMA),
  };
}

/**
 * Identidad del coche de los argumentos: --marca, --modelo y --version (cada una, de 1 a TEXTO_MAX caracteres; la que falte entre las dos primeras
 * es la del C-HR+, y sin --version no hay versión). --coche es un nombre de texto libre y manda sobre las tres. Sin ninguno, null.
 * → { marca, modelo, version, nombre } o null.
 */
export function identidadDeArgumentos(a, d) {
  const dadas = ["marca", "modelo", "version"].filter((k) => a[k] !== undefined);
  const errores = dadas.map((k) => [k, errorIdentidad(k, a[k])]).filter(([, e]) => e);
  if (errores.length) throw new Error(errores.map(([k, e]) => `--${k}: ${e}`).join("\n"));
  if (a.coche === undefined && !dadas.length) return null;
  const c = { marca: a.marca === undefined ? d.marca : limpiarTexto(a.marca), modelo: a.modelo === undefined ? d.modelo : limpiarTexto(a.modelo), version: a.version !== undefined ? limpiarTexto(a.version) : dadas.length ? "" : d.version };
  return { ...c, nombre: a.coche !== undefined ? limpiarTexto(a.coche) || nombreCoche(c) : nombreCoche(c) };
}

/**
 * La ficha «Mi coche» de los argumentos (--bateria, --referencia (o la manera de antes, --factor y --ajuste), --carga-max y la identidad: --marca, --modelo, --version o --coche), validada como
 * en la página: un valor fuera de rango es un error. Sin flags es el C-HR+ por defecto.
 * → { marca, modelo, version, nombre, bateriaKwh, consumoRef, cargaMaxKw }.
 */
export function cocheDeArgumentos(a, P) {
  const d = cocheDefecto(P);
  const num = (clave, flag, defecto) => (a[clave] === undefined ? defecto : nu(a[clave], flag));
  const { valores, errores } = validarNumeros({
    bateriaKwh: num("bateria", "bateria", d.bateriaKwh),
    consumoRef: a.referencia !== undefined ? nu(a.referencia, "referencia") : Math.round(factorDeArgumentos(a, P) * consumoRefMotor(P)),
    cargaMaxKw: num("carga-max", "carga-max", d.cargaMaxKw),
  });
  if (errores.length) {
    const flag = { bateria: "--bateria", consumo: "--referencia", carga: "--carga-max" };
    throw new Error(errores.map((e) => `${flag[e.campo]}: ${e.texto}`).join("\n"));
  }
  const ident = identidadDeArgumentos(a, d);
  return { ...d, ...(ident ? { ...ident, anio: null, id: null } : {}), ...valores };
}

/** «Salgo de vuelta con» (--soc-vuelta, % de 0 a 100) de los argumentos: null si no se da; sin --vuelta es un error. */
export function socVueltaDeArgumentos(a) {
  if (a["soc-vuelta"] === undefined) return null;
  if (!a.vuelta) throw new Error("--soc-vuelta solo vale con --vuelta");
  const x = nu(a["soc-vuelta"], "soc-vuelta");
  if (x < 0 || x > 100) throw new Error(`--soc-vuelta: «${a["soc-vuelta"]}» no está entre 0 y 100`);
  return x;
}

// Un valor de lista cerrada (--potencia-min, --tomas-min): número de `opciones`; sin el flag, `defecto`
function opcionDeArgumentos(a, clave, opciones, defecto) {
  if (a[clave] === undefined) return defecto;
  const x = nu(a[clave], clave);
  if (!opciones.includes(x)) throw new Error(`--${clave}: «${a[clave]}» no es ninguno de ${opciones.join(", ")}`);
  return x;
}

/** Potencia mínima del cargador de los argumentos (--potencia-min, kW; por defecto POTENCIA_MIN_KW). */
export const potenciaMinDeArgumentos = (a) => opcionDeArgumentos(a, "potencia-min", POTENCIAS_MIN, POTENCIA_MIN_KW);

/** Cargadores en el sitio de los argumentos (--tomas-min; por defecto TOMAS_MIN_DEFECTO). */
export const tomasMinDeArgumentos = (a) => opcionDeArgumentos(a, "tomas-min", TOMAS_MIN, TOMAS_MIN_DEFECTO);

/**
 * Prioridad de los argumentos: --prioridad tiempo|paradas (por defecto PRIORIDAD_DEFECTO). Lo de antes, --paradas rapido|equilibrado|minimas, se acepta y se convierte (rapido y equilibrado → tiempo; minimas → paradas);
 * con las dos a la vez y distintas es un error.
 */
export function prioridadDeArgumentos(a) {
  const dePrioridad = a.prioridad === undefined ? null : String(a.prioridad).toLowerCase();
  if (dePrioridad !== null && !PRIORIDADES.includes(dePrioridad)) throw new Error(`--prioridad: «${a.prioridad}» no es ninguna de ${PRIORIDADES.join(", ")}`);
  let deParadas = null;
  if (a.paradas !== undefined) {
    const x = String(a.paradas).toLowerCase();
    deParadas = PRIORIDADES.includes(x) ? x : prioridadDeNivel(x);
    if (deParadas === null) throw new Error(`--paradas: «${a.paradas}» no es ninguno de rapido, equilibrado, minimas (de antes; usa --prioridad ${PRIORIDADES.join("|")})`);
  }
  if (dePrioridad !== null && deParadas !== null && dePrioridad !== deParadas) throw new Error(`--prioridad ${dePrioridad} y --paradas ${a.paradas} se contradicen: usa solo --prioridad`);
  return dePrioridad ?? deParadas ?? PRIORIDAD_DEFECTO;
}

const lista = (txt) => String(txt ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const clave = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Las redes de --redes tal como se escribieron (sin comprobar contra los datos; eso lo hace `canonizarAjustes`); [] sin el flag (todas las redes). */
export const redesDeArgumentos = (a) => (a.redes === undefined ? [] : [...new Set(lista(a.redes))]);

/** Los ids de --tarjetas tal como se escribieron; [] sin el flag. */
export const tarjetasDeArgumentos = (a) => (a.tarjetas === undefined ? [] : [...new Set(lista(a.tarjetas))]);

/** Uso de las tarjetas: --solo-tarjetas = "solo" (solo cargadores donde vale alguna); sin él, "flexible". Sin --tarjetas, --solo-tarjetas es un error. */
export function modoTarjetasDeArgumentos(a) {
  if (!a["solo-tarjetas"]) return "flexible";
  if (!tarjetasDeArgumentos(a).length) throw new Error("--solo-tarjetas solo vale con --tarjetas");
  return "solo";
}

/**
 * Lleva `--redes` y `--tarjetas` a los nombres e ids de los datos (sin mirar mayúsculas ni tildes) y lanza un error que dice cuáles valen si alguno no existe. Devuelve unos ajustes nuevos; no toca los que recibe.
 * `datosCarga` = lo que da `cargarDatosCarga` (`obtenido.datosCarga`); sin datos de carga no se comprueba nada.
 */
export function canonizarAjustes(ajustes, datosCarga) {
  if (!datosCarga) return ajustes;
  const redes = redesDeDatos(datosCarga).map((r) => r.nombre);
  const porClave = new Map(redes.map((n) => [clave(n), n]));
  const malas = ajustes.general.redesPreferidas.filter((n) => !porClave.has(clave(n)));
  if (malas.length) throw new Error(`--redes: «${malas.join("», «")}» no ${malas.length === 1 ? "es ninguna" : "son ninguna"} de las redes de los datos. Las ${MAX_REDES_PREFERIDAS} mayores: ${redes.slice(0, MAX_REDES_PREFERIDAS).join(", ")} (hay ${redes.length} en total).`);
  const tarjetas = datosCarga.tarjetas ?? [];
  const porId = new Map(tarjetas.map((t) => [clave(t.id), t.id]));
  const malasT = ajustes.general.tarjetas.filter((n) => !porId.has(clave(n)));
  if (malasT.length) throw new Error(`--tarjetas: «${malasT.join("», «")}» no ${malasT.length === 1 ? "es ningún" : "son ningún"} id de datos/tarjetas.json${tarjetas.length ? ` (${tarjetas.map((t) => t.id).join(", ")})` : " (no hay tarjetas en los datos)"}.`);
  return { ...ajustes, general: { ...ajustes.general, redesPreferidas: ajustes.general.redesPreferidas.map((n) => porClave.get(clave(n))), tarjetas: ajustes.general.tarjetas.map((n) => porId.get(clave(n))) } };
}

/** Margen de seguridad de los argumentos (--margen: 10, 15 o 20 %; por defecto MARGEN_DEFECTO). */
export function margenDeArgumentos(a) {
  if (a.margen === undefined) return MARGEN_DEFECTO;
  const x = nu(a.margen, "margen");
  if (!MARGENES.includes(x)) throw new Error(`--margen: «${a.margen}» no es ninguno de ${MARGENES.join(", ")}`);
  return x;
}

/** El nombre del coche de los argumentos (--coche, o «Marca Modelo Versión» de --marca/--modelo/--version) para el texto del resultado; null si no hay. */
function nombreDeArgumentos(a) {
  if (a.coche === undefined && a.marca === undefined && a.modelo === undefined && a.version === undefined) return null;
  return identidadDeArgumentos(a, { marca: "Toyota", modelo: "C-HR+" })?.nombre ?? null;
}

/** De los argumentos ya leídos a la entrada de calcularViaje (sin red). */
export function entradaDeArgumentos(a, P = P_DEFECTO) {
  const factorConsumo = factorDeArgumentos(a, P);
  return {
    origen: lugar(a.origen, "Origen", "origen"),
    destino: lugar(a.destino, "Destino", "destino"),
    por: (a.por ?? []).map((t, i) => lugar(t, `Punto intermedio ${i + 1}`, "por")),
    idaYVuelta: Boolean(a.vuelta),
    salidaMs: instanteMadrid(a.salida),
    vueltaMs: a.vuelta ? instanteMadrid(a.vuelta) : null,
    soc0: nu(a.soc ?? 95, "soc"),
    socVuelta: socVueltaDeArgumentos(a),
    ...velocidadDeArgumentos(a),
    ocupantes: nu(a.ocupantes ?? 0, "ocupantes"),
    equipajeKg: nu(a.equipaje ?? 50, "equipaje"),
    minimo: nu(a.minimo ?? MINIMO_DEFECTO, "minimo"),
    // --referencia N ÷ el consumo de referencia del motor (o la manera de antes: --factor × --ajuste); `consumoRef` solo sirve para la línea «Coche: …» del resultado
    factorConsumo,
    consumoRef: a.referencia !== undefined ? nu(a.referencia, "referencia") : Math.round(factorConsumo * consumoRefMotor(P)),
    coche: nombreDeArgumentos(a),
  };
}

/**
 * Los ajustes (`ajustes.js`) de los argumentos: la configuración general (coche, margen, `--redes` como redes preferidas, `--tarjetas`), los valores del viaje (`--potencia-min`, `--tomas-min`, `--prioridad`, `--solo-tarjetas`
 * y lo de siempre) y, con --exigente, `soloEsteViaje: { exigente: true }`. Los nombres de red y los ids de tarjeta van como se escribieron: `canonizarAjustes` los comprueba contra los datos.
 */
export function ajustesDeArgumentos(a, P0 = P_DEFECTO) {
  const coche = cocheDeArgumentos(a, P0);
  const P = aplicarCoche(P0, coche);
  const entrada = entradaDeArgumentos(a, P0);
  return {
    entrada,
    ajustes: {
      general: {
        coche: { P, factorConsumo: entrada.factorConsumo, cargaMaxKw: coche.cargaMaxKw, consumoRef: entrada.consumoRef, nombre: entrada.coche },
        margen: margenDeArgumentos(a), redesPreferidas: redesDeArgumentos(a), tarjetas: tarjetasDeArgumentos(a),
      },
      viaje: {
        soc0: entrada.soc0, salidaMs: entrada.salidaMs, vueltaMs: entrada.vueltaMs, velocidadRelativa: entrada.velocidadRelativa, velocidadMaxima: entrada.velocidadMaxima,
        minimo: entrada.minimo, socVuelta: entrada.socVuelta, ocupantes: entrada.ocupantes, equipajeKg: entrada.equipajeKg,
        potenciaMin: potenciaMinDeArgumentos(a), tomasMin: tomasMinDeArgumentos(a), prioridad: prioridadDeArgumentos(a), modoTarjetas: modoTarjetasDeArgumentos(a), redesAnadidas: [], redesQuitadas: [],
      },
      soloEsteViaje: a.exigente ? { exigente: true } : {},
    },
  };
}

// Los parches de las sugerencias, como flags de esta línea de órdenes
const FLAG_DE_PARCHE = {
  redesAnadidas: () => "sin --redes", redesQuitadas: () => "sin --redes", modoTarjetas: (v) => (v === "solo" ? "--solo-tarjetas" : "sin --solo-tarjetas"), prioridad: (v) => `--prioridad ${v}`,
  potenciaMin: (v) => `--potencia-min ${v}`, tomasMin: (v) => `--tomas-min ${v}`, margen: (v) => `--margen ${v}`,
  minimo: (v) => `--minimo ${v}`, exigente: () => "sin --exigente", velocidadRelativa: (v) => `--velocidad ${v}`,
};
const flagsDe = (parche) => [...new Set(Object.entries(parche).map(([k, v]) => FLAG_DE_PARCHE[k]?.(v) ?? `${k}=${v}`))].join(" ");

/** Por qué no hay plan, en una frase (el motor da la causa comprobable; el km solo si lo justifica). */
function causaSinPlan(d, r) {
  switch (d.causa) {
    case "bajo_margen_al_salir": return `Sales con ${pctAbajo(d.socSalidaPct)}, por debajo de tu margen del ${d.margen}${NB}%.`;
    case "datos": return "No se pudo cargar el censo oficial de cargadores y con la lista revisada sola no hay plan: vuelve a intentarlo.";
    case "filtro_sin_cargadores": return "Con lo que has pedido no hay ningún cargador en la ruta (redes, solo con tus tarjetas, potencia mínima o cargadores en el sitio).";
    default:
      if (d.dependeDeIda) return "La vuelta sale de donde acaba la ida: sin plan para la ida, no se puede planificar la vuelta.";
      if (d.detalle === "ida_no_alcanza") return "La ida no puede llegar con la batería que la vuelta necesita para cargar en el destino.";
      if (d.detalle === "destino_sin_cargadores") return "No hay cargadores rápidos cerca del destino para cargar antes de volver.";
      if (d.detalle === "ruta_sin_cargadores") return "No hay cargadores rápidos en esta ruta.";
      return `Con los cargadores conocidos no se puede hacer este trayecto${d.km !== undefined ? `: pasado el km ${numero(d.km)}${d.kmSiguiente !== undefined ? ` el siguiente cargador (km ${numero(d.kmSiguiente)}) no se alcanza` : " no se alcanza ningún cargador más"}` : ""}.`;
  }
}

/** El plan de un `Resultado` con la forma que esperan `textoParada` y `textoTotales` de vista.js (que no cambian). */
const planDe = (r) => ({ paradas: r.paradas, euros: r.coste.euros, minutosTotal: r.tiempos.totalMin, minutosCargar: r.tiempos.cargarMin, llegadaMs: r.tiempos.llegadaMs, salidaMs: r.tiempos.salidaMs });

/** Lo que pasa sin parar en un escenario, sin porcentajes negativos: «12 %» si llega; si no, «no llega» y, si baja del margen en ruta, el km donde pasa. */
function sinParar(r, escenario) {
  if (r.sinParar[escenario].llega) return sn(pctAbajo(r.sim[escenario].socFin));
  const kmCruce = cruceSoc(r.sim[escenario], r.margen);
  return sn(kmCruce === null ? "no llega" : `no llega (baja del ${r.margen}${NB}% en el km ${numero(kmCruce)})`);
}

/** La línea de los ajustes con los que se ha calculado (el único sitio donde se dice con qué tiempo se calcula). */
export const cabeceraAjustes = (ef) => sn(`Margen de seguridad: ${ef.margen}${NB}% · Redes: ${ef.redes.length ? ef.redes.join(", ") : "todas"} · Prioridad: ${ef.prioridad === "paradas" ? "menos paradas" : "menos tiempo"}`
  + `${ef.tarjetas.length ? ` · Tarjetas: ${ef.tarjetas.join(", ")} (${ef.modoTarjetas === "solo" ? "solo con ellas" : "con flexibilidad"})` : ""} · Calculado con el tiempo ${ef.exigente ? "exigente" : "previsto"}.`);

const precioTexto = (x) => `${x.toFixed(2).replace(".", ",")}${NB}€/kWh`;

/** «Con menos paradas: 2 en vez de 3, llegas 12 min más tarde.» (o «Con menos tiempo: 3 paradas en vez de 2, llegas 12 min antes.»); null si el plan es a la vez el más rápido y el de menos paradas. */
export function lineaOtraPrioridad(r) {
  const o = r.otraPrioridad;
  if (!o) return null;
  const n = r.paradas.length;
  const min = Math.round(Math.abs(o.difMinutos));
  const cuando = min === 0 ? "llegas a la misma hora" : `llegas ${min} min ${o.difMinutos > 0 ? "más tarde" : "antes"}`;
  const paradas = (k) => `${k} ${k === 1 ? "parada" : "paradas"}`;
  return o.prioridad === "paradas" ? `Con menos paradas: ${o.paradas} en vez de ${n}, ${cuando}.` : `Con menos tiempo: ${paradas(o.paradas)} en vez de ${n}, ${cuando}.`;
}

/** Con qué se paga una parada y a qué precio: «Pago con Tarjeta X: 0,40 €/kWh» o «Pago directo: ≈ 0,61 €/kWh». */
export const lineaPago = (p) => (p.pago.tarjeta !== null && !p.pago.aprox && p.pago.precioDeTarjeta !== false ? `Pago con ${p.pago.nombre}: ${precioTexto(p.pago.precioKwh)}` : `Pago ${p.pago.tarjeta !== null ? `con ${p.pago.nombre} (precio sin confirmar)` : "directo"}: ≈ ${precioTexto(p.pago.precioKwh)}`);

/** «Detalle sin paradas (previsto | exigente): ida 12 % | no llega (baja del 10 % en el km 150)»: lo que pasaría sin parar, por trayecto. */
export const detalleSinParar = (resultados) => `Detalle sin paradas (previsto | exigente): ${resultados.map((r) => `${r.id} ${sinParar(r, "previsto")} | ${sinParar(r, "exigente")}`).join(" · ")}`;

/** Imprime un `Resultado` de `evaluarViaje`: el estado, las paradas, la llegada y, sin plan, la causa y lo que se ha probado. */
export function imprimirResultado(r) {
  const titulo = tituloTrayecto(r);
  const sinParar = r.sinParar[r.escenario];
  console.log(`\n${sn(titulo)}`);
  const etiquetas = {
    sin_parar: "SIN PARAR", justo: "SIN PARAR (JUSTO)", sin_plan: "SIN PLAN", fallo_datos: "NO SE PUDIERON CARGAR LOS CARGADORES",
    con_paradas: `${r.carga === "recomendada" ? "CARGA RECOMENDADA" : "CARGA NECESARIA"} · ${r.paradas.length} ${r.paradas.length === 1 ? "parada" : "paradas"}`,
  };
  console.log(`  ${sn(textoKm(r.km))} · ${etiquetas[r.estado]}${r.escenario === "exigente" ? " (tiempo exigente)" : ""}`);
  if (r.estado === "con_paradas") {
    console.log(`  ${sn(textoTotales(planDe(r)))}`);
    console.log(`  Sales a las ${hora(r.salidaMs)} con el ${sn(pctAbajo(r.bateria.salidaPct))}`);
    r.paradas.forEach((p, i) => {
      console.log(`  ${i + 1}. ${sn(textoParada(p, r.km, { salidaMs: r.salidaMs }).texto)}${p.manual ? " · elegida por ti" : ""}`);
      console.log(`     ${sn(lineaPago(p))}`);
      const planB = textoPlanB(p.planB, { filtros: p.planBFiltros });
      if (planB) console.log(`     ${sn(planB.texto)}`);
    });
    console.log(`  Llegas a las ${hora(r.tiempos.llegadaMs)} con ${sn(pctAbajo(r.bateria.finalPct))}`);
    console.log(`  ${lineaOtraPrioridad(r) ?? "Es a la vez el más rápido y el de menos paradas."}`);
    if (r.resumenTarjetas) console.log(`  Con tarjeta: ${r.resumenTarjetas.conTarjeta} de ${r.paradas.length} paradas${r.resumenTarjetas.ahorroEuros > 0 ? ` · ahorras ≈ ${sn(euros(r.resumenTarjetas.ahorroEuros))} frente al precio directo` : ""}.`);
    if (r.objetivoLlegadaPct !== null) console.log(`  (la ida llega con ${sn(pctAbajo(r.bateria.finalPct))} para que la vuelta pueda cargar en el destino sin bajar del margen)`);
  } else if (r.estado === "sin_parar" || r.estado === "justo") {
    console.log(`  Llegas sin parar, con ${sn(pctAbajo(sinParar.finalPct))}`);
    if (r.estado === "justo") console.log("  Con tiempo exigente te quedarías corto.");
  } else if (r.estado === "sin_plan") {
    console.log(`  ${sn(causaSinPlan(r.diagnostico, r))}`);
    for (const x of r.diagnostico.sugerencias) {
      console.log(`  - Prueba: ${x.etiqueta} (${flagsDe(x.ajustes)}): ${x.resumen.paradas} ${x.resumen.paradas === 1 ? "parada" : "paradas"}, viaje ${sn(duracion(x.resumen.totalMin / 60))}, llegas con ${sn(pctAbajo(x.resumen.finalPct))}`);
    }
  } else if (r.estado === "fallo_datos") {
    console.log(`  ${r.error.mensaje}`);
  }
  for (const f of r.fijadas.descartadas) console.log(`  ! La parada elegida «${f.nombre}» se ha descartado (${f.motivo})`);
  for (const av of r.avisos) console.log(`  ! ${sn(av)}`);
}

async function principal() {
  const a = leerArgumentos(process.argv.slice(2));
  if (a.ayuda) { console.log(AYUDA); return 0; }
  for (const k of ["origen", "destino", "salida"]) if (!a[k]) throw new Error(`Falta --${k}\n${AYUDA}`);

  const { entrada, ajustes: ajustesCrudos } = ajustesDeArgumentos(a);
  const P = ajustesCrudos.general.coche.P;
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  const leerJson = async (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));

  // --redes y --tarjetas se comprueban contra los datos ANTES de pedir ruta y meteo: un nombre mal escrito no cuesta ninguna petición. Los datos de carga se leen una vez y se pasan a `obtenerViaje`.
  let datosCarga;
  try { datosCarga = await cargarDatosCarga(leerJson); } catch { datosCarga = undefined; /* sin datos de carga: lo dirá `obtenerViaje` como siempre */ }
  const ajustes = canonizarAjustes(ajustesCrudos, datosCarga);
  const obtenido = await obtenerViaje(entrada, { cache: null, leerJson, alProgreso: (p) => console.error(`· ${p.texto}`), ...(datosCarga ? { datosCarga } : {}) });
  const ev = evaluarViaje(obtenido, ajustes);
  const ef = ev.ajustes;

  console.log(sn(lineaPeso(masa(P, ef.ocupantes, ef.equipajeKg), P.peso_ocupante)));
  console.log(sn(`${textoVelocidad({ velocidadRelativa: ef.velocidadRelativa, velocidadMaxima: ef.velocidadMaxima })}.`));
  const lineaCoche = textoCoche({ coche: entrada.coche, factorConsumo: entrada.factorConsumo, consumoRef: entrada.consumoRef });
  if (lineaCoche) console.log(sn(lineaCoche));
  console.log(cabeceraAjustes(ef));
  for (const r of ev.trayectos) imprimirResultado(r);
  for (const av of ev.avisos) console.log(`\n! ${sn(av)}`);

  const paradas = ev.trayectos.flatMap((r) => r.paradas);
  if (paradas.length) {
    if (paradas.some((p) => p.cargador.sinRevisar === true)) console.log(NOTA_CENSO);
    if (paradas.some((p) => p.pago.aprox)) console.log(NOTA_DIRECTO);
    const variable = notaPrecioVariable(paradas);
    if (variable) console.log(variable);
  }
  if (ev.parcial) console.log(AVISO_SIN_CENSO);
  console.log(`\n${detalleSinParar(ev.trayectos)}`);

  if (a.tramos) {
    volcarTramos(a.tramos, obtenido, ev, masa(P, ef.ocupantes, ef.equipajeKg));
    console.error(`Tramos y meteo por tramo volcados en ${a.tramos}`);
  }
  return 0;
}

// Solo se ejecuta cuando se lanza el fichero, no cuando las pruebas lo importan
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().then((c) => { process.exitCode = c; }, (e) => {
    console.error(`Error${e.servicio ? ` (${e.servicio})` : ""}: ${e.mensaje ?? e.message}`);
    process.exitCode = 1;
  });
}
