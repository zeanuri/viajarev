// Pruebas de js/calculo.js con dependencias falsas (sin red): lo que pide obtenerViaje (ida y vuelta propias, meteo por trayecto, errores con su servicio,
// validación de la entrada de red, progreso) y lo que evaluarViaje hace con los ajustes (masa máxima, factor de consumo y mínimo). El orden de las peticiones y la
// validación de los ajustes los cubren tests/plan02_motor.test.mjs y tests/cli_plan02.test.mjs.
//   node --test tests/calculo.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje, evaluarViaje, ErrorCalculo } from "../js/calculo.js";
import { ajustesEfectivos } from "../js/ajustes.js";
import { parametros, tramosSinteticos } from "../js/motor.js";
import { instanteMadrid } from "../js/meteo.js";
import { URL as SERVICIOS } from "../js/contrato.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const P = parametros(JSON.parse(readFileSync(join(aqui, "..", "datos", "vehiculo.json"), "utf8")));

const AHORA = Date.UTC(2026, 10, 27, 12, 0);
const SALIDA = instanteMadrid("2026-11-28T08:00");
const VUELTA = instanteMadrid("2026-11-28T17:00");
const A = { lat: 43.2627, lon: -2.9349, nombre: "Bilbao" };
const B = { lat: 42.3407, lon: -3.7048, nombre: "Burgos" };

const entrada = (extra = {}) => ({ origen: A, destino: B, idaYVuelta: true, salidaMs: SALIDA, vueltaMs: VUELTA, ...extra });
// Los ajustes de un viaje (las tres capas) con los valores de siempre de la ficha del C-HR+
const ajustes = (general = {}, viaje = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, ...general },
  viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: {},
});

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// Dependencias falsas que apuntan todo lo que pasa
function falsas({ km = 100, meteoFuente, fallar = {}, altitud = false } = {}) {
  const llamadasRuta = [];
  const llamadasMeteo = [];
  const obtenerTrayecto = async (origen, destino, opciones) => {
    const n = llamadasRuta.length + 1;
    llamadasRuta.push({ origen, destino });
    if (altitud) await opciones.fetch(`${SERVICIOS.altitud}?latitude=1&longitude=1`, {});
    await dormir(5);
    if (fallar.ruta === n) throw Object.assign(new Error("x"), { mensaje: "Valhalla no responde.", servicio: "valhalla" });
    const tramos = tramosSinteticos(km, { clase: "autopista", v: 100 });
    return { tramos, km, puntos: [[origen.lat, origen.lon], [destino.lat, destino.lon]], sinLimiteKm: 0, avisos: [] };
  };
  const obtenerMeteo = async (tramos, salidaMs) => {
    const n = llamadasMeteo.length + 1;
    llamadasMeteo.push({ tramos, salidaMs });
    if (fallar.meteo === n) throw Object.assign(new Error("x"), { mensaje: "Open-Meteo no responde.", servicio: "meteo" });
    const fuente = meteoFuente?.[n - 1] ?? "prevision";
    return { fuente, orientativo: fuente === "normal", avisos: [], en: () => ({ T: 10, v: 0, d: 0, p: 0 }) };
  };
  return { llamadasRuta, llamadasMeteo, deps: { obtenerTrayecto, obtenerMeteo, ahoraMs: AHORA, cache: null } };
}

test("la vuelta es un trayecto propio: destino → origen, con su ruta y su hora de meteo", async () => {
  const f = falsas();
  const o = await obtenerViaje(entrada(), f.deps);
  assert.equal(f.llamadasRuta.length, 2);
  assert.deepEqual(f.llamadasRuta[0], { origen: { lat: A.lat, lon: A.lon }, destino: { lat: B.lat, lon: B.lon } });
  assert.deepEqual(f.llamadasRuta[1], { origen: { lat: B.lat, lon: B.lon }, destino: { lat: A.lat, lon: A.lon } });
  assert.equal(f.llamadasMeteo[0].salidaMs, SALIDA);
  assert.equal(f.llamadasMeteo[1].salidaMs, VUELTA);
  assert.notEqual(f.llamadasMeteo[0].tramos, f.llamadasMeteo[1].tramos);
  const [ida, vuelta] = o.trayectos;
  assert.equal(ida.id, "ida");
  assert.equal(vuelta.id, "vuelta");
  assert.equal(vuelta.de.nombre, "Burgos");
  assert.equal(vuelta.a.nombre, "Bilbao");
});

test("cada trayecto informa de su propia fuente de meteo", async () => {
  const f = falsas({ meteoFuente: ["prevision", "normal"] });
  const { trayectos: [ida, vuelta] } = await obtenerViaje(entrada(), f.deps);
  assert.equal(ida.fuente, "prevision");
  assert.equal(ida.orientativo, false);
  assert.equal(vuelta.fuente, "normal");
  assert.equal(vuelta.orientativo, true);
});

test("solo ida: un único trayecto y una sola ruta", async () => {
  const f = falsas();
  const o = await obtenerViaje(entrada({ idaYVuelta: false, vueltaMs: undefined }), f.deps);
  assert.equal(o.trayectos.length, 1);
  assert.equal(f.llamadasRuta.length, 1);
  assert.equal(f.llamadasMeteo.length, 1);
});

test("un error de servicio conserva su mensaje y su servicio, y no se sigue pidiendo", async () => {
  const f = falsas({ fallar: { ruta: 1 } });
  await assert.rejects(obtenerViaje(entrada(), f.deps), (e) => {
    assert.ok(e instanceof ErrorCalculo);
    assert.equal(e.servicio, "valhalla");
    assert.equal(e.mensaje, "Valhalla no responde.");
    return true;
  });
  assert.equal(f.llamadasRuta.length, 1);

  const g = falsas({ fallar: { meteo: 1 } });
  await assert.rejects(obtenerViaje(entrada(), g.deps), (e) => e.servicio === "meteo" && /Open-Meteo/.test(e.mensaje));
  assert.equal(g.llamadasRuta.length, 1, "no se pide la vuelta si falla la meteo de la ida");

  const h = falsas();
  h.deps.obtenerMeteo = async () => { throw new TypeError("boom"); };
  await assert.rejects(obtenerViaje(entrada(), h.deps), (e) => e instanceof ErrorCalculo && e.servicio === "meteo" && /Algo ha fallado/.test(e.mensaje));
});

test("con el tiempo manual no se pide meteo y se rotula como valor fijo", async () => {
  const f = falsas();
  const manual = { T: 10, v: 0, d: 0, p: 0 };
  const o = await obtenerViaje(entrada({ meteoManual: manual }), f.deps);
  assert.equal(f.llamadasMeteo.length, 0);
  assert.equal(o.trayectos[0].fuente, "manual");
  assert.equal(o.trayectos[1].fuente, "manual");
  const ev = evaluarViaje(o, ajustes({}, { vueltaMs: VUELTA }));
  assert.deepEqual(ev.trayectos[1].meteo, { fuente: "manual", orientativo: false, manual });
});

test("la entrada de red se valida antes de tocar la red", async () => {
  const casos = [
    [{ salidaMs: AHORA - 3 * 3_600_000, vueltaMs: AHORA }, /ya ha pasado/],
    [{ vueltaMs: SALIDA }, /después de la salida/],
    [{ vueltaMs: SALIDA - 1 }, /después de la salida/],
    [{ origen: { lat: NaN, lon: 0, nombre: "x" } }, /origen/],
    [{ destino: null }, /destino/],
    [{ salidaMs: undefined }, /fecha y la hora de salida/],
    [{ vueltaMs: undefined }, /fecha y la hora de la vuelta/],
  ];
  for (const [extra, patron] of casos) {
    const f = falsas();
    await assert.rejects(obtenerViaje(entrada(extra), f.deps), (e) => {
      assert.ok(e instanceof ErrorCalculo, JSON.stringify(extra));
      assert.equal(e.servicio, "entrada", JSON.stringify(extra));
      assert.match(e.mensaje, patron, JSON.stringify(extra));
      return true;
    });
    assert.equal(f.llamadasRuta.length, 0);
  }
});

test("hora pasada: error de entrada (no «servicio meteo»), salvo con tiempo manual; la hora en curso todavía vale", async () => {
  const pasada = { salidaMs: AHORA - 5 * 3_600_000, vueltaMs: AHORA - 4 * 3_600_000 };
  await assert.rejects(obtenerViaje(entrada(pasada), falsas().deps), (e) => e.servicio === "entrada");
  await assert.doesNotReject(obtenerViaje(entrada({ ...pasada, meteoManual: { T: 10, v: 0, d: 0, p: 0 } }), falsas().deps));
  // la hora en curso todavía vale (meteo.js redondea a la hora entera)
  await assert.doesNotReject(obtenerViaje(entrada({ salidaMs: AHORA + 5 * 60_000, vueltaMs: VUELTA }), { ...falsas().deps, ahoraMs: AHORA + 30 * 60_000 }));
});

test("minimo vacío cuenta como 20 % (usuario, 16-dic) y el factor de consumo del coche por defecto es 1", () => {
  const e = ajustesEfectivos({ general: { coche: { P } }, viaje: { soc0: 90, salidaMs: SALIDA }, soloEsteViaje: {} });
  assert.equal(e.minimo, 20);
  assert.equal(e.factorConsumo, 1);
});

test("el factor de consumo y el mínimo llegan al resultado", async () => {
  const o = await obtenerViaje(entrada({ idaYVuelta: false, vueltaMs: undefined }), falsas({ km: 150 }).deps);
  const base = evaluarViaje(o, ajustes()).trayectos[0];
  const gasta = evaluarViaje(o, ajustes({ coche: { P, factorConsumo: 1.2, cargaMaxKw: 150 } })).trayectos[0];
  assert.ok(gasta.sim.previsto.kwh > base.sim.previsto.kwh * 1.15);
  const exigente = evaluarViaje(o, ajustes({}, { minimo: 60 })).trayectos[0];
  assert.equal(base.estado, "sin_parar");
  assert.equal(exigente.llegadaMinPct, 60);
  assert.notEqual(exigente.estado, "sin_parar");
});

test("masa máxima: 4 ocupantes y 255 kg pasan; con 256 kg es un error de entrada", async () => {
  const o = await obtenerViaje(entrada({ idaYVuelta: false, vueltaMs: undefined }), falsas().deps);
  const ok = evaluarViaje(o, ajustes({}, { ocupantes: 4, equipajeKg: 255 }));
  assert.equal(ok.trayectos.length, 1);
  assert.throws(() => evaluarViaje(o, ajustes({}, { ocupantes: 4, equipajeKg: 256 })), (e) => {
    assert.ok(e instanceof ErrorCalculo);
    assert.equal(e.servicio, "entrada");
    assert.match(e.mensaje, /2\.521 kg/);
    assert.match(e.mensaje, /2\.520 kg/);
    return true;
  });
});

test("progreso: ruta, altitud, tiempo, ruta de vuelta, altitud y tiempo, en ese orden", async () => {
  const f = falsas({ altitud: true });
  const pasos = [];
  await obtenerViaje(entrada(), { ...f.deps, fetch: async () => ({}), alProgreso: (p) => pasos.push(`${p.id}:${p.trayecto}:${p.texto}`) });
  assert.deepEqual(pasos, [
    "ruta:ida:Buscando la ruta de ida…",
    "altitud:ida:Altitud de la ruta de ida…",
    "meteo:ida:Tiempo previsto para la ida…",
    "ruta:vuelta:Buscando la ruta de vuelta…",
    "altitud:vuelta:Altitud de la ruta de vuelta…",
    "meteo:vuelta:Tiempo previsto para la vuelta…",
  ]);
});
