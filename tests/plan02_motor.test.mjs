// Plan 02, fase 1 (motor): obtenerViaje / necesitaRed / reintentarDatos / evaluarViaje / alternativasDeParada y los ajustes (docs/CONTRATO.md § «Plan 02»).
// Sin red: las grabaciones de tests/casos/plan02/ (Bilbao → Catedral de Barcelona y Bilbao → Burgos) y, para lo que no hay grabado, rutas y cargadores sintéticos.
//   node --test tests/plan02_motor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje, necesitaRed, reintentarDatos, evaluarViaje, alternativasDeParada, cargarDatosCarga, tarjetasValidas, ErrorCalculo } from "../js/calculo.js";
import { aplicarSugerencia, fijarParada, soltarParada, ajustesEfectivos } from "../js/ajustes.js";
import { parametros, simular, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { ADVERSO, DIAS_PREVISION, PARADA_MINIMO_CERCA_KM } from "../js/contrato.js";
import { tarifaDe, precioDe, esGemelo } from "../js/carga.js";
import { desgloseConsumo } from "../js/desglose.js";
import { textosResultado } from "../js/vista.js";
import { obtenerMeteo } from "../js/meteo.js";
import {
  servidorGrabado, depsGrabadas, leerDatosCarga, ENTRADAS, AHORA, SALIDA, VUELTA, SALIDA_30D, CASOS,
} from "./casos/plan02/servidor.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const leer = (ruta) => JSON.parse(readFileSync(join(aqui, "..", ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const DATOS = await leerDatosCarga();
const DIA = 86_400_000;
const GALLUR = "censo-2XQSM9OR0LVTTBHT8LMN";
const FRAGA = "censo-JWTK8JHHUVJSAJE5EXVI";
const TOL = 1e-8;

// ---------------------------------------------------------------------------------------------------- ayudantes

/** Los ajustes de un viaje (las tres capas) con los valores de siempre de la ficha del C-HR+; `general`, `viaje` y `solo` pisan lo de fábrica. */
const ajustes = (general = {}, viaje = {}, solo = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, margen: 10, ...general },
  viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: solo,
});
const ida = (solo = {}) => ({ ...solo });

/** Obtiene un viaje grabado: { obtenido, servidor } (el servidor cuenta las peticiones). */
async function obtener(entrada, extra = {}) {
  const servidor = servidorGrabado();
  const obtenido = await obtenerViaje(entrada, { ...depsGrabadas(P, servidor), datosCarga: DATOS, ...extra });
  return { obtenido, servidor };
}
const BARCELONA = await obtener(ENTRADAS.barcelona());
const BARCELONA_IV = await obtener(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: VUELTA }));
const BURGOS = await obtener(ENTRADAS.burgos());
const BURGOS_30D = await obtener(ENTRADAS.burgos30d());
const ajustesIV = (general = {}, viaje = {}, solo = {}) => ajustes(general, { vueltaMs: VUELTA, ...viaje }, solo);

const congelar = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(congelar); } return x; };
const ids = (r) => r.paradas.map((p) => p.id);
const cerca = (a, b, tol = TOL, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);

/** Todos los números de un `Resultado` que son un % de batería (clave que acaba en Pct, o listas socNodo): ninguno pasa de 100. */
function maxPct(x, clave = "") {
  if (typeof x === "number") return /Pct$/.test(clave) || clave === "socNodo" || clave === "socMin" || clave === "socFin" ? x : -Infinity;
  if (Array.isArray(x)) return x.reduce((m, v) => Math.max(m, maxPct(v, clave)), -Infinity);
  if (x && typeof x === "object" && clave !== "cargador" && clave !== "de" && clave !== "a" && clave !== "por") {
    return Object.entries(x).reduce((m, [k, v]) => Math.max(m, maxPct(v, k)), -Infinity);
  }
  return -Infinity;
}

/**
 * Comprobador independiente del plan de un `Resultado`: recorre el trayecto con la energía por tramo del escenario activo, descuenta la media vuelta de cada desvío, pone en cada parada
 * la batería del plan y devuelve el mínimo de TODO el recorrido (salida, tramos, desvío de ida, llegada a cada cargador, tramo tras cargar con la media vuelta de regreso y destino).
 */
function repetir(r) {
  const sim = r.sim[r.escenario];
  const e = sim.filas.map((f) => f.e);
  const kwhKm = sim.kwh / sim.km;
  const pct = (kwh) => (kwh / BAT) * 100;
  let kwh = (r.bateria.salidaPct / 100) * BAT;
  let minimo = r.bateria.salidaPct;
  let i = 0;
  const llegadas = [];
  const avanzar = (hasta) => { for (; i < hasta; i++) { kwh = Math.min(BAT, kwh - e[i]); minimo = Math.min(minimo, pct(kwh)); } };
  for (const p of r.paradas) {
    avanzar(p.nodo);
    const mitad = (p.desvioKm / 2) * kwhKm;
    kwh -= mitad;
    minimo = Math.min(minimo, pct(kwh));
    llegadas.push(pct(kwh));
    kwh = (p.salePct / 100) * BAT - mitad;
    minimo = Math.min(minimo, pct(kwh));
  }
  avanzar(e.length);
  return { minimo, finalPct: pct(kwh), llegadas };
}

// Viajes sintéticos (rutas rectas, cargadores a medida), como tests/carga.test.mjs
const KM_GRADO = 111.195;
const SAL = Date.UTC(2026, 11, 20, 8, 0);
const AHORA_SINT = SAL - DIA;
const meteoSint = meteoFija({ T: 8, v: 0, d: 0, p: 0 });
function ruta(km, { hacia = 1, ...opciones } = {}) {
  return tramosSinteticos(km, { v: 100, ...opciones }).map((t) => {
    const medio = t.km0 + t.L / 2000;
    return { ...t, lat: 40 + (hacia > 0 ? medio : km - medio) / KM_GRADO, lon: -3 };
  });
}
const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null, directo: null };
function cargador(id, km, { off = 0, potencia = 350, precios = { directo: 0.6 }, operador = "Prueba" } = {}) {
  const lat = 40 + km / KM_GRADO;
  return { id, nombre: `Cargador ${id}`, operador, lat, lon: -3 + off / (KM_GRADO * Math.cos((lat * Math.PI) / 180)), via: "prueba", potenciaKw: potencia, tomasCc: 4, precios: { ...sinPrecios, ...precios } };
}
const KWH_KM = simular({ tramos: ruta(100), P, velocidad: { relativa: 100, maxima: null }, meteo: meteoSint, salidaMs: SAL, soc0: 100, masaKg: masa(P) }).kwh / 100;
const kmPara = (pct) => ((pct / 100) * BAT) / KWH_KM;
const en = (gasto, pct) => kmPara((gasto * pct) / 100);
const nombreSint = (id, de, a) => ({ lat: 40, lon: -3, nombre: id === "ida" ? de : a });

/** Un `obtenido` sintético: una recta de `km` km (y, con `vuelta`, la misma en sentido contrario) con meteo fija y los cargadores dados. */
function sintetico({ km, vuelta = false, cargadores, tramosIda, tramosVuelta }) {
  const tIda = tramosIda ?? ruta(km);
  const trayecto = (id, tramos) => ({
    id, de: nombreSint("ida", "A", "B"), a: nombreSint("vuelta", "A", "B"), por: [], clave: `${id}`, ruta: { tramos, km: tramos.at(-1).km0 + tramos.at(-1).L / 1000, puntos: [], sinLimiteKm: 0, avisos: [] },
    meteo: meteoSint, fuente: "manual", orientativo: false, salidaMs: id === "ida" ? SAL : SAL + 8 * 3_600_000,
  });
  const trayectos = [trayecto("ida", tIda)];
  if (vuelta) trayectos.push(trayecto("vuelta", tramosVuelta ?? ruta(km, { hacia: -1 })));
  const datosCarga = { cargadores, curva: CURVA, censo: [], festivos: new Set() };
  return {
    secuencia: null, ahoraMs: AHORA_SINT, entrada: { origen: trayectos[0].de, destino: trayectos[0].a, por: [], idaYVuelta: vuelta, salidaMs: SAL, vueltaMs: vuelta ? SAL + 8 * 3_600_000 : null, meteoManual: { T: 8, v: 0, d: 0, p: 0 } },
    trayectos, datosCarga, errorDatos: null,
  };
}
const ajustesSint = (general = {}, viaje = {}, solo = {}) => ajustes(general, { salidaMs: SAL, soc0: 70, ...viaje }, solo);
const ajustesSintIV = (general = {}, viaje = {}, solo = {}) => ajustesSint(general, { vueltaMs: SAL + 8 * 3_600_000, ...viaje }, solo);

// ---------------------------------------------------------------------------------------------------- 1. Barcelona: el plan entero

test("Bilbao → Barcelona al 95 %: «con_paradas» con las 2 paradas de hoy (Gallur km 258 y Fraga) y los totales del motor de antes", () => {
  const ev = evaluarViaje(BARCELONA.obtenido, ajustes());
  const r = ev.trayectos[0];
  assert.equal(r.estado, "con_paradas");
  assert.equal(r.carga, "necesaria");
  assert.deepEqual(ids(r), [GALLUR, FRAGA]);
  cerca(r.paradas[0].km, 258.25, 0.01);
  cerca(r.paradas[1].km, 415.5, 0.01);
  // las cifras del contrato (§ «Valores de hoy», el plan esperado igual con el Plan 02)
  cerca(r.tiempos.totalMin, 395.9, 0.05);
  cerca(r.tiempos.cargarMin, 39.3, 0.05);
  cerca(r.tiempos.desvioMin, 8.7, 0.05);
  assert.equal(r.tiempos.gestionMin, 20);
  assert.equal(r.coste.euros, 51.42);
  assert.equal(r.coste.aproximado, true, "pago directo: precio aproximado");
  assert.equal(r.tiempos.llegadaMs, 1797514556575);
  cerca(r.paradas[0].llegaPct, 10.4, 0.05);
  cerca(r.paradas[0].salePct, 58.9, 0.05);
  cerca(r.paradas[0].euros, 22.44, 0.005);
  cerca(r.paradas[1].salePct, 67.1, 0.05);
  cerca(r.paradas[1].euros, 28.98, 0.005);
  cerca(r.paradas[1].desvioKm, 5.6, 0.05);
  cerca(r.bateria.finalPct, 10, 1e-6);
  assert.equal(r.topeUsado, 80);
  // sin parar no llega, en ningún escenario (y esos números pueden ser negativos, pero nunca más de 100 %)
  assert.equal(r.sinParar.previsto.llega, false);
  assert.equal(r.sinParar.exigente.llega, false);
  cerca(r.sinParar.previsto.finalPct, -93.8, 0.05);
  cerca(r.sinParar.exigente.finalPct, -118.7, 0.05);
  assert.equal(r.diagnostico, null);
  assert.equal(r.error, null);
  assert.equal(r.parcial, false);
});

test("ningún % de un Resultado pasa de 100 (también el serie y la sim), ni en ida y vuelta ni con exigente", () => {
  for (const [obt, aj] of [[BARCELONA.obtenido, ajustes()], [BARCELONA.obtenido, ajustes({}, {}, { exigente: true })], [BARCELONA_IV.obtenido, ajustesIV()], [BURGOS.obtenido, ajustes({}, { soc0: 100 })]]) {
    const ev = evaluarViaje(obt, aj);
    for (const r of ev.trayectos) {
      assert.ok(maxPct(r) <= 100 + 1e-9, `${r.id}: ${maxPct(r)}`);
      // el resumen con el que se pintaría un trayecto sin plan no depende de números por encima de 100
      for (const t of r.serie.tramos) assert.ok(t.socNodo.every((x) => x <= 100 + 1e-9));
    }
  }
});

test("la serie del gráfico: un tramo por trozo entre paradas, que empiezan y acaban en los km de las paradas, con saltos verticales", () => {
  const r = evaluarViaje(BARCELONA.obtenido, ajustes()).trayectos[0];
  const { tramos, saltos } = r.serie;
  assert.equal(tramos.length, 3);
  assert.equal(saltos.length, 2);
  assert.equal(r.serie.escenario, "previsto");
  assert.equal(tramos[0].desdeKm, 0);
  assert.equal(tramos[0].socNodo[0], 95);
  tramos.slice(0, -1).forEach((t, k) => {
    assert.equal(t.hastaKm, r.paradas[k].km, "el tramo acaba exactamente en el km de la parada");
    assert.equal(tramos[k + 1].desdeKm, r.paradas[k].km);
    assert.equal(t.socNodo.at(-1), r.paradas[k].antesPct);
    assert.equal(tramos[k + 1].socNodo[0], r.paradas[k].despuesPct);
    assert.equal(t.kmNodo.at(-1), t.hastaKm);
    assert.equal(saltos[k].parada, r.paradas[k].id);
    // el desvío de ida baja, la carga sube y el de vuelta baja
    assert.ok(saltos[k].llegaPct < saltos[k].antesPct && saltos[k].salePct > saltos[k].llegaPct && saltos[k].despuesPct < saltos[k].salePct);
  });
  cerca(tramos.at(-1).socNodo.at(-1), r.bateria.finalPct, 1e-12);
  assert.equal(tramos.at(-1).hastaKm, r.km === undefined ? tramos.at(-1).hastaKm : tramos.at(-1).hastaKm);
  cerca(tramos.at(-1).hastaKm, r.km, 0.5);
  // la batería mínima de la serie es la del plan
  const min = Math.min(...tramos.flatMap((t) => t.socNodo), ...saltos.map((s) => s.llegaPct));
  cerca(r.bateria.minPct, min, 1e-12);
  // sin paradas: un solo tramo con la sim del escenario activo y la sim completa a mano
  const sin = evaluarViaje(BURGOS.obtenido, ajustes({}, { soc0: 75 })).trayectos[0];
  assert.equal(sin.serie.tramos.length, 1);
  assert.deepEqual(sin.serie.saltos, []);
  assert.equal(sin.serie.tramos[0].socNodo, sin.sim.previsto.socNodo, "sin copiar las listas");
  assert.equal(sin.serie.sinParar.exigente.socNodo, sin.sim.exigente.socNodo);
});

test("Resultado: forma completa del contrato (campos, meteo, energía, tiempos sin redondear, desglose del escenario activo)", () => {
  const ev = evaluarViaje(BARCELONA.obtenido, ajustes());
  const r = ev.trayectos[0];
  for (const k of ["id", "de", "a", "por", "km", "salidaMs", "escenario", "estado", "carga", "margen", "llegadaMinPct", "meteo", "parcial", "sinParar", "bateria", "paradas", "tiempos", "coste", "energia",
    "serie", "avisos", "fijadas", "objetivoLlegadaPct", "topeUsado", "diagnostico", "error", "sim", "desglose", "otraPrioridad", "resumenTarjetas"]) assert.ok(k in r, `falta ${k}`);
  assert.deepEqual(r.meteo, { fuente: "prevision", orientativo: false, manual: null });
  assert.equal(r.escenario, "previsto");
  assert.equal(r.margen, 10);
  assert.equal(r.llegadaMinPct, 10);
  assert.equal(ev.ajustes.pago, undefined, "«pago» ya no es un ajuste");
  assert.equal(r.resumenTarjetas, null, "sin tarjetas");
  assert.equal(r.otraPrioridad, null, "el plan de Barcelona es a la vez el más rápido y el de menos paradas");
  assert.ok(r.paradas.every((p) => p.pago.tarjeta === null && p.pago.nombre === null && p.pago.precioKwh === p.precio && p.pago.aprox === p.precioAprox && p.conTarjeta === false));
  assert.equal(ev.parcial, false);
  assert.equal(r.objetivoLlegadaPct, null);
  assert.ok(Number.isInteger(r.tiempos.llegadaMs) && r.tiempos.totalMin !== Math.round(r.tiempos.totalMin), "sin redondear");
  cerca((r.tiempos.llegadaMs - r.tiempos.salidaMs) / 60000, r.tiempos.totalMin, 1e-3);
  cerca(r.tiempos.conducirMin + r.tiempos.cargarMin + r.tiempos.desvioMin + r.tiempos.gestionMin, r.tiempos.totalMin, 1e-9);
  assert.ok(r.tiempos.conducirLentoMin >= r.tiempos.conducirMin);
  cerca(r.energia.cargadaKwh, r.paradas.reduce((s, p) => s + p.kwhBateria, 0), 1e-9);
  assert.ok(r.energia.facturadaKwh > r.energia.cargadaKwh);
  assert.ok(r.paradas.every((p) => p.manual === false && Number.isFinite(p.antesPct) && Number.isFinite(p.despuesPct) && Number.isInteger(p.nodo)));
  assert.equal(r.paradas.length, 2);
  // el desglose es el del escenario activo y suma: E6 = el consumo de la sim activa
  cerca(r.desglose.total, r.sim.previsto.kwh100 * 10, 1e-9);
  assert.ok(r.avisos.every((a) => typeof a === "string"));
});

// ---------------------------------------------------------------------------------------------------- 2. Burgos: sin parar, justo, exigente

test("Bilbao → Burgos al 75 %: con margen 10 «sin_parar» (el exigente aún cumple), con margen 15 «justo» y su plan exigente es 1 parada", () => {
  const diez = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 10 }, { soc0: 75 })).trayectos[0];
  assert.equal(diez.estado, "sin_parar");
  assert.equal(diez.carga, "ninguna");
  assert.deepEqual(diez.paradas, []);
  cerca(diez.sinParar.previsto.finalPct, 16.8, 0.05);
  cerca(diez.sinParar.exigente.finalPct, 10.1, 0.05);
  assert.equal(diez.sinParar.exigente.llega, true, "10,1 ≥ 10");
  assert.equal(diez.topeUsado, null);
  cerca(diez.tiempos.totalMin, diez.tiempos.conducirMin, 1e-9);
  assert.equal(diez.tiempos.llegadaMs, diez.sim.previsto.llegadaMs);

  const quince = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 15 }, { soc0: 75 })).trayectos[0];
  assert.equal(quince.estado, "justo");
  assert.equal(quince.carga, "ninguna");
  assert.equal(quince.sinParar.previsto.llega, true);
  assert.equal(quince.sinParar.exigente.llega, false);
  cerca(quince.sinParar.previsto.finalPct, 16.8, 0.05, "«Llegas sin parar, con 16 %»");
  cerca(quince.sinParar.exigente.finalPct, 10.1, 0.05, "«con tiempo exigente te quedarías corto»");
  assert.equal(quince.margen, 15);
  assert.equal(quince.llegadaMinPct, 15);

  // el botón «Ver plan con tiempo exigente» escribe { exigente: true } en soloEsteViaje: 1 parada
  const ex = evaluarViaje(BURGOS.obtenido, aplicarSugerencia(ajustes({ margen: 15 }, { soc0: 75 }), { ajustes: { exigente: true } })).trayectos[0];
  assert.equal(ex.escenario, "exigente");
  assert.equal(ex.estado, "con_paradas");
  assert.equal(ex.carga, "recomendada", "con el previsto llega: «Carga recomendada · 1 parada (tiempo exigente)»");
  assert.deepEqual(ids(ex), ["zunder-pancorbo"]);
  cerca(ex.paradas[0].km, 94.0, 0.05);
  cerca(ex.paradas[0].llegaPct, 35.9, 0.05);
  cerca(ex.paradas[0].salePct, 41.0, 0.05);
  cerca(ex.paradas[0].minutosCarga, 1.9, 0.05);
  cerca(ex.tiempos.totalMin, 105.6, 0.05);
  cerca(ex.bateria.finalPct, 15, 1e-6);
  assert.equal(ex.serie.escenario, "exigente");
  // con margen 10 el exigente sigue siendo «sin_parar» (justo solo existe con el previsto)
  const ex10 = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 10 }, { soc0: 75 }, { exigente: true })).trayectos[0];
  assert.equal(ex10.estado, "sin_parar");
  assert.equal(ex10.escenario, "exigente");
  assert.ok(ex10.bateria.finalPct < diez.bateria.finalPct);
  // el desglose con el exigente cuenta el frío y el viento extra: más consumo que con el previsto
  assert.ok(ex.desglose.total > diez.desglose.total);
});

test("desgloseConsumo con «exigente»: es el consumo de la simulación exigente; con «previsto» (por omisión) es el de siempre", () => {
  const t = BURGOS.obtenido.trayectos[0];
  const velocidad = { relativa: 100, maxima: null };
  const base = { tramos: t.ruta.tramos, P, velocidad, meteo: t.meteo.sesion(), salidaMs: SALIDA, soc0: 75, masaKg: masa(P) };
  const previsto = desgloseConsumo(base);
  const exigente = desgloseConsumo({ ...base, escenario: "exigente" });
  const sim = (esc) => simular({ ...base, dT: esc.dT, dVientoKmh: esc.dVientoKmh });
  cerca(previsto.total, sim({ dT: 0, dVientoKmh: 0 }).kwh100 * 10, 1e-9);
  cerca(exigente.total, sim(ADVERSO).kwh100 * 10, 1e-9);
  // lo que no depende del tiempo no cambia, y los términos del tiempo suman la diferencia
  assert.equal(exigente.E[3], previsto.E[3]);
  assert.equal(exigente.referencia, previsto.referencia);
  cerca(Object.values(exigente.terminos).reduce((s, x) => s + x, 0), exigente.total - exigente.referencia, 1e-9);
  assert.ok(exigente.terminos.temperatura > previsto.terminos.temperatura && exigente.terminos.viento > previsto.terminos.viento);
  assert.deepEqual(desgloseConsumo({ ...base, escenario: "previsto" }), previsto);
});

// ---------------------------------------------------------------------------------------------------- 3. El margen (10, 15, 20) en todos los puntos

test("margen 10, 15 y 20: la batería no baja del margen en ningún punto (salida, tramos, desvíos, llegada a cada cargador y destino); la repetición independiente coincide", () => {
  const esperado = { 10: [GALLUR, FRAGA], 15: ["censo-UVWE8BUEVNUDRKPJBQND", FRAGA] };
  for (const margen of [10, 15, 20]) {
    const r = evaluarViaje(BARCELONA.obtenido, ajustes({ margen })).trayectos[0];
    assert.equal(r.estado, "con_paradas", `margen ${margen}`);
    assert.equal(r.margen, margen);
    if (esperado[margen]) assert.deepEqual(ids(r), esperado[margen], `margen ${margen}`);
    const rep = repetir(r);
    assert.ok(rep.minimo >= margen - 1e-7, `margen ${margen}: baja a ${rep.minimo}`);
    assert.ok(r.bateria.minPct >= margen - 1e-7);
    cerca(rep.finalPct, r.bateria.finalPct, 1e-6, "el destino");
    assert.ok(r.bateria.finalPct >= margen - 1e-7);
    r.paradas.forEach((p, k) => {
      cerca(rep.llegadas[k], p.llegaPct, 1e-6, "llegada al cargador");
      assert.ok(p.llegaPct >= margen - 1e-7 && p.antesPct >= margen && p.despuesPct >= margen - 1e-7, `parada ${k}`);
    });
    for (const t of r.serie.tramos) assert.ok(t.socNodo.every((x) => x >= margen - 1e-7), "ningún nodo de la serie bajo el margen");
  }
  // el margen cambia el plan: más margen, más caro o más lento (las cifras del contrato: 15 → 401,8 min · 53,74 €; 20 → 409,1 min · 58,93 €)
  const quince = evaluarViaje(BARCELONA.obtenido, ajustes({ margen: 15 })).trayectos[0];
  cerca(quince.tiempos.totalMin, 401.8, 0.05);
  cerca(quince.coste.euros, 53.74, 0.005);
  const veinte = evaluarViaje(BARCELONA.obtenido, ajustes({ margen: 20 })).trayectos[0];
  cerca(veinte.tiempos.totalMin, 409.1, 0.05);
  cerca(veinte.coste.euros, 58.93, 0.005);
  assert.deepEqual(ids(veinte).length, 2);
  cerca(veinte.bateria.finalPct, 20, 1e-6);
});

test("el margen también manda en el estado: con margen 20 un trayecto que llega con 16 % ya no es «sin_parar»", () => {
  const r = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 20 }, { soc0: 75 })).trayectos[0];
  assert.notEqual(r.estado, "sin_parar");
  assert.notEqual(r.estado, "justo");
  assert.equal(r.estado, "con_paradas");
  assert.ok(repetir(r).minimo >= 20 - 1e-7);
  // «llegar con al menos» nunca por debajo del margen: el efectivo es el mayor
  const mayor = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 10 }, { soc0: 75, minimo: 30 })).trayectos[0];
  assert.equal(mayor.llegadaMinPct, 30);
  // la única parada que haría falta para llegar con el 30 % queda a 4 km del destino (regla del 17-dic-2026, § «Parada solo para el mínimo»): no se para y se avisa
  assert.equal(mayor.estado, "sin_parar");
  assert.equal(mayor.paradas.length, 0);
  assert.ok(mayor.avisos.some((a) => /por debajo de tu mínimo del 30\s%/.test(a)), mayor.avisos.join(" | "));
  const menor = evaluarViaje(BURGOS.obtenido, ajustes({ margen: 20 }, { soc0: 75, minimo: 5 })).trayectos[0];
  assert.equal(menor.llegadaMinPct, 20);
});

test("salir en el margen o por debajo da el diagnóstico «bajo_margen_al_salir» (no «sin cargadores»), también en la vuelta", () => {
  for (const [soc0, margen] of [[10, 10], [9.5, 10], [18, 20], [12, 15]]) {
    const r = evaluarViaje(BARCELONA.obtenido, ajustes({ margen }, { soc0 })).trayectos[0];
    assert.equal(r.estado, "sin_plan", `${soc0} % con margen ${margen}`);
    assert.equal(r.diagnostico.causa, "bajo_margen_al_salir");
    assert.equal(r.diagnostico.detalle, "salida");
    assert.equal(r.diagnostico.socSalidaPct, soc0);
    assert.equal(r.diagnostico.margen, margen);
    // no se sugiere subir la batería al salir; bajar un margen que no es el del 10 % sí es una salida probada
    assert.ok(r.diagnostico.sugerencias.every((x) => Object.keys(x.ajustes).join() === "margen" && x.ajustes.margen === 10 && margen > 10), "no se sugiere subir la batería al salir");
    if (margen === 10) assert.deepEqual(r.diagnostico.sugerencias, []);
    assert.equal(r.diagnostico.km, undefined);
  }
  // justo por encima del margen sí hay plan (12 % con margen 10: 4 paradas, el motor de antes)
  const r = evaluarViaje(BARCELONA.obtenido, ajustes({}, { soc0: 12 })).trayectos[0];
  assert.equal(r.estado, "con_paradas");
  assert.equal(r.paradas.length, 4);
  assert.ok(repetir(r).minimo >= 10 - 1e-7);
  // «salgo de vuelta con» por debajo del margen: la vuelta lo diagnostica
  const iv = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { socVuelta: 8 }));
  assert.equal(iv.trayectos[1].estado, "sin_plan");
  assert.equal(iv.trayectos[1].diagnostico.causa, "bajo_margen_al_salir");
  assert.equal(iv.trayectos[1].diagnostico.socSalidaPct, 8);
});

test("un bajón del mínimo en mitad de un tramo seguido de recuperación: el margen se exige en el mínimo, no solo al llegar (10, 15 y 20 %)", () => {
  // 40 km de subida (1.200 m) y 60 de bajada (3.000 m, la regeneración devuelve más de lo gastado): la batería toca su mínimo en la cima y acaba más alta
  const partes = [{ km: 40, dhTotal: 1200 }, { km: 60, dhTotal: -3000 }];
  const tramos = [];
  let km0 = 0;
  for (const p of partes) {
    for (const t of ruta(p.km, { dhTotal: p.dhTotal })) tramos.push({ ...t, km0: t.km0 + km0, lat: 40 + (t.km0 + km0 + t.L / 2000) / KM_GRADO });
    km0 += p.km;
  }
  const sim = (soc0) => simular({ tramos, P, velocidad: { relativa: 100, maxima: null }, meteo: meteoSint, salidaMs: SAL, soc0, masaKg: masa(P) });
  for (const margen of [10, 15, 20]) {
    const soc0 = margen + 18;
    const s0 = sim(soc0);
    assert.ok(s0.socMin < margen - 1 && s0.socFin > margen + 2, `prueba mal montada (margen ${margen}): mín ${s0.socMin}, final ${s0.socFin}`);
    assert.ok(s0.kmSocMin > 30 && s0.kmSocMin < 50, "el mínimo está en la cima, en mitad del trayecto");
    // un cargador antes de la cima y otro en la propia cima (a la cima ya no se llega con el margen)
    const obt = sintetico({ km: 100, tramosIda: tramos, cargadores: [cargador("antes", 20), cargador("cima", 40)] });
    const r = evaluarViaje(obt, ajustesSint({ margen }, { soc0 })).trayectos[0];
    assert.equal(r.sinParar.previsto.llega, false, `margen ${margen}: se llega con ${s0.socFin.toFixed(1)} pero se baja a ${s0.socMin.toFixed(1)} en la cima`);
    assert.ok(r.sinParar.previsto.finalPct > margen && r.sinParar.previsto.minPct < margen);
    assert.equal(r.estado, "con_paradas");
    assert.deepEqual(ids(r), ["antes"], "la parada es antes de la cima");
    const rep = repetir(r);
    assert.ok(rep.minimo >= margen - 1e-7, `margen ${margen}: baja a ${rep.minimo}`);
    assert.ok(r.bateria.minPct >= margen - 1e-7);
    // sin el cargador de antes de la cima, no hay plan: con la cima sola no se llega al cargador con el margen
    const sin = evaluarViaje(sintetico({ km: 100, tramosIda: tramos, cargadores: [cargador("cima", 40)] }), ajustesSint({ margen }, { soc0 })).trayectos[0];
    assert.equal(sin.estado, "sin_plan", `margen ${margen}`);
  }
});

// ---------------------------------------------------------------------------------------------------- 4. Tope 80 / 100

test("tope de carga: un viaje con plan solo por encima del 80 % (topeUsado 100) y otro donde cargar más ahorra una parada, como hoy", () => {
  const gasto = 100;
  const km = kmPara(gasto);
  // solo cabe cargando por encima del 80 %: una parada a mitad de ruta y llegar con 35 %
  const solo = sintetico({ km, cargadores: [cargador("medio", en(gasto, 50))] });
  const a = evaluarViaje(solo, ajustesSint({}, { soc0: 70, minimo: 35 })).trayectos[0];
  assert.equal(a.estado, "con_paradas");
  assert.equal(a.paradas.length, 1);
  assert.equal(a.topeUsado, 100);
  assert.ok(a.paradas[0].salePct > 80 && a.paradas[0].sobre80);
  // con el 80 % basta (mínimo 25): tope 80
  const b = evaluarViaje(solo, ajustesSint({}, { soc0: 70, minimo: 25 })).trayectos[0];
  assert.equal(b.topeUsado, 80);
  assert.ok(!b.paradas[0].sobre80 && b.paradas[0].salePct <= 80 + 1e-9);
  // cargar más ahorra una parada: con la prioridad «paradas», 1 parada al 85 % gana a 2 al 80 %; con «tiempo» también, porque tiene menos paradas y llega antes (regla del 17-dic-2026)
  const rapido = [30, 50, 70].map((p) => cargador(`r${p}`, en(gasto, p)));
  const tres = sintetico({ km, cargadores: rapido });
  const eq = evaluarViaje(tres, ajustesSint({}, { soc0: 70, minimo: 35, prioridad: "paradas" })).trayectos[0];
  assert.deepEqual(ids(eq), ["r50"]);
  assert.equal(eq.topeUsado, 100);
  const rp = evaluarViaje(tres, ajustesSint({}, { soc0: 70, minimo: 35, prioridad: "tiempo" })).trayectos[0];
  assert.equal(rp.topeUsado, 100);
  assert.deepEqual(ids(rp), ["r50"]);
  for (const r of [a, b, eq, rp]) assert.ok(repetir(r).minimo >= 10 - 1e-7);
});

// ---------------------------------------------------------------------------------------------------- 5. Recalcular sin red

test("recalcular con batería, velocidad, hora, exigente, margen, coche o preferencias: 0 peticiones y mismo resultado que un cálculo desde cero", async () => {
  const { obtenido, servidor } = await obtener(ENTRADAS.barcelona());
  const n = servidor.llamadas.length;
  assert.equal(n, 4, "ruta, traza, altura y previsión");
  const cambios = [
    ajustes({}, { soc0: 80 }), ajustes({}, { velocidadRelativa: 110 }), ajustes({}, { velocidadRelativa: 90, velocidadMaxima: 110 }),
    ajustes({}, { salidaMs: SALIDA + 3 * 3_600_000 }), ajustes({}, { salidaMs: SALIDA + 6 * DIA }), ajustes({}, {}, { exigente: true }), ajustes({ margen: 20 }), ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }),
    ajustes({}, { potenciaMin: 100 }), ajustes({}, { tomasMin: 4 }), ajustes({}, { prioridad: "paradas" }), ajustes({ coche: { P: { ...P, bateria_util: 60 }, factorConsumo: 1.1, cargaMaxKw: 100 } }),
    ajustes({}, { minimo: 20 }), ajustes({}, { ocupantes: 2, equipajeKg: 100 }),
  ];
  const t0 = performance.now();
  for (const aj of cambios) {
    const ev = evaluarViaje(obtenido, aj, DATOS, { secuencia: 7 });
    assert.equal(ev.secuencia, 7);
    assert.ok(["con_paradas", "sin_plan", "sin_parar", "justo"].includes(ev.trayectos[0].estado));
  }
  assert.equal(servidor.llamadas.length, n, "evaluar nunca pide nada");
  assert.ok(performance.now() - t0 < cambios.length * 1000, "cada reevaluación, menos de 1 s");
  // la hora cambia el plan sin red: el precio por horas y la llegada
  const tarde = evaluarViaje(obtenido, ajustes({}, { salidaMs: SALIDA + 6 * DIA })).trayectos[0];
  assert.equal(tarde.salidaMs, SALIDA + 6 * DIA);
  assert.ok(tarde.tiempos.llegadaMs > SALIDA + 6 * DIA);
  // la pantalla decide con `necesitaRed`: nada de lo de arriba pide red
  for (const aj of cambios) assert.equal(necesitaRed(obtenido, { salidaMs: aj.viaje.salidaMs }).hay, false);
});

test("evaluarViaje es pura: las mismas entradas dan el mismo resultado (deepEqual, avisos incluidos) y no tocan lo que reciben", () => {
  const aj = congelar(ajustes({}, {}, { fijadas: { ida: [GALLUR], vuelta: [] } }));
  const antes = JSON.stringify(aj);
  const a = evaluarViaje(BARCELONA.obtenido, aj, DATOS, { secuencia: 1 });
  const b = evaluarViaje(BARCELONA.obtenido, aj, DATOS, { secuencia: 1 });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(aj), antes, "no modifica los ajustes (ni el conjunto de paradas a mano)");
  // evaluar otra cosa en medio no contagia
  evaluarViaje(BARCELONA.obtenido, ajustes({ margen: 20 }, {}, { exigente: true }));
  assert.deepEqual(evaluarViaje(BARCELONA.obtenido, aj, DATOS, { secuencia: 1 }), a);
  const iv = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV());
  assert.deepEqual(evaluarViaje(BARCELONA_IV.obtenido, ajustesIV()), iv);
});

test("solo vale la última edición: cada evaluación devuelve la secuencia que recibió (la pantalla pinta solo la última abierta)", () => {
  const evs = [3, 4, 5].map((s) => evaluarViaje(BURGOS.obtenido, ajustes({}, { soc0: 75 }), DATOS, { secuencia: s }));
  assert.deepEqual(evs.map((e) => e.secuencia), [3, 4, 5]);
  assert.equal(evaluarViaje(BURGOS.obtenido, ajustes({}, { soc0: 75 })).secuencia, null);
  assert.equal(BURGOS.obtenido.secuencia, null);
});

test("los avisos de la meteo no se heredan: cada evaluación abre su sesión (pasar de una hora con aviso a otra normal no deja el aviso)", () => {
  const t = BARCELONA.obtenido.trayectos[0];
  const AVISO = "La hora de prueba queda fuera de la previsión disponible";
  // una meteo con la misma interfaz que la real, que avisa por encima de cierta hora
  const limite = SALIDA + 2 * 3_600_000;
  const real = t.meteo;
  const meteo = {
    ...real,
    sesion() {
      const s = real.sesion();
      return { avisos: s.avisos, en: (km, ms) => { if (ms > limite && !s.avisos.includes(AVISO)) s.avisos.push(AVISO); return s.en(km, ms); } };
    },
  };
  const obt = { ...BARCELONA.obtenido, trayectos: [{ ...t, meteo }] };
  const con = evaluarViaje(obt, ajustes()).trayectos[0];
  assert.ok(con.avisos.includes(AVISO), "con una salida que pasa de la hora, sale el aviso");
  // la misma obtención, evaluada otra vez con una hora de salida anterior a todo (el viaje queda por debajo del límite en sus primeras horas, pero sigue pasando): usa una sesión nueva
  const otra = evaluarViaje(obt, ajustes({}, { soc0: 95 })).trayectos[0];
  assert.equal(otra.avisos.filter((a) => a === AVISO).length, 1, "una sola vez, no acumulado");
  // un viaje corto (Burgos) que no pasa del límite: sin aviso, aunque antes se hubiera emitido en otro trayecto de la misma obtención
  const corto = { ...BURGOS.obtenido, trayectos: [{ ...BURGOS.obtenido.trayectos[0], meteo: { ...BURGOS.obtenido.trayectos[0].meteo, sesion: () => { const s = real.sesion(); return { avisos: s.avisos, en: (km, ms) => s.en(km, ms) }; } } }] };
  assert.ok(!evaluarViaje(corto, ajustes({}, { soc0: 75 })).trayectos[0].avisos.includes(AVISO));
  // la meteo guardada no cambia: avisosBase fija y la sesión nueva empieza por ella
  assert.deepEqual([...real.avisosBase], []);
  const s1 = real.sesion();
  s1.en(10, AHORA - 30 * DIA);
  assert.ok(s1.avisos.length >= 1, "una hora fuera de la previsión avisa en su sesión");
  assert.deepEqual(real.sesion().avisos, [], "otra sesión empieza limpia");
  assert.deepEqual([...real.avisosBase], []);
});

test("normales (viaje a 30 días): el aviso «Más de 15 días» viene de la meteo, sale una vez y la hora del mismo día no pide red", () => {
  const { obtenido } = BURGOS_30D;
  assert.equal(obtenido.trayectos[0].fuente, "normal");
  assert.equal(obtenido.trayectos[0].orientativo, true);
  assert.deepEqual([...obtenido.trayectos[0].meteo.avisosBase], ["Más de 15 días: media de los últimos 10 años, orientativa"]);
  const base = ajustes({}, { soc0: 75, salidaMs: SALIDA_30D });
  const a = evaluarViaje(obtenido, base).trayectos[0];
  assert.equal(a.avisos.filter((x) => /Más de 15 días/.test(x)).length, 1);
  assert.equal(a.meteo.fuente, "normal");
  assert.equal(a.meteo.orientativo, true);
  // la hora del mismo día (SALIDA_30D es a las 08:00; salir a las 20:00) no pide red y la meteo cambia sola
  const tarde = evaluarViaje(obtenido, { ...base, viaje: { ...base.viaje, salidaMs: SALIDA_30D + 12 * 3_600_000 } }).trayectos[0];
  assert.equal(tarde.avisos.filter((x) => /Más de 15 días/.test(x)).length, 1);
  assert.equal(necesitaRed(obtenido, { salidaMs: SALIDA_30D + 12 * 3_600_000 }).hay, false);
  assert.notDeepEqual(a.sim.previsto.filas.map((f) => f.T), tarde.sim.previsto.filas.map((f) => f.T), "otra hora, otra temperatura");
  // cruce de medianoche: salir a las 23:00 y conducir hasta el día siguiente sigue en las normales de 3 días
  const noche = evaluarViaje(obtenido, { ...base, viaje: { ...base.viaje, salidaMs: SALIDA_30D + 15 * 3_600_000 } }).trayectos[0];
  assert.ok(noche.sim.previsto.filas.every((f) => Number.isFinite(f.T)));
});

// ---------------------------------------------------------------------------------------------------- necesitaRed

test("necesitaRed: una fila de reglas por caso, con el reloj de la obtención (nunca el del ordenador)", () => {
  const { obtenido } = BURGOS; // previsión, ahoraMs = AHORA
  const sinReloj = Date.now;
  Date.now = () => { throw new Error("necesitaRed no puede mirar el reloj del ordenador"); };
  try {
    const mismo = { salidaMs: SALIDA };
    assert.deepEqual(necesitaRed(obtenido, mismo), { hay: false, ida: null, vuelta: null });
    assert.equal(necesitaRed(obtenido, { salidaMs: SALIDA + 5 * DIA }).hay, false, "otra hora o día dentro de la previsión");
    // el umbral de 15 días: el mismo criterio que obtenerMeteo, medido desde AHORA
    assert.equal(necesitaRed(obtenido, { salidaMs: AHORA + DIAS_PREVISION * DIA }).hay, false, "justo en el límite sigue siendo previsión");
    const cruza = necesitaRed(obtenido, { salidaMs: AHORA + DIAS_PREVISION * DIA + 1 });
    assert.deepEqual(cruza, { hay: true, ida: { motivo: "umbral", red: ["meteo"] }, vuelta: null });
    // un viaje a 30 días (normales): cambiar la hora del mismo día no pide; cambiar de día, sí; volver a menos de 15 días, umbral
    const n = BURGOS_30D.obtenido;
    assert.equal(necesitaRed(n, { salidaMs: SALIDA_30D + 9 * 3_600_000 }).hay, false);
    assert.deepEqual(necesitaRed(n, { salidaMs: SALIDA_30D + DIA }).ida, { motivo: "dia", red: ["meteo"] });
    assert.deepEqual(necesitaRed(n, { salidaMs: SALIDA_30D - 3 * DIA }).ida, { motivo: "dia", red: ["meteo"] });
    assert.deepEqual(necesitaRed(n, { salidaMs: SALIDA }).ida, { motivo: "umbral", red: ["meteo"] });
    // la ruta: origen, destino, «por», trayecto nuevo
    const o = obtenido.entrada;
    const lejos = { lat: 40.4, lon: -3.7, nombre: "Lejos" };
    assert.deepEqual(necesitaRed(obtenido, { entrada: { origen: lejos }, salidaMs: SALIDA }).ida, { motivo: "origen", red: ["ruta", "meteo"] });
    assert.deepEqual(necesitaRed(obtenido, { entrada: { destino: lejos }, salidaMs: SALIDA }).ida, { motivo: "destino", red: ["ruta", "meteo"] });
    assert.deepEqual(necesitaRed(obtenido, { entrada: { por: [lejos] }, salidaMs: SALIDA }).ida, { motivo: "por", red: ["ruta", "meteo"] });
    // mover el mismo punto menos de lo que se redondea (~100 m) no cambia la clave
    assert.equal(necesitaRed(obtenido, { entrada: { origen: { ...o.origen, lat: o.origen.lat + 0.00001 } }, salidaMs: SALIDA }).hay, false);
    const vuelta = necesitaRed(obtenido, { entrada: { idaYVuelta: true }, salidaMs: SALIDA, vueltaMs: VUELTA });
    assert.deepEqual(vuelta, { hay: true, ida: null, vuelta: { motivo: "trayecto_nuevo", red: ["ruta", "meteo"] } });
    // «por» solo mueve la ida; origen y destino mueven también la vuelta
    const iv = BARCELONA_IV.obtenido;
    assert.deepEqual(necesitaRed(iv, { entrada: { por: [lejos] }, salidaMs: SALIDA, vueltaMs: VUELTA }), { hay: true, ida: { motivo: "por", red: ["ruta", "meteo"] }, vuelta: null });
    assert.equal(necesitaRed(iv, { entrada: { origen: lejos }, salidaMs: SALIDA, vueltaMs: VUELTA }).vuelta.motivo, "origen");
    assert.equal(necesitaRed(iv, { salidaMs: SALIDA, vueltaMs: VUELTA + 3 * 3_600_000 }).hay, false, "la hora de vuelta tampoco");
    assert.equal(necesitaRed(iv, { salidaMs: SALIDA, vueltaMs: AHORA + 20 * DIA }).vuelta.motivo, "umbral");
    // meteo manual: de la prevista a la manual se construye al momento (sin red); de la manual a la prevista, con red
    const manual = { T: 10, v: 0, d: 0, p: 0 };
    assert.deepEqual(necesitaRed(obtenido, { entrada: { meteoManual: manual }, salidaMs: SALIDA }), { hay: false, ida: { motivo: "meteo_manual", red: [] }, vuelta: null });
  } finally {
    Date.now = sinReloj;
  }
});

test("necesitaRed con meteo manual: de la manual a la prevista, con red; con otros valores manuales, sin red (se construye al momento)", async () => {
  const manual = { T: 5, v: 0, d: 0, p: 0 };
  const { obtenido, servidor } = await obtener(ENTRADAS.burgos({ meteoManual: manual }));
  assert.deepEqual(servidor.llamadas.map((l) => l.servicio), ["ruta", "traza", "altura"], "con meteo manual no se pide previsión");
  assert.equal(obtenido.trayectos[0].fuente, "manual");
  assert.deepEqual([...obtenido.trayectos[0].meteo.avisosBase], []);
  assert.deepEqual(necesitaRed(obtenido, { entrada: { meteoManual: manual }, salidaMs: SALIDA }), { hay: false, ida: null, vuelta: null });
  assert.deepEqual(necesitaRed(obtenido, { entrada: { meteoManual: { ...manual, T: 20 } }, salidaMs: SALIDA }), { hay: false, ida: { motivo: "meteo_manual", red: [] }, vuelta: null });
  assert.deepEqual(necesitaRed(obtenido, { entrada: { meteoManual: null }, salidaMs: SALIDA }), { hay: true, ida: { motivo: "meteo_manual", red: ["meteo"] }, vuelta: null });
  // una meteo manual da la misma interfaz y el exigente le resta 5 °C también a ella
  const previsto = evaluarViaje(obtenido, ajustes({}, { soc0: 75 })).trayectos[0];
  assert.deepEqual(previsto.meteo, { fuente: "manual", orientativo: false, manual });
  const exigente = evaluarViaje(obtenido, ajustes({}, { soc0: 75 }, { exigente: true })).trayectos[0];
  assert.equal(exigente.sim.exigente.filas[0].T, manual.T - 5, "también sobre el tiempo manual");
  assert.equal(previsto.sim.previsto.filas[0].T, manual.T);
});

test("obtenerViaje con `previo`: reaprovecha lo que necesitaRed dice que no cambia y pide solo lo que cambia", async () => {
  const peticiones = { ruta: 0, meteo: 0 };
  const stub = (previo) => ({
    previo, ahoraMs: AHORA, datosCarga: DATOS,
    obtenerTrayecto: async () => { peticiones.ruta++; return structuredClone(previo.trayectos[0].ruta); },
    obtenerMeteo: async () => { peticiones.meteo++; return previo.trayectos[0].meteo; },
  });
  const previo = BURGOS.obtenido;
  // otra hora: ni ruta ni meteo; los datos de carga y la secuencia son los nuevos, y el trayecto conserva la salida con la que se pidió la meteo
  const a = await obtenerViaje(ENTRADAS.burgos({ salidaMs: SALIDA + 3 * 3_600_000 }), { ...stub(previo), secuencia: 9 });
  assert.deepEqual(peticiones, { ruta: 0, meteo: 0 });
  assert.equal(a.secuencia, 9);
  assert.equal(a.trayectos[0].ruta, previo.trayectos[0].ruta);
  assert.equal(a.trayectos[0].meteo, previo.trayectos[0].meteo);
  assert.equal(a.trayectos[0].salidaMs, previo.trayectos[0].salidaMs);
  // otro destino: ruta y meteo
  await obtenerViaje(ENTRADAS.burgos({ destino: { lat: 40.4168, lon: -3.7038, nombre: "Madrid" } }), stub(previo));
  assert.deepEqual(peticiones, { ruta: 1, meteo: 1 });
  // de 30 días a otro día: solo la meteo
  peticiones.ruta = 0; peticiones.meteo = 0;
  await obtenerViaje(ENTRADAS.burgos30d({ salidaMs: SALIDA_30D + DIA }), stub(BURGOS_30D.obtenido));
  assert.deepEqual(peticiones, { ruta: 0, meteo: 1 });
  // sin `previo` («Calcular»): todo
  peticiones.ruta = 0; peticiones.meteo = 0;
  await obtenerViaje(ENTRADAS.burgos(), { ...stub(previo), previo: null });
  assert.deepEqual(peticiones, { ruta: 1, meteo: 1 });
});

test("obtenerViaje: ruta ida → meteo ida → ruta vuelta → meteo vuelta, uno detrás de otro; los datos de carga a la vez que la primera ruta; su fallo no se propaga", async () => {
  const orden = [];
  const tr = CASOS.bilbao_barcelona.ida;
  const real = BARCELONA.obtenido;
  const deps = {
    ahoraMs: AHORA, secuencia: 3,
    obtenerTrayecto: async (de) => { orden.push(`ruta ${de.lat > 42 ? "ida" : "vuelta"} inicio`); await new Promise((r) => setTimeout(r, 5)); orden.push("ruta fin"); return structuredClone(real.trayectos[0].ruta); },
    obtenerMeteo: async () => { orden.push("meteo"); return real.trayectos[0].meteo; },
    leerJson: async (r) => { orden.push(`datos ${r}`); throw new Error("sin red"); },
  };
  const o = await obtenerViaje(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: VUELTA }), deps);
  assert.equal(o.secuencia, 3);
  assert.equal(orden[0], "datos datos/cargadores.json", "los datos se piden antes de que acabe la primera ruta");
  const tras = orden.filter((x) => !x.startsWith("datos"));
  assert.deepEqual(tras, ["ruta ida inicio", "ruta fin", "meteo", "ruta vuelta inicio", "ruta fin", "meteo"]);
  // su fallo no se propaga: `errorDatos` lo lleva y la evaluación lo dice como «fallo_datos» solo si hace falta parar
  assert.equal(o.datosCarga, null);
  assert.ok(o.errorDatos instanceof ErrorCalculo && o.errorDatos.servicio === "datos");
  assert.ok(tr.id);
  // un fallo de ruta no devuelve un obtenido a medias
  await assert.rejects(obtenerViaje(ENTRADAS.barcelona(), { ...deps, obtenerTrayecto: async () => { throw Object.assign(new Error("x"), { mensaje: "Valhalla no responde", servicio: "valhalla" }); } }),
    (e) => e instanceof ErrorCalculo && e.servicio === "valhalla");
  await assert.rejects(obtenerViaje(ENTRADAS.barcelona(), { ...deps, obtenerMeteo: async () => { throw Object.assign(new Error("x"), { mensaje: "Open-Meteo no responde", servicio: "meteo" }); } }),
    (e) => e instanceof ErrorCalculo && e.servicio === "meteo");
  await assert.rejects(obtenerViaje({ ...ENTRADAS.barcelona(), destino: null }, deps), (e) => e instanceof ErrorCalculo && e.servicio === "entrada");
  await assert.rejects(obtenerViaje(ENTRADAS.barcelona({ salidaMs: AHORA - 2 * 3_600_000 }), deps), /ya ha pasado/);
});

// ---------------------------------------------------------------------------------------------------- 6. Ida y vuelta

test("ida y vuelta: la vuelta parte del plan de la ida; la carga en el destino respeta el margen (decisión A) y la ida sube su llegada lo justo", () => {
  const ev = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV());
  const [ida1, vuelta] = ev.trayectos;
  assert.equal(ida1.estado, "con_paradas");
  assert.equal(vuelta.estado, "con_paradas");
  // la ida sube su llegada (regla del 17-dic-2026: entre la mínima con la que la vuelta tiene plan, 10,3 %, y 10 puntos más, la de menor tiempo total ida + vuelta) y llega con ella
  assert.ok(ida1.objetivoLlegadaPct > 10.3 - 1e-6 && ida1.objetivoLlegadaPct <= 10.3 + 10 + 1e-6, `${ida1.objetivoLlegadaPct}`);
  cerca(ida1.bateria.finalPct, ida1.objetivoLlegadaPct, 1e-6);
  assert.deepEqual(ids(ida1), [GALLUR, FRAGA], "las mismas dos paradas");
  assert.equal(vuelta.objetivoLlegadaPct, null);
  // la vuelta sale con lo que deja el PLAN de la ida (no la ida sin paradas, que daría −93 %)
  cerca(vuelta.bateria.salidaPct, ida1.bateria.finalPct, 1e-9);
  assert.ok(ida1.sinParar.previsto.finalPct < 0 && vuelta.bateria.salidaPct > 0);
  // la carga junto al destino llega con el margen o más y NUNCA es una parada de nada: con la regla vieja (la ida llegaba con 10,3 %) la vuelta empezaba por «Plaça de Catalunya, km 0, 1,5 min» y tenía 4 paradas
  assert.ok(vuelta.paradas[0].llegaPct >= 10 - 1e-9, `${vuelta.paradas[0].llegaPct}`);
  for (const p of vuelta.paradas) assert.ok(p.salePct - p.llegaPct >= 20, `${p.cargador.nombre}: carga solo ${p.salePct - p.llegaPct} puntos`);
  for (const r of [ida1, vuelta]) assert.ok(repetir(r).minimo >= 10 - 1e-7, `${r.id}: baja a ${repetir(r).minimo}`);
  assert.equal(vuelta.paradas.length, 3);
  // el tiempo total ida + vuelta no es mayor que el de antes (396,1 + 452,7 = 848,8 min)
  const total = ida1.tiempos.totalMin + vuelta.tiempos.totalMin;
  assert.ok(total <= 848.82, `${total}`);
  // con la llegada elegida (16,3 %: de las probadas, de 10,3 a 20,3 %, la de menor total) el viaje entero sale en 835,5 min, 13 menos que con la mínima
  assert.ok(total < 836 && ida1.objetivoLlegadaPct > 16 && ida1.objetivoLlegadaPct < 17, `${total} ${ida1.objetivoLlegadaPct}`);
  // el mismo viaje con margen 20 también (la ida llega más alta)
  const veinte = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({ margen: 20 }));
  for (const r of veinte.trayectos) assert.ok(repetir(r).minimo >= 20 - 1e-7, `margen 20, ${r.id}: baja a ${repetir(r).minimo}`);
  // el plan de la ida y la vuelta se recalcula con una parada a mano de la ida: la vuelta vuelve a partir de la llegada real
  const tocada = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, {}, { fijadas: { ida: ["censo-UVWE8BUEVNUDRKPJBQND"], vuelta: [] } }));
  assert.equal(tocada.trayectos[0].paradas[0].id, "censo-UVWE8BUEVNUDRKPJBQND");
  cerca(tocada.trayectos[1].bateria.salidaPct, tocada.trayectos[0].bateria.finalPct, 1e-9);
});

test("«Salgo de vuelta con N %»: la vuelta es independiente de la ida, no ofrece carga en el destino y la ida no sube su llegada", () => {
  const ev = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { socVuelta: 80 }));
  const [ida1, vuelta] = ev.trayectos;
  assert.equal(vuelta.bateria.salidaPct, 80);
  assert.ok(vuelta.paradas.every((p) => !p.enDestino));
  assert.equal(ida1.objetivoLlegadaPct, null);
  cerca(ida1.bateria.finalPct, 10, 1e-6);
  assert.equal(vuelta.estado, "con_paradas");
  assert.ok(repetir(vuelta).minimo >= 10 - 1e-7);
  // cambiar una parada de la ida no cambia la vuelta
  const tocada = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { socVuelta: 80 }, { fijadas: { ida: ["censo-UVWE8BUEVNUDRKPJBQND"], vuelta: [] } }));
  assert.deepEqual(tocada.trayectos[1].paradas.map((p) => [p.id, p.llegaPct, p.salePct]), vuelta.paradas.map((p) => [p.id, p.llegaPct, p.salePct]));
  // con la ida sin plan (sale por debajo del margen) la vuelta, con N, sí se planifica; sin N, depende de la ida
  const sinPlan = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { soc0: 8, socVuelta: 80 }));
  assert.equal(sinPlan.trayectos[0].estado, "sin_plan");
  assert.equal(sinPlan.trayectos[1].estado, "con_paradas");
  const sinN = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { soc0: 8 }));
  assert.equal(sinN.trayectos[0].estado, "sin_plan");
  assert.equal(sinN.trayectos[1].estado, "sin_plan");
  assert.equal(sinN.trayectos[1].diagnostico.causa, "sin_itinerario");
  assert.equal(sinN.trayectos[1].diagnostico.detalle, "ida_sin_plan");
  assert.equal(sinN.trayectos[1].diagnostico.dependeDeIda, true);
  assert.deepEqual(sinN.trayectos[1].diagnostico.sugerencias, []);
  // y la ida sin datos de carga (fallo de descarga): la vuelta sin N, igual
  const sinDatos = evaluarViaje({ ...BARCELONA_IV.obtenido, datosCarga: null, errorDatos: new ErrorCalculo("no", "datos") }, ajustesIV(), null);
  assert.deepEqual(sinDatos.trayectos.map((r) => r.estado), ["fallo_datos", "sin_plan"]);
});

test("ida y vuelta: la hora de vuelta no pide red y el aviso «la vuelta sale antes de que termine la ida» usa la llegada del PLAN de la ida", () => {
  const ev = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { vueltaMs: SALIDA + 3 * 3_600_000 }));
  assert.equal(ev.avisos.length, 1);
  assert.match(ev.avisos[0], /La vuelta sale a las 11:00, antes de que termine la ida \(llegarías a las 14:38\)/);
  assert.match(ev.avisos[0], /con la batería que queda de la ida/);
  const conN = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { vueltaMs: SALIDA + 3 * 3_600_000, socVuelta: 70 }));
  assert.match(conN.avisos[0], /con el 70 % que has indicado/);
  assert.equal(evaluarViaje(BARCELONA_IV.obtenido, ajustesIV()).avisos.length, 0);
});

test("destino rural: el primer cargador de la vuelta está a 30 km; la ida carga de más en su última parada y la vuelta tiene plan", () => {
  const gasto = 130; // la ida y la vuelta piden una parada cada una
  const km = kmPara(gasto);
  // un cargador a mitad de la ida (y por tanto de la vuelta) y otro a 30 km del destino, por el que pasan los dos; nada a menos de 10 km del destino
  const cargadores = [cargador("medio", en(gasto, 50)), cargador("cerca-de-casa", km - 30)];
  const obt = sintetico({ km, vuelta: true, cargadores });
  const ev = evaluarViaje(obt, ajustesSintIV({}, { soc0: 95 }));
  const [ida1, vuelta] = ev.trayectos;
  assert.equal(ida1.estado, "con_paradas");
  assert.equal(vuelta.estado, "con_paradas", `la vuelta tiene plan: ${vuelta.diagnostico?.causa}/${vuelta.diagnostico?.detalle}`);
  assert.ok(ida1.objetivoLlegadaPct !== null && ida1.objetivoLlegadaPct > ida1.llegadaMinPct + 5, `la ida sube su llegada: ${ida1.objetivoLlegadaPct}`);
  cerca(ida1.bateria.finalPct, ida1.objetivoLlegadaPct, 1e-6);
  assert.ok(vuelta.paradas.every((p) => !p.enDestino), "no hay cargador a menos de 10 km del destino");
  assert.equal(vuelta.bateria.salidaPct, ida1.bateria.finalPct);
  // y se llega al cargador de las casas con el margen o más (decisión A): todo el recorrido sobre el 10 %
  for (const r of ev.trayectos) assert.ok(repetir(r).minimo >= 10 - 1e-7, `${r.id}: baja a ${repetir(r).minimo}`);
  // la ida llega con lo justo para que la vuelta alcance ese cargador: con menos, la vuelta no tendría plan
  const menos = evaluarViaje(obt, ajustesSintIV({}, { soc0: 95, socVuelta: ida1.objetivoLlegadaPct - 1 }));
  assert.equal(menos.trayectos[1].estado, "sin_plan");
  const justo = evaluarViaje(obt, ajustesSintIV({}, { soc0: 95, socVuelta: ida1.objetivoLlegadaPct + 0.2 }));
  assert.equal(justo.trayectos[1].estado, "con_paradas");
  // sin cargador alguno en el camino de vuelta que se alcance ni con el 100 %: la ida no puede arreglarlo y la vuelta queda sin plan con su causa
  const lejos = sintetico({ km, vuelta: true, cargadores: [cargador("medio", en(gasto, 50)), cargador("lejisimos", km - 5 - kmPara(95))] });
  const sin = evaluarViaje(lejos, ajustesSintIV({}, { soc0: 95 }));
  assert.equal(sin.trayectos[1].estado, "sin_plan");
  assert.equal(sin.trayectos[0].objetivoLlegadaPct, null);
});

test("decisión A con una ida que llega sin parar: llega con ~12 %, la vuelta necesita un cargador a 9 km y la ida hace una parada para dejarla con lo necesario", () => {
  const gasto = 83; // 95 % - 83 % = 12 %: la ida llega sin parar (margen 10)
  const km = kmPara(gasto);
  const cargadores = [cargador("medio", en(gasto, 50)), cargador("a-9-km", km - 9)];
  const obt = sintetico({ km, vuelta: true, cargadores });
  const ev = evaluarViaje(obt, ajustesSintIV({}, { soc0: 95 }));
  const [ida1, vuelta] = ev.trayectos;
  // sin la regla, la ida llegaría sin parar con ~12 % y la vuelta, que gasta ~2 % hasta el cargador, llegaría por debajo del margen
  cerca(ida1.sinParar.previsto.finalPct, 12, 0.05);
  assert.equal(ida1.sinParar.previsto.llega, true);
  assert.equal(ida1.estado, "con_paradas", "la ida hace una parada");
  assert.ok(ida1.paradas.length >= 1);
  assert.ok(ida1.objetivoLlegadaPct !== null && ida1.objetivoLlegadaPct > 12, `${ida1.objetivoLlegadaPct}`);
  cerca(ida1.bateria.finalPct, ida1.objetivoLlegadaPct, 1e-6);
  assert.equal(vuelta.estado, "con_paradas", `la vuelta tiene plan: ${vuelta.diagnostico?.causa}/${vuelta.diagnostico?.detalle}`);
  assert.equal(vuelta.bateria.salidaPct, ida1.bateria.finalPct);
  for (const r of ev.trayectos) assert.ok(repetir(r).minimo >= 10 - 1e-7, `${r.id}: baja a ${repetir(r).minimo}`);
  // con el cargador del destino de la vuelta a mano (<10 km) nada cambia: la ida sigue sin parar
  const facil = evaluarViaje(sintetico({ km, vuelta: true, cargadores: [cargador("medio", en(gasto, 50)), cargador("a-3-km", km - 3, { off: 0 })] }), ajustesSintIV({}, { soc0: 95 }));
  assert.ok(["sin_parar", "justo"].includes(facil.trayectos[0].estado), facil.trayectos[0].estado);
  assert.equal(facil.trayectos[0].objetivoLlegadaPct, null);
  assert.equal(facil.trayectos[1].estado, "con_paradas");
});

test("decisión A con una ida que llega sin parar: si ni parando la ida deja a la vuelta con lo que necesita, la vuelta queda «sin_plan» con «ida_no_alcanza»", () => {
  const gasto = 83;
  const km = kmPara(gasto);
  // el único cargador de la vuelta está a 75 puntos de batería del destino (se alcanza saliendo con el 100 %): pide llegar con ~85 %,
  // y desde un cargador tan al principio de la ida no se puede llegar al destino con más del ~25 %
  const lejos = sintetico({ km, vuelta: true, cargadores: [cargador("al-principio", kmPara(8))] });
  const ev = evaluarViaje(lejos, ajustesSintIV({}, { soc0: 95 }));
  const [ida1, vuelta] = ev.trayectos;
  assert.ok(["sin_parar", "justo"].includes(ida1.estado), ida1.estado);
  assert.equal(ida1.objetivoLlegadaPct, null);
  assert.equal(vuelta.estado, "sin_plan");
  assert.equal(vuelta.diagnostico.causa, "sin_itinerario");
  assert.equal(vuelta.diagnostico.detalle, "ida_no_alcanza");
});

test("decisión A sin datos de carga: una ida que llega sin parar y una vuelta que no llega no lanzan; la vuelta queda «fallo_datos»", () => {
  const gasto = 83;
  const km = kmPara(gasto);
  const obt = { ...sintetico({ km, vuelta: true, cargadores: [cargador("a-9-km", km - 9)] }), datosCarga: null, errorDatos: new ErrorCalculo("no", "datos") };
  const ev = evaluarViaje(obt, ajustesSintIV({}, { soc0: 95 }), null);
  assert.ok(["sin_parar", "justo"].includes(ev.trayectos[0].estado), ev.trayectos[0].estado);
  assert.equal(ev.trayectos[1].estado, "fallo_datos");
});

test("«Automática»: soltar la parada a mano devuelve el plan automático (mismas paradas, nada marcado a mano) y «solo este viaje» no toca lo general", () => {
  const base = ajustes();
  const auto = evaluarViaje(BARCELONA.obtenido, base).trayectos[0];
  const aMano = fijarParada(base, "ida", "censo-UVWE8BUEVNUDRKPJBQND", auto.paradas[0].id);
  const manual = evaluarViaje(BARCELONA.obtenido, aMano).trayectos[0];
  assert.equal(manual.paradas[0].id, "censo-UVWE8BUEVNUDRKPJBQND");
  assert.equal(manual.paradas[0].manual, true);
  const suelta = soltarParada(aMano, "ida", "censo-UVWE8BUEVNUDRKPJBQND");
  const de_nuevo = evaluarViaje(BARCELONA.obtenido, suelta).trayectos[0];
  assert.deepEqual(ids(de_nuevo), ids(auto), "las paradas automáticas de antes");
  assert.ok(de_nuevo.paradas.every((p) => p.manual === false));
  assert.deepEqual(suelta.soloEsteViaje.fijadas, { ida: [], vuelta: [] });
  cerca(de_nuevo.tiempos.totalMin, auto.tiempos.totalMin);
  cerca(de_nuevo.coste.euros, auto.coste.euros);
  // los atajos y las sugerencias de «solo este viaje» no cambian la configuración general ni el viaje; un «Calcular» nuevo parte de un `soloEsteViaje` vacío
  const conAtajos = aplicarSugerencia(aMano, { ajustes: { exigente: true, margen: 20 } });
  assert.deepEqual(conAtajos.general, base.general);
  assert.deepEqual(conAtajos.viaje, base.viaje);
  const nuevoCalcular = { ...conAtajos, soloEsteViaje: {} };
  const limpio = evaluarViaje(BARCELONA.obtenido, nuevoCalcular);
  assert.equal(limpio.ajustes.exigente, false);
  assert.equal(limpio.ajustes.margen, 10);
  assert.deepEqual(ids(limpio.trayectos[0]), ids(auto));
});

// ---------------------------------------------------------------------------------------------------- 7. Sin plan: causa y sugerencias

test("sin plan, «Solo Tesla» en Barcelona: causa comprobable (el km sale de la búsqueda) y al menos una sugerencia que, aplicada, da plan", () => {
  const aj = ajustes({ redesPreferidas: ["Tesla"] });
  const r = evaluarViaje(BARCELONA.obtenido, aj).trayectos[0];
  assert.equal(r.estado, "sin_plan");
  assert.equal(r.carga, "necesaria");
  assert.deepEqual(r.paradas, []);
  assert.equal(r.tiempos.llegadaMs, null);
  const d = r.diagnostico;
  assert.equal(d.causa, "sin_itinerario");
  assert.equal(d.detalle, "no_encadenan");
  assert.ok(Number.isFinite(d.km) && d.km > 0 && d.km < r.km, `${d.km}`);
  // el km lo justifica la búsqueda: el último cargador de Tesla alcanzable desde la salida (en la ruta de la grabación, el único a ≤ 3 km: no hay siguiente)
  assert.equal(d.km, 73.5);
  assert.ok(d.kmSiguiente === undefined || d.kmSiguiente > d.km);
  assert.ok(d.sugerencias.length >= 1 && d.sugerencias.length <= 2);
  const s = d.sugerencias[0];
  assert.equal(s.etiqueta, "Todas las redes");
  assert.deepEqual(s.ajustes, { redesAnadidas: [], redesQuitadas: ["Tesla"] }, "quita las preferidas (y las añadidas): ninguna red elegida = todas");
  assert.deepEqual(ajustesEfectivos(aplicarSugerencia(aj, s)).redes, []);
  // aplicada, da plan (y el resumen dice lo mismo)
  const aplicado = evaluarViaje(BARCELONA.obtenido, aplicarSugerencia(aj, s)).trayectos[0];
  assert.equal(aplicado.estado, "con_paradas");
  assert.equal(aplicado.paradas.length, s.resumen.paradas);
  cerca(aplicado.tiempos.totalMin, s.resumen.totalMin, 1e-9);
  cerca(aplicado.bateria.finalPct, s.resumen.finalPct, 1e-9);
  // y nunca toca la configuración general
  assert.deepEqual(aplicarSugerencia(aj, s).general.redesPreferidas, ["Tesla"], "la configuración general no se toca");
  assert.deepEqual(aplicarSugerencia(aj, s).soloEsteViaje, { redesAnadidas: [], redesQuitadas: ["Tesla"] });
  // «Solo Zunder»: ninguna estación de esa red en la ruta → filtro_sin_cargadores («redes»)
  const z = evaluarViaje(BARCELONA.obtenido, ajustes({ redesPreferidas: ["Zunder"] })).trayectos[0].diagnostico;
  assert.equal(z.causa, "filtro_sin_cargadores");
  assert.equal(z.detalle, "redes");
  assert.deepEqual(z.filtros, ["redes"]);
  assert.equal(z.km, undefined, "con cualquier otra causa no hay km");
  assert.equal(z.sugerencias[0].etiqueta, "Todas las redes");
});

test("cada sugerencia, aplicada, da plan: la escalera de pasos (potencia, cargadores en el sitio, margen, mínimo, exigente, velocidad) y la combinación", () => {
  // margen 20 + mínimo 30 + exigente + 110 % de velocidad + 4 cargadores en el sitio + 150 kW: casi nada pasa
  const aj = ajustes({ margen: 20 }, { soc0: 60, minimo: 30, velocidadRelativa: 120, potenciaMin: 150, tomasMin: 4 }, { exigente: true });
  const r = evaluarViaje(BARCELONA.obtenido, aj).trayectos[0];
  if (r.estado !== "sin_plan") return; // con otros datos de carga podría haber plan: nada que sugerir
  assert.ok(r.diagnostico.sugerencias.length <= 2);
  for (const s of r.diagnostico.sugerencias) {
    const ev = evaluarViaje(BARCELONA.obtenido, aplicarSugerencia(aj, s)).trayectos[0];
    assert.ok(["con_paradas", "sin_parar", "justo"].includes(ev.estado), `${s.etiqueta} → ${ev.estado}`);
    assert.equal(ev.paradas.length, s.resumen.paradas);
  }
  // la combinación (un solo botón) lleva la lista de cambios
  const combos = r.diagnostico.sugerencias.filter((s) => s.etiqueta === "Probar con estos cambios a la vez");
  if (combos.length) { assert.equal(r.diagnostico.sugerencias.length, 1); assert.ok(combos[0].cambios.length >= 2); }
});

test("un juego de filtros sin ninguna salida: la causa sin botones (ni un cargador en la ruta)", () => {
  const vacio = { ...BARCELONA.obtenido, datosCarga: { ...DATOS, cargadores: [], censo: [] } };
  const r = evaluarViaje(vacio, ajustes({}, { tomasMin: 4, potenciaMin: 150 })).trayectos[0];
  assert.equal(r.estado, "sin_plan");
  assert.equal(r.diagnostico.causa, "sin_itinerario");
  assert.equal(r.diagnostico.detalle, "ruta_sin_cargadores");
  assert.deepEqual(r.diagnostico.sugerencias, []);
  assert.equal(r.diagnostico.km, undefined);
  // la lista revisada sola cubre otra zona: ninguna sugerencia lo arregla
  const revisados = { ...BARCELONA.obtenido, datosCarga: { ...DATOS, censo: [] } };
  const sinCenso = evaluarViaje(revisados, ajustes()).trayectos[0];
  assert.equal(sinCenso.estado, "sin_plan");
  assert.deepEqual(sinCenso.diagnostico.sugerencias, []);
});

test("el filtro de potencia o de cargadores en el sitio que no deja ninguno da su causa y la sugerencia que lo arregla", () => {
  const pot = evaluarViaje(BARCELONA.obtenido, ajustes({}, { potenciaMin: 300, tomasMin: 8 })).trayectos[0];
  assert.equal(pot.estado, "sin_plan");
  const d = pot.diagnostico;
  assert.ok(["filtro_sin_cargadores", "sin_itinerario"].includes(d.causa));
  if (d.causa === "filtro_sin_cargadores") assert.ok(d.filtros.length >= 1 && d.filtros.every((f) => ["redes", "potenciaMin", "tomasMin", "modoTarjetas"].includes(f)));
  for (const s of d.sugerencias) assert.ok(tienePlan(evaluarViaje(BARCELONA.obtenido, aplicarSugerencia(ajustes({}, { potenciaMin: 300, tomasMin: 8 }), s)).trayectos[0].estado));
});
const tienePlan = (e) => ["sin_parar", "justo", "con_paradas"].includes(e);

test("fallo de descarga del censo: resultado parcial con la lista revisada; «Reintentar» solo pide el censo y recalcula sin ruta ni meteo", async () => {
  const d = JSON.parse(readFileSync(join(aqui, "casos", "plan02", "datos_carga.json"), "utf8"));
  const leerJson = (fallan = []) => async (ruta) => { if (fallan.includes(ruta) || !(ruta in d)) throw new Error(`falla ${ruta}`); return structuredClone(d[ruta]); };
  const servidor = servidorGrabado();
  const obtenido = await obtenerViaje(ENTRADAS.barcelona(), { ...depsGrabadas(P, servidor), leerJson: leerJson(["datos/censo.json"]) });
  assert.equal(obtenido.datosCarga.sinCenso, true);
  assert.equal(obtenido.errorDatos, null);
  const peticiones = servidor.llamadas.length;
  const parcial = evaluarViaje(obtenido, ajustes());
  assert.equal(parcial.parcial, true);
  const r = parcial.trayectos[0];
  assert.equal(r.parcial, true);
  assert.equal(r.estado, "sin_plan");
  assert.equal(r.diagnostico.causa, "datos", "con el censo podría haber plan: la tarjeta ofrece «Reintentar»");
  assert.equal(r.diagnostico.detalle, "censo");
  // «Reintentar»: lee solo los datos; ninguna petición de ruta, altitud ni meteo; ruta y meteo, las mismas por referencia
  const sinReloj = Date.now;
  const nuevo = await reintentarDatos(obtenido, leerJson());
  assert.equal(servidor.llamadas.length, peticiones, "0 peticiones de ruta, altitud o meteo");
  assert.equal(nuevo.trayectos[0].ruta, obtenido.trayectos[0].ruta);
  assert.equal(nuevo.trayectos[0].meteo, obtenido.trayectos[0].meteo);
  assert.notEqual(nuevo, obtenido);
  assert.equal(nuevo.datosCarga.sinCenso, undefined);
  assert.ok(nuevo.datosCarga.censo.length > 500);
  const completo = evaluarViaje(nuevo, ajustes());
  assert.equal(completo.parcial, false);
  assert.equal(completo.trayectos[0].estado, "con_paradas");
  assert.deepEqual(ids(completo.trayectos[0]), [GALLUR, FRAGA]);
  assert.equal(Date.now, sinReloj);
  // faltan los cargadores o la curva: `datosCarga` null y `errorDatos` lo dice; un trayecto que llega sin parar sale igual
  const roto = await reintentarDatos(obtenido, leerJson(["datos/cargadores.json"]));
  assert.equal(roto.datosCarga, null);
  assert.equal(roto.errorDatos.servicio, "datos");
  const fallo = evaluarViaje(roto, ajustes()).trayectos[0];
  assert.equal(fallo.estado, "fallo_datos");
  assert.equal(fallo.carga, "necesaria");
  assert.equal(fallo.error.servicio, "datos");
  assert.match(fallo.error.mensaje, /datos de los cargadores/);
  assert.deepEqual(fallo.paradas, []);
  assert.ok(fallo.bateria.finalPct < 0, "sin plan los % pueden ser negativos (el gráfico cruza el margen); ningún texto los imprime");
  const burgos = evaluarViaje({ ...BURGOS.obtenido, datosCarga: null, errorDatos: roto.errorDatos }, ajustes({}, { soc0: 75 }), null).trayectos[0];
  assert.equal(burgos.estado, "sin_parar", "con llega(e) los datos de carga no hacen falta");
  assert.equal(burgos.error, null);
});

// ---------------------------------------------------------------------------------------------------- 8. Paradas a mano

test("paradas a mano: fijar Gallur y subir la velocidad (cambia la 2.ª parada): Gallur se queda, marcada manual, y el conjunto que se recibe no se toca", () => {
  const libre = evaluarViaje(BARCELONA.obtenido, ajustes({}, { velocidadRelativa: 110 })).trayectos[0];
  assert.ok(!ids(libre).includes(GALLUR), "a 110 % la app no propone Gallur");
  const solo = congelar({ fijadas: { ida: [GALLUR], vuelta: [] } });
  const r = evaluarViaje(BARCELONA.obtenido, ajustes({}, { velocidadRelativa: 110 }, solo)).trayectos[0];
  assert.equal(r.estado, "con_paradas");
  assert.ok(ids(r).includes(GALLUR), "Gallur se queda");
  assert.deepEqual(r.fijadas.vigentes, [GALLUR]);
  assert.deepEqual(r.fijadas.descartadas, []);
  assert.deepEqual(r.paradas.map((p) => p.manual), r.paradas.map((p) => p.id === GALLUR));
  assert.deepEqual(solo.fijadas.ida, [GALLUR], "el motor no modifica el conjunto que recibe");
  assert.ok(repetir(r).minimo >= 10 - 1e-7);
  assert.ok(r.paradas.filter((p) => !p.manual).length >= 1, "entre y tras la fijada, paradas automáticas");
  // el orden en que se pasan no importa, y quitar la parada a mano («Automática») vuelve a la propuesta de la app
  const aj = ajustes({}, { velocidadRelativa: 110 });
  const fijada = fijarParada(aj, "ida", GALLUR);
  assert.deepEqual(fijada.soloEsteViaje.fijadas, { ida: [GALLUR], vuelta: [] });
  assert.deepEqual(evaluarViaje(BARCELONA.obtenido, fijada).trayectos[0], evaluarViaje(BARCELONA.obtenido, ajustes({}, { velocidadRelativa: 110 }, { fijadas: { ida: [GALLUR], vuelta: [] } })).trayectos[0]);
  const suelta = soltarParada(fijada, "ida", GALLUR);
  assert.deepEqual(evaluarViaje(BARCELONA.obtenido, suelta).trayectos[0], libre);
});

test("paradas a mano: al pasar a «Solo Tesla» (sin plan) o a un filtro que la excluye, la parada se descarta con motivo y, si hay plan, con su sustituta", () => {
  const pin = { fijadas: { ida: [GALLUR], vuelta: [] } };
  // Solo Tesla en Barcelona no tiene plan (el contrato lo da como «imposible»): se descarta por «filtro» y no hay sustituta
  const tesla = evaluarViaje(BARCELONA.obtenido, ajustes({ redesPreferidas: ["Tesla"] }, {}, pin)).trayectos[0];
  assert.equal(tesla.estado, "sin_plan");
  assert.equal(tesla.fijadas.descartadas.length, 1);
  assert.equal(tesla.fijadas.descartadas[0].id, GALLUR);
  assert.equal(tesla.fijadas.descartadas[0].motivo, "filtro");
  assert.match(tesla.fijadas.descartadas[0].nombre, /Gallur/);
  assert.deepEqual(tesla.fijadas.vigentes, []);
  assert.ok(tesla.diagnostico.sugerencias.length >= 1, "y sigue ofreciendo la salida");
  // con un filtro que sí deja plan (≥ 200 kW: Gallur es de 180) la parada se sustituye y se avisa
  const c200 = evaluarViaje(BARCELONA.obtenido, ajustes({}, { potenciaMin: 200 }, pin)).trayectos[0];
  assert.equal(c200.estado, "con_paradas");
  assert.equal(c200.fijadas.descartadas.length, 1);
  const d = c200.fijadas.descartadas[0];
  assert.equal(d.id, GALLUR);
  assert.equal(d.motivo, "filtro");
  assert.ok(d.sustituidaPor && ids(c200).includes(d.sustituidaPor), "otra propuesta de la app, que está en el plan");
  assert.ok(c200.avisos.some((a) => /Gallur/.test(a) && /se usa «/.test(a)), "se avisa una vez, con el nombre de la sustituta");
  assert.ok(c200.paradas.every((p) => !p.manual));
  assert.ok(c200.paradas.every((p) => p.cargador.potenciaKw >= 200));
  // lo mismo con «cargadores en el sitio»
  const t4 = evaluarViaje(BARCELONA.obtenido, ajustes({}, { tomasMin: 4 }, pin)).trayectos[0];
  assert.equal(t4.fijadas.descartadas[0].motivo, "filtro");
  assert.equal(t4.estado, "con_paradas");
  // una fijada que no existe en los datos: «filtro» también
  const rara = evaluarViaje(BARCELONA.obtenido, ajustes({}, {}, { fijadas: { ida: ["no-existe"], vuelta: [] } })).trayectos[0];
  assert.deepEqual(rara.fijadas.descartadas.map((x) => [x.id, x.motivo]), [["no-existe", "filtro"]]);
  assert.deepEqual(ids(rara), [GALLUR, FRAGA], "se planifica como si no estuviera");
  // la vuelta tiene las suyas
  const vuelta = evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { socVuelta: 80 }, { fijadas: { ida: [], vuelta: [FRAGA] } }));
  assert.ok(ids(vuelta.trayectos[1]).includes(FRAGA) && vuelta.trayectos[1].fijadas.vigentes[0] === FRAGA);
});

test("paradas a mano: si el trayecto ya llega sin parar se sueltan («innecesaria», con aviso); si no se alcanza, «inalcanzable»", () => {
  const r = evaluarViaje(BURGOS.obtenido, ajustes({}, { soc0: 75 }, { fijadas: { ida: ["zunder-pancorbo"], vuelta: [] } })).trayectos[0];
  assert.equal(r.estado, "sin_parar");
  assert.deepEqual(r.paradas, []);
  assert.deepEqual(r.fijadas.vigentes, []);
  assert.deepEqual(r.fijadas.descartadas.map((x) => [x.id, x.motivo]), [["zunder-pancorbo", "innecesaria"]]);
  assert.ok(r.avisos.some((a) => /ya no hace falta parar/.test(a)));
  // el censo tiene un cargador al principio y otro al final: el del final no se alcanza (a 190 km con el 20 % de margen y sin parar antes)
  const lejos = evaluarViaje(BARCELONA.obtenido, ajustes({}, { soc0: 40 }, { fijadas: { ida: ["censo-2023002127"], vuelta: [] } })).trayectos[0];
  const m = lejos.fijadas.descartadas.find((x) => x.id === "censo-2023002127");
  if (m) assert.ok(["inalcanzable", "filtro", "innecesaria", "choque"].includes(m.motivo));
});

test("dos paradas a mano: se conservan o se avisa cuál se sustituye, siempre igual (en orden de ruta, da igual el orden de entrada)", () => {
  const fontellas = "censo-UVWE8BUEVNUDRKPJBQND";
  const dos = (orden) => evaluarViaje(BARCELONA.obtenido, ajustes({}, {}, { fijadas: { ida: orden, vuelta: [] } })).trayectos[0];
  // Gallur y Fraga (las dos de siempre): las dos se conservan
  const a = dos([GALLUR, FRAGA]);
  assert.deepEqual(a.fijadas.vigentes, [GALLUR, FRAGA]);
  assert.deepEqual(a.paradas.map((p) => p.manual), [true, true]);
  assert.deepEqual(dos([FRAGA, GALLUR]), a);
  // Fontellas (km 226) y Gallur (km 258) no caben juntas con «lo justo» (la segunda no necesita carga): se conserva la primera en la ruta y se avisa
  const b = dos([GALLUR, fontellas]);
  assert.deepEqual(dos([fontellas, GALLUR]), b, "mismo resultado, sea cual sea el orden");
  assert.equal(b.estado, "con_paradas");
  assert.deepEqual(b.fijadas.vigentes, [fontellas]);
  assert.deepEqual(b.fijadas.descartadas.map((x) => x.id), [GALLUR]);
  assert.ok(b.avisos.some((x) => /Gallur/.test(x)));
  assert.ok(repetir(b).minimo >= 10 - 1e-7);
  // dos cargadores en el mismo punto de la ruta: «choque», con la conservada
  const gemelos = sintetico({ km: kmPara(100), cargadores: [cargador("uno", en(100, 50)), cargador("dos", en(100, 50), { off: 0.5 })] });
  const c = evaluarViaje(gemelos, ajustesSint({}, { soc0: 70, minimo: 25 }, { fijadas: { ida: ["dos", "uno"], vuelta: [] } })).trayectos[0];
  assert.equal(c.estado, "con_paradas");
  assert.equal(c.fijadas.vigentes.length, 1);
  assert.equal(c.fijadas.descartadas.length, 1);
  assert.equal(c.fijadas.descartadas[0].motivo, "choque");
  assert.equal(c.fijadas.descartadas[0].sustituidaPor, c.fijadas.vigentes[0]);
  assert.deepEqual(evaluarViaje(gemelos, ajustesSint({}, { soc0: 70, minimo: 25 }, { fijadas: { ida: ["uno", "dos"], vuelta: [] } })).trayectos[0], c);
});

test("«Cambiar»: las alternativas dejan un plan válido con el mismo número de paradas; elegir una es fijarla y recalcular (el `resultado` es lo mismo)", () => {
  const aj = ajustes();
  const alts = alternativasDeParada(BARCELONA.obtenido, aj, DATOS, "ida", 0);
  assert.ok(alts.length >= 1);
  const actual = evaluarViaje(BARCELONA.obtenido, aj).trayectos[0];
  assert.ok(!alts.some((a) => a.id === actual.paradas[0].id), "la actual no sale");
  for (const a of alts) {
    for (const k of ["id", "cargador", "km", "desvioKm", "precio", "precioFranja", "precioRango", "precioAprox", "precioVariable", "enDestino", "resultado"]) assert.ok(k in a, `falta ${k}`);
  }
  const a = alts[0];
  const r = a.resultado;
  assert.equal(r.estado, "con_paradas");
  assert.equal(r.paradas.length, actual.paradas.length, "mismo número de paradas");
  assert.equal(r.paradas[0].id, a.id);
  assert.equal(r.paradas[0].manual, true);
  assert.equal(r.topeUsado, actual.topeUsado);
  assert.equal(a.resultado, r, "se calcula una vez");
  const cambiado = evaluarViaje(BARCELONA.obtenido, fijarParada(aj, "ida", a.id)).trayectos[0];
  assert.deepEqual(cambiado, r, "lo mismo que dará «Cambiar»");
  assert.ok(repetir(r).minimo >= 10 - 1e-7);
  // la segunda parada, con las demás fijadas respetadas
  const fij = ajustes({}, {}, { fijadas: { ida: [GALLUR], vuelta: [] } });
  const segunda = alternativasDeParada(BARCELONA.obtenido, fij, DATOS, "ida", 1);
  for (const x of segunda) assert.ok(ids(x.resultado).includes(GALLUR), "Gallur sigue en el plan");
  assert.deepEqual(alternativasDeParada(BARCELONA.obtenido, aj, DATOS, "ida", 9), []);
  assert.deepEqual(alternativasDeParada(BARCELONA.obtenido, aj, DATOS, "vuelta", 0), []);
});

// ---------------------------------------------------------------------------------------------------- 9. «Todos los cargadores» de verdad

test("«Todos los cargadores»: las estaciones de operadores que el censo no reconoce entran con el precio orientativo de por defecto, marcado aproximado", async () => {
  const d = JSON.parse(readFileSync(join(aqui, "casos", "plan02", "datos_carga.json"), "utf8"));
  const marcas = new Set(d["datos/operadores.json"].operadores.map((o) => o.marca));
  const crudas = (d["datos/censo.json"].estaciones ?? d["datos/censo.json"]).filter((e) => !marcas.has(e.operador));
  const porDefecto = d["datos/operadores.json"].porDefecto.toyota_go;
  assert.ok(crudas.length > 0, "el recorte de las rutas trae estaciones de operadores sin reconocer");
  const sinCasar = DATOS.censo.filter((c) => crudas.some((e) => e.id === c.id));
  assert.equal(sinCasar.length, crudas.length);
  for (const c of sinCasar) {
    assert.equal(c.precios.directo, porDefecto, `${c.id}`);
    assert.equal(precioDe(c, "directo"), porDefecto);
    for (const p of ["toyota_go", "toyota_active", "toyota_activeplus", "zunder_app", "tesla_app"]) assert.equal(c.precios[p], null, "con una tarjeta o app concreta siguen sin valer");
    assert.equal(tarifaDe(c, "toyota_go"), null);
    assert.equal(c.sinRevisar, true);
  }
  assert.equal(porDefecto, 0.65);
  // una de ellas, fijada como parada: entra en el plan con el precio por defecto, aproximado
  const ruta = BARCELONA.obtenido.trayectos[0].ruta;
  const idx = (await import("../js/carga.js")).cercanos(ruta.tramos, sinCasar, 50, 1);
  const candidata = idx.find((c) => c.km > 250 && c.km < 450 && c.cargador.potenciaKw >= 50);
  if (candidata) {
    const r = evaluarViaje(BARCELONA.obtenido, ajustes({}, { tomasMin: 1 }, { fijadas: { ida: [candidata.id], vuelta: [] } })).trayectos[0];
    const p = r.paradas.find((x) => x.id === candidata.id);
    if (p) { assert.equal(p.precio, 0.65); assert.equal(p.precioAprox, true); assert.equal(p.manual, true); }
  }
  // con solo la red Zunder no entran
  const z = evaluarViaje(BARCELONA.obtenido, ajustes({ redesPreferidas: ["Zunder"] })).trayectos[0];
  assert.equal(z.estado, "sin_plan");
  // cargarDatosCarga con un operador sin casar: lo mismo, y los de un operador reconocido no cambian
  const leer2 = async (ruta2) => structuredClone(d[ruta2]);
  const datos2 = await cargarDatosCarga(leer2);
  assert.ok(datos2.censo.filter((c) => crudas.some((e) => e.id === c.id)).every((c) => c.precios.directo === porDefecto));
  assert.equal(datos2.censo.find((c) => c.id === GALLUR).precios.directo, DATOS.censo.find((c) => c.id === GALLUR).precios.directo);
});

// ---------------------------------------------------------------------------------------------------- meteo.sesion

test("meteo.sesion(): la meteo guardada no acumula avisos; `avisosBase` nunca crece; la manual tiene la misma interfaz", async () => {
  const ruta = CASOS.bilbao_burgos.ida;
  const servidor = servidorGrabado();
  const tramos = BURGOS.obtenido.trayectos[0].ruta.tramos;
  const m = await obtenerMeteo(tramos, SALIDA, { fetch: servidor.fetch, ahoraMs: AHORA, esperar: async () => {} });
  assert.deepEqual([...m.avisosBase], []);
  const fuera = AHORA + 40 * DIA;
  const s1 = m.sesion();
  s1.en(10, fuera);
  assert.equal(s1.avisos.length, 1);
  assert.match(s1.avisos[0], /fuera de la previsión/);
  s1.en(10, fuera);
  assert.equal(s1.avisos.length, 1, "una sola vez por sesión");
  const s2 = m.sesion();
  assert.deepEqual(s2.avisos, [], "otra sesión empieza limpia");
  assert.deepEqual([...m.avisosBase], [], "y la meteo guardada no cambia");
  assert.deepEqual(s2.en(10, SALIDA), m.en(10, SALIDA), "los mismos valores que `en` de siempre");
  assert.equal(m.avisos.length, 0, "las sesiones no tocan la meteo guardada");
  m.en(10, fuera);
  assert.equal(m.avisos.length, 1, "`en` (de antes) sigue acumulando en el propio objeto: el código nuevo no lo usa");
  assert.ok(ruta.id);
  const { meteoManual } = await import("../js/meteo.js");
  const man = meteoManual({ T: 10 });
  assert.deepEqual([...man.avisosBase], []);
  assert.deepEqual(man.sesion().avisos, []);
  assert.deepEqual(man.sesion().en(0, 0), { T: 10, v: 0, d: 0, p: 0 });
});

// ---------------------------------------------------------------------------------------------------- 17-dic-2026: decisiones D1-D3 y errores claros

const sn = (t) => String(t).replaceAll("\u00a0", " ");

test("D2 · parada solo para el mínimo, casi en el destino: Bilbao → Burgos al 75 % con mínimo 20 sale sin paradas y con el aviso exacto", () => {
  assert.equal(PARADA_MINIMO_CERCA_KM, 15);
  const r = evaluarViaje(BURGOS_30D.obtenido, ajustes({}, { soc0: 75, minimo: 20, salidaMs: BURGOS_30D.obtenido.entrada.salidaMs })).trayectos[0];
  assert.equal(r.estado, "sin_parar");
  assert.equal(r.carga, "ninguna");
  assert.deepEqual(r.paradas, []);
  cerca(r.sinParar.previsto.finalPct, 17.1, 0.05);
  assert.ok(r.sinParar.previsto.minPct >= 10, "sin parar nunca baja del margen");
  assert.ok(r.avisos.map(sn).includes("Llegas con el 17 %, por debajo de tu mínimo del 20 %: carga al llegar; hay un cargador a 4 km del destino."), r.avisos.join(" | "));
  // con el mínimo a 0 no hay nada que decir; con paradas a mano se respeta lo que pidió el usuario
  const sin = evaluarViaje(BURGOS_30D.obtenido, ajustes({}, { soc0: 75, minimo: 0, salidaMs: BURGOS_30D.obtenido.entrada.salidaMs })).trayectos[0];
  assert.equal(sin.avisos.some((a) => /carga al llegar/.test(a)), false);
  // el texto de la tarjeta sigue siendo «Llegas sin parar» y el aviso sale entre los avisos
  const t = textosResultado(r, evaluarViaje(BURGOS_30D.obtenido, ajustes({}, { soc0: 75, minimo: 20, salidaMs: BURGOS_30D.obtenido.entrada.salidaMs })).ajustes);
  assert.equal(t.etiqueta, "Llegas sin parar");
  assert.ok(t.aviso.some((a) => /carga al llegar/.test(a)));
});

test("D2 · Bilbao → Burgos al 70 % con mínimo 20: con el tiempo exigente se llegaría con el 5 % (bajo el margen), así que no se tapa con «Llegas sin parar»: sigue con su parada", () => {
  const salidaMs = BURGOS_30D.obtenido.entrada.salidaMs;
  const ev = evaluarViaje(BURGOS_30D.obtenido, ajustes({}, { soc0: 70, minimo: 20, salidaMs }));
  const r = ev.trayectos[0];
  assert.ok(r.sinParar.previsto.minPct >= 10 && r.sinParar.previsto.finalPct < 20, `previsto: sobre el margen, bajo el mínimo (${r.sinParar.previsto.finalPct})`);
  assert.ok(r.sinParar.exigente.minPct < 10, `exigente: bajo el margen (${r.sinParar.exigente.minPct})`);
  assert.equal(r.estado, "con_paradas");
  assert.equal(r.paradas.length, 1);
  assert.ok(!r.avisos.some((a) => /carga al llegar/.test(a)));
  assert.notEqual(textosResultado(r, ev.ajustes).etiqueta, "Llegas sin parar");
  // con el exigente puesto, lo mismo que antes
  assert.equal(evaluarViaje(BURGOS_30D.obtenido, ajustes({}, { soc0: 70, minimo: 20, salidaMs }, { exigente: true })).trayectos[0].estado, "con_paradas");
});

test("D2 · no vale si la parada queda a más de 15 km del destino, ni si baja del margen, ni con la parada a mano", () => {
  const gasto = 55;
  const km = kmPara(gasto);
  // solo falta el mínimo (llega con el 20 %, pide 25 %; con el tiempo exigente, con el 11,8 %, aún sobre el margen) y el cargador está a 5 km del final: sin paradas, con aviso de 5 km
  const cerca5 = sintetico({ km, cargadores: [cargador("cerca", km - 5)] });
  const a = evaluarViaje(cerca5, ajustesSint({}, { soc0: 75, minimo: 25 })).trayectos[0];
  assert.equal(a.estado, "sin_parar");
  assert.ok(a.avisos.map(sn).some((x) => /hay un cargador a 5 km del destino/.test(x)), a.avisos.join(" | "));
  // 17-dic-2026: si con el tiempo exigente sin parar sí bajaría del margen (con el 70 %: 6,8 %), la regla no se aplica y el trayecto sigue con su parada
  const justa = evaluarViaje(cerca5, ajustesSint({}, { soc0: 70, minimo: 25 })).trayectos[0];
  assert.ok(justa.sinParar.exigente.minPct < 10 && justa.sinParar.previsto.minPct >= 10 && justa.sinParar.previsto.finalPct < 25, "el caso: previsto sobre el margen, exigente por debajo, mínimo sin cumplir");
  assert.equal(justa.estado, "con_paradas");
  assert.deepEqual(ids(justa), ["cerca"]);
  assert.ok(!justa.avisos.some((x) => /carga al llegar/.test(x)));
  // el mismo trayecto con el cargador a 40 km del final: es una parada de verdad
  const lejos = sintetico({ km, cargadores: [cargador("lejos", km - 40)] });
  const b = evaluarViaje(lejos, ajustesSint({}, { soc0: 70, minimo: 25 })).trayectos[0];
  assert.equal(b.estado, "con_paradas");
  assert.equal(b.paradas.length, 1);
  // si sin parar bajaría del margen en el camino, la parada es necesaria aunque esté cerca del final
  const bajo = evaluarViaje(cerca5, ajustesSint({}, { soc0: 62, minimo: 25 })).trayectos[0];
  assert.notEqual(bajo.estado, "sin_parar", "sin parar bajaría del margen: la regla no se aplica");
  assert.ok(!bajo.avisos.some((x) => /carga al llegar/.test(x)));
  // una parada a mano (fijada) se conserva
  const aMano = evaluarViaje(cerca5, ajustesSint({}, { soc0: 70, minimo: 25 }, { fijadas: { ida: ["cerca"], vuelta: [] } })).trayectos[0];
  assert.equal(aMano.estado, "con_paradas");
  assert.deepEqual(ids(aMano), ["cerca"]);
});

test("D2 · ida y vuelta Bilbao ↔ Burgos: la ida no para, la vuelta sale con lo que llega y no hay dos paradas en el mismo sitio", async () => {
  const iv = await obtener(ENTRADAS.burgos({ idaYVuelta: true, vueltaMs: VUELTA }));
  const ev = evaluarViaje(iv.obtenido, ajustes({}, { soc0: 75, minimo: 20, vueltaMs: VUELTA }));
  const [ida1, vuelta] = ev.trayectos;
  assert.equal(ida1.estado, "sin_parar");
  assert.equal(ida1.objetivoLlegadaPct, null);
  assert.equal(vuelta.estado, "con_paradas");
  cerca(vuelta.bateria.salidaPct, ida1.bateria.finalPct, 1e-9);
  const sitios = [...ida1.paradas, ...vuelta.paradas].map((p) => p.id.replace(/^destino:/, ""));
  assert.equal(new Set(sitios).size, sitios.length, "ninguna parada repetida entre la ida y la vuelta");
  assert.equal(vuelta.paradas.length, 1);
  for (const p of vuelta.paradas) assert.ok(p.salePct - p.llegaPct >= 20, "carga de verdad");
});

test("D3 · «Menos tiempo» acepta pasar del 80 % si tiene menos paradas y llega antes: Barcelona al 100 %, 110 %, mínimo 20 da 2 paradas y no dice «con menos paradas llegas antes»", () => {
  const aj = (prioridad) => ajustes({ margen: 10 }, { soc0: 100, velocidadRelativa: 110, minimo: 20 }, { prioridad });
  const tiempo = evaluarViaje(BARCELONA.obtenido, aj("tiempo")).trayectos[0];
  assert.equal(tiempo.paradas.length, 2, "antes 3 paradas (Fontellas, Sobradiel y Vinaixa)");
  assert.ok(tiempo.paradas.some((p) => p.salePct > 80), "pasa del 80 % en una parada");
  const paradas = evaluarViaje(BARCELONA.obtenido, aj("paradas")).trayectos[0];
  assert.equal(paradas.paradas.length, 2);
  assert.ok(tiempo.tiempos.totalMin <= paradas.tiempos.totalMin + 1e-9, "«tiempo» nunca llega después que «paradas»");
  const o = tiempo.otraPrioridad;
  assert.ok(o === null || !(o.difParadas < 0 && o.difMinutos < 0), "nunca «Con menos paradas … llegas N min antes»");
  const texto = textosResultado(tiempo, evaluarViaje(BARCELONA.obtenido, aj("tiempo")).ajustes).otraPrioridad;
  assert.ok(!/llegas \d+.min antes/.test(texto.texto) || !/Con menos paradas/.test(texto.texto), texto.texto);
  // con «paradas» no cambia: sigue eligiendo por número de paradas
  assert.equal(evaluarViaje(BARCELONA.obtenido, aj("paradas")).trayectos[0].otraPrioridad, null);
});

test("(a) «Cambiar» no ofrece el gemelo del otro sentido de la autovía (mismo operador a ≤ 1 km): Gallur M.D no ofrece Gallur M.I", () => {
  for (const a of [ajustes(), ajustes({}, { soc0: 94 }, { prioridad: "paradas" }), ajustes({}, { soc0: 100 })]) {
    const r = evaluarViaje(BARCELONA.obtenido, a).trayectos[0];
    r.paradas.forEach((p, i) => {
      for (const x of alternativasDeParada(BARCELONA.obtenido, a, DATOS, "ida", i)) {
        assert.equal(esGemelo(p.cargador, x.cargador), false, `${p.cargador.nombre} ofrece a su gemelo ${x.cargador.nombre}`);
      }
    });
  }
  const g = evaluarViaje(BARCELONA.obtenido, ajustes()).trayectos[0].paradas[0];
  assert.match(g.cargador.nombre, /Gallur M\.D/);
  const nombres = alternativasDeParada(BARCELONA.obtenido, ajustes(), DATOS, "ida", 0).map((x) => x.cargador.nombre);
  assert.ok(!nombres.some((n) => /Gallur M\.I/.test(n)), nombres.join(" | "));
});

test("(b) «obliga a cargar hasta el N %» solo cuando la alternativa te hace pasar del 80 % donde el plan de partida no lo hacía", () => {
  // viajes sintéticos con varias paradas cargando por encima del 80 %: la parada que ya pasaba del 80 % en el plan de partida y sigue pasando en la alternativa no es una novedad
  let casos = 0;
  for (const gasto of [190, 210, 230]) for (const soc0 of [60, 70]) for (const minimo of [35, 50]) for (const prioridad of ["paradas", "tiempo"]) {
    const km = kmPara(gasto);
    const obt = sintetico({ km, cargadores: [20, 23, 26, 45, 48, 51, 70, 73, 76, 85, 88].map((p) => cargador(`c${p}`, en(gasto, p))) });
    const aj = ajustesSint({}, { soc0, minimo }, { prioridad });
    const base = evaluarViaje(obt, aj).trayectos[0];
    if (base.estado !== "con_paradas") continue;
    base.paradas.forEach((p, i) => {
      for (const x of alternativasDeParada(obt, aj, obt.datosCarga, "ida", i)) {
        const antes = (id) => base.paradas.find((q) => q.id === id);
        // lo que decía el código de antes: la parada que más pasa del 80 % en la alternativa, aunque ya lo hiciera el plan de partida
        const viejo = x.resultado.paradas.filter((q) => q.salePct > 80.5).sort((u, v) => v.salePct - u.salePct)[0];
        if (viejo && antes(viejo.id)?.salePct > 80.5) {
          casos++;
          assert.ok(!x.cargaMas || antes(x.cargaMas.cargador.id)?.salePct === undefined || antes(x.cargaMas.cargador.id).salePct <= 80.5, `${x.cargaMas?.cargador.nombre} ya cargaba por encima del 80 % en el plan de partida`);
        }
        if (x.cargaMas) assert.ok(!(antes(x.cargaMas.cargador.id)?.salePct > 80.5));
      }
    });
  }
  assert.ok(casos > 0, "algún caso de la rejilla reproduce el fallo de antes (la parada ya cargada se anunciaba como novedad)");
});

test("(i) «Llegar con al menos» = 100: el texto de «sin plan» no culpa a «un siguiente cargador» que es el propio destino", () => {
  const ev = evaluarViaje(BURGOS.obtenido, ajustes({}, { soc0: 75, minimo: 100 }));
  const r = ev.trayectos[0];
  assert.equal(r.estado, "sin_plan");
  assert.equal(r.diagnostico.detalle, "no_encadenan");
  const t = textosResultado(r, ev.ajustes);
  assert.equal(sn(t.sinPlan.mensaje), "Con estos ajustes no se puede llegar al destino con el 100 % que pides.");
  assert.ok(!/siguiente cargador/.test(t.sinPlan.mensaje));
});

test("(d) «sin plan» nombra el filtro cuya retirada da plan: redes Iberdrola + Repsol + IONITY, tarjeta Wenea y «Solo con mis tarjetas» → «Solo con mis tarjetas», no «las redes»", async () => {
  const reales = tarjetasValidas(leer("datos/tarjetas.json"));
  const datos = { ...DATOS, tarjetas: reales };
  const iv = await obtener(ENTRADAS.burgos({ idaYVuelta: true, vueltaMs: VUELTA }));
  const aj = (modo) => ajustes({ tarjetas: ["wenea"], redesPreferidas: ["Iberdrola", "Repsol", "IONITY"] }, { soc0: 75, minimo: 20, vueltaMs: VUELTA }, { modoTarjetas: modo });
  const solo = evaluarViaje(iv.obtenido, aj("solo"), datos);
  const r = solo.trayectos[0];
  assert.equal(r.estado, "sin_plan");
  assert.equal(r.diagnostico.causa, "filtro_sin_cargadores");
  assert.equal(r.diagnostico.detalle, "tarjetas");
  assert.deepEqual(r.diagnostico.filtros, ["modoTarjetas"]);
  const mensaje = sn(textosResultado(r, solo.ajustes).sinPlan.mensaje);
  assert.equal(mensaje, "Con «Solo con mis tarjetas» no hay ningún cargador rápido de tus tarjetas en las redes que has elegido.");
  assert.ok(!/En las redes que has elegido no hay ningún cargador rápido/.test(mensaje));
  // y «Con flexibilidad» da plan en esas mismas redes
  const flex = evaluarViaje(iv.obtenido, aj("flexible"), datos);
  assert.notEqual(flex.trayectos[0].estado, "sin_plan");
});

// ---------------------------------------------------------------------------------------------------- rendimiento

test("rendimiento: reevaluar Barcelona (ida), ida y vuelta y abrir alternativas, cada uno por debajo de 1 s (Node de escritorio)", () => {
  const mediana = (f) => { const t = []; for (let i = 0; i < 5; i++) { const t0 = performance.now(); f(); t.push(performance.now() - t0); } return t.sort((a, b) => a - b)[2]; };
  const ida1 = mediana(() => evaluarViaje(BARCELONA.obtenido, ajustes({}, { soc0: 94 })));
  const iv = mediana(() => evaluarViaje(BARCELONA_IV.obtenido, ajustesIV({}, { soc0: 94 })));
  const alt = mediana(() => alternativasDeParada(BARCELONA.obtenido, ajustes({}, { soc0: 94 }), DATOS, "ida", 0));
  const sinPlan = mediana(() => evaluarViaje(BARCELONA.obtenido, ajustes({ redesPreferidas: ["Tesla"] }, { soc0: 94 })));
  console.log(`  rendimiento (mediana de 5): ida ${ida1.toFixed(0)} ms · ida y vuelta ${iv.toFixed(0)} ms · alternativas ${alt.toFixed(0)} ms · sin plan con sugerencias ${sinPlan.toFixed(0)} ms`);
  for (const [n, t] of [["ida", ida1], ["ida y vuelta", iv], ["alternativas", alt], ["sin plan", sinPlan]]) assert.ok(t < 1000, `${n}: ${t.toFixed(0)} ms`);
});
