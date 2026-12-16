#!/usr/bin/env node
// Línea de órdenes de ViajarEV: el mismo cálculo que la página, en Node ≥ 24.
//
//   node cli/calcular.mjs --origen "43.263,-2.935" --destino "42.340,-3.704" --salida "2026-12-01 08:00"
//        [--por "lat,lon[,nombre]"]... [--vuelta "2026-12-01 17:00" [--soc-vuelta 80]] [--soc 95] [--velocidad 100] [--maxima 110]
//        [--ocupantes 0] [--equipaje 50] [--minimo 0] [--referencia 180] [--bateria 72] [--carga-max 150] [--marca M] [--modelo M] [--version V] [--coche "nombre"] [--tramos fichero.json]
//        [--planificar [--pago directo|toyota_go|toyota_active|toyota_activeplus|zunder_app|tesla_app] [--potencia-min 50|100|150|200|300] [--tomas-min 1|2|4|8] [--paradas rapido|equilibrado|minimas]]
//
// Imprime el resumen de cada trayecto. Con --tramos vuelca los tramos y la meteo usada en cada uno
// (para compararlos con el prototipo de Python). Las horas son de Madrid. Un punto puede llevar un nombre
// detrás de las coordenadas: "43.263,-2.935,Bilbao". --por (hasta 2 veces) añade puntos intermedios: solo afectan a la ida,
// en el orden en que se escriben.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { calcularViaje, cargarDatosCarga, planificarViaje } from "../js/calculo.js";
import { PAGOS, PAGO_DEFECTO, POTENCIAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN, TOMAS_MIN_DEFECTO, NIVELES_PARADAS, NIVEL_PARADAS_DEFECTO } from "../js/contrato.js";
import { parametros, RELATIVA_DEFECTO, LIMITES_RELATIVA, LIMITES_MAXIMA } from "../js/motor.js";
import { validarNumeros, errorIdentidad, nombreCoche, aplicarCoche, cocheDefecto, LIMITES, limpiarTexto, TEXTO_MAX, AJUSTES, AJUSTE_DEFECTO, ajusteValido, factorUsado, FACTOR_LIMITES, consumoRefMotor, factorDeReferencia } from "../js/coche.js";
import { instanteMadrid } from "../js/meteo.js";
import { MAX_POR } from "../js/ruta.js";
import {
  textosTrayecto, tablaDetalle, definicionVeredicto, notaTiempo, lineaPeso, textoVelocidad, numero, NB, NOTA_CONSUMO, textoCoche,
  tituloTrayecto, textosPlan, nombrePago, NOTA_PLAN, NOTA_CENSO, NOTA_DIRECTO, AVISO_SIN_CENSO, usaCenso, notaPrecioVariable,
} from "../js/vista.js";

// Los parámetros del C-HR+ (datos/vehiculo.json): de ellos sale el consumo de referencia del motor, que convierte --referencia en el factor del cálculo
const P_DEFECTO = parametros(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "datos", "vehiculo.json"), "utf8")));

const AYUDA = `Uso: node cli/calcular.mjs --origen "lat,lon[,nombre]" --destino "lat,lon[,nombre]" --salida "AAAA-MM-DD HH:MM"
       [--por "lat,lon[,nombre]"] [--por "lat,lon[,nombre]"] [--vuelta "AAAA-MM-DD HH:MM" [--soc-vuelta 80]] [--soc 95]
       [--velocidad 100] [--maxima 110] [--ocupantes 0] [--equipaje 50] [--minimo 0] [--referencia 180] [--tramos fichero.json]
       [--bateria 72] [--carga-max 150] [--marca M] [--modelo M] [--version V] [--coche "nombre"] [--planificar] [--pago ${PAGOS.join("|")}]
       [--potencia-min ${POTENCIAS_MIN.join("|")}] [--tomas-min ${TOMAS_MIN.join("|")}] [--paradas ${NIVELES_PARADAS.join("|")}]
Las horas son de Madrid. Sin --vuelta, solo ida. --por (hasta 2 veces): puntos intermedios de la ida, en ese orden;
la vuelta va de destino a origen sin pasar por ellos.
--soc-vuelta N (%, de 0 a 100; solo con --vuelta): «Salgo de vuelta con N %». Sin él, la vuelta sale con la batería que deja la ida. Con él, la vuelta sale con ese %
(has cargado en el destino por tu cuenta: hotel, casa de un familiar) en los dos escenarios y en el plan; no se ofrece carga rápida en el destino, y la energía y el coste de esa carga no se cuentan.
Velocidad: --velocidad N (%, de 50 a 150; por defecto 100) es un porcentaje del límite de cada tramo: 100 = al límite, respetando todas las señales; 90 = un 10 % por debajo; 110 = un 10 % por encima.
En ciudad no cambia: la velocidad habitual de cada calle, sin pasar del límite. --maxima N (km/h, de 30 a 200; por defecto sin tope): velocidad que no se supera aunque el límite lo permita.
--minimo N (%): batería mínima al llegar al destino (por defecto 0). En el camino, la batería nunca baja del 10 % (margen en ruta).
Tu coche (lo mismo que la ficha «Mi coche» de la página; sin estos flags, el Toyota C-HR+): --bateria N (kWh disponibles, el 100 %; por defecto 72, de ${LIMITES.bateriaKwh[0]} a ${LIMITES.bateriaKwh[1]}),
--referencia N (consumo de referencia en Wh/km: a 110 km/h constantes, en llano, a 23 °C y sin viento; por defecto ${consumoRefMotor(P_DEFECTO)} = el del C-HR+; de ${LIMITES.consumoRef[0]} a ${LIMITES.consumoRef[1]}), --carga-max N (kW máximos de carga rápida; por defecto 150, de ${LIMITES.cargaMaxKw[0]} a ${LIMITES.cargaMaxKw[1]}:
escala la curva de carga del C-HR+; el tope de cada cargador sigue mandando) y la identidad, solo para el texto del resultado: --marca, --modelo y --version (de 1 a ${TEXTO_MAX} caracteres; el nombre sale «Marca Modelo Versión») o --coche "nombre" (texto libre).
La manera de antes, que sigue valiendo para los guiones viejos: --factor N (1 = como un C-HR+; 1,1 = un 10 % más; de ${String(FACTOR_LIMITES[0]).replace(".", ",")} a ${FACTOR_LIMITES[1]}) y --ajuste N (que multiplica el factor: uno de ${AJUSTES.map((x) => String(x).replace(".", ",")).join(", ")}; por defecto 1 = sin ajuste). Con --referencia no se pueden usar.
--planificar: añade el plan de paradas de carga de cada trayecto (con el tiempo previsto). --pago ${PAGOS.join("|")} (por defecto ${PAGO_DEFECTO})
es cómo pagas: con cada forma solo valen los cargadores con precio para ella; solo vale con --planificar.
--potencia-min ${POTENCIAS_MIN.join("|")} (kW, por defecto ${POTENCIA_MIN_KW}): solo se proponen cargadores de al menos esa potencia. --tomas-min ${TOMAS_MIN.join("|")} (por defecto ${TOMAS_MIN_DEFECTO}):
solo se proponen sitios con al menos esos cargadores de carga rápida (sin dato, un sitio cuenta 1; 1 = sin filtro). Los dos solo valen con --planificar.
--paradas ${NIVELES_PARADAS.join("|")} (por defecto ${NIVEL_PARADAS_DEFECTO}): cuánto pesa tener menos paradas al ELEGIR entre planes (cada parada cuenta 10, 20 o 40 min); el tiempo que se imprime es siempre el real. Solo vale con --planificar.
Los cargadores son la lista revisada (datos/cargadores.json) y el censo oficial de toda España (datos/censo.json: «sin revisar» y con precio aproximado «≈»;
se regenera con node tools/censo.mjs).`;

const CLAVES = new Set(["origen", "destino", "por", "salida", "vuelta", "soc", "soc-vuelta", "velocidad", "maxima", "modo", "crucero", "ocupantes", "equipaje", "minimo", "referencia", "factor", "ajuste", "bateria", "carga-max", "coche", "marca", "modelo", "version", "tramos", "planificar", "pago", "potencia-min", "tomas-min", "paradas", "ayuda"]);

// --modo y --crucero (los modos de conducción de antes) se retiraron: se reconocen solo para decir qué usar ahora (una línea)
const FLAGS_VELOCIDAD_RETIRADOS = ["modo", "crucero"];
const errorFlagRetirado = (flag) => `--${flag} ya no existe: usa --velocidad N (% del límite de cada tramo; 100 = al límite) y --maxima N (km/h); por ejemplo, --crucero 110 equivale a --velocidad 100 --maxima 110.`;

export function leerArgumentos(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+(?:-[a-z]+)?)$/.exec(argv[i]);
    if (!m || !CLAVES.has(m[1])) throw new Error(`Opción desconocida: ${argv[i]}`);
    if (FLAGS_VELOCIDAD_RETIRADOS.includes(m[1])) throw new Error(errorFlagRetirado(m[1]));
    if (m[1] === "ayuda") { a.ayuda = true; continue; }
    if (m[1] === "planificar") { a.planificar = true; continue; }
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

function volcarTramos(ruta, viaje) {
  const salida = {
    entrada: viaje.entrada, masaKg: viaje.masaKg,
    trayectos: viaje.trayectos.map((t) => {
      const c = t.evaluacion.central;
      return {
        id: t.id, salidaMs: t.salidaMs, km: t.km, meteoFuente: t.meteoFuente,
        tramos: t.tramos.map((tr, i) => ({
          ...tr,
          meteo: { T: c.filas[i].T, vientoKmh: c.filas[i].viento, vientoDesde: c.filas[i].vientoDesde, lluvia: c.filas[i].lluvia },
          vKmh: c.filas[i].v, eKwh: c.filas[i].e, socInicio: c.socNodo[i], socFin: c.socNodo[i + 1],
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

/** Forma de pago de los argumentos (por defecto, la tarjeta Toyota Go); solo vale con --planificar. */
export function pagoDeArgumentos(a) {
  if (a.pago !== undefined && !a.planificar) throw new Error("--pago solo vale con --planificar");
  const pago = (a.pago ?? PAGO_DEFECTO).toLowerCase();
  if (!PAGOS.includes(pago)) throw new Error(`--pago: «${a.pago}» no es ninguno de ${PAGOS.join(", ")}`);
  return pago;
}

// Un valor de lista cerrada (--potencia-min, --tomas-min): número de `opciones`; sin el flag, `defecto`; solo con --planificar
function opcionDeArgumentos(a, clave, opciones, defecto) {
  if (a[clave] === undefined) return defecto;
  if (!a.planificar) throw new Error(`--${clave} solo vale con --planificar`);
  const x = nu(a[clave], clave);
  if (!opciones.includes(x)) throw new Error(`--${clave}: «${a[clave]}» no es ninguno de ${opciones.join(", ")}`);
  return x;
}

/** Potencia mínima del cargador de los argumentos (--potencia-min, kW; por defecto POTENCIA_MIN_KW); solo vale con --planificar. */
export const potenciaMinDeArgumentos = (a) => opcionDeArgumentos(a, "potencia-min", POTENCIAS_MIN, POTENCIA_MIN_KW);

/** Cargadores en el sitio de los argumentos (--tomas-min; por defecto TOMAS_MIN_DEFECTO); solo vale con --planificar. */
export const tomasMinDeArgumentos = (a) => opcionDeArgumentos(a, "tomas-min", TOMAS_MIN, TOMAS_MIN_DEFECTO);

/** Nivel de «Paradas» de los argumentos (--paradas; por defecto NIVEL_PARADAS_DEFECTO, «rapido»); solo vale con --planificar. */
export function paradasDeArgumentos(a) {
  if (a.paradas === undefined) return NIVEL_PARADAS_DEFECTO;
  if (!a.planificar) throw new Error("--paradas solo vale con --planificar");
  const nivel = String(a.paradas).toLowerCase();
  if (!NIVELES_PARADAS.includes(nivel)) throw new Error(`--paradas: «${a.paradas}» no es ninguno de ${NIVELES_PARADAS.join(", ")}`);
  return nivel;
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
    minimo: nu(a.minimo ?? 0, "minimo"),
    // --referencia N ÷ el consumo de referencia del motor (o la manera de antes: --factor × --ajuste); `consumoRef` solo sirve para la línea «Coche: …» del resultado
    factorConsumo,
    consumoRef: a.referencia !== undefined ? nu(a.referencia, "referencia") : Math.round(factorConsumo * consumoRefMotor(P)),
    coche: nombreDeArgumentos(a),
  };
}

export function imprimirPlan(viaje, estado) {
  console.log(`
Planificar la carga · Cómo pagas: ${nombrePago(estado.pago)}`);
  for (const t of viaje.trayectos) {
    const plan = estado[t.id];
    const x = textosPlan(plan, { pago: estado.pago, id: t.id, kmTotal: t.km, potenciaMin: estado.potenciaMin, tomasMin: estado.tomasMin });
    console.log(`
${sn(tituloTrayecto(t))}`);
    if (x.mensaje) console.log(`  ${sn(x.mensaje)}`);
    if (x.vacio) console.log(`  ${sn(x.vacio)}`);
    x.paradas.forEach((p, i) => console.log(`  ${i + 1}. ${sn(p.texto)}`));
    if (x.totales) console.log(`  ${sn(x.totales)}`);
  }
  console.log(`
${NOTA_PLAN}`);
  if (viaje.trayectos.some((t) => usaCenso(estado[t.id]))) console.log(NOTA_CENSO);
  if (estado.pago === "directo") console.log(NOTA_DIRECTO);   // como la página: bajo la nota del censo
  const variable = notaPrecioVariable(viaje.trayectos.flatMap((t) => estado[t.id]?.paradas ?? []));
  if (variable) console.log(variable);
  if (estado.sinCenso) console.log(AVISO_SIN_CENSO);
}

async function principal() {
  const a = leerArgumentos(process.argv.slice(2));
  if (a.ayuda) { console.log(AYUDA); return 0; }
  for (const k of ["origen", "destino", "salida"]) if (!a[k]) throw new Error(`Falta --${k}\n${AYUDA}`);

  const pago = pagoDeArgumentos(a);
  const potenciaMin = potenciaMinDeArgumentos(a);
  const tomasMin = tomasMinDeArgumentos(a);
  const menosParadas = paradasDeArgumentos(a);
  const P0 = P_DEFECTO;
  const coche = cocheDeArgumentos(a, P0);
  const P = aplicarCoche(P0, coche);
  const entrada = entradaDeArgumentos(a, P0);

  const viaje = await calcularViaje(entrada, {
    P, cache: null,
    alProgreso: (p) => console.error(`· ${p.texto}`),
  });

  const { minimo } = viaje.entrada;
  console.log(sn(lineaPeso(viaje.masaKg, P.peso_ocupante)));
  console.log(sn(`${textoVelocidad(viaje.entrada)}.`));
  const lineaCoche = textoCoche(viaje.entrada);
  if (lineaCoche) console.log(sn(lineaCoche));
  for (const t of viaje.trayectos) {
    const x = textosTrayecto(t, { minimo, socVuelta: viaje.entrada.socVuelta });
    const { central: c, adverso: ad } = t.evaluacion;
    console.log(`\n${sn(x.titulo)}`);
    console.log(`  ${sn(x.distanciaTiempo)}   ·   ${x.etiqueta.toUpperCase()}`);
    if (x.reparto) console.log(`  ${sn(x.reparto)}`);
    console.log(`  ${sn(x.principal)}`);
    if (x.secundaria) console.log(`  ${sn(x.secundaria)}`);
    if (x.hueco) console.log(`  ${sn(x.hueco)}`);
    if (x.explicacion) console.log(`  ${sn(x.explicacion)}`);
    if (x.nota) console.log(`  ${sn(x.nota)}`);
    for (const p of x.palancas) console.log(`  - ${sn(p)}`);
    console.log(`  Llegada (sin redondear): previsto ${numero(c.socFin, 1)} % · con más frío y viento desfavorable ${numero(ad.socFin, 1)} %`
      + `   (punto más bajo: ${numero(c.socMin, 1)} % · ${numero(ad.socMin, 1)} %)`);
    console.log(`  Salida: ${numero(c.socNodo[0], 1)} % · ${numero(ad.socNodo[0], 1)} %   ·   consumo ${numero(c.kwh100, 1)} · ${numero(ad.kwh100, 1)} kWh/100 km`);
    if (x.meteorologia) console.log(`  ${sn(x.meteorologia)}`);
    if (x.porQue) console.log(`  ${sn(x.porQue)}`);
    console.log(`  ${sn(x.fuente)}`);
    for (const av of x.avisos) console.log(`  ! ${av}`);
  }
  for (const av of viaje.avisos) console.log(`\n! ${av}`);

  const tabla = tablaDetalle(viaje.trayectos, { minimo });
  console.log(`\nDetalle (${tabla.columnas.join(" | ")})`);
  for (const f of tabla.filas) console.log(`  ${f.etiqueta}: ${f.celdas.map((x) => sn(x.texto)).join("  |  ")}`);
  console.log(`  (${NOTA_CONSUMO})`);
  console.log(`\n${[...definicionVeredicto(), notaTiempo(viaje.trayectos)].filter(Boolean).map(sn).join("\n")}`);

  if (a.planificar) {
    const datos = await cargarDatosCarga(async (ruta) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", ruta), "utf8")));
    imprimirPlan(viaje, planificarViaje(viaje, { ...datos, P, cargaMaxKw: coche.cargaMaxKw }, { pago, potenciaMin, tomasMin, menosParadas }));
  }

  if (a.tramos) {
    volcarTramos(a.tramos, viaje);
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
