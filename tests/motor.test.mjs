// Pruebas del motor: portan las de tests/test_calculadora.py (sin red, solo rutas sintéticas).
// Altitud de las pruebas físicas: 0 m (la de las anclas de calibrar.py). Se ejecutan con  node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parametros, masa, simular, cruceSoc, consumoLlano, tramosSinteticos, meteoFija,
  vientoEnContraKmh, velocidadTramo, densidadAire,
} from "../js/motor.js";
import { redondeo } from "../js/contrato.js";

const P = parametros(JSON.parse(readFileSync(new URL("../datos/vehiculo.json", import.meta.url), "utf8")));
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const MASA = masa(P);

function corre({ km = 100, v = 120, T = 20, dh = 0, viento = 0, desde = 0, rumbo = 0, lluvia = 0, soc0 = 100, alt0 = 0, masaKg = MASA, factorConsumo = 1 } = {}) {
  const tramos = tramosSinteticos(km, { alt0, dhTotal: dh, rumbo, v });
  return simular({ tramos, P, crucero: v, meteo: meteoFija({ T, v: viento, d: desde, p: lluvia }), salidaMs: SAL, soc0, masaKg, factorConsumo });
}

test("masa de prueba: 1.965 + 50 = 2.015 kg", () => {
  assert.equal(MASA, 2015);
  assert.equal(masa(P, 2, 20), 1965 + 150 + 20);
});

test("masa lanza error por encima de la máxima autorizada (2.520 kg)", () => {
  assert.equal(masa(P, 7, 30), 2520);               // justo el tope: vale
  assert.throws(() => masa(P, 7, 31), /máxima/);
  assert.throws(() => masa(P, 8), /máxima/);
});

test("a. llano, 23 °C sin A/C, 110 km/h: 175-185 Wh/km (EV Database 180)", () => {
  const x = consumoLlano(P, 110, 23) * 10;
  assert.ok(x >= 175 && x <= 185, `${x}`);
});

test("b. llano, −10 °C con calefacción, 110 km/h: 230-242 Wh/km y cociente 1,25-1,37", () => {
  const x = consumoLlano(P, 110, -10) * 10;
  const r = x / (consumoLlano(P, 110, 23) * 10);
  assert.ok(x >= 230 && x <= 242, `${x}`);
  assert.ok(r >= 1.25 && r <= 1.37, `${r}`);
});

test("c. pruebas de revista (informativo): 120 y 130 km/h a 20 °C", () => {
  const a = consumoLlano(P, 120, 20), b = consumoLlano(P, 130, 20);
  assert.ok(Number.isFinite(a) && Number.isFinite(b) && b > a);
  assert.ok(a > 19 && a < 22, `${a}`);
});

test("d. viento de 20 km/h a 120 km/h: de cara +10 a +25 %, a favor menos", () => {
  const base = consumoLlano(P, 120, 20);
  const cara = consumoLlano(P, 120, 20, { vientoKmh: 20, desde: 0, rumbo: 0 });
  const cola = consumoLlano(P, 120, 20, { vientoKmh: 20, desde: 0, rumbo: 180 });
  const sube = (cara / base - 1) * 100;
  assert.ok(sube >= 10 && sube <= 25, `${sube}`);
  assert.ok(cola < base);
});

test("e. signo del viento", () => {
  assert.ok(vientoEnContraKmh(20, 0, 0) > 19.99);          // viento DEL norte yendo al norte: de cara
  assert.ok(vientoEnContraKmh(20, 0, 180) < -19.99);       // yendo al sur: a favor
  assert.ok(Math.abs(vientoEnContraKmh(20, 90, 0)) < 1e-9); // cruzado
  assert.ok(vientoEnContraKmh(20, 270, 270) > 19.99);
});

test("f. subida: +1.000 m en 20 km cuesta m·g·h/η (±5 %)", () => {
  const llano = corre({ km: 20, alt0: 500 });
  const sube = corre({ km: 20, dh: 1000, alt0: 0 });
  const teo = (MASA * 9.81 * 1000) / P.eta_traccion / 3.6e6;
  assert.ok(Math.abs((sube.kwh - llano.kwh) / teo - 1) < 0.05);
});

test("g. bajada: lo recuperado no pasa de η_regen · m·g·h", () => {
  const r = corre({ km: 20, dh: -1000 });
  const tope = P.eta_regen * ((MASA * 9.81 * 1000) / 3.6e6);
  assert.ok(r.regenKwh > 0 && r.regenKwh <= tope + 1e-9);
});

test("h. cuentas de la batería: socFin = soc0 − kWh/útil, nodos y kmNodo coherentes, tope al 100 %", () => {
  // (el Python probaba aquí las paradas; el motor JS no las tiene: la ruta de ida y vuelta las sustituye)
  const r = corre({ km: 200, soc0: 95 });
  assert.ok(Math.abs(r.socFin - (95 - (r.kwh / P.bateria_util) * 100)) < 1e-9);
  assert.equal(r.socNodo.length, r.filas.length + 1);
  assert.equal(r.kmNodo.length, r.filas.length + 1);
  assert.equal(r.socNodo[0], 95);
  assert.ok(Math.abs(r.kmNodo.at(-1) - 200) < 1e-9);
  // bajada larga empezando al 100 %: la regeneración nunca pasa del tope de bateria_util
  const b = corre({ km: 20, dh: -1000, soc0: 100 });
  assert.ok(Math.max(...b.socNodo) <= 100 + 1e-12);
});

test("lluvia y déficit", () => {
  const seco = corre({ km: 100, lluvia: 0 });
  const mojado = corre({ km: 100, lluvia: 1 });
  assert.ok(mojado.kwh > seco.kwh);
  const r = corre({ km: 600, soc0: 95 });       // no llega: la batería pasa a negativo, sin recortar
  assert.ok(r.socFin < 0);
  assert.ok(cruceSoc(r, 0) !== null && cruceSoc(r, 20) < cruceSoc(r, 0));
  assert.equal(cruceSoc(corre({ km: 10 }), 20), null);
});

test("factorConsumo 1,2 da un 20 % más de energía (llano) y escala el reparto", () => {
  const base = corre({ km: 100, T: 5 });
  const mas = corre({ km: 100, T: 5, factorConsumo: 1.2 });
  assert.ok(Math.abs(mas.kwh / base.kwh - 1.2) < 1e-12);
  for (const k of Object.keys(base.desglose)) {
    assert.ok(Math.abs(mas.desglose[k] - base.desglose[k] * 1.2) < 1e-12, k);
  }
  assert.ok(Math.abs(mas.tCondH - base.tCondH) < 1e-15);
  // con 1 la salida es idéntica a no pasar factor
  assert.deepEqual(corre({ km: 30 }).socNodo, corre({ km: 30, factorConsumo: 1 }).socNodo);
});

test("velocidadTramo: v manda; crucero con tope por clase y límite", () => {
  const base = { vLimite: null, vEstimada: null };
  assert.equal(velocidadTramo({ ...base, clase: "autopista", v: 77 }, 120), 77);
  assert.equal(velocidadTramo({ ...base, clase: "autopista" }, 130), 120);       // límite de fábrica
  assert.equal(velocidadTramo({ ...base, clase: "autopista", vLimite: 100 }, 120), 100);
  assert.equal(velocidadTramo({ ...base, clase: "autopista", vLimite: 120 }, 110), 110);
  assert.equal(velocidadTramo({ ...base, clase: "nacional" }, 120), 90);
  assert.equal(velocidadTramo({ ...base, clase: "nacional", vLimite: 70 }, 120), 70);
  assert.equal(velocidadTramo({ ...base, clase: "urbana" }, 120), 50);
  assert.equal(velocidadTramo({ ...base, clase: "urbana", vLimite: 30, vEstimada: 40 }, 120), 30);
  assert.equal(velocidadTramo({ ...base, clase: "urbana", vEstimada: 22 }, 120), 22);
  assert.equal(velocidadTramo({ ...base, clase: "urbana", vEstimada: 6 }, 120), 15);   // suelo de 15 km/h
});

test("tramosSinteticos: troceo de 250 m con redondeo al par y altitud continua", () => {
  const t = tramosSinteticos(1.125, { dhTotal: 9 });     // 4,5 tramos → redondeo al par = 4
  assert.equal(t.length, 4);
  assert.ok(Math.abs(t.reduce((s, x) => s + x.L, 0) - 1125) < 1e-9);
  assert.equal(redondeo(2.5), 2);
  assert.equal(redondeo(3.5), 4);
  assert.equal(redondeo(0.5), 0);
  assert.equal(redondeo(-2.5), -2);
  assert.equal(redondeo(1.2345, 2), 1.23);
});

test("densidadAire baja con la altitud y el calor", () => {
  assert.ok(Math.abs(densidadAire(0, 15) - 1.225) < 0.001);
  assert.ok(densidadAire(1000, 15) < densidadAire(0, 15));
  assert.ok(densidadAire(0, 30) < densidadAire(0, 0));
});

test("el vehiculo.json de la app lleva masa_maxima y peso_ocupante", () => {
  assert.equal(P.masa_vacio, 1965);
  assert.equal(P.carga_defecto, 50);
  assert.equal(P.masa_maxima, 2520);
  assert.equal(P.peso_ocupante, 75);
});

test("factorConsumo no multiplica la recuperación en bajada (usuario, 27-nov)", () => {
  const base = corre({ km: 20, dh: -800, T: 20, soc0: 50 });
  const mas = corre({ km: 20, dh: -800, T: 20, soc0: 50, factorConsumo: 1.2 });
  assert.ok(base.regenKwh > 0);
  assert.ok(Math.abs(mas.regenKwh - base.regenKwh) < 1e-12);
  assert.ok(mas.kwh > base.kwh);
});

// ---- tiempo acumulado por nodo (tNodo) y tiempo «lento» (tCondLentoH): solo tiempo, la energía no cambia
// 100 km de autovía a 100 km/h (crucero 100; el límite sin dato es 120): 400 tramos de 250 m, 1 h exacta de conducción
function simula100({ vEstimada = 200, mitad, v, crucero = 100 } = {}) {
  let tramos = tramosSinteticos(100, { vEstimada, v });
  if (mitad !== undefined) tramos = tramos.map((t, i) => (i < tramos.length / 2 ? { ...t, vEstimada: mitad } : t));
  return { tramos, r: simular({ tramos, P, crucero, meteo: meteoFija({ T: 15 }), salidaMs: SAL, soc0: 100, masaKg: MASA }) };
}

test("tNodo: n+1 valores acumulados en segundos, el primero 0 y el último igual a tCondH", () => {
  const { tramos, r } = simula100();
  assert.equal(r.tNodo.length, tramos.length + 1);
  assert.equal(r.tNodo.length, r.socNodo.length);
  assert.equal(r.tNodo[0], 0);
  for (let i = 1; i < r.tNodo.length; i++) assert.ok(r.tNodo[i] > r.tNodo[i - 1], `tNodo[${i}] no crece`);
  assert.equal(r.tNodo.at(-1), r.tCondH * 3600);
  assert.ok(Math.abs(r.tNodo.at(-1) - 3600) < 1e-6, "100 km a 100 km/h son 3.600 s");
  assert.ok(Math.abs(r.tNodo[200] - 1800) < 1e-6, "a mitad de ruta, 1.800 s");
  assert.equal(r.llegadaMs, SAL + r.tNodo.at(-1) * 1000);
});

test("tCondLentoH: igual a tCondH si ningún tramo tiene vEstimada por debajo de la velocidad usada (o no la tiene)", () => {
  for (const vEstimada of [200, 100, null]) {
    const { r } = simula100({ vEstimada });
    assert.equal(r.tCondLentoH, r.tCondH, `vEstimada ${vEstimada}`);
  }
  const sin = simular({ tramos: tramosSinteticos(100).map(({ vEstimada, ...t }) => t), P, crucero: 100, meteo: meteoFija({ T: 15 }), salidaMs: SAL, soc0: 100, masaKg: MASA });
  assert.equal(sin.tCondLentoH, sin.tCondH);
  const cero = simula100({ vEstimada: 0 }).r; // 0 no es una velocidad: se ignora
  assert.equal(cero.tCondLentoH, cero.tCondH);
});

test("tCondLentoH: con la mitad de la ruta a vEstimada 80 (el resto a 100 km/h) suma 7,5 min a la hora de conducción", () => {
  const { r } = simula100({ mitad: 80 });
  // 50 km a 80 km/h + 50 km a 100 km/h = 0,625 + 0,5 h; a la velocidad elegida, 1 h
  assert.ok(Math.abs(r.tCondH - 1) < 1e-9);
  assert.ok(Math.abs(r.tCondLentoH - 1.125) < 1e-9, `${r.tCondLentoH}`);
  assert.ok(Math.abs((r.tCondLentoH - r.tCondH) * 60 - 7.5) < 1e-6);
  // la velocidad media sigue calculada con el tiempo de hoy
  assert.ok(Math.abs(r.velMedia - 100) < 1e-6);
});

test("la vEstimada más baja en autovía y carretera no cambia la energía, la batería ni la velocidad de ningún tramo (solo el tiempo lento)", () => {
  const a = simula100({ vEstimada: 200 }).r;
  const b = simula100({ mitad: 60 }).r;
  assert.deepEqual(b.socNodo, a.socNodo);
  assert.deepEqual(b.tNodo, a.tNodo);
  assert.equal(b.kwh, a.kwh);
  assert.equal(b.kwh100, a.kwh100);
  assert.deepEqual(b.filas, a.filas);
  assert.equal(b.tCondH, a.tCondH);
  assert.ok(b.tCondLentoH > a.tCondLentoH);
  // en una carretera nacional pasa lo mismo
  const nac = (vEstimada) => simular({ tramos: tramosSinteticos(50, { clase: "nacional", vEstimada }), P, crucero: 80, meteo: meteoFija({ T: 15 }), salidaMs: SAL, soc0: 100, masaKg: MASA });
  assert.deepEqual(nac(40).socNodo, nac(200).socNodo);
  assert.ok(nac(40).tCondLentoH > nac(200).tCondLentoH);
});

test("con la velocidad de un tramo forzada (`tr.v`, casos de paridad) el tiempo lento es el de hoy aunque haya vEstimada más baja", () => {
  const { r } = simula100({ vEstimada: 30, v: 100 });
  assert.equal(r.tCondLentoH, r.tCondH);
});
