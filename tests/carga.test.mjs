// Pruebas de la planificación de la carga (parte 2): js/carga.js, su uso desde calculo.js, los textos de vista.js y los datos.
// Tramos y cargadores sintéticos sobre una recta (lat/lon reales para que valgan los 3 km), sin red.
//   node --test tests/carga.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parametros, simular, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { simularEscenarios, llega } from "../js/veredicto.js";
import {
  MARGEN_DEFECTO, RADIO_CARGADOR_KM, RADIO_CARGA_DESTINO_KM, FACTOR_DESVIO, V_DESVIO_KMH, MIN_POR_PARADA, MARGEN_EMPATE_MIN, TOPE_CARGA, EFICIENCIA_CARGA, PAGOS, POTENCIAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN, TOMAS_MIN_DEFECTO, PRIORIDADES, PRIORIDAD_DEFECTO, PENALIZACION_TARJETA_MIN,
} from "../js/contrato.js";
import {
  planificar, puntuacion, cambiarParada, alternativas, candidatos, cercanos, precioDe, minutosCarga, potenciaCarga, puntosCurva, socNodos, distanciaKm, potenciaValida, tomasValida, tomasDe,
} from "../js/carga.js";
import { cargarDatosCarga, evaluarViaje, alternativasDeParada } from "../js/calculo.js";
import { fijarParada } from "../js/ajustes.js";
import { esPrecioHorario, precioMaximo } from "../js/precios.js";
import { indexarOperadores, cargadoresDeCenso } from "../js/censo.js";
import { CAMPOS_VIAJE, guardadoDeFormulario, leerGuardado, indiceHuecoPor, lugarDeFavorito, nombreDeFavorito } from "../js/formulario.js";
import { leerArgumentos, socVueltaDeArgumentos, entradaDeArgumentos, potenciaMinDeArgumentos, tomasMinDeArgumentos, prioridadDeArgumentos } from "../cli/calcular.mjs";
import {
  textoParada, textoTotales, textoAlternativa, notaPrecioVariable, nombrePago, NB,
} from "../js/vista.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const leer = (ruta) => JSON.parse(readFileSync(join(aqui, "..", ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const CARGADORES = leer("datos/cargadores.json");
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const sn = (s) => s.replaceAll(NB, " ");
/** Los textos de un plan: cada parada y el total, como los pinta la página (`textoParada` con la salida del trayecto y `textoTotales`). */
const textosDe = (plan, kmTotal) => ({ paradas: plan.paradas.map((p) => textoParada(p, kmTotal ?? plan.kmTotal, { salidaMs: plan.salidaMs })), totales: textoTotales(plan) });
const cerca = (a, b, tol = 1e-6, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);

// ------------------------------------------------------------------------------------------------ fixtures

const KM_GRADO = 111.195; // km por grado de latitud
const meteo = meteoFija({ T: 8, v: 0, d: 0, p: 0 });

/** Recta de `km` km (llana, a 100 km/h fijos) que sube hacia el norte desde lat 40 (o baja, con `hacia = -1`), con lat/lon por tramo. */
function ruta(km, { hacia = 1, ...opciones } = {}) {
  const tramos = tramosSinteticos(km, { v: 100, ...opciones });
  return tramos.map((t) => {
    const medio = t.km0 + t.L / 2000;
    return { ...t, lat: 40 + (hacia > 0 ? medio : km - medio) / KM_GRADO, lon: -3 };
  });
}

const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null };

/** Cargador a `km` km del inicio de la recta (hacia el norte), `off` km al este de ella. Por defecto, solo con precio de la Toyota Go. */
function cargador(id, km, { off = 0, potencia = 350, precios = { toyota_go: 0.6 }, operador = "Prueba", lat0 = 40 } = {}) {
  const lat = lat0 + km / KM_GRADO;
  return {
    id, nombre: `Cargador ${id}`, operador, lat, lon: -3 + off / (KM_GRADO * Math.cos((lat * Math.PI) / 180)),
    via: "prueba", potenciaKw: potencia, tomasCc: 4, precios: { ...sinPrecios, ...precios },
  };
}

/** El escenario con el que se planifica (el tiempo previsto: `previsto` de `simularEscenarios`). */
const simPrevisto = (tramos, soc0) =>
  simularEscenarios({ tramos, P, velocidad: { crucero: 100 }, meteo, salidaMs: SAL, soc0, masaKg: masa(P) }).previsto;

// km de una recta llana con la que el escenario gasta `pct` % de la batería
const KWH_KM = simPrevisto(ruta(100), 100).kwh / 100;
const kmPara = (pct) => (pct / 100) * BAT / KWH_KM;

/** Argumentos de `planificar` para una recta que gasta `gasto` % en el escenario. */
function caso({ gasto, soc0, cargadores, minimo = 0, pago = "toyota_go", hacia = 1 }) {
  const tramos = ruta(kmPara(gasto), { hacia });
  return { tramos, escenario: simPrevisto(tramos, soc0), soc0, cargadores, curva: CURVA, pago, minimo, P };
}
/** La vuelta de `caso`: la misma recta en sentido contrario, que sale del destino de la ida (donde puede cargar antes de volver: `cargaDestino`). */
function casoVuelta({ gasto, ...resto }) {
  return { ...caso({ gasto, hacia: -1, ...resto }), cargaDestino: { lat: 40 + kmPara(gasto) / KM_GRADO, lon: -3 } };
}
// posición (en % del gasto del trayecto) → km desde el inicio
const en = (gasto, pct) => kmPara((gasto * pct) / 100);

// Viajes completos (ida y vuelta) por `evaluarViaje`, con rutas rectas y cargadores a medida: un `obtenido` sin red.
const DIA = 86_400_000;
const SAL_EV = Date.UTC(2026, 11, 22, 8, 0); // martes
const VUELTA_EV = SAL_EV + 8 * 3_600_000;
const lugarEv = (km) => ({ lat: 40 + km / KM_GRADO, lon: -3 });
function sintetico({ km, cargadores, festivos = new Set() }) {
  const trayecto = (id, de, a, hacia, salidaMs) => {
    const tramos = ruta(km, { hacia });
    return { id, de, a, por: [], clave: id, ruta: { tramos, km, puntos: [], sinLimiteKm: 0, avisos: [] }, meteo, fuente: "manual", orientativo: false, salidaMs };
  };
  const A = { nombre: "A", ...lugarEv(0) };
  const B = { nombre: "B", ...lugarEv(km) };
  return {
    secuencia: null, ahoraMs: SAL_EV - DIA,
    entrada: { origen: A, destino: B, por: [], idaYVuelta: true, salidaMs: SAL_EV, vueltaMs: VUELTA_EV, meteoManual: { T: 8, v: 0, d: 0, p: 0 } },
    trayectos: [trayecto("ida", A, B, 1, SAL_EV), trayecto("vuelta", B, A, -1, VUELTA_EV)],
    datosCarga: { cargadores, curva: CURVA, censo: [], festivos }, errorDatos: null,
  };
}
const ajustesEv = (general = {}, viaje = {}, solo = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, margen: 10, ...general },
  viaje: { soc0: 70, salidaMs: SAL_EV, vueltaMs: VUELTA_EV, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: solo,
});

/**
 * Comprobador independiente del plan: recorre la ruta con las `e` del escenario, cambia a cada parada la batería por la del plan
 * y comprueba las reglas (10 % en todo punto, mínimo al llegar, tope de carga, lo justo) y las cifras del plan.
 */
function verificar(plan, { escenario, soc0, minimo = 0 }, { tope = plan.topeUsado ?? TOPE_CARGA } = {}) {
  assert.ok(!plan.sinPlan, `plan sin solución: ${plan.sinPlan}`);
  const e = escenario.filas.map((f) => f.e);
  const kwhKm = escenario.kwh / escenario.km;
  let kwh = (soc0 / 100) * BAT;
  let pos = 0;
  let minimoVisto = soc0;
  const aPct = () => (kwh / BAT) * 100;
  const avanzar = (hasta) => {
    for (; pos < hasta; pos++) { kwh = Math.min(BAT, kwh - e[pos]); minimoVisto = Math.min(minimoVisto, aPct()); }
  };
  let previoSale = null;
  plan.paradas.forEach((p, i) => {
    const j = escenario.kmNodo.indexOf(p.km);
    assert.ok(j >= pos, `la parada ${i} no va después de la anterior`);
    avanzar(j);
    kwh -= (p.desvioKm / 2) * kwhKm; // media vuelta de desvío hasta el cargador
    minimoVisto = Math.min(minimoVisto, aPct());
    cerca(aPct(), p.llegaPct, 1e-7, `llegada a la parada ${i}`);
    if (p.enDestino) assert.ok(i === 0, "la carga en el destino es la primera");
    assert.ok(p.llegaPct >= MARGEN_DEFECTO - 1e-9, `llega con ${p.llegaPct} < 10 a la parada ${i}`);
    assert.ok(p.salePct <= tope + 1e-9, `sale con ${p.salePct} > tope ${tope}`);
    assert.ok(p.salePct > p.llegaPct, "una parada tiene que cargar algo");
    assert.equal(p.sobre80, p.salePct > TOPE_CARGA + 1e-9);
    kwh = (p.salePct / 100) * BAT - (p.desvioKm / 2) * kwhKm; // carga y media vuelta de desvío de regreso
    minimoVisto = Math.min(minimoVisto, aPct());
    previoSale = p;
  });
  avanzar(e.length);
  minimoVisto = Math.min(minimoVisto, aPct());
  cerca(aPct(), plan.llegadaPct, 1e-7, "llegada al destino");
  assert.ok(plan.llegadaPct >= Math.max(minimo, MARGEN_DEFECTO) - 1e-7, `llega con ${plan.llegadaPct}`);
  assert.ok(minimoVisto >= MARGEN_DEFECTO - 1e-7, `baja a ${minimoVisto} %`);
  return previoSale;
}

// ------------------------------------------------------------------------------------------------ constantes y candidatos

test("constantes de la carga fijadas por el usuario", () => {
  assert.equal(RADIO_CARGA_DESTINO_KM, 10);
  assert.deepEqual([RADIO_CARGADOR_KM, FACTOR_DESVIO, V_DESVIO_KMH, MIN_POR_PARADA, TOPE_CARGA, EFICIENCIA_CARGA], [3, 1.3, 40, 10, 80, 0.95]);
  assert.equal(MARGEN_EMPATE_MIN, 5);
  assert.deepEqual(PAGOS, ["directo", "toyota_go", "toyota_active", "toyota_activeplus", "zunder_app", "tesla_app"], "el pago directo va el primero");
});

test("candidatos: a ≤ 3 km de algún tramo, con su km, su desvío (2 × 1,3 × distancia) y la forma de pago", () => {
  const tramos = ruta(300);
  const lista = [
    cargador("a", 100, { off: 2 }),
    cargador("lejos", 100, { off: 3.5 }),
    cargador("b", 200, { off: 0, precios: { tesla_app: 0.5 } }),
  ];
  const c = cercanos(tramos, lista);
  assert.deepEqual(c.map((x) => x.id), ["a", "b"]);
  cerca(c[0].distanciaKm, 2, 0.01);
  cerca(c[0].desvioKm, 2 * 1.3 * c[0].distanciaKm, 1e-12);
  const tr = tramos[Math.round(100 / 0.25)];
  assert.ok(Math.abs(c[0].km - tr.km0) <= 0.25, "su posición es el km0 del tramo más cercano");
  assert.equal(tramos[c[0].idx].km0, c[0].km);
  assert.deepEqual(candidatos({ tramos }, lista, "toyota_go").map((x) => x.id), ["a"]);
  assert.deepEqual(candidatos({ tramos }, lista, "tesla_app").map((x) => x.id), ["b"]);
  assert.equal(candidatos({ tramos }, lista, "zunder_app").length, 0);
  assert.equal(candidatos({ tramos }, lista, "tesla_app")[0].precio, 0.5);
  assert.ok(distanciaKm(40, -3, 41, -3) > 111 && distanciaKm(40, -3, 41, -3) < 111.4);
});

// ------------------------------------------------------------------------------------------------ 1. una parada a mitad

test("1. no llega sin parar: propone el cargador del medio, llega con ≥ 10 %, carga lo justo y no pasa del 80 %", () => {
  const gasto = 100;
  const a = caso({ gasto, soc0: 70, cargadores: [cargador("medio", en(gasto, 50))] });
  assert.ok(a.escenario.socFin < MARGEN_DEFECTO, "sin parar no llega");
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 1);
  assert.equal(plan.paradas[0].id, "medio");
  assert.equal(plan.topeUsado, 80);
  verificar(plan, a);
  const p = plan.paradas[0];
  assert.ok(p.llegaPct >= 10 && p.salePct <= 80);
  const consumoSegunda = a.escenario.socNodo[a.escenario.kmNodo.indexOf(p.km)] - a.escenario.socNodo.at(-1);
  cerca(p.salePct, 10 + consumoSegunda, 1e-6, "carga lo justo para llegar con el 10 %");
  cerca(plan.llegadaPct, 10, 1e-6);
  // con un mínimo del usuario se llega con él (y se carga lo justo para eso)
  const m = caso({ gasto, soc0: 70, cargadores: [cargador("medio", en(gasto, 50))], minimo: 25 });
  const pm = planificar(m);
  verificar(pm, m);
  cerca(pm.llegadaPct, 25, 1e-6);
  cerca(pm.paradas[0].salePct, 25 + consumoSegunda, 1e-6);
  assert.equal(pm.topeUsado, 80);
});

test("sin hace falta parar: plan sin paradas, aunque no haya cargadores", () => {
  const a = caso({ gasto: 60, soc0: 95, cargadores: [] });
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 0);
  assert.equal(plan.sinPlan, undefined);
  cerca(plan.llegadaPct, a.escenario.socFin, 1e-9);
  assert.equal(plan.euros, 0);
  assert.equal(plan.minutosTotal, plan.minutosConducir);
});

test("`adverso` se sigue aceptando como sinónimo de `escenario` (llamadas de antes)", () => {
  const a = caso({ gasto: 100, soc0: 70, cargadores: [cargador("medio", en(100, 50))] });
  const { escenario, ...resto } = a;
  assert.deepEqual(planificar({ ...resto, adverso: escenario }), planificar(a));
});

// ------------------------------------------------------------------------------------------------ 2. dos candidatos

test("2. dos cargadores posibles: gana el de menor tiempo total; con un desvío grande gana el otro", () => {
  const gasto = 100;
  const rapido = (off) => cargador("rapido", en(gasto, 50), { off, potencia: 350 });
  const lento = cargador("lento", en(gasto, 50) + 0.5, { potencia: 100 });
  const sinDesvio = caso({ gasto, soc0: 70, cargadores: [rapido(0.2), lento] });
  const p1 = planificar(sinDesvio);
  assert.equal(p1.paradas[0].id, "rapido");
  // el otro plan, calculado con cambiarParada, tarda más
  const otro = cambiarParada(p1, 0, "lento", sinDesvio);
  assert.ok(otro.minutosTotal > p1.minutosTotal);
  const grande = caso({ gasto, soc0: 70, cargadores: [rapido(3), lento] });
  const p2 = planificar(grande);
  assert.equal(p2.paradas[0].id, "lento");
  assert.ok(cambiarParada(p2, 0, "rapido", grande).minutosTotal > p2.minutosTotal);
  // el desvío cuenta en el tiempo: 2 × 1,3 × ~3 km a 40 km/h
  const r = cambiarParada(p2, 0, "rapido", grande);
  cerca(r.minutosDesvio, ((2 * 1.3 * r.paradas[0].distanciaKm) / 40) * 60, 1e-9);
  assert.ok(r.minutosDesvio > 10);
  // y minutosTotal = conducir + desvío + cargar + 10 min por parada
  cerca(r.minutosTotal, r.minutosConducir + r.minutosDesvio + r.minutosCargar + MIN_POR_PARADA * r.paradas.length, 1e-9);
});

// ------------------------------------------------------------------------------------------------ 3. dos paradas

test("3. hacen falta 2 paradas: no propone 3 y llega a cada cargador con ≥ 10 %", () => {
  const gasto = 180;
  const cargadores = [10, 30, 45, 60, 80, 100, 120, 140].map((p) => cargador(`c${p}`, en(gasto, (p / 180) * 100)));
  const a = caso({ gasto, soc0: 90, cargadores });
  assert.ok(gasto > 90 - 10 + (TOPE_CARGA - 10), "una sola parada no basta: 90 − 10 + 70 < 180");
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 2);
  verificar(plan, a);
  for (const p of plan.paradas) assert.ok(p.llegaPct >= 10 - 1e-9);
  assert.equal(plan.topeUsado, 80);
  // con 3 paradas posibles no las usa: es el menor número de paradas
  assert.ok(planificar({ ...a, cargadores: [...cargadores, cargador("extra", en(gasto, 2))] }).paradas.length === 2);
});

// ------------------------------------------------------------------------------------------------ 4. por encima del 80 %

test("4. solo cabe un plan cargando por encima del 80 %: topeUsado 100 y el texto lo dice", () => {
  const gasto = 100;
  const a = caso({ gasto, soc0: 70, cargadores: [cargador("medio", en(gasto, 50))], minimo: 35 });
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 1);
  assert.equal(plan.topeUsado, 100);
  assert.ok(plan.paradas[0].salePct > 80 && plan.paradas[0].sobre80);
  verificar(plan, a);
  assert.match(sn(textoParada(plan.paradas[0], a.escenario.km).texto), /cargas hasta el 8\d %, más lenta por encima del 80 %/);
  // con el 80 % bastaba: sin esa frase
  const b = caso({ gasto, soc0: 70, cargadores: [cargador("medio", en(gasto, 50))], minimo: 25 });
  assert.ok(!sn(textoParada(planificar(b).paradas[0], b.escenario.km).texto).includes("más lenta"));
});

test("cargar por encima del 80 % vale si ahorra paradas (usuario, 28-nov): con «paradas», 1 parada al 100 % gana a 2 al 80 %; con «tiempo» (17-dic-2026), si tiene menos paradas y llega antes, o llega antes por más del margen", () => {
  const gasto = 100;
  // mínimo 35 con la parada a mitad de ruta exige salir de ella con el 85 %: o 1 parada por encima del 80 %, o 2 al 80 %
  // (con la prioridad «paradas», una sola parada; por defecto, «tiempo», también: tiene menos paradas y llega antes, aunque sea por menos de 5 min: regla del 17-dic-2026)
  const rapido = [30, 50, 70].map((p) => cargador(`r${p}`, en(gasto, p)));
  const a = { ...caso({ gasto, soc0: 70, cargadores: rapido, minimo: 35 }), prioridad: "paradas" };
  assert.equal(planificar({ ...a, prioridad: undefined }).topeUsado, 100, "por defecto («tiempo»): una parada al 85 %, con menos paradas y llegando antes");
  const uno = planificar(a);
  verificar(uno, a);
  assert.equal(uno.topeUsado, 100);
  assert.deepEqual(uno.paradas.map((p) => p.id), ["r50"], "una parada al 85 % gana a dos al 80 %");
  assert.ok(uno.paradas[0].salePct > TOPE_CARGA && uno.paradas[0].sobre80);
  // el plan de tope 80 % existe (dos paradas) y puntúa peor por más del margen: por eso gana el de 100 %
  const dos = planificar({ ...a, cargadores: rapido.filter((c) => c.id !== "r50") });
  assert.equal(dos.topeUsado, TOPE_CARGA);
  assert.equal(dos.paradas.length, 2);
  const tiempo = planificar({ ...a, prioridad: "tiempo" });
  assert.deepEqual(tiempo.paradas.map((p) => p.id), ["r50"], "«tiempo»: la parada al 85 %, porque tiene menos paradas y llega antes");
  assert.equal(tiempo.topeUsado, 100);
  assert.ok(tiempo.minutosTotal < dos.minutosTotal, "y llega antes que los planes de dos paradas al 80 %");
  // si la de 100 % llegara más tarde, no ganaría con «tiempo» aunque tuviera menos paradas (el caso lento de abajo)
  // lo mismo con la parada del 100 % en un cargador lento de 50 kW: cargar tanto es largo; con «tiempo» ganan las dos paradas rápidas al 80 %, con «paradas», la única
  const lento = [cargador("a", en(gasto, 30)), cargador("b", en(gasto, 50), { potencia: 50 }), cargador("c", en(gasto, 70))];
  const b = caso({ gasto, soc0: 70, cargadores: lento, minimo: 35 });
  const mal = planificar(b);
  verificar(mal, b);
  assert.equal(mal.topeUsado, TOPE_CARGA);
  assert.deepEqual(mal.paradas.map((p) => p.id), ["a", "c"], "«tiempo»: el de 100 % no gana porque no llega antes por más del margen");
  const solo = planificar({ ...b, cargadores: [lento[1]] });
  assert.equal(solo.topeUsado, 100, "con solo el lento, la única opción es una parada al 100 %");
  assert.ok(solo.minutosTotal - mal.minutosTotal > MARGEN_EMPATE_MIN, "el de 100 % tarda más por más del margen");
  assert.deepEqual(planificar({ ...b, prioridad: "paradas" }).paradas.map((p) => p.id), ["b"], "«paradas»: una parada al 100 % gana a dos al 80 %");
  // con el 80 % bastando, el tope 80 % se mantiene
  const basta = planificar(caso({ gasto, soc0: 70, cargadores: rapido, minimo: 25 }));
  assert.equal(basta.paradas.length, 1);
  assert.equal(basta.topeUsado, TOPE_CARGA);
  assert.ok(!basta.paradas[0].sobre80 && basta.paradas[0].salePct <= TOPE_CARGA + 1e-9);
});

// ------------------------------------------------------------------------------------------------ 5. mensajes

test("5. sin cargadores a 3 km: «sin_cargadores»; con cargadores pero sin plan: «imposible»; con otra forma de pago: «pago»", () => {
  const gasto = 100;
  const lejos = caso({ gasto, soc0: 70, cargadores: [cargador("lejos", en(gasto, 50), { off: 10 })] });
  const p1 = planificar(lejos);
  assert.equal(p1.sinPlan, "sin_cargadores");
  assert.equal(p1.paradas.length, 0);
  // hay uno cerca, pero a 95 % del camino: no se llega a él con el 10 %
  const tarde = caso({ gasto, soc0: 70, cargadores: [cargador("tarde", en(gasto, 95))] });
  const p2 = planificar(tarde);
  assert.equal(p2.sinPlan, "imposible");
  // hay cargadores cerca pero la forma de pago los deja fuera: lo dice con el nombre de la forma de pago
  const pago = planificar({ ...lejos, cargadores: [cargador("x", en(gasto, 50), { precios: { zunder_app: 0.5 } })] });
  assert.equal(pago.sinPlan, "pago");
  // la salida por debajo del 10 % tampoco tiene plan
  const baja = planificar(caso({ gasto, soc0: 8, cargadores: [cargador("m", en(gasto, 1))] }));
  assert.equal(baja.sinPlan, "imposible");
});

// ------------------------------------------------------------------------------------------------ 6. forma de pago

test("6. forma de pago: con tesla_app solo Supercargadores, con zunder_app solo Zunder y la Toyota nunca un Supercargador", () => {
  const gasto = 100;
  const lista = [
    cargador("tesla-x", en(gasto, 50), { precios: { tesla_app: 0.5 }, operador: "Tesla" }),
    cargador("zunder-x", en(gasto, 50), { precios: { toyota_go: 0.6, toyota_active: 0.55, toyota_activeplus: 0.5, zunder_app: 0.4 }, operador: "Zunder" }),
    cargador("otro-x", en(gasto, 50), { precios: { toyota_go: 0.7, toyota_active: 0.65, toyota_activeplus: 0.6 }, operador: "Iberdrola" }),
  ];
  const id = (pago) => planificar(caso({ gasto, soc0: 70, cargadores: lista, pago })).paradas.map((p) => p.id);
  assert.deepEqual(id("tesla_app"), ["tesla-x"]);
  assert.deepEqual(id("zunder_app"), ["zunder-x"]);
  for (const pago of ["toyota_go", "toyota_active", "toyota_activeplus"]) {
    const ids = id(pago);
    assert.equal(ids.length, 1);
    assert.ok(!ids.includes("tesla-x"), `${pago} no vale en Tesla`);
  }
  // el precio que se aplica es el de la forma de pago
  const p = planificar(caso({ gasto, soc0: 70, cargadores: lista, pago: "zunder_app" })).paradas[0];
  assert.equal(p.precio, 0.4);
  assert.equal(planificar(caso({ gasto, soc0: 70, cargadores: lista, pago: "toyota_activeplus" })).paradas[0].precio, 0.5);
});

// ------------------------------------------------------------------------------------------------ 7. tiempo, kWh y euros

/** Tiempo exacto (minutos) de cargar sin tope: integral de 1/P en cada tramo recto de la curva (ln(P1/P0) / pendiente). */
function minutosExactos(puntos, desde, hasta) {
  let h = 0;
  for (let k = 1; k < puntos.length; k++) {
    const [x0, y0] = puntos[k - 1];
    const [x1, y1] = puntos[k];
    const a = Math.max(desde, x0);
    const b = Math.min(hasta, x1);
    if (b <= a) continue;
    const pa = y0 + ((y1 - y0) * (a - x0)) / (x1 - x0);
    const pb = y0 + ((y1 - y0) * (b - x0)) / (x1 - x0);
    const pend = (y1 - y0) / (x1 - x0);
    h += Math.abs(pend) < 1e-12 ? (b - a) / pa : Math.log(pb / pa) / pend;
  }
  return ((h * BAT) / 100 / 0.95) * 60; // kWh por % = bateria / 100; a la batería llega el 95 %
}

test("7. tiempo de carga de 10 a 80 % sin tope: la curva de datos/curva_carga.json, contra un cálculo exacto a mano", () => {
  const puntos = CURVA.puntos;
  const esperado = minutosExactos(puntos, 10, 80);
  const m = minutosCarga({ curva: CURVA, bateria: BAT, potenciaKw: null, desde: 10, hasta: 80 });
  cerca(m, esperado, esperado * 0.0005, "10→80 % sin tope");
  assert.ok(m > 29 && m < 30, `${m} min: unos 29,4 min (Toyota publica 28; la curva anterior, de evkx, daba 34)`);
  // un tramo de la curva a mano: de 20 a 25 % la potencia pasa de 150 a 143 kW
  const ln = Math.log(143 / 150) / ((143 - 150) / 5);
  cerca(minutosCarga({ curva: CURVA, bateria: BAT, desde: 20, hasta: 25 }), ((ln * BAT) / 100 / 0.95) * 60, 0.005);
  // con tope de 50 kW la potencia entre 10 y 80 % es constante (la curva no baja de 68 kW): 50,4 kWh / 0,95 / 50 kW
  cerca(minutosCarga({ curva: CURVA, bateria: BAT, potenciaKw: 50, desde: 10, hasta: 80 }), ((70 * BAT) / 100 / 0.95 / 50) * 60, 1e-6);
  // potencia: interpolación lineal y tope
  const pts = puntosCurva(CURVA);
  cerca(potenciaCarga(pts, null, 12.5), 142.5, 1e-9); // entre 135 kW al 10 % y 150 kW al 15 %
  assert.equal(potenciaCarga(pts, 100, 12.5), 100);
  assert.equal(minutosCarga({ curva: CURVA, bateria: BAT, desde: 50, hasta: 50 }), 0);
});

test("7. kWh facturados = kWh en la batería / 0,95 y euros = facturados × precio; el plan suma", () => {
  const gasto = 100;
  const a = caso({ gasto, soc0: 70, cargadores: [cargador("medio", en(gasto, 50), { precios: { toyota_go: 0.57 }, potencia: 120 })] });
  const plan = planificar(a);
  const p = plan.paradas[0];
  cerca(p.kwhBateria, ((p.salePct - p.llegaPct) * BAT) / 100, 1e-9);
  cerca(p.kwhFacturados, p.kwhBateria / 0.95, 1e-9);
  cerca(p.euros, p.kwhFacturados * 0.57, 0.0051);
  cerca(p.minutosCarga, minutosCarga({ curva: CURVA, bateria: BAT, potenciaKw: 120, desde: p.llegaPct, hasta: p.salePct }), 1e-9);
  cerca(plan.euros, p.euros, 1e-9);
  cerca(plan.minutosCargar, p.minutosCarga, 1e-9);
  // con un cargador de 120 kW la potencia nunca pasa de 120: más lento que sin tope
  assert.ok(p.minutosCarga > minutosCarga({ curva: CURVA, bateria: BAT, desde: p.llegaPct, hasta: p.salePct }));
});

// ------------------------------------------------------------------------------------------------ 8. cambiar parada y alternativas

test("8. cambiarParada y alternativas: sustituir una parada por una alternativa da un plan válido y recalcula el resto", () => {
  const gasto = 180;
  const pos = [50, 55, 60, 65, 70, 75, 115, 120, 125, 130]; // % del gasto: la 1ª parada entre 50 y 75, la 2ª entre 115 y 125
  const cargadores = pos.map((p) => cargador(`c${p}`, kmPara(p)));
  const a = caso({ gasto, soc0: 90, cargadores });
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 2);
  const alts = alternativas(plan, 0, a);
  assert.ok(alts.length >= 1);
  assert.ok(!alts.some((x) => plan.paradas.map((p) => p.id).includes(x.id)), "el cargador actual no sale");
  for (const alt of alts) {
    assert.ok(alt.cargador && alt.km >= 0 && alt.desvioKm >= 0 && alt.precio === 0.6);
    const nuevo = cambiarParada(plan, 0, alt.id, a);
    assert.ok(nuevo, `${alt.id} debería valer`);
    assert.equal(nuevo.paradas.length, 2);
    assert.equal(nuevo.paradas[0].id, alt.id);
    verificar(nuevo, a);
    assert.deepEqual(nuevo.paradas.map((x) => x.id), alt.plan.paradas.map((x) => x.id));
    cerca(nuevo.minutosTotal, alt.plan.minutosTotal, 1e-9);
  }
  // se recalcula lo de después: la segunda parada llega con el 10 % (lo justo para esa) y la primera carga lo que necesita para llegar a ella
  const alt = alts.find((x) => x.km > plan.paradas[0].km) ?? alts[0];
  const nuevo = cambiarParada(plan, 0, alt.id, a);
  assert.notEqual(nuevo.paradas[0].salePct, plan.paradas[0].salePct);
  cerca(nuevo.paradas[1].llegaPct, 10, 1e-6);
  // los que no salen en la lista no dan un plan válido (p. ej. uno que queda después de la segunda parada, o la salida por debajo del 10 %)
  const fuera = cargadores.filter((c) => !alts.some((x) => x.id === c.id) && !plan.paradas.some((p) => p.id === c.id));
  assert.ok(fuera.length >= 1);
  for (const c of fuera) assert.equal(cambiarParada(plan, 0, c.id, a), null, `${c.id} no debería valer`);
  // un id que no existe, o una parada que no existe
  assert.equal(cambiarParada(plan, 0, "no-existe", a), null);
  assert.equal(cambiarParada(plan, 5, alt.id, a), null);
  assert.deepEqual(alternativas(plan, 5, a), []);
  // la segunda parada también se puede cambiar
  const alts2 = alternativas(plan, 1, a);
  assert.ok(alts2.length >= 1);
  verificar(cambiarParada(plan, 1, alts2[0].id, a), a);
});

test("planificar con `preferir`: mantiene las paradas de un plan anterior si siguen valiendo, y si no, busca", () => {
  const gasto = 100;
  const a = caso({ gasto, soc0: 70, cargadores: [cargador("a", en(gasto, 45), { potencia: 350 }), cargador("b", en(gasto, 55), { potencia: 100 })] });
  const mejor = planificar(a);
  const otro = mejor.paradas[0].id === "a" ? "b" : "a";
  assert.equal(planificar({ ...a, preferir: [otro] }).paradas[0].id, otro);
  assert.equal(planificar({ ...a, preferir: ["no-existe"] }).paradas[0].id, mejor.paradas[0].id);
  assert.equal(planificar({ ...a, preferir: [] }).paradas[0].id, mejor.paradas[0].id);
});

// ------------------------------------------------------------------------------------------------ 9. ida y vuelta (evaluarViaje) y carga en el destino

test("9. ida y vuelta: la vuelta sale con lo que deja el plan de la ida; cambiar una parada de un trayecto no toca la otra", () => {
  const gasto = 100;
  const cargadores = [10, 48, 50, 55, 90].map((p) => cargador(`c${p}`, en(gasto, p)));
  const obt = sintetico({ km: kmPara(gasto), cargadores });
  const aj = ajustesEv({}, { soc0: 70, minimo: 25 });
  const ev = evaluarViaje(obt, aj);
  const [ida, vuelta] = ev.trayectos;
  assert.equal(ida.estado, "con_paradas");
  assert.equal(ida.paradas.length, 1);
  assert.ok(ida.bateria.finalPct >= 25 - 1e-6, "la ida llega con el mínimo");
  cerca(vuelta.bateria.salidaPct, ida.bateria.finalPct, 1e-9);
  assert.equal(vuelta.estado, "con_paradas");
  assert.ok(vuelta.paradas.length >= 2, "con el 25 % la vuelta necesita un cargador al principio y otro a mitad");
  assert.ok(vuelta.bateria.finalPct >= 25 - 1e-6);
  // la ida cambia de parada con otra alternativa: la vuelta sale de donde acaba la ida
  const alts = alternativasDeParada(obt, aj, obt.datosCarga, "ida", 0);
  assert.ok(alts.length >= 1);
  const nuevo = evaluarViaje(obt, fijarParada(aj, "ida", alts[0].id));
  assert.equal(nuevo.trayectos[0].paradas[0].id, alts[0].id);
  cerca(nuevo.trayectos[1].bateria.salidaPct, nuevo.trayectos[0].bateria.finalPct, 1e-9);
  // cambiar una parada de la vuelta no toca la ida
  const alv = alternativasDeParada(obt, aj, obt.datosCarga, "vuelta", 0);
  if (alv.length) {
    const nv = evaluarViaje(obt, fijarParada(aj, "vuelta", alv[0].id));
    assert.deepEqual(nv.trayectos[0], ida);
    assert.equal(nv.trayectos[1].paradas[0].id, alv[0].id);
  }
  // un trayecto que ya llega no lleva paradas, y la vuelta sale con lo que le queda de la ida
  const corto = evaluarViaje(sintetico({ km: kmPara(40), cargadores }), ajustesEv({}, { soc0: 90, minimo: 0 }));
  assert.equal(corto.trayectos[0].paradas.length, 0);
  cerca(corto.trayectos[1].bateria.salidaPct, corto.trayectos[0].bateria.finalPct, 1e-9);
});

const mitadDesvioPct = (desvioKm, escenario) => (((desvioKm / 2) * (escenario.kwh / escenario.km)) / BAT) * 100; // % de la media vuelta de desvío

test("carga en el destino: la ida sube su llegada lo justo y la vuelta empieza con una carga en el destino, llega a ella con el margen y a casa con ≥ max(minimo, 10)", () => {
  const gasto = 100;
  // el cargador del destino está a 6 km de la ruta: no es parada de ruta (radio de 3 km) pero sí carga en el destino (radio de 10 km)
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("dest", en(gasto, 100), { off: 6, precios: { toyota_go: 0.55 } })];
  const obt = sintetico({ km: kmPara(gasto), cargadores });
  const aj = ajustesEv({}, { soc0: 70, minimo: 0 });
  const [ida, v] = evaluarViaje(obt, aj).trayectos;
  assert.ok(ida.objetivoLlegadaPct > 10, "la ida llega por encima del 10 %: la vuelta ha de llegar al cargador del destino con el margen");
  assert.ok(!ida.paradas.some((p) => p.enDestino), "la ida no lleva carga en destino");
  assert.equal(v.estado, "con_paradas");
  const d = v.paradas[0];
  assert.equal(d.enDestino, true);
  assert.equal(d.id, "destino:dest");
  assert.equal(d.cargador.id, "dest");
  assert.ok(d.distanciaKm <= 10);
  cerca(d.desvioKm, 2 * 1.3 * d.distanciaKm, 1e-12);
  assert.ok(d.llegaPct >= MARGEN_DEFECTO - 1e-9 && d.llegaPct < MARGEN_DEFECTO + 0.5, `llega a la carga en el destino con ${d.llegaPct} %: con el margen, no por debajo`);
  assert.ok(v.paradas.slice(1).every((p) => !p.enDestino));
  assert.ok(v.bateria.finalPct >= 10 - 1e-9);
  assert.match(sn(textoParada(d, v.km).texto), /^Carga en el destino, antes de volver: Cargador dest \(Prueba\) · 350 kW · 4 cargadores · desvío 16 km · llegas a las \d\d:\d\d con 1\d % · cargas hasta \d+ % · /);
  assert.ok(!/km \d+ de/.test(sn(textoParada(d, v.km).texto)), "la carga en destino no lleva «km N de M»");
  assert.match(sn(textoParada(v.paradas[1], v.km).texto), /^Cargador c50 \(Prueba\) · 350 kW · 4 cargadores · km \d+ de \d+ · llegas a las \d\d:\d\d con/);
  // con un mínimo del usuario se llega a casa con él
  const m = evaluarViaje(obt, ajustesEv({}, { soc0: 70, minimo: 15 })).trayectos[1];
  assert.ok(m.paradas.length >= 1 && m.bateria.finalPct >= 15 - 1e-9);
});

test("carga en el destino: si cargando en el destino hasta el 80 % se llega a casa con el mínimo, el plan tiene una sola parada", () => {
  const gasto = 60;
  const cargadores = [cargador("dest", en(gasto, 100), { off: 6 }), cargador("medio", en(gasto, 50))];
  const obt = sintetico({ km: kmPara(gasto), cargadores });
  const [ida, v] = evaluarViaje(obt, ajustesEv({}, { soc0: 75, minimo: 0 })).trayectos;
  assert.equal(ida.paradas.length, 0);
  assert.equal(v.estado, "con_paradas");
  assert.equal(v.paradas.length, 1);
  assert.equal(v.paradas[0].enDestino, true);
  assert.ok(v.paradas[0].salePct <= 80 && v.topeUsado === 80);
  cerca(v.bateria.finalPct, 10, 1e-6);
});

test("carga en el destino: se llega a ella con el margen (≥ 10 %), como a cualquier otro punto; con menos no vale", () => {
  const gasto = 60;
  const tramos = ruta(kmPara(gasto), { hacia: -1 });
  const origen = { lat: 40 + kmPara(gasto) / KM_GRADO, lon: -3 };
  const dest = cargador("d", kmPara(gasto), { off: 3 });
  const base = (soc0) => ({ tramos, escenario: simPrevisto(tramos, soc0), soc0, cargadores: [dest], curva: CURVA, pago: "toyota_go", minimo: 0, P, cargaDestino: origen });
  const medio = mitadDesvioPct(2 * 1.3 * distanciaKm(dest.lat, dest.lon, origen.lat, origen.lon), base(50).escenario);
  assert.ok(medio > 0.5, `media vuelta de desvío = ${medio} %`);
  const bien = planificar(base(MARGEN_DEFECTO + medio + 0.4));
  assert.equal(bien.paradas[0].enDestino, true);
  cerca(bien.paradas[0].llegaPct, MARGEN_DEFECTO + 0.4, 1e-6);
  verificar(bien, base(MARGEN_DEFECTO + medio + 0.4));
  const mal = planificar(base(MARGEN_DEFECTO + medio - 0.1));
  assert.ok(mal.sinPlan && !mal.cargaDestino && mal.paradas.length === 0, "con menos del margen al llegar no hay carga en el destino");
});

test("carga en el destino: sin cargador a ≤ 10 km del destino (o sin precio para el pago), el plan de la vuelta dice «imposible» y «sinCargaDestino»", () => {
  const gasto = 100;
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("lejos", en(gasto, 100), { off: 10.5 }), cargador("otro-pago", en(gasto, 100), { precios: { tesla_app: 0.5 } })];
  const v = planificar(casoVuelta({ gasto, soc0: 15, cargadores }));
  assert.equal(v.sinPlan, "imposible");
  assert.equal(v.sinCargaDestino, true);
  // un «imposible» de la ida no habla del destino
  assert.equal(planificar(caso({ gasto, soc0: 70, cargadores: [cargador("tarde", en(gasto, 95))] })).sinCargaDestino, undefined);
});

test("carga en el destino: si la vuelta ya tiene plan con las reglas normales NO se fuerza la carga en el destino", () => {
  const gasto = 100;
  const cargadores = [10, 48, 50, 55, 90].map((p) => cargador(`c${p}`, en(gasto, p))).concat([cargador("dest", en(gasto, 100), { off: 2 })]);
  const v = planificar(casoVuelta({ gasto, soc0: 25, minimo: 25, cargadores }));
  assert.ok(!v.sinPlan);
  assert.ok(!v.cargaDestino);
  assert.ok(v.paradas.every((p) => !p.enDestino));
  // un trayecto que ya llega no lleva ninguna
  assert.equal(planificar(casoVuelta({ gasto: 40, soc0: 90, cargadores })).paradas.length, 0);
  // la ida nunca tiene carga en el destino aunque no llegue
  assert.ok(!planificar(caso({ gasto: 100, soc0: 70, cargadores: [cargador("tarde", en(100, 95))] })).cargaDestino);
});

test("carga en el destino: «Cambiar» ofrece los otros cargadores de destino y recalcula; no se mezcla con las paradas de ruta", () => {
  const gasto = 100;
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("dA", en(gasto, 100), { off: 6, potencia: 350 }), cargador("dB", en(gasto, 100), { off: 8, potencia: 100 }), cargador("c75", en(gasto, 75))];
  const args = casoVuelta({ gasto, soc0: 14, cargadores });
  const plan = planificar(args);
  assert.equal(plan.paradas[0].id, "destino:dA");
  const alts = alternativas(plan, 0, args);
  assert.deepEqual(alts.map((a) => a.id), ["destino:dB"]);
  assert.ok(alts.every((a) => a.enDestino));
  assert.match(sn(textoAlternativa(alts[0])), /^Cargador dB \(Prueba\) · 100 kW · 4 cargadores · en el destino · desvío \d+ km · 0,60 €\/kWh$/);
  const nuevo = cambiarParada(plan, 0, "destino:dB", args);
  assert.equal(nuevo.paradas[0].id, "destino:dB");
  assert.equal(nuevo.cargaDestino, true);
  verificar(nuevo, args);
  // otra parada de la vuelta: sus alternativas son de ruta, nunca de destino
  assert.ok(alternativas(plan, 1, args).every((a) => !a.enDestino));
  // un cargador de ruta no puede ocupar el sitio de la carga en destino
  assert.equal(cambiarParada(plan, 0, "c75", args), null);
});

// ------------------------------------------------------------------------------------------------ 10. datos

test("10. datos/cargadores.json: ids únicos, lat/lon en España y precios null o número > 0", () => {
  assert.ok(Array.isArray(CARGADORES) && CARGADORES.length >= 29);
  const ids = new Set();
  for (const c of CARGADORES) {
    assert.ok(typeof c.id === "string" && c.id && !ids.has(c.id), `id repetido o vacío: ${c.id}`);
    ids.add(c.id);
    assert.ok(typeof c.nombre === "string" && c.nombre && typeof c.operador === "string" && c.operador, `${c.id}: nombre y operador`);
    assert.ok(c.lat > 35.9 && c.lat < 43.9 && c.lon > -9.4 && c.lon < 3.4, `${c.id}: fuera de la España peninsular (${c.lat}, ${c.lon})`);
    assert.ok(c.lat > 36 && c.lon > -9.5, `${c.id}: coordenadas`);
    assert.ok(Number.isFinite(c.potenciaKw) && c.potenciaKw > 0, `${c.id}: potenciaKw`);
    assert.ok(Number.isInteger(c.tomasCc) && c.tomasCc > 0, `${c.id}: tomasCc`);
    assert.deepEqual(Object.keys(c.precios).filter((k) => k !== "directo").sort(), PAGOS.filter((k) => k !== "directo").sort(), `${c.id}: precios con las cinco formas de pago (y «directo» solo si hay un dato real)`);
    assert.ok(c.precios.directo === undefined || (typeof c.precios.directo === "number" && c.precios.directo > 0) || esPrecioHorario(c.precios.directo), `${c.id}: precios.directo`);
    // un precio es null, un número > 0 o un precio horario válido (Zunder) con todos sus precios < 2
    for (const [k, v] of Object.entries(c.precios)) assert.ok(v === null || (typeof v === "number" && v > 0 && v < 2) || (esPrecioHorario(v) && precioMaximo(v) < 2), `${c.id}.${k} = ${JSON.stringify(v)}`);
    assert.ok(Object.values(c.precios).some((v) => v !== null), `${c.id}: sin ningún precio no sirve para nada`);
  }
  // Tesla solo con la app de Tesla; con la tarjeta Toyota no vale
  for (const c of CARGADORES.filter((x) => x.operador === "Tesla")) {
    assert.ok(c.precios.tesla_app > 0 && PAGOS.filter((p) => p !== "tesla_app" && p !== "directo").every((p) => c.precios[p] === null), c.id);
  }
  for (const c of CARGADORES.filter((x) => x.precios.zunder_app !== null)) assert.equal(c.operador, "Zunder", c.id);
});

test("10. datos/curva_carga.json: de 0 a 100 % cada 5 %, con kW > 0", () => {
  const pts = CURVA.puntos;
  assert.equal(pts.length, 21);
  pts.forEach(([x, y], i) => { assert.equal(x, i * 5); assert.ok(y > 0 && y <= 400); });
});

test("cargarDatosCarga: lee con la función que le den y avisa en castellano si falla", async () => {
  const d = await cargarDatosCarga(async (ruta) => leer(ruta));
  assert.equal(d.cargadores.length, CARGADORES.length);
  assert.equal(d.curva.puntos.length, 21);
  await assert.rejects(cargarDatosCarga(async () => { throw new Error("404"); }), (e) => e.servicio === "datos" && /cargadores/.test(e.mensaje));
  await assert.rejects(cargarDatosCarga(async () => ({})), (e) => e.servicio === "datos");
});

// ------------------------------------------------------------------------------------------------ 11. batería sin simular

test("11. el % reconstruido con la energía por tramo coincide con simular sin paradas (1e-9), también con recorte a 100 %", () => {
  const bajada = [...tramosSinteticos(60, { v: 120 }), ...tramosSinteticos(20, { dhTotal: -900, v: 90 }).map((x) => ({ ...x, km0: x.km0 + 60, alt: x.alt + 900 }))];
  // bajada al principio: saliendo al 100 % la batería se recorta a 100 % (el caso que obliga a copiar el recorte de simular)
  const bajadaPrimero = [...tramosSinteticos(20, { dhTotal: -900, v: 90, alt0: 900 }), ...tramosSinteticos(60, { v: 120 }).map((x) => ({ ...x, km0: x.km0 + 20 }))];
  for (const tramos of [ruta(150), bajada, bajadaPrimero]) {
    for (const soc0 of [100, 95, 60, 20]) {
      for (const esc of [{ dT: 0, dVientoKmh: 0 }, { dT: -5, dVientoKmh: 10 }]) {
        const r = simular({ tramos, P, crucero: 120, meteo, salidaMs: SAL, soc0, masaKg: masa(P), ...esc });
        const mio = socNodos(r.filas.map((f) => f.e), BAT, soc0);
        assert.equal(mio.length, r.socNodo.length);
        for (let i = 0; i < mio.length; i++) cerca(mio[i], r.socNodo[i], 1e-9, `nodo ${i}`);
      }
    }
  }
  // la prueba tiene sentido: con salida al 100 % y bajada la batería se recorta
  const r = simular({ tramos: bajadaPrimero, P, crucero: 120, meteo, salidaMs: SAL, soc0: 100, masaKg: masa(P) });
  assert.ok(r.socNodo.some((s, i) => i > 0 && Math.abs(s - 100) < 1e-9), "la batería llega al 100 % en la bajada");
});

test("un trayecto sin paradas da el mismo resultado que la simulación: llega por donde llega el escenario", () => {
  const a = caso({ gasto: 60, soc0: 95, cargadores: [] });
  assert.equal(planificar(a).paradas.length, 0);
  const b = caso({ gasto: 100, soc0: 95, cargadores: [], minimo: 0 });
  assert.equal(planificar(b).sinPlan, "sin_cargadores");
  cerca(planificar(a).llegadaPct, a.escenario.socFin, 1e-9);
});

// ------------------------------------------------------------------------------------------------ datos reales de ruta

test("ruta real Bilbao-Burgos con los cargadores reales: plan válido con cada forma de pago y solo con cargadores que valen", () => {
  const caso0 = leer("tests/casos/ruta_bilbao_burgos.json");
  const tramos = caso0.tramos;
  const ev = simularEscenarios({ tramos, P, velocidad: { relativa: 100 }, meteo: meteoFija({ T: 5, v: 0, d: 0, p: 0 }), salidaMs: SAL, soc0: 45, masaKg: masa(P) }).previsto;
  const a = { tramos, escenario: ev, soc0: 45, cargadores: CARGADORES, curva: CURVA, pago: "toyota_go", minimo: 20, P };
  assert.ok(!llega(ev, 20), "sin parar no llega con un 20 % de mínimo");
  for (const pago of PAGOS) {
    const plan = planificar({ ...a, pago });
    if (plan.sinPlan) { assert.ok(["sin_cargadores", "pago", "imposible"].includes(plan.sinPlan)); continue; }
    verificar(plan, a);
    for (const p of plan.paradas) {
      // el precio de la parada es el de la hora real de llegada (con reloj) del cargador: igual al de siempre si es un número
      assert.ok(p.precio > 0 && p.precio === precioDe(p.cargador, pago, p.llegadaMs), `${pago}: ${p.id}`);
      assert.ok(p.distanciaKm <= 3);
    }
    if (pago === "tesla_app") assert.ok(plan.paradas.every((p) => p.cargador.operador === "Tesla"));
    if (pago === "zunder_app") assert.ok(plan.paradas.every((p) => p.cargador.operador === "Zunder"));
    if (pago.startsWith("toyota")) assert.ok(plan.paradas.every((p) => p.cargador.operador !== "Tesla"));
  }
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 1, "con el 45 % no se llega de Bilbao a Burgos con un 20 % de margen: una parada");
  assert.ok(plan.paradas.every((p) => p.km > 0 && p.km < ev.km));
  assert.equal(planificar({ ...a, soc0: 35 }).sinPlan, "imposible", "con el 35 % no se llega ni al primer cargador con un 10 %");
});

// ------------------------------------------------------------------------------------------------ textos y formulario

test("textos de una parada y de los totales, como en el encargo", () => {
  const p = {
    cargador: { nombre: "Villagonzalo, El Alfoz", operador: "Zunder" }, km: 152.25, llegaPct: 12.4, salePct: 63.2, sobre80: false,
    kwhBateria: 37.4, minutosCarga: 19.2, euros: 28.5, desvioKm: 0.4,
  };
  assert.equal(sn(textoParada(p, 405).texto), "Villagonzalo, El Alfoz (Zunder) · km 152 de 405 · llegas con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 €");
  assert.equal(sn(textoParada({ ...p, desvioKm: 2.4 }, 405).texto), "Villagonzalo, El Alfoz (Zunder) · km 152 de 405 · llegas con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 € · desvío 2 km");
  assert.equal(sn(textoParada({ ...p, salePct: 91.2, sobre80: true }, 405).texto), "Villagonzalo, El Alfoz (Zunder) · km 152 de 405 · llegas con 12 % · cargas hasta el 92 %, más lenta por encima del 80 % · 37 kWh · 19 min · 28,50 €");
  assert.equal(textoParada({ ...p, cargador: { nombre: "X", operador: "Iberdrola | bp pulse" } }, 405).operador, "Iberdrola / bp pulse");
  assert.equal(sn(textoTotales({ paradas: [1, 2], minutosTotal: 275, minutosCargar: 38, euros: 52.4 })), "2 paradas · viaje 4 h 35 min (cargando 38 min) · 52,40 €");
  assert.equal(sn(textoTotales({ paradas: [1], minutosTotal: 60, minutosCargar: 20, euros: 10 })), "1 parada · viaje 1 h (cargando 20 min) · 10,00 €");
  // usuario, 28-nov: potencia del cargador y número de cargadores en cada parada y alternativa
  const alfoz = { ...p, cargador: { nombre: "Villagonzalo, El Alfoz", operador: "Zunder", potenciaKw: 360, tomasCc: 14 } };
  assert.equal(sn(textoParada(alfoz, 405).texto), "Villagonzalo, El Alfoz (Zunder) · 360 kW · 14 cargadores · km 152 de 405 · llegas con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 €");
  assert.equal(sn(textoAlternativa({ cargador: { nombre: "Pardilla", operador: "Moeve", potenciaKw: 150, tomasCc: 1 }, km: 253, desvioKm: 0, precio: 0.67 })), "Pardilla (Moeve) · 150 kW · 1 cargador · km 253 · sin desvío · 0,67 €/kWh");
  assert.equal(sn(textoAlternativa({ cargador: { nombre: "Burgos, Arlanzón", operador: "Iberdrola | bp pulse" }, km: 150.2, desvioKm: 2.4, precio: 0.61 })), "Burgos, Arlanzón (Iberdrola / bp pulse) · km 150 · desvío 2 km · 0,61 €/kWh");
  assert.match(sn(textoAlternativa({ cargador: { nombre: "X", operador: "Y" }, km: 5, desvioKm: 0.1, precio: 0.6 })), /sin desvío · 0,60 €\/kWh$/);
  assert.equal(nombrePago("tesla_app"), "App de Tesla");
  assert.deepEqual(PAGOS.map(nombrePago), ["Pago directo en el cargador", "Tarjeta Toyota Go", "Tarjeta Toyota Active", "Tarjeta Toyota Active+", "App de Zunder", "App de Tesla"]);
});

test("«cargas hasta» nunca pasa de 80 % cuando el tope es 80, ni «llegas con» redondea hacia arriba", () => {
  const a = caso({ gasto: 100, soc0: 70, cargadores: [cargador("m", en(100, 50))], minimo: 25 });
  const plan = planificar(a);
  const t = sn(textoParada(plan.paradas[0], a.escenario.km, { salidaMs: SAL }).texto);
  assert.match(t, /cargas hasta (\d+) %/);
  assert.ok(Number(/cargas hasta (\d+) %/.exec(t)[1]) <= 80);
  const llega = Number(/llegas a las \d\d:\d\d con (\d+) %/.exec(t)[1]);
  assert.ok(llega <= plan.paradas[0].llegaPct + 1e-9 && llega >= MARGEN_DEFECTO);
});

test("línea de órdenes: --planificar no lleva valor (se acepta sin efecto) y --pago ya no existe: el mensaje manda a --redes y --tarjetas", () => {
  assert.equal(leerArgumentos(["--planificar"]).planificar, true);
  assert.throws(() => leerArgumentos(["--planificar", "--pago", "tesla_app"]), /--pago ya no existe.*--redes.*--tarjetas/);
  assert.throws(() => leerArgumentos(["--pago", "efectivo"]), /--pago ya no existe/);
  // --planificar no se come el siguiente argumento
  assert.equal(leerArgumentos(["--planificar", "--soc", "80"]).soc, "80");
});

test("carga en el destino: un cargador a ~6 km del destino entra como carga en destino (radio de 10 km) pero no como parada de ruta (radio de 3 km)", () => {
  const gasto = 100;
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("lejano", en(gasto, 100), { off: 6, precios: { toyota_go: 0.5 } })];
  const args = casoVuelta({ gasto, soc0: 13, cargadores });
  assert.equal(cercanos(args.tramos, [cargadores[1]]).length, 0, "a 6 km no es candidato en ruta");
  const v = planificar(args);
  assert.ok(!v.sinPlan);
  assert.equal(v.paradas[0].enDestino, true);
  assert.equal(v.paradas[0].cargador.id, "lejano");
  assert.ok(v.paradas[0].distanciaKm > 5.5 && v.paradas[0].distanciaKm < 6.5);
  cerca(v.paradas[0].desvioKm, 2 * 1.3 * v.paradas[0].distanciaKm, 1e-12);
  verificar(v, args);
  assert.match(sn(textoParada(v.paradas[0], args.escenario.km).texto), /^Carga en el destino, antes de volver: Cargador lejano \(Prueba\) · 350 kW · 4 cargadores · desvío 16 km · llegas a las \d\d:\d\d con \d+ % · /);
  // a 10,5 km ya no entra
  assert.equal(planificar(casoVuelta({ gasto, soc0: 13, cargadores: [cargadores[0], cargador("fuera", en(gasto, 100), { off: 10.5 })] })).sinCargaDestino, true);
  assert.equal(sn(textoParada({ cargador: { nombre: "X", operador: "Y" }, enDestino: true, desvioKm: 13.4, llegaPct: 9.2, salePct: 62, kwhBateria: 30, minutosCarga: 20, euros: 20 }, 400).detalle).split(" · ")[0], "desvío 13 km");
});
test("favoritos: «Pasando por» va al primer campo libre; sin hueco no hay dónde; el nombre vacío es el del sitio", () => {
  const l = { nombre: "A", lat: 1, lon: 2 };
  assert.equal(indiceHuecoPor([]), 0);
  assert.equal(indiceHuecoPor([l]), 1);
  assert.equal(indiceHuecoPor([null, l]), 0, "un campo vacío que ya está en pantalla se usa antes de añadir otro");
  assert.equal(indiceHuecoPor([l, null]), 1);
  assert.equal(indiceHuecoPor([l, l]), -1, "con 2 puntos llenos no hay hueco");
  assert.equal(indiceHuecoPor([l], 1), -1);
  assert.deepEqual(lugarDeFavorito({ id: "x", nombre: "Casa", detalle: "Calle 1", lat: 3, lon: 4, creado: 5 }), { nombre: "Casa", detalle: "Calle 1", lat: 3, lon: 4 });
  assert.equal(lugarDeFavorito({ nombre: "Casa", lat: 3, lon: 4 }).detalle, "");
  assert.equal(nombreDeFavorito("", { nombre: "Catedral de Burgos" }), "Catedral de Burgos");
  assert.equal(nombreDeFavorito("   ", { nombre: "Catedral de Burgos" }), "Catedral de Burgos");
  assert.equal(nombreDeFavorito("  CEE ", { nombre: "Catedral de Burgos" }), "CEE");
  assert.equal(nombreDeFavorito(undefined, { nombre: "X" }), "X");
});

test("nunca un cargador de menos de 50 kW ni sin dato de potencia (usuario, 28-nov)", () => {
  const gasto = 100;
  const cargadores = [cargador("lento", en(gasto, 50), { potencia: 22 }), cargador("sin-dato", en(gasto, 50), { potencia: null }), cargador("justo", en(gasto, 52), { potencia: 50 })];
  const ids = candidatos({ tramos: caso({ gasto, soc0: 70, cargadores }).tramos }, cargadores, "toyota_go").map((c) => c.id);
  assert.deepEqual(ids, ["justo"]);
});

// ------------------------------------------------------------------------------------------------ potencia mínima del cargador (usuario, 28-nov)

test("potencia mínima: escalones 50, 100, 150, 200 y 300 kW; 50 por defecto y como suelo", () => {
  assert.deepEqual(POTENCIAS_MIN, [50, 100, 150, 200, 300]);
  assert.equal(POTENCIA_MIN_KW, 50);
  const tramos = ruta(300);
  const lista = [cargador("p40", 100, { potencia: 40 }), cargador("p50", 110, { potencia: 50 }), cargador("p100", 120, { potencia: 100 }),
    cargador("p150", 130, { potencia: 150 }), cargador("p300", 140, { potencia: 300 }), cargador("sin", 150, { potencia: null })];
  assert.deepEqual(cercanos(tramos, lista).map((x) => x.id), ["p50", "p100", "p150", "p300"], "por defecto, 50 kW; sin dato de potencia, fuera");
  assert.deepEqual(cercanos(tramos, lista, 150).map((x) => x.id), ["p150", "p300"]);
  assert.deepEqual(cercanos(tramos, lista, 30).map((x) => x.id), ["p50", "p100", "p150", "p300"], "nunca por debajo de 50 kW");
  assert.deepEqual(candidatos({ tramos }, lista, "toyota_go", 200).map((x) => x.id), ["p300"]);
  assert.ok(potenciaValida({ potenciaKw: 100 }, 100) && !potenciaValida({ potenciaKw: 99 }, 100) && !potenciaValida({ potenciaKw: 49 }));
});

test("potencia mínima: sin cargadores que lleguen a ella, el motivo es «potencia»", () => {
  const gasto = 100;
  const args = caso({ gasto, soc0: 70, cargadores: [cargador("lento", en(gasto, 50), { potencia: 100 })] });
  assert.equal(planificar(args).paradas[0].id, "lento", "con 50 kW por defecto, el de 100 kW vale");
  assert.equal(planificar({ ...args, potenciaMin: 100 }).paradas[0].id, "lento", "con 100 kW también");
  const p = planificar({ ...args, potenciaMin: 150 });
  assert.equal(p.sinPlan, "potencia");
  // sin ningún cargador en la ruta, el motivo sigue siendo «sin cargadores», aunque la potencia mínima esté subida
  assert.equal(planificar({ ...args, cargadores: [], potenciaMin: 150 }).sinPlan, "sin_cargadores");
});

test("potencia mínima: el plan, las alternativas y el cambio de parada solo usan cargadores que llegan a ella", () => {
  const gasto = 100;
  const cargadores = [cargador("c100", en(gasto, 48), { potencia: 100 }), cargador("c350", en(gasto, 50)), cargador("c120", en(gasto, 52), { potencia: 120 })];
  const base = caso({ gasto, soc0: 70, cargadores });
  const plan = planificar(base);
  assert.ok(alternativas(plan, 0, base).length >= 1, "con 50 kW sí hay alternativas");
  const args = { ...base, potenciaMin: 150 };
  const e = planificar(args);
  assert.deepEqual(e.paradas.map((p) => p.id), ["c350"]);
  assert.deepEqual(alternativas(e, 0, args).map((a) => a.id), [], "ni el de 100 ni el de 120 kW salen como alternativa");
  assert.equal(cambiarParada(e, 0, "c100", args), null, "no se puede cambiar a uno de menos potencia");
  // la ida respeta la potencia mínima: con solo cargadores de 100 y 120 kW y 150 pedidos, no hay plan
  const lentos = { ...base, cargadores: cargadores.filter((c) => c.potenciaKw < 150) };
  assert.ok(!planificar(lentos).sinPlan, "con 50 kW, la ida tiene plan");
  assert.equal(planificar({ ...lentos, potenciaMin: 150 }).sinPlan, "potencia");
});
// ------------------------------------------------------------------------------------------------ cargadores en el sitio (usuario, 11-dic)

const conTomas = (c, n) => ({ ...c, tomasCc: n });

test("cargadores en el sitio: opciones 1, 2, 4 y 8; 2 por defecto; sin dato de tomas cuenta 1", () => {
  assert.deepEqual(TOMAS_MIN, [1, 2, 4, 8]);
  assert.equal(TOMAS_MIN_DEFECTO, 2);
  const tramos = ruta(300);
  const lista = [conTomas(cargador("t1", 100), 1), conTomas(cargador("t2", 110), 2), conTomas(cargador("t4", 120), 4), conTomas(cargador("t8", 130), 8),
    conTomas(cargador("sin", 140), undefined), conTomas(cargador("nulo", 150), null), conTomas(cargador("texto", 160), "8"), conTomas(cargador("nan", 170), NaN)];
  assert.deepEqual(cercanos(tramos, lista).map((x) => x.id), ["t2", "t4", "t8"], "por defecto, 2 o más; sin dato numérico, 1 (fuera)");
  assert.deepEqual(cercanos(tramos, lista, 50, 1).map((x) => x.id), lista.map((x) => x.id), "con 1 entran todos, también los que no tienen dato");
  assert.deepEqual(cercanos(tramos, lista, 50, 4).map((x) => x.id), ["t4", "t8"]);
  assert.deepEqual(cercanos(tramos, lista, 50, 8).map((x) => x.id), ["t8"]);
  assert.deepEqual(candidatos({ tramos }, lista, "toyota_go").map((x) => x.id), ["t2", "t4", "t8"], "candidatos: también 2 por defecto");
  assert.deepEqual(candidatos({ tramos }, lista, "toyota_go", 50, {}, 4).map((x) => x.id), ["t4", "t8"]);
  assert.ok(tomasValida({ tomasCc: 4 }, 4) && !tomasValida({ tomasCc: 3 }, 4) && tomasValida({}, 1) && !tomasValida({}, 2) && tomasValida({ tomasCc: 0 }, 1) && !tomasValida({ tomasCc: 0 }, 2));
  assert.equal(tomasDe({ tomasCc: 6 }), 6);
  assert.equal(tomasDe({}), 1);
  // el filtro de potencia sigue a lo suyo: los dos se combinan
  const dos = [conTomas(cargador("lento-muchos", 100, { potencia: 60 }), 8), conTomas(cargador("rapido-uno", 110, { potencia: 350 }), 1), conTomas(cargador("ambos", 120, { potencia: 350 }), 4)];
  assert.deepEqual(cercanos(tramos, dos, 150, 2).map((x) => x.id), ["ambos"]);
});

test("cargadores en el sitio: el plan por defecto deja fuera los sitios con un solo cargador; con «1 o más» vuelven", () => {
  const gasto = 100;
  const unico = conTomas(cargador("unico", en(gasto, 50)), 1);
  const doble = conTomas(cargador("doble", en(gasto, 55)), 2);
  const args = caso({ gasto, soc0: 70, cargadores: [unico, doble] });
  assert.deepEqual(planificar(args).paradas.map((p) => p.id), ["doble"], "sin tomasMin rige el 2 por defecto");
  assert.deepEqual(planificar({ ...args, tomasMin: 2 }).paradas.map((p) => p.id), ["doble"]);
  assert.deepEqual(planificar(args), planificar(caso({ gasto, soc0: 70, cargadores: [doble] })), "por defecto es como si el de una toma no existiera");
  assert.equal(planificar({ ...caso({ gasto, soc0: 70, cargadores: [unico] }), tomasMin: 1 }).paradas[0].id, "unico", "con 1 vuelve");
  assert.ok(cercanos(args.tramos, args.cargadores, 50, 1).some((x) => x.id === "unico"));
  // sin dato de tomas (ni en el sitio de la lista ni en el censo), el sitio cuenta 1
  const sinDato = { ...cargador("sin-dato", en(gasto, 50)), tomasCc: undefined };
  const solo = caso({ gasto, soc0: 70, cargadores: [sinDato] });
  assert.equal(planificar(solo).sinPlan, "tomas");
  assert.equal(planificar({ ...solo, tomasMin: 1 }).paradas[0].id, "sin-dato");
});

test("cargadores en el sitio: sin sitios que lleguen a él, el motivo es «tomas»", () => {
  const gasto = 100;
  const args = caso({ gasto, soc0: 70, cargadores: [conTomas(cargador("uno", en(gasto, 50)), 1)] });
  const p = planificar(args);
  assert.equal(p.sinPlan, "tomas");
  assert.equal(planificar({ ...args, tomasMin: 8 }).sinPlan, "tomas");
  assert.equal(planificar({ ...args, tomasMin: 1 }).paradas[0].id, "uno", "con 1 hay plan");
  // sin ningún cargador en la ruta, el motivo sigue siendo «sin cargadores», aunque se pidan muchas tomas
  assert.equal(planificar({ ...args, cargadores: [], tomasMin: 8 }).sinPlan, "sin_cargadores");
  assert.equal(planificar({ ...args, cargadores: [], tomasMin: 8, potenciaMin: 150 }).sinPlan, "sin_cargadores");
});

test("cargadores en el sitio y potencia mínima: el motivo es el filtro cuya relajación sola da sitios; si solo aflojando los dos, un mensaje para los dos", () => {
  const gasto = 100;
  const lista = (...xs) => caso({ gasto, soc0: 70, cargadores: xs });
  // solo la potencia lo impide (el sitio tiene tomas de sobra): «potencia»
  const soloPotencia = planificar({ ...lista(conTomas(cargador("a", en(gasto, 50), { potencia: 100 }), 8)), potenciaMin: 150, tomasMin: 4 });
  assert.equal(soloPotencia.sinPlan, "potencia");
  // solo las tomas lo impiden (la potencia llega): «tomas»
  const soloTomas = planificar({ ...lista(conTomas(cargador("a", en(gasto, 50), { potencia: 350 }), 1)), potenciaMin: 150, tomasMin: 4 });
  assert.equal(soloTomas.sinPlan, "tomas");
  // uno cumple la potencia con una toma y otro tiene tomas con poca potencia: solo aflojando los dos hay sitios
  const ambos2 = planificar({ ...lista(conTomas(cargador("lento-uno", en(gasto, 50), { potencia: 60 }), 1)), potenciaMin: 150, tomasMin: 4 });
  assert.equal(ambos2.sinPlan, "potencia_tomas");
  // si cualquiera de los dos por sí solo bastaría («rapido» con 1 toma si se aflojan las tomas; «muchos» con 100 kW si se afloja la potencia), manda la potencia (el motivo de siempre)
  const cualquiera = planificar({ ...lista(conTomas(cargador("muchos", en(gasto, 50), { potencia: 100 }), 8), conTomas(cargador("rapido", en(gasto, 52), { potencia: 350 }), 1)), potenciaMin: 150, tomasMin: 4 });
  assert.equal(cualquiera.sinPlan, "potencia");
  // y con los filtros en su valor mínimo no hay motivo de filtro: «sin cargadores»
  assert.equal(planificar({ ...lista(), tomasMin: 1 }).sinPlan, "sin_cargadores");
});

test("cargadores en el sitio: el plan, las alternativas y el cambio de parada solo usan sitios con las tomas pedidas", () => {
  const gasto = 100;
  const cargadores = [conTomas(cargador("c1", en(gasto, 48)), 1), conTomas(cargador("c2", en(gasto, 50)), 2), conTomas(cargador("c8", en(gasto, 52)), 8)];
  const base = caso({ gasto, soc0: 70, cargadores });
  const plan = planificar(base);
  const args = { ...base, tomasMin: 8 };
  const e = planificar(args);
  assert.deepEqual(e.paradas.map((p) => p.id), ["c8"]);
  assert.deepEqual(alternativas(e, 0, args).map((a) => a.id), [], "ni el de 1 ni el de 2 salen como alternativa");
  assert.equal(cambiarParada(e, 0, "c2", args), null, "no se puede cambiar a un sitio con menos tomas");
  assert.deepEqual(alternativas(plan, 0, base).map((a) => a.id).filter((id) => id === "c1"), [], "con 2 por defecto el de 1 toma no sale");
  assert.ok(alternativas(plan, 0, base).map((a) => a.id).length >= 1);
  const todos = { ...base, tomasMin: 1 };
  assert.ok(alternativas(planificar(todos), 0, todos).length >= 2, "con 1 sí salen los de una toma");
  // la ida lo respeta: con solo sitios de 1 y 2 tomas y 8 pedidas, no hay plan
  const pocos = { ...base, cargadores: cargadores.filter((c) => c.tomasCc < 8) };
  assert.ok(!planificar(pocos).sinPlan, "con 2 por defecto, la ida tiene plan");
  assert.equal(planificar({ ...pocos, tomasMin: 8 }).sinPlan, "tomas");
});
test("cargadores en el sitio: la carga en el destino también lo respeta", () => {
  const gasto = 100;
  const dA = conTomas(cargador("dA", en(gasto, 100), { off: 6, potencia: 350 }), 1);
  const dB = conTomas(cargador("dB", en(gasto, 100), { off: 8, potencia: 100 }), 4);
  const cargadores = [conTomas(cargador("c50", en(gasto, 50)), 4), dA, dB, conTomas(cargador("c75", en(gasto, 75)), 4)];
  const args = casoVuelta({ gasto, soc0: 14, cargadores });
  assert.equal(planificar({ ...args, tomasMin: 1 }).paradas[0].id, "destino:dA", "sin filtro, el mejor cargador de destino es el de una toma");
  const e = planificar(args);
  assert.equal(e.paradas[0].id, "destino:dB", "por defecto, el de una toma no vale ni para la carga en el destino");
  assert.deepEqual(alternativas(e, 0, args).map((a) => a.id), [], "ni sale como alternativa");
  assert.equal(cambiarParada(e, 0, "destino:dA", args), null);
  // si ningún cargador de destino llega al mínimo, no hay carga en el destino
  const sin = planificar({ ...args, tomasMin: 8 });
  assert.ok(!(sin.paradas ?? []).some((p) => p.enDestino));
});

test("CLI: --potencia-min y --tomas-min (uno de las opciones; por defecto, los de la página; sin --planificar también)", () => {
  assert.equal(potenciaMinDeArgumentos(leerArgumentos(["--planificar"])), POTENCIA_MIN_KW);
  assert.equal(tomasMinDeArgumentos(leerArgumentos(["--planificar"])), TOMAS_MIN_DEFECTO);
  assert.equal(tomasMinDeArgumentos(leerArgumentos([])), 2, "sin flag no hace falta --planificar");
  for (const kw of POTENCIAS_MIN) assert.equal(potenciaMinDeArgumentos(leerArgumentos(["--planificar", "--potencia-min", String(kw)])), kw);
  for (const n of TOMAS_MIN) assert.equal(tomasMinDeArgumentos(leerArgumentos(["--planificar", "--tomas-min", String(n)])), n);
  assert.throws(() => tomasMinDeArgumentos(leerArgumentos(["--planificar", "--tomas-min", "3"])), /--tomas-min/);
  assert.throws(() => tomasMinDeArgumentos(leerArgumentos(["--planificar", "--tomas-min", "mucho"])), /no es un número/);
  assert.equal(tomasMinDeArgumentos(leerArgumentos(["--tomas-min", "4"])), 4);
  assert.throws(() => potenciaMinDeArgumentos(leerArgumentos(["--planificar", "--potencia-min", "120"])), /--potencia-min/);
  assert.equal(potenciaMinDeArgumentos(leerArgumentos(["--potencia-min", "100"])), 100);
  assert.throws(() => leerArgumentos(["--tomas-min"]), /Falta el valor/);
});

test("datos reales: todos los sitios revisados tienen un número de cargadores y con 2 por defecto solo queda fuera el de una toma", () => {
  assert.ok(CARGADORES.every((c) => typeof c.tomasCc === "number" && c.tomasCc >= 1));
  const fuera = CARGADORES.filter((c) => !tomasValida(c)).map((c) => c.id);
  assert.deepEqual(fuera, CARGADORES.filter((c) => c.tomasCc === 1).map((c) => c.id));
});

// ------------------------------------------------------------------------------------------------ «Prioridad»: «tiempo» y «paradas» (Plan 03, usuario, 16-dic)

// Mismo trayecto que el de «cargar por encima del 80 %»: cargadores a un 30, un 50 y un 70 % del gasto, el del medio con la potencia que se diga.
// Con el del medio a 80 kW: 2 paradas rápidas al 80 % (287,4 min) frente a 1 parada al 100 % (290,2 min); con él a 50 kW, la parada única tarda 311,1 min.
const casoParadas = (potenciaMedio) => {
  const gasto = 100;
  return caso({ gasto, soc0: 70, minimo: 35, cargadores: [cargador("a", en(gasto, 30)), cargador("b", en(gasto, 50), { potencia: potenciaMedio }), cargador("c", en(gasto, 70))] });
};
const ids = (p) => p.paradas.map((x) => x.id);

test("prioridad: «tiempo» (por defecto) y «paradas»; la puntuación es el tiempo mostrado y nada de penalizaciones de 10/20/40 min", () => {
  assert.deepEqual(PRIORIDADES, ["tiempo", "paradas"]);
  assert.equal(PRIORIDAD_DEFECTO, "tiempo");
  assert.equal(PENALIZACION_TARJETA_MIN, 10);
  assert.equal(MIN_POR_PARADA, 10, "lo que se muestra por parada no cambia");
  const p = { minutosTotal: 100, paradas: [{ conTarjeta: true }, { conTarjeta: false }] };
  assert.equal(puntuacion(p), 100, "el tiempo mostrado");
  assert.equal(puntuacion(p, false), 100);
  assert.equal(puntuacion(p, true), 110, "con tarjetas en modo flexible, +10 min por la parada donde no vale ninguna");
});

test("prioridad: «tiempo» da el plan que llega antes (el de siempre) y «paradas» el de menos paradas y, entre esos, el más rápido; cada uno trae el plan de la otra", () => {
  // cargador del medio a 80 kW: 2 paradas (a, c) al 80 % tardan 287,4 min; 1 parada (b) al 100 %, 290,2 min
  const a80 = casoParadas(80);
  const t80 = planificar(a80);
  const p80 = planificar({ ...a80, prioridad: "paradas" });
  assert.deepEqual(planificar({ ...a80, prioridad: "tiempo" }), t80, "«tiempo» es lo de por defecto");
  assert.deepEqual(ids(t80), ["a", "c"]);
  assert.deepEqual(ids(p80), ["b"]);
  cerca(t80.minutosTotal, 287.401, 0.001);
  cerca(p80.minutosTotal, 290.236, 0.001);
  assert.equal(t80.topeUsado, TOPE_CARGA);
  assert.equal(p80.topeUsado, 100);
  assert.deepEqual(t80.otra, { prioridad: "paradas", paradas: 1, minutosTotal: p80.minutosTotal, ids: ["b"] });
  assert.deepEqual(p80.otra, { prioridad: "tiempo", paradas: 2, minutosTotal: t80.minutosTotal, ids: ["a", "c"] });
  // cargador del medio a 50 kW: la parada única al 100 % tarda 311,1 min
  const a50 = casoParadas(50);
  const t50 = planificar(a50);
  const p50 = planificar({ ...a50, prioridad: "paradas" });
  assert.deepEqual(ids(t50), ["a", "c"]);
  assert.deepEqual(ids(p50), ["b"]);
  cerca(p50.minutosTotal, 311.088, 0.001);
  assert.ok(p50.minutosTotal - t50.minutosTotal > 20, "«paradas» acepta 23 min más para una parada menos");
  // «paradas» nunca tiene más paradas que «tiempo»; lo mostrado es siempre el tiempo real
  for (const [p, a] of [[t80, a80], [p80, a80], [t50, a50], [p50, a50]]) {
    verificar(p, a);
    assert.equal(p.minutosGestion, MIN_POR_PARADA * p.paradas.length);
    cerca(p.minutosTotal, p.minutosConducir + p.minutosCargar + p.minutosDesvio + p.minutosGestion, 1e-6);
  }
  assert.ok(p80.paradas.length <= t80.paradas.length && p50.paradas.length <= t50.paradas.length);
});

test("prioridad: cuando un mismo plan es el más rápido y el de menos paradas, no hay otro (`otra` null); sin paradas tampoco", () => {
  const gasto = 100;
  const a = caso({ gasto, soc0: 70, minimo: 25, cargadores: [10, 48, 50, 55, 90].map((p) => cargador(`c${p}`, en(gasto, p))) });
  for (const prioridad of PRIORIDADES) {
    const p = planificar({ ...a, prioridad });
    assert.equal(p.paradas.length, 1);
    assert.equal(p.otra, null, prioridad);
  }
  assert.deepEqual(planificar({ ...a, prioridad: "tiempo" }), planificar(a), "explícito = por defecto");
  const sin = planificar(caso({ gasto: 30, soc0: 100, minimo: 0, cargadores: [cargador("x", en(30, 50))] }));
  assert.equal(sin.paradas.length, 0);
  assert.equal(sin.otra, null);
});

test("prioridad: se valida, y en la ruta real Bilbao-Burgos las dos dan el mismo plan de una parada", () => {
  const a = casoParadas(80);
  assert.throws(() => planificar({ ...a, prioridad: "pocas" }), /Prioridad/);
  assert.throws(() => planificar({ ...a, menosParadas: "minimas", prioridad: "otra" }), /Prioridad/);
  const tramos = leer("tests/casos/ruta_bilbao_burgos.json").tramos;
  const ev = simularEscenarios({ tramos, P, velocidad: { relativa: 100 }, meteo: meteoFija({ T: 5, v: 0, d: 0, p: 0 }), salidaMs: SAL, soc0: 45, masaKg: masa(P) }).previsto;
  const real = { tramos, escenario: ev, soc0: 45, cargadores: CARGADORES, curva: CURVA, pago: "toyota_go", minimo: 20, P };
  assert.deepEqual(ids(planificar(real)), ["zunder-pancorbo"]);
  assert.deepEqual(ids(planificar({ ...real, prioridad: "paradas" })), ["zunder-pancorbo"]);
  // «Cambiar» recalcula con las paradas que se eligen a mano: la prioridad solo decide la propuesta inicial
  const t = { ...a, prioridad: "tiempo" };
  const cambiado = cambiarParada(planificar(t), 0, "b", t);
  assert.ok(cambiado === null || cambiado.paradas.some((p) => p.id === "b"), "si cabe, la parada elegida está en el plan");
});

test("CLI: --prioridad tiempo|paradas (por defecto «tiempo»); --paradas de antes se convierte (rapido y equilibrado → tiempo, minimas → paradas)", () => {
  assert.equal(prioridadDeArgumentos(leerArgumentos([])), "tiempo");
  for (const n of PRIORIDADES) assert.equal(prioridadDeArgumentos(leerArgumentos(["--prioridad", n])), n);
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--prioridad", "PARADAS"])), "paradas");
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--paradas", "rapido"])), "tiempo");
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--paradas", "equilibrado"])), "tiempo");
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--paradas", "MINIMAS"])), "paradas");
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--paradas", "paradas"])), "paradas");
  assert.throws(() => prioridadDeArgumentos(leerArgumentos(["--prioridad", "pocas"])), /--prioridad: «pocas» no es ninguna de tiempo, paradas/);
  assert.throws(() => prioridadDeArgumentos(leerArgumentos(["--paradas", "pocas"])), /--paradas: «pocas» no es ninguno de rapido, equilibrado, minimas/);
  assert.throws(() => prioridadDeArgumentos(leerArgumentos(["--prioridad", "tiempo", "--paradas", "minimas"])), /se contradicen/);
  assert.equal(prioridadDeArgumentos(leerArgumentos(["--prioridad", "paradas", "--paradas", "minimas"])), "paradas", "la misma cosa dicha dos veces no choca");
  assert.throws(() => leerArgumentos(["--paradas"]), /Falta el valor/);
});

// ------------------------------------------------------------------------------------------------ reloj: horas de llegada y salida de cada parada

const MS_MIN = 60000;
const hasta1ms = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1, `${msg}: ${a} ≠ ${b}`);

/** Reloj de un plan a mano: la ruta de prueba va a 100 km/h fijos, así que conducir hasta el km k son k/100 h; sin mirar `tNodo`. */
function relojAMano(plan, salidaMs) {
  let previos = 0; // minutos de las paradas anteriores: desvío entero + carga + gestión
  return plan.paradas.map((p) => {
    const desvio = (p.desvioKm / V_DESVIO_KMH) * 60;
    const conducir = (p.km / 100) * 60;
    const llegada = salidaMs + (conducir + previos + desvio / 2) * MS_MIN; // la mitad del desvío de esta va antes de enchufar
    const salida = llegada + (p.minutosCarga + MIN_POR_PARADA) * MS_MIN; // la otra mitad va ya de vuelta a la ruta
    previos += desvio + p.minutosCarga + MIN_POR_PARADA;
    return { llegada, salida };
  });
}

function comprobarReloj(plan, salidaMs) {
  assert.equal(plan.salidaMs, salidaMs);
  const mano = relojAMano(plan, salidaMs);
  plan.paradas.forEach((p, i) => {
    hasta1ms(p.llegadaMs, mano[i].llegada, `llegada a la parada ${i}`);
    hasta1ms(p.salidaMs, mano[i].salida, `salida de la parada ${i}`);
    // lo que pasa en el cargador: cargar y la gestión (el desvío es de camino)
    hasta1ms(p.salidaMs - p.llegadaMs, (p.minutosCarga + MIN_POR_PARADA) * MS_MIN, `tiempo en la parada ${i}`);
    if (i > 0) assert.ok(p.llegadaMs > plan.paradas[i - 1].salidaMs, "las paradas van en orden en el reloj");
  });
  // invariante: la llegada al destino es la salida más el tiempo total del plan
  hasta1ms(plan.llegadaMs, salidaMs + plan.minutosTotal * MS_MIN, "llegada al destino");
  if (plan.paradas.length) assert.ok(plan.llegadaMs > plan.paradas.at(-1).salidaMs);
}

test("reloj: dos paradas, cada llegadaMs y salidaMs cuadran con el cálculo a mano y la llegada es salida + minutosTotal", () => {
  const gasto = 180;
  // cargadores a 1 y 2,5 km de la ruta, para que cada desvío tenga su tiempo
  const pos = [50, 55, 60, 65, 70, 75, 115, 120, 125, 130]; // % del gasto: como en «8. cambiarParada», con alternativas para cada parada
  const cargadores = pos.map((p, i) => cargador(`c${p}`, kmPara(p), { off: i % 2 ? 2.5 : 1 }));
  const a = caso({ gasto, soc0: 90, cargadores });
  const plan = planificar(a);
  assert.equal(plan.paradas.length, 2);
  assert.ok(plan.paradas.every((p) => p.desvioKm > 0), "cada parada tiene su desvío");
  assert.equal(a.escenario.salidaMs, SAL);
  comprobarReloj(plan, SAL);
  // la primera llegada, a mano y sin fórmulas del plan: km / 100 h al volante + media vuelta de desvío (desvioKm / 40 km/h)
  const p0 = plan.paradas[0];
  hasta1ms(p0.llegadaMs - SAL, (p0.km / 100) * 3600000 + (p0.desvioKm / 40) * 1800000, "primera llegada");
  // «Cambiar» una parada recalcula también el reloj
  const alts = alternativas(plan, 0, a);
  assert.ok(alts.length >= 1);
  const nuevo = cambiarParada(plan, 0, alts[0].id, a);
  assert.ok(nuevo);
  comprobarReloj(nuevo, SAL);
  comprobarReloj(alts[0].plan, SAL);
  // sin paradas (llega directo): la llegada es la salida más conducir
  const directo = planificar(caso({ gasto: 40, soc0: 90, cargadores }));
  assert.equal(directo.paradas.length, 0);
  hasta1ms(directo.llegadaMs - SAL, directo.minutosConducir * MS_MIN, "sin paradas");
});

test("reloj: una salida distinta mueve todas las horas lo mismo", () => {
  const gasto = 180;
  const cargadores = [10, 30, 45, 60, 80, 100, 120, 140].map((p) => cargador(`c${p}`, en(gasto, (p / 180) * 100), { off: 1 }));
  const a = caso({ gasto, soc0: 90, cargadores });
  const base = planificar(a);
  const tarde = planificar({ ...a, escenario: { ...a.escenario, salidaMs: SAL + 5 * 3600000 } });
  comprobarReloj(tarde, SAL + 5 * 3600000);
  base.paradas.forEach((p, i) => hasta1ms(tarde.paradas[i].llegadaMs - p.llegadaMs, 5 * 3600000, `parada ${i}`));
});

test("reloj: la carga en el destino de la vuelta llega a la salida de la vuelta más media vuelta de desvío", () => {
  const gasto = 100;
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("dest", en(gasto, 100), { off: 6, precios: { toyota_go: 0.55 } })];
  const v = planificar(casoVuelta({ gasto, soc0: 13, cargadores }));
  assert.equal(v.paradas[0].enDestino, true);
  const d = v.paradas[0];
  hasta1ms(d.llegadaMs, SAL + (d.desvioKm / V_DESVIO_KMH) * 30 * MS_MIN, "llegada a la carga en el destino");
  hasta1ms(d.salidaMs - d.llegadaMs, (d.minutosCarga + MIN_POR_PARADA) * MS_MIN, "carga y gestión");
  comprobarReloj(v, SAL);
  // la parada de ruta de la vuelta va después, con lo ya gastado en la carga del destino
  assert.ok(v.paradas.length === 1 || v.paradas[1].llegadaMs > d.salidaMs);
});
test("reloj: sin `salidaMs` (o sin `tNodo`) en el escenario, los campos del reloj son null, nada falla y los textos son los de siempre", () => {
  const gasto = 180;
  const cargadores = [50, 55, 60, 65, 70, 75, 115, 120, 125, 130].map((p) => cargador(`c${p}`, kmPara(p)));
  const a = caso({ gasto, soc0: 90, cargadores });
  const { salidaMs, ...sinSalida } = a.escenario;
  const { tNodo, ...sinTNodo } = a.escenario;
  for (const escenario of [sinSalida, sinTNodo, { ...a.escenario, salidaMs: NaN }, { ...a.escenario, tNodo: [] }]) {
    const plan = planificar({ ...a, escenario });
    assert.equal(plan.paradas.length, 2);
    assert.equal(plan.llegadaMs, null);
    assert.equal(plan.salidaMs, null);
    for (const p of plan.paradas) { assert.equal(p.llegadaMs, null); assert.equal(p.salidaMs, null); }
    assert.ok(cambiarParada(plan, 0, alternativas(plan, 0, { ...a, escenario })[0].id, { ...a, escenario }));
    const x = textosDe(plan, a.escenario.km);
    for (const p of x.paradas) assert.match(sn(p.texto), / · llegas con \d+ % · cargas hasta /);
    assert.match(sn(x.totales), /^2 paradas · viaje .* \(cargando .*\) · \d+,\d\d €$/);
  }
  // el mismo plan, con reloj: solo cambian las dos frases
  const con = textosDe(planificar(a), a.escenario.km);
  const sin = textosDe(planificar({ ...a, escenario: sinSalida }), a.escenario.km);
  assert.equal(sn(con.paradas[0].texto).replace(/ a las \d\d:\d\d con/, " con"), sn(sin.paradas[0].texto));
  assert.equal(sn(con.totales).replace(/ · llegada hacia las \d\d:\d\d$/, ""), sn(sin.totales));
  // sin plan, sin llegada
  assert.equal(planificar({ ...a, cargadores: [] }).llegadaMs, null);
});

// ------------------------------------------------------------------------------------------------ precios por hora (Zunder, Eranovum)
// La forma, el precio en un instante y los datos están en tests/precios.test.mjs; aquí, el plan: qué hora cuenta en cada momento.

const ZUN = { porHora: [
  { de: 0, a: 8, precio: 0.55 }, { de: 8, a: 10, precio: 0.66 }, { de: 10, a: 14, precio: 0.69 },
  { de: 14, a: 18, precio: 0.66 }, { de: 18, a: 22, precio: 0.69 }, { de: 22, a: 24, precio: 0.66 },
], festivo: 0.55 };
const madrid = (anio, mes, dia, h, min = 0) => Date.UTC(anio, mes - 1, dia, h - 1, min); // invierno: UTC+1
const centimos2 = (x) => Math.round(x * 100 + 1e-9) / 100;
/** Cargador de tipo Zunder a la altura `km`, con su app por horas (o el precio dado) como única forma de pago. */
const zun = (id, km, zunder_app = ZUN, extra = {}) => cargador(id, km, { operador: "Zunder", precios: { zunder_app }, ...extra });

/** Plan de una parada con el cargador (o los cargadores) dados, saliendo cuando la primera llegada al cargador cae a la hora `llegada` (ms de época). */
function planALas(llegada, cargadores, opciones = {}) {
  const gasto = 100;
  const a = { ...caso({ gasto, soc0: 60, cargadores, pago: "zunder_app" }), ...opciones };
  const base = planificar(a); // el desfase entre salir y llegar al cargador no depende de la hora
  assert.equal(base.paradas.length, 1, "una parada");
  const salidaMs = llegada - (base.paradas[0].llegadaMs - base.salidaMs);
  const escenario = { ...a.escenario, salidaMs };
  const args = { ...a, escenario };
  return { args, plan: planificar(args), p: planificar(args).paradas[0] };
}

test("precios por hora: la parada cobra el precio del tramo de su hora de llegada (no el de la salida) y lo dice en franja, euros y texto", () => {
  const km = en(100, 50);
  const casos = [
    [madrid(2026, 12, 2, 3), 0.55, "de 0 a 8 h"],
    [madrid(2026, 12, 2, 8), 0.66, "de 8 a 10 h"],
    [madrid(2026, 12, 2, 15), 0.66, "de 14 a 18 h"],
    [madrid(2026, 12, 2, 18, 30), 0.69, "de 18 a 22 h"],
    [madrid(2026, 12, 2, 23), 0.66, "de 22 a 24 h"],
    [madrid(2026, 12, 5, 15), 0.55, "fin de semana o festivo"], // sábado
  ];
  for (const [llegada, precio, franja] of casos) {
    const { args, p, plan } = planALas(llegada, [zun("z", km)]);
    hasta1ms(p.llegadaMs, llegada, franja);
    assert.equal(p.precio, precio, franja);
    assert.equal(p.precioFranja, franja);
    assert.deepEqual(p.precioRango, { min: 0.55, max: 0.69 });
    assert.equal(p.euros, centimos2(p.kwhFacturados * precio), `${franja}: euros = kWh facturados × precio`);
    assert.equal(plan.euros, p.euros);
    assert.equal(p.precioAprox, false);
    const t = sn(textoParada(p, args.escenario.km).texto);
    assert.match(t, new RegExp(`· 0,\\d\\d €/kWh \\(${franja}\\) · \\d+,\\d\\d €( · desvío .*)?$`), t);
  }
});

test("precios por hora: un festivo nacional entre semana (la lista `festivos`) cobra el precio festivo; sin la lista, el del tramo", () => {
  const km = en(100, 50);
  const miercoles15 = madrid(2026, 12, 2, 15);
  const sin = planALas(miercoles15, [zun("z", km)]).p;
  assert.deepEqual([sin.precio, sin.precioFranja], [0.66, "de 14 a 18 h"]);
  for (const festivos of [new Set(["2026-12-02"]), ["2026-12-02"]]) {
    const { p, plan } = planALas(miercoles15, [zun("z", km)], { festivos });
    assert.deepEqual([p.precio, p.precioFranja], [0.55, "fin de semana o festivo"]);
    assert.equal(plan.euros, centimos2(p.kwhFacturados * 0.55));
  }
  // los festivos de otro día no cuentan
  assert.equal(planALas(miercoles15, [zun("z", km)], { festivos: new Set(["2026-12-25"]) }).p.precioFranja, "de 14 a 18 h");
});

test("precios por hora: una carga que cruza de tramo conserva el precio de la hora en que EMPIEZA", () => {
  const km = en(100, 50);
  const { p } = planALas(madrid(2026, 12, 2, 17, 55), [zun("z", km)]);
  assert.ok(p.minutosCarga > 5, `${p.minutosCarga} min: la carga pasa de las 18:00`);
  hasta1ms(p.llegadaMs, madrid(2026, 12, 2, 17, 55), "llegada");
  assert.ok(p.salidaMs > madrid(2026, 12, 2, 18, 0), "sale ya en el tramo de las 18");
  assert.deepEqual([p.precio, p.precioFranja], [0.66, "de 14 a 18 h"]);
  assert.equal(p.euros, centimos2(p.kwhFacturados * 0.66));
});

test("precios por hora: sin reloj (sin `salidaMs`), el tramo más caro, sin franja, y los textos dan el rango", () => {
  const km = en(100, 50);
  const a = caso({ gasto: 100, soc0: 60, cargadores: [zun("z", km)], pago: "zunder_app" });
  const { salidaMs, ...sinSalida } = a.escenario;
  const plan = planificar({ ...a, escenario: sinSalida });
  const p = plan.paradas[0];
  assert.equal(plan.paradas.length, 1);
  assert.equal(p.llegadaMs, null);
  assert.deepEqual([p.precio, p.precioFranja, p.precioRango], [0.69, null, { min: 0.55, max: 0.69 }]);
  assert.equal(p.euros, centimos2(p.kwhFacturados * 0.69));
  const t = sn(textoParada(p, a.escenario.km).texto);
  assert.match(t, / · 0,55–0,69 €\/kWh según la hora · \d+,\d\d €( · desvío .*)?$/);
  assert.ok(!/object|NaN|undefined/.test(t));
  assert.match(sn(textosDe(plan, a.escenario.km).paradas[0].texto), /0,55–0,69 €\/kWh según la hora/);
});

test("precios por hora: al ELEGIR cuenta la hora a la que se pasa por el punto (salida + tNodo, sin paradas): a igual tiempo gana el más barato de esa hora", () => {
  const km = en(100, 50);
  // dos cargadores en el mismo punto: uno con precio por horas (0,55 de noche, 0,66 por la tarde) y otro fijo de 0,60
  const lista = [zun("por-horas", km), zun("fijo", km, 0.6)];
  const gana = (pasoAs) => {
    const a = caso({ gasto: 100, soc0: 60, cargadores: lista, pago: "zunder_app" });
    const idx = cercanos(a.tramos, lista)[0].idx;
    const salidaMs = pasoAs - Math.round(a.escenario.tNodo[idx] * 1000);
    return planificar({ ...a, escenario: { ...a.escenario, salidaMs } }).paradas[0];
  };
  assert.equal(gana(madrid(2026, 12, 2, 3)).id, "por-horas", "de noche el de horas cuesta 0,55 < 0,60");
  assert.equal(gana(madrid(2026, 12, 2, 15)).id, "fijo", "por la tarde cuesta 0,66 > 0,60");
  // sin reloj, el de horas vale su tramo más caro (0,69): gana el fijo
  const a = caso({ gasto: 100, soc0: 60, cargadores: lista, pago: "zunder_app" });
  const { salidaMs, ...sinSalida } = a.escenario;
  assert.equal(planificar({ ...a, escenario: sinSalida }).paradas[0].id, "fijo");
  // los candidatos que se preparan llevan ese precio
  const idx = cercanos(a.tramos, lista)[0].idx;
  const cs = candidatos({ tramos: a.tramos }, lista, "zunder_app", 50, { salidaMs: madrid(2026, 12, 2, 3) - Math.round(a.escenario.tNodo[idx] * 1000), tNodo: a.escenario.tNodo });
  assert.deepEqual(cs.map((c) => [c.id, c.precio]), [["fijo", 0.6], ["por-horas", 0.55]]); // a igual posición, por id
});

test("precios por hora: con precios numéricos el plan es exactamente el de siempre (con o sin festivos, con o sin reloj) y sin franja", () => {
  const km = en(100, 50);
  const a = caso({ gasto: 100, soc0: 60, cargadores: [cargador("c", km, { precios: { toyota_go: 0.6 } }), cargador("d", km + 20, { off: 1, precios: { toyota_go: 0.58 } })] });
  const base = planificar(a);
  assert.equal(base.paradas.length, 1);
  assert.deepEqual(planificar({ ...a, festivos: new Set([madrid(2026, 12, 1, 9)]) }), base, "los festivos no cambian nada con números");
  assert.deepEqual(planificar({ ...a, festivos: ["2026-12-01"] }), base);
  const p = base.paradas[0];
  assert.deepEqual([p.precioFranja, p.precioRango], [null, null]);
  assert.equal(p.euros, centimos2(p.kwhFacturados * p.precio));
  // un precio por horas que vale lo mismo a todas horas da las mismas cifras (solo se añade la franja)
  const plano = (precio) => ({ porHora: [{ de: 0, a: 24, precio }] });
  const cs = [cargador("c", km, { precios: { toyota_go: plano(0.6) } }), cargador("d", km + 20, { off: 1, precios: { toyota_go: plano(0.58) } })];
  const hor = planificar({ ...a, cargadores: cs });
  assert.deepEqual(hor.paradas.map((x) => [x.id, x.precio, x.euros, x.llegadaMs]), base.paradas.map((x) => [x.id, x.precio, x.euros, x.llegadaMs]));
  assert.equal(hor.euros, base.euros);
  assert.equal(hor.minutosTotal, base.minutosTotal);
  assert.equal(hor.paradas[0].precioFranja, "de 0 a 24 h");
  // sin reloj tampoco hay diferencia con números
  const { salidaMs, ...sinSalida } = a.escenario;
  const sin = planificar({ ...a, escenario: sinSalida });
  assert.equal(sin.paradas[0].precio, base.paradas[0].precio);
  assert.deepEqual(sin.paradas.map((x) => x.euros), base.paradas.map((x) => x.euros));
});

test("precios por hora: «Cambiar» y las alternativas dan el precio de la hora real de llegada de la parada nueva, con su franja y su texto", () => {
  const km = en(100, 50);
  const lista = [zun("a", km), zun("b", en(100, 45), ZUN, { off: 1 })];
  const { args, plan } = planALas(madrid(2026, 12, 2, 15), lista);
  const alts = alternativas(plan, 0, args);
  assert.equal(alts.length, 1);
  const [alt] = alts;
  const q = alt.plan.paradas[0];
  assert.deepEqual([alt.precio, alt.precioFranja, alt.precioRango], [q.precio, q.precioFranja, q.precioRango]);
  assert.equal(alt.precioFranja.startsWith("de "), true);
  assert.match(sn(textoAlternativa(alt)), new RegExp(`· 0,\\d\\d €/kWh \\(${alt.precioFranja}\\)$`));
  const nuevo = cambiarParada(plan, 0, alt.id, args);
  assert.deepEqual([nuevo.paradas[0].precio, nuevo.paradas[0].precioFranja], [alt.precio, alt.precioFranja]);
  // sin reloj, la alternativa muestra el rango
  const { salidaMs, ...sinSalida } = args.escenario;
  const sin = { ...args, escenario: sinSalida };
  const p0 = planificar(sin);
  const [alt2] = alternativas(p0, 0, sin);
  assert.equal(alt2.precioFranja, null);
  assert.match(sn(textoAlternativa(alt2)), /· 0,55–0,69 €\/kWh según la hora$/);
});

test("precios por hora: `evaluarViaje` lleva los festivos de `datosCarga` a la ida y a la vuelta, y funciona sin ellos", () => {
  const gasto = 100;
  const cargadores = [10, 48, 50, 55, 90].map((p) => zun(`z${p}`, en(gasto, p)));
  const aj = ajustesEv({}, { soc0: 70, minimo: 25 });
  const hacer = (festivos) => evaluarViaje(sintetico({ km: kmPara(gasto), cargadores, ...(festivos ? { festivos } : {}) }), aj);
  const con = hacer(new Set(["2026-12-22"])).trayectos;
  const sin = hacer(null).trayectos;
  const sinSet = hacer(new Set()).trayectos;
  for (const i of [0, 1]) {
    const id = ["ida", "vuelta"][i];
    assert.ok(con[i].paradas.length >= 1, id);
    for (const p of con[i].paradas) {
      assert.equal(p.precioFranja, "fin de semana o festivo", `${id}: martes festivo`);
      assert.equal(p.precio, 0.55);
    }
    for (const p of sin[i].paradas) assert.match(p.precioFranja, /^de \d+ a \d+ h$/, `${id}: martes normal`);
  }
  assert.deepEqual(sin, sinSet, "sin `festivos` es lo mismo que una lista vacía");
});
// ------------------------------------------------------------------------------------------------ precio variable (Zunder: un precio aproximado que cambia cada día)

/** Un sitio Zunder revisado de los datos (con su `preciosVariables`) puesto a `km` de la recta; `otro` = un segundo, algo antes y con 1 km de desvío (para tener alternativa). */
const zunderReal = (id, km, extra = {}) => ({ ...CARGADORES.find((c) => c.id === "zunder-el-alfoz"), ...cargador(id, km, extra), nombre: `Zunder ${id}`, operador: "Zunder", potenciaKw: 360,
  precios: { ...CARGADORES.find((c) => c.id === "zunder-el-alfoz").precios }, preciosVariables: ["zunder_app"] });
const NOTA_ZUNDER = "El precio de Zunder cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de Zunder antes de cargar.";

test("precio variable: pagando con la app de Zunder o «directo» en un Zunder, la parada y la alternativa llevan precioAprox y precioVariable, «≈ 0,69 €/kWh», el total con «≈» y la nota", () => {
  const km = en(100, 50);
  const cargadores = [zunderReal("a", km), zunderReal("b", en(100, 45), { off: 1 })];
  for (const pago of ["zunder_app", "directo"]) {
    const a = { ...caso({ gasto: 100, soc0: 60, cargadores, pago }), minimo: 0 };
    const plan = planificar(a);
    assert.equal(plan.paradas.length, 1, pago);
    const p = plan.paradas[0];
    assert.equal(p.precio, 0.69, pago);
    assert.deepEqual([p.precioAprox, p.precioVariable, p.precioFranja, p.precioRango], [true, true, null, null], pago);
    const x = textosDe(plan, plan.kmTotal);
    assert.match(sn(x.paradas[0].texto), / · ≈ 0,69 €\/kWh · ≈ \d+,\d\d €( · desvío \d+ km)?$/, pago);
    assert.match(sn(x.totales), / · ≈ \d+,\d\d €/, pago);
    assert.equal(notaPrecioVariable(plan.paradas), NOTA_ZUNDER, pago);
    const alts = alternativas(plan, 0, a);
    assert.equal(alts.length, 1, pago);
    assert.deepEqual([alts[0].precio, alts[0].precioAprox, alts[0].precioVariable], [0.69, true, true], pago);
    assert.match(sn(textoAlternativa(alts[0])), / · ≈ 0,69 €\/kWh$/, pago);
    assert.equal(notaPrecioVariable([...plan.paradas, ...alts]), NOTA_ZUNDER, pago);
    assert.equal(cambiarParada(plan, 0, alts[0].id, a).paradas[0].precioVariable, true, `${pago}: «Cambiar»`);
  }
});

test("precio variable: pagando con una tarjeta Toyota en el mismo sitio Zunder, ni marca, ni «≈», ni nota (el precio de la tarjeta no se ha tocado)", () => {
  const km = en(100, 50);
  const cargadores = [zunderReal("a", km), zunderReal("b", en(100, 45), { off: 1 })];
  for (const pago of ["toyota_go", "toyota_active", "toyota_activeplus"]) {
    const a = caso({ gasto: 100, soc0: 60, cargadores, pago });
    const plan = planificar(a);
    const p = plan.paradas[0];
    assert.deepEqual([p.precioAprox, p.precioVariable], [false, false], pago);
    assert.doesNotMatch(sn(textosDe(plan, plan.kmTotal).paradas[0].texto), /≈|€\/kWh/, pago);
    assert.doesNotMatch(sn(textosDe(plan, plan.kmTotal).totales), /≈/, pago);
    const alts = alternativas(plan, 0, a);
    assert.deepEqual([alts[0].precioAprox, alts[0].precioVariable], [false, false], pago);
    assert.equal(notaPrecioVariable([...plan.paradas, ...alts]), null, pago);
  }
});

test("precio variable: una estación Zunder del censo también lleva la marca (app y directo); Eranovum sigue por horas y sin marca; el pago directo en otro operador no es variable", () => {
  const km = en(100, 50);
  const INDICE = indexarOperadores(leer("datos/operadores.json"));
  const estacion = (operador, id, k) => ({ id, nombre: id, operador, lat: 40 + k / KM_GRADO, lon: -3, potenciaKw: 150, tomasCc: 4 });
  const censo = cargadoresDeCenso({ estaciones: [estacion("Zunder", "censo-z", km), estacion("Eranovum", "censo-e", km), estacion("Repsol", "censo-r", km)] }, INDICE);
  const [z, e, r] = censo;
  for (const pago of ["zunder_app", "directo"]) {
    const plan = planificar(caso({ gasto: 100, soc0: 60, cargadores: [z], pago }));
    const p = plan.paradas[0];
    assert.deepEqual([p.precio, p.precioAprox, p.precioVariable], [0.69, true, true], pago);
    assert.match(sn(textosDe(plan, plan.kmTotal).paradas[0].texto), /≈ 0,69 €\/kWh · ≈ [\d,]+ € .*sin revisar$|≈ 0,69 €\/kWh · ≈ [\d,]+ € · sin revisar$/, pago);
    assert.equal(notaPrecioVariable(plan.paradas), NOTA_ZUNDER, pago);
  }
  const era = planificar(caso({ gasto: 100, soc0: 60, cargadores: [e], pago: "directo" })).paradas[0];
  assert.deepEqual([era.precioVariable, era.precioAprox], [false, true], "Eranovum: aproximado por ser directo y del censo, pero no variable");
  assert.notEqual(era.precioRango, null, "Eranovum sigue siendo un precio por horas");
  assert.equal(notaPrecioVariable([era]), null);
  const rep = planificar(caso({ gasto: 100, soc0: 60, cargadores: [r], pago: "directo" })).paradas[0];
  assert.equal(rep.precioVariable, false, "Repsol");
});

// ------------------------------------------------------------------------------------------------ «Salgo de vuelta con N %»

test("«Salgo de vuelta con» N: la vuelta sale con N, NO ofrece carga en el destino aunque haya cargadores allí, no sube la llegada de la ida y no depende de ella", () => {
  const gasto = 100;
  const cargadores = [cargador("c50", en(gasto, 50)), cargador("dest", en(gasto, 100), { off: 6 })];
  const obt = sintetico({ km: kmPara(gasto), cargadores });
  const aj = (viaje) => ajustesEv({}, { soc0: 70, minimo: 0, ...viaje });
  const sin = evaluarViaje(obt, aj({})).trayectos;
  assert.equal(sin[1].paradas[0].enDestino, true, "sin el campo, la vuelta empieza con la carga en el destino");
  for (const n of [60, 80, 100]) {
    const [ida, v] = evaluarViaje(obt, aj({ socVuelta: n })).trayectos;
    assert.equal(v.bateria.salidaPct, n, `la vuelta sale con ${n} %`);
    assert.equal(v.estado, "con_paradas");
    assert.ok(v.paradas.length >= 1 && v.paradas.every((p) => !p.enDestino && !String(p.id).startsWith("destino:")), "paradas de ruta normales");
    assert.equal(ida.objetivoLlegadaPct, null, "la ida no sube su llegada");
    cerca(ida.bateria.finalPct, 10, 1e-6, "la ida acaba al margen");
  }
  // si N basta no hay paradas
  const corta = sintetico({ km: kmPara(60), cargadores: [cargador("medio", en(60, 50))] });
  const basta = evaluarViaje(corta, aj({ socVuelta: 80 })).trayectos[1];
  assert.equal(basta.paradas.length, 0);
  cerca(basta.bateria.finalPct, 20, 1e-6, "80 − 60");
  // la vuelta se planifica aunque la ida no tenga plan (no depende de ella)
  const sinCarga = sintetico({ km: kmPara(60), cargadores: [] });
  const [idaSin, vCon] = evaluarViaje(sinCarga, aj({ soc0: 20, socVuelta: 80 })).trayectos;
  assert.equal(idaSin.estado, "sin_plan");
  assert.notEqual(vCon.estado, "sin_plan");
  assert.equal(evaluarViaje(sinCarga, aj({ soc0: 20 })).trayectos[1].estado, "sin_plan", "sin el campo, la vuelta depende de la ida");
});

test("«Salgo de vuelta con»: el campo está en la página, dentro del bloque «Vuelta», opcional y vacío por defecto", () => {
  const html = readFileSync(join(aqui, "..", "index.html"), "utf8");
  const bloque = /<fieldset class="grupo" id="grupo-vuelta">([\s\S]*?)<\/fieldset>/.exec(html)?.[1];
  assert.ok(bloque, "el bloque de la vuelta");
  const input = /<input id="soc-vuelta"[^>]*>/.exec(bloque)?.[0];
  assert.ok(input, "el campo soc-vuelta dentro de #grupo-vuelta");
  assert.ok(!/value=/.test(input), "vacío por defecto");
  assert.match(bloque, /<label for="soc-vuelta">Salgo de vuelta con/);
  assert.match(bloque, /class="unidad"[^>]*>%</);
  assert.match(bloque, /id="ayuda-soc-vuelta"/);
  assert.match(bloque, /aria-describedby="ayuda-soc-vuelta"/);
  // el mismo tipo de campo que «Batería al salir»
  assert.match(html, /<input id="bateria" inputmode="decimal"/);
  assert.match(input, /inputmode="decimal"/);
});

test("«Salgo de vuelta con» se guarda y se restaura con el formulario; uno guardado antes de existir se lee y el campo queda vacío", () => {
  assert.ok(CAMPOS_VIAJE.includes("soc-vuelta"));
  assert.equal(new Set(CAMPOS_VIAJE).size, CAMPOS_VIAJE.length, "sin ids repetidos");
  const opc = { campos: CAMPOS_VIAJE, minFecha: "2020-01-01" };
  const con = guardadoDeFormulario({ origen: null, destino: null, idaYVuelta: true, valores: { bateria: "95", "soc-vuelta": "80", modo: "normal" } });
  assert.equal(con.valores["soc-vuelta"], "80");
  assert.equal(con.v, 1, "mismo formato de formulario guardado");
  assert.equal(leerGuardado(JSON.parse(JSON.stringify(con)), opc).valores["soc-vuelta"], "80");
  // con el campo vacío se guarda vacío y se restaura vacío
  const vacio = guardadoDeFormulario({ origen: null, destino: null, idaYVuelta: true, valores: { bateria: "95", "soc-vuelta": "", modo: "normal" } });
  assert.equal(leerGuardado(vacio, opc).valores["soc-vuelta"], "");
  // un formulario guardado antes del campo: se lee igual y no trae el valor (el campo se queda como está, vacío)
  const viejo = { v: 1, origen: null, destino: null, por: [], idaYVuelta: true, valores: { bateria: "90", modo: "normal", minimo: "20" } };
  const r = leerGuardado(viejo, opc);
  assert.equal(r.valores.bateria, "90");
  assert.equal(r.valores.minimo, "20");
  assert.equal(r.valores["soc-vuelta"], undefined);
  // un valor que no es un texto se ignora
  assert.equal(leerGuardado({ ...viejo, valores: { ...viejo.valores, "soc-vuelta": 80 } }, opc).valores["soc-vuelta"], undefined);
});

test("línea de órdenes: --soc-vuelta solo con --vuelta, de 0 a 100", () => {
  const base = ["--origen", "43.2627,-2.9349", "--destino", "42.3407,-3.7048", "--salida", "2026-12-01 08:00"];
  const con = (...extra) => leerArgumentos([...base, ...extra]);
  assert.equal(socVueltaDeArgumentos(con()), null);
  assert.equal(entradaDeArgumentos(con()).socVuelta, null);
  assert.equal(entradaDeArgumentos(con("--vuelta", "2026-12-01 17:00")).socVuelta, null);
  assert.equal(entradaDeArgumentos(con("--vuelta", "2026-12-01 17:00", "--soc-vuelta", "80")).socVuelta, 80);
  assert.equal(entradaDeArgumentos(con("--vuelta", "2026-12-01 17:00", "--soc-vuelta", "62,5")).socVuelta, 62.5);
  assert.equal(entradaDeArgumentos(con("--vuelta", "2026-12-01 17:00", "--soc-vuelta", "0")).socVuelta, 0);
  assert.equal(socVueltaDeArgumentos(con("--vuelta", "2026-12-01 17:00", "--soc-vuelta", "100")), 100);
  // sin --vuelta es un error (también con valor válido)
  assert.throws(() => socVueltaDeArgumentos(con("--soc-vuelta", "80")), /^Error: --soc-vuelta solo vale con --vuelta$/);
  assert.throws(() => entradaDeArgumentos(con("--soc-vuelta", "80")), /solo vale con --vuelta/);
  // fuera de rango o no numérico
  for (const malo of ["-1", "101", "100,5", "abc"]) {
    assert.throws(() => socVueltaDeArgumentos(con("--vuelta", "2026-12-01 17:00", "--soc-vuelta", malo)), /--soc-vuelta/, malo);
  }
  assert.throws(() => leerArgumentos([...base, "--soc-vuelta"]), /Falta el valor de --soc-vuelta/);
  // la ayuda lo documenta
  assert.match(readFileSync(join(aqui, "..", "cli", "calcular.mjs"), "utf8"), /--soc-vuelta N \(%, de 0 a 100; solo con --vuelta\)/);
});
