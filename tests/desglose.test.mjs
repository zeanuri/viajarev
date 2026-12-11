// Pruebas de «¿por qué gasta más que la referencia?» (js/desglose.js, los textos de vista.js y su paso por calcularViaje). Sin red.
//   node --test tests/desglose.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parametros, masa, simular, meteoFija, tramosSinteticos, consumoLlano } from "../js/motor.js";
import { desgloseConsumo, enterosDelDesglose, porcentajesMeteo, TERMINOS } from "../js/desglose.js";
import { textosDesglose, textosTrayecto, NB } from "../js/vista.js";
import { calcularViaje } from "../js/calculo.js";
import { factorDeReferencia, consumoRefMotor } from "../js/coche.js";
import { instanteMadrid } from "../js/meteo.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const VEL = { relativa: 100, maxima: null };
const sn = (s) => s.replaceAll(NB, " ");
const cerca = (a, b, tol, que = "") => assert.ok(Math.abs(a - b) <= tol, `${que}: ${a} frente a ${b} (tolerancia ${tol})`);

const CASO = JSON.parse(readFileSync(join(aqui, "casos", "ruta_bilbao_burgos.json"), "utf8"));
// La meteo variable por tramo del caso grabado (la ruta real Bilbao-Burgos): devuelve la del tramo que contiene el km
const meteoDelCaso = {
  en(km) {
    let lo = 0, hi = CASO.tramos.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (CASO.tramos[mid].km0 <= km) lo = mid; else hi = mid - 1; }
    return CASO.w[lo];
  },
};

// Lo que calcula el viaje para un trayecto (el central, tal cual lo hace veredicto.js)
const central = (a) => simular({ tramos: a.tramos, P, velocidad: { ...a.velocidad, despacioPct: 0 }, meteo: a.meteo, salidaMs: a.salidaMs, soc0: a.soc0, masaKg: a.masaKg, factorConsumo: a.factorConsumo ?? 1 });

const llano = (meteo, extra = {}) => ({ tramos: tramosSinteticos(100, { v: 110 }), P, velocidad: VEL, meteo, salidaMs: SAL, soc0: 100, masaKg: masa(P), factorConsumo: 1, ...extra });

// Ruta sintética con las tres clases de vía, desniveles de los dos signos y rumbos distintos
function variada() {
  const trozos = [["autopista", 20, 120], ["nacional", 20, 90], ["urbana", 5, 50], ["autopista", 10, 100], ["nacional", 8, null], ["autopista", 6, null], ["nacional", 4, 40], ["urbana", 3, null]];
  const out = [];
  let km0 = 0;
  trozos.forEach(([clase, km, lim], k) => {
    for (const t of tramosSinteticos(km, { clase, alt0: 300 + 40 * k, dhTotal: (k % 2 ? 1 : -1) * 60, rumbo: 45 * k })) out.push({ ...t, km0: km0 + t.km0, vLimite: lim, vEstimada: 30 + (out.length % 9) * 8 });
    km0 += km;
  });
  return out;
}

/** Los enteros con signo de un texto («+18», «−6») y los dos números de «gasta N Wh/km y no M». */
const firmados = (txt) => [...sn(txt).matchAll(/ ([+−]\d+)(?=[,.])/g)].map((m) => Number(m[1].replace("−", "-")));
const gastaYNo = (txt) => { const m = /gasta (\d+) Wh\/km y no (\d+):/.exec(sn(txt)); return [Number(m[1]), Number(m[2])]; };

// ---------------------------------------------------------------------------------------------- E6 = el resultado central

test("E6 es el consumo central: ruta real grabada Bilbao-Burgos (meteo variable, 1 ocupante), con margen de 0,1 Wh/km", () => {
  const a = { tramos: CASO.tramos, P, velocidad: VEL, meteo: meteoDelCaso, salidaMs: Date.parse(CASO.salida), soc0: CASO.soc0, masaKg: CASO.masaKg, factorConsumo: 1 };
  const d = desgloseConsumo(a);
  cerca(d.E[6], central(a).kwh100 * 10, 0.1, "E6 frente al resultado central");
  cerca(d.total, d.E[6], 0, "total = E6");
  assert.equal(d.referencia, consumoRefMotor(P));
  // los términos suman la diferencia
  cerca(Object.values(d.terminos).reduce((s, x) => s + x, 0), d.total - d.referencia, 1e-9);
  // esta ruta es fría (2-8 °C), con viento y con subidas: todos los términos pesan
  assert.equal(d.etiquetaTemperatura, "frío");
  for (const k of ["velocidad", "desnivel", "temperatura", "viento"]) assert.ok(d.terminos[k] > 1, `${k}: ${d.terminos[k]}`);
  assert.ok(d.terminos.ocupantes > 0.5 && d.terminos.ocupantes < 5, "un ocupante más pesa poco, pero pesa");
  // el texto: enteros que suman exactamente el total enseñado
  const x = textosDesglose(d);
  const [gasta, ref] = gastaYNo(x.porQue);
  assert.equal(ref, 180);
  assert.equal(gasta, Math.round(d.total));
  assert.equal(firmados(x.porQue).reduce((s, n) => s + n, 0), gasta - ref);
  assert.match(sn(x.meteorologia), /^Meteorología: \+\d+ % \(frío \+\d+, viento \+\d+(, lluvia \+\d+)?\)\.$/);
});

test("E6 es el consumo central en rutas sintéticas (varias combinaciones de meteo, masa, velocidad y factor)", () => {
  const meteos = [
    meteoFija({ T: 8, v: 15, d: 70, p: 0 }), meteoFija({ T: -4, v: 30, d: 250, p: 2 }), meteoFija({ T: 33, v: 5, d: 10, p: 0.4 }), meteoFija({ T: 23 }),
  ];
  for (const meteo of meteos) {
    for (const [velocidad, masaKg, factorConsumo] of [[VEL, 2015, 1], [{ relativa: 90, maxima: 110 }, 2140, 1.17], [{ relativa: 120, maxima: null }, 2300, 0.88]]) {
      const a = { tramos: variada(), P, velocidad, meteo, salidaMs: SAL, soc0: 80, masaKg, factorConsumo };
      const d = desgloseConsumo(a);
      cerca(d.E[6], central(a).kwh100 * 10, 0.1, JSON.stringify([meteo.en(0, 0), velocidad, masaKg, factorConsumo]));
      cerca(Object.values(d.terminos).reduce((s, x) => s + x, 0), d.total - d.referencia, 1e-9);
      assert.equal(d.referencia, consumoRefMotor(P) * factorConsumo);
    }
  }
});

// ---------------------------------------------------------------------------------------------- casos sintéticos con respuesta conocida

test("llano a 110 km/h, 23 °C, sin viento ni lluvia y peso por defecto: todos los términos ~0, total 180 y «sin efecto apreciable»", () => {
  const d = desgloseConsumo(llano(meteoFija({ T: 23 })));
  cerca(d.total, 180, 0.01);
  for (const k of Object.keys(d.terminos)) cerca(d.terminos[k], 0, 0.01, k);
  const x = textosDesglose(d);
  assert.equal(x.meteorologia, "Meteorología: sin efecto apreciable.");
  assert.equal(x.porQue, null, "gasta lo mismo que la referencia: nada que explicar");
  assert.equal(d.etiquetaTemperatura, "temperatura");
});

test("a 0 °C solo cambia el frío: ≈ +35 Wh/km (el motor da 215 a 110 km/h)", () => {
  const d = desgloseConsumo(llano(meteoFija({ T: 0 })));
  cerca(d.total, consumoLlano(P, 110, 0) * 10, 0.01);
  cerca(d.total, 215, 0.5);
  cerca(d.terminos.temperatura, 35, 0.5);
  for (const k of ["velocidad", "ocupantes", "desnivel", "viento", "lluvia"]) cerca(d.terminos[k], 0, 0.01, k);
  assert.equal(d.etiquetaTemperatura, "frío");
  const x = textosDesglose(d);
  assert.equal(sn(x.porQue), "Por qué gasta 215 Wh/km y no 180: frío +35.");
  assert.match(sn(x.meteorologia), /^Meteorología: \+19 % \(frío \+19\)\.$/);
});

test("viento de cara de 20 km/h a 23 °C: solo cambia el viento, ≈ +34 Wh/km; de cola, negativo y con el signo «−» en el texto", () => {
  const cara = desgloseConsumo(llano(meteoFija({ T: 23, v: 20, d: 0 })));
  cerca(cara.terminos.viento, 34, 0.5);
  cerca(cara.total, consumoLlano(P, 110, 23, { vientoKmh: 20, desde: 0 }) * 10, 0.01);
  for (const k of ["velocidad", "ocupantes", "desnivel", "temperatura", "lluvia"]) cerca(cara.terminos[k], 0, 0.01, k);
  assert.equal(sn(textosDesglose(cara).porQue), "Por qué gasta 214 Wh/km y no 180: viento +34.");

  const cola = desgloseConsumo(llano(meteoFija({ T: 23, v: 20, d: 180 })));
  assert.ok(cola.terminos.viento < -25, `${cola.terminos.viento}`);
  const x = textosDesglose(cola);
  assert.match(x.porQue, /Por qué gasta 1\d\d.Wh\/km y no 180: viento −\d+\.$/);
  assert.match(x.meteorologia, /^Meteorología: −\d+.% \(viento −\d+\)\.$/);
  assert.ok(!/-\d/.test(x.porQue + x.meteorologia), "el menos es el tipográfico, no el guion");
});

test("lluvia sola: un término propio; calor: la etiqueta cambia a «calor»", () => {
  const ll = desgloseConsumo(llano(meteoFija({ T: 23, p: 2 })));
  assert.ok(ll.terminos.lluvia > 5);
  for (const k of ["velocidad", "ocupantes", "desnivel", "temperatura", "viento"]) cerca(ll.terminos[k], 0, 0.01, k);
  assert.match(sn(textosDesglose(ll).porQue), /: lluvia \+\d+\.$/);
  const calor = desgloseConsumo(llano(meteoFija({ T: 32 })));
  assert.equal(calor.etiquetaTemperatura, "calor");
  assert.ok(calor.terminos.temperatura < 0 && calor.terminos.temperatura > -2, "con calor suave el aire menos denso ahorra más de lo que gasta el aire acondicionado");
  assert.match(sn(textosDesglose(calor).porQue), /: calor −1\.$/);
});

test("peso, desnivel y velocidad: cada uno entra en su término y en su orden", () => {
  const meteo = meteoFija({ T: 23 });
  const pesado = desgloseConsumo(llano(meteo, { masaKg: masa(P, 3, 200) }));
  assert.ok(pesado.terminos.ocupantes > 3);
  for (const k of ["velocidad", "desnivel", "temperatura", "viento", "lluvia"]) cerca(pesado.terminos[k], 0, 0.01, k);
  assert.match(sn(textosDesglose(pesado).porQue), /: ocupantes y equipaje \+\d+\.$/);

  const sube = desgloseConsumo(llano(meteo, { tramos: tramosSinteticos(100, { v: 110, dhTotal: 800 }) }));
  assert.ok(sube.terminos.desnivel > 20);
  for (const k of ["velocidad", "ocupantes", "temperatura", "viento", "lluvia"]) cerca(sube.terminos[k], 0, 0.01, k);
  assert.match(sn(textosDesglose(sube).porQue), /: desnivel y altitud \+\d+\.$/);

  const lento = desgloseConsumo(llano(meteo, { tramos: tramosSinteticos(100, { v: 90 }) }));
  assert.ok(lento.terminos.velocidad < -20);
  assert.match(sn(textosDesglose(lento).porQue), /^Por qué gasta 1[0-5]\d Wh\/km y no 180: velocidad y tipo de vía −\d+\.$/);
});

test("la altitud pesa por sí sola aunque la ruta sea llana (aire menos denso), dentro de «desnivel y altitud»", () => {
  const alto = desgloseConsumo(llano(meteoFija({ T: 23 }), { tramos: tramosSinteticos(100, { v: 110, alt0: 1500 }) }));
  assert.ok(alto.terminos.desnivel < -3, `${alto.terminos.desnivel}`);
  for (const k of ["velocidad", "ocupantes", "temperatura", "viento", "lluvia"]) cerca(alto.terminos[k], 0, 0.01, k);
});

// ---------------------------------------------------------------------------------------------- enteros que suman

test("los enteros enseñados suman exactamente el total enseñado menos la referencia (muchos casos, sobre todo con restos de redondeo)", () => {
  let casos = 0;
  for (const T of [-5, 2, 9, 14, 21, 27, 35]) {
    for (const v of [0, 7, 19, 33]) {
      for (const d of [0, 100, 180, 290]) {
        for (const p of [0, 0.6]) {
          for (const factorConsumo of [1, 211 / 180, 0.93]) {
            const a = { tramos: variada(), P, velocidad: VEL, meteo: meteoFija({ T, v, d, p }), salidaMs: SAL, soc0: 90, masaKg: masa(P, 2, 120), factorConsumo };
            const x = textosDesglose(desgloseConsumo(a));
            const e = enterosDelDesglose(desgloseConsumo(a));
            assert.equal(Object.values(e.terminos).reduce((s, n) => s + n, 0), e.total - e.referencia);
            if (x.porQue) {
              const [gasta, ref] = /gasta/.test(x.porQue) && /y no/.test(x.porQue) ? gastaYNo(x.porQue) : [e.total, e.referencia];
              assert.equal(gasta, e.total);
              assert.equal(ref, e.referencia);
              assert.equal(firmados(x.porQue).reduce((s, n) => s + n, 0), gasta - ref, x.porQue);
            } else assert.equal(e.total, e.referencia);
            casos++;
          }
        }
      }
    }
  }
  assert.ok(casos > 500);
});

test("el resto del redondeo va al término más grande", () => {
  // 0,4 + 0,4 + 10,4 → redondeados 0 + 0 + 10 = 10, pero 11,2 − 0 → total 11: sobra 1, para el de 10,4
  const d = { referencia: 180, total: 191.2, terminos: { velocidad: 0.4, ocupantes: 0.4, desnivel: 10.4, temperatura: 0, viento: 0, lluvia: 0 }, meteo: { base: 180, total: 0 } };
  assert.deepEqual(enterosDelDesglose(d), { referencia: 180, total: 191, terminos: { velocidad: 0, ocupantes: 0, desnivel: 11, temperatura: 0, viento: 0, lluvia: 0 } });
  // y con signos mezclados
  const e = enterosDelDesglose({ referencia: 180, total: 180, terminos: { velocidad: 9.6, ocupantes: 0, desnivel: 0, temperatura: 0, viento: -9.6, lluvia: 0 }, meteo: { base: 180, total: -9.6 } });
  assert.equal(Object.values(e.terminos).reduce((s, n) => s + n, 0), 0);
});

test("si gasta lo mismo que la referencia pero unas cosas compensan a otras, el texto lo dice; sin términos, no hay línea", () => {
  const d = { referencia: 180, total: 180, etiquetaTemperatura: "frío", terminos: { velocidad: 0, ocupantes: 0, desnivel: 20, temperatura: 0, viento: -20, lluvia: 0 }, meteo: { base: 200, total: -20 } };
  assert.equal(sn(textosDesglose(d).porQue), "Gasta 180 Wh/km, igual que la referencia, porque unas cosas compensan a otras: desnivel y altitud +20, viento −20.");
  assert.equal(textosDesglose(null).porQue, null);
  assert.equal(textosDesglose(null).meteorologia, null);
});

test("la meteorología: % sobre lo que se gastaría con buen tiempo, términos a 0 omitidos, y «sin efecto apreciable»", () => {
  const d = (t, v, l, base = 200) => ({ referencia: 180, total: base + t + v + l, etiquetaTemperatura: "frío", terminos: { velocidad: 20, ocupantes: 0, desnivel: 0, temperatura: t, viento: v, lluvia: l }, meteo: { base, total: t + v + l } });
  assert.equal(sn(textosDesglose(d(18, 8, 2)).meteorologia), "Meteorología: +14 % (frío +9, viento +4, lluvia +1).");
  assert.equal(sn(textosDesglose(d(0, -6, 0)).meteorologia), "Meteorología: −3 % (viento −3).");
  assert.equal(sn(textosDesglose(d(0.4, 0.3, 0)).meteorologia), "Meteorología: sin efecto apreciable.");
  assert.deepEqual(porcentajesMeteo(d(18, 8, 2)), { total: 14, temperatura: 9, viento: 4, lluvia: 1 });
  // el total no es la suma de los redondeados: se redondea aparte
  assert.equal(porcentajesMeteo(d(2, 2, 2)).total, 3);
  // las partes que se muestran suman el total que se muestra
  for (const [t, v, l] of [[2, 2, 2], [18, 8, 2], [25, -3, 1], [1, 1, 1]]) { const q = porcentajesMeteo(d(t, v, l)); assert.equal(q.temperatura + q.viento + q.lluvia, q.total, String([t, v, l])); }
});

// ---------------------------------------------------------------------------------------------- consumo de referencia de la ficha

test("una ficha con consumo de referencia 211: E0 = 211 y todos los términos escalan con el factor", () => {
  const f = factorDeReferencia(211, P);
  const meteo = meteoFija({ T: 0, v: 12, d: 20, p: 1 });
  const uno = desgloseConsumo({ ...llano(meteo), tramos: variada() });
  const dos = desgloseConsumo({ ...llano(meteo), tramos: variada(), factorConsumo: f });
  cerca(dos.E[0], 211, 1e-9);
  assert.equal(dos.referencia, dos.E[0]);
  // sin regeneración el factor lo multiplica todo; con bajadas la regeneración no se multiplica, así que se comprueba en un llano y no en la ruta variada
  const l1 = desgloseConsumo(llano(meteo));
  const l2 = desgloseConsumo(llano(meteo, { factorConsumo: f }));
  for (const k of Object.keys(l1.terminos)) cerca(l2.terminos[k], l1.terminos[k] * f, 1e-9, k);
  for (let i = 0; i < 7; i++) cerca(l2.E[i], l1.E[i] * f, 1e-9, `E${i}`);
  // y con la ruta variada E6 sigue siendo el central de esa ficha
  cerca(dos.E[6], central({ tramos: variada(), P, velocidad: VEL, meteo, salidaMs: SAL, soc0: 100, masaKg: masa(P), factorConsumo: f }).kwh100 * 10, 0.1);
  assert.ok(uno.E[0] === 180);
  // el llano neutro con esa ficha: total 211, sin términos
  const neutro = desgloseConsumo(llano(meteoFija({ T: 23 }), { factorConsumo: f }));
  cerca(neutro.total, 211, 1e-3);
  assert.equal(textosDesglose(neutro).porQue, null);
  assert.equal(sn(textosDesglose(l2).porQue.split(":")[0]), `Por qué gasta ${Math.round(l2.total)} Wh/km y no 211`);
});

// ---------------------------------------------------------------------------------------------- el viaje entero y la tarjeta

const AHORA = Date.UTC(2026, 10, 27, 12, 0);
const A = { lat: 43.2627, lon: -2.9349, nombre: "Origen A" };
const B = { lat: 42.3407, lon: -3.7048, nombre: "Destino B" };

function falsas(meteoDe) {
  let n = 0;
  return {
    P, ahoraMs: AHORA,
    obtenerTrayecto: async () => {
      n++;
      const km = 120;
      return { tramos: tramosSinteticos(km, { clase: "autopista", alt0: 200, dhTotal: n === 1 ? 300 : -300, vEstimada: 110, rumbo: n === 1 ? 20 : 200 }), km, puntos: [[A.lat, A.lon], [B.lat, B.lon]], avisos: [] };
    },
    obtenerMeteo: async () => meteoDe(),
  };
}

test("calcularViaje: cada trayecto lleva su desglose, con E6 = el central; ida y vuelta; con ficha de consumo 211", async () => {
  for (const factorConsumo of [1, factorDeReferencia(211, P)]) {
    const entrada = { origen: A, destino: B, idaYVuelta: true, salidaMs: instanteMadrid("2026-11-28T08:00"), vueltaMs: instanteMadrid("2026-11-28T17:00"), soc0: 95, ocupantes: 1, equipajeKg: 80, minimo: 0, factorConsumo, consumoRef: Math.round(factorConsumo * 180) };
    const viaje = await calcularViaje(entrada, falsas(() => meteoFija({ T: 4, v: 18, d: 45, p: 0.5 })));
    assert.equal(viaje.trayectos.length, 2);
    for (const t of viaje.trayectos) {
      assert.ok(t.desglose, t.id);
      cerca(t.desglose.E[6], t.evaluacion.central.kwh100 * 10, 0.1, `${t.id} E6`);
      cerca(t.desglose.referencia, Math.round(factorConsumo * 180), 1e-9);
      const x = textosTrayecto(t, { minimo: 0 });
      assert.match(sn(x.meteorologia), /^Meteorología: \+\d+ % \(/);
      assert.match(sn(x.porQue), new RegExp(`^Por qué gasta \\d+ Wh/km y no ${Math.round(factorConsumo * 180)}: `));
    }
    // ida y vuelta tienen desniveles y rumbos distintos: el desglose no es el mismo
    assert.notEqual(viaje.trayectos[0].desglose.terminos.desnivel, viaje.trayectos[1].desglose.terminos.desnivel);
  }
});

test("textosTrayecto: sin desglose (trayectos a mano) las dos líneas son null; con él, salen en los tres veredictos", async () => {
  const entrada = { origen: A, destino: B, idaYVuelta: false, salidaMs: instanteMadrid("2026-11-28T08:00"), soc0: 95, minimo: 0 };
  for (const [soc0, km] of [[95, 60], [95, 120], [30, 400]]) {
    const deps = falsas(() => meteoFija({ T: 6, v: 10, d: 90 }));
    deps.obtenerTrayecto = async () => ({ tramos: tramosSinteticos(km, { clase: "autopista", vEstimada: 110 }), km, puntos: [[A.lat, A.lon], [B.lat, B.lon]], avisos: [] });
    const viaje = await calcularViaje({ ...entrada, soc0 }, deps);
    const t = viaje.trayectos[0];
    const x = textosTrayecto(t, { minimo: 0 });
    assert.ok(x.meteorologia && x.porQue, t.evaluacion.veredicto);
    const { desglose, ...sin } = t;
    const y = textosTrayecto(sin, { minimo: 0 });
    assert.equal(y.meteorologia, null);
    assert.equal(y.porQue, null);
    assert.equal(y.principal, x.principal);
  }
});

test("el desglose no cambia el resultado: las demás cifras de calcularViaje son las de siempre", async () => {
  const entrada = { origen: A, destino: B, idaYVuelta: false, salidaMs: instanteMadrid("2026-11-28T08:00"), soc0: 90, minimo: 0 };
  const viaje = await calcularViaje(entrada, falsas(() => meteoFija({ T: 6, v: 10, d: 90 })));
  const t = viaje.trayectos[0];
  const aparte = central({ tramos: t.tramos, P, velocidad: VEL, meteo: meteoFija({ T: 6, v: 10, d: 90 }), salidaMs: t.salidaMs, soc0: 90, masaKg: viaje.masaKg });
  assert.equal(t.evaluacion.central.kwh100, aparte.kwh100);
  assert.deepEqual(TERMINOS.map((x) => x.clave), ["velocidad", "ocupantes", "desnivel", "temperatura", "viento", "lluvia"]);
});

test("el tiempo extra de la meteo no ensucia los avisos: el desglose no añade avisos de meteo repetidos", async () => {
  const deps = falsas(() => {
    const avisos = [];
    const meteo = { fuente: "prevision", orientativo: false, avisos, en() { if (!avisos.includes("aviso único")) avisos.push("aviso único"); return { T: 10, v: 0, d: 0, p: 0 }; } };
    return meteo;
  });
  const viaje = await calcularViaje({ origen: A, destino: B, idaYVuelta: false, salidaMs: instanteMadrid("2026-11-28T08:00"), soc0: 90, minimo: 0 }, deps);
  assert.deepEqual(viaje.trayectos[0].avisos, ["aviso único"]);
});
