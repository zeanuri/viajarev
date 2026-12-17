// Pruebas del consumo de referencia de «Mi coche» (usuario, 11-dic-2026): lo que sustituye al factor de consumo y al ajuste por la experiencia. El consumo de referencia son
// Wh/km a 110 km/h constantes, en llano, a 23 °C y sin viento; el cálculo usa consumo de referencia ÷ el del motor (180). Cubre la conversión de las fichas guardadas
// (v 3, v 2 con factor y ajuste, las de antes), la sugerencia de la lista, la página y la línea de órdenes (--referencia y la manera de antes).
// Sin red.   node --test tests/consumoref.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parametros, tramosSinteticos, meteoFija } from "../js/motor.js";
import {
  AJUSTES, AJUSTE_DEFECTO, ajusteValido, factorUsado, FACTOR_LIMITES, LIMITES, consumoRefMotor, factorDeCoche, factorDeReferencia, cocheDefecto, leerCoche, validarCoche, guardadoDeCoche, hayFicha,
} from "../js/coche.js";
import { conReferenciaDeLista, referenciaDeGrupo } from "../js/coches.js";
import { obtenerViaje, evaluarViaje } from "../js/calculo.js";
import { ajustesEfectivos } from "../js/ajustes.js";
import { lineaCoche, textoCoche, correoCargador, NB } from "../js/vista.js";
import { leerArgumentos, cocheDeArgumentos, entradaDeArgumentos, ajusteDeArgumentos, factorDeArgumentos } from "../cli/calcular.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const leer = (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const sn = (s) => s.replaceAll(NB, " ");

// el C-HR+ Electric 350 AWD-i (157 Wh/km: la lista sugiere 211) y un Tesla Model 3 (132 Wh/km: 158); la lista de antes daba factor 1,17 y 0,99
const AWD = { marca: "Toyota", modelo: "C-HR+", kw: 167, km: 500, wh: 157, anios: [2026], n: 449 };
const M3 = { marca: "Tesla", modelo: "Model 3", kw: 208, km: 515, wh: 132, anios: [2025], n: 900 };
const IDENT = { marca: "Toyota", modelo: "C-HR+", version: "Electric 350 AWD-i · 77 kWh · 4x4", anio: 2026, id: "toyota-c-hr-167-500-157", bateriaKwh: 72, cargaMaxKw: 150 };
const IDENT_M3 = { marca: "Tesla", modelo: "Model 3", version: "4x2 · 208 kW · 515 km", anio: 2025, id: "tesla-model-3-208-515-132", bateriaKwh: 57, cargaMaxKw: 170 };
/** La ficha tal como la deja la página al cargar: leerCoche y, con grupo, conReferenciaDeLista. */
const cargar = (guardada, grupo) => {
  const c = leerCoche(guardada, P);
  return grupo ? conReferenciaDeLista(c, guardada, grupo, P) : c;
};

test("el consumo de referencia del motor es 180 Wh/km, y el C-HR+ de por defecto da factorConsumo 1 exacto", () => {
  assert.equal(consumoRefMotor(P), 180);
  assert.equal(consumoRefMotor(P), consumoRefMotor({ ...P, bateria_util: 50 }), "no depende de la batería");
  const d = cocheDefecto(P);
  assert.deepEqual([d.consumoRef, "consumoRefPropio" in d], [180, false]);
  assert.equal(factorDeCoche(d, P), 1);
  assert.equal(factorDeCoche(null, P), 1);
  assert.equal(factorDeReferencia(211, P), 211 / 180);
});

test("límites: de 90 a 360 Wh/km, enteros, equivalen a factorConsumo 0,5 y 2 (lo que acepta el cálculo); el texto del error", async () => {
  assert.deepEqual(LIMITES.consumoRef, [90, 360]);
  assert.equal(factorDeReferencia(LIMITES.consumoRef[0], P), FACTOR_LIMITES[0]);
  assert.equal(factorDeReferencia(LIMITES.consumoRef[1], P), FACTOR_LIMITES[1]);
  const base = { marca: "Toyota", modelo: "C-HR+", version: "x", bateriaKwh: 72, cargaMaxKw: 150 };
  const obtenido = await obtenerViaje(entradaMinima(), {
    ahoraMs: AHORA, cache: null, obtenerMeteo: async () => meteoFija({ T: 10 }),
    obtenerTrayecto: async (o, d) => ({ tramos: tramosSinteticos(50, { clase: "autopista", v: 100 }), km: 50, puntos: [[o.lat, o.lon], [d.lat, d.lon]], sinLimiteKm: 0, avisos: [] }),
  });
  const kwh = [];
  for (const ref of [90, 360]) {
    const v = validarCoche({ ...base, consumoRef: ref });
    assert.deepEqual(v.errores, [], String(ref));
    const factorConsumo = factorDeCoche(v.coche, P);
    assert.equal(factorConsumo, ref / 180);
    const ev = evaluarViaje(obtenido, { general: { coche: { P, factorConsumo } }, viaje: { soc0: 95, salidaMs: entradaMinima().salidaMs, ocupantes: 0, equipajeKg: 50, minimo: 0 }, soloEsteViaje: {} });
    assert.equal(ev.ajustes.factorConsumo, ref / 180, "el cálculo usa el factor tal cual");
    kwh.push(ev.trayectos[0].sim.previsto.kwh);
  }
  assert.ok(kwh[1] > kwh[0] * 3, "con el consumo de referencia 4 veces mayor, gasta bastante más (sube más que el doble)");
  for (const mal of [89, 361, 0, -5]) assert.equal(validarCoche({ ...base, consumoRef: mal }).errores[0].texto, "Consumo de referencia: tiene que estar entre 90 y 360 Wh/km.", String(mal));
  for (const mal of [null, Number.NaN]) assert.equal(validarCoche({ ...base, consumoRef: mal }).errores[0].texto, "Consumo de referencia: pon un número entre 90 y 360 Wh/km.");
  assert.equal(validarCoche({ ...base, consumoRef: 211.6 }).coche.consumoRef, 212, "entero");
});

const AHORA = Date.UTC(2026, 10, 27, 12, 0);
const entradaMinima = () => ({ origen: { lat: 43.26, lon: -2.93, nombre: "A" }, destino: { lat: 40.41, lon: -3.7, nombre: "B" }, idaYVuelta: false, salidaMs: Date.UTC(2026, 10, 28, 8, 0) });

test("ajustesEfectivos deja pasar el consumo de referencia de la ficha solo para el texto del resultado; sin él, null", () => {
  const aj = (coche) => ({ general: { coche: { P, ...coche } }, viaje: { soc0: 95, salidaMs: 1 }, soloEsteViaje: {} });
  assert.equal(ajustesEfectivos(aj({ consumoRef: 211, factorConsumo: 211 / 180 })).consumoRef, 211);
  assert.equal(ajustesEfectivos(aj({})).consumoRef, null);
  assert.equal(ajustesEfectivos(aj({})).factorConsumo, 1);
  // el rango del consumo de referencia lo valida la ficha (validarCoche, arriba), no el cálculo
});

// ------------------------------------------------------------------------------------------------ conversión de lo guardado

test("ficha v 3 con consumoRefPropio: se conserva el valor guardado, la lista no lo pisa nunca", () => {
  const guardada = { v: 3, ...IDENT, consumoRef: 190, consumoRefPropio: true };
  const c = cargar(guardada, AWD);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [190, true]);
  // aunque la lista cambie su sugerencia
  assert.equal(cargar(guardada, { ...AWD, wh: 170 }).consumoRef, 190);
});

test("ficha v 3 sin consumoRefPropio y con grupo: sigue la sugerencia actual de la lista (cambia si la lista cambia)", () => {
  const guardada = { v: 3, ...IDENT, consumoRef: 150 };
  assert.deepEqual([cargar(guardada, AWD).consumoRef, "consumoRefPropio" in cargar(guardada, AWD)], [211, false]);
  assert.equal(cargar(guardada, { ...AWD, wh: 170 }).consumoRef, Math.round((180 * 170) / 134), "la lista se actualiza y la ficha la sigue");
  // un grupo sin consumo WLTP: no hay sugerencia y la ficha queda como está
  const c = leerCoche(guardada, P);
  assert.equal(conReferenciaDeLista(c, guardada, { ...AWD, wh: null }, P), c);
});

test("ficha v 2 con ajuste distinto de ×1: consumoRef = 180 × factor guardado × ajuste, propio", () => {
  const g = (factor, ajuste) => ({ v: 2, ...IDENT, factor, ...(ajuste !== undefined ? { ajuste } : {}) });
  let c = cargar(g(1.17, 0.95), AWD);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [Math.round(180 * 1.17 * 0.95), true]);
  assert.equal(c.consumoRef, 200);
  assert.equal(cargar(g(1, 0.75), AWD).consumoRef, 135, "el factor guardado tal cual, no el de la lista");
  assert.equal(cargar(g(1, 1.25), AWD).consumoRef, 225);
  assert.equal(cargar(g(2, 1.25), AWD).consumoRef, 360, "acotado a 360");
  assert.equal(cargar(g(0.5, 0.75), AWD).consumoRef, 90, "acotado a 90");
  // sin grupo (manual): lo mismo, tal cual
  c = cargar(g(1.17, 0.95), null);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [200, true]);
});

test("ficha v 2 con ajuste ×1 o sin ajuste y con grupo: sigue la nueva sugerencia, no es propia", () => {
  for (const ajuste of [undefined, 1]) {
    const guardada = { v: 2, ...IDENT, factor: 1.17, ...(ajuste !== undefined ? { ajuste } : {}) };
    const c = cargar(guardada, AWD);
    assert.deepEqual([c.consumoRef, "consumoRefPropio" in c], [211, false], String(ajuste));
  }
  // sin grupo (manual): 180 × factor, no propia
  const m = cargar({ v: 2, ...IDENT, factor: 1.17 }, null);
  assert.deepEqual([m.consumoRef, "consumoRefPropio" in m], [211, false]);
  // un ajuste que no es de la lista se lee como ×1
  assert.equal(cargar({ v: 2, ...IDENT, factor: 1.17, ajuste: 0.97 }, AWD).consumoRef, 211);
});

test("ficha de antes (sin v, factor escrito a mano): 180 × factor, propia salvo que coincida con lo que daba la lista (180 × WLTP ÷ 134 a 2 decimales)", () => {
  // el AWD de la lista daba factor 1,17 → 211: un 1,1 escrito a mano es propio (198), un 1,17 coincide y sigue la lista
  let c = cargar({ ...IDENT, factor: 1.1 }, AWD);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [198, true]);
  c = cargar({ ...IDENT, factor: 1.17 }, AWD);
  assert.deepEqual([c.consumoRef, "consumoRefPropio" in c], [211, false]);
  // un Tesla: la lista daba 0,99 (132 / 134) → 178; hoy sugiere 158. Coincidía → sigue la sugerencia nueva; si no, propia
  c = cargar({ ...IDENT_M3, factor: 0.99 }, M3);
  assert.deepEqual([c.consumoRef, "consumoRefPropio" in c], [158, false]);
  c = cargar({ ...IDENT_M3, factor: 1.05 }, M3);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [189, true]);
  // v 1 también es «de antes»
  assert.equal(cargar({ v: 1, ...IDENT, factor: 1.1 }, AWD).consumoRef, 198);
  // sin grupo (manual): 180 × factor, propia
  c = cargar({ ...IDENT, id: undefined, factor: 1.1 }, null);
  assert.deepEqual([c.consumoRef, c.consumoRefPropio], [198, true]);
});

test("ficha manual (sin grupo): lo guardado o tecleado, sin sugerencia; la de por defecto es 180 y no es propia", () => {
  assert.equal(cargar({ v: 3, ...IDENT, id: undefined, consumoRef: 205, consumoRefPropio: true }, null).consumoRef, 205);
  assert.equal(cargar({ v: 3, ...IDENT, id: undefined, consumoRef: 205 }, null).consumoRef, 205);
  const d = leerCoche(null, P);
  assert.deepEqual([d.consumoRef, "consumoRefPropio" in d], [180, false]);
  assert.equal(leerCoche({ v: 3, ...IDENT, consumoRef: 5 }, P).consumoRef, 180, "un valor roto se sustituye por el de por defecto");
});

test("un valor editado sobrevive a guardar → recargar; el sugerido no queda como propio; «Volver al sugerido» (valor = sugerencia) limpia la marca", () => {
  const sugerido = referenciaDeGrupo(AWD, P);
  assert.equal(sugerido, 211);
  const datos = { ...IDENT, bateriaKwh: 72 };
  // el usuario escribe 195 (≠ sugerido) → se guarda como propio
  const propio = validarCoche({ ...datos, consumoRef: 195, consumoRefPropio: 195 !== sugerido });
  assert.deepEqual([propio.errores, propio.coche.consumoRef, propio.coche.consumoRefPropio], [[], 195, true]);
  const guardada = JSON.parse(JSON.stringify(guardadoDeCoche(propio.coche)));
  assert.deepEqual([guardada.v, guardada.consumoRef, guardada.consumoRefPropio], [3, 195, true]);
  assert.ok(!("factor" in guardada) && !("ajuste" in guardada));
  assert.equal(hayFicha(guardada), true);
  for (const grupo of [AWD, { ...AWD, wh: 180 }]) {
    const c = cargar(guardada, grupo);
    assert.deepEqual([c.consumoRef, c.consumoRefPropio], [195, true], "tras recargar, con la lista igual o cambiada");
  }
  // «Volver al sugerido»: el valor es el de la lista → no es propio y se guarda sin la marca
  const vuelto = validarCoche({ ...datos, consumoRef: sugerido, consumoRefPropio: sugerido !== sugerido });
  assert.ok(!("consumoRefPropio" in vuelto.coche));
  const g2 = JSON.parse(JSON.stringify(guardadoDeCoche(vuelto.coche)));
  assert.ok(!("consumoRefPropio" in g2));
  assert.equal(cargar(g2, { ...AWD, wh: 134 }).consumoRef, 180, "y sigue a la lista cuando esta cambia");
});

// ------------------------------------------------------------------------------------------------ textos y página

test("la línea compacta dice «consumo N Wh/km»; el resultado dice «consumo de referencia N Wh/km» solo con factor distinto de 1; el correo del cargador no lo lleva", () => {
  const c = cargar({ v: 3, ...IDENT, consumoRef: 211 }, AWD);
  assert.equal(sn(lineaCoche(c)), "Mi coche: Toyota C-HR+ Electric 350 AWD-i · 77 kWh · 4x4 2026 · 72 kWh · consumo 211 Wh/km · carga hasta 150 kW");
  assert.equal(textoCoche({ coche: c.nombre, factorConsumo: factorDeCoche(c, P), consumoRef: c.consumoRef }), "Coche: Toyota C-HR+ Electric 350 AWD-i · 77 kWh · 4x4 2026, consumo de referencia 211 Wh/km.");
  assert.equal(textoCoche({ coche: "X", factorConsumo: 1, consumoRef: 180 }), null);
  const cargador = { id: "x", nombre: "Cargador X", operador: "Op", lat: 43.2, lon: -2.9, potenciaKw: 150, tomasCc: 4 };
  const cuerpo = (k) => decodeURIComponent(correoCargador({ cargador, precio: 0.6, pago: "directo", fecha: "2026-11-28", coche: k }).split("body=")[1]);
  assert.equal(cuerpo(c), cuerpo({ ...c, consumoRef: 180 }));
  assert.ok(!/211|Wh\/km/.test(cuerpo(c)));
});

test("página: campo «Consumo de referencia (Wh/km)», estado en vivo, «Volver al sugerido» y la autonomía a 110 km/h; ya no hay factor ni ajuste", () => {
  const html = readFileSync(join(raiz, "index.html"), "utf8");
  assert.match(html, /<label for="coche-consumo">Consumo de referencia \(Wh\/km\)<\/label>/);
  assert.match(html, /<input id="coche-consumo" inputmode="numeric"/);
  assert.match(html, /<button type="button" id="coche-consumo-sugerido"[^>]*hidden>Volver al sugerido<\/button>/);
  assert.match(html, /<p id="coche-autonomia"[^>]*hidden><\/p>/);
  assert.match(html, /<p class="ayuda aviso-bateria" id="coche-bateria-aviso" role="status" hidden><\/p>/);
  assert.ok(html.indexOf('id="coche-bateria"') < html.indexOf('id="coche-bateria-aviso"') && html.indexOf('id="coche-bateria-aviso"') < html.indexOf('id="coche-carga"'), "el aviso va bajo la batería");
  assert.ok(html.includes("Coche de referencia: Toyota C-HR+ (consumo de referencia 180 Wh/km a 110 km/h). Estimación contrastada con viajes reales de otros dueños del C-HR+; para cualquier otro coche se usa su propio consumo de referencia."));
  assert.ok(!/factor de consumo|Ajuste por tu experiencia|Factor usado/i.test(html));
  const app = readFileSync(join(raiz, "js", "app.js"), "utf8");
  // el cálculo usa consumo de referencia ÷ el del motor
  assert.match(app, /factorConsumo: coche \? factorDeCoche\(coche, P\) : 1,/);
  assert.match(app, /consumoRef: coche\?\.consumoRef \?\? null,/);
  // al cargar, la lista y lo guardado deciden
  assert.match(app, /if \(hayCocheGuardado\) coche = conReferenciaDeLista\(coche, guardada, grupoGuardado, P\);/);
  // al guardar, «propio» = distinto de lo que sugiere la lista para esa versión
  assert.match(app, /consumoRefPropio: sugerido == null \|\| Math\.round\(referencia\) !== sugerido,/);
  // al elegir otra versión se rellena con la sugerencia de esa versión (decirOrigen con rellenar)
  assert.match(app, /seleccion\.version\.addEventListener\("change", \(\) => \{[\s\S]*?decirOrigen\(g, \{ rellenar: true \}\)/);
  assert.match(app, /numeros\.consumo\.value = d\.consumoRef != null \? numeroCorto\(d\.consumoRef\) : "";/);
  // el botón solo se ve cuando el valor difiere de la sugerencia
  assert.match(app, /consumoSugerido\.hidden = !\(d\?\.consumoRef != null && ref !== d\.consumoRef\);/);
  // y en vivo, con cualquier número
  assert.match(app, /for \(const k of Object\.keys\(numeros\)\) numeros\[k\]\.addEventListener\("input", pintarEstadoNumeros\);/);
  assert.ok(!/\bAJUSTES\b|ajusteSel|factorUsado|conFactorDeLista/.test(app)); // (CLAVE_AJUSTES es la configuración general del Plan 02, otra cosa)
});

// ------------------------------------------------------------------------------------------------ línea de órdenes

const base = ["--origen", "43.263,-2.935", "--destino", "42.340,-3.704", "--salida", "2026-12-01 08:00"];
const entrada = (extra) => entradaDeArgumentos(leerArgumentos([...base, ...extra]), P);
const a = (extra) => leerArgumentos([...base, ...extra]);

test("CLI: --referencia N (90-360) → factorConsumo = N ÷ 180; sin flags es 1; con --factor o --ajuste es un error", () => {
  assert.equal(entrada(["--referencia", "180"]).factorConsumo, 1);
  assert.equal(entrada(["--referencia", "211"]).factorConsumo, 211 / 180);
  assert.equal(entrada(["--referencia", "211"]).consumoRef, 211);
  assert.equal(entrada(["--referencia", "90"]).factorConsumo, 0.5);
  assert.equal(entrada(["--referencia", "360"]).factorConsumo, 2);
  assert.equal(entrada([]).factorConsumo, 1);
  assert.equal(entrada([]).consumoRef, 180);
  for (const mal of ["89", "361", "abc"]) assert.throws(() => entrada(["--referencia", mal]), /--referencia/, mal);
  assert.throws(() => entrada(["--referencia", "200", "--factor", "1"]), /--referencia no se puede usar junto con --factor ni con --ajuste/);
  assert.throws(() => entrada(["--referencia", "200", "--ajuste", "1"]), /--referencia no se puede usar junto/);
  assert.equal(cocheDeArgumentos(a(["--referencia", "211"]), P).consumoRef, 211);
  assert.throws(() => cocheDeArgumentos(a(["--referencia", "50"]), P), /--referencia: Consumo de referencia: tiene que estar entre 90 y 360 Wh\/km/);
  assert.deepEqual(cocheDeArgumentos(a([]), P), cocheDefecto(P), "sin flags, el C-HR+ de siempre");
});

test("CLI, la manera de antes: --factor y --ajuste siguen valiendo (factor × ajuste, a 2 decimales, acotado a 0,5-2)", () => {
  assert.equal(entrada(["--factor", "1.17", "--ajuste", "0.95"]).factorConsumo, 1.11);
  assert.equal(entrada(["--factor", "1,17", "--ajuste", "0,95"]).factorConsumo, 1.11, "con coma también");
  assert.equal(entrada(["--ajuste", "0.8"]).factorConsumo, 0.8, "sin --factor, el del C-HR+ (1)");
  assert.equal(entrada(["--factor", "1.5", "--ajuste", "1.25"]).factorConsumo, 1.88);
  assert.equal(entrada(["--factor", "2", "--ajuste", "1.25"]).factorConsumo, 2, "acotado a 2");
  assert.deepEqual(entrada(["--factor", "1.17", "--ajuste", "1"]), entrada(["--factor", "1.17"]));
  assert.equal(entrada(["--factor", "1.17"]).factorConsumo, 1.17);
  assert.equal(entrada(["--factor", "1.17"]).consumoRef, 211, "el texto del resultado dice el consumo de referencia equivalente");
  for (const malo of ["0.97", "1.3", "0.7", "abc", "0"]) assert.throws(() => entrada(["--ajuste", malo]), /--ajuste/, malo);
  assert.throws(() => entrada(["--factor", "3"]), /--factor: Factor de consumo: tiene que estar entre 0,5 y 2\./);
  assert.equal(ajusteDeArgumentos({}), 1);
  assert.equal(ajusteDeArgumentos({ ajuste: "1.05" }), 1.05);
  assert.throws(() => ajusteDeArgumentos({ ajuste: "1.07" }), /no es uno de 0,75, 0,8, 0,85, 0,9, 0,95, 1, 1,05, 1,1, 1,15, 1,2, 1,25/);
  assert.equal(factorDeArgumentos({}, P), 1);
  // la ficha de la CLI con la manera de antes: consumoRef = 180 × factor
  assert.equal(cocheDeArgumentos(a(["--factor", "1.1"]), P).consumoRef, 198);
  assert.equal(cocheDeArgumentos(a(["--factor", "1.17", "--ajuste", "0.95"]), P).consumoRef, Math.round(180 * 1.11));
  // los valores de la lista del ajuste y su ayuda siguen existiendo para la CLI
  assert.deepEqual(AJUSTES, [0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25]);
  assert.equal(AJUSTE_DEFECTO, 1);
  assert.equal(ajusteValido(0.75 + 0.05 * 4), 0.95);
  assert.equal(factorUsado({ factor: 1.17, ajuste: 0.95 }), 1.11);
  assert.equal(factorUsado({ factor: 2, ajuste: 1.25 }), 2);
});
