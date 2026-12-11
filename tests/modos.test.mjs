// Pruebas de la velocidad relativa y la velocidad máxima (11-dic-2026; sustituyen a los cuatro modos de conducción de antes) y del reparto de km por tipo de vía. Sin red.
//   node --test tests/modos.test.mjs
// El nombre del fichero es el de siempre (aquí vivían las pruebas de los modos); lo que prueba es la velocidad de cada tramo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parametros, masa, simular, meteoFija, tramosSinteticos, velocidadTramo, velocidadRelativa, velocidadCruceroLegado, velocidadElegida,
  velocidadDeModoLegado, MODOS_LEGADO, DESPACIO_PCT, LIMITES_RELATIVA, LIMITES_MAXIMA,
} from "../js/motor.js";
import { evaluarTrayecto } from "../js/veredicto.js";
import { calcularViaje, normalizarEntrada, ErrorCalculo } from "../js/calculo.js";
import { guardadoDeFormulario, leerGuardado, CAMPOS_FORMULARIO, ATAJOS_VELOCIDAD, atajoPulsado, superaLimite } from "../js/formulario.js";
import { leerArgumentos, entradaDeArgumentos, velocidadDeArgumentos } from "../cli/calcular.mjs";
import { repartoVia, textoVelocidad, textosTrayecto, NB } from "../js/vista.js";
import { instanteMadrid } from "../js/meteo.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const sn = (s) => s.replaceAll(NB, " ");
const leer = (...ruta) => readFileSync(join(aqui, "..", ...ruta), "utf8");
const cerca = (a, b, que = "") => assert.ok(Math.abs(a - b) < 1e-9, `${que}: ${a} frente a ${b}`);
const cercanos = (a, b, que = "") => { assert.equal(a.length, b.length, que); a.forEach((x, i) => cerca(x, b[i], `${que} [${i}]`)); };

const tr = (clase, vLimite = null, vEstimada = null, extra = {}) => ({ clase, vLimite, vEstimada, ...extra });
const vr = (t, relativa, maxima = null) => velocidadRelativa(t, { relativa, maxima });

// ------------------------------------------------------------------------------------------ rutas de prueba

// Ruta sintética variada: las tres clases, límites conocidos (de 40 a 120) y sin dato, velocidades típicas distintas y desniveles de los dos signos
function variada() {
  const trozos = [["autopista", 20, 120], ["nacional", 20, 90], ["urbana", 5, 50], ["autopista", 10, 100], ["nacional", 8, null], ["autopista", 6, null],
    ["nacional", 4, 40], ["urbana", 3, null], ["autopista", 5, 80], ["nacional", 6, 60]];
  const out = [];
  let km0 = 0;
  trozos.forEach(([clase, km, lim], k) => {
    for (const t of tramosSinteticos(km, { clase, dhTotal: (k % 2 ? 1 : -1) * 40, rumbo: 30 * k })) out.push({ ...t, km0: km0 + t.km0, vLimite: lim, vEstimada: 30 + (out.length % 9) * 8 });
    km0 += km;
  });
  return out;
}
// Ruta real grabada (Bilbao-Burgos, de los casos de paridad), sin las velocidades congeladas `v`
const real = () => JSON.parse(leer("tests", "casos", "ruta_bilbao_burgos.json")).tramos.map(({ v, ...t }) => t);

const meteo = meteoFija({ T: 8, v: 10, d: 70, p: 0 });
const corre = (tramos, extra = {}) => simular({ tramos, P, meteo, salidaMs: SAL, soc0: 90, masaKg: masa(P), ...extra });

// ------------------------------------------------------------------------------------------ equivalencias con los modos de antes

// Copia de lo que era el modo «normal» (retirado): la ciudad con su regla de siempre y el resto al límite, con suelo de 15 km/h.
// Es la referencia con la que se comprueba el rama legado (`simular` con `crucero` suelto), que hasta 120 km/h da lo mismo que «normal».
const normalDeAntes = (t) => (t.clase === "urbana" ? velocidadTramo(t, Infinity) : Math.max(15, t.vLimite ?? { autopista: 120, nacional: 90 }[t.clase]));

for (const [nombre, rutaDe] of [["ruta sintética variada", variada], ["ruta real grabada", real]]) {
  test(`equivalencia (a), ${nombre}: relativa 100 % sin máxima = el modo «normal» de antes (simular entero)`, () => {
    const tramos = rutaDe();
    const referencia = corre(tramos, { crucero: 120 }); // rama legado (sin `velocidad`): hasta 120 km/h, el «normal» de antes
    assert.deepEqual(referencia.filas.map((f) => f.v), tramos.map(normalDeAntes), "la referencia es el normal de antes");
    assert.deepEqual(referencia.filas.map((f) => f.v), tramos.map((t) => velocidadCruceroLegado(t, 120)));
    assert.deepEqual(corre(tramos, { velocidad: { relativa: 100 } }), referencia);
    assert.deepEqual(corre(tramos, { velocidad: { relativa: 100, maxima: null } }), referencia);
    assert.deepEqual(corre(tramos, { velocidad: {} }), referencia, "sin nada, 100 %");
  });

  test(`equivalencia (b), ${nombre}: relativa 100 % con máxima C (C ≤ 120) = el modo «personalizado» con crucero C de antes`, () => {
    const tramos = rutaDe();
    for (const C of [30, 45, 60, 80, 90, 100, 110, 119, 120]) {
      const referencia = corre(tramos, { crucero: C }); // rama legado: el personalizado de antes
      assert.deepEqual(referencia.filas.map((f) => f.v), tramos.map((t) => velocidadCruceroLegado(t, C)), `C ${C}`);
      assert.deepEqual(corre(tramos, { velocidad: { relativa: 100, maxima: C } }), referencia, `C ${C}`);
    }
  });

  test(`equivalencia, ${nombre}: el veredicto (con su palanca) también coincide con el de antes`, () => {
    const tramos = rutaDe();
    for (const [nuevo, antes] of [[{ relativa: 100 }, { crucero: 120 }], [{ relativa: 100, maxima: 100 }, { crucero: 100 }]]) {
      const a = { tramos, P, meteo, salidaMs: SAL, soc0: 8, masaKg: masa(P), minimo: 10 };
      assert.deepEqual(evaluarTrayecto({ ...a, velocidad: nuevo }), evaluarTrayecto({ ...a, ...antes }), JSON.stringify(nuevo));
    }
  });
}

test("el legado se conserva: `simular` sin `velocidad` da el «personalizado» de antes, también por encima de 120 (el exceso se suma a cada límite)", () => {
  const t = [tr("autopista"), tr("autopista", 100), tr("nacional"), tr("nacional", 70), tr("urbana", 50, 40), tr("urbana")];
  for (const crucero of [30, 80, 100, 110, 120]) for (const x of t) assert.equal(velocidadCruceroLegado(x, crucero), velocidadTramo(x, crucero), `${crucero} ${JSON.stringify(x)}`);
  assert.equal(velocidadCruceroLegado(tr("autopista"), 130), 130);        // límite 120 + 10
  assert.equal(velocidadCruceroLegado(tr("autopista", 100), 130), 110);   // límite 100 + 10
  assert.equal(velocidadCruceroLegado(tr("nacional"), 130), 100);         // límite 90 + 10
  assert.equal(velocidadCruceroLegado(tr("autopista"), 150), 150);
  assert.equal(velocidadCruceroLegado(tr("urbana", 50, 60), 150), 50);
  assert.equal(velocidadCruceroLegado(tr("autopista", 120, null, { v: 77 }), 150), 77);
  assert.throws(() => velocidadCruceroLegado(tr("autopista")), /crucero/);
  const res = corre(variada(), { crucero: 130 });
  assert.deepEqual(res.filas.map((f) => f.v), variada().map((x) => velocidadCruceroLegado(x, 130)));
  assert.throws(() => corre(variada()), /crucero/, "sin `velocidad` ni `crucero`, sigue fallando como antes");
});

// ------------------------------------------------------------------------------------------ velocidad relativa

test("relativa: autovía y carretera = límite × % / 100, con límite conocido y sin él (120 y 90 de fábrica)", () => {
  const con = tr("autopista", 100);
  cercanos([50, 90, 100, 110, 150].map((p) => vr(con, p)), [50, 90, 100, 110, 150]);
  const sin = tr("autopista");
  cercanos([50, 90, 100, 110, 150].map((p) => vr(sin, p)), [60, 108, 120, 132, 180]);
  const nac = tr("nacional", 70);
  cercanos([90, 100, 110].map((p) => vr(nac, p)), [63, 70, 77]);
  const nacSin = tr("nacional");
  cercanos([90, 100, 110].map((p) => vr(nacSin, p)), [81, 90, 99]);
  cerca(vr(tr("autopista", 120), 92.5), 111, "decimales");
  assert.equal(vr(con, 100), 100, "100 % es el límite, exacto");
  assert.equal(vr(tr("autopista", 87.5), 100), 87.5);
});

test("relativa: nunca por debajo de 15 km/h (suelo de un tramo con el %)", () => {
  assert.equal(vr(tr("nacional", 20), 50), 15);
  assert.equal(vr(tr("nacional", 20), 70), 15);
  assert.equal(vr(tr("nacional", 20), 80), 16);
  assert.equal(vr(tr("autopista", 10), 100), 15);
  assert.equal(velocidadElegida(tr("nacional", 20), { relativa: 50 }), 15);
});

test("máxima: es un tope en autovía y carretera (después del %), también por debajo de 15 y con % por encima de 100", () => {
  assert.equal(vr(tr("autopista", 120), 100, 110), 110);
  assert.equal(vr(tr("autopista", 120), 100, 130), 120, "no se supera el límite aunque la máxima lo permita");
  assert.equal(vr(tr("autopista", 100), 100, 110), 100);
  assert.equal(vr(tr("autopista", 120), 110, 125), 125, "110 % de 120 = 132, tope 125");
  assert.equal(vr(tr("nacional"), 90, 100), 81, "el 90 % ya está por debajo de la máxima");
  assert.equal(vr(tr("nacional", 20), 50, 12), 12, "primero el suelo de 15 y después el tope");
});

test("la ciudad: el % no la cambia (velocidad típica con tope en el límite, como el «normal» de siempre) y la máxima sí la limita", () => {
  for (const [t, esperado] of [
    [tr("urbana"), 50],                    // sin límite ni velocidad típica: 50 de fábrica
    [tr("urbana", 50, 40), 40],            // manda la velocidad típica si es menor
    [tr("urbana", 30, 40), 30],            // y el límite si es menor
    [tr("urbana", null, 6), 15],           // suelo de 15
  ]) {
    for (const p of [50, 90, 100, 110, 150]) assert.equal(vr(t, p), esperado, `${p} % ${JSON.stringify(t)}`);
    assert.equal(velocidadRelativa(t), esperado, "por defecto 100 %");
    assert.equal(vr(t, 100, 200), esperado, "una máxima holgada no la toca");
  }
  assert.equal(vr(tr("urbana", 50, 45), 100, 40), 40);
  assert.equal(vr(tr("urbana", 50, 45), 130, 60), 45);
  assert.equal(vr(tr("urbana", 50, 6), 100, 30), 15, "el suelo de 15 de la ciudad se mantiene");
  assert.equal(vr(tr("urbana", 50, 45), 100, 30), 30);
});

test("tr.v manda sobre el %, la máxima y la palanca (casos de paridad)", () => {
  const fija = tr("autopista", 120, null, { v: 77 });
  assert.equal(vr(fija, 150, 90), 77);
  assert.equal(velocidadElegida(fija, { relativa: 50, maxima: 40, despacioPct: 10 }), 77);
  assert.equal(velocidadElegida(tr("urbana", 50, 40, { v: 33 }), { despacioPct: 10 }), 33);
  assert.equal(velocidadElegida(tr("autopista")), 120, "sin opciones, 100 %");
});

test("`velocidadTramo` sigue intacta y exportada", () => {
  assert.equal(velocidadTramo(tr("autopista"), 100), 100);
  assert.equal(velocidadTramo(tr("autopista", 90), 100), 90);
  assert.equal(velocidadTramo(tr("urbana", 50, 40), 100), 40);
  assert.equal(velocidadTramo(tr("autopista", 120, null, { v: 55 }), 100), 55);
});

// ------------------------------------------------------------------------------------------ simulación

const mixta = () => {
  // 20 km de autopista, 20 de nacional, 5 de ciudad, sin `v` fija
  const trozos = [["autopista", 20, 120], ["nacional", 20, 90], ["urbana", 5, 50]];
  const out = [];
  let km0 = 0;
  for (const [clase, km, lim] of trozos) {
    for (const t of tramosSinteticos(km, { clase })) out.push({ ...t, km0: km0 + t.km0, vLimite: lim, vEstimada: 45 });
    km0 += km;
  }
  return out;
};
const correMixta = (velocidad, extra = {}) => simular({ tramos: mixta(), P, velocidad, meteo: meteoFija({ T: 8, v: 0, d: 0, p: 0 }), salidaMs: SAL, soc0: 100, masaKg: masa(P), ...extra });
const vs = (res) => [...new Set(res.filas.map((f) => f.v))].sort((a, b) => a - b);

test("simular con velocidad relativa: velocidades por clase y el consumo sube con el %", () => {
  cercanos(vs(correMixta({ relativa: 90 })), [45, 81, 108]);
  cercanos(vs(correMixta({ relativa: 100 })), [45, 90, 120]);
  cercanos(vs(correMixta({ relativa: 110 })), [45, 99, 132]);
  cercanos(vs(correMixta({ relativa: 100, maxima: 100 })), [45, 90, 100]);
  const [a, n, r] = [90, 100, 110].map((relativa) => correMixta({ relativa }).kwh100);
  assert.ok(a < n && n < r, `${a} < ${n} < ${r}`);
  assert.ok(correMixta({ relativa: 90 }).tCondH > correMixta({ relativa: 110 }).tCondH);
});

test("tCondLentoH sigue siendo el tiempo a min(velocidad usada, velocidad típica de la vía), con cualquier % y máxima", () => {
  const tramos = tramosSinteticos(100, { vEstimada: 100 }); // 100 km de autovía, típica 100 km/h, límite 120 de fábrica
  const m = meteoFija({ T: 15 });
  const sim = (velocidad) => simular({ tramos, P, velocidad, meteo: m, salidaMs: SAL, soc0: 100, masaKg: masa(P) });
  const rapido = sim({ relativa: 100 });          // 120 km/h: más que la típica → lento a 100
  cerca(rapido.tCondH, 100 / 120);
  cerca(rapido.tCondLentoH, 1);
  const despacio = sim({ relativa: 80 });         // 96 km/h: menos que la típica → sin rango
  cerca(despacio.tCondH, 100 / 96);
  cerca(despacio.tCondLentoH, 100 / 96);
  const tope = sim({ relativa: 100, maxima: 110 });
  cerca(tope.tCondH, 100 / 110);
  cerca(tope.tCondLentoH, 1);
  assert.ok(sim({ relativa: 150 }).tCondLentoH >= sim({ relativa: 150 }).tCondH);
});

// ------------------------------------------------------------------------------------------ palanca «más despacio»

test("palanca: velocidad × 0,9 en autovía y carretera, sin bajar de 30 km/h; la ciudad y `tr.v` no cambian", () => {
  const m = (t, vel = {}) => velocidadElegida(t, { ...vel, despacioPct: DESPACIO_PCT });
  assert.equal(DESPACIO_PCT, 10);
  cerca(m(tr("autopista")), 108);
  cerca(m(tr("autopista"), { relativa: 90 }), 97.2);
  cerca(m(tr("autopista"), { relativa: 110 }), 118.8);
  cerca(m(tr("autopista"), { maxima: 110 }), 99, "el 10 % se resta de la velocidad ya con tope");
  cerca(m(tr("nacional", 70)), 63);
  assert.equal(m(tr("urbana", 50, 40)), 40);
  assert.equal(m(tr("urbana", 50, 40), { maxima: 35 }), 35, "la ciudad: solo la máxima");
  assert.equal(m(tr("nacional", 32)), 30, "no baja de 30");
  cerca(m(tr("nacional", 35)), 31.5);
  assert.equal(m(tr("nacional", 30)), 30);
  assert.equal(m(tr("nacional", 25)), 25, "lo que ya está por debajo de 30 no se sube");
  assert.equal(m(tr("autopista", 120, null, { v: 100 })), 100);
  // sobre el legado (llamadas con `crucero` suelto) también es × 0,9
  cerca(velocidadElegida(tr("autopista"), { crucero: 100, despacioPct: 10 }), 90);
});

const base = (extra = {}) => ({ tramos: tramosSinteticos(150, { dhTotal: 120, rumbo: 90 }), P, meteo: meteoFija({ T: 8, v: 12, d: 70 }), salidaMs: SAL, soc0: 30, masaKg: masa(P), ...extra });

test("palanca en el veredicto: equivale a ir con el 90 % de la velocidad elegida (y de la máxima)", () => {
  // una autovía de 120 km/h: la palanca de cada ajuste = otro ajuste cuyo resultado se conoce por separado
  const casos = [
    [{ relativa: 100 }, { relativa: 90 }],
    [{ relativa: 90 }, { relativa: 81 }],
    [{ relativa: 110 }, { relativa: 99 }],
    [{ relativa: 100, maxima: 110 }, { relativa: 90, maxima: 99 }],
  ];
  for (const [elegida, equivalente] of casos) {
    const r = evaluarTrayecto(base({ velocidad: elegida }));
    assert.equal(r.veredicto, "necesaria", JSON.stringify(elegida));
    const ref = evaluarTrayecto(base({ velocidad: equivalente }));
    assert.equal(r.palancas.masDespacio.pct, 10);
    assert.equal(r.palancas.masDespacio.menos, undefined, "ya no hay «km/h menos»");
    cerca(r.palancas.masDespacio.socMinCentral, ref.central.socMin, JSON.stringify(elegida));
    cerca(r.palancas.masDespacio.socMinAdverso, ref.adverso.socMin, JSON.stringify(elegida));
    cerca(r.palancas.masDespacio.socFinCentral, ref.central.socFin, JSON.stringify(elegida));
    assert.ok(r.palancas.masDespacio.socMinCentral > r.central.socMin);
  }
});

test("palanca: solo se ofrece si cambia algún tramo", () => {
  const sola = (tramos) => evaluarTrayecto(base({ tramos, soc0: 5, velocidad: { relativa: 100 } }));
  assert.notEqual(sola(tramosSinteticos(150)).palancas.masDespacio, null);
  assert.equal(sola(tramosSinteticos(150, { clase: "urbana", vEstimada: 40 })).palancas.masDespacio, null, "solo ciudad");
  assert.equal(sola(tramosSinteticos(150, { v: 100 })).palancas.masDespacio, null, "velocidad fija");
  const lentos = tramosSinteticos(150, { clase: "nacional" }).map((t) => ({ ...t, vLimite: 30 }));
  assert.equal(sola(lentos).palancas.masDespacio, null, "todo a 30 km/h o menos: ya no baja más");
  const mezcla = [...tramosSinteticos(75, { clase: "urbana" }), ...tramosSinteticos(75, { clase: "autopista" }).map((t) => ({ ...t, km0: t.km0 + 75 }))];
  assert.notEqual(sola(mezcla).palancas.masDespacio, null, "con algún tramo de autovía");
});

test("la palanca se escribe «Yendo un 10 % más despacio en autovía y carretera», sea cual sea la velocidad", () => {
  for (const velocidad of [{ relativa: 110 }, { relativa: 100, maxima: 100 }]) {
    const r = evaluarTrayecto(base({ velocidad }));
    const t = { id: "ida", de: { nombre: "A" }, a: { nombre: "B" }, salidaMs: SAL, km: 150, evaluacion: r, meteoFuente: "prevision", avisos: [] };
    assert.match(sn(textosTrayecto(t).palancas.at(-1)), /^Yendo un 10 % más despacio en autovía y carretera, (llegas con \d+ %|no llegas, te faltaría \d+ %) \(/);
  }
});

// ------------------------------------------------------------------------------------------ migración de los modos de antes

test("velocidadDeModoLegado: cada modo de antes pasa a % del límite y máxima", () => {
  const m = (modo, crucero) => velocidadDeModoLegado({ modo, crucero });
  assert.deepEqual(m("normal"), { relativa: 100, maxima: null });
  assert.deepEqual(m("ahorro"), { relativa: 92, maxima: null });
  assert.deepEqual(m("rapido"), { relativa: 108, maxima: null });
  assert.deepEqual(m("personalizado", 110), { relativa: 100, maxima: 110 }, "hasta 120: mismos resultados");
  assert.deepEqual(m("personalizado", 120), { relativa: 100, maxima: 120 });
  assert.deepEqual(m("personalizado", 30), { relativa: 100, maxima: 30 });
  assert.deepEqual(m("personalizado", 130), { relativa: 108, maxima: null }, "por encima de 120, % aproximado");
  assert.deepEqual(m("personalizado", 150), { relativa: 125, maxima: null });
  assert.deepEqual(m("personalizado", 121), { relativa: 101, maxima: null });
  assert.deepEqual(m("personalizado", "115"), { relativa: 100, maxima: 115 }, "texto del formulario guardado");
  assert.deepEqual(m("personalizado", "115,5"), { relativa: 100, maxima: 115.5 });
  assert.deepEqual(m("personalizado", "140"), { relativa: 117, maxima: null });
  assert.deepEqual(m("normal", 90), { relativa: 100, maxima: null }, "el crucero solo cuenta con «personalizado»");
  assert.deepEqual(m("rapido", "130"), { relativa: 108, maxima: null });
});

test("velocidadDeModoLegado: sin modo, un crucero suelto es «personalizado» (formularios de antes de los modos); sin nada, «normal»; lo desconocido, por defecto", () => {
  assert.deepEqual(velocidadDeModoLegado({ crucero: 115 }), { relativa: 100, maxima: 115 });
  assert.deepEqual(velocidadDeModoLegado({ crucero: "115" }), { relativa: 100, maxima: 115 });
  assert.deepEqual(velocidadDeModoLegado({ crucero: 140 }), { relativa: 117, maxima: null });
  assert.deepEqual(velocidadDeModoLegado({ modo: "", crucero: 100 }), { relativa: 100, maxima: 100 });
  for (const sin of [{}, undefined, { modo: null, crucero: null }, { modo: "", crucero: "" }, { crucero: "  " }]) assert.deepEqual(velocidadDeModoLegado(sin), { relativa: 100, maxima: null });
  for (const raro of [{ modo: "turbo" }, { modo: "turbo", crucero: 100 }, { modo: "personalizado" }, { modo: "personalizado", crucero: "rápido" }, { modo: "personalizado", crucero: NaN }]) {
    assert.deepEqual(velocidadDeModoLegado(raro), { relativa: 100, maxima: null }, JSON.stringify(raro));
  }
  assert.deepEqual(MODOS_LEGADO, ["ahorro", "normal", "rapido", "personalizado"]);
});

// ------------------------------------------------------------------------------------------ entrada de calcularViaje

const A = { lat: 43.2627, lon: -2.9349, nombre: "Bilbao" };
const B = { lat: 42.3407, lon: -3.7048, nombre: "Burgos" };
const SALIDA = instanteMadrid("2026-11-28T08:00");
const AHORA = Date.UTC(2026, 10, 27, 12, 0);
const entrada = (extra = {}) => ({ origen: A, destino: B, idaYVuelta: false, salidaMs: SALIDA, soc0: 95, ocupantes: 0, equipajeKg: 50, minimo: 0, factorConsumo: 1, ...extra });
const vel = (extra) => { const e = normalizarEntrada(entrada(extra), AHORA); return [e.velocidadRelativa, e.velocidadMaxima]; };
const errorDe = (extra, patron) => assert.throws(() => normalizarEntrada(entrada(extra), AHORA), (e) => e instanceof ErrorCalculo && e.servicio === "entrada" && patron.test(e.mensaje), JSON.stringify(extra));

test("normalizarEntrada: por defecto 100 % y sin máxima; no queda rastro de modo ni crucero", () => {
  const e = normalizarEntrada(entrada(), AHORA);
  assert.deepEqual([e.velocidadRelativa, e.velocidadMaxima], [100, null]);
  assert.equal("modo" in e, false);
  assert.equal("crucero" in e, false);
  for (const vacio of [undefined, null, ""]) assert.deepEqual(vel({ velocidadRelativa: vacio, velocidadMaxima: vacio }), [100, null]);
});

test("normalizarEntrada: rangos de la velocidad relativa (50-150 %, con decimales) y de la máxima (30-200 km/h, opcional)", () => {
  assert.deepEqual(LIMITES_RELATIVA, [50, 150]);
  assert.deepEqual(LIMITES_MAXIMA, [30, 200]);
  assert.deepEqual(vel({ velocidadRelativa: 50 }), [50, null]);
  assert.deepEqual(vel({ velocidadRelativa: 150 }), [150, null]);
  assert.deepEqual(vel({ velocidadRelativa: 92.5 }), [92.5, null]);
  assert.deepEqual(vel({ velocidadMaxima: 30 }), [100, 30]);
  assert.deepEqual(vel({ velocidadMaxima: 200 }), [100, 200]);
  assert.deepEqual(vel({ velocidadRelativa: 90, velocidadMaxima: 110.5 }), [90, 110.5]);
  for (const x of [49.9, 0, 150.1, 200, -10, NaN, "abc"]) errorDe({ velocidadRelativa: x }, /Velocidad relativa: pon un número entre 50 y 150/);
  for (const x of [29.9, 0, 200.1, 300, NaN, "abc"]) errorDe({ velocidadMaxima: x }, /Velocidad máxima: pon un número entre 30 y 200/);
});

test("normalizarEntrada, entrada legado: modo y crucero se convierten con la misma migración (cada caso)", () => {
  assert.deepEqual(vel({}), [100, null]);
  assert.deepEqual(vel({ modo: "normal" }), [100, null]);
  assert.deepEqual(vel({ modo: "ahorro" }), [92, null]);
  assert.deepEqual(vel({ modo: "rapido" }), [108, null]);
  assert.deepEqual(vel({ modo: "personalizado", crucero: 110 }), [100, 110]);
  assert.deepEqual(vel({ modo: "personalizado", crucero: 130 }), [108, null]);
  assert.deepEqual(vel({ crucero: 110 }), [100, 110], "un crucero suelto es personalizado");
  assert.deepEqual(vel({ crucero: 150 }), [125, null]);
  assert.deepEqual(vel({ modo: "ahorro", crucero: 0 }), [92, null], "un crucero absurdo no estorba fuera de personalizado");
  assert.deepEqual(vel({ modo: "turbo" }), [100, null], "un modo desconocido no falla: valores por defecto");
  assert.deepEqual(vel({ modo: "personalizado" }), [100, null]);
  // lo que da la migración se valida como la entrada nueva
  errorDe({ crucero: 0 }, /Velocidad máxima/);
  errorDe({ modo: "personalizado", crucero: 20 }, /Velocidad máxima/);
  errorDe({ crucero: 200 }, /Velocidad relativa/);
});

test("normalizarEntrada: si llegan campos nuevos y legado, mandan los nuevos", () => {
  assert.deepEqual(vel({ velocidadRelativa: 90, modo: "rapido", crucero: 130 }), [90, null]);
  assert.deepEqual(vel({ velocidadMaxima: 100, modo: "ahorro" }), [100, 100]);
  assert.deepEqual(vel({ velocidadRelativa: 95, velocidadMaxima: "", crucero: 110 }), [95, null]);
});

function falsas() {
  const obtenerTrayecto = async () => ({ tramos: mixta(), km: 45, puntos: [[0, 0], [1, 1]], sinLimiteKm: 0, avisos: [] });
  const obtenerMeteo = async () => meteoFija({ T: 8 });
  return { P, obtenerTrayecto, obtenerMeteo, ahoraMs: AHORA, cache: null };
}

test("calcularViaje usa la velocidad elegida (velocidades por tramo) y el trayecto lleva su reparto por vía", async () => {
  const por = async (extra) => (await calcularViaje(entrada(extra), falsas()));
  const v = async (extra) => vs((await por(extra)).trayectos[0].evaluacion.central);
  cercanos(await v({ velocidadRelativa: 90 }), [45, 81, 108]);
  cercanos(await v({}), [45, 90, 120]);
  cercanos(await v({ velocidadRelativa: 110 }), [45, 99, 132]);
  cercanos(await v({ velocidadRelativa: 100, velocidadMaxima: 110 }), [45, 90, 110]);
  cercanos(await v({ crucero: 110 }), [45, 90, 110], "entrada legado");
  cercanos(await v({ modo: "rapido" }), [45, 97.2, 129.6], "rápido = 108 %");
  const viaje = await por({ velocidadRelativa: 90, velocidadMaxima: 100 });
  assert.equal(viaje.entrada.velocidadRelativa, 90);
  assert.equal(viaje.entrada.velocidadMaxima, 100);
  assert.equal(sn(textosTrayecto(viaje.trayectos[0]).reparto), "20 km de autovía · 20 de carretera · 5 de ciudad");
});

// ------------------------------------------------------------------------------------------ guardado del formulario

const CAMPOS = ["bateria", "velocidad-relativa", "velocidad-maxima"];
const OPC = { campos: CAMPOS, minFecha: "2026-11-27" };
const leido = (valores) => leerGuardado({ v: 1, valores }, OPC).valores;

test("formulario: los campos guardados son velocidad-relativa y velocidad-maxima (ya no modo ni crucero)", () => {
  assert.ok(CAMPOS_FORMULARIO.includes("velocidad-relativa") && CAMPOS_FORMULARIO.includes("velocidad-maxima"));
  assert.ok(!CAMPOS_FORMULARIO.includes("modo") && !CAMPOS_FORMULARIO.includes("crucero"));
});

test("formulario: se guarda y se restaura la velocidad relativa y la máxima (también la máxima vacía)", () => {
  const g = guardadoDeFormulario({ valores: { bateria: "90", "velocidad-relativa": "92,5", "velocidad-maxima": "110" } });
  assert.deepEqual(g.valores, { bateria: "90", "velocidad-relativa": "92,5", "velocidad-maxima": "110" });
  assert.deepEqual(leerGuardado(JSON.parse(JSON.stringify(g)), OPC).valores, g.valores);
  const sinMaxima = guardadoDeFormulario({ valores: { bateria: "90", "velocidad-relativa": "100", "velocidad-maxima": "" } });
  assert.deepEqual(leerGuardado(JSON.parse(JSON.stringify(sinMaxima)), OPC).valores, { bateria: "90", "velocidad-relativa": "100", "velocidad-maxima": "" });
});

test("formulario antiguo con `modo` y `crucero`: se migra a velocidad relativa y máxima (cada caso)", () => {
  assert.deepEqual(leido({ bateria: "80", modo: "normal" }), { bateria: "80", "velocidad-relativa": "100" });
  assert.deepEqual(leido({ modo: "ahorro" }), { "velocidad-relativa": "92" });
  assert.deepEqual(leido({ modo: "rapido" }), { "velocidad-relativa": "108" });
  assert.deepEqual(leido({ modo: "personalizado", crucero: "110" }), { "velocidad-relativa": "100", "velocidad-maxima": "110" });
  assert.deepEqual(leido({ modo: "personalizado", crucero: "120" }), { "velocidad-relativa": "100", "velocidad-maxima": "120" });
  assert.deepEqual(leido({ modo: "personalizado", crucero: "130" }), { "velocidad-relativa": "108" });
  assert.deepEqual(leido({ modo: "personalizado", crucero: "150" }), { "velocidad-relativa": "125" });
  assert.deepEqual(leido({ modo: "personalizado", crucero: "115,5" }), { "velocidad-relativa": "100", "velocidad-maxima": "115.5" });
  assert.deepEqual(leido({ modo: "turbo" }), { "velocidad-relativa": "100" }, "modo desconocido: por defecto");
  assert.deepEqual(leido({ modo: "personalizado" }), { "velocidad-relativa": "100" });
  assert.deepEqual(leido({ modo: "normal", crucero: "130" }), { "velocidad-relativa": "100" }, "el crucero guardado con otro modo no cuenta");
});

test("formulario de antes de los modos (solo `crucero`): se trata como personalizado", () => {
  assert.deepEqual(leido({ bateria: "80", crucero: "115" }), { bateria: "80", "velocidad-relativa": "100", "velocidad-maxima": "115" });
  assert.deepEqual(leido({ crucero: "140" }), { "velocidad-relativa": "117" });
  assert.deepEqual(leido({ crucero: "" }), { "velocidad-relativa": "100" });
  // sin nada de velocidad no se inventa nada (queda el 100 % por defecto de la página)
  assert.deepEqual(leido({ bateria: "80" }), { bateria: "80" });
  // lo que no es texto se ignora
  assert.deepEqual(leido({ modo: 5, crucero: 120 }), {});
});

test("formulario: si trae campos nuevos, mandan sobre los antiguos; sin los campos de velocidad en `campos`, no se toca nada", () => {
  assert.deepEqual(leido({ "velocidad-relativa": "95", modo: "rapido" }), { "velocidad-relativa": "95" });
  assert.deepEqual(leido({ "velocidad-maxima": "100", modo: "ahorro" }), { "velocidad-maxima": "100" });
  assert.deepEqual(leerGuardado({ v: 1, valores: { bateria: "80", modo: "rapido" } }, { campos: ["bateria"], minFecha: "2026-11-27" }).valores, { bateria: "80" });
});

test("atajos de velocidad relativa: 90, 100 y 110 %, el botón pulsado es el que coincide con el campo; el aviso, solo por encima de 100 %", () => {
  assert.deepEqual(ATAJOS_VELOCIDAD, [90, 100, 110]);
  assert.equal(atajoPulsado("100"), 100);
  assert.equal(atajoPulsado(" 90 "), 90);
  assert.equal(atajoPulsado("110,0"), 110);
  for (const otro of ["", "95", "92,5", "abc", "1100", null, undefined]) assert.equal(atajoPulsado(otro), null, String(otro));
  assert.equal(superaLimite("100"), false);
  assert.equal(superaLimite("90"), false);
  assert.equal(superaLimite("100,5"), true);
  assert.equal(superaLimite("110"), true);
  for (const x of ["", "abc", null]) assert.equal(superaLimite(x), false);
});

// ------------------------------------------------------------------------------------------ la página (index.html)

test("página: campo «Velocidad relativa» (%), tres atajos, campo «Velocidad máxima» (km/h, opcional) y la ayuda exacta", () => {
  const html = leer("index.html");
  assert.match(html, /<label for="velocidad-relativa">Velocidad relativa<\/label>/);
  assert.match(html, /<input id="velocidad-relativa" inputmode="decimal" value="100"[^>]*><span class="unidad" aria-hidden="true">%<\/span>/);
  assert.match(html, /<label for="velocidad-maxima">Velocidad máxima <span class="opcional">\(opcional\)<\/span><\/label>/);
  assert.match(html, /<input id="velocidad-maxima" inputmode="decimal"(?![^>]*value=)[^>]*><span class="unidad" aria-hidden="true">km\/h<\/span>/);
  const botones = [...html.matchAll(/<button type="button" class="atajo" data-velocidad="(\d+)" aria-pressed="(true|false)">(\d+) %<\/button>/g)];
  assert.deepEqual(botones.map((b) => Number(b[1])), ATAJOS_VELOCIDAD);
  assert.deepEqual(botones.map((b) => b[3]), ["90", "100", "110"]);
  assert.deepEqual(botones.map((b) => b[2]), ["false", "true", "false"], "con el 100 % de por defecto, pulsado el de 100");
  assert.ok(html.includes("100 % = al límite de cada tramo, respetando todas las señales; 90 % = un 10 % por debajo; 110 % = un 10 % por encima. En ciudad no cambia: la velocidad habitual de cada calle, sin pasar del límite. La velocidad máxima no se supera aunque el límite lo permita."));
});

test("página: ni la página ni la línea de órdenes nombran los modos de antes ni el crucero", () => {
  const html = leer("index.html");
  const app = leer("js", "app.js");
  const vista = leer("js", "vista.js");
  for (const [nombre, texto] of [["index.html", html], ["js/app.js", app], ["js/vista.js", vista]]) {
    assert.ok(!/Ahorro|Personalizado|crucero|\bRápido\b|name="modo"|id="modo|grupo-modo/.test(texto), nombre);
  }
  assert.ok(!/<fieldset[^>]*id="grupo-modo"/.test(html));
  const ayuda = spawnSync(process.execPath, [join(aqui, "..", "cli", "calcular.mjs"), "--ayuda"], { encoding: "utf8" });
  assert.equal(ayuda.status, 0);
  assert.ok(!/Ahorro|Personalizado|crucero|--modo|rapido\b.*normal/i.test(ayuda.stdout.replace(/--paradas [^\n]*/g, "")), "la ayuda no nombra los modos");
  assert.match(ayuda.stdout, /--velocidad N/);
  assert.match(ayuda.stdout, /--maxima N/);
});

// ------------------------------------------------------------------------------------------ textos

test("textoVelocidad: «Velocidad: 100 % del límite» y, con máxima, «…, máximo 110 km/h»", () => {
  assert.equal(sn(textoVelocidad({ velocidadRelativa: 100, velocidadMaxima: null })), "Velocidad: 100 % del límite");
  assert.equal(sn(textoVelocidad({ velocidadRelativa: 90, velocidadMaxima: 110 })), "Velocidad: 90 % del límite, máximo 110 km/h");
  assert.equal(sn(textoVelocidad({ velocidadRelativa: 92.5, velocidadMaxima: 130.5 })), "Velocidad: 92,5 % del límite, máximo 130,5 km/h");
  assert.equal(sn(textoVelocidad({ velocidadRelativa: 110 })), "Velocidad: 110 % del límite");
  assert.equal(sn(textoVelocidad()), "Velocidad: 100 % del límite");
  assert.ok(textoVelocidad({ velocidadRelativa: 90, velocidadMaxima: 110 }).includes(NB), "con espacios que no se parten");
});

// ------------------------------------------------------------------------------------------ línea de órdenes

const CLI = ["--origen", "43.26,-2.93", "--destino", "42.34,-3.70", "--salida", "2026-12-01 08:00"];
const ent = (...extra) => entradaDeArgumentos(leerArgumentos([...CLI, ...extra]));
const cli = (...args) => spawnSync(process.execPath, [join(aqui, "..", "cli", "calcular.mjs"), ...args], { encoding: "utf8" });

test("CLI: --velocidad (% del límite) y --maxima (km/h); sin ellos, 100 % y sin máxima", () => {
  const sin = ent();
  assert.deepEqual([sin.velocidadRelativa, sin.velocidadMaxima], [100, null]);
  assert.equal("modo" in sin, false);
  assert.equal("crucero" in sin, false);
  const a = ent("--velocidad", "90", "--maxima", "110");
  assert.deepEqual([a.velocidadRelativa, a.velocidadMaxima], [90, 110]);
  assert.equal(ent("--velocidad", "92,5").velocidadRelativa, 92.5);
  assert.equal(ent("--maxima", "100").velocidadMaxima, 100);
  assert.deepEqual(velocidadDeArgumentos({}), { velocidadRelativa: 100, velocidadMaxima: null });
  assert.throws(() => ent("--velocidad", "49"), /--velocidad: pon un número entre 50 y 150/);
  assert.throws(() => ent("--velocidad", "151"), /--velocidad/);
  assert.throws(() => ent("--maxima", "29"), /--maxima: pon un número entre 30 y 200/);
  assert.throws(() => ent("--maxima", "201"), /--maxima/);
  assert.throws(() => ent("--velocidad", "rápido"), /no es un número/);
  // la entrada que sale vale para calcularViaje
  const n = normalizarEntrada({ ...a, salidaMs: SALIDA }, AHORA);
  assert.deepEqual([n.velocidadRelativa, n.velocidadMaxima], [90, 110]);
});

test("CLI: --modo y --crucero ya no existen: error de una línea que nombra los flags nuevos y la equivalencia", () => {
  for (const flag of [["--modo", "ahorro"], ["--crucero", "110"], ["--modo", "personalizado"]]) {
    assert.throws(() => leerArgumentos([...CLI, ...flag]), (e) => {
      assert.ok(!e.message.includes("\n"), "una sola línea");
      assert.ok(e.message.startsWith(`${flag[0]} ya no existe`), e.message);
      assert.ok(e.message.includes("--velocidad") && e.message.includes("--maxima") && e.message.includes("--crucero 110 equivale a --velocidad 100 --maxima 110"), e.message);
      return true;
    }, flag.join(" "));
  }
  const r = cli(...CLI, "--crucero", "110");
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim().split("\n").length, 1);
  assert.match(r.stderr, /^Error: --crucero ya no existe: usa --velocidad N .* --maxima N .*--crucero 110 equivale a --velocidad 100 --maxima 110\./);
  assert.equal(cli("--modo", "normal").status, 1, "da el error aunque falten los demás argumentos");
});

// ------------------------------------------------------------------------------------------ reparto por tipo de vía

test("repartoVia: «312 km de autovía · 41 de carretera · 9 de ciudad», sin las clases con 0 km", () => {
  const ruta = (...trozos) => trozos.flatMap(([clase, km]) => tramosSinteticos(km, { clase }));
  assert.equal(sn(repartoVia(ruta(["autopista", 312], ["nacional", 41], ["urbana", 9]))), "312 km de autovía · 41 de carretera · 9 de ciudad");
  assert.equal(sn(repartoVia(ruta(["autopista", 100], ["urbana", 4]))), "100 km de autovía · 4 de ciudad");
  assert.equal(sn(repartoVia(ruta(["nacional", 60]))), "60 km de carretera");
  assert.equal(sn(repartoVia(ruta(["urbana", 3], ["nacional", 12]))), "12 km de carretera · 3 de ciudad", "el orden es siempre autovía, carretera, ciudad");
  assert.equal(repartoVia(ruta(["autopista", 100], ["urbana", 0.3])).includes("ciudad"), false, "menos de medio km no sale como «0»");
  assert.equal(sn(repartoVia(ruta(["urbana", 0.3]))), "menos de 1 km");
  assert.equal(repartoVia([]), "");
  assert.equal(repartoVia(undefined), "");
  assert.ok(repartoVia(ruta(["autopista", 1300])).startsWith("1.300"), "con separador de miles");
});

test("repartoVia: la suma de los km redondeados es el total del trayecto ± el redondeo", () => {
  const tramos = mixta();
  const total = tramos.reduce((s, t) => s + t.L, 0) / 1000;
  const cifras = [...sn(repartoVia(tramos)).matchAll(/(\d[\d.]*)(?: km)? de /g)].map((m) => Number(m[1].replace(".", "")));
  assert.equal(cifras.length, 3);
  assert.ok(Math.abs(cifras.reduce((a, b) => a + b, 0) - total) <= 1.5, `${cifras} vs ${total}`);
  // decimales que no cuadran solos: 10,4 + 10,4 + 10,4 = 31,2 → 10 + 10 + 10 = 30 (dentro del ± del redondeo)
  const raros = [["autopista", 10.4], ["nacional", 10.4], ["urbana", 10.4]].flatMap(([clase, km]) => tramosSinteticos(km, { clase }));
  assert.equal(sn(repartoVia(raros)), "10 km de autovía · 10 de carretera · 10 de ciudad");
});

test("textosTrayecto lleva el reparto por vía", () => {
  const tramos = mixta();
  const r = evaluarTrayecto(base({ tramos, soc0: 95, velocidad: { relativa: 100 } }));
  const t = { id: "ida", de: { nombre: "A" }, a: { nombre: "B" }, salidaMs: SAL, km: 45, tramos, evaluacion: r, meteoFuente: "prevision", avisos: [] };
  assert.equal(sn(textosTrayecto(t).reparto), "20 km de autovía · 20 de carretera · 5 de ciudad");
});
