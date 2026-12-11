// Pruebas de js/vista.js (cifras y textos de pantalla) y de js/grafico.js (SVG), sin red ni DOM.
//   node --test tests/vista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  numero, leerNumero, duracion, hora, pctAbajo, pctArriba, pctFalta, rangoTemperatura, etiquetaVeredicto, tituloTrayecto,
  distanciaTiempo, fuenteTiempo, lineaPeso, textosTrayecto, tablaDetalle, definicionVeredicto, descripcionGrafico, NB,
  horaConDia, duracionRango, hayRangoTiempo, notaTiempo, NOTA_TIEMPO, textoParada, textoTotales, textosPlan, textoSalidaIndicada, NOTA_CARGA_PROPIA,
} from "../js/vista.js";
import { graficoSvg } from "../js/grafico.js";
import { parametros, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { evaluarViaje } from "../js/veredicto.js";
import { MARGEN_RUTA } from "../js/contrato.js";
import { instanteMadrid } from "../js/meteo.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));
const SALIDA = instanteMadrid("2026-11-28T08:00");
const sn = (s) => s.replaceAll(NB, " "); // para comparar sin espacios duros

// ---- ayudantes: viajes reales del motor sobre rutas sintéticas (nada inventado a mano salvo donde se dice)
function args({ km, soc0, minimo = 0, dhTotal = 0, T = 10, crucero = 120, salidaMs = SALIDA }) {
  return { tramos: tramosSinteticos(km, { dhTotal }), P, crucero, meteo: meteoFija({ T }), salidaMs, soc0, masaKg: masa(P), minimo };
}
function trayecto(id, evaluacion, km, extra = {}) {
  const [de, a] = id === "ida" ? ["Bilbao", "Burgos"] : ["Burgos", "Bilbao"];
  return { id, de: { nombre: de }, a: { nombre: a }, salidaMs: SALIDA, km, evaluacion, meteoFuente: "prevision", meteoOrientativo: false, avisos: [], ...extra };
}
function ida(opts) {
  return trayecto("ida", evaluarViaje({ ida: args(opts) }).ida, opts.km);
}
// primer soc0 (de 99 hacia abajo, de 0,5 en 0,5) con el veredicto pedido y que se pueda arreglar saliendo con ≤ 99 %
function buscar(veredicto, opts) {
  for (let s = 99; s >= 0; s -= 0.5) {
    const t = ida({ ...opts, soc0: s });
    const ev = t.evaluacion;
    if (ev.veredicto === veredicto && (veredicto !== "necesaria" || ev.salirCon.adverso <= 99)) return t;
  }
  throw new Error(`no hay caso ${veredicto}`);
}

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

test("redondeo: lo que queda hacia abajo, lo que falta hacia arriba y nunca «0 %» si falta algo", () => {
  assert.equal(sn(pctAbajo(38.9)), "38 %");
  assert.equal(sn(pctAbajo(37.9999999999)), "38 %"); // ruido de coma flotante, no un 37
  assert.equal(sn(pctAbajo(-0.3)), "-1 %");          // un socMin de −0,3 no puede mostrarse como «0 %»
  assert.equal(sn(pctArriba(38.1)), "39 %");
  assert.equal(sn(pctArriba(38.0000000001)), "38 %");
  assert.equal(sn(pctFalta(0.4)), "1 %");
  assert.equal(sn(pctFalta(1e-12)), "1 %");
  assert.equal(sn(pctFalta(2)), "2 %");
  assert.equal(sn(pctFalta(2.01)), "3 %");
});

test("etiquetas, título, fuente del tiempo y peso de cálculo", () => {
  assert.deepEqual(["sin_carga", "recomendada", "necesaria"].map(etiquetaVeredicto), ["Sin carga", "Carga recomendada", "Carga necesaria"]);
  const t = ida({ km: 100, soc0: 95 });
  assert.equal(tituloTrayecto(t), "Ida · Bilbao → Burgos · 08:00");
  assert.match(sn(distanciaTiempo(t)), /^100 km · ≈ \d( h \d+ min| h|)/);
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

// ------------------------------------------------------------------------------------------ textos por veredicto

test("sin carga: «Llegas con X %» y la cifra con más frío y viento desfavorable, sin hueco ni palancas", () => {
  const t = ida({ km: 100, soc0: 95 });
  assert.equal(t.evaluacion.veredicto, "sin_carga");
  const x = textosTrayecto(t);
  assert.equal(x.etiqueta, "Sin carga");
  const c = Math.floor(t.evaluacion.central.socFin);
  const a = Math.floor(t.evaluacion.adverso.socFin);
  assert.equal(sn(x.principal), `Llegas con ${c} %`);
  assert.equal(sn(x.secundaria), `Con más frío y viento desfavorable, ${a} %.`);
  assert.equal(x.hueco, null);
  assert.deepEqual(x.palancas, []);
});

test("carga recomendada: llega con lo previsto y se dice cuánto falta con más frío y viento desfavorable (el hueco central es 0)", () => {
  const t = buscar("recomendada", { km: 240 });
  const x = textosTrayecto(t);
  assert.equal(t.evaluacion.hueco, 0);
  assert.equal(x.etiqueta, "Carga recomendada");
  assert.match(sn(x.principal), /^Llegas con \d+ %$/);
  assert.match(sn(x.secundaria), /^Con más frío y viento desfavorable no llegas: te faltaría [1-9]\d* %\.$/);
  const falta = Math.max(1, Math.ceil(MARGEN_RUTA - t.evaluacion.adverso.socMin - 1e-9));
  assert.ok(sn(x.secundaria).includes(`te faltaría ${falta} %`));
  assert.equal(x.hueco, null);
  assert.equal(x.palancas.length, 2);
});

test("carga necesaria: «Sal de X con al menos N %», el hueco, el km donde se acaba y las dos palancas", () => {
  const t = buscar("necesaria", { km: 240 });
  const x = textosTrayecto(t);
  const ev = t.evaluacion;
  assert.equal(x.etiqueta, "Carga necesaria");
  const n = Math.ceil(ev.salirCon.central - 1e-9);
  assert.equal(sn(x.principal), `Sal de Bilbao con al menos ${n} %`);
  assert.equal(sn(x.secundaria), `Con más frío y viento desfavorable, ${Math.ceil(ev.salirCon.adverso - 1e-9)} %.`);
  assert.equal(sn(x.hueco), `Te falta ${Math.max(1, Math.ceil(ev.hueco - 1e-9))} %.`);
  assert.match(sn(x.explicacion), /^Con el \d+ % con el que sales bajas del 10 % en el km \d+ de 240\.$/);
  assert.equal(x.palancas.length, 2);
  assert.match(sn(x.palancas[0]), /^Saliendo con el 100 % llegas con \d+ % \(\d+ % con más frío y viento desfavorable\)\.$/);
  assert.match(sn(x.palancas[1]), /^Yendo un 10 % más despacio en autovía y carretera, (llegas con \d+ %|no llegas, te faltaría \d+ %) \(.* con más frío y viento desfavorable\)\.$/);

  // Cierra el círculo: saliendo con el N % que dice el texto, el viaje central llega
  const de_nuevo = evaluarViaje({ ida: args({ km: 240, soc0: n }) }).ida;
  assert.notEqual(de_nuevo.veredicto, "necesaria");
});

test("la palanca de salir al 100 % usa el punto más bajo y se omite si ya sales al 100 %", () => {
  const t = buscar("necesaria", { km: 240 });
  const al100 = evaluarViaje({ ida: args({ km: 240, soc0: 100 }) }).ida;
  const x = textosTrayecto(t);
  assert.ok(sn(x.palancas[0]).includes(`llegas con ${Math.floor(al100.central.socFin + 1e-9)} %`));
  const lleno = ida({ km: 400, soc0: 100 });
  assert.notEqual(lleno.evaluacion.veredicto, "sin_carga");
  assert.ok(textosTrayecto(lleno).palancas.every((p) => !p.startsWith("Saliendo con el 100")));
});

test("la palanca de ir más despacio sale también con crucero bajo (se mide contra la velocidad elegida)", () => {
  const t = buscar("necesaria", { km: 300, crucero: 90 });
  assert.equal(t.evaluacion.palancas.masDespacio.pct, 10);
  assert.equal(textosTrayecto(t).palancas.length, 2);
});

test("si salir lleno tampoco basta, no se dice «Sal con al menos 112 %»", () => {
  const t = ida({ km: 700, soc0: 100 });
  assert.ok(t.evaluacion.salirCon.central > 100);
  const x = textosTrayecto(t);
  const falta = Math.max(1, Math.ceil(MARGEN_RUTA - t.evaluacion.palancas.salirCon100.socMinCentral - 1e-9));
  assert.equal(sn(x.principal), `Ni saliendo con el 100 % llegas: te faltaría ${falta} %`);
  // con más frío y viento desfavorable: lo que habría que cargar con la batería con la que sales, nunca menos que lo que falta con el tiempo previsto
  const m2 = sn(x.secundaria).match(/^Con más frío y viento desfavorable, tendrás que cargar al menos un (\d+) % más\.$/);
  assert.ok(m2, x.secundaria);
  assert.ok(Number(m2[1]) >= Number(sn(x.hueco).match(/(\d+) %/)[1]), `${x.secundaria} · ${x.hueco}`);
  assert.ok(!/al menos/.test(x.principal));
  assert.equal(sn(x.hueco).startsWith("Te falta "), true);
});

test("ida que no llega: la vuelta no habla de «el −5 % que queda»", () => {
  const v = evaluarViaje({ ida: args({ km: 600, soc0: 95 }), vuelta: args({ km: 600, soc0: 0 }) });
  assert.ok(v.ida.central.socFin < 0);
  const x = textosTrayecto(trayecto("vuelta", v.vuelta, 600));
  assert.match(x.explicacion, /^Esta vuelta cuenta con que cargues en el destino/);
  for (const campo of [x.principal, x.secundaria, x.explicacion, ...x.palancas]) assert.ok(!/-\d/.test(campo ?? ""), campo);
});

test("vuelta con batería de la ida: «que queda de la ida»", () => {
  const v = evaluarViaje({ ida: args({ km: 200, soc0: 95 }), vuelta: args({ km: 200, soc0: 0 }) });
  assert.equal(v.vuelta.veredicto, "necesaria");
  const x = textosTrayecto(trayecto("vuelta", v.vuelta, 200));
  assert.match(sn(x.principal), /^Sal de Burgos con al menos \d+ %$/);
  assert.match(sn(x.explicacion), /^Con el \d+ % que queda de la ida bajas del 10 % en el km \d+ de 200\.$/);
});

test("con mínimo, las frases lo dicen", () => {
  const sin = ida({ km: 100, soc0: 95, minimo: 20 });
  assert.equal(sin.evaluacion.veredicto, "sin_carga");
  assert.match(sn(textosTrayecto(sin, { minimo: 20 }).principal), /^Llegas con \d+ % \(tu mínimo es 20 %\)$/);

  const nec = buscar("necesaria", { km: 200, minimo: 20 });
  const x = textosTrayecto(nec, { minimo: 20 });
  assert.match(sn(x.principal), /^Sal de Bilbao con al menos \d+ % para llegar con un mínimo de 20 %$/);
  assert.match(sn(x.explicacion), /^(Con el \d+ % con el que sales bajas del 10 % en el km \d+ de 200|Llegas con \d+ %, por debajo de tu mínimo \(20 %\))\.$/);
  assert.match(sn(x.palancas[0]), /^Saliendo con el 100 % (llegas con|no llegas)/);

  const rec = buscar("recomendada", { km: 200, minimo: 20 });
  assert.match(sn(textosTrayecto(rec, { minimo: 20 }).secundaria), /^Con más frío y viento desfavorable no llegas: te faltaría \d+ %\.$/);
});

test("el texto no contradice al veredicto en la frontera (valores a mano)", () => {
  const base = (over) => ({
    id: "ida", de: { nombre: "A" }, a: { nombre: "B" }, salidaMs: SALIDA, km: 100, meteoFuente: "prevision", avisos: [],
    evaluacion: {
      central: { socNodo: [50, 20, -0.3], kmNodo: [0, 60, 100], socMin: -0.3, socFin: -0.3, tCondH: 1, ...over.central },
      adverso: { socNodo: [50, 10, -8], kmNodo: [0, 60, 100], socMin: -8, socFin: -8, tCondH: 1, ...over.adverso },
      veredicto: "necesaria", hueco: 0.3,
      salirCon: { central: 50.3, adverso: 58.01 },
      palancas: { salirCon100: { socMinCentral: 40, socFinCentral: 40, socMinAdverso: 30, socFinAdverso: 30 }, masDespacio: null },
    },
  });
  const x = textosTrayecto(base({}));
  assert.equal(sn(x.hueco), "Te falta 1 %.");                  // 0,3 → 1, nunca «0 %»
  assert.equal(sn(x.principal), "Sal de A con al menos 51 %"); // 50,3 → 51
  assert.equal(sn(x.secundaria), "Con más frío y viento desfavorable, 59 %."); // 58,01 → 59 (hacia arriba)
  const ruido = base({});
  ruido.evaluacion.salirCon.adverso = 58.0000000001; // ruido de coma flotante: sigue siendo 58
  assert.equal(sn(textosTrayecto(ruido).secundaria), "Con más frío y viento desfavorable, 58 %.");
  assert.ok(textosTrayecto(base({})).explicacion.includes("km"));
  const casi = base({});
  casi.evaluacion.hueco = 1e-12;
  assert.equal(sn(textosTrayecto(casi).hueco), "Te falta 1 %.");
});

// ------------------------------------------------------------------------------------------ tabla y definición

test("tabla de detalle: seis filas por trayecto, con «no llega» marcado como alerta", () => {
  const v = evaluarViaje({ ida: args({ km: 200, soc0: 95 }), vuelta: args({ km: 200, soc0: 0 }) });
  const trayectos = [trayecto("ida", v.ida, 200), trayecto("vuelta", v.vuelta, 200)];
  const tabla = tablaDetalle(trayectos);
  assert.deepEqual(tabla.columnas, ["Ida", "Vuelta"]);
  assert.equal(tabla.filas.length, 6);
  assert.deepEqual(tabla.filas.map((f) => f.etiqueta), [
    "Distancia · desnivel", "Tiempo · velocidad media", "Temperatura", "Consumo (previsto · con más frío y viento desfavorable)",
    "Energía (previsto · con más frío y viento desfavorable)", "Batería al llegar (previsto · con más frío y viento desfavorable)",
  ]);
  assert.match(sn(tabla.filas[0].celdas[0].texto), /^200 km · sube 0 m, baja 0 m$/);
  assert.match(sn(tabla.filas[3].celdas[0].texto), /^\d+,\d · \d+,\d kWh\/100 km$/);
  const bat = tabla.filas[5].celdas;
  assert.equal(bat[0].alerta, false);
  assert.equal(bat[1].alerta, true);
  assert.match(bat[1].texto, /no llega/);
  assert.ok(!/mal tiempo/i.test(JSON.stringify(tabla)));
});

test("la definición del veredicto son dos líneas, con las cifras del contrato y sin «mal tiempo»", () => {
  const d = definicionVeredicto().map(sn);
  assert.deepEqual(d, [
    "Más frío y viento desfavorable: 5 °C menos y 10 km/h más de viento de cara.",
    "Sin carga: llegas incluso así · Recomendada: solo con el tiempo previsto · Necesaria: no llegas.",
  ]);
  assert.ok(!/mal tiempo/i.test(d.join(" ")));
});

test("texto alternativo del gráfico: cifras de cada trayecto", () => {
  const v = evaluarViaje({ ida: args({ km: 200, soc0: 95 }), vuelta: args({ km: 200, soc0: 0 }) });
  const trayectos = [trayecto("ida", v.ida, 200), trayecto("vuelta", v.vuelta, 200)];
  const d = sn(descripcionGrafico(trayectos));
  assert.match(d, /^Batería a lo largo del viaje\. Ida: sale con 95 %, llega a Burgos con \d+ % \(.* con más frío y viento desfavorable\)\. Vuelta: sale con \d+ %/);
  assert.match(d, /Vuelta: .* y no llega: la batería baja del 10 % en el km \d+ de 200\./);
  assert.ok(!/mal tiempo/i.test(d));
});

// ------------------------------------------------------------------------------------------ gráfico

function viajeConDatos() {
  const mk = (km, dhTotal) => args({ km, soc0: 0, dhTotal });
  const v = evaluarViaje({ ida: { ...mk(160, 800), soc0: 95 }, vuelta: mk(160, -800) });
  const tramos = (km, dh) => tramosSinteticos(km, { dhTotal: dh, alt0: dh > 0 ? 20 : 820 });
  return [trayecto("ida", v.ida, 160, { tramos: tramos(160, 800) }), trayecto("vuelta", v.vuelta, 160, { tramos: tramos(160, -800) })];
}

test("gráfico: SVG accesible con las dos curvas, la altitud, la línea del 0 %, la marca del destino y «sin batería»", () => {
  const trayectos = viajeConDatos();
  const svg = graficoSvg(trayectos, { ancho: 390, minimo: 0 });
  assert.match(svg, /^<svg [^>]*role="img"/);
  assert.match(svg, /aria-label="Batería a lo largo del viaje\./);
  assert.ok(svg.includes("sin batería"));
  assert.ok(svg.includes('data-serie="central"') && svg.includes('data-serie="adverso"'));
  assert.ok(svg.includes('data-serie="altitud"'));
  assert.ok(svg.includes('data-marca="destino"'));
  assert.ok(svg.includes('data-linea="cero"'));
  assert.ok(!svg.includes('data-linea="minimo"'));
  assert.ok(svg.includes('stroke-dasharray'), "el escenario adverso va discontinuo");
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
  assert.match(svg, /viewBox="0 0 390 /);
});

test("gráfico: con mínimo dibuja su segmento corto al final del eje; solo ida no lleva marca de destino", () => {
  const [t] = viajeConDatos();
  const svg = graficoSvg([t], { ancho: 720, minimo: 20 });
  assert.ok(svg.includes('data-linea="minimo"'));
  assert.ok(sn(svg).includes("mínimo al llegar 20 %"));
  assert.ok(!svg.includes('data-marca="destino"'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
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
  // textosPlan los une: la parada usa la salida del plan como referencia del día
  const x = textosPlan(planCon({ salidaMs: SAL_MADRID, llegadaMs: instanteMadrid("2026-11-28T13:10"), paradas: [parada({ llegadaMs: instanteMadrid("2026-11-28T10:42") })] }), { pago: "toyota_go", kmTotal: 405 });
  assert.match(sn(x.paradas[0].texto), /llegas a las 10:42 con 12 %/);
  assert.match(sn(x.totales), /llegada hacia las 13:10$/);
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

test("distanciaTiempo, tabla y nota del tiempo con rango; con una sola cifra, como siempre y sin nota", () => {
  const t = ida({ km: 100, soc0: 95 });
  const conRango = (lento) => ({ ...t, evaluacion: { ...t.evaluacion, central: { ...t.evaluacion.central, tCondH: 164 / 60, tCondLentoH: lento } } });
  const rango = conRango(4);
  assert.equal(sn(distanciaTiempo(rango)), "100 km · ≈ 2 h 44 min – 4 h");
  const fila = tablaDetalle([rango]).filas[1];
  assert.equal(fila.etiqueta, "Tiempo · velocidad media");
  assert.match(sn(fila.celdas[0].texto), /^2 h 44 min – 4 h · \d+ km\/h$/);
  assert.equal(notaTiempo([rango]), NOTA_TIEMPO);
  assert.match(NOTA_TIEMPO, /primera cifra .* velocidad que has elegido; la segunda, con las velocidades habituales de cada vía/);
  const una = conRango(164 / 60);
  assert.equal(sn(distanciaTiempo(una)), "100 km · ≈ 2 h 44 min");
  assert.match(sn(tablaDetalle([una]).filas[1].celdas[0].texto), /^2 h 44 min · \d+ km\/h$/);
  assert.equal(notaTiempo([una]), null);
  assert.equal(notaTiempo([una, rango]), NOTA_TIEMPO, "basta con que un trayecto tenga rango");
  // la velocidad media es la de siempre (con la cifra de la velocidad elegida), con o sin rango
  assert.equal(tablaDetalle([rango]).filas[1].celdas[0].texto.split(" · ")[1], tablaDetalle([una]).filas[1].celdas[0].texto.split(" · ")[1]);
});

test("de punta a punta: una ruta con vEstimada por debajo de la velocidad usada da un rango real; sin ella, una cifra", () => {
  const lenta = { tramos: tramosSinteticos(100, { vEstimada: 80 }), P, crucero: 100, meteo: meteoFija({ T: 10 }), salidaMs: SALIDA, soc0: 95, masaKg: masa(P), minimo: 0 };
  const t = trayecto("ida", evaluarViaje({ ida: lenta }).ida, 100);
  assert.equal(sn(distanciaTiempo(t)), "100 km · ≈ 1 h – 1 h 15 min");
  const rapida = trayecto("ida", evaluarViaje({ ida: { ...lenta, tramos: tramosSinteticos(100, { vEstimada: 120 }) } }).ida, 100);
  assert.equal(sn(distanciaTiempo(rapida)), "100 km · ≈ 1 h");
  assert.equal(t.evaluacion.central.tCondH, rapida.evaluacion.central.tCondH);
  assert.equal(t.evaluacion.central.socFin, rapida.evaluacion.central.socFin, "la batería no cambia");
});

// ------------------------------------------------------------------------------------------------ «Salgo de vuelta con N %»

const viajeConVuelta = (socVuelta, { km = 200, minimo = 0 } = {}) => {
  const v = evaluarViaje({ ida: args({ km, soc0: 95, minimo }), vuelta: args({ km, soc0: 0, minimo }), socVuelta });
  return { ida: trayecto("ida", v.ida, km), vuelta: trayecto("vuelta", v.vuelta, km) };
};

test("«Salgo de vuelta con» vacío: los textos de la vuelta son los de siempre (deepEqual) y no hay nota", () => {
  const hoy = viajeConVuelta(null).vuelta;
  const x = textosTrayecto(hoy);
  assert.deepEqual(textosTrayecto(hoy, { socVuelta: null }), x);
  assert.deepEqual(textosTrayecto(hoy, { socVuelta: undefined }), x);
  assert.ok(!("nota" in x));
  assert.match(sn(x.explicacion), /^Con el \d+ % que queda de la ida bajas del 10 % en el km \d+ de 200\.$/);
  // la ida ignora el campo: no es suyo
  const ida = viajeConVuelta(null).ida;
  assert.deepEqual(textosTrayecto(ida, { socVuelta: 50 }), textosTrayecto(ida));
});

test("«Salgo de vuelta con» N: la tarjeta de la vuelta dice «La vuelta sale con el N % que has indicado.» y, una vez, lo que no se cuenta", () => {
  assert.equal(sn(textoSalidaIndicada(62.5)), "La vuelta sale con el 62,5 % que has indicado.");
  const t = viajeConVuelta(40).vuelta;
  assert.equal(t.evaluacion.veredicto, "necesaria");
  const x = textosTrayecto(t, { socVuelta: 40 });
  assert.match(sn(x.explicacion), /^La vuelta sale con el 40 % que has indicado\. Bajas del 10 % en el km \d+ de 200\.$/);
  assert.ok(!/queda de la ida|cargues en el destino/.test(JSON.stringify(x)), "ningún texto habla de la batería que deja la ida");
  assert.equal(x.nota, NOTA_CARGA_PROPIA);
  assert.match(x.nota, /La energía y el coste de esa carga en el destino no se cuentan: la app no conoce su precio\./);
  // lo que hay que subir es el campo, no «sal con más batería» a secas
  assert.match(sn(x.principal), /^Sal de Burgos con al menos \d+ % \(súbelo en «Salgo de vuelta con»\)$/);
  assert.match(sn(x.palancas[0]), /^Con «Salgo de vuelta con» al 100 %, (llegas con \d+ %|no llegas, te faltaría \d+ %) \(/);
  assert.ok(x.palancas.every((p) => !/^Saliendo con el 100/.test(sn(p))));
  // la ida no lleva nota ni la menciona
  const xi = textosTrayecto(viajeConVuelta(40).ida, { socVuelta: 40 });
  assert.ok(!("nota" in xi));
});

test("«Salgo de vuelta con» N: sin carga o recomendada, la tarjeta también lo dice; con 0 % sale por debajo del margen; con mínimo, lo explica", () => {
  const sin = viajeConVuelta(100, { km: 100 }).vuelta;
  assert.equal(sin.evaluacion.veredicto, "sin_carga");
  const x = textosTrayecto(sin, { socVuelta: 100 });
  assert.equal(sn(x.explicacion), "La vuelta sale con el 100 % que has indicado.");
  assert.equal(x.nota, NOTA_CARGA_PROPIA);
  assert.match(sn(x.principal), /^Llegas con \d+ %$/);
  const cero = textosTrayecto(viajeConVuelta(0).vuelta, { socVuelta: 0 });
  assert.equal(sn(cero.explicacion), "La vuelta sale con el 0 % que has indicado. Está por debajo del margen del 10 %.");
  assert.ok(!/la ida no llega/.test(cero.explicacion), "con 0 % no se dice que «la ida no llega»");
  // solo falla el mínimo al llegar
  let solo = null;
  for (let n = 60; n <= 100 && !solo; n += 1) {
    const t = viajeConVuelta(n, { km: 100, minimo: 60 }).vuelta;
    if (t.evaluacion.veredicto === "necesaria" && !textosTrayecto(t, { minimo: 60, socVuelta: n }).explicacion.includes("Bajas del")) solo = { t, n };
  }
  assert.ok(solo, "hay un caso de solo mínimo");
  const xm = textosTrayecto(solo.t, { minimo: 60, socVuelta: solo.n });
  assert.match(sn(xm.explicacion), /^La vuelta sale con el \d+ % que has indicado\. Llegas con \d+ %, por debajo de tu mínimo \(60 %\)\.$/);
});
