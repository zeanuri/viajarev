// Pruebas de los escenarios de un trayecto sin paradas (`simularEscenarios`) y de «¿llega?» (`falta` / `llega`):
// llegar = socFin ≥ minimo y socMin ≥ margen en todo el trayecto. Rutas sintéticas, sin red. Se ejecutan con  node --test tests/
// El veredicto antiguo (tres etiquetas, hueco, salirCon, palancas) ya no existe: el plan lo cubre plan02_motor.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parametros, masa, simular, tramosSinteticos, meteoFija } from "../js/motor.js";
import { falta, llega, simularEscenarios } from "../js/veredicto.js";
import { ADVERSO, MARGEN_DEFECTO } from "../js/contrato.js";

const P = parametros(JSON.parse(readFileSync(new URL("../datos/vehiculo.json", import.meta.url), "utf8")));
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const T0 = tramosSinteticos(150, { dhTotal: 120, rumbo: 90, clase: "autopista" });     // 150 km, +120 m
const meteo = meteoFija({ T: 8, v: 12, d: 70, p: 0 });
const VEL = { relativa: 100, maxima: 120 };

const base = (extra = {}) => ({ tramos: T0, P, velocidad: VEL, meteo, salidaMs: SAL, soc0: 100, masaKg: masa(P), ...extra });
const sim = (a, soc0, esc = {}) =>
  simular({ tramos: a.tramos, P: a.P, velocidad: a.velocidad, meteo: a.meteo, salidaMs: a.salidaMs, soc0, masaKg: a.masaKg, factorConsumo: a.factorConsumo ?? 1, ...esc });
const ADV = { dT: ADVERSO.dT, dVientoKmh: ADVERSO.dVientoKmh };

// % de batería que gasta cada escenario saliendo con 100 (sin tope de regeneración al principio en estas rutas)
const gasto = (a) => { const e = simularEscenarios(a); return { c: 100 - e.previsto.socMin, a: 100 - e.exigente.socMin }; };

test("el escenario exigente gasta más que el previsto", () => {
  const g = gasto(base());
  assert.ok(g.a > g.c && g.c > 0, JSON.stringify(g));
});

test("previsto y exigente son los simular() con y sin ADVERSO", () => {
  const a = base({ soc0: 70 });
  const r = simularEscenarios(a);
  assert.deepEqual(r.previsto.socNodo, sim(a, 70).socNodo);
  assert.deepEqual(r.exigente.socNodo, sim(a, 70, ADV).socNodo);
  assert.equal(r.previsto.socFin, sim(a, 70).socFin);
  assert.equal(r.exigente.socMin, sim(a, 70, ADV).socMin);
});

test("soc0Exigente: el exigente puede salir con otra batería que el previsto (la vuelta encadena cada escenario con el suyo)", () => {
  const a = base({ soc0: 80, soc0Exigente: 60 });
  const r = simularEscenarios(a);
  assert.equal(r.previsto.socNodo[0], 80);
  assert.equal(r.exigente.socNodo[0], 60);
  assert.deepEqual(r.exigente.socNodo, sim(a, 60, ADV).socNodo);
  // sin soc0Exigente, los dos salen con soc0
  const b = simularEscenarios(base({ soc0: 80 }));
  assert.equal(b.previsto.socNodo[0], 80);
  assert.equal(b.exigente.socNodo[0], 80);
});

test("falta: lo que hay que añadir a la salida para cumplir las dos condiciones (socFin ≥ minimo y socMin ≥ margen)", () => {
  assert.equal(falta({ socMin: 30, socFin: 40 }), 0);
  assert.equal(falta({ socMin: 30, socFin: 40 }, 20), 0);
  assert.equal(falta({ socMin: 30, socFin: 40 }, 55), 15);              // falta para el mínimo al llegar
  assert.equal(falta({ socMin: 4, socFin: 40 }), MARGEN_DEFECTO - 4);   // falta para el margen en ruta (por defecto, el margen por defecto)
  assert.equal(falta({ socMin: 4, socFin: 40 }, 0, 15), 11);            // con otro margen
  assert.equal(falta({ socMin: 4, socFin: 8 }, 20), 12);                // gana la mayor de las dos faltas
  assert.equal(falta({ socMin: 4, socFin: 8 }, 20, 20), 16);
});

test("llega: las dos condiciones, con tolerancia de coma flotante", () => {
  assert.equal(llega({ socMin: 10, socFin: 10 }), true);                 // justo en el margen
  assert.equal(llega({ socMin: 10 - 1e-12, socFin: 10 }), true);        // dentro de la tolerancia
  assert.equal(llega({ socMin: 9.9, socFin: 50 }), false);
  assert.equal(llega({ socMin: 12, socFin: 12 }, 15), false);           // llega con 12 y se exigen 15
  assert.equal(llega({ socMin: 12, socFin: 15 }, 15), true);
  assert.equal(llega({ socMin: 12, socFin: 50 }, 0, 15), false);        // bajo el margen de 15 %
  assert.equal(llega({ socMin: 15, socFin: 50 }, 0, 15), true);
});

test("falta/llega sobre simulaciones: sale con lo justo y llega; con menos, no", () => {
  const a = base({ soc0: 60 });
  for (const [esc, clave] of [[{}, "previsto"], [ADV, "exigente"]]) {
    for (const minimo of [0, 15, 40]) {
      const r = simularEscenarios(a)[clave];
      const f = falta(r, minimo);
      // la fórmula soc0 + falta cumple las dos condiciones mientras el tope de bateria_util no actúe
      const x = sim(a, 60 + f, esc);
      assert.ok(llega(x, minimo), `${clave} ${minimo}`);
      if (f > 0) assert.ok(!llega(sim(a, 60 + f - 0.01, esc), minimo), `${clave} ${minimo} con algo menos`);
    }
  }
});

test("los dos lados de la frontera según la batería de salida: llega en el exigente, solo en el previsto, o en ninguno", () => {
  const g = gasto(base());
  const llegan = (soc0, minimo = 0) => { const e = simularEscenarios(base({ soc0 })); return [llega(e.previsto, minimo), llega(e.exigente, minimo)]; };
  assert.deepEqual(llegan(g.a + MARGEN_DEFECTO + 5), [true, true]);
  assert.deepEqual(llegan(MARGEN_DEFECTO + (g.a + g.c) / 2), [true, false]);
  assert.deepEqual(llegan(MARGEN_DEFECTO + g.c - 8), [false, false]);
  // un mínimo al llegar desplaza la frontera: con mucha batería llegan los dos, pero no con una reserva de 99 %
  const soc0 = MARGEN_DEFECTO + g.a + 5;
  assert.deepEqual(llegan(soc0), [true, true]);
  assert.deepEqual(llegan(soc0, 99), [false, false]);
  const e = simularEscenarios(base({ soc0 }));
  assert.ok(Math.abs(falta(e.previsto, 99) - (99 - e.previsto.socFin)) < 1e-12);
});

test("se decide también por socMin: bajar del margen a mitad de camino no llega aunque se llegue con más", () => {
  // llano y después una bajada larga: la batería sube al final, pero el punto más bajo es antes
  const t = [...tramosSinteticos(60, { v: 120 }),
    ...tramosSinteticos(20, { dhTotal: -900, v: 90 }).map((x) => ({ ...x, km0: x.km0 + 60, alt: x.alt + 900 }))];
  const r0 = simularEscenarios(base({ tramos: t, soc0: 30 })).previsto;
  const r = simularEscenarios(base({ tramos: t, soc0: 30 + (9 - r0.socMin) })).previsto;   // el punto más bajo queda en 9 %, bajo el margen
  assert.ok(Math.abs(r.socMin - 9) < 1e-8);
  assert.ok(r.socFin > MARGEN_DEFECTO + 0.5, "socFin debe quedar por encima del margen para que la prueba valga");
  assert.equal(llega(r), false);
  assert.ok(Math.abs(falta(r) - (MARGEN_DEFECTO - 9)) < 1e-8);
});

test("factorConsumo 1,2: un 20 % más de energía en un trayecto llano y menos batería al final", () => {
  const llano = (extra = {}) => base({ tramos: tramosSinteticos(100, { v: 110 }), velocidad: { relativa: 100, maxima: 110 }, ...extra });
  const r1 = simularEscenarios(llano({ soc0: 80 }));
  const r2 = simularEscenarios(llano({ soc0: 80, factorConsumo: 1.2 }));
  assert.ok(Math.abs(r2.previsto.kwh / r1.previsto.kwh - 1.2) < 1e-12);
  assert.ok(Math.abs(r2.exigente.kwh / r1.exigente.kwh - 1.2) < 1e-12);
  assert.ok(r2.previsto.socMin < r1.previsto.socMin);
});

test("masa por encima de 2.520 kg lanza error", () => {
  assert.throws(() => masa(P, 8), /máxima/);
});
