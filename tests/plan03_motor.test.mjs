// Plan 03 (motor): la carga se elige por viaje: filtro de redes, prioridad exacta («tiempo» | «paradas») con la otra opción, tarjetas («solo» | «flexible»), sugerencias y la línea de órdenes
// (docs/CONTRATO.md § «Plan 02» → «Plan 03»). Barcelona grabada (tests/casos/plan02/) y rectas sintéticas; las tarjetas son las de PRUEBA de tests/casos/plan02/tarjetas_prueba.json
// (no el catálogo real de datos/tarjetas.json).
//   node --test tests/plan03_motor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje, evaluarViaje, alternativasDeParada as alternativas, cargarDatosCarga, redesDeDatos, tarjetasValidas } from "../js/calculo.js";
import { aplicarSugerencia, ajustesEfectivos, ajustesGuardadosDe, CARGA_VIAJE_DEFECTO, fijarParada as fijar } from "../js/ajustes.js";
import { textoAlternativa, TEXTO_PRIORIDAD } from "../js/vista.js";
import { parametros, simular, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { simularEscenarios } from "../js/veredicto.js";
import { planificar, redesDeCargador, enRedes, tarjetaValeEn, tarifaTarjeta } from "../js/carga.js";
import { MIN_POR_PARADA, PENALIZACION_TARJETA_MIN } from "../js/contrato.js";
import {
  leerArgumentos, ajustesDeArgumentos, canonizarAjustes, redesDeArgumentos, tarjetasDeArgumentos, modoTarjetasDeArgumentos, imprimirResultado, lineaOtraPrioridad, lineaPago, cabeceraAjustes,
} from "../cli/calcular.mjs";
import { servidorGrabado, depsGrabadas, leerDatosCarga, ENTRADAS, SALIDA, VUELTA } from "./casos/plan02/servidor.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const leer = (ruta) => JSON.parse(readFileSync(join(aqui, "..", ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const DATOS_BASE = await leerDatosCarga();
const FICHERO_TARJETAS = leer("tests/casos/plan02/tarjetas_prueba.json");
const TARJETAS = tarjetasValidas(FICHERO_TARJETAS);
const DATOS = { ...DATOS_BASE, tarjetas: TARJETAS };
const GALLUR = "censo-2XQSM9OR0LVTTBHT8LMN";
const FRAGA = "censo-JWTK8JHHUVJSAJE5EXVI";

// ---------------------------------------------------------------------------------------------------- ayudantes

/** Los ajustes de un viaje (las tres capas): `general`, `viaje` y `solo` pisan lo de fábrica. La carga (prioridad, redes, tarjetas…) va en `viaje`; redes preferidas y tarjetas, en `general`. */
const ajustes = (general = {}, viaje = {}, solo = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, margen: 10, ...general },
  viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: solo,
});
async function obtener(entrada) {
  return obtenerViaje(entrada, { ...depsGrabadas(P, servidorGrabado()), datosCarga: DATOS });
}
const BARCELONA = await obtener(ENTRADAS.barcelona());
const BARCELONA_IV = await obtener(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: VUELTA }));
const ids = (r) => r.paradas.map((p) => p.id);
const redesDe = (p) => redesDeCargador(p.cargador);
const cerca = (a, b, tol = 1e-6, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const ev = (aj, obtenido = BARCELONA, datos = DATOS) => evaluarViaje(obtenido, aj, datos).trayectos[0];

// Rectas sintéticas, como tests/carga.test.mjs
const KM_GRADO = 111.195;
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const meteoSint = meteoFija({ T: 8, v: 0, d: 0, p: 0 });
function ruta(km) {
  return tramosSinteticos(km, { v: 100 }).map((t) => ({ ...t, lat: 40 + (t.km0 + t.L / 2000) / KM_GRADO, lon: -3 }));
}
const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null, directo: null };
function cargador(id, km, { potencia = 350, precios = { directo: 0.6 }, operador = "Otra", off = 0 } = {}) {
  const lat = 40 + km / KM_GRADO;
  return { id, nombre: `Cargador ${id}`, operador, lat, lon: -3 + off / (KM_GRADO * Math.cos((lat * Math.PI) / 180)), via: "prueba", potenciaKw: potencia, tomasCc: 4, precios: { ...sinPrecios, ...precios } };
}
const KWH_KM = simular({ tramos: ruta(100), P, velocidad: { relativa: 100, maxima: null }, meteo: meteoSint, salidaMs: SAL, soc0: 100, masaKg: masa(P) }).kwh / 100;
const kmPara = (pct) => ((pct / 100) * BAT) / KWH_KM;
const en = (gasto, pct) => kmPara((gasto * pct) / 100);
/** Argumentos de `planificar` para una recta que gasta `gasto` %. */
function caso({ gasto, soc0 = 70, cargadores, minimo = 25, ...resto }) {
  const tramos = ruta(kmPara(gasto));
  const escenario = simularEscenarios({ tramos, P, velocidad: { relativa: 100 }, meteo: meteoSint, salidaMs: SAL, soc0, masaKg: masa(P) }).previsto;
  return { tramos, escenario, soc0, cargadores, curva: CURVA, pago: "directo", minimo, P, ...resto };
}
const tarjeta = (id, redes, precios = { porDefecto: 0.4, porRed: {} }) => ({ id, nombre: `Tarjeta ${id}`, tipo: "red", redes, precios, cuota: null, fuente: "https://example.org", fecha: "2026-12-16" });

// ---------------------------------------------------------------------------------------------------- redes de los datos

test("redesDeDatos: las redes de la lista revisada y del censo, de más a menos sitios (la pantalla usa las 12 primeras y todas para buscar); una estación de dos redes suma en las dos", async () => {
  const redes = redesDeDatos(DATOS);
  assert.ok(redes.length >= 30, `${redes.length} redes (el recorte de las rutas grabadas)`);
  assert.deepEqual(redes.slice(0, 3).map((r) => r.nombre).sort(), ["Endesa", "Iberdrola", "Repsol"]);
  for (let i = 1; i < redes.length; i++) assert.ok(redes[i - 1].sitios >= redes[i].sitios, "orden por sitios");
  assert.equal(new Set(redes.map((r) => r.nombre)).size, redes.length, "sin repetidos");
  assert.ok(redes.every((r) => r.nombre === r.nombre.trim() && !r.nombre.includes(" | ")));
  assert.ok(redes.find((r) => r.nombre === "bp pulse").sitios > 50, "«Iberdrola | bp pulse» suma en las dos");
  const lista = [...DATOS.cargadores, ...DATOS.censo];
  assert.equal(redes.find((r) => r.nombre === "Iberdrola").sitios, lista.filter((c) => redesDeCargador(c).includes("Iberdrola")).length);
  assert.deepEqual(redesDeDatos(null), []);
  assert.equal(redesDeDatos(DATOS), redesDeDatos(DATOS), "una vez por datos");
  // las cifras exactas, contra los datos CONGELADOS de las pruebas (el recorte de las rutas grabadas): no dependen del mes del censo
  assert.equal(redes.length, 39);
  assert.deepEqual(redes.slice(0, 4), [{ nombre: "Repsol", sitios: 145 }, { nombre: "Iberdrola", sitios: 142 }, { nombre: "Endesa", sitios: 94 }, { nombre: "bp pulse", sitios: 51 }]);
  // los datos de verdad (lista revisada y censo de datos/) cambian cada mes: solo lo que no depende del mes. El buscador de la pantalla tiene que ofrecer todas las redes del censo, las mayores primero
  const reales = await cargarDatosCarga(async (ruta) => leer(ruta));
  const todas = redesDeDatos(reales);
  const lista2 = [...reales.cargadores, ...reales.censo];
  assert.deepEqual(new Set(todas.map((r) => r.nombre)), new Set(lista2.flatMap((c) => redesDeCargador(c))), "todas las redes de los datos, ni una más");
  for (let i = 1; i < todas.length; i++) assert.ok(todas[i - 1].sitios >= todas[i].sitios, "ordenadas por sitios");
  assert.ok(todas.length >= 12, "al menos las 12 de las preferidas");
  assert.ok(todas.some((r) => r.nombre === "Tesla") && todas.some((r) => r.nombre === "Zunder"));
});

test("redesDeCargador y enRedes: el operador partido por « | »; lista vacía = todas", () => {
  assert.deepEqual(redesDeCargador({ operador: "Iberdrola | bp pulse" }), ["Iberdrola", "bp pulse"]);
  assert.deepEqual(redesDeCargador({ operador: " Repsol " }), ["Repsol"]);
  assert.deepEqual(redesDeCargador({}), []);
  assert.deepEqual(redesDeCargador(null), []);
  const c = { operador: "Iberdrola | bp pulse" };
  assert.equal(enRedes(c, ["bp pulse"]), true);
  assert.equal(enRedes(c, ["Repsol", "Iberdrola"]), true);
  assert.equal(enRedes(c, ["Repsol"]), false);
  assert.equal(enRedes(c, []), true);
  assert.equal(enRedes(c, undefined), true);
  assert.equal(enRedes({ operador: "Iberdrola" }, ["Iberdrola | bp pulse"]), false, "el nombre de la red es uno, no el operador entero");
});

// ---------------------------------------------------------------------------------------------------- (a) todas las redes = lo de hoy · (e) sin tarjetas = lo de hoy

test("(a)(e) todas las redes y sin tarjetas: el plan de hoy, Gallur + Fraga, 395,9 min; con el catálogo presente pero ninguna elegida, idéntico bit a bit", () => {
  const sin = ev(ajustes(), BARCELONA, DATOS_BASE);
  assert.deepEqual(ids(sin), [GALLUR, FRAGA]);
  cerca(sin.tiempos.totalMin, 395.94, 0.01);
  cerca(sin.coste.euros, 51.42, 0.01);
  assert.equal(sin.resumenTarjetas, null);
  assert.equal(sin.otraPrioridad, null, "es a la vez el más rápido y el de menos paradas");
  assert.ok(sin.paradas.every((p) => p.conTarjeta === false && p.pago.tarjeta === null && p.pago.nombre === null && p.pago.precioKwh === p.precio && p.pago.aprox === p.precioAprox));
  // con el catálogo de tarjetas en los datos y el usuario sin elegir ninguna: exactamente lo mismo (la evaluación entera)
  const hoy = evaluarViaje(BARCELONA, ajustes(), DATOS_BASE);
  assert.deepEqual(evaluarViaje(BARCELONA, ajustes(), DATOS), hoy);
  // un id de tarjeta que no está en el catálogo se ignora en silencio
  assert.deepEqual(evaluarViaje(BARCELONA, ajustes({ tarjetas: ["no-existe"] }), DATOS).trayectos, hoy.trayectos);
  // «solo» sin tarjetas no filtra nada
  assert.deepEqual(evaluarViaje(BARCELONA, ajustes({}, { modoTarjetas: "solo" }), DATOS).trayectos, hoy.trayectos);
  // y la capa de carga.js: `tarjetas: []` o `redes: []` no cambian el plan
  const a = caso({ gasto: 100, cargadores: [10, 48, 50, 55, 90].map((p) => cargador(`c${p}`, en(100, p))) });
  assert.deepEqual(planificar({ ...a, tarjetas: [], redes: [] }), planificar(a));
  assert.deepEqual(planificar({ ...a, tarjetas: [], modoTarjetas: "solo" }), planificar(a));
});

// ---------------------------------------------------------------------------------------------------- (b) redes

test("(b) solo Iberdrola y Repsol: todas las paradas son de esas redes; con una sola red o con redes que no están en la ruta, lo mismo o «sin plan» por «redes»", () => {
  const r = ev(ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }));
  assert.equal(r.estado, "con_paradas");
  assert.ok(r.paradas.length >= 1);
  for (const p of r.paradas) assert.ok(redesDe(p).some((n) => ["Iberdrola", "Repsol"].includes(n)), `${p.cargador.nombre}: ${p.cargador.operador}`);
  // solo Iberdrola: todas las paradas son de Iberdrola (aunque el plan cambie) y respeta el margen
  const ib = ev(ajustes({ redesPreferidas: ["Iberdrola"] }));
  assert.equal(ib.estado, "con_paradas");
  for (const p of ib.paradas) assert.ok(redesDe(p).includes("Iberdrola"), p.cargador.operador);
  assert.ok(ib.tiempos.totalMin >= ev(ajustes()).tiempos.totalMin - 1e-9, "restringir las redes nunca mejora el tiempo");
  assert.ok(ib.bateria.minPct >= 10 - 1e-7);
  // el conjunto efectivo: (preferidas − quitadas) ∪ añadidas, en las tres capas
  const capas = ev(ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }, { redesQuitadas: ["Repsol"], redesAnadidas: ["Endesa"] }));
  for (const p of capas.paradas) assert.ok(redesDe(p).some((n) => ["Iberdrola", "Endesa"].includes(n)) && !redesDe(p).every((n) => n === "Repsol"), p.cargador.operador);
  assert.deepEqual(ajustesEfectivos(ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }, { redesQuitadas: ["Repsol"], redesAnadidas: ["Endesa"] })).redes, ["Iberdrola", "Endesa"]);
  // quitar todas las preferidas = todas las redes = el plan de siempre
  assert.deepEqual(ids(ev(ajustes({ redesPreferidas: ["Iberdrola"] }, { redesQuitadas: ["Iberdrola"] }))), [GALLUR, FRAGA]);
  // solo para este viaje pisa al viaje
  assert.deepEqual(ids(ev(ajustes({ redesPreferidas: ["Iberdrola"] }, {}, { redesQuitadas: ["Iberdrola"] }))), [GALLUR, FRAGA]);
  // una red que no está en la ruta: sin plan por «redes», con «Todas las redes» como primera sugerencia, que aplicada da plan
  const aj = ajustes({ redesPreferidas: ["Zunder"] });
  const z = ev(aj);
  assert.equal(z.estado, "sin_plan");
  assert.equal(z.diagnostico.causa, "filtro_sin_cargadores");
  assert.deepEqual(z.diagnostico.filtros, ["redes"]);
  assert.equal(z.diagnostico.sugerencias[0].etiqueta, "Todas las redes");
  const aplicado = ev(aplicarSugerencia(aj, z.diagnostico.sugerencias[0]));
  assert.equal(aplicado.estado, "con_paradas");
  assert.deepEqual(ajustesEfectivos(aplicarSugerencia(aj, z.diagnostico.sugerencias[0])).redes, []);
  assert.deepEqual(ids(aplicado), [GALLUR, FRAGA]);
});

test("redes y vuelta: la carga en el destino y las paradas de la vuelta también respetan el filtro; una parada a mano de otra red se descarta por «filtro»", () => {
  const e = evaluarViaje(BARCELONA_IV, ajustes({ redesPreferidas: ["Iberdrola", "Repsol", "Endesa", "IONITY"] }, { vueltaMs: VUELTA }), DATOS);
  for (const r of e.trayectos) {
    if (r.estado !== "con_paradas") continue;
    for (const p of r.paradas) assert.ok(redesDe(p).some((n) => ["Iberdrola", "Repsol", "Endesa", "IONITY"].includes(n)), `${r.id}: ${p.cargador.operador}`);
  }
  const fijada = ev(ajustes({ redesPreferidas: ["Iberdrola"] }, {}, { fijadas: { ida: [GALLUR], vuelta: [] } }));
  assert.equal(fijada.fijadas.descartadas[0].id, GALLUR);
  assert.equal(fijada.fijadas.descartadas[0].motivo, "filtro", "Gallur es de Repsol");
  assert.ok(fijada.avisos.some((a) => /Gallur/.test(a)));
});

// ---------------------------------------------------------------------------------------------------- (c) prioridad

test("(c) «paradas» nunca tiene más paradas que «tiempo» y `otraPrioridad` es el plan alternativo (mismas cifras que calcularlo con la otra prioridad)", () => {
  const casos = [
    ["95 %", {}, {}], ["70 %", { soc0: 70 }, {}], ["50 %", { soc0: 50 }, {}], ["20 %", { soc0: 20 }, {}], ["margen 15 y mínimo 30", { minimo: 30 }, { margen: 15 }], ["margen 20", {}, { margen: 20 }],
    ["tomas 4", { tomasMin: 4 }, {}], ["150 kW", { potenciaMin: 150 }, {}],
  ];
  let conOtra = 0;
  for (const [nombre, viaje, general] of casos) {
    const t = ev(ajustes(general, { ...viaje, prioridad: "tiempo" }));
    const p = ev(ajustes(general, { ...viaje, prioridad: "paradas" }));
    assert.equal(t.estado, "con_paradas", nombre);
    assert.ok(p.paradas.length <= t.paradas.length, `${nombre}: paradas ${p.paradas.length} ≤ tiempo ${t.paradas.length}`);
    // «paradas» es el de menos paradas; entre los de ese número, el más rápido: no hay un plan de «tiempo» con menos paradas
    assert.ok(t.paradas.length >= p.paradas.length);
    // la otra opción de cada uno es el otro plan
    for (const [este, otro, prioridad] of [[t, p, "paradas"], [p, t, "tiempo"]]) {
      if (este.paradas.length === otro.paradas.length) { assert.equal(este.otraPrioridad, null, `${nombre}: mismas paradas = nada que ofrecer`); continue; }
      conOtra++;
      const o = este.otraPrioridad;
      assert.equal(o.prioridad, prioridad, nombre);
      assert.equal(o.paradas, otro.paradas.length);
      cerca(o.minutosTotal, otro.tiempos.totalMin, 1e-9, `${nombre}: minutos del otro plan`);
      cerca(o.difMinutos, otro.tiempos.totalMin - este.tiempos.totalMin, 1e-9, `${nombre}: difMinutos`);
      assert.equal(o.difParadas, otro.paradas.length - este.paradas.length);
      assert.deepEqual(o.ajustes, { prioridad });
      // y aplicar su parche da exactamente ese plan
      const aplicado = ev(aplicarSugerencia(ajustes(general, { ...viaje, prioridad: este === t ? "tiempo" : "paradas" }), o));
      assert.deepEqual(ids(aplicado), ids(otro), nombre);
    }
  }
  assert.ok(conOtra >= 4, `los casos de prueba tienen que dar planes distintos (${conOtra})`);
  // el caso del texto de la decisión 12: «Con menos paradas: 2 en vez de 3, llegas 8 min más tarde»
  const t70 = ev(ajustes({}, { soc0: 70 }));
  assert.equal(t70.paradas.length, 3);
  assert.deepEqual([t70.otraPrioridad.prioridad, t70.otraPrioridad.paradas, t70.otraPrioridad.difParadas], ["paradas", 2, -1]);
  cerca(t70.otraPrioridad.difMinutos, 8.56, 0.01);
  // la prioridad por defecto es «tiempo»
  assert.deepEqual(ids(ev(ajustes({}, { soc0: 70 }))), ids(t70));
  assert.equal(ajustesEfectivos(ajustes()).prioridad, "tiempo");
  // lo que se muestra es siempre el tiempo real: conducir + cargar + desvíos + 10 min por parada (nada de penalizaciones)
  for (const prioridad of ["tiempo", "paradas"]) {
    const r = ev(ajustes({}, { soc0: 70, prioridad }));
    cerca(r.tiempos.gestionMin, MIN_POR_PARADA * r.paradas.length);
    cerca(r.tiempos.conducirMin + r.tiempos.cargarMin + r.tiempos.desvioMin + r.tiempos.gestionMin, r.tiempos.totalMin, 1e-9);
  }
});

test("el tope del 80 / 100 % con cada prioridad: «tiempo» pasa del 80 % si llega más de 5 min antes o si tiene menos paradas y llega antes; «paradas», si ahorra paradas", () => {
  // 95 % y margen 10: el plan de Barcelona con 70 % de salida usa el 100 % con «paradas» (2 paradas) y el 80 % con «tiempo» (3 paradas, 8,6 min antes)
  const t = ev(ajustes({}, { soc0: 70, prioridad: "tiempo" }));
  const p = ev(ajustes({}, { soc0: 70, prioridad: "paradas" }));
  assert.equal(t.topeUsado, 80);
  assert.equal(p.topeUsado, 100);
  assert.ok(p.paradas.some((x) => x.sobre80));
  assert.ok(t.paradas.every((x) => !x.sobre80));
  // «tiempo» también pasa del 80 % con menos paradas y llegando antes, aunque sea por menos de 5 min (17-dic-2026): Barcelona al 100 %, 110 %, mínimo 20 → 2 paradas, la segunda sobre el 80 %
  const m = ev(ajustes({}, { soc0: 100, velocidadRelativa: 110, minimo: 20, prioridad: "tiempo" }));
  assert.equal(m.topeUsado, 100);
  assert.equal(m.paradas.length, 2);
  assert.ok(m.paradas.some((x) => x.sobre80));
  // con un 100 % solo cabe cargando por encima del 80 %: lo hacen las dos
  const gasto = 100;
  const a = caso({ gasto, cargadores: [cargador("medio", en(gasto, 50))], minimo: 35 });
  for (const prioridad of ["tiempo", "paradas"]) { const x = planificar({ ...a, prioridad }); assert.equal(x.topeUsado, 100); assert.equal(x.paradas.length, 1); }
});

// ---------------------------------------------------------------------------------------------------- (d) tarjetas

test("tarjetas: validez en la estación (redes «todas» o la red de la estación) y precio (porRed ?? porDefecto, el más barato de las redes que valen)", () => {
  const ib = TARJETAS.find((t) => t.id === "prueba-iberdrola");
  const it = TARJETAS.find((t) => t.id === "prueba-itinerancia");
  const sp = TARJETAS.find((t) => t.id === "prueba-sin-precio");
  assert.equal(TARJETAS.length, 4);
  assert.equal(tarjetaValeEn(ib, { operador: "Iberdrola | bp pulse" }), true);
  assert.equal(tarjetaValeEn(ib, { operador: "Repsol" }), false);
  assert.equal(tarjetaValeEn(it, { operador: "Repsol" }), true, "«todas»");
  assert.equal(tarjetaValeEn(it, {}), true);
  assert.equal(tarifaTarjeta(ib, { operador: "Iberdrola | bp pulse" }), 0.4);
  assert.equal(tarifaTarjeta(ib, { operador: "Repsol" }), null, "no vale: sin precio");
  assert.equal(tarifaTarjeta(it, { operador: "Repsol" }), 0.5, "porRed manda");
  assert.equal(tarifaTarjeta(it, { operador: "Endesa" }), 0.75, "porDefecto");
  assert.equal(tarifaTarjeta(it, { operador: "Repsol | Endesa" }), 0.5, "la más barata de las redes de la estación");
  assert.equal(tarifaTarjeta(it, {}), 0.75, "«todas» en una estación sin red: el porDefecto");
  assert.equal(tarjetaValeEn(sp, { operador: "Endesa" }), true);
  assert.equal(tarifaTarjeta(sp, { operador: "Endesa" }), null, "vale pero no se conoce su precio");
});

test("(d) una tarjeta que vale solo en Iberdrola, «solo con mis tarjetas»: todas las paradas son de Iberdrola con su precio, o «sin plan» con «Con flexibilidad»", () => {
  const solo = ev(ajustes({ tarjetas: ["prueba-iberdrola"] }, { modoTarjetas: "solo" }));
  assert.equal(solo.estado, "con_paradas");
  for (const p of solo.paradas) {
    assert.ok(redesDe(p).includes("Iberdrola"), p.cargador.operador);
    assert.deepEqual(p.pago, { tarjeta: "prueba-iberdrola", nombre: "Tarjeta Iberdrola de prueba", precioKwh: 0.4, aprox: false, precioDeTarjeta: true });
    assert.equal(p.precio, 0.4);
    assert.equal(p.precioAprox, false);
    assert.equal(p.conTarjeta, true);
    cerca(p.euros, Math.round(p.kwhFacturados * 0.4 * 100) / 100, 0.011, "el coste usa el precio de la tarjeta");
  }
  assert.equal(solo.resumenTarjetas.conTarjeta, solo.paradas.length);
  assert.equal(solo.resumenTarjetas.sinTarjeta, 0);
  assert.ok(solo.resumenTarjetas.ahorroEuros > 0);
  assert.equal(solo.coste.aproximado, false, "con precio de tarjeta no hay precio aproximado");
  // una tarjeta de una red que no está en la ruta, en «solo»: sin plan, con la causa «tarjetas» y «Con flexibilidad», que aplicada da plan
  const aj = ajustes({ tarjetas: ["prueba-zunder"] }, { modoTarjetas: "solo" });
  const z = ev(aj);
  assert.equal(z.estado, "sin_plan");
  assert.equal(z.diagnostico.causa, "filtro_sin_cargadores");
  assert.equal(z.diagnostico.detalle, "tarjetas");
  assert.deepEqual(z.diagnostico.filtros, ["modoTarjetas"]);
  assert.equal(z.diagnostico.sugerencias[0].etiqueta, "Con flexibilidad");
  assert.deepEqual(z.diagnostico.sugerencias[0].ajustes, { modoTarjetas: "flexible" });
  const flex = ev(aplicarSugerencia(aj, z.diagnostico.sugerencias[0]));
  assert.equal(flex.estado, "con_paradas");
  assert.deepEqual(ids(flex), [GALLUR, FRAGA], "ninguna parada con la tarjeta de Zunder: el plan de siempre");
  assert.equal(flex.resumenTarjetas.conTarjeta, 0);
  assert.equal(flex.resumenTarjetas.sinTarjeta, 2);
  assert.equal(flex.resumenTarjetas.ahorroEuros, 0);
  // los cambios de «solo este viaje» nunca tocan lo general
  assert.equal(aplicarSugerencia(aj, z.diagnostico.sugerencias[0]).viaje.modoTarjetas, "solo");
  // «solo» y redes a la vez: las dos restricciones; con redes que la tarjeta no cubre, «sin plan» y la sugerencia de redes va primero
  const doble = ev(ajustes({ tarjetas: ["prueba-iberdrola"], redesPreferidas: ["Repsol"] }, { modoTarjetas: "solo" }));
  assert.equal(doble.estado, "sin_plan");
  assert.equal(doble.diagnostico.detalle, "redes", "quitando solo las redes ya hay cargadores de la tarjeta");
  assert.equal(doble.diagnostico.sugerencias[0].etiqueta, "Todas las redes");
  for (const s of doble.diagnostico.sugerencias) assert.ok(["con_paradas", "sin_parar", "justo"].includes(ev(aplicarSugerencia(ajustes({ tarjetas: ["prueba-iberdrola"], redesPreferidas: ["Repsol"] }, { modoTarjetas: "solo" }), s)).estado), s.etiqueta);
});

test("(d) «con flexibilidad» prefiere los cargadores de la tarjeta sin añadir paradas; cada parada dice con qué se paga y a qué precio; el tiempo mostrado es el real", () => {
  const sin = ev(ajustes());
  const flex = ev(ajustes({ tarjetas: ["prueba-iberdrola"] }));
  assert.equal(flex.estado, "con_paradas");
  assert.ok(flex.paradas.length <= sin.paradas.length, "nunca más paradas que sin tarjetas");
  // Gallur es de Repsol (sin tarjeta); con la tarjeta de Iberdrola, el plan pasa a dos paradas de Iberdrola (4,5 min más lento, dentro de los 10 min por parada)
  assert.deepEqual(flex.paradas.map((p) => p.pago.tarjeta), ["prueba-iberdrola", "prueba-iberdrola"]);
  assert.ok(flex.paradas.every((p) => redesDe(p).includes("Iberdrola") && p.precio === 0.4));
  assert.ok(flex.tiempos.totalMin > sin.tiempos.totalMin && flex.tiempos.totalMin - sin.tiempos.totalMin <= PENALIZACION_TARJETA_MIN * sin.paradas.length);
  // lo que se muestra es el tiempo real, sin la penalización de elegir
  cerca(flex.tiempos.conducirMin + flex.tiempos.cargarMin + flex.tiempos.desvioMin + flex.tiempos.gestionMin, flex.tiempos.totalMin, 1e-9);
  cerca(flex.tiempos.gestionMin, MIN_POR_PARADA * flex.paradas.length);
  // «flexible» es el modo por defecto, y «solo» da las mismas paradas si bastan las de la tarjeta
  assert.deepEqual(ids(ev(ajustes({ tarjetas: ["prueba-iberdrola"] }, { modoTarjetas: "flexible" }))), ids(flex));
  assert.deepEqual(ids(ev(ajustes({ tarjetas: ["prueba-iberdrola"] }, { modoTarjetas: "solo" }))), ids(flex));
  // una tarjeta de itinerancia vale en todas partes: el plan de siempre, con el precio de la tarjeta (porRed de Repsol, porDefecto en Iberdrola)
  const it = ev(ajustes({ tarjetas: ["prueba-itinerancia"] }));
  assert.deepEqual(ids(it), [GALLUR, FRAGA]);
  assert.deepEqual(it.paradas.map((p) => p.precio), [0.5, 0.75]);
  assert.ok(it.paradas.every((p) => p.pago.tarjeta === "prueba-itinerancia" && p.pago.aprox === false));
  assert.equal(it.resumenTarjetas.conTarjeta, 2);
  // el ahorro es contra el precio de siempre de cada parada; la itinerancia (más cara que el directo en Fraga) puede ahorrar poco, nunca se inventa
  const directo = it.paradas.map((p) => p.precioSinTarjeta);
  assert.ok(directo.every((x) => x > 0));
  cerca(it.resumenTarjetas.ahorroEuros, it.paradas.reduce((s, p, i) => s + p.kwhFacturados * (directo[i] - p.precio), 0), 0.006);
  // con varias tarjetas, en cada parada gana la más barata de las que valen
  const dos = ev(ajustes({ tarjetas: ["prueba-iberdrola", "prueba-itinerancia"] }));
  for (const p of dos.paradas) {
    assert.equal(p.pago.tarjeta, redesDe(p).includes("Iberdrola") ? "prueba-iberdrola" : "prueba-itinerancia");
    assert.ok(p.pago.precioKwh <= 0.5 + 1e-12);
  }
});

test("(d) la regla de «flexible»: cada parada sin tarjeta cuenta 10 min más al elegir, y el plan elegido nunca tiene más paradas que el mejor sin tarjetas", () => {
  const gasto = 100;
  const T = tarjeta("t", ["RedA"], { porDefecto: 0.3, porRed: {} });
  // una parada: «sin» (350 kW, sin tarjeta) en el 50 % y «con» (RedA, con tarjeta) justo al lado, con la potencia que se diga
  const unaParada = (potenciaCon) => caso({ gasto, cargadores: [cargador("sin", en(gasto, 50), { operador: "Otra" }), cargador("con", en(gasto, 50), { operador: "RedA", potencia: potenciaCon })], tarjetas: [T] });
  const base = (id) => planificar({ ...unaParada(350), cargadores: unaParada(350).cargadores.filter((c) => c.id === id), tarjetas: [] });
  const tSin = base("sin").minutosTotal;
  let dentro = 0;
  let fuera = 0;
  for (const kw of [350, 250, 150, 100, 75, 50]) {
    const tCon = planificar({ ...unaParada(kw), cargadores: unaParada(kw).cargadores.filter((c) => c.id === "con"), tarjetas: [] }).minutosTotal;
    const elegida = planificar(unaParada(kw)).paradas[0];
    const delta = tCon - tSin;
    if (delta < PENALIZACION_TARJETA_MIN - 1e-6) { dentro++; assert.equal(elegida.id, "con", `${kw} kW: ${delta.toFixed(1)} min más lento, dentro de la tolerancia`); assert.equal(elegida.pago.tarjeta, "t"); }
    else if (delta > PENALIZACION_TARJETA_MIN + 1e-6) { fuera++; assert.equal(elegida.id, "sin", `${kw} kW: ${delta.toFixed(1)} min más lento, fuera de la tolerancia`); assert.equal(elegida.pago.tarjeta, null); }
    // lo mostrado es el tiempo real de la parada elegida
    cerca(planificar(unaParada(kw)).minutosTotal, elegida.id === "con" ? tCon : tSin, 1e-6);
  }
  assert.ok(dentro >= 2 && fuera >= 1, `el barrido de potencias tiene que cruzar la tolerancia (${dentro} dentro, ${fuera} fuera)`);
  // «solo»: solo la de la tarjeta, aunque sea mucho más lenta
  const lenta = { ...unaParada(50), modoTarjetas: "solo" };
  assert.deepEqual(planificar(lenta).paradas.map((p) => p.id), ["con"]);
  // nunca más paradas: sin tarjetas, 1 parada en el medio (sin tarjeta); con tarjeta, dos paradas al 30 y 70 % que, con la penalización, puntuarían mejor que la única parada sin tarjeta
  const a1 = caso({ gasto, cargadores: [cargador("medio", en(gasto, 50), { operador: "Otra" })], minimo: 25 });
  const dos = caso({ gasto, cargadores: [cargador("c30", en(gasto, 30), { operador: "RedA" }), cargador("c70", en(gasto, 70), { operador: "RedA" })], minimo: 25 });
  const tUna = planificar(a1).minutosTotal;
  const tDos = planificar({ ...dos, cargadores: dos.cargadores }).minutosTotal;
  assert.equal(planificar(a1).paradas.length, 1);
  assert.equal(planificar(dos).paradas.length, 2, "con solo esas, hacen falta dos");
  assert.ok(tDos - tUna < PENALIZACION_TARJETA_MIN, `sin el tope de paradas, las dos con tarjeta puntuarían mejor (${(tDos - tUna).toFixed(1)} min más lentas, y la penalización de la única es ${PENALIZACION_TARJETA_MIN})`);
  const todos = { ...a1, cargadores: [...a1.cargadores, ...dos.cargadores], tarjetas: [T] };
  const elegido = planificar(todos);
  assert.equal(elegido.paradas.length, 1, "nunca más paradas que el mejor plan sin tarjetas");
  assert.deepEqual(elegido.paradas.map((p) => p.id), ["medio"]);
  // con «paradas» pasa lo mismo y con «solo» no hay otra salida que las dos de la tarjeta
  assert.equal(planificar({ ...todos, prioridad: "paradas" }).paradas.length, 1);
  assert.deepEqual(planificar({ ...todos, modoTarjetas: "solo" }).paradas.map((p) => p.id), ["c30", "c70"]);
  // el plan sin tarjetas es idéntico con o sin el parámetro
  assert.deepEqual(planificar({ ...todos, tarjetas: [] }), planificar({ ...todos, tarjetas: undefined }));
});

test("(d) una tarjeta que vale pero cuyo precio no se conoce: la parada la usa, con el precio de siempre marcado aproximado; sin tarjeta válida, el precio directo aproximado", () => {
  const sp = tarjeta("sp", ["RedB"], { porDefecto: null, porRed: {} });
  const a = caso({ gasto: 100, cargadores: [cargador("b", en(100, 50), { operador: "RedB", precios: { directo: 0.7 } })], tarjetas: [sp] });
  const p = planificar(a).paradas[0];
  assert.deepEqual(p.pago, { tarjeta: "sp", nombre: "Tarjeta sp", precioKwh: 0.7, aprox: true, precioDeTarjeta: false }, "el precio es el directo del operador, no el de la tarjeta");
  assert.equal(p.precio, 0.7);
  assert.equal(p.precioAprox, true);
  assert.equal(p.conTarjeta, true);
  assert.equal(p.precioSinTarjeta, 0.7);
  const fuera = planificar(caso({ gasto: 100, cargadores: [cargador("c", en(100, 50), { operador: "RedC", precios: { directo: 0.7 } })], tarjetas: [sp], modoTarjetas: "flexible" })).paradas[0];
  assert.deepEqual(fuera.pago, { tarjeta: null, nombre: null, precioKwh: 0.7, aprox: true, precioDeTarjeta: false });
  // con tarjeta de precio conocido en un cargador sin precio directo: la tarjeta lo hace candidato
  const conPrecio = tarjeta("cp", ["RedD"], { porDefecto: 0.35, porRed: {} });
  const sinDirecto = planificar(caso({ gasto: 100, cargadores: [cargador("d", en(100, 50), { operador: "RedD", precios: {} })], tarjetas: [conPrecio] }));
  assert.equal(sinDirecto.paradas[0].precio, 0.35);
  assert.equal(sinDirecto.paradas[0].precioSinTarjeta, null);
  assert.equal(planificar(caso({ gasto: 100, cargadores: [cargador("d", en(100, 50), { operador: "RedD", precios: {} })] })).sinPlan, "pago", "sin tarjeta, un cargador sin precio no es candidato");
  // con la tarjeta sin precio, el resumen de Barcelona no inventa ahorro
  const r = ev(ajustes({ tarjetas: ["prueba-sin-precio"] }, { modoTarjetas: "solo" }));
  if (r.estado === "con_paradas") { assert.ok(r.paradas.every((x) => redesDe(x).includes("Endesa") && x.pago.aprox === true)); assert.equal(r.resumenTarjetas.ahorroEuros, 0); }
  else assert.equal(r.estado, "sin_plan");
});

test("tarjetas en ida y vuelta: la carga en el destino y la vuelta usan el mismo catálogo; ninguna parada en modo «solo» queda fuera de la tarjeta", () => {
  const e = evaluarViaje(BARCELONA_IV, ajustes({ tarjetas: ["prueba-itinerancia"] }, { vueltaMs: VUELTA }), DATOS);
  for (const r of e.trayectos) {
    if (r.estado !== "con_paradas") continue;
    assert.ok(r.paradas.every((p) => p.pago.tarjeta === "prueba-itinerancia"), r.id);
    assert.equal(r.resumenTarjetas.conTarjeta, r.paradas.length);
  }
  const iberdrola = evaluarViaje(BARCELONA_IV, ajustes({ tarjetas: ["prueba-iberdrola"] }, { vueltaMs: VUELTA, modoTarjetas: "solo" }), DATOS);
  for (const r of iberdrola.trayectos) if (r.estado === "con_paradas") for (const p of r.paradas) assert.ok(redesDe(p).includes("Iberdrola"), `${r.id}: ${p.cargador.operador}`);
});

// ---------------------------------------------------------------------------------------------------- datos: tarjetas.json

test("cargarDatosCarga lee datos/tarjetas.json si está; si falta, falla o no vale, no hay tarjetas y no hay error ni «sin censo»", async () => {
  const d = JSON.parse(readFileSync(join(aqui, "casos", "plan02", "datos_carga.json"), "utf8"));
  const leerCon = (tarjetas) => async (ruta) => {
    if (ruta === "datos/tarjetas.json") { if (tarjetas === undefined) throw new Error("404"); return structuredClone(tarjetas); }
    return structuredClone(d[ruta]);
  };
  const buenas = await cargarDatosCarga(leerCon(FICHERO_TARJETAS));
  assert.deepEqual(buenas.tarjetas.map((t) => t.id), FICHERO_TARJETAS.tarjetas.map((t) => t.id));
  assert.equal(buenas.sinCenso, undefined);
  for (const malo of [undefined, null, 5, {}, { tarjetas: "x" }, []]) {
    const x = await cargarDatosCarga(leerCon(malo));
    assert.deepEqual(x.tarjetas, [], String(JSON.stringify(malo)));
    assert.equal(x.sinCenso, undefined);
    assert.ok(x.cargadores.length > 0 && x.censo.length > 0);
  }
  // una tarjeta mal formada se tira sola; las demás se quedan
  const mezcla = tarjetasValidas({ tarjetas: [
    FICHERO_TARJETAS.tarjetas[0], { id: "x" }, { ...FICHERO_TARJETAS.tarjetas[1], redes: [] }, { ...FICHERO_TARJETAS.tarjetas[1], precios: { porDefecto: -1 } }, { ...FICHERO_TARJETAS.tarjetas[1], redes: "algunas" },
    { ...FICHERO_TARJETAS.tarjetas[0] }, null, { ...FICHERO_TARJETAS.tarjetas[2], id: "ok-todas" },
  ] });
  assert.deepEqual(mezcla.map((t) => t.id), ["prueba-iberdrola", "ok-todas"], "ids repetidos: la primera");
  // sin catálogo en los datos, el usuario con tarjetas guardadas sigue teniendo plan (las ignora)
  assert.equal(ev(ajustes({ tarjetas: ["prueba-iberdrola"] }), BARCELONA, DATOS_BASE).resumenTarjetas, null);
  assert.deepEqual(ids(ev(ajustes({ tarjetas: ["prueba-iberdrola"] }), BARCELONA, DATOS_BASE)), [GALLUR, FRAGA]);
});

// ---------------------------------------------------------------------------------------------------- (f) lo guardado de antes

test("(f) lo guardado de antes, ya migrado, da el plan correcto: «tesla_app» → solo la red Tesla; Toyota y directo → todas las redes; potencia y cargadores pasan al viaje", () => {
  const evaluar = (guardadoAjustes, guardadoFormulario) => {
    const m = ajustesGuardadosDe(guardadoAjustes, guardadoFormulario);
    return { m, r: ev(ajustes(m.general, { ...m.carga })) };
  };
  const tesla = evaluar(null, { valores: { pago: "tesla_app", "potencia-min": "100" } });
  assert.deepEqual(tesla.m.carga.redesAnadidas, ["Tesla"]);
  assert.equal(tesla.m.carga.potenciaMin, 100);
  assert.equal(tesla.r.estado, "sin_plan", "solo Tesla en Barcelona: sin itinerario");
  assert.deepEqual(tesla.r.diagnostico.sugerencias[0].etiqueta, "Todas las redes");
  for (const pago of ["toyota_go", "toyota_active", "toyota_activeplus", "directo"]) {
    const x = evaluar(null, { valores: { pago } });
    assert.deepEqual(x.m.carga.redesAnadidas, [], pago);
    assert.deepEqual(ids(x.r), [GALLUR, FRAGA], pago);
  }
  const v1 = evaluar({ v: 1, margen: 15, dondeCargas: "toyota_go", potenciaMin: 150, tomasMin: 4, menosParadas: "minimas", preguntaPago: "pendiente" }, null);
  assert.deepEqual([v1.m.general.margen, v1.m.carga.potenciaMin, v1.m.carga.tomasMin, v1.m.carga.prioridad, v1.m.carga.redesAnadidas], [15, 150, 4, "paradas", []]);
  assert.equal(v1.r.estado, "con_paradas");
  assert.deepEqual(v1.m.guardado.carga, { ...CARGA_VIAJE_DEFECTO, potenciaMin: 150, tomasMin: 4, prioridad: "paradas", redesAnadidas: [], redesQuitadas: [] });
});

// ---------------------------------------------------------------------------------------------------- sugerencias

test("sin plan: las sugerencias nuevas («Todas las redes», «Con flexibilidad», potencia…) están verificadas, son como mucho 2 y la combinación las junta", () => {
  // redes + «solo» + potencia: ninguna sola basta o sí; cada sugerencia, aplicada, da plan, y nunca se tocan las capas general y viaje
  const aj = ajustes({ redesPreferidas: ["Zunder"], tarjetas: ["prueba-zunder"] }, { modoTarjetas: "solo", potenciaMin: 150 });
  const r = ev(aj);
  assert.equal(r.estado, "sin_plan");
  const s = r.diagnostico.sugerencias;
  assert.ok(s.length >= 1 && s.length <= 2);
  for (const x of s) {
    const aplicado = ev(aplicarSugerencia(aj, x));
    assert.ok(["sin_parar", "justo", "con_paradas"].includes(aplicado.estado), x.etiqueta);
    assert.equal(aplicado.paradas.length, x.resumen.paradas);
    cerca(aplicado.tiempos.totalMin, x.resumen.totalMin, 1e-9);
  }
  assert.equal(aplicarSugerencia(aj, s[0]).general, aj.general);
  assert.equal(aplicarSugerencia(aj, s[0]).viaje, aj.viaje);
  // los pasos que no se aplican no se ofrecen: sin redes ni tarjetas, no hay «Todas las redes» ni «Con flexibilidad»
  const t = ev(ajustes({}, { soc0: 8 }));
  assert.equal(t.diagnostico.causa, "bajo_margen_al_salir");
  const potencia = ev(ajustes({}, { potenciaMin: 300, tomasMin: 8 }));
  for (const x of potencia.diagnostico?.sugerencias ?? []) assert.ok(!["Todas las redes", "Con flexibilidad"].includes(x.etiqueta));
});

// ---------------------------------------------------------------------------------------------------- línea de órdenes

test("CLI: --redes, --tarjetas, --solo-tarjetas y --prioridad dan los ajustes; --pago remite a --redes y --tarjetas; nombres e ids se comprueban contra los datos sin mirar mayúsculas ni tildes", () => {
  const base = ["--origen", "40.4,-3.7", "--destino", "41.6,-0.9", "--salida", "2026-12-17T08:00"];
  const a = leerArgumentos([...base, "--redes", "Iberdrola, repsol", "--tarjetas", "prueba-iberdrola,PRUEBA-ZUNDER", "--solo-tarjetas", "--prioridad", "paradas"]);
  assert.deepEqual(redesDeArgumentos(a), ["Iberdrola", "repsol"]);
  assert.deepEqual(tarjetasDeArgumentos(a), ["prueba-iberdrola", "PRUEBA-ZUNDER"]);
  assert.equal(modoTarjetasDeArgumentos(a), "solo");
  const { ajustes: crudos } = ajustesDeArgumentos(a);
  assert.deepEqual([crudos.viaje.prioridad, crudos.viaje.modoTarjetas], ["paradas", "solo"]);
  const canon = canonizarAjustes(crudos, DATOS);
  assert.deepEqual(canon.general.redesPreferidas, ["Iberdrola", "Repsol"]);
  assert.deepEqual(canon.general.tarjetas, ["prueba-iberdrola", "prueba-zunder"]);
  assert.deepEqual(crudos.general.redesPreferidas, ["Iberdrola", "repsol"], "no toca lo que recibe");
  assert.throws(() => canonizarAjustes(ajustesDeArgumentos(leerArgumentos([...base, "--redes", "Iberdrola,Nadie"])).ajustes, DATOS), /--redes: «Nadie» no es ninguna de las redes de los datos.*Las 12 mayores: \w.*\(hay \d+ en total\)/);
  assert.throws(() => canonizarAjustes(ajustesDeArgumentos(leerArgumentos([...base, "--tarjetas", "mia"])).ajustes, DATOS), /--tarjetas: «mia» no es ningún id.*prueba-iberdrola/);
  assert.throws(() => canonizarAjustes(ajustesDeArgumentos(leerArgumentos([...base, "--tarjetas", "mia"])).ajustes, DATOS_BASE), /no hay tarjetas en los datos/);
  assert.throws(() => ajustesDeArgumentos(leerArgumentos([...base, "--solo-tarjetas"])), /--solo-tarjetas solo vale con --tarjetas/);
  assert.throws(() => leerArgumentos([...base, "--pago", "tesla_app"]), /--pago ya no existe: elige las redes con --redes .* --tarjetas/);
  // sin nada: neutro (todas las redes, sin tarjetas, «tiempo», «flexible»)
  const nada = ajustesDeArgumentos(leerArgumentos(base)).ajustes;
  assert.deepEqual([nada.general.redesPreferidas, nada.general.tarjetas, nada.viaje.prioridad, nada.viaje.modoTarjetas], [[], [], "tiempo", "flexible"]);
  assert.equal(canonizarAjustes(nada, null), nada);
});

async function salida(f) {
  const lineas = [];
  const log = console.log;
  console.log = (...x) => lineas.push(x.join(" "));
  try { f(); } finally { console.log = log; }
  return lineas.join("\n");
}

test("CLI: imprimirResultado dice con qué se paga cada parada, a qué precio y la otra prioridad; sin tarjetas, «pago directo ≈»", async () => {
  const t70 = ev(ajustes({}, { soc0: 70 }));
  const texto = await salida(() => imprimirResultado(t70));
  assert.match(texto, /CARGA NECESARIA · 3 paradas/);
  assert.match(texto, /Pago directo: ≈ 0,\d\d €\/kWh/);
  assert.match(texto, /Con menos paradas: 2 en vez de 3, llegas 9 min más tarde\./);
  assert.ok(!/Con tarjeta:/.test(texto));
  assert.equal(lineaOtraPrioridad(t70), "Con menos paradas: 2 en vez de 3, llegas 9 min más tarde.");
  const p70 = ev(ajustes({}, { soc0: 70, prioridad: "paradas" }));
  assert.equal(lineaOtraPrioridad(p70), "Con menos tiempo: 3 paradas en vez de 2, llegas 9 min antes.");
  const igual = await salida(() => imprimirResultado(ev(ajustes())));
  assert.match(igual, /Es a la vez el más rápido y el de menos paradas\./);
  assert.equal(lineaOtraPrioridad(ev(ajustes())), null);
  const conTarjeta = ev(ajustes({ tarjetas: ["prueba-iberdrola"] }));
  const t2 = await salida(() => imprimirResultado(conTarjeta));
  assert.match(t2, /Pago con Tarjeta Iberdrola de prueba: 0,40 €\/kWh/);
  assert.match(t2, /Con tarjeta: 2 de 2 paradas · ahorras ≈ \d+,\d\d €/);
  assert.equal(lineaPago(conTarjeta.paradas[0]).replace(/\u00a0/g, " "), "Pago con Tarjeta Iberdrola de prueba: 0,40 €/kWh");
  // la cabecera cuenta redes, prioridad y tarjetas
  assert.match(cabeceraAjustes(evaluarViaje(BARCELONA, ajustes({ redesPreferidas: ["Iberdrola"], tarjetas: ["prueba-iberdrola"] }, { prioridad: "paradas", modoTarjetas: "solo" }), DATOS).ajustes), /Redes: Iberdrola · Prioridad: menos paradas · Tarjetas: prueba-iberdrola \(solo con ellas\)/);
  assert.match(cabeceraAjustes(evaluarViaje(BARCELONA, ajustes(), DATOS).ajustes), /Redes: todas · Prioridad: menos tiempo · Calculado/);
  // sin plan: la sugerencia sale como flags de la línea de órdenes
  const z = await salida(() => imprimirResultado(ev(ajustes({ tarjetas: ["prueba-zunder"] }, { modoTarjetas: "solo" }))));
  assert.match(z, /- Prueba: Con flexibilidad \(sin --solo-tarjetas\)/);
  const r = await salida(() => imprimirResultado(ev(ajustes({ redesPreferidas: ["Zunder"] }))));
  assert.match(r, /- Prueba: Todas las redes \(sin --redes\)/);
});

// ---------------------------------------------------------------------------------------------------- rendimiento

test("rendimiento: reevaluar Barcelona con redes, con tarjetas (modo flexible: dos búsquedas) y con la otra prioridad, cada uno por debajo de 1 s", () => {
  const mediana = (f) => { const t = []; for (let i = 0; i < 5; i++) { const t0 = performance.now(); f(); t.push(performance.now() - t0); } return t.sort((a, b) => a - b)[2]; };
  const medidas = {
    "todas las redes": mediana(() => ev(ajustes({}, { soc0: 94 }))),
    "redes Iberdrola y Repsol": mediana(() => ev(ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }, { soc0: 94 }))),
    "prioridad paradas": mediana(() => ev(ajustes({}, { soc0: 94, prioridad: "paradas" }))),
    "tarjeta, flexible": mediana(() => ev(ajustes({ tarjetas: ["prueba-iberdrola"] }, { soc0: 94 }))),
    "tarjeta, solo": mediana(() => ev(ajustes({ tarjetas: ["prueba-iberdrola"] }, { soc0: 94, modoTarjetas: "solo" }))),
    "dos tarjetas, flexible, ida y vuelta": mediana(() => evaluarViaje(BARCELONA_IV, ajustes({ tarjetas: ["prueba-iberdrola", "prueba-itinerancia"] }, { soc0: 94, vueltaMs: VUELTA }), DATOS)),
    "sin plan con sugerencias (solo Tesla)": mediana(() => ev(ajustes({ redesPreferidas: ["Tesla"] }, { soc0: 94 }))),
  };
  console.log(`  rendimiento (mediana de 5): ${Object.entries(medidas).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(" · ")}`);
  for (const [n, t] of Object.entries(medidas)) assert.ok(t < 1000, `${n}: ${t.toFixed(0)} ms`);
});

// ---------------------------------------------------------------------------------------------------- «Cambiar» = recalcular el viaje (usuario, 17-dic)

test("«Cambiar»: cada alternativa es exactamente el plan que sale al elegirla (lleva ese cargador, ya no lleva el de antes); con 100 kW, Fraga tiene alternativas", async () => {
  const { alternativasDeParada } = await import("../js/calculo.js");
  const { fijarParada } = await import("../js/ajustes.js");
  for (const viaje of [{}, { minimo: 20 }]) {
    for (const potenciaMin of [50, 100]) {
      const aj = ajustes({}, { ...viaje, potenciaMin });
      const r = ev(aj);
      r.paradas.forEach((parada, i) => {
        const alts = alternativasDeParada(BARCELONA, aj, DATOS, r.id, i);
        if (potenciaMin === 100 && parada.id === FRAGA) assert.ok(alts.length > 0, "Fraga con 100 kW debe tener alternativas");
        for (const a of alts) {
          const elegido = evaluarViaje(BARCELONA, fijarParada(aj, r.id, a.id, parada.manual ? parada.id : null), DATOS).trayectos[0];
          assert.deepEqual(ids(elegido), ids(a.resultado), `${a.cargador.nombre}: lo que se ofrece = lo que sale`);
          assert.ok(ids(elegido).includes(a.id) && !ids(elegido).includes(parada.id));
          assert.equal(a.replanifica.paradas, elegido.paradas.length);
          const q = elegido.paradas.find((x) => x.id === a.id);
          assert.ok(q.llegaPct <= 50 && q.salePct - q.llegaPct >= 20, `${a.cargador.nombre}: llega ${q.llegaPct} y carga ${q.salePct - q.llegaPct}: no es una parada de verdad`);
        }
      });
    }
  }
});

test("«Cambiar» en ida y vuelta: las cinco paradas de Barcelona IV, y cada alternativa es exactamente lo que sale al elegirla con los DOS trayectos recalculados", async () => {
  const { alternativasDeParada } = await import("../js/calculo.js");
  const { fijarParada } = await import("../js/ajustes.js");
  const aj = ajustes({}, { vueltaMs: VUELTA });
  const base = evaluarViaje(BARCELONA_IV, aj, DATOS);
  assert.deepEqual(base.trayectos.map((t) => t.paradas.length), [2, 3], "ida: Gallur y Fraga; vuelta: tres paradas");
  let comprobadas = 0;
  for (const r of base.trayectos) {
    r.paradas.forEach((parada, i) => {
      const alts = alternativasDeParada(BARCELONA_IV, aj, DATOS, r.id, i);
      assert.ok(alts.length > 0, `${r.id} ${i}: sin alternativas`);
      for (const a of alts.slice(0, 3)) {
        const nuevo = evaluarViaje(BARCELONA_IV, fijarParada(aj, r.id, a.id, parada.manual ? parada.id : null), DATOS);
        const elegido = nuevo.trayectos.find((x) => x.id === r.id);
        assert.deepEqual(ids(elegido), ids(a.resultado), `${r.id} ${i} ${a.cargador.nombre}: lo que se ofrece = lo que sale`);
        assert.ok(ids(elegido).includes(a.id) && !ids(elegido).includes(parada.id));
        assert.equal(a.replanifica.paradas, elegido.paradas.length);
        // 17-dic-2026: los minutos de la alternativa son los del viaje completo (ida + vuelta), no solo los del trayecto propio
        const suma = (x) => x.trayectos.reduce((t, y) => t + y.tiempos.totalMin, 0);
        cerca(a.replanifica.difMinutos, suma(nuevo) - suma(base), 1e-6, `${r.id} ${i} ${a.cargador.nombre}: diferencia de minutos`);
        cerca(a.resultado.tiempos.totalMin, elegido.tiempos.totalMin, 1e-9, `${r.id} ${i} ${a.cargador.nombre}: tiempo total`);
        cerca(a.resultado.bateria.finalPct, elegido.bateria.finalPct, 1e-9, `${r.id} ${i} ${a.cargador.nombre}: batería al llegar`);
        comprobadas++;
      }
    });
  }
  assert.ok(comprobadas >= 10, `solo ${comprobadas} alternativas comprobadas`);
});

// ---------------------------------------------------------------------------------------------------- «Cambiar» en ida y vuelta: rendimiento

test("rendimiento: «Cambiar» en ida y vuelta (Barcelona IV), en una parada de la ida y en una de la vuelta, por debajo de 2,5 s cada una (Node de escritorio; en reposo ~0,3-0,8 s)", async () => {
  const { alternativasDeParada } = await import("../js/calculo.js");
  const aj = ajustes({}, { vueltaMs: VUELTA });
  const medir = (id, i) => { const t = []; for (let k = 0; k < 2; k++) { const t0 = performance.now(); alternativasDeParada(BARCELONA_IV, aj, DATOS, id, i); t.push(performance.now() - t0); } return Math.min(...t); };
  const medidas = { "ida, Fraga": medir("ida", 1), "vuelta, Pallejà": medir("vuelta", 0), "vuelta, Fraga": medir("vuelta", 1), "vuelta, Fontellas": medir("vuelta", 2) };
  console.log(`  rendimiento «Cambiar» en ida y vuelta (mejor de 2): ${Object.entries(medidas).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(" · ")}`);
  for (const [n, t] of Object.entries(medidas)) assert.ok(t < 2500, `${n}: ${t.toFixed(0)} ms`);
});

// ---------------------------------------------------------------------------------------------------- «Cambiar» en ida y vuelta: el otro trayecto también cambia (17-dic-2026)

const BURGOS_IV = await obtener(ENTRADAS.burgos({ idaYVuelta: true, vueltaMs: VUELTA }));
const nom = (c) => c.nombre.split(",")[0];
const sn = (t) => String(t).replaceAll(" ", " ");
const totalMin = (e) => e.trayectos.reduce((t, x) => t + x.tiempos.totalMin, 0);

/**
 * Para cada alternativa de las paradas de `trayectos` (de `base`): lo que dice (minutos y paradas, texto incluido) coincide con lo que sale al elegirla, sumando los dos trayectos.
 * → { total, otroCambia, nombres de las que cambian el otro trayecto }
 */
function comprobarAlternativas(obt, aj, ids_ = ["ida", "vuelta"]) {
  const base = evaluarViaje(obt, aj, DATOS);
  const sal = { total: 0, otroCambia: 0, conParadasDistintas: [] };
  for (const r of base.trayectos.filter((x) => ids_.includes(x.id))) {
    const ob = base.trayectos.find((x) => x.id !== r.id);
    r.paradas.forEach((parada, i) => {
      for (const a of alternativas(obt, aj, DATOS, r.id, i)) {
        const real = evaluarViaje(obt, fijar(aj, r.id, a.id, parada.manual ? parada.id : null), DATOS);
        const o2 = real.trayectos.find((x) => x.id !== r.id);
        const etiqueta = `${r.id} ${i} ${nom(a.cargador)}`;
        sal.total++;
        // los minutos son los del viaje completo
        cerca(a.replanifica.difMinutos, totalMin(real) - totalMin(base), 1e-6, `${etiqueta}: minutos del viaje completo`);
        assert.equal(a.replanifica.viajeCompleto, true);
        const m = Math.round(totalMin(real) - totalMin(base));
        const texto = sn(textoAlternativa(a));
        assert.ok(texto.includes(m > 0 ? `ida y vuelta ${m} min más` : m < 0 ? `ida y vuelta ${-m} min menos` : "ida y vuelta, el mismo tiempo"), `${etiqueta}: ${texto}`);
        assert.ok(!/llegas \d+ min/.test(texto), `${etiqueta}: en ida y vuelta no dice «llegas N min»: ${texto}`);
        assert.equal(a.replanifica.paradas, real.trayectos.find((x) => x.id === r.id).paradas.length);
        // el otro trayecto: las mismas paradas y la misma llegada, o el texto lo dice con lo que de verdad sale
        const idsB = ob.paradas.map((p) => p.id);
        const idsR = o2.paradas.map((p) => p.id);
        const llega = (t) => Math.floor(Math.min(100, t.bateria.finalPct) + 1e-9);
        const distinto = idsB.join() !== idsR.join() || llega(ob) !== llega(o2) || Math.abs(o2.tiempos.totalMin - ob.tiempos.totalMin) >= 0.5;
        const el = o2.id === "ida" ? "la ida" : "la vuelta";
        if (!distinto) { assert.equal(a.replanifica.otro, null, `${etiqueta}: el otro trayecto no cambia`); assert.ok(!/cambia también la (ida|vuelta)/.test(texto), `${etiqueta}: ${texto}`); continue; }
        sal.otroCambia++;
        const x = a.replanifica.otro;
        assert.ok(x, `${etiqueta}: el otro trayecto cambia y no se dice`);
        assert.equal(x.id, o2.id);
        assert.equal(x.antes, ob.paradas.length);
        assert.equal(x.paradas, o2.paradas.length);
        if (x.paradas !== x.antes) {
          assert.ok(texto.includes(`cambia también ${el}: ${x.paradas} paradas en vez de ${x.antes}`), `${etiqueta}: ${texto}`);
          sal.conParadasDistintas.push({ etiqueta, antes: x.antes, ahora: x.paradas, paradas: o2.paradas.map((p) => nom(p.cargador)) });
        } else if (idsB.join() !== idsR.join()) {
          const ponen = o2.paradas.filter((p) => !idsB.includes(p.id)).map((p) => nom(p.cargador)).join(" y ");
          const quitan = ob.paradas.filter((p) => !idsR.includes(p.id)).map((p) => nom(p.cargador)).join(" y ");
          assert.ok(texto.includes(`cambia también ${el} (${ponen} en vez de ${quitan})`), `${etiqueta}: ${texto}`);
        } else if (llega(ob) !== llega(o2)) {
          assert.ok(texto.includes(`cambia también ${el} (llega con ${llega(o2)} % en vez de ${llega(ob)} %)`), `${etiqueta}: ${texto}`);
        } else assert.ok(texto.includes(`cambia también ${el}`), `${etiqueta}: ${texto}`);
      }
    });
  }
  return sal;
}

test("«Cambiar» en ida y vuelta (Barcelona, mínimo 20): los minutos son los de ida + vuelta y, si cambia la ida, el texto lo dice", () => {
  const s = comprobarAlternativas(BARCELONA_IV, ajustes({}, { vueltaMs: VUELTA, minimo: 20 }));
  assert.ok(s.total >= 30, `alternativas: ${s.total}`);
  assert.ok(s.otroCambia >= 9, `en ${s.otroCambia} el otro trayecto cambia (eran 9 de las 24 de la vuelta)`);
});

test("«Cambiar» en ida y vuelta (Burgos al 60 %): las 8 alternativas de la vuelta cambian la ida, y los minutos y el texto son los del viaje completo", () => {
  const s = comprobarAlternativas(BURGOS_IV, ajustes({}, { vueltaMs: VUELTA, soc0: 60 }), ["vuelta"]);
  assert.equal(s.total, 8);
  assert.equal(s.otroCambia, 8, "la ida cambia en las 8");
  // «Fresno de Rodilla» decía «llegas 3 min antes» y el viaje completo tarda 0,2 min menos
  const aj = ajustes({}, { vueltaMs: VUELTA, soc0: 60 });
  const fresno = alternativas(BURGOS_IV, aj, DATOS, "vuelta", 0).find((a) => /Fresno de Rodilla/.test(a.cargador.nombre));
  assert.ok(fresno && Math.abs(fresno.replanifica.difMinutos) < 1, `Fresno de Rodilla: ${fresno?.replanifica.difMinutos}`);
});

test("«Cambiar» en ida y vuelta (Barcelona, margen 15, mínimo 30, salida al 90 %): elegir Zaragoza en la vuelta pasa la ida de 2 a 3 paradas y el texto lo dice", () => {
  const aj = ajustes({ margen: 15 }, { vueltaMs: VUELTA, minimo: 30, soc0: 90 });
  const base = evaluarViaje(BARCELONA_IV, aj, DATOS);
  assert.equal(base.trayectos[0].paradas.length, 2);
  const s = comprobarAlternativas(BARCELONA_IV, aj, ["vuelta"]);
  assert.ok(s.total >= 20, `alternativas: ${s.total}`);
  const z = s.conParadasDistintas.filter((x) => /Zaragoza/.test(x.etiqueta));
  assert.ok(z.length >= 1, "Zaragoza cambia el número de paradas de la ida");
  for (const x of z) { assert.equal(x.antes, 2); assert.equal(x.ahora, 3); assert.deepEqual(x.paradas, ["Calahorra", "Sobradiel", "Vinaixa"]); }
});

test("textoAlternativa: cómo se dice que cambia el otro trayecto (otras paradas, otro número de paradas, otra llegada) y, sin ida y vuelta, «llegas N min antes»", () => {
  const cargador = { nombre: "Zaragoza, Plaza", operador: "Iberdrola" };
  const base = { id: "x", cargador, km: 100, desvioKm: 0, precio: 0.5, enDestino: false, cargaMas: null };
  const rep = (o, extra = {}) => ({ ...base, replanifica: { paradas: 3, antes: 3, cambian: [], difMinutos: -2.6, viajeCompleto: true, otro: o, ...extra } });
  const otro = (extra) => ({ id: "ida", antes: 2, paradas: 2, quitan: [], ponen: [], llegaAntesPct: 30, llegaAhoraPct: 30, ...extra });
  assert.match(sn(textoAlternativa(rep(otro({ paradas: 3, ponen: [{ nombre: "Calahorra, X" }, { nombre: "Sobradiel" }], quitan: [{ nombre: "Fraga" }] })))), /cambia también la ida: 3 paradas en vez de 2 · ida y vuelta 3 min menos/);
  assert.match(sn(textoAlternativa(rep(otro({ ponen: [{ nombre: "Sobradiel, Y" }], quitan: [{ nombre: "Gallur, Z" }] })))), /cambia también la ida \(Sobradiel en vez de Gallur\)/);
  assert.match(sn(textoAlternativa(rep(otro({ llegaAntesPct: 28.4, llegaAhoraPct: 23.9 })))), /cambia también la ida \(llega con 23 % en vez de 28 %\)/);
  assert.match(sn(textoAlternativa(rep(otro({ id: "vuelta" })))), /cambia también la vuelta/);
  assert.ok(!/cambia también la/.test(sn(textoAlternativa(rep(null)))));
  assert.match(sn(textoAlternativa(rep(null, { difMinutos: 4.2 }))), /ida y vuelta 4 min más/);
  assert.match(sn(textoAlternativa(rep(null, { viajeCompleto: false, difMinutos: -3.2 }))), /llegas 3 min antes/);
});

// ---------------------------------------------------------------------------------------------------- «obliga a cargar hasta el N %»: solo si el plan de partida no pasaba del 80 % (17-dic-2026)

test("«obliga a cargar hasta el N %» no sale si el plan de partida del trayecto ya cargaba por encima del 80 % en alguna parada (vuelta de Barcelona, mínimo 20: Vilafranca al 94 %)", () => {
  const aj = ajustes({}, { vueltaMs: VUELTA, minimo: 20 });
  const base = evaluarViaje(BARCELONA_IV, aj, DATOS).trayectos[1];
  assert.ok(base.paradas[0].salePct > 90, `Vilafranca sale al ${base.paradas[0].salePct}`);
  let alts = 0;
  base.paradas.forEach((p, i) => {
    for (const a of alternativas(BARCELONA_IV, aj, DATOS, "vuelta", i)) {
      alts++;
      assert.equal(a.cargaMas, null, `${nom(a.cargador)} dice «obliga a cargar hasta el ${a.cargaMas?.pct}»`);
      assert.ok(!/obliga a cargar/.test(textoAlternativa(a)));
    }
  });
  assert.ok(alts >= 10, `${alts} alternativas`);
  // y sigue saliendo cuando el plan de partida no pasaba del 80 % (Barcelona, ida, salida al 80 %)
  const aj80 = ajustes({}, { soc0: 80 });
  const b80 = ev(aj80);
  assert.ok(b80.paradas.every((p) => p.salePct <= 80.5));
  const con = b80.paradas.flatMap((p, i) => alternativas(BARCELONA, aj80, DATOS, "ida", i)).filter((a) => a.cargaMas);
  assert.ok(con.length >= 1, "alguna alternativa obliga a cargar por encima del 80 %");
  for (const a of con) assert.ok(a.resultado.paradas.some((p) => p.salePct > 80.5));
});

// ---------------------------------------------------------------------------------------------------- la ayuda de «Menos tiempo» es la regla del código (17-dic-2026)

test("ayuda de «Menos tiempo»: describe la regla exacta (±5 min del más rápido → menos paradas sin revisar → menos paradas; 80 % salvo +5 min o menos paradas y antes)", () => {
  const t = TEXTO_PRIORIDAD.tiempo.ayuda;
  assert.equal(t, "Entre los planes a 5 min o menos del más rápido, el de menos cargadores sin revisar y, luego, el de menos paradas. Carga hasta el 80 %; más, solo si no hay otro plan, si llegas más de 5 min antes o si lleva menos paradas y llegas antes.");
  assert.equal(t.split(/(?<=\.)\s/).length, 2, "dos frases");
});

test("rejilla de Barcelona (batería × margen × mínimo × velocidad): ninguna línea «Con menos paradas» contradice la ayuda de «Menos tiempo»", () => {
  const nCenso = (r) => r.paradas.filter((p) => p.cargador.sinRevisar).length;
  let planes = 0;
  let lineas = 0;
  let cerca5 = 0;
  const sinExplicar = [];
  for (const soc0 of [55, 60, 65, 70, 75, 80, 85, 90, 95, 100]) for (const margen of [10, 15, 20]) for (const minimo of [0, 20, 30, 40]) for (const velocidadRelativa of [90, 100, 110, 120]) {
    const viaje = { soc0, minimo, velocidadRelativa };
    const X = ev(ajustes({ margen }, { ...viaje, prioridad: "tiempo" }));
    if (X.estado !== "con_paradas") continue;
    planes++;
    const o = X.otraPrioridad;
    if (!o) continue;
    lineas++;
    assert.ok(o.difParadas < 0 && o.prioridad === "paradas", "la línea es «con menos paradas»");
    if (o.difMinutos > 5 + 1e-9) continue; // a más de 5 min: la ayuda no promete nada en contra
    cerca5++;
    // un plan con menos paradas a 5 min o menos que no se eligió: la ayuda lo explica solo si (a) pasa del 80 % y no llega antes, o (b) el elegido tiene menos cargadores sin revisar
    const Y = ev(ajustes({ margen }, { ...viaje, prioridad: "paradas" }));
    const pasaDel80SinLlegarAntes = Y.topeUsado === 100 && X.topeUsado === 80 && Y.tiempos.totalMin >= X.tiempos.totalMin - 1e-9;
    if (!pasaDel80SinLlegarAntes && !(nCenso(X) < nCenso(Y))) sinExplicar.push({ ...viaje, margen, difMinutos: o.difMinutos, topes: [X.topeUsado, Y.topeUsado] });
  }
  console.log(`  rejilla: ${planes} planes con paradas, ${lineas} con la línea «con menos paradas», ${cerca5} a 5 min o menos (explicadas por la ayuda: ${cerca5 - sinExplicar.length})`);
  assert.ok(planes >= 400, `${planes} planes`);
  assert.ok(cerca5 >= 40, `la rejilla tiene que cubrir el caso (${cerca5})`);
  assert.deepEqual(sinExplicar, []);
});
