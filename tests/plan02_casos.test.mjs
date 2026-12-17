// Integridad de las grabaciones de los casos de aceptación del Plan 02 (tests/casos/plan02/, ver docs/CONTRATO.md § «Plan 02»): se reproducen sin red,
// parten de puntos públicos y la caché de rutas no esconde peticiones. No prueba el motor del Plan 02 (eso es `plan02_motor.test.mjs`): solo que lo grabado sirve para probarlo.
//   node --test tests/plan02_casos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje } from "../js/calculo.js";
import { parametros } from "../js/motor.js";
import { DIAS_PREVISION } from "../js/contrato.js";
import {
  CASOS, NORMALES, AHORA, SALIDA, VUELTA, SALIDA_30D, ENTRADAS, BILBAO, BARCELONA, BURGOS, servidorGrabado, depsGrabadas, leerDatosCarga,
} from "./casos/plan02/servidor.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));
const servicios = (s) => s.llamadas.map((l) => l.servicio);
const unicos = (x) => [...new Set(x)];

test("las cuatro grabaciones parten de los puntos públicos acordados y no llevan nada local", () => {
  const publicos = [BILBAO, BARCELONA, BURGOS].map((p) => `${p.lat},${p.lon}`);
  assert.deepEqual(publicos, ["43.2627,-2.9253", "41.384,2.1762", "42.3408,-3.6997"]);
  const dir = join(aqui, "casos", "plan02");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const texto = readFileSync(join(dir, f), "utf8");
    assert.doesNotMatch(texto, /zeanu|C:\\\\|\/Users\/|@[a-z0-9-]+\.[a-z]{2,}/i, `${f}: nada de rutas locales, nombres ni correos`);
  }
  for (const c of Object.values(CASOS)) {
    for (const f of [c.ida, c.vuelta]) {
      for (const p of [f.origen, f.destino]) assert.ok(publicos.includes(`${p.lat},${p.lon}`), `${f.id}: ${p.nombre} no es un punto público`);
    }
  }
});

test("la previsión grabada cubre 16 días desde la grabación y la salida del jueves 17 cae dentro", () => {
  for (const c of Object.values(CASOS)) {
    for (const f of [c.ida, c.vuelta]) {
      const r = new globalThis.URL(f.meteo.url);
      assert.equal(r.searchParams.get("forecast_days"), String(DIAS_PREVISION + 1));
      const h = [].concat(f.meteo.respuesta)[0].hourly.time;
      assert.ok(h.length >= 24 * 15, `${f.id}: ${h.length} horas`);
      assert.ok(h[0] * 1000 <= SALIDA && h[h.length - 1] * 1000 >= VUELTA + 12 * 3_600_000, `${f.id}: la serie no cubre el jueves 17`);
    }
  }
  assert.ok(SALIDA > AHORA && SALIDA < AHORA + 24 * 3_600_000, "la salida es la mañana siguiente a la grabación");
});

test("cada viaje de aceptación se calcula sin red real y pide ruta, traza, altura y previsión (y nada más)", async () => {
  for (const [nombre, entrada, km] of [["barcelona", ENTRADAS.barcelona(), 612.9], ["burgos", ENTRADAS.burgos(), 162.9]]) {
    const s = servidorGrabado();
    const v = await obtenerViaje(entrada, depsGrabadas(P, s));
    assert.deepEqual(servicios(s), ["ruta", "traza", "altura", "prevision"], nombre);
    assert.ok(s.llamadas.every((l) => l.caso !== null), `${nombre}: toda petición tiene grabación`);
    assert.ok(Math.abs(v.trayectos[0].ruta.km - km) < 0.1, `${nombre}: ${v.trayectos[0].ruta.km} km`);
    assert.equal(v.trayectos[0].fuente, "prevision");
  }
});

test("ida y vuelta: cada trayecto tiene su ruta y su previsión, y un servidor nuevo empieza con la caché de rutas fría", async () => {
  const a = servidorGrabado();
  await obtenerViaje(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: VUELTA }), depsGrabadas(P, a));
  // uno detrás de otro, y cada cosa una vez por trayecto
  assert.deepEqual(servicios(a), ["ruta", "traza", "altura", "prevision", "ruta", "traza", "altura", "prevision"]);
  assert.deepEqual(unicos(a.llamadas.map((l) => l.caso)).sort(), ["bilbao_barcelona_ida", "bilbao_barcelona_vuelta"]);
  // el mismo cálculo otra vez con otro servidor: vuelve a pedir la ruta (sin `servidorGrabado()` fresco, `ruta.js` la serviría de memoria)
  const b = servidorGrabado();
  await obtenerViaje(ENTRADAS.barcelona(), depsGrabadas(P, b));
  assert.equal(servicios(b).filter((x) => x === "ruta").length, 1);
});

test("viaje a 30 días: la meteo sale de las 10 peticiones de normales grabadas", async () => {
  assert.ok(SALIDA_30D > AHORA + DIAS_PREVISION * 86_400_000);
  const s = servidorGrabado();
  const v = await obtenerViaje(ENTRADAS.burgos30d(), depsGrabadas(P, s));
  assert.equal(servicios(s).filter((x) => x === "normales").length, 10);
  assert.equal(NORMALES.peticiones.length, 10);
  assert.equal(v.trayectos[0].fuente, "normal");
  assert.equal(v.trayectos[0].orientativo, true);
});

test("el servidor falso no inventa: una petición sin grabación da 404", async () => {
  const s = servidorGrabado();
  assert.equal((await s.fetch("https://valhalla1.openstreetmap.de/route", { method: "POST", body: JSON.stringify({ locations: [{ lat: 40.4, lon: -3.7 }, { lat: 37.4, lon: -5.9 }] }) })).status, 404);
  assert.equal((await s.fetch("https://archive-api.open-meteo.com/v1/archive?latitude=1&longitude=1")).status, 404);
  assert.equal((await s.fetch("https://example.org/")).status, 404);
});

test("los datos de carga congelados se leen con cargarDatosCarga: lista revisada, censo de la zona, curva y festivos", async () => {
  const d = await leerDatosCarga();
  assert.ok(d.cargadores.length > 0 && d.censo.length > 500, `${d.cargadores.length} revisados, ${d.censo.length} del censo`);
  assert.equal(d.sinCenso, undefined);
  assert.ok(d.curva.puntos.length > 10 && d.festivos.size > 0);
  assert.ok([...d.cargadores, ...d.censo].some((c) => c.operador === "Tesla"), "hay Tesla (el caso «Solo Tesla»)");
  for (const id of ["censo-2XQSM9OR0LVTTBHT8LMN", "censo-JWTK8JHHUVJSAJE5EXVI", "zunder-pancorbo"]) {
    assert.ok([...d.cargadores, ...d.censo].some((c) => c.id === id), `falta ${id}`);
  }
});
