// Tarjetas del catálogo real (datos/tarjetas.json) en el motor y en la pantalla: precio por potencia de la estación, precio aproximado («≈»), exclusiones de las tarjetas de itinerancia
// (Tesla, y los operadores que no aceptan la tarjeta Toyota), «Mis tarjetas» («Vale en» y «Precio») y la línea de órdenes, que comprueba --redes y --tarjetas antes de pedir nada a la red.
//   node --test tests/tarjetas_motor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tarjetasValidas } from "../js/calculo.js";
import { planificar, tarjetaValeEn, tarifaTarjeta, precioTarjetaEn, precioDeEntrada } from "../js/carga.js";
import { rangoPrecio } from "../js/precios.js";
import { parametros, simular, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { simularEscenarios } from "../js/veredicto.js";
import { textoPagoParada, textoValeEn, textoPrecioTarjeta } from "../js/vista.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const leer = (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const TARJETAS = tarjetasValidas(leer("datos/tarjetas.json"));
const por = (id) => TARJETAS.find((t) => t.id === id);
const sn = (t) => t.replaceAll(" ", " ");

// ---------------------------------------------------------------------------------------------------- precio por potencia

test("Wenea: el precio depende de la potencia de la estación (50 kW → 0,49; 149 kW → 0,49; 150 kW → 0,59); sin potencia conocida, el tramo bajo y aproximado", () => {
  const wenea = por("wenea");
  assert.ok(wenea, "Wenea está en el catálogo y lo acepta el motor");
  const en = (potenciaKw) => ({ operador: "Wenea", potenciaKw });
  assert.deepEqual(precioTarjetaEn(wenea, en(50)), { tarifa: 0.49, aprox: false });
  assert.deepEqual(precioTarjetaEn(wenea, en(149)), { tarifa: 0.49, aprox: false });
  assert.deepEqual(precioTarjetaEn(wenea, en(150)), { tarifa: 0.59, aprox: false });
  assert.deepEqual(precioTarjetaEn(wenea, en(350)), { tarifa: 0.59, aprox: false });
  assert.equal(tarifaTarjeta(wenea, en(50)), 0.49);
  assert.deepEqual(precioTarjetaEn(wenea, { operador: "Wenea" }), { tarifa: 0.49, aprox: true }, "sin potencia: el tramo más bajo, nunca exacto");
  assert.equal(precioTarjetaEn(wenea, { operador: "Repsol", potenciaKw: 150 }), null, "otra red: no vale");
});

test("Waylet en Repsol: 0,62 en ultrarrápida (150 kW o más), «desde 0,48» por debajo (aproximado); en otras redes vale pero sin precio publicado", () => {
  const waylet = por("waylet");
  assert.deepEqual(precioTarjetaEn(waylet, { operador: "Repsol", potenciaKw: 150 }), { tarifa: 0.62, aprox: false });
  assert.deepEqual(precioTarjetaEn(waylet, { operador: "Repsol", potenciaKw: 100 }), { tarifa: 0.48, aprox: true });
  assert.equal(tarjetaValeEn(waylet, { operador: "Atlante", potenciaKw: 150 }), true);
  assert.equal(precioTarjetaEn(waylet, { operador: "Atlante", potenciaKw: 150 }), null);
});

test("IONITY: su 0,62 es un «desde», siempre aproximado; Eranovum: tabla por potencia y hora (0,43–0,55 €/kWh)", () => {
  assert.deepEqual(precioTarjetaEn(por("ionity"), { operador: "IONITY", potenciaKw: 350 }), { tarifa: 0.62, aprox: true });
  const era = (kw) => precioTarjetaEn(por("eranovum"), { operador: "Eranovum", potenciaKw: kw });
  assert.deepEqual(rangoPrecio(era(60).tarifa), { min: 0.43, max: 0.46 });
  assert.deepEqual(rangoPrecio(era(120).tarifa), { min: 0.46, max: 0.5 });
  assert.deepEqual(rangoPrecio(era(150).tarifa), { min: 0.49, max: 0.55 });
  assert.equal(era(60).aprox, false);
});

test("precioDeEntrada: sin tramo que cubra la potencia no hay precio; el aviso `aprox` de la tarjeta lo heredan los precios sueltos y se puede quitar tramo a tramo", () => {
  const e = { tramos: [{ desdeKw: 100, precio: 0.5 }] };
  assert.equal(precioDeEntrada(e, 60), null);
  assert.deepEqual(precioDeEntrada(e, 100), { tarifa: 0.5, aprox: false });
  assert.deepEqual(precioDeEntrada(0.5, 60, true), { tarifa: 0.5, aprox: true });
  assert.deepEqual(precioDeEntrada({ aprox: true, tramos: [{ desdeKw: 0, precio: 0.4 }, { desdeKw: 100, precio: 0.5, aprox: false }] }, 150), { tarifa: 0.5, aprox: false });
  assert.deepEqual(precioDeEntrada({ aprox: true, tramos: [{ desdeKw: 0, precio: 0.4 }, { desdeKw: 100, precio: 0.5, aprox: false }] }, 60), { tarifa: 0.4, aprox: true });
});

// ---------------------------------------------------------------------------------------------------- en el plan: «≈» solo con precio aproximado

const KM_GRADO = 111.195;
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const meteoSint = meteoFija({ T: 8, v: 0, d: 0, p: 0 });
const ruta = (km) => tramosSinteticos(km, { v: 100 }).map((t) => ({ ...t, lat: 40 + (t.km0 + t.L / 2000) / KM_GRADO, lon: -3 }));
const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null, directo: null };
function cargador(id, km, { potencia = 350, operador = "Otra", precios = { directo: 0.9 } } = {}) {
  const lat = 40 + km / KM_GRADO;
  return { id, nombre: `Cargador ${id}`, operador, lat, lon: -3, via: "prueba", potenciaKw: potencia, tomasCc: 4, precios: { ...sinPrecios, ...precios } };
}
const KWH_KM = simular({ tramos: ruta(100), P, velocidad: { relativa: 100, maxima: null }, meteo: meteoSint, salidaMs: SAL, soc0: 100, masaKg: masa(P) }).kwh / 100;
const kmPara = (pct) => ((pct / 100) * BAT) / KWH_KM;
function caso({ gasto = 100, soc0 = 70, cargadores, tarjetas, ...resto }) {
  const tramos = ruta(kmPara(gasto));
  const escenario = simularEscenarios({ tramos, P, velocidad: { relativa: 100 }, meteo: meteoSint, salidaMs: SAL, soc0, masaKg: masa(P) }).previsto;
  return { tramos, escenario, soc0, cargadores, curva: CURVA, pago: "directo", minimo: 25, P, tarjetas, ...resto };
}
const parada = (tarjeta, c) => planificar(caso({ cargadores: [c], tarjetas: [tarjeta], modoTarjetas: "solo" })).paradas[0];

test("el precio aproximado de una tarjeta sale con «≈» en el texto de la parada y el exacto, sin él", () => {
  const km = kmPara(100) / 2;
  const wenea = por("wenea");
  const exacta = parada(wenea, cargador("w150", km, { operador: "Wenea", potencia: 150 }));
  assert.equal(exacta.precio, 0.59);
  assert.equal(exacta.pago.aprox, false);
  assert.equal(exacta.precioAprox, false);
  assert.equal(sn(textoPagoParada(exacta, { hayTarjetas: true })), "con Wenea · 0,59 €/kWh");
  const w100 = parada(wenea, cargador("w100", km, { operador: "Wenea", potencia: 100 }));
  assert.equal(w100.precio, 0.49, "la estación de 100 kW cobra el tramo bajo");

  const waylet = por("waylet");
  const desde = parada(waylet, cargador("r100", km, { operador: "Repsol", potencia: 100 }));
  assert.equal(desde.precio, 0.48);
  assert.equal(desde.pago.aprox, true);
  assert.equal(desde.precioAprox, true, "el total del plan también lleva «≈»");
  assert.equal(sn(textoPagoParada(desde, { hayTarjetas: true })), "con Waylet (Repsol) · ≈ 0,48 €/kWh");
  const ultra = parada(waylet, cargador("r350", km, { operador: "Repsol", potencia: 350 }));
  assert.equal(ultra.precio, 0.62);
  assert.equal(sn(textoPagoParada(ultra, { hayTarjetas: true })), "con Waylet (Repsol) · 0,62 €/kWh");

  const ion = parada(por("ionity"), cargador("i", km, { operador: "IONITY" }));
  assert.equal(ion.pago.aprox, true);
  assert.match(sn(textoPagoParada(ion, { hayTarjetas: true })), /con IONITY \(app\) · ≈ 0,62 €\/kWh/);
});

// ---------------------------------------------------------------------------------------------------- exclusiones

test("una tarjeta de itinerancia no vale en Tesla; la de Toyota tampoco en Galp, Carrefour, BSM, Plenoil, Prio Recharge ni Bonpreu; sí en Repsol", () => {
  const roaming = TARJETAS.filter((t) => t.tipo === "itinerancia" && t.redes === "todas");
  assert.ok(roaming.length >= 9);
  for (const t of roaming) {
    assert.equal(tarjetaValeEn(t, { operador: "Tesla" }), false, `${t.id} en Tesla`);
    assert.equal(tarifaTarjeta(t, { operador: "Tesla", potenciaKw: 250 }), null, `${t.id}: sin precio en Tesla`);
    assert.equal(tarjetaValeEn(t, { operador: "Repsol" }), true, `${t.id} en Repsol`);
    assert.equal(tarjetaValeEn(t, { operador: "Repsol | Tesla" }), true, `${t.id}: una estación de dos redes vale por la que sí`);
    assert.equal(tarjetaValeEn(t, {}), true, `${t.id}: estación sin operador conocido`);
  }
  const toyota = por("toyota-charging");
  for (const red of ["Galp", "Carrefour", "BSM", "Plenoil", "Prio Recharge", "Bonpreu", "Tesla"]) assert.equal(tarjetaValeEn(toyota, { operador: red }), false, `Toyota en ${red}`);
  assert.equal(tarjetaValeEn(toyota, { operador: "Repsol" }), true);
  assert.equal(tarjetaValeEn(por("electromaps"), { operador: "Galp" }), true, "Electromaps solo excluye Tesla");
  // en el plan, «solo con mis tarjetas» no usa un Tesla con una tarjeta de itinerancia
  const km = kmPara(100) / 2;
  const p = planificar(caso({ cargadores: [cargador("t", km, { operador: "Tesla" })], tarjetas: [por("electromaps")], modoTarjetas: "solo" }));
  assert.equal(p.paradas.length, 0);
  assert.ok(p.sinPlan, "sin ninguna estación donde valga la tarjeta, no hay plan");
  assert.equal(planificar(caso({ cargadores: [cargador("t", km, { operador: "Tesla" })], tarjetas: [por("electromaps")], modoTarjetas: "flexible" })).paradas[0].pago.tarjeta, null, "con flexibilidad: Tesla se paga directo, sin la tarjeta");
});

test("una red de la tarjeta que ya no existe en los datos no casa con nada y no rompe: la tarjeta no vale en ninguna estación", () => {
  const fantasma = { id: "x", nombre: "X", tipo: "red", redes: ["RedQueYaNoExiste"], precios: { porDefecto: 0.4, porRed: {} } };
  for (const op of ["Repsol", "Iberdrola | bp pulse", "", undefined]) assert.equal(tarjetaValeEn(fantasma, { operador: op }), false);
  assert.equal(tarifaTarjeta(fantasma, { operador: "Repsol" }), null);
  // y el motor lo acepta (la forma es válida aunque la red no exista)
  assert.equal(tarjetasValidas({ tarjetas: [fantasma] }).length, 1);
});

test("tarjetasValidas: descarta tramos mal formados, `excluye` que no es una lista y `aprox` que no es booleano", () => {
  const base = { id: "a", nombre: "A", tipo: "red", redes: ["R"], precios: { porDefecto: null, porRed: {} } };
  const con = (cambios) => tarjetasValidas({ tarjetas: [{ ...base, ...cambios }] }).length;
  assert.equal(con({}), 1);
  assert.equal(con({ precios: { porDefecto: { tramos: [{ desdeKw: 0, precio: 0.4 }, { desdeKw: 100, precio: 0.5 }] }, porRed: {} } }), 1);
  assert.equal(con({ precios: { porDefecto: { tramos: [] }, porRed: {} } }), 0, "sin tramos");
  assert.equal(con({ precios: { porDefecto: { tramos: [{ desdeKw: 0, precio: 0.4 }, { desdeKw: 0, precio: 0.5 }] }, porRed: {} } }), 0, "desdeKw repetido");
  assert.equal(con({ precios: { porDefecto: { tramos: [{ desdeKw: -1, precio: 0.4 }] }, porRed: {} } }), 0);
  assert.equal(con({ precios: { porDefecto: { tramos: [{ desdeKw: 0, precio: -1 }] }, porRed: {} } }), 0);
  assert.equal(con({ precios: { porDefecto: null, porRed: { R: { tramos: [{ desdeKw: 0, precio: 0.4, aprox: "sí" }] } } } }), 0);
  assert.equal(con({ precios: { porDefecto: null, porRed: {}, aprox: 1 } }), 0);
  assert.equal(con({ excluye: ["Tesla"] }), 1);
  assert.equal(con({ excluye: "Tesla" }), 0);
});

// ---------------------------------------------------------------------------------------------------- «Mis tarjetas»

test("«Mis tarjetas»: «Vale en: …» y «Precio: …» de cada tarjeta, con «no publicado» si no hay precio", () => {
  assert.equal(textoValeEn(por("iberdrola")), "Vale en: Iberdrola, bp pulse");
  assert.equal(textoValeEn(por("electromaps")), "Vale en: todas las redes salvo Tesla");
  assert.equal(textoValeEn(por("toyota-charging")), "Vale en: todas las redes salvo Tesla, Carrefour, BSM, Galp, Plenoil, Prio Recharge, Bonpreu");
  assert.equal(textoValeEn({ redes: "todas" }), "Vale en: todas las redes");
  assert.equal(textoPrecioTarjeta(por("iberdrola")), "Precio: no publicado");
  assert.equal(textoPrecioTarjeta(por("electromaps")), "Precio: no publicado");
  assert.equal(textoPrecioTarjeta(por("toyota-charging")), "Precio: no publicado");
  assert.equal(sn(textoPrecioTarjeta(por("endesa-x-way"))), "Precio: 0,55 €/kWh");
  assert.equal(sn(textoPrecioTarjeta(por("wenea"))), "Precio: 0,49–0,59 €/kWh según la potencia");
  assert.equal(sn(textoPrecioTarjeta(por("waylet"))), "Precio: ≈ 0,48–0,62 €/kWh según la potencia");
  assert.equal(sn(textoPrecioTarjeta(por("eranovum"))), "Precio: 0,43–0,55 €/kWh según la potencia y la hora");
  assert.equal(sn(textoPrecioTarjeta(por("ionity"))), "Precio: ≈ 0,62 €/kWh");
  // ningún nombre del catálogo lleva la lista cruda de redes
  for (const t of TARJETAS) assert.ok(!t.nombre.includes("|"), t.nombre);
});

test("app.js pinta «Vale en» y «Precio» bajo cada tarjeta de «Mis tarjetas» y filtra las redes añadidas que ya no existen, como las preferidas", () => {
  const app = readFileSync(join(raiz, "js/app.js"), "utf8");
  assert.match(app, /textoValeEn\(t\)/);
  assert.match(app, /textoPrecioTarjeta\(t\)/);
  assert.ok(!app.includes('"Precios: "'), "ya no se rotula «Precios: fuente»");
  assert.match(app, /const anadidasVigentes = \(lista\) => \(redes\.length \? \(lista \?\? \[\]\)\.filter\(\(n\) => redes\.some/);
  assert.match(app, /redesEfectivas\(preferidasVigentes\(\), anadidasVigentes\(c\.redesAnadidas\), c\.redesQuitadas\)/);
  assert.match(app, /anadidasVigentes\(ef\.redesAnadidas\)\.map/);
});

// ---------------------------------------------------------------------------------------------------- línea de órdenes

test("CLI: --redes y --tarjetas desconocidos fallan antes de pedir ruta o meteo (ni una línea de progreso en la salida de error)", () => {
  const cli = join(raiz, "cli", "calcular.mjs");
  const base = ["--origen", "43.263,-2.935", "--destino", "42.340,-3.704", "--salida", "2026-12-20 08:00"];
  for (const [flag, valor, texto] of [["--redes", "RedQueNoExiste", /--redes: «RedQueNoExiste»/], ["--tarjetas", "noexiste", /--tarjetas: «noexiste»/]]) {
    const r = spawnSync(process.execPath, [cli, ...base, flag, valor], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, texto);
    assert.ok(!r.stderr.includes("· "), `sin progreso de red: ${r.stderr}`);
  }
});
