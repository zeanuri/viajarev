// Pruebas del gráfico del plan (js/grafico.js, Plan 02) con `Resultado`s armados a mano: un trazo por tramo entre paradas, saltos verticales, eje de 0 a 100 %,
// curvas según el estado y ida y vuelta sin unir. Sin DOM: el SVG es texto.
//   node --test tests/plan02_grafico.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { graficoSvg, curvasDeResultado, rotuloParada } from "../js/grafico.js";
import {
  resultadoBarcelonaConParadas, resultadoBurgosSinParar, resultadoBurgosJusto, resultadoBurgosRecomendada, resultadoBarcelonaSinPlan, resultadoBarcelonaFalloDatos,
  resultadoBarcelonaVuelta, efectivo,
} from "./plan02_resultados.mjs";

const ANCHO = 720;
const ML = 46, MR = 12, MT = 30, MB = 46, H = 280, PW = ANCHO - ML - MR, PH = H - MT - MB; // los de graficoSvg a 720 px
/** Los <path> con un atributo data-*: [{ attrs, puntos: [[x, y]] }]. */
function paths(svg, dato) {
  return [...svg.matchAll(/<path ([^>]*)\/>/g)].map((m) => m[1]).filter((a) => a.includes(`${dato}=`)).map((a) => {
    const d = /d="([^"]+)"/.exec(a)[1];
    const puntos = [...d.matchAll(/[ML]([-\d.]+),([-\d.]+)/g)].map((p) => [Number(p[1]), Number(p[2])]);
    return { attrs: Object.fromEntries([...a.matchAll(/(data-[a-z]+)="([^"]*)"/g)].map((p) => [p[1], p[2]])), puntos };
  });
}
const yDe = (s) => MT + ((100 - s) / 100) * PH;
const xDe = (km, total) => ML + (km / total) * PW;

test("con paradas: un trazo por tramo (n + 1) y un salto vertical por parada, solo con la curva del escenario activo", () => {
  const r = resultadoBarcelonaConParadas();
  const svg = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo() });
  const tr = paths(svg, "data-tramo");
  const sa = paths(svg, "data-salto");
  assert.equal(tr.length, 3);
  assert.equal(sa.length, 2);
  assert.ok([...tr, ...sa].every((p) => p.attrs["data-serie"] === "previsto"), "solo el previsto");
  // cada salto es vertical (mismo x) y pasa por antes → llega → sale → después, en el km de la parada
  r.serie.saltos.forEach((s, k) => {
    const xs = new Set(sa[k].puntos.map((p) => p[0]));
    assert.equal(xs.size, 1);
    assert.equal([...xs][0], Math.round(xDe(s.km, r.km) * 10) / 10);
    assert.deepEqual(sa[k].puntos.map((p) => p[1]), [s.antesPct, s.llegaPct, s.salePct, s.despuesPct].map((v) => Math.round(yDe(v) * 10) / 10));
  });
  // el tramo k acaba en el km de su parada y el k + 1 empieza ahí mismo
  for (let k = 0; k < 2; k++) {
    assert.equal(tr[k].puntos.at(-1)[0], sa[k].puntos[0][0]);
    assert.equal(tr[k + 1].puntos[0][0], sa[k].puntos[0][0]);
  }
  assert.equal(tr[0].puntos[0][1], Math.round(yDe(95) * 10) / 10, "sale con 95 %");
  // eje de 0 a 100 %: ningún punto fuera del área
  for (const p of [...tr, ...sa]) for (const [px, py] of p.puntos) assert.ok(py >= MT - 0.1 && py <= MT + PH + 0.1 && px >= ML - 0.1 && px <= ML + PW + 0.1, `${px},${py}`);
  assert.match(svg, />100(\s| )%</);
  assert.match(svg, />0(\s| )%</);
  assert.ok(!/ -\d/.test(svg.replace(/d="[^"]*"/g, "")), "ningún número negativo escrito");
  for (const rotulo of ["P1", "P2"]) assert.ok(svg.includes(`data-parada="${rotulo}"`));
  assert.ok(!svg.includes('data-serie="exigente"'));
});

test("con paradas y el tiempo exigente activo, solo se dibuja la curva del exigente", () => {
  const r = resultadoBurgosRecomendada();
  const svg = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ exigente: true, margen: 15 }) });
  assert.ok(!svg.includes('data-serie="previsto"'));
  assert.equal(paths(svg, "data-tramo").length, 2);
  assert.equal(paths(svg, "data-salto").length, 1);
  assert.ok(svg.includes('stroke-dasharray="6 4"'));
});

test("sin parar y justo: las dos curvas, una sola pieza cada una y sin saltos", () => {
  for (const r of [resultadoBurgosSinParar(), resultadoBurgosJusto()]) {
    const svg = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ margen: r.margen }) });
    const tr = paths(svg, "data-tramo");
    assert.deepEqual(tr.map((t) => t.attrs["data-serie"]).sort(), ["exigente", "previsto"], r.estado);
    assert.equal(paths(svg, "data-salto").length, 0);
    assert.ok(!svg.includes("data-parada="));
  }
  assert.deepEqual(curvasDeResultado(resultadoBurgosSinParar()).map((c) => c.escenario), ["previsto", "exigente"]);
});

test("sin plan y sin datos: la curva del escenario activo, que cruza el margen y se recorta en 0 %", () => {
  for (const r of [resultadoBarcelonaSinPlan(), resultadoBarcelonaFalloDatos()]) {
    const svg = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo() });
    const tr = paths(svg, "data-tramo");
    assert.equal(tr.length, 1);
    assert.equal(tr[0].attrs["data-serie"], "previsto");
    // empieza en 95 % y baja por debajo del eje (−94 %): la parte negativa queda fuera del área y la recorta el clip
    assert.ok(tr[0].puntos.at(-1)[1] > MT + PH);
    assert.ok(svg.includes('clip-path="url(#g-recorte)"'));
    assert.ok(!svg.includes("data-parada="));
  }
  const ex = graficoSvg([resultadoBarcelonaSinPlan({}, { escenario: "exigente" })], { ancho: ANCHO, efectivo: efectivo({ exigente: true }) });
  assert.equal(paths(ex, "data-tramo")[0].attrs["data-serie"], "exigente");
});

test("el margen elegido manda en la línea y en la zona sombreada", () => {
  const y = (svg) => Number(/data-linea="margen" x1="[\d.]+" y1="([\d.]+)"/.exec(svg)[1]);
  const r = resultadoBurgosSinParar();
  const a = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ margen: 10 }) });
  const b = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ margen: 20 }) });
  assert.equal(y(a), Math.round(yDe(10) * 10) / 10);
  assert.equal(y(b), Math.round(yDe(20) * 10) / 10);
  assert.match(b, /margen 20(\s| )%/);
  // el mínimo del usuario solo se dibuja si pasa del margen
  assert.ok(!graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ minimo: 5 }) }).includes('data-linea="minimo"'));
  assert.ok(graficoSvg([r], { ancho: ANCHO, efectivo: efectivo({ minimo: 30 }) }).includes('data-linea="minimo"'));
});

test("ida y vuelta: dos grupos de trazos que no se unen (sin rampa falsa en el destino), con P1… en la ida y V1… en la vuelta", () => {
  const ida = resultadoBarcelonaConParadas();
  // «Salgo de vuelta con 80 %»: la vuelta sale con otro % que el que deja la ida (10 %)
  const vuelta = resultadoBarcelonaVuelta();
  const svg = graficoSvg([ida, vuelta], { ancho: ANCHO, efectivo: efectivo({ socVuelta: 80, vueltaMs: 1 }) });
  const total = ida.km + vuelta.km;
  const xDestino = xDe(ida.km, total);
  const delIda = paths(svg, "data-trayecto").filter((p) => p.attrs["data-trayecto"] === "ida");
  const delaVuelta = paths(svg, "data-trayecto").filter((p) => p.attrs["data-trayecto"] === "vuelta");
  assert.ok(delIda.length > 0 && delaVuelta.length > 0);
  for (const p of delIda) for (const [px] of p.puntos) assert.ok(px <= xDestino + 0.2, `ida pasa del destino: ${px}`);
  for (const p of delaVuelta) for (const [px] of p.puntos) assert.ok(px >= xDestino - 0.2, `vuelta antes del destino: ${px}`);
  assert.ok(svg.includes('data-marca="destino"'));
  assert.ok(svg.includes("Catedral de Barcelona"));
  for (const rotulo of ["P1", "P2", "V1", "V2", "V3"]) assert.ok(svg.includes(`data-parada="${rotulo}"`), rotulo);
  assert.equal(rotuloParada("ida", 0), "P1");
  assert.equal(rotuloParada("vuelta", 1), "V2");
  // la carga en el destino (km 0 de la vuelta) cae en el eje del destino
  const saltoDestino = paths(svg, "data-salto").find((p) => p.attrs["data-trayecto"] === "vuelta");
  assert.equal(saltoDestino.puntos[0][0], Math.round(xDestino * 10) / 10);
});

test("el texto alternativo describe el plan con el margen y la altitud sale solo si se dan los tramos de la ruta", () => {
  const r = resultadoBarcelonaConParadas();
  const svg = graficoSvg([r], { ancho: ANCHO, efectivo: efectivo() });
  assert.match(svg, /aria-label="Batería a lo largo del viaje\. Ida: sale con 95(\s| )%, carga en 2 paradas \(Gallur, Fraga\)/);
  assert.ok(!svg.includes('data-serie="altitud"'));
  const tramos = Array.from({ length: 10 }, (_, i) => ({ km0: i * 60, L: 60_000, alt: 400 + i * 50 }));
  assert.ok(graficoSvg([r], { ancho: ANCHO, efectivo: efectivo(), rutas: [tramos] }).includes('data-serie="altitud"'));
});

test("anchos estrechos: sigue siendo un SVG válido de 280 como mínimo", () => {
  const svg = graficoSvg([resultadoBarcelonaConParadas()], { ancho: 200, efectivo: efectivo() });
  assert.match(svg, /viewBox="0 0 280 250"/);
});
