// Pruebas de la regla «llegar»: al llegar socFin ≥ minimo del usuario y, en ningún punto (llegada incluida), socMin ≥ margen (10 % por defecto).
// Casos sintéticos, sin red. Se ejecutan con  node --test "tests/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parametros, masa, tramosSinteticos, meteoFija } from "../js/motor.js";
import { simularEscenarios, falta, llega } from "../js/veredicto.js";
import { MARGEN_DEFECTO, MARGENES } from "../js/contrato.js";
import { NB } from "../js/vista.js";
import { graficoSvg } from "../js/grafico.js";
import { resultadoBurgosSinParar, resultadoBarcelonaSinPlan, efectivo } from "./plan02_resultados.mjs";

const P = parametros(JSON.parse(readFileSync(new URL("../datos/vehiculo.json", import.meta.url), "utf8")));
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const sn = (s) => s.replaceAll(NB, " ");
const meteo = meteoFija({ T: 8, v: 12, d: 70, p: 0 });
const LLANO = tramosSinteticos(150, { rumbo: 90, clase: "autopista" });
// llano y después una bajada larga: el punto más bajo está a mitad de camino y la batería sube al final
const CON_BAJADA = [...tramosSinteticos(60, { v: 120 }),
  ...tramosSinteticos(20, { dhTotal: -900, v: 90 }).map((x) => ({ ...x, km0: x.km0 + 60, alt: x.alt + 900 }))];

const base = (extra = {}) => ({ tramos: LLANO, P, velocidad: { crucero: 120 }, meteo, salidaMs: SAL, soc0: 100, masaKg: masa(P), ...extra });
/** Los dos escenarios (previsto y exigente) de los argumentos, con la batería de salida `soc0`. */
const esc = (a, soc0 = a.soc0) => simularEscenarios({ ...a, soc0 });

// soc0 con el que el escenario previsto llega con `socFin` (el llano sin regeneración: socFin = socMin al llegar)
const salirParaLlegarCon = (a, socFin) => a.soc0 + (socFin - esc(a).previsto.socFin);

test("el margen por defecto es el 10 % y es el primero de los tres que se ofrecen", () => {
  assert.equal(MARGEN_DEFECTO, 10);
  assert.deepEqual(MARGENES, [10, 15, 20]);
});

test("baja del 10 % a mitad de camino y llega con más del mínimo: no llega, y lo que falta es lo que le falta al punto más bajo", () => {
  const r0 = esc(base({ tramos: CON_BAJADA, soc0: 30 })).previsto;
  const a = base({ tramos: CON_BAJADA, soc0: 30 + (8 - r0.socMin) });   // el punto más bajo queda en 8 %
  const p = esc(a).previsto;
  assert.ok(Math.abs(p.socMin - 8) < 1e-8);
  assert.ok(p.socFin > 5 + 1, "llega con más del mínimo del usuario (5 %)");
  assert.ok(!llega(p, 5));
  assert.ok(Math.abs(falta(p, 5) - (MARGEN_DEFECTO - 8)) < 1e-8);
  assert.ok(llega(p, 5, 5), "con un margen de 5 % sí llega");
});

test("nunca baja del 10 % pero llega con menos del mínimo: no llega, y lo que falta es lo que le falta al mínimo al llegar", () => {
  const a0 = base();
  const a = { ...a0, soc0: salirParaLlegarCon(a0, 30) };    // llega con 30 %: por encima del margen, por debajo del mínimo (40 %)
  const p = esc(a).previsto;
  assert.ok(p.socMin > MARGEN_DEFECTO);
  assert.ok(Math.abs(p.socFin - 30) < 1e-8);
  assert.ok(!llega(p, 40));
  assert.ok(Math.abs(falta(p, 40) - (40 - p.socFin)) < 1e-9);
});

test("mínimo vacío: llegar al 12 % llega; al 8 % no llega y le faltan 2 puntos", () => {
  const a0 = base();
  const bien = esc(a0, salirParaLlegarCon(a0, 12)).previsto;
  assert.ok(Math.abs(bien.socFin - 12) < 1e-8);
  assert.ok(bien.socMin >= MARGEN_DEFECTO);
  assert.ok(llega(bien));
  assert.equal(falta(bien), 0);
  const mal = esc(a0, salirParaLlegarCon(a0, 8)).previsto;
  assert.ok(!llega(mal));
  assert.ok(Math.abs(falta(mal) - 2) < 1e-8);
});

test("llegar justo al 10 % llega (el punto de llegada también cuenta, con tolerancia)", () => {
  const a0 = base();
  const p = esc(a0, salirParaLlegarCon(a0, MARGEN_DEFECTO)).previsto;
  assert.ok(llega(p));
  assert.ok(falta(p) < 1e-8);
});

test("el margen que se pasa manda: con 15 y 20 % el mismo trayecto que llega al 12 % ya no llega", () => {
  const a0 = base();
  const p = esc(a0, salirParaLlegarCon(a0, 12)).previsto;
  assert.ok(llega(p, 0, 10));
  for (const margen of [15, 20]) {
    assert.ok(!llega(p, 0, margen), `margen ${margen}`);
    assert.ok(Math.abs(falta(p, 0, margen) - (margen - 12)) < 1e-8);
  }
});

test("el escenario exigente (5 °C menos y 10 km/h más de viento) llega con menos batería que el previsto", () => {
  const { previsto, exigente } = esc(base({ soc0: 60 }));
  assert.ok(exigente.socFin < previsto.socFin);
  assert.ok(exigente.socMin < previsto.socMin);
});

// ------------------------------------------------------------------------------------------------ gráfico (Resultados del Plan 02)

test("gráfico: línea «margen 10 %» a todo lo ancho; el mínimo, un segmento corto al final y sin la línea ancha", () => {
  const r = resultadoBurgosSinParar();
  const svg = graficoSvg([r], { ancho: 720, efectivo: efectivo({ minimo: 20 }) });
  const linea = (nombre) => {
    const m = new RegExp(`<line data-linea="${nombre}" x1="([\\d.]+)" y1="([\\d.]+)" x2="([\\d.]+)" y2="([\\d.]+)"`).exec(svg);
    assert.ok(m, `falta la línea ${nombre}`);
    return { x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] };
  };
  const ml = 46, pw = 720 - 46 - 12;
  const margen = linea("margen");
  assert.ok(Math.abs(margen.x1 - ml) < 0.1 && Math.abs(margen.x2 - (ml + pw)) < 0.1, "el margen va de lado a lado");
  assert.ok(sn(svg).includes("margen 10 %"));
  const minimo = linea("minimo");
  assert.ok(minimo.x2 - minimo.x1 > 0.05 * pw && minimo.x2 - minimo.x1 < 0.12 * pw, `segmento de ${minimo.x2 - minimo.x1} px`);
  assert.ok(Math.abs(minimo.x2 - (ml + pw)) < 0.1, "acaba en el borde derecho");
  assert.ok(minimo.y1 < margen.y1, "el 20 % queda por encima del 10 %");
  assert.ok(sn(svg).includes("mínimo al llegar 20 %"));
  assert.ok(!sn(svg).includes("mínimo 20 %"), "no hay etiqueta del mínimo a lo ancho");
  assert.equal((svg.match(/data-linea="minimo"/g) ?? []).length, 1);
  // sin mínimo, solo el margen
  const sin = graficoSvg([r], { ancho: 720, efectivo: efectivo({ minimo: 0 }) });
  assert.ok(sin.includes('data-linea="margen"') && !sin.includes('data-linea="minimo"'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg + sin));
});

test("gráfico de un trayecto sin plan que baja de 0 %: dibuja el margen y el mínimo y no escribe NaN", () => {
  const r = resultadoBarcelonaSinPlan();
  const svg = graficoSvg([r], { ancho: 390, efectivo: efectivo({ minimo: 20 }) });
  assert.ok(svg.includes('data-linea="margen"') && svg.includes('data-linea="minimo"'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
});
