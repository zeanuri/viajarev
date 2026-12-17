// Pruebas de js/vista.js (cifras y textos sueltos de pantalla), sin red ni DOM.
// Los textos de cada estado del plan, la tabla, la definición y el texto alternativo del gráfico (Plan 02) los cubre plan02_vista.test.mjs;
// el SVG, plan02_grafico.test.mjs.
//   node --test tests/vista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  numero, leerNumero, duracion, hora, pctAbajo, pctArriba, rangoTemperatura, tituloTrayecto,
  fuenteTiempo, lineaPeso, NB,
  horaConDia, duracionRango, hayRangoTiempo, NOTA_TIEMPO, textoParada, textoTotales,
} from "../js/vista.js";
import { parametros, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { simularEscenarios } from "../js/veredicto.js";
import { instanteMadrid } from "../js/meteo.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));
const SALIDA = instanteMadrid("2026-11-28T08:00");
const sn = (s) => s.replaceAll(NB, " "); // para comparar sin espacios duros

// ------------------------------------------------------------------------------------------ cifras

test("números en es-ES: coma decimal, punto de miles también con cuatro cifras, nunca «-0»", () => {
  assert.equal(numero(2015), "2.015");
  assert.equal(numero(1624), "1.624");
  assert.equal(numero(12015), "12.015");
  assert.equal(numero(24.87, 1), "24,9");
  assert.equal(numero(-0.4), "0");
  assert.equal(numero(-0), "0");
  assert.equal(numero(-3.4), "-3");
});

test("leerNumero: coma o punto decimal, miles con punto, vacío = null, basura = NaN", () => {
  assert.equal(leerNumero("1,5"), 1.5);
  assert.equal(leerNumero("1.5"), 1.5);
  assert.equal(leerNumero("1.234,5"), 1234.5);
  assert.equal(leerNumero(" 95 "), 95);
  assert.equal(leerNumero("-3"), -3);
  assert.equal(leerNumero(""), null);
  assert.equal(leerNumero("   "), null);
  assert.equal(leerNumero(undefined), null);
  for (const mal of ["abc", "1,2,3", "1.2.3", "95%", "--1", "1,"]) assert.ok(Number.isNaN(leerNumero(mal)), mal);
});

test("duración: «1 h 33 min», «45 min», «2 h»", () => {
  assert.equal(sn(duracion(1.55)), "1 h 33 min");
  assert.equal(sn(duracion(0.75)), "45 min");
  assert.equal(sn(duracion(2)), "2 h");
  assert.equal(sn(duracion(1.9999)), "2 h");
  assert.equal(sn(duracion(1 + 59.6 / 60)), "2 h");
});

test("hora de Madrid, en invierno y en verano, sea cual sea la zona del ordenador", () => {
  assert.equal(hora(instanteMadrid("2026-11-28T08:00")), "08:00");
  assert.equal(hora(instanteMadrid("2026-07-01T17:05")), "17:05");
  assert.equal(hora(Date.UTC(2026, 6, 1, 6, 0)), "08:00"); // 06:00 UTC en julio = 08:00 en Madrid
  assert.equal(hora(Date.UTC(2026, 10, 28, 7, 0)), "08:00"); // 07:00 UTC en noviembre = 08:00
});

test("redondeo: lo que queda hacia abajo y lo que falta hacia arriba", () => {
  assert.equal(sn(pctAbajo(38.9)), "38 %");
  assert.equal(sn(pctAbajo(37.9999999999)), "38 %"); // ruido de coma flotante, no un 37
  assert.equal(sn(pctAbajo(-0.3)), "-1 %");          // un socMin de −0,3 no puede mostrarse como «0 %»
  assert.equal(sn(pctArriba(38.1)), "39 %");
  assert.equal(sn(pctArriba(38.0000000001)), "38 %");
});

test("título, fuente del tiempo y peso de cálculo", () => {
  const t = { id: "ida", de: { nombre: "Bilbao" }, a: { nombre: "Burgos" }, salidaMs: SALIDA };
  assert.equal(tituloTrayecto(t), "Ida · Bilbao → Burgos · 08:00");
  assert.equal(tituloTrayecto({ ...t, por: [{ nombre: "Lerma" }, { nombre: "Aranda" }] }), "Ida · Bilbao → Burgos · 08:00 · por Lerma y Aranda");
  assert.equal(tituloTrayecto({ ...t, id: "vuelta" }), "Vuelta · Bilbao → Burgos · 08:00");
  assert.equal(fuenteTiempo({ meteoFuente: "prevision" }), "Tiempo: previsión de Open-Meteo");
  assert.equal(fuenteTiempo({ meteoFuente: "normal" }), "Tiempo: media de los últimos 10 años (orientativa)");
  assert.match(sn(fuenteTiempo({ meteoFuente: "manual", meteoManual: { T: 10, v: 0, d: 0, p: 0 } })), /^Tiempo: 10 °C, sin viento \(valor fijo/);
  assert.equal(sn(lineaPeso(2015)), "Peso de cálculo 2.015 kg: el conductor ya va en el peso de fábrica; cada ocupante suma 75 kg.");
});

test("rango de temperatura", () => {
  assert.equal(sn(rangoTemperatura({ filas: [{ T: 0.2 }, { T: 3.6 }, { T: 1 }] })), "0 a 4 °C");
  assert.equal(sn(rangoTemperatura({ filas: [{ T: 10.2 }, { T: 9.8 }] })), "10 °C");
  assert.equal(sn(rangoTemperatura({ filas: [{ T: -2.6 }, { T: 3 }] })), "-3 a 3 °C");
});

// ------------------------------------------------------------------------------------------ reloj del plan y tiempo de conducción como rango

const SAL_MADRID = instanteMadrid("2026-11-28T08:00");
const cargadorTexto = { nombre: "Villagonzalo, El Alfoz", operador: "Zunder", potenciaKw: 350, tomasCc: 4 };
const parada = (extra = {}) => ({
  cargador: cargadorTexto, enDestino: false, km: 152, desvioKm: 2, llegaPct: 12.4, salePct: 64, kwhBateria: 37, minutosCarga: 19, euros: 28.5, ...extra,
});
const planCon = (extra = {}) => ({
  paradas: [parada()], minutosTotal: 275, minutosCargar: 38, euros: 52.4, ...extra,
});

test("parada con hora: «llegas a las 10:42 con 12 %»; sin hora, «llegas con 12 %» como siempre", () => {
  const con = textoParada(parada({ llegadaMs: instanteMadrid("2026-11-28T10:42"), salidaMs: instanteMadrid("2026-11-28T11:11") }), 405, { salidaMs: SAL_MADRID });
  assert.equal(sn(con.detalle), "350 kW · 4 cargadores · km 152 de 405 · llegas a las 10:42 con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 € · desvío 2 km");
  assert.equal(sn(con.texto), `Villagonzalo, El Alfoz (Zunder) · ${sn(con.detalle)}`);
  const sin = textoParada(parada({ llegadaMs: null }), 405);
  assert.equal(sn(sin.detalle), "350 kW · 4 cargadores · km 152 de 405 · llegas con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 € · desvío 2 km");
  assert.equal(sn(textoParada(parada(), 405).detalle), sn(sin.detalle), "sin el campo, igual");
  // la carga en el destino también lleva la hora
  const dest = textoParada(parada({ enDestino: true, llegadaMs: instanteMadrid("2026-11-28T17:05") }), 405, { salidaMs: instanteMadrid("2026-11-28T17:00") });
  assert.match(sn(dest.texto), /^Carga en el destino, antes de volver: Villagonzalo, El Alfoz \(Zunder\) · .* · llegas a las 17:05 con 12 % · /);
});

test("totales con llegada: «… · llegada hacia las 13:10»; sin ella, el texto de siempre", () => {
  const con = textoTotales(planCon({ salidaMs: SAL_MADRID, llegadaMs: instanteMadrid("2026-11-28T13:10") }));
  assert.equal(sn(con), "1 parada · viaje 4 h 35 min (cargando 38 min) · 52,40 € · llegada hacia las 13:10");
  assert.equal(sn(textoTotales(planCon({ llegadaMs: null }))), "1 parada · viaje 4 h 35 min (cargando 38 min) · 52,40 €");
  assert.equal(sn(textoTotales(planCon())), "1 parada · viaje 4 h 35 min (cargando 38 min) · 52,40 €");
});

test("llegada pasada la medianoche: la hora lleva el día y el mes (Madrid) si es otro día que la salida", () => {
  const salida = instanteMadrid("2026-11-28T20:00");
  assert.equal(horaConDia(instanteMadrid("2026-11-28T23:59"), salida), "23:59");
  assert.equal(horaConDia(instanteMadrid("2026-11-29T00:15"), salida), "00:15 (29/11)");
  assert.equal(horaConDia(instanteMadrid("2026-12-01T09:00"), salida), "09:00 (01/12)");
  assert.equal(horaConDia(instanteMadrid("2026-11-29T00:15")), "00:15", "sin referencia, solo la hora");
  assert.equal(horaConDia(instanteMadrid("2026-11-28T07:00"), salida), "07:00", "nunca marca un día anterior");
  const p = textoParada(parada({ llegadaMs: instanteMadrid("2026-11-29T00:15") }), 405, { salidaMs: salida });
  assert.match(sn(p.detalle), /llegas a las 00:15 \(29\/11\) con 12 %/);
  const t = textoTotales(planCon({ salidaMs: salida, llegadaMs: instanteMadrid("2026-11-29T00:40") }));
  assert.match(sn(t), /· llegada hacia las 00:40 \(29\/11\)$/);
  // el cambio de año
  assert.equal(horaConDia(instanteMadrid("2027-01-01T00:30"), instanteMadrid("2026-12-31T22:00")), "00:30 (01/01)");
});

test("tiempo de conducción: rango si las dos cifras difieren al menos un minuto, una sola si coinciden", () => {
  const r = (lento, base = 3 + 40 / 60) => ({ tCondH: base, tCondLentoH: lento });
  assert.equal(sn(duracionRango(r(4))), "3 h 40 min – 4 h");
  assert.equal(sn(duracionRango(r(4 + 5 / 60))), "3 h 40 min – 4 h 5 min");
  assert.ok(hayRangoTiempo(r(3 + 41 / 60)), "justo un minuto más: rango");
  assert.equal(sn(duracionRango(r(3 + 41 / 60))), "3 h 40 min – 3 h 41 min");
  assert.ok(!hayRangoTiempo(r(3 + 40.9 / 60)), "menos de un minuto: una cifra");
  assert.equal(sn(duracionRango(r(3 + 40.9 / 60))), "3 h 40 min");
  assert.equal(sn(duracionRango(r(3 + 40 / 60))), "3 h 40 min", "coinciden");
  assert.equal(sn(duracionRango({ tCondH: 3 + 40 / 60 })), "3 h 40 min", "sin tCondLentoH (resultados de antes), como siempre");
  assert.ok(!hayRangoTiempo(undefined));
});

test("la nota del tiempo de conducción explica las dos cifras del rango", () => {
  assert.match(NOTA_TIEMPO, /primera cifra .* velocidad que has elegido; la segunda, con las velocidades habituales de cada vía/);
});


test("de punta a punta: una ruta con vEstimada por debajo de la velocidad usada da un rango real; sin ella, una cifra", () => {
  const corre = (vEstimada) => simularEscenarios({
    tramos: tramosSinteticos(100, { vEstimada }), P, velocidad: { relativa: 100, maxima: 100 }, meteo: meteoFija({ T: 10 }), salidaMs: SALIDA, soc0: 95, masaKg: masa(P),
  }).previsto;
  const lenta = corre(80);
  assert.equal(sn(duracionRango(lenta)), "1 h – 1 h 15 min");
  const rapida = corre(120);
  assert.equal(sn(duracionRango(rapida)), "1 h");
  assert.equal(lenta.tCondH, rapida.tCondH);
  assert.equal(lenta.socFin, rapida.socFin, "la batería no cambia");
});
