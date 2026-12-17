// Plan 02, fase 1: los ajustes en tres capas (js/ajustes.js), la línea de órdenes (cli/calcular.mjs) y las piezas nuevas de js/carga.js (índice de cercanos, sesión de planificación).
// Sin red. node --test tests/cli_plan02.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parametros, simular, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { MARGENES, MARGEN_DEFECTO, CLAVE_AJUSTES, PRIORIDAD_DEFECTO, MODO_TARJETAS_DEFECTO } from "../js/contrato.js";
import { cercanos, indexarCercanos, sesionPlan, planificar } from "../js/carga.js";
import { ErrorCalculo, evaluarViaje, obtenerViaje } from "../js/calculo.js";
import {
  ajustesEfectivos, validarAjustes, guardadoDeAjustes, ajustesGuardadosDe, aplicarSugerencia, fijarParada, soltarParada, GENERAL_DEFECTO, CARGA_VIAJE_DEFECTO, CLAVES_SOLO_ESTE_VIAJE, redesEfectivas,
} from "../js/ajustes.js";
import { leerArgumentos, margenDeArgumentos, ajustesDeArgumentos, imprimirResultado, cabeceraAjustes, detalleSinParar } from "../cli/calcular.mjs";
import { servidorGrabado, depsGrabadas, leerDatosCarga, ENTRADAS, SALIDA } from "./casos/plan02/servidor.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const leer = (ruta) => JSON.parse(readFileSync(join(aqui, "..", ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const DATOS = await leerDatosCarga();
const AHORA = 1_700_000_000_000;
const DIA = 86_400_000;

const congelar = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(congelar); } return x; };
const ajustes = (general = {}, viaje = {}, solo = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, ...GENERAL_DEFECTO, ...general },
  viaje: { soc0: 95, salidaMs: AHORA + DIA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: solo,
});
const fallo = (f, re) => assert.throws(f, (e) => e instanceof ErrorCalculo && e.servicio === "entrada" && re.test(e.mensaje), String(re));

// ---------------------------------------------------------------------------------------------------- ajustes.js

test("ajustesEfectivos: soloEsteViaje > viaje > general, con el origen de cada valor, y no modifica lo que recibe", () => {
  const aj = congelar(ajustes({ margen: 15, redesPreferidas: ["Iberdrola", "Repsol"] }, { minimo: 20, velocidadRelativa: 110, prioridad: "paradas", potenciaMin: 100 }, { prioridad: "tiempo", velocidadRelativa: 90, exigente: true, fijadas: { ida: ["a", "a", "b"], vuelta: [] } }));
  const e = ajustesEfectivos(aj);
  assert.equal(e.prioridad, "tiempo");
  assert.equal(e.origenes.prioridad, "soloEsteViaje");
  assert.equal(e.potenciaMin, 100);
  assert.equal(e.origenes.potenciaMin, "viaje", "la potencia mínima es del viaje, ya no de la configuración general");
  assert.deepEqual(e.redesPreferidas, ["Iberdrola", "Repsol"]);
  assert.deepEqual(e.redes, ["Iberdrola", "Repsol"]);
  assert.equal(e.origenes.redesPreferidas, "general");
  assert.equal(e.pago, undefined, "ya no hay «pago» ni «dondeCargas» como ajuste");
  assert.equal(e.dondeCargas, undefined);
  assert.equal(e.margen, 15);
  assert.equal(e.origenes.margen, "general");
  assert.equal(e.velocidadRelativa, 90);
  assert.equal(e.origenes.velocidadRelativa, "soloEsteViaje");
  assert.equal(e.minimo, 20);
  assert.equal(e.origenes.minimo, "viaje");
  assert.equal(e.llegadaMinPct, 20, "max(minimo, margen)");
  assert.equal(e.soc0, 95);
  assert.equal(e.origenes.soc0, "viaje");
  assert.equal(e.exigente, true);
  assert.deepEqual(e.fijadas, { ida: ["a", "b"], vuelta: [] }, "un conjunto: sin repetidos");
  assert.equal(e.P, P);
  // por omisión: lo de fábrica
  const f = ajustesEfectivos({ general: {}, viaje: { soc0: 50, salidaMs: 1 }, soloEsteViaje: {} });
  assert.equal(f.margen, MARGEN_DEFECTO);
  assert.deepEqual([f.potenciaMin, f.tomasMin, f.prioridad, f.modoTarjetas], [50, 2, PRIORIDAD_DEFECTO, MODO_TARJETAS_DEFECTO]);
  assert.deepEqual([f.redesPreferidas, f.redesAnadidas, f.redesQuitadas, f.redes, f.tarjetas], [[], [], [], [], []], "de fábrica: todas las redes y sin tarjetas");
  assert.equal(f.exigente, false);
  assert.deepEqual(f.fijadas, { ida: [], vuelta: [] });
  assert.equal(f.llegadaMinPct, 20); // «Llegar con al menos» vacío = 20 % (usuario, 16-dic), por encima del margen de fábrica
  assert.equal(ajustesEfectivos({ general: { margen: 20 }, viaje: { minimo: 5 }, soloEsteViaje: {} }).llegadaMinPct, 20);
});

test("redes efectivas: (preferidas − quitadas) ∪ añadidas, sin repetidos; vacío = todas las redes", () => {
  assert.deepEqual(redesEfectivas(["Iberdrola", "Repsol", "Endesa"], ["Tesla"], ["Repsol"]), ["Iberdrola", "Endesa", "Tesla"]);
  assert.deepEqual(redesEfectivas(["Iberdrola"], ["Iberdrola", "Zunder"], []), ["Iberdrola", "Zunder"], "sin repetidos");
  assert.deepEqual(redesEfectivas(["Iberdrola"], [], ["Iberdrola"]), [], "quitar todas las preferidas = todas las redes");
  assert.deepEqual(redesEfectivas([], [], []), []);
  assert.deepEqual(redesEfectivas(undefined, undefined, undefined), []);
  // las capas: las añadidas y quitadas son del viaje, y «solo este viaje» pisa al viaje
  const aj = ajustes({ redesPreferidas: ["Iberdrola", "Repsol"] }, { redesAnadidas: ["Tesla"], redesQuitadas: ["Repsol"] }, { redesQuitadas: ["Iberdrola", "Repsol"], redesAnadidas: [] });
  assert.deepEqual(ajustesEfectivos(aj).redes, []);
  assert.equal(ajustesEfectivos(aj).origenes.redes, "soloEsteViaje");
  assert.deepEqual(ajustesEfectivos({ ...aj, soloEsteViaje: {} }).redes, ["Iberdrola", "Tesla"]);
  assert.equal(ajustesEfectivos({ ...aj, soloEsteViaje: {} }).origenes.redes, "viaje");
});

test("validarAjustes: cada regla, con el mensaje en castellano", () => {
  const ok = ajustes();
  assert.doesNotThrow(() => validarAjustes(ok, { ahoraMs: AHORA }));
  for (const m of MARGENES) assert.doesNotThrow(() => validarAjustes(ajustes({ margen: m }), { ahoraMs: AHORA }));
  fallo(() => validarAjustes(ajustes({ margen: 12 })), /Margen de seguridad/);
  fallo(() => validarAjustes(ajustes({}, { potenciaMin: 70 })), /Potencia mínima/);
  fallo(() => validarAjustes(ajustes({}, { tomasMin: 3 })), /Cargadores en el sitio/);
  fallo(() => validarAjustes(ajustes({}, { prioridad: "ninguna" })), /Prioridad/);
  fallo(() => validarAjustes(ajustes({}, { modoTarjetas: "mucho" })), /Tarjetas/);
  fallo(() => validarAjustes(ajustes({}, {}, { prioridad: "equilibrado" })), /Prioridad/);
  fallo(() => validarAjustes(ajustes({}, {}, { potenciaMin: 70 })), /Potencia mínima/);
  fallo(() => validarAjustes(ajustes({ redesPreferidas: "Iberdrola" })), /Redes de carga/);
  fallo(() => validarAjustes(ajustes({ tarjetas: [1] })), /Tarjetas/);
  fallo(() => validarAjustes(ajustes({}, { redesAnadidas: ["a", "b", "c", "d", "e", "f"] })), /como mucho 5/);
  assert.doesNotThrow(() => validarAjustes(ajustes({}, { redesAnadidas: ["a", "b", "c", "d", "e"] })));
  assert.doesNotThrow(() => validarAjustes(ajustes({}, { redesAnadidas: ["a", "b", "c", "d", "e", "e"] })), "los repetidos no cuentan");
  assert.doesNotThrow(() => validarAjustes(ajustes({}, { prioridad: "paradas", modoTarjetas: "solo", redesQuitadas: ["x"] })));
  fallo(() => validarAjustes(ajustes({}, {}, { margen: 5 })), /Margen de seguridad/);
  fallo(() => validarAjustes(ajustes({}, {}, { soc0: 80 })), /no se puede cambiar solo para este viaje/);
  fallo(() => validarAjustes(ajustes({}, {}, { exigente: "si" })), /exigente/);
  fallo(() => validarAjustes(ajustes({}, {}, { fijadas: { ida: [3], vuelta: [] } })), /paradas elegidas a mano/);
  fallo(() => validarAjustes(ajustes({}, { soc0: 101 })), /Batería al salir/);
  fallo(() => validarAjustes(ajustes({}, { soc0: NaN })), /Batería al salir/);
  fallo(() => validarAjustes(ajustes({}, { velocidadRelativa: 200 })), /Velocidad relativa/);
  fallo(() => validarAjustes(ajustes({}, { velocidadMaxima: 500 })), /Velocidad máxima/);
  fallo(() => validarAjustes(ajustes({}, { ocupantes: 1.5 })), /Ocupantes/);
  fallo(() => validarAjustes(ajustes({}, { equipajeKg: -1 })), /Equipaje/);
  fallo(() => validarAjustes(ajustes({}, { minimo: 120 })), /Llegar con al menos/);
  fallo(() => validarAjustes(ajustes({}, { socVuelta: 50 })), /solo vale en un viaje de ida y vuelta/);
  fallo(() => validarAjustes(ajustes({}, { vueltaMs: AHORA + 2 * DIA, socVuelta: 150 })), /Salgo de vuelta con/);
  fallo(() => validarAjustes(ajustes({}, { salidaMs: null })), /hora de salida/);
  fallo(() => validarAjustes(ajustes({}, { vueltaMs: AHORA })), /después de la salida/);
  // el reloj es el de la obtención; con meteo manual la hora pasada vale
  fallo(() => validarAjustes(ajustes({}, { salidaMs: AHORA - 3 * 3_600_000 }), { ahoraMs: AHORA }), /ya ha pasado/);
  assert.doesNotThrow(() => validarAjustes(ajustes({}, { salidaMs: AHORA - 3 * 3_600_000 }), { ahoraMs: AHORA, manual: true }));
  assert.doesNotThrow(() => validarAjustes(ajustes({}, { salidaMs: AHORA - 3 * 3_600_000 })), "sin reloj no se compara");
  for (const k of ["potenciaMin", "tomasMin", "redesAnadidas", "redesQuitadas", "prioridad", "modoTarjetas", "margen", "minimo", "velocidadRelativa", "velocidadMaxima", "exigente", "fijadas"]) assert.ok(CLAVES_SOLO_ESTE_VIAJE.includes(k), k);
  for (const k of ["dondeCargas", "menosParadas"]) assert.ok(!CLAVES_SOLO_ESTE_VIAJE.includes(k), `${k} ya no existe`);
  assert.throws(() => validarAjustes(null), ErrorCalculo);
});

test("guardado y migración: lo que ya vale se usa tal cual; si no, se migra lo de antes (potencia, cargadores, paradas y forma de pago) a la carga del viaje", () => {
  // primera visita
  const primera = ajustesGuardadosDe(null, null);
  assert.deepEqual(primera.general, { margen: 10, redesPreferidas: [], tarjetas: [] });
  assert.deepEqual(primera.carga, CARGA_VIAJE_DEFECTO);
  assert.equal(primera.escribir, true);
  // lo guardado (v2) se respeta y no se reescribe
  const general = { margen: 15, redesPreferidas: ["Iberdrola", "Repsol"], tarjetas: ["t1"] };
  const carga = { potenciaMin: 100, tomasMin: 4, redesAnadidas: ["Tesla"], redesQuitadas: ["Repsol"], prioridad: "paradas", modoTarjetas: "solo" };
  const guardado = guardadoDeAjustes(general, carga);
  assert.equal(guardado.v, 2);
  assert.equal(CLAVE_AJUSTES.endsWith("ajustes:v1"), true, "la clave de almacenamiento no cambia");
  const r = ajustesGuardadosDe(JSON.parse(JSON.stringify(guardado)), { valores: { pago: "tesla_app" } });
  assert.deepEqual(r.general, general);
  assert.deepEqual(r.carga, carga);
  assert.equal(r.escribir, false);
  // un v2 con campos rotos: campo a campo, lo que no vale de fábrica
  const roto = ajustesGuardadosDe({ v: 2, margen: 7, redesPreferidas: "x", tarjetas: [3, "t"], carga: { potenciaMin: 70, prioridad: "paradas", redesAnadidas: ["a", "b", "c", "d", "e", "f", "g"] } }, null);
  assert.equal(roto.general.margen, 10);
  assert.deepEqual(roto.general.redesPreferidas, []);
  assert.deepEqual(roto.general.tarjetas, ["t"]);
  assert.deepEqual([roto.carga.potenciaMin, roto.carga.prioridad, roto.carga.redesAnadidas.length, roto.carga.tomasMin], [50, "paradas", 5, 2]);
  // v1 (Plan 02): potencia, cargadores y paradas pasan del general al viaje; «dónde cargas» a redes
  const TABLA = [
    ["todos", []], ["tesla", ["Tesla"]], ["zunder", ["Zunder"]], ["toyota_go", []], ["toyota_active", []], ["toyota_activeplus", []],
  ];
  for (const [donde, redes] of TABLA) {
    for (const [nivel, prioridad] of [["rapido", "tiempo"], ["equilibrado", "tiempo"], ["minimas", "paradas"]]) {
      const v1 = { v: 1, margen: 20, dondeCargas: donde, potenciaMin: 100, tomasMin: 4, menosParadas: nivel, preguntaPago: "pendiente" };
      const m = ajustesGuardadosDe(v1, null);
      assert.deepEqual(m.general, { margen: 20, redesPreferidas: [], tarjetas: [] }, `${donde}: sin tarjetas ni redes preferidas`);
      assert.deepEqual(m.carga, { potenciaMin: 100, tomasMin: 4, redesAnadidas: redes, redesQuitadas: [], prioridad, modoTarjetas: "flexible" }, `${donde} ${nivel}`);
      assert.equal(m.escribir, true);
      assert.equal(m.guardado.v, 2);
      assert.equal(m.guardado.preguntaPago, undefined, "ya no se pregunta nada");
    }
  }
  // formulario viejo: cada forma de pago, los filtros y los niveles de paradas
  for (const [pago, redes] of [["directo", []], ["toyota_go", []], ["toyota_active", []], ["toyota_activeplus", []], ["zunder_app", ["Zunder"]], ["tesla_app", ["Tesla"]]]) {
    const m = ajustesGuardadosDe(null, { valores: { pago, "potencia-min": "100", "tomas-min": "4", "menos-paradas": "equilibrado" } });
    assert.deepEqual(m.carga.redesAnadidas, redes, pago);
    assert.deepEqual([m.carga.potenciaMin, m.carga.tomasMin, m.carga.prioridad], [100, 4, "tiempo"]);
    assert.deepEqual(m.general, { margen: 10, redesPreferidas: [], tarjetas: [] });
    assert.equal(m.escribir, true);
  }
  assert.equal(ajustesGuardadosDe(null, { valores: { "menos-paradas": "minimas" } }).carga.prioridad, "paradas");
  assert.equal(ajustesGuardadosDe(null, { valores: { "menos-paradas": "rapido" } }).carga.prioridad, "tiempo");
  // v1 roto cae a la migración del formulario
  assert.equal(ajustesGuardadosDe({ v: 1, margen: 7 }, { valores: { pago: "tesla_app" } }).carga.redesAnadidas[0], "Tesla");
  // valores inválidos se ignoran uno a uno
  const sucio = ajustesGuardadosDe(null, { valores: { pago: "efectivo", "potencia-min": "77", "tomas-min": "x", "menos-paradas": "pocas" } });
  assert.deepEqual(sucio.carga, CARGA_VIAJE_DEFECTO);
  assert.deepEqual(sucio.general, { margen: 10, redesPreferidas: [], tarjetas: [] });
  assert.deepEqual(ajustesGuardadosDe(null, { valores: 7 }).carga, CARGA_VIAJE_DEFECTO);
  assert.deepEqual(GENERAL_DEFECTO.redesPreferidas, []);
});

test("aplicarSugerencia, fijarParada y soltarParada son puras y nunca tocan general ni viaje", () => {
  const aj = congelar(ajustes({}, {}, { fijadas: { ida: ["a"], vuelta: [] } }));
  const s = aplicarSugerencia(aj, { etiqueta: "x", ajustes: { redesAnadidas: [], potenciaMin: 50 }, resumen: {} });
  assert.deepEqual(s.soloEsteViaje, { fijadas: { ida: ["a"], vuelta: [] }, redesAnadidas: [], potenciaMin: 50 });
  assert.equal(s.general, aj.general);
  assert.equal(s.viaje, aj.viaje);
  assert.deepEqual(aplicarSugerencia(aj, { exigente: true }).soloEsteViaje.exigente, true, "también un parche suelto");
  assert.deepEqual(fijarParada(aj, "ida", "b").soloEsteViaje.fijadas, { ida: ["a", "b"], vuelta: [] });
  assert.deepEqual(fijarParada(aj, "ida", "b", "a").soloEsteViaje.fijadas, { ida: ["b"], vuelta: [] }, "«Cambiar» reemplaza");
  assert.deepEqual(fijarParada(fijarParada(aj, "ida", "b"), "ida", "b").soloEsteViaje.fijadas.ida, ["a", "b"], "sin repetidos");
  assert.deepEqual(fijarParada(aj, "vuelta", "z").soloEsteViaje.fijadas, { ida: ["a"], vuelta: ["z"] });
  assert.deepEqual(soltarParada(aj, "ida", "a").soloEsteViaje.fijadas, { ida: [], vuelta: [] });
  assert.deepEqual(soltarParada(aj, "ida", "no-estaba").soloEsteViaje.fijadas.ida, ["a"]);
  assert.deepEqual(aj.soloEsteViaje.fijadas, { ida: ["a"], vuelta: [] });
});

// ---------------------------------------------------------------------------------------------------- carga.js

const KM_GRADO = 111.195;
const meteoSint = meteoFija({ T: 8, v: 0, d: 0, p: 0 });
const SAL = Date.UTC(2026, 11, 20, 8, 0);
function ruta(km, { hacia = 1, ...o } = {}) {
  return tramosSinteticos(km, { v: 100, ...o }).map((t) => {
    const medio = t.km0 + t.L / 2000;
    return { ...t, lat: 40 + (hacia > 0 ? medio : km - medio) / KM_GRADO, lon: -3 };
  });
}
const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null, directo: null };
function cargador(id, km, { off = 0, potencia = 350, tomas = 4 } = {}) {
  const lat = 40 + km / KM_GRADO;
  return { id, nombre: `Cargador ${id}`, operador: "Prueba", lat, lon: -3 + off / (KM_GRADO * Math.cos((lat * Math.PI) / 180)), via: "prueba", potenciaKw: potencia, tomasCc: tomas, precios: { ...sinPrecios, directo: 0.6 } };
}
const sim = (tramos, soc0) => simular({ tramos, P, velocidad: { relativa: 100, maxima: null }, meteo: meteoSint, salidaMs: SAL, soc0, masaKg: masa(P) });
const KWH_KM = sim(ruta(100), 100).kwh / 100;
const kmPara = (pct) => ((pct / 100) * BAT) / KWH_KM;
const args = (gasto, soc0, cargadores, extra = {}) => {
  const tramos = ruta(kmPara(gasto));
  return { tramos, escenario: sim(tramos, soc0), soc0, cargadores, curva: CURVA, pago: "directo", minimo: 0, P, ...extra };
};

test("indexarCercanos: con el índice el resultado de `cercanos` es idéntico al de sin índice (rutas y censo reales)", async () => {
  const servidor = servidorGrabado();
  const obt = await obtenerViaje(ENTRADAS.barcelona(), { ...depsGrabadas(P, servidor), datosCarga: DATOS });
  const tramos = obt.trayectos[0].ruta.tramos;
  const lista = [...DATOS.cargadores, ...DATOS.censo];
  const indice = indexarCercanos(tramos, lista);
  for (const [pot, tomas] of [[50, 2], [50, 1], [100, 2], [150, 4], [300, 8]]) {
    assert.deepEqual(cercanos(tramos, lista, pot, tomas, indice), cercanos(tramos, lista, pot, tomas), `${pot} kW, ${tomas} tomas`);
  }
  assert.ok(cercanos(tramos, lista, 50, 2, indice).length > 10);
});

test("sesionPlan: `planificar()` es el de siempre, `factible()` coincide con que haya plan, y `socMinimo` es la menor salida con plan (con su tolerancia) y deja la sesión como estaba", () => {
  const a = args(130, 85, [cargador("medio", kmPara(65))], { minimo: 0, margen: 10 });
  const s = sesionPlan(a);
  assert.deepEqual(s.planificar(), planificar(a));
  assert.equal(s.factible(), true);
  const min = s.socMinimo(0, 0.05);
  assert.ok(min > 60 && min < 85, `${min}`);
  // con la salida mínima hay plan y 0,2 puntos menos no
  const con = (x) => { s.fijarSoc0(x); return !s.planificar().sinPlan; };
  assert.equal(con(min), true);
  assert.equal(con(min - 0.2), false);
  s.fijarSoc0(85);
  assert.deepEqual(s.planificar(), planificar(a), "fijarSoc0 cambia lo que se pregunta, no lo que se recuerda");
  assert.equal(s.socMinimo(0, 0.05), min, "estable");
  // sin cargador alcanzable ni con el 100 % no hay salida con plan
  const sin = sesionPlan(args(130, 70, [cargador("lejos", kmPara(95))], { margen: 10 }));
  assert.equal(sin.factible(), false);
  assert.equal(sin.socMinimo(0), null);
  assert.equal(sin.planificar().sinPlan, "imposible");
  assert.equal(sin.planificar().frontera, null, "ningún cargador alcanzable desde la salida: sin frontera");
  // uno alcanzable y el siguiente a más de lo que da una carga: la frontera sale de la propia búsqueda
  const dos = planificar(args(140, 85, [cargador("a", kmPara(30)), cargador("b", kmPara(125))], { margen: 10 }));
  assert.equal(dos.sinPlan, "imposible");
  assert.ok(Math.abs(dos.frontera.km - kmPara(30)) < 1, `${dos.frontera.km}`);
  assert.ok(Math.abs(dos.frontera.kmSiguiente - kmPara(125)) < 1, `${dos.frontera.kmSiguiente}`);
});

test("regla estricta de la carga en el destino (con `margen` explícito): se llega al cargador del destino con el margen o más; sin `margen` rige la excepción de antes", () => {
  // la vuelta de un viaje de 60 % de gasto que sale con 55 %: sin cargador intermedio solo llega a un cargador a ≤ 10 km del origen de la ida
  const gasto = 70;
  const base = (extra) => args(gasto, 55, [cargador("final", kmPara(gasto) - 3)], { cargaDestino: { lat: 40, lon: -3 }, ...extra });
  const cerca1 = cargador("destino", 4);
  const dest = (extra) => ({ ...base(extra), cargadores: [cerca1, cargador("final", kmPara(gasto) - 3)] });
  // con margen: la carga en el destino llega con ≥ 10 %
  const conMargen = planificar(dest({ margen: 10, soc0: 11 }));
  if (!conMargen.sinPlan) assert.ok(conMargen.paradas[0].llegaPct >= 10 - 1e-9, `${conMargen.paradas[0].llegaPct}`);
  const m20 = planificar(dest({ margen: 20, soc0: 21 }));
  if (!m20.sinPlan) assert.ok(m20.paradas.every((p) => p.llegaPct >= 20 - 1e-9));
  // con salida por debajo del margen y margen explícito: no hay plan (la antigua excepción de «llegar con ≥ 0 %» ya no existe)
  assert.equal(planificar(dest({ margen: 10, soc0: 9 })).sinPlan !== undefined, true);
});

// ---------------------------------------------------------------------------------------------------- línea de órdenes

test("CLI: --margen (10, 15, 20; por defecto 10) y --exigente (sin valor, no se come el siguiente argumento)", () => {
  assert.equal(margenDeArgumentos(leerArgumentos([])), 10);
  for (const m of MARGENES) assert.equal(margenDeArgumentos(leerArgumentos(["--margen", String(m)])), m);
  assert.throws(() => margenDeArgumentos(leerArgumentos(["--margen", "12"])), /--margen/);
  assert.throws(() => margenDeArgumentos(leerArgumentos(["--margen", "mucho"])), /no es un número/);
  assert.throws(() => leerArgumentos(["--margen"]), /Falta el valor/);
  const a = leerArgumentos(["--exigente", "--soc", "80"]);
  assert.equal(a.exigente, true);
  assert.equal(a.soc, "80");
  assert.equal(leerArgumentos([]).exigente, undefined);
});

test("CLI: ajustesDeArgumentos da las tres capas (--exigente solo en «solo este viaje»; potencia, cargadores, prioridad y tarjetas en el viaje; redes y tarjetas en lo general) y valen para evaluarViaje", async () => {
  const a = leerArgumentos(["--origen", "40.4,-3.7", "--destino", "41.6,-0.9", "--salida", "2026-12-17T08:00", "--soc", "90", "--margen", "15", "--redes", "Tesla, Iberdrola", "--exigente", "--potencia-min", "100", "--tomas-min", "4", "--paradas", "minimas",
    "--tarjetas", "t1", "--solo-tarjetas"]);
  const { entrada, ajustes: aj } = ajustesDeArgumentos(a);
  assert.equal(aj.general.margen, 15);
  assert.deepEqual(aj.general.redesPreferidas, ["Tesla", "Iberdrola"]);
  assert.deepEqual(aj.general.tarjetas, ["t1"]);
  assert.deepEqual([aj.viaje.potenciaMin, aj.viaje.tomasMin, aj.viaje.prioridad, aj.viaje.modoTarjetas], [100, 4, "paradas", "solo"]);
  assert.deepEqual(aj.soloEsteViaje, { exigente: true });
  assert.equal(aj.viaje.soc0, 90);
  assert.equal(aj.viaje.salidaMs, entrada.salidaMs);
  assert.doesNotThrow(() => validarAjustes(aj));
  assert.deepEqual(ajustesDeArgumentos(leerArgumentos(["--origen", "40.4,-3.7", "--destino", "41.6,-0.9", "--salida", "2026-12-17T08:00"])).ajustes.soloEsteViaje, {});
});

async function salida(f) {
  const lineas = [];
  const log = console.log;
  console.log = (...x) => lineas.push(x.join(" "));
  try { f(); } finally { console.log = log; }
  return lineas.join("\n");
}

test("CLI: imprimirResultado: Barcelona (2 paradas), Burgos justo, sin plan con «Prueba:», datos fallidos; nunca un % negativo ni mayor de 100 en lo que se promete", async () => {
  const servidor = servidorGrabado();
  const grabado = (entrada) => obtenerViaje(entrada, { ...depsGrabadas(P, servidor), datosCarga: DATOS });
  const barcelona = await grabado(ENTRADAS.barcelona());
  const burgos = await grabado(ENTRADAS.burgos());
  const aj = (general = {}, viaje = {}, solo = {}) => ({ general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, ...GENERAL_DEFECTO, ...general }, viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje }, soloEsteViaje: solo });

  const t1 = await salida(() => imprimirResultado(evaluarViaje(barcelona, aj()).trayectos[0]));
  assert.match(t1, /CARGA NECESARIA · 2 paradas/);
  assert.match(t1, /Gallur/);
  assert.match(t1, /\n  1\. /);
  assert.match(t1, /\n  2\. /);
  assert.match(t1, /Llegas a las \d\d:\d\d con 10[ ,]/);
  assert.ok(!/-\d+ ?%/.test(t1), "ningún % negativo");

  const t2 = await salida(() => imprimirResultado(evaluarViaje(burgos, aj({ margen: 15 }, { soc0: 75 })).trayectos[0]));
  assert.match(t2, /SIN PARAR \(JUSTO\)/);
  assert.match(t2, /Con tiempo exigente te quedarías corto/);
  const t2b = await salida(() => imprimirResultado(evaluarViaje(burgos, aj({ margen: 15 }, { soc0: 75 }, { exigente: true })).trayectos[0]));
  assert.match(t2b, /CARGA RECOMENDADA · 1 parada \(tiempo exigente\)/);
  const t2c = await salida(() => imprimirResultado(evaluarViaje(burgos, aj({}, { soc0: 75 })).trayectos[0]));
  assert.match(t2c, /SIN PARAR/);
  assert.ok(!/JUSTO/.test(t2c));

  const t3 = await salida(() => imprimirResultado(evaluarViaje(barcelona, aj({ redesPreferidas: ["Tesla"] })).trayectos[0]));
  assert.match(t3, /SIN PLAN/);
  assert.match(t3, /pasado el km 74 no se alcanza ningún cargador más/);
  assert.match(t3, /- Prueba: Todas las redes \(sin --redes\)/);
  assert.ok(!/NaN|undefined/.test(t3));

  const t4 = await salida(() => imprimirResultado(evaluarViaje(barcelona, aj({}, { soc0: 8 })).trayectos[0]));
  assert.match(t4, /Sales con 8[ ,]?%?.*por debajo de tu margen del 10/);

  const t5 = await salida(() => imprimirResultado(evaluarViaje({ ...barcelona, datosCarga: null, errorDatos: new ErrorCalculo("No se pudieron cargar los datos de los cargadores.", "datos") }, aj(), null).trayectos[0]));
  assert.match(t5, /NO SE PUDIERON CARGAR LOS CARGADORES/);
});

test("CLI: sin porcentajes negativos en el detalle sin paradas, «tiempo previsto» dicho una sola vez y el mismo redondeo hacia abajo en la llegada de la ida", async () => {
  const servidor = servidorGrabado();
  const grabado = (entrada) => obtenerViaje(entrada, { ...depsGrabadas(P, servidor), datosCarga: DATOS });
  const barcelona = await grabado(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: SALIDA + 9 * 3_600_000 }));
  const burgos = await grabado(ENTRADAS.burgos());
  const aj = (viaje = {}) => ({ general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, ...GENERAL_DEFECTO }, viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: SALIDA + 9 * 3_600_000, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje }, soloEsteViaje: {} });
  const ev = evaluarViaje(barcelona, aj());
  // Barcelona sin parar no llega (−94 % de batería): el detalle lo dice con palabras y el km, nunca con un % negativo
  const d = detalleSinParar(ev.trayectos);
  assert.match(d, /^Detalle sin paradas \(previsto \| exigente\): ida no llega \(baja del 10 % en el km \d+\) \| no llega \(baja del 10 % en el km \d+\) · vuelta /);
  assert.ok(!/-\d|−\d/.test(d), d);
  // lo que sí llega, el % entero hacia abajo (Burgos, 75 %: 16,8 % con el previsto y 10,1 % con el exigente)
  const dBurgos = detalleSinParar(evaluarViaje(burgos, aj({ vueltaMs: null, soc0: 75 })).trayectos);
  assert.equal(dBurgos, "Detalle sin paradas (previsto | exigente): ida 16 % | 10 %");
  // el tiempo con el que se calcula sale en la cabecera, una vez, y ninguna otra línea lo repite
  assert.equal((cabeceraAjustes(ev.ajustes).match(/Calculado con el tiempo previsto/g) ?? []).length, 1);
  assert.match(cabeceraAjustes({ ...ev.ajustes, exigente: true }), /Calculado con el tiempo exigente\.$/);
  // «Llegas … con N %» y «(la ida llega con N % …)» usan el mismo redondeo (hacia abajo)
  const ida = ev.trayectos[0];
  assert.ok(ida.objetivoLlegadaPct !== null);
  const t = await salida(() => imprimirResultado(ida));
  const llegas = t.match(/Llegas a las \d\d:\d\d con (\d+)[  ]%/)?.[1];
  const dice = t.match(/la ida llega con (\d+)[  ]%/)?.[1];
  assert.ok(llegas && dice, t);
  assert.equal(dice, llegas);
  assert.equal(Number(dice), Math.floor(ida.bateria.finalPct + 1e-9));
});

test("(j) validarAjustes comprueba la masa máxima (antes de pedir ruta, altitud ni meteo): el mismo mensaje que daba evaluarViaje", () => {
  const P = { masa_vacio: 1800, peso_ocupante: 75, masa_maxima: 2200 };
  const aj = (viaje) => ({ general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, margen: 10 }, viaje: { soc0: 80, salidaMs: AHORA + 3_600_000, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 20, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje }, soloEsteViaje: {} });
  assert.doesNotThrow(() => validarAjustes(aj({}), { ahoraMs: AHORA }));
  assert.throws(() => validarAjustes(aj({ ocupantes: 4, equipajeKg: 200 }), { ahoraMs: AHORA }), (e) => e.servicio === "entrada" && /^Con ese peso \(2\.300 kg\) se supera la masa máxima autorizada del coche \(2\.200 kg\)\. Quita equipaje u ocupantes\.$/.test(e.mensaje.replaceAll("\u00a0", " ")), "masa");
});
