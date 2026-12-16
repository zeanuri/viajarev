// Pruebas de la elección de coche de «Mi coche» (28-nov): consumo de referencia sugerido, batería sugerida, tracción, índice del listado cerrado y selectores encadenados (js/coches.js),
// «Mi coche no está» y las fichas de antes, el correo «Proponer un coche que falta» y la página. Sin red.
//   node --test tests/vehiculos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parametros } from "../js/motor.js";
import { CONSUMO_REF_WH_KM, LIMITES, cocheDefecto, leerCoche, ID_DEFECTO, hayFicha, consumoRefMotor } from "../js/coche.js";
import { traccionDeTexto, idGrupo, indexarVehiculos, datosDeGrupo, referenciaDeGrupo, bateriaCuadra, bateriaSugerida, COCIENTE_BATERIA, DIVISOR_BATERIA_SUGERIDA, textoAutonomiaReferencia, avisoBateria, textoEstadoConsumo, etiquetaTecnica, grupoDeFicha, acabadosDeGrupo, acabadoVigente, normalizar, claveCoche, ATRIBUCION_DGT, ATRIBUCION_OPEN_EV } from "../js/coches.js";
import { correoCoche, TEXTO_PROPONER_COCHE, CORREO_DESARROLLO } from "../js/vista.js";
import { AUTONOMIA_MIN_WLTP_KM } from "../js/contrato.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const leer = (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const sn = (s) => s.replaceAll(" ", " ");

// ------------------------------------------------------------------------------------------------ consumo de referencia sugerido

test("consumo de referencia sugerido: Toyota, Lexus y Subaru = 180 × WLTP ÷ 134; el resto, 1,20 × WLTP; sin consumo, null; acotado a 90-360", () => {
  assert.equal(CONSUMO_REF_WH_KM, 134);
  assert.equal(consumoRefMotor(P), 180);
  const g = (marca, wh) => ({ marca, modelo: "X", kw: 100, km: 400, wh });
  // los cuatro ejemplos del encargo
  assert.equal(referenciaDeGrupo(g("Toyota", 134), P), 180, "C-HR+ de 605 km");
  assert.equal(referenciaDeGrupo(g("Toyota", 157), P), 211, "C-HR+ AWD");
  assert.equal(referenciaDeGrupo(g("Tesla", 132), P), 158, "Model 3");
  assert.equal(referenciaDeGrupo(g("Kia", 153), P), 184, "EV3");
  // Lexus y Subaru como Toyota (sin importar mayúsculas ni acentos); las demás, por 1,20
  assert.equal(referenciaDeGrupo(g("LEXUS", 150), P), 201);
  assert.equal(referenciaDeGrupo(g("subaru", 150), P), 201);
  assert.equal(referenciaDeGrupo(g("Mazda", 150), P), 180);
  // sin consumo, sin referencia; acotado
  for (const malo of [null, undefined, 0, -3, NaN, "134"]) assert.equal(referenciaDeGrupo(g("Kia", malo), P), null, String(malo));
  assert.equal(referenciaDeGrupo(g("Kia", 40), P), LIMITES.consumoRef[0]);
  assert.equal(referenciaDeGrupo(g("Kia", 400), P), LIMITES.consumoRef[1]);
  assert.equal(referenciaDeGrupo(g("Toyota", 400), P), LIMITES.consumoRef[1]);
  assert.equal(referenciaDeGrupo(null, P), null);
});

test("consumo de referencia sugerido sobre la lista real, ponderado por matriculaciones: ninguno por debajo de 130 Wh/km y al menos el 99 % entre 130 y 280 (decisión del usuario, 11-dic)", () => {
  const vs = leer("datos/vehiculos_es.json").vehiculos;
  let total = 0, bajo = 0, medio = 0;
  for (const v of vs) {
    const r = referenciaDeGrupo(v, P);
    assert.ok(Number.isInteger(r) && r >= LIMITES.consumoRef[0] && r <= LIMITES.consumoRef[1], idGrupo(v));
    total += v.n;
    if (r < 130) bajo += v.n;
    else if (r <= 280) medio += v.n;
  }
  // el más bajo de la lista es el Ioniq (115 Wh/km WLTP → 138); por encima de 280 quedan furgonetas y SUV grandes (0,8 %), con su valor y el aviso de «poco habitual»
  assert.equal(bajo, 0, `por debajo de 130: ${((100 * bajo) / total).toFixed(2)} %`);
  assert.ok(medio / total >= 0.99, `entre 130 y 280: ${((100 * medio) / total).toFixed(2)} %`);
  // el C-HR+ de por defecto de la lista da exactamente el motor (factorConsumo 1)
  assert.equal(referenciaDeGrupo(vs.find((v) => idGrupo(v) === ID_DEFECTO), P), 180);
});

test("el consumo de referencia del motor es 180 Wh/km y el C-HR+ de por defecto da factorConsumo 1 exacto", async () => {
  const { factorDeCoche } = await import("../js/coche.js");
  assert.equal(consumoRefMotor(P), 180);
  assert.equal(cocheDefecto(P).consumoRef, 180);
  assert.equal(factorDeCoche(cocheDefecto(P), P), 1);
  assert.equal(factorDeCoche(null, P), 1);
});

// ------------------------------------------------------------------------------------------------ tracción

test("tracción: «4x4» para AWD, doble motor, xDrive, 4MATIC, quattro…; «4x2» para RWD, FWD, 2WD, sDrive, eDrive; si no lo dice, o se contradice, null", () => {
  for (const t of ["Long Range AWD", "73 kWh Dual Motor", "GLC 400 4MATIC WITH EQ", "EQC 400 4MATIC+", "IX3 50 XDRIVE", "M60 xDrive Sedan", "50 quattro", "Pro 4MOTION", "e-4ORCE 87kWh", "4WD", "4x4", "awd"]) {
    assert.equal(traccionDeTexto(t), "4x4", t);
  }
  for (const t of ["Long Range 2WD", "82.5 kWh RWD Design", "Standard Range FWD", "IX1 EDRIVE20", "i4 eDrive40", "sDrive20", "4x2"]) assert.equal(traccionDeTexto(t), "4x2", t);
  for (const t of ["Long Range", "Model 3", "EV3", "ID.4 PRO 210KW", "", null, undefined, "Standard Range Plus", "RWD AWD", "AWDX", "2WDS"]) assert.equal(traccionDeTexto(t), null, String(t));
});

// ------------------------------------------------------------------------------------------------ índice y selectores encadenados

const G = (marca, modelo, kw, km, wh, extra = {}) => ({ marca, modelo, kw, km, wh, anios: [2024], n: 50, ...extra });
const LISTA = [
  G("Toyota", "C-HR+", 167, 605, 134, { traccion: "4x2", version: "Electric 250 · 77 kWh · 4x2", bateriaKwh: 72, cargaMaxKw: 150, origen: "propio", fecha: "2026-11-28", anios: [2026] }),
  G("Toyota", "C-HR+", 167, 500, 157, { traccion: "4x4", version: "Electric 350 AWD-i · 77 kWh · 4x4", bateriaKwh: 72, cargaMaxKw: 150, origen: "propio", fecha: "2026-11-28", anios: [2026] }),
  G("Tesla", "Model 3", 208, 515, 132, { anios: [2023, 2024, 2025, 2026] }),
  G("Tesla", "Model 3", 208, 515, 138, { anios: [2025] }),
  G("Tesla", "Model 3", 366, 630, 140, { traccion: "4x4", anios: [2024] }),
  G("Tesla", "Model Y", 220, 535, 131, { bateriaKwh: 75, cargaMaxKw: 250, origen: "openev" }),
  G("Kia", "EV3", 150, 600, 150, { bateriaKwh: 78.1, origen: "openev", anios: [2025, 2026] }),
  G("Kia", "EV3", 50, 430, 145),
  G("Seat", "Mii", 61, null, null, { anios: [2020] }),
];
const indice = indexarVehiculos(LISTA);

test("el id de un grupo es marca-modelo-kW-km-Wh; el del C-HR+ Electric 250 es el que se preselecciona y el listado real lo tiene", () => {
  assert.equal(idGrupo(LISTA[0]), "toyota-c-hr-167-605-134");
  assert.equal(idGrupo(LISTA[8]), "seat-mii-61-x-x");
  assert.equal(idGrupo({ marca: "Citroën", modelo: "Ë-C3  Max", kw: 83, km: 330, wh: 130 }), "citroen-e-c3-max-83-330-130");
  assert.equal(ID_DEFECTO, idGrupo(LISTA[0]));
  const real = indexarVehiculos(leer("datos/vehiculos_es.json").vehiculos);
  assert.ok(real.grupo(ID_DEFECTO));
  assert.deepEqual([real.grupo(ID_DEFECTO).marca, real.grupo(ID_DEFECTO).modelo, real.grupo(ID_DEFECTO).anios], ["Toyota", "C-HR+", [2026]]);
  // el coche por defecto de la ficha está en el listado: mismo modo «lista» y mismos números que la ficha
  const d = cocheDefecto(P);
  const g = grupoDeFicha(real, d);
  assert.ok(g, "la ficha por defecto es de un grupo del listado");
  const dg = datosDeGrupo(g, P);
  assert.deepEqual([dg.bateriaKwh, dg.cargaMaxKw, dg.consumoRef, dg.version], [d.bateriaKwh, d.cargaMaxKw, d.consumoRef, d.version]);
  assert.ok(g.anios.includes(d.anio));
});

test("selectores encadenados: marcas, modelos de una marca, versiones de un modelo (con tracción, kW y autonomía); sin mayúsculas ni acentos", () => {
  assert.deepEqual(indice.marcas(), ["Kia", "Seat", "Tesla", "Toyota"]);
  assert.deepEqual(indice.modelos("Tesla"), ["Model 3", "Model Y"]);
  assert.deepEqual(indice.modelos("tesla"), ["Model 3", "Model Y"]);
  assert.deepEqual(indice.modelos("Marca inventada"), []);
  assert.deepEqual(indice.versiones("Tesla", "Modelo inventado"), []);
  assert.deepEqual(indice.versiones("Toyota", "C-HR+").map((v) => v.etiqueta), ["Electric 350 AWD-i · 77 kWh · 4x4", "Electric 250 · 77 kWh · 4x2"].sort((a, b) => 0) && ["Electric 350 AWD-i · 77 kWh · 4x4", "Electric 250 · 77 kWh · 4x2"]);
  // sin nombre propio: tracción (si se sabe) · kW · km
  assert.equal(etiquetaTecnica(LISTA[4]), "4x4 · 366 kW · 630 km");
  assert.equal(etiquetaTecnica(LISTA[5]), "220 kW · 535 km");
  assert.equal(etiquetaTecnica(LISTA[8]), "61 kW");
  const ev3 = indice.versiones("Kia", "EV3");
  assert.deepEqual(ev3.map((v) => v.etiqueta), ["50 kW · 430 km", "150 kW · 600 km"]);
  assert.deepEqual(indice.buscar("kia", "ev3", ev3[1].id).anios, [2025, 2026]);
  assert.equal(indice.buscar("Kia", "Model 3", ev3[1].id), null, "el id tiene que ser de esa marca y ese modelo");
  assert.equal(indice.buscar("Kia", "EV3", "no-existe"), null);
  assert.equal(indice.grupo(ev3[0].id).kw, 50);
  assert.equal(indice.grupo("no-existe"), null);
});

test("dos versiones del mismo modelo con los mismos kW y autonomía se distinguen por el consumo («· 138 Wh/km»), nunca con la misma etiqueta", () => {
  const m3 = indice.versiones("Tesla", "Model 3").map((v) => v.etiqueta);
  assert.deepEqual(m3, ["208 kW · 515 km · 132 Wh/km", "208 kW · 515 km · 138 Wh/km", "4x4 · 366 kW · 630 km"]);
  assert.equal(new Set(m3).size, m3.length);
  // si ni así se distinguen (mismo consumo sin dato), por las matriculaciones
  const raros = indexarVehiculos([G("X", "Y", 100, 300, null, { n: 20, version: "Mismo nombre" }), G("X", "Y", 110, 300, null, { n: 30, anios: [2025], version: "Mismo nombre" })]);
  const e = raros.versiones("X", "Y").map((v) => v.etiqueta);
  assert.equal(new Set(e).size, 2);
  assert.ok(e.every((t) => t.includes("consumo sin dato") && /matric\./.test(t)), e.join(" | "));
  // el listado real: ninguna etiqueta repetida dentro de un modelo
  const real = indexarVehiculos(leer("datos/vehiculos_es.json").vehiculos);
  let versiones = 0;
  for (const ma of real.marcas()) for (const mo of real.modelos(ma)) {
    const et = real.versiones(ma, mo).map((v) => v.etiqueta);
    versiones += et.length;
    assert.equal(new Set(et).size, et.length, `${ma} ${mo}`);
    assert.ok(et.every((t) => t.length <= 40), `${ma} ${mo}: ${et.find((t) => t.length > 40)}`);
  }
  assert.ok(versiones > 900);
});

test("lo que rellena un grupo y de dónde sale: dato propio, aproximado de Open EV Data, calculado con el WLTP de esa versión o «escríbela tú»", () => {
  const propio = datosDeGrupo(LISTA[0], P);
  assert.deepEqual([propio.bateriaKwh, propio.cargaMaxKw, propio.consumoRef, propio.bateriaAprox], [72, 150, 180, false]);
  assert.equal(propio.texto, "Datos propios revisados (2026-11-28): batería 72 kWh y carga 150 kW.");
  assert.equal(propio.textoReferencia, "Sugerido: 180 Wh/km, contrastado con viajes reales.", "el C-HR+ de por defecto no es aproximado");
  const e350 = datosDeGrupo(LISTA[1], P);
  assert.equal(e350.consumoRef, 211);
  assert.equal(e350.textoReferencia, "Sugerido para tu coche: 211 Wh/km, calculado con su consumo WLTP (aproximado).");
  const aprox = datosDeGrupo(LISTA[5], P);
  assert.equal(aprox.texto, "Batería 75 kWh y carga 250 kW aproximadas, de Open EV Data: compruébalas.");
  assert.equal(aprox.consumoRef, 157, "Tesla Model Y: 1,20 × 131");
  // batería aproximada sin potencia de carga: la pide
  const sinCarga = datosDeGrupo(LISTA[6], P);
  assert.deepEqual([sinCarga.bateriaKwh, sinCarga.cargaMaxKw, sinCarga.bateriaAprox], [78.1, null, false]);
  assert.equal(sinCarga.texto, "Batería 78,1 kWh aproximadas, de Open EV Data: compruébalas. Potencia de carga sin dato: escríbela tú.");
  // sin batería ni carga pero con autonomía y consumo WLTP (Tesla Model 3): se sugiere la de ESA versión, km × wh ÷ 1000 ÷ 1,20, y se dice que es aproximada
  const nada = datosDeGrupo(LISTA[2], P);
  assert.deepEqual([nada.bateriaKwh, nada.cargaMaxKw, nada.consumoRef, nada.bateriaAprox], [57, null, 158, true]);
  assert.equal(nada.bateriaKwh, Math.round((515 * 132) / 1000 / 1.2));
  assert.equal(nada.texto, "Batería aproximada de esta versión, calculada con su autonomía y su consumo WLTP: compruébala. Potencia de carga sin dato: escríbela tú.");
  // otra versión del mismo modelo con otros km y wh: su propia batería (nunca la de la hermana)
  assert.equal(datosDeGrupo(LISTA[4], P).bateriaKwh, Math.round((630 * 140) / 1000 / 1.2));
  // sin consumo ni autonomía: sin batería sugerida, sin referencia
  const sinWh = datosDeGrupo(LISTA[8], P);
  assert.deepEqual([sinWh.bateriaKwh, sinWh.consumoRef, sinWh.bateriaAprox], [null, null, false]);
  assert.equal(sinWh.texto, "Batería y potencia de carga sin dato: escríbelas tú.");
  assert.equal(sinWh.textoReferencia, "Consumo de referencia sin dato: escríbelo tú.");
  assert.equal(sinWh.version, "61 kW");
});

test("regla de la batería: autonomía × consumo WLTP ÷ batería entre 0,98 y 1,30; true / false / null; la sugerida divide por 1,20", () => {
  assert.deepEqual(COCIENTE_BATERIA, [0.98, 1.3]);
  assert.equal(DIVISOR_BATERIA_SUGERIDA, 1.2);
  const kia = { km: 435, wh: 150 };
  assert.equal(bateriaCuadra(kia, 78), false, "435 km × 150 Wh/km = 65 kWh: con 78 kWh el cociente es 0,84");
  assert.equal(bateriaCuadra(kia, 54), true);
  assert.equal(bateriaCuadra(kia, 65.25 / 0.98), true, "límite inferior inclusivo");
  assert.equal(bateriaCuadra(kia, 65.25 / 1.3), true, "límite superior inclusivo");
  assert.equal(bateriaCuadra(kia, 65.25 / 1.31), false);
  assert.equal(bateriaCuadra(kia, 65.25 / 0.97), false);
  assert.equal(bateriaCuadra({ km: 595, wh: 153 }, 78), true);
  assert.equal(bateriaCuadra({ km: 575, wh: 158 }, 78), true);
  for (const g of [{ km: null, wh: 150 }, { km: 400 }, { km: 400, wh: 0 }, null, undefined]) assert.equal(bateriaCuadra(g, 60), null);
  for (const b of [null, undefined, 0, -5, NaN, "60"]) assert.equal(bateriaCuadra(kia, b), null, String(b));
  // la batería sugerida es de cada versión
  assert.equal(bateriaSugerida(kia), 54);
  assert.equal(bateriaSugerida({ km: 595, wh: 153 }), 76);
  assert.equal(bateriaSugerida({ km: null, wh: 150 }), null);
  assert.equal(bateriaSugerida({ km: 20, wh: 100 }), null, "por debajo de los límites de la ficha no se sugiere");
  // el aviso de la página, con los números del grupo
  assert.equal(avisoBateria(kia, 78), "Con esta batería no cuadra la autonomía WLTP de tu coche (435 km): compruébala.");
  assert.equal(avisoBateria(kia, 54), null);
  assert.equal(avisoBateria({ km: null, wh: 150 }, 78), null, "sin autonomía no se puede decir");
});

test("la regla sobre la lista real: todo grupo con batería cuadra; Kia EV3 de 595 y 575 km conserva 78 kWh, la de 435 km no tiene y se sugiere 54", () => {
  const vs = leer("datos/vehiculos_es.json").vehiculos;
  for (const v of vs) {
    if (v.bateriaKwh == null) continue;
    assert.notEqual(bateriaCuadra(v, v.bateriaKwh), false, `${idGrupo(v)}: ${v.bateriaKwh} kWh no cuadra con ${v.km} km × ${v.wh} Wh/km`);
  }
  const ev3 = vs.filter((v) => v.marca === "Kia" && v.modelo === "EV3");
  const por = (km, wh) => ev3.find((v) => v.km === km && v.wh === wh);
  assert.equal(por(595, 153).bateriaKwh, 78);
  assert.equal(por(575, 158).bateriaKwh, 78);
  const corta = por(435, 150);
  assert.ok(corta, "el grupo de 435 km existe");
  assert.deepEqual([corta.bateriaKwh, corta.cargaMaxKw, corta.origen], [undefined, undefined, undefined]);
  assert.equal(Math.round((435 * 150) / 1000 / 1.2), 54);
  const d = datosDeGrupo(corta, P);
  assert.deepEqual([d.bateriaKwh, d.bateriaAprox], [54, true]);
  // los de nombre propio y los completados con la cifra del fabricante no se tocan
  for (const v of vs.filter((x) => x.origen === "propio")) assert.ok(v.bateriaKwh > 0 && v.cargaMaxKw > 0, idGrupo(v));
});

test("textos de la ficha: autonomía a 110 km/h, línea del consumo en kWh/100 km y aviso de la batería", () => {
  assert.equal(textoAutonomiaReferencia(72, 180), "Autonomía a 110 km/h: 400 km (72 kWh ÷ 180 Wh/km).");
  assert.equal(textoAutonomiaReferencia(56.5, 198), "Autonomía a 110 km/h: 285 km (56,5 kWh ÷ 198 Wh/km).");
  for (const [b, r] of [[null, 180], [72, null], [72, 89], [72, NaN], [14, 180], [NaN, NaN]]) assert.equal(textoAutonomiaReferencia(b, r), null, `${b} ${r}`);
  assert.equal(textoEstadoConsumo(211, "Sugerido para tu coche: 211 Wh/km, calculado con su consumo WLTP (aproximado)."), "Son 21,1 kWh/100 km. Sugerido para tu coche: 211 Wh/km, calculado con su consumo WLTP (aproximado).");
  assert.equal(textoEstadoConsumo(180, null), "Son 18 kWh/100 km.");
  assert.equal(textoEstadoConsumo(null, "Sugerido: 180 Wh/km, contrastado con viajes reales."), "Sugerido: 180 Wh/km, contrastado con viajes reales.");
  assert.equal(textoEstadoConsumo(null, null), null);
  // fuera de lo habitual (130 a 280) avisa, pero no es un límite
  assert.equal(textoEstadoConsumo(300, null), "Son 30 kWh/100 km. Poco habitual: la mayoría de coches están entre 130 y 280 Wh/km. Compruébalo.");
  assert.equal(textoEstadoConsumo(120, null), "Son 12 kWh/100 km. Poco habitual: la mayoría de coches están entre 130 y 280 Wh/km. Compruébalo.");
  assert.equal(textoEstadoConsumo(130, null), "Son 13 kWh/100 km.");
  assert.equal(textoEstadoConsumo(280, null), "Son 28 kWh/100 km.");
});

// ------------------------------------------------------------------------------------------------ «Mi coche no está», fichas de antes

test("lista cerrada: solo vale una ficha que lleva el id de un grupo del listado, con su marca y su modelo; las de antes (texto libre), las de un grupo que ya no está y sin listado no valen", () => {
  const d = cocheDefecto(P);
  assert.equal(grupoDeFicha(indice, d)?.id, ID_DEFECTO);
  // ficha de antes: texto libre, sin año ni id (la ficha v1 con «Advance» o lo que fuera): no vale, hay que volver a elegir
  const vieja = leerCoche({ v: 1, marca: "Renault", modelo: "5", version: "Iconic", bateriaKwh: 52, factor: 1.1, cargaMaxKw: 100 }, P);
  assert.equal(hayFicha({ v: 1, marca: "Renault", modelo: "5", version: "Iconic" }), true, "tiene identidad, pero no es de la lista");
  assert.deepEqual([vieja.anio, vieja.id, vieja.nombre, vieja.bateriaKwh, vieja.consumoRef, vieja.cargaMaxKw], [null, null, "Renault 5 Iconic", 52, 198, 100]);
  assert.equal(grupoDeFicha(indice, vieja), null);
  // un id que ya no está en el listado (p. ej. un coche de menos de 250 km que el corte quitó), o de otra marca y modelo
  assert.equal(grupoDeFicha(indice, { ...d, id: "dacia-spring-33-230-130" }), null);
  assert.equal(grupoDeFicha(indice, { ...d, id: "toyota-c-hr-999-999-999" }), null);
  assert.equal(grupoDeFicha(indice, { ...d, marca: "Tesla" }), null);
  // no cargó el listado
  assert.equal(grupoDeFicha(null, d), null);
  assert.equal(grupoDeFicha(indexarVehiculos(null), d), null);
  assert.equal(grupoDeFicha(indice, null), null);
  // con el listado real, el Dacia Spring (220 a 230 km) ya no está
  const real = leer("datos/vehiculos_es.json");
  assert.ok(!real.vehiculos.some((v) => v.marca === "Dacia" && v.modelo === "Spring"));
  assert.ok(!indexarVehiculos(real.vehiculos).marcas().includes("Dacia") || !indexarVehiculos(real.vehiculos).modelos("Dacia").includes("Spring"));
});

test("indexarVehiculos tolera basura: filas sin marca, modelo, kW o años, y ids repetidos, no entran", () => {
  const i = indexarVehiculos([{ marca: "A" }, null, G("A", "B", 100, 300, 150), G("A", "B", 100, 300, 150), { ...G("A", "C", NaN, 1, 1) }, { ...G("A", "D", 100, 1, 1), anios: [] }]);
  assert.deepEqual(i.marcas(), ["A"]);
  assert.deepEqual(i.modelos("A"), ["B"]);
  assert.equal(i.versiones("A", "B").length, 1);
  assert.deepEqual(indexarVehiculos(undefined).marcas(), []);
  assert.equal(normalizar("  Zoé   E-Tech "), "zoe e-tech");
  assert.equal(claveCoche({ marca: "Toyota", modelo: "C-HR+", version: "X" }), claveCoche({ marca: " TOYOTA", modelo: "c-hr+", version: "x " }));
});

// ------------------------------------------------------------------------------------------------ datos reales: Toyota y Tesla

test("datos reales: Toyota C-HR+ con sus dos versiones (4x2 y 4x4); Tesla Model 3 con muchas versiones técnicas sin batería conocida", () => {
  const real = indexarVehiculos(leer("datos/vehiculos_es.json").vehiculos);
  const chr = real.versiones("Toyota", "C-HR+");
  assert.deepEqual(chr.map((v) => v.etiqueta), ["Electric 350 AWD-i · 77 kWh · 4x4", "Electric 250 · 77 kWh · 4x2"]);
  assert.deepEqual(real.modelos("Toyota").filter((m) => /C-HR/.test(m)), ["C-HR+"], "no queda ningún «C-HR» a secas");
  assert.ok(real.marcas().includes("Tesla"));
  const m3 = real.versiones("Tesla", "Model 3");
  assert.ok(m3.length >= 10, `${m3.length}`);
  for (const v of m3) {
    const d = datosDeGrupo(v.grupo, P);
    assert.equal(d.bateriaAprox, true, "Open EV Data no da una sola batería para el Model 3: se sugiere la de cada versión");
    assert.equal(d.bateriaKwh, Math.round((v.grupo.km * v.grupo.wh) / 1000 / 1.2));
    assert.ok(d.consumoRef > 120 && d.consumoRef < 220);
    assert.match(d.texto, /^Batería aproximada de esta versión, calculada con su autonomía y su consumo WLTP: compruébala\./);
  }
  assert.ok(m3.some((v) => v.grupo.anios.length > 1), "el año se elige de los años de matriculación del grupo");
  // la lista es de eléctricos de batería matriculados desde 2020: 2020 a 2026
  const anios = new Set(real.marcas().flatMap((ma) => real.modelos(ma).flatMap((mo) => real.versiones(ma, mo).flatMap((v) => v.grupo.anios))));
  assert.ok([...anios].every((a) => a >= 2020 && a <= 2026));
});

// ------------------------------------------------------------------------------------------------ correo y página

const desmontar = (url) => {
  const m = /^mailto:([^?]+)\?subject=([^&]*)&body=(.*)$/s.exec(url);
  assert.ok(m, url);
  return { para: m[1], asunto: decodeURIComponent(m[2]), cuerpo: decodeURIComponent(m[3]) };
};

test("«Proponer un coche que falta»: mailto con la plantilla (marca, modelo, versión, año, autonomía WLTP y, si se sabe, batería, carga y consumo) y la línea de los 250 km; nada del usuario", () => {
  assert.equal(TEXTO_PROPONER_COCHE, "Proponer un coche que falta");
  assert.equal(AUTONOMIA_MIN_WLTP_KM, 250);
  const url = correoCoche();
  assert.ok(url.startsWith("mailto:developer@zeanuri.com?subject="));
  assert.ok(!/[ \n«»]/.test(url) && url.split("&").length === 2, "todo lo demás va con encodeURIComponent");
  const { para, asunto, cuerpo } = desmontar(url);
  assert.equal(para, CORREO_DESARROLLO);
  assert.equal(asunto, "Coche que falta");
  assert.ok(cuerpo.split("\n").includes("Solo se incluyen coches con al menos 250 km de autonomía WLTP."));
  assert.deepEqual(cuerpo.split("\n").filter((l) => l.endsWith(":")), [
    "Marca:", "Modelo:", "Versión:", "Año de matriculación:", "Acabado (si lo sabes):", "Autonomía WLTP (km):", "Batería disponible (kWh), si la sabes:",
    "Potencia máxima de carga rápida (kW), si la sabes:", "Consumo medio, si lo sabes:", "Fuente del dato (ficha técnica, enlace…):",
  ]);
  assert.ok(!/origen|destino|favorit|Bilbao|ocupantes/i.test(cuerpo));
});

test("la página: selectores Marca → Modelo → Versión → Año sin modo manual, «Mi coche no está» con su aviso y el enlace «Proponer un coche que falta», y los créditos de la DGT y Open EV Data en el pie", () => {
  const html = readFileSync(join(raiz, "index.html"), "utf8");
  for (const id of ["coche-lista", "coche-sel-marca", "coche-sel-modelo", "coche-sel-version", "coche-sel-anio", "coche-no-esta", "coche-falta", "coche-falta-enlace", "coche-origen", "coche-cargando", "coche-resto"]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(/<select id="coche-sel-marca"/.test(html) && /<select id="coche-sel-anio"/.test(html), "selectores, sin texto libre");
  for (const id of ["coche-manual", "coche-a-lista", "coche-marca", "coche-modelo", "coche-version", "coche-anio"]) assert.ok(!html.includes(`id="${id}"`), `sin ${id}`);
  assert.ok(!html.includes("<datalist"), "sin sugerencias de texto libre");
  assert.ok(html.includes(">Mi coche no está</button>"));
  assert.ok(html.includes(">Proponer un coche que falta</a>"));
  assert.ok(html.includes("Tu coche no está en la lista. Mientras no se incluya, la calculadora no está disponible para él."));
  assert.ok(/id="coche-falta"[^>]*hidden/.test(html), "el aviso solo sale al pulsar «Mi coche no está»");
  assert.ok(/matriculados en España desde 2020 con al menos 250 km de autonomía WLTP/.test(html), "la ayuda de la ficha dice el mínimo");
  // orden en pantalla: Marca → Modelo → Año → Versión → Acabado, «Mi coche no está», luego «Batería y consumo»
  const orden = ["coche-sel-marca", "coche-sel-modelo", "coche-sel-anio", "coche-sel-version", "coche-acabado", "coche-no-esta", "coche-falta-enlace", "Batería y consumo", "coche-bateria"].map((x) => html.indexOf(x));
  assert.ok(orden.every((n, i) => n > 0 && (i === 0 || n > orden[i - 1])), `orden ${orden}`);
  // la parte de números y botones solo se ve con la lista cargada
  assert.ok(/id="coche-resto" hidden/.test(html));
  // el acabado es un select de lista cerrada (nunca texto libre), debajo de Año y oculto hasta que la versión tenga acabados; ningún nombre de acabado va escrito en la página
  assert.match(html, /<label for="coche-acabado">Acabado \(opcional\)<\/label>\s*<select id="coche-acabado"/);
  assert.ok(/id="coche-acabado-campo"[^>]*hidden/.test(html), "sin acabados en la versión, el campo no aparece");
  assert.ok(!/<input[^>]*id="coche-acabado"/.test(html) && !html.includes("Advance") && !html.includes("Spirit"));
  assert.ok(html.indexOf('id="coche-sel-version"') < html.indexOf('id="coche-acabado"') && html.indexOf('id="coche-acabado"') < html.indexOf('id="coche-no-esta"'), "el acabado va después de la versión");
  // la primera vez, la ficha sale vacía: el aviso no preselecciona nada
  assert.match(html, /<p id="coche-obligatorio"[^>]*>Elige tu coche \(Marca, Modelo, Año y Versión\) y guárdalo, o pulsa «Continuar» para calcular sin indicarlo\.<\/p>/);
  // «Continuar» (usuario, 28-nov): abajo a la derecha, en la misma fila que «Guardar mi coche», después de él
  assert.match(html, /id="coche-guardar"[\s\S]*?id="coche-cancelar"[\s\S]*?<button type="button" id="coche-continuar" class="boton coche-continuar" hidden>Continuar<\/button>\s*<\/div>/);
  assert.ok(!html.includes("Todo viene con los datos del Toyota"));
  // pie: la atribución de la DGT con la fecha de los datos y las condiciones de reutilización, y la de Open EV Data
  const texto = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.equal(ATRIBUCION_DGT, "Vehículos matriculados: DGT (microdatos de matriculaciones)");
  assert.ok(texto.includes(ATRIBUCION_DGT), "DGT");
  assert.ok(texto.includes(`datos hasta ${leer("datos/vehiculos_es.json").datosHasta}`), "la fecha de la última actualización de los datos: al regenerar, actualizarla en el pie");
  assert.ok(html.includes("https://datos.gob.es/avisolegal"));
  assert.ok(texto.includes("Batería y carga aproximadas de los coches: Open EV Data (github.com/KilowattApp/open-ev-data), MIT."));
  assert.equal(ATRIBUCION_OPEN_EV, "Open EV Data (github.com/KilowattApp/open-ev-data), MIT");
  assert.match(html, /<a href="https:\/\/github\.com\/KilowattApp\/open-ev-data"[^>]*>Open EV Data/);
  assert.ok(texto.includes("Lo que cuentas se envía por tu correo; solo lleva los datos del cargador, el modelo de tu coche con su potencia máxima de carga y lo que escribas."));
});

test("app.js: el listado se carga al abrir la página; sin listado la app no se puede usar (aviso y sin formulario); las fichas guardadas valen solo si son de un grupo de la lista", () => {
  const app = readFileSync(join(raiz, "js", "app.js"), "utf8");
  assert.match(app, /fetch\("datos\/vehiculos_es\.json", \{ cache: "no-cache" \}\)/);
  assert.match(app, /No se pudo cargar la lista de coches\. Recarga la página\./);
  assert.match(app, /estadoFicha = ok \? "lista" : "fallo"/);
  assert.match(app, /hayCocheGuardado = ok && hayFicha\(guardada\) && grupoGuardado !== null/);
  assert.match(app, /const puedeCalcular = \(\) => hayCocheGuardado \|\| sinCoche;/);
  assert.match(app, /\$\("#formulario"\)\.hidden = !puedeCalcular\(\)/);
  // «Continuar»: solo con la ficha obligatoria (sin coche guardado ni «Continuar» previo) y con el listado cargado; se recuerda y la línea dice «Coche similar al Toyota C-HR+ Advance»
  assert.match(app, /continuarCoche\.hidden = puedeCalcular\(\) \|\| estadoFicha !== "lista";/);
  assert.match(app, /sinCoche = ok && !hayCocheGuardado && leerAlmacen\(CLAVE_SIN_COCHE\) === true;/);
  assert.match(app, /sinCoche \? LINEA_SIN_COCHE : lineaCoche\(coche\)/);
  assert.match(app, /mostrarFicha\(!puedeCalcular\(\)\);/, "tras «Continuar», al volver a abrir la página la ficha no se abre sola");
  assert.match(app, /coche: sinCoche \? null : coche\?\.nombre \?\? null,/);
  assert.ok(!/modoFicha|manual\.|coche-a-lista|coche-manual/.test(app), "sin modo manual");
  assert.ok(!/datos\/coches(_propios)?\.json/.test(app), "la ficha ya no usa coches.json: es solo la fuente del cruce");
  assert.ok(!app.includes("Advance") && !app.includes("Spirit"));
  // primera visita (o ficha no válida): ficha vacía, sin coche preseleccionado y con los números vacíos; Modelo, Versión y Año se desactivan solos (rellenarSelect sin opciones)
  assert.match(app, /if \(hayCocheGuardado \|\| !ok\) ponerFicha\(coche\); else ponerFichaVacia\(\);/);
  assert.match(app, /function ponerFichaVacia\(\) \{\s*vaciarNumeros\(\);[\s\S]*?poblarCadena\(\{\}\)/);
  assert.match(app, /el\.disabled = opciones\.length === 0/);
  assert.match(app, /rellenarSelect\(seleccion\.modelo, seleccion\.marca\.value \? .+ : \[\], "Elige el modelo"/);
  // sin elegir no se guarda: errores claros por campo
  for (const t of ["Marca: elige la marca.", "Modelo: elige el modelo.", "Versión: elige la versión.", "Año: elige el año de matriculación."]) assert.ok(app.includes(t), t);
  // el acabado: del grupo (lista cerrada), sin cambiar el cálculo ni vaciar el resultado
  assert.match(app, /acabado: g \? acabadoVigente\(g, acabado\.value\) : ""/);
  assert.match(app, /const cambio = sinAcabado\(nuevo\) !== sinAcabado\(coche\)/);
  assert.ok(!/factorConsumo:[^\n]*acabado|coche: coche\?\.acabado/.test(app), "el acabado no entra en el cálculo");
  assert.match(app, /acabadoVigente\(grupoGuardado, coche\.acabado\) === ""/);
});

test("acabados de un grupo: lista cerrada; sin lista no hay campo; un acabado que ya no está en la lista se lee como «Sin indicar»", () => {
  const e250 = G("Toyota", "C-HR+", 167, 605, 134, { acabados: ["Advance"] });
  const e350 = G("Toyota", "C-HR+", 167, 500, 157, { acabados: ["Spirit"] });
  const dos = G("Marca", "Doble", 100, 400, 150, { acabados: ["Uno", " Dos ", "", 3] });
  assert.deepEqual(acabadosDeGrupo(e250), ["Advance"]);
  assert.deepEqual(acabadosDeGrupo(dos), ["Uno", " Dos "].map((x) => x), "solo textos no vacíos");
  for (const sin of [G("Marca", "Sin", 100, 400, 150), { acabados: [] }, { acabados: "Advance" }, null, undefined]) assert.deepEqual(acabadosDeGrupo(sin), []);
  // filtrado por versión: cada versión del mismo modelo trae sus acabados (Advance solo con el Electric 250; Spirit solo con el 350 AWD-i)
  const idx = indexarVehiculos([e250, e350]);
  const porVersion = Object.fromEntries(idx.versiones("Toyota", "C-HR+").map((v) => [v.grupo.km, acabadosDeGrupo(v.grupo)]));
  assert.deepEqual(porVersion, { 500: ["Spirit"], 605: ["Advance"] });
  // vigencia
  assert.equal(acabadoVigente(e250, "Advance"), "Advance");
  assert.equal(acabadoVigente(e250, "Spirit"), "", "el Spirit no existe con el Electric 250");
  assert.equal(acabadoVigente(e250, "Business"), "", "un acabado retirado de la lista");
  assert.equal(acabadoVigente(G("Marca", "Sin", 100, 400, 150), "Advance"), "", "modelo sin acabados");
  assert.equal(acabadoVigente(null, "Advance"), "");
  assert.equal(acabadoVigente(e250, undefined), "");
});

test("un grupo con la WLTP completada por el fabricante: su consumo de referencia sale de esa cifra y su batería sugerida, de esa autonomía y ese consumo", () => {
  const g = G("Marca", "Modelo", 200, 487, 195, { fuenteWltp: "https://fabricante.example/ficha" });
  const d = datosDeGrupo(g, P);
  assert.equal(d.consumoRef, 234, "1,20 × 195");
  assert.equal(d.bateriaKwh, Math.round((487 * 195) / 1000 / 1.2));
  assert.equal(d.textoReferencia, "Sugerido para tu coche: 234 Wh/km, calculado con su consumo WLTP (aproximado).");
});

test("«Continuar» sin elegir coche: la línea dice «Coche similar al Toyota C-HR+ Advance» y se calcula con la ficha por defecto (el C-HR+)", async () => {
  const { LINEA_SIN_COCHE } = await import("../js/vista.js");
  assert.equal(LINEA_SIN_COCHE, "Coche similar al Toyota C-HR+ Advance");
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "css", "app.css"), "utf8");
  assert.match(css, /\.coche-continuar \{ margin-left: auto; \}/, "a la derecha");
});
