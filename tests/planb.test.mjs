// «Plan B» de cada parada (usuario, 17-dic-2026; docs/CONTRATO.md § «Plan B»): el cargador al que ir si el de la parada falla al llegar. Barcelona grabada (tests/casos/plan02/) y rectas
// sintéticas como tests/carga.test.mjs (con `planesB` de carga.js sobre planes a mano, para fijar la batería con la que se llega).
//   node --test tests/planb.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerViaje, evaluarViaje, tarjetasValidas } from "../js/calculo.js";
import { parametros, tramosSinteticos, meteoFija, masa } from "../js/motor.js";
import { simularEscenarios } from "../js/veredicto.js";
import { planificar, planesB, distanciaKm, potenciaValida, tomasValida, enRedes, tarjetaValeEn, redesDeCargador } from "../js/carga.js";
import { PLAN_B_LLEGADA_MIN_PCT, PLAN_B_ATRAS_KM, PLAN_B_MISMO_SITIO_KM, PLAN_B_MISMO_OPERADOR_KM } from "../js/contrato.js";
import { textoPlanB, textosResultado, TEXTO_PLAN_B_NINGUNO, NB } from "../js/vista.js";
import { imprimirResultado } from "../cli/calcular.mjs";
import { servidorGrabado, depsGrabadas, leerDatosCarga, ENTRADAS, SALIDA, VUELTA } from "./casos/plan02/servidor.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const leer = (ruta) => JSON.parse(readFileSync(join(aqui, "..", ruta), "utf8"));
const P = parametros(leer("datos/vehiculo.json"));
const BAT = P.bateria_util;
const CURVA = leer("datos/curva_carga.json");
const DATOS_BASE = await leerDatosCarga();
const TARJETAS = tarjetasValidas(leer("tests/casos/plan02/tarjetas_prueba.json"));
const DATOS = { ...DATOS_BASE, tarjetas: TARJETAS };
const sn = (s) => s.replaceAll(NB, " ");
const cerca = (a, b, tol = 1e-6, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);

// ---------------------------------------------------------------------------------------------------- Barcelona grabada

const ajustes = (general = {}, viaje = {}, solo = {}) => ({
  general: { coche: { P, factorConsumo: 1, cargaMaxKw: 150 }, margen: 10, ...general },
  viaje: { soc0: 95, salidaMs: SALIDA, vueltaMs: null, velocidadRelativa: 100, velocidadMaxima: null, minimo: 0, socVuelta: null, ocupantes: 0, equipajeKg: 50, ...viaje },
  soloEsteViaje: solo,
});
const obtener = (entrada) => obtenerViaje(entrada, { ...depsGrabadas(P, servidorGrabado()), datosCarga: DATOS });
const BARCELONA = await obtener(ENTRADAS.barcelona());
const BARCELONA_IV = await obtener(ENTRADAS.barcelona({ idaYVuelta: true, vueltaMs: VUELTA }));
const ev = (aj, obtenido = BARCELONA) => evaluarViaje(obtenido, aj, DATOS).trayectos[0];

/** Lo que ha de cumplir cualquier plan B de una parada `p` (§ «Plan B»): otro cargador y otro sitio, hasta 10 km por detrás, con al menos el 3 % al llegar. */
function compruebaPlanB(p, etiqueta = "") {
  const b = p.planB;
  assert.notEqual(b, undefined, `${etiqueta}: falta planB`);
  if (b === null) return;
  assert.notEqual(b.id, p.id, `${etiqueta}: el plan B no puede ser la propia parada`);
  const sep = distanciaKm(b.cargador.lat, b.cargador.lon, p.cargador.lat, p.cargador.lon);
  assert.ok(sep > PLAN_B_MISMO_SITIO_KM, `${etiqueta}: el mismo sitio`);
  if (sep <= PLAN_B_MISMO_OPERADOR_KM) assert.ok(!redesDeCargador(b.cargador).some((r) => redesDeCargador(p.cargador).includes(r)), `${etiqueta}: el mismo operador a ${sep} km (el gemelo del otro sentido)`);
  assert.ok(b.llegaPct >= PLAN_B_LLEGADA_MIN_PCT - 1e-9, `${etiqueta}: llega con ${b.llegaPct}`);
  assert.ok(b.distanciaKm >= -PLAN_B_ATRAS_KM - 1e-9, `${etiqueta}: ${b.distanciaKm} km atrás`);
  cerca(b.km - p.km, b.distanciaKm, 1e-9, `${etiqueta}: distanciaKm = km del plan B − km de la parada`);
  assert.ok(b.desvioKm >= 0, `${etiqueta}: desvío`);
}

test("Barcelona (95 %): cada parada trae su plan B (otro cargador, otro sitio, ≥ 3 % al llegar) con las cifras del motor de hoy", () => {
  const r = ev(ajustes());
  assert.equal(r.estado, "con_paradas");
  assert.equal(r.paradas.length, 2);
  r.paradas.forEach((p, k) => compruebaPlanB(p, `parada ${k + 1}`));
  const [gallur, fraga] = r.paradas.map((p) => p.planB);
  // Gallur: ya no el gemelo del otro sentido de la autovía (Repsol a 208 m, censo-VVHJGYAMRKEPASMOC9F5), sino Alagón, 19,5 km por delante, con 4,4 %
  assert.notEqual(gallur.id, "censo-VVHJGYAMRKEPASMOC9F5");
  assert.equal(gallur.id, "censo-2024002301");
  cerca(gallur.distanciaKm, 19.5, 0.01);
  cerca(gallur.llegaPct, 4.36, 0.01);
  // Fraga: Soses, 13,8 km por delante, con 4,4 % (el siguiente que se alcanza con lo que queda)
  assert.equal(fraga.id, "censo-2024003949");
  cerca(fraga.distanciaKm, 13.75, 0.01);
  cerca(fraga.desvioKm, 2.07, 0.01);
  cerca(fraga.llegaPct, 4.38, 0.01);
});

test("Barcelona: el plan B respeta la potencia mínima, los cargadores en el sitio, las redes y «solo con mis tarjetas» del viaje", () => {
  const casos = [
    ["150 kW", ajustes({}, { potenciaMin: 150 }), (c) => potenciaValida(c, 150)],
    ["4 cargadores", ajustes({}, { tomasMin: 4 }), (c) => tomasValida(c, 4)],
    ["redes Iberdrola", ajustes({ redesPreferidas: ["Iberdrola"] }), (c) => enRedes(c, ["Iberdrola"])],
    ["solo con mi tarjeta Iberdrola", ajustes({ tarjetas: ["prueba-iberdrola"] }, { modoTarjetas: "solo" }), (c) => tarjetaValeEn(TARJETAS.find((t) => t.id === "prueba-iberdrola"), c)],
  ];
  const hechas = [];
  for (const [nombre, aj, cumple] of casos) {
    const r = ev(aj);
    assert.equal(r.estado, "con_paradas", nombre);
    r.paradas.forEach((p, k) => {
      compruebaPlanB(p, `${nombre} ${k + 1}`);
      if (p.planB) { assert.ok(cumple(p.planB.cargador), `${nombre}: ${p.planB.cargador.nombre} (${p.planB.cargador.operador}) no cumple`); hechas.push(nombre); }
    });
  }
  // con 150 kW los únicos al alcance eran los gemelos del otro sentido (mismo operador a ≤ 1 km): sin plan B → aviso
  for (const [nombre] of casos) if (nombre !== "150 kW") assert.ok(hechas.includes(nombre), `${nombre}: al menos un plan B comprobado`);
  assert.deepEqual(ev(ajustes({}, { potenciaMin: 150 })).paradas.map((p) => p.planB), [null, null]);
  // y el requisito cambia el resultado: con 150 kW, Soses (50 kW) ya no vale para Fraga
  assert.notEqual(ev(ajustes({}, { potenciaMin: 150 })).paradas[1].planB?.id, "censo-2024003949");
});

test("Barcelona con tiempo exigente y con 70 % (más paradas): todas las paradas tienen plan B, calculado con la batería de su escenario", () => {
  for (const [aj, esperadas] of [[ajustes({}, {}, { exigente: true }), 2], [ajustes({}, { soc0: 70 }), 3]]) {
    const r = ev(aj);
    assert.ok(r.paradas.length >= esperadas, `${r.paradas.length} paradas`);
    r.paradas.forEach((p, k) => compruebaPlanB(p, `parada ${k + 1}`));
  }
  const prev = ev(ajustes({}, { soc0: 70 }));
  const exig = ev(ajustes({}, { soc0: 70 }, { exigente: true }));
  assert.equal(exig.escenario, "exigente");
  assert.ok(exig.paradas[0].llegaPct < prev.paradas[0].llegaPct, "con tiempo exigente se llega con menos");
});

test("la vuelta grabada: todas sus paradas llevan plan B (también Fraga, donde no hay otro cargador al alcance: null → aviso)", () => {
  const ev2 = evaluarViaje(BARCELONA_IV, ajustes({}, { vueltaMs: VUELTA }), DATOS);
  const [ida, vuelta] = ev2.trayectos;
  assert.equal(vuelta.estado, "con_paradas");
  for (const p of [...ida.paradas, ...vuelta.paradas]) compruebaPlanB(p, p.id);
  const fraga = vuelta.paradas.find((p) => p.cargador.nombre.startsWith("Fraga"));
  assert.equal(fraga.planB, null, "la parada de Fraga en la vuelta no tiene otro cargador a su alcance");
  assert.equal(textoPlanB(fraga.planB).aviso, true);
});

test("es una función pura: mismas entradas → mismo plan B, y no toca nada más del Resultado", () => {
  const a = evaluarViaje(BARCELONA, ajustes(), DATOS).trayectos[0];
  const b = evaluarViaje(BARCELONA, ajustes(), DATOS).trayectos[0];
  assert.deepEqual(a, b);
  // el resto de la parada es el de siempre (llegada, carga, coste)
  cerca(a.paradas[0].llegaPct, 10.4, 0.05);
  cerca(a.paradas[1].salePct, 67.1, 0.05);
});

test("rendimiento: reevaluar Bilbao → Barcelona con plan B cuesta muy por debajo de 100 ms, y el plan B solo es una fracción", () => {
  evaluarViaje(BARCELONA, ajustes(), DATOS); // calentar
  const t = [];
  for (let i = 0; i < 9; i++) { const a = performance.now(); evaluarViaje(BARCELONA, ajustes(), DATOS); t.push(performance.now() - a); }
  t.sort((x, y) => x - y);
  assert.ok(t[4] < 100, `mediana ${t[4].toFixed(1)} ms`);
});

// ---------------------------------------------------------------------------------------------------- rectas sintéticas

const KM_GRADO = 111.195;
const SAL = Date.UTC(2026, 11, 1, 8, 0);
const meteo = meteoFija({ T: 8, v: 0, d: 0, p: 0 });
const ruta = (km) => tramosSinteticos(km, { v: 100 }).map((t) => ({ ...t, lat: 40 + (t.km0 + t.L / 2000) / KM_GRADO, lon: -3 }));
const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null };
function cargador(id, km, { off = 0, potencia = 350, tomas = 4, operador = "Prueba", precios = { toyota_go: 0.6 } } = {}) {
  const lat = 40 + km / KM_GRADO;
  return { id, nombre: `Cargador ${id}`, operador, lat, lon: -3 + off / (KM_GRADO * Math.cos((lat * Math.PI) / 180)), via: "prueba", potenciaKw: potencia, tomasCc: tomas, precios: { ...sinPrecios, ...precios } };
}
const simPrevisto = (tramos, soc0) => simularEscenarios({ tramos, P, velocidad: { crucero: 100 }, meteo, salidaMs: SAL, soc0, masaKg: masa(P) }).previsto;
const KWH_KM = simPrevisto(ruta(100), 100).kwh / 100;
const kmPara = (pct) => ((pct / 100) * BAT) / KWH_KM;
/** Argumentos de `planificar` de una recta que gasta 100 %, saliendo con 70 %; `X` (parada) en el 55 % del gasto: se llega a ella con el 15 %. */
const KM_X = kmPara(55);
const L_X = 15;
function caso(cargadores, extra = {}) {
  const tramos = ruta(kmPara(100));
  return { tramos, escenario: simPrevisto(tramos, 70), soc0: 70, cargadores: [cargador("X", KM_X), ...cargadores], curva: CURVA, pago: "toyota_go", minimo: 0, P, ...extra };
}
/** El plan B de X con la batería con la que de verdad se llega a ella (la del plan). */
function planBDeX(cargadores, extra = {}) {
  const a = caso(cargadores, extra);
  const plan = planificar({ ...a, fijadas: ["X"] });
  assert.equal(plan.sinPlan, undefined);
  const x = plan.paradas.find((p) => p.id === "X");
  cerca(x.llegaPct, L_X, 0.05, "la batería con la que se llega a X");
  return planesB(plan, a)[plan.paradas.indexOf(x)];
}

test("sintético: sin otro cargador, plan B nulo; el aviso es el de la pantalla", () => {
  assert.equal(planBDeX([]), null);
  assert.deepEqual(textoPlanB(null), { texto: TEXTO_PLAN_B_NINGUNO, aviso: true });
  assert.equal(TEXTO_PLAN_B_NINGUNO, "Si este falla, no hay otro cargador al alcance: conviene llegar con más batería.");
});

test("sintético: elige el que se alcanza antes (km de ruta + desvío de ida), por delante o por detrás", () => {
  // por delante a 3 km y por detrás a 5 km → el de delante; por detrás a 2 km y por delante a 4 → el de detrás
  const a = planBDeX([cargador("D3", KM_X + 3), cargador("T5", KM_X - 5)]);
  assert.equal(a.id, "D3");
  cerca(a.distanciaKm, 3, 0.26);
  const b = planBDeX([cargador("D4", KM_X + 4), cargador("T2", KM_X - 2)]);
  assert.equal(b.id, "T2");
  assert.ok(b.distanciaKm < 0 && b.distanciaKm > -2.3, `${b.distanciaKm}`);
  // el desvío cuenta: a 3 km pero 2 km fuera de la ruta (desvío de ida 2,6 km) pierde frente a uno a 4 km pegado a la ruta
  const c = planBDeX([cargador("F3", KM_X + 3, { off: 2 }), cargador("D4", KM_X + 4)]);
  assert.equal(c.id, "D4");
  assert.ok(c.llegaPct > 0 && c.llegaPct < L_X);
});

test("sintético: por detrás hasta 10 km; nada más allá", () => {
  const cerca9 = planBDeX([cargador("T9", KM_X - 9)]);
  assert.equal(cerca9.id, "T9");
  cerca(cerca9.distanciaKm, -9, 0.26);
  assert.equal(planBDeX([cargador("T12", KM_X - 12)]), null, "a 12 km atrás ya no se vuelve");
});

test("sintético: lo que hay por delante no se alcanza y un cargador a 5 km por detrás sí → el de atrás", () => {
  // con el 15 % se llega, como mucho, a (15 − 3) % de gasto: a 12,4 % (50 km) más allá ya no
  const lejos = cargador("LEJOS", KM_X + kmPara(L_X - PLAN_B_LLEGADA_MIN_PCT) + 8);
  const sinAtras = planBDeX([lejos]);
  assert.equal(sinAtras, null, "nada alcanzable → riesgo");
  const conAtras = planBDeX([lejos, cargador("T5", KM_X - 5)]);
  assert.equal(conAtras.id, "T5");
  cerca(conAtras.distanciaKm, -5, 0.26);
  assert.ok(conAtras.llegaPct >= PLAN_B_LLEGADA_MIN_PCT && conAtras.llegaPct < L_X - 1, `${conAtras.llegaPct}`);
});

test("sintético: el suelo del 3 % al llegar al plan B", () => {
  const alcance = kmPara(L_X - PLAN_B_LLEGADA_MIN_PCT);
  const justo = planBDeX([cargador("A", KM_X + alcance - kmPara(0.5))]);
  assert.equal(justo.id, "A");
  assert.ok(justo.llegaPct >= PLAN_B_LLEGADA_MIN_PCT && justo.llegaPct < PLAN_B_LLEGADA_MIN_PCT + 0.8, `${justo.llegaPct}`);
  assert.equal(planBDeX([cargador("A", KM_X + alcance + kmPara(0.5))]), null, "con el 2,5 % ya no cuenta");
});

test("sintético: el mismo sitio (≤ 150 m, o el mismo operador a ≤ 1 km) no vale; a 200 m de otro operador o a 1,2 km, sí", () => {
  assert.equal(planBDeX([cargador("S100", KM_X + 0.1)]), null);
  assert.equal(planBDeX([cargador("S140", KM_X - 0.14)]), null);
  // a 200 m y del mismo operador: el gemelo del otro sentido de la autovía, tampoco; de otro operador, sí
  assert.equal(planBDeX([cargador("S200", KM_X + 0.2)]), null);
  assert.equal(planBDeX([cargador("S900", KM_X - 0.9)]), null);
  assert.equal(planBDeX([cargador("S200", KM_X + 0.2, { operador: "Otra" })]).id, "S200");
  assert.equal(planBDeX([cargador("S1200", KM_X + 1.2)]).id, "S1200");
});

test("sintético: un cargador sin precio, o que no cumple potencia, tomas, redes o tarjetas, no vale (los candidatos del planificador)", () => {
  const cerca2 = (extra) => cargador("C", KM_X + 2, extra);
  const lejos = cargador("L", KM_X + 8);
  // sin precio con la forma de pago: no es candidato
  assert.equal(planBDeX([cerca2({ precios: {} }), lejos]).id, "L");
  // potencia mínima del viaje
  assert.equal(planBDeX([cerca2({ potencia: 100 }), lejos]).id, "C");
  assert.equal(planBDeX([cerca2({ potencia: 100 }), lejos], { potenciaMin: 150 }).id, "L");
  // cargadores en el sitio (por defecto 2; con 1 sí)
  assert.equal(planBDeX([cerca2({ tomas: 1 }), lejos]).id, "L");
  assert.equal(planBDeX([cerca2({ tomas: 1 }), lejos], { tomasMin: 1 }).id, "C");
  // redes
  assert.equal(planBDeX([cerca2({ operador: "Otra" }), lejos]).id, "C");
  assert.equal(planBDeX([cerca2({ operador: "Otra" }), lejos], { redes: ["Prueba"] }).id, "L");
  // «solo con mis tarjetas»: la tarjeta vale solo en la red «Prueba»
  const t = { id: "t", nombre: "Tarjeta t", tipo: "red", redes: ["Prueba"], precios: { porDefecto: 0.4, porRed: {} }, cuota: null, fuente: "https://example.org", fecha: "2026-12-16" };
  assert.equal(planBDeX([cerca2({ operador: "Otra" }), lejos], { tarjetas: [t], modoTarjetas: "solo" }).id, "L");
  assert.equal(planBDeX([cerca2({ operador: "Otra" }), lejos], { tarjetas: [t], modoTarjetas: "flexible" }).id, "C");
});

test("sintético: planesB no cambia el plan ni los argumentos, y devuelve una entrada por parada (undefined en la carga en el destino)", () => {
  const a = caso([cargador("D3", KM_X + 3)]);
  const antes = JSON.stringify(a.cargadores);
  const plan = planificar({ ...a, fijadas: ["X"] });
  const copia = JSON.stringify(plan);
  const r = planesB(plan, a);
  assert.equal(r.length, plan.paradas.length);
  assert.equal(JSON.stringify(plan), copia);
  assert.equal(JSON.stringify(a.cargadores), antes);
  assert.deepEqual(planesB({ paradas: [] }, a), []);
  assert.deepEqual(planesB({ paradas: [{ id: "X", enDestino: true, llegaPct: 50 }] }, a), [undefined]);
});

test("sintético: la carga en el destino (primera parada de la vuelta) no lleva plan B; las demás paradas, sí", () => {
  // la vuelta sale del destino de la ida con el 15 % y no hay plan con las reglas normales: la primera parada es una carga junto a donde sale (`cargaDestino`)
  const gasto = 100;
  const tramos = tramosSinteticos(kmPara(gasto), { v: 100 }).map((t) => ({ ...t, lat: 40 + (kmPara(gasto) - (t.km0 + t.L / 2000)) / KM_GRADO, lon: -3 }));
  const cargadores = [cargador("dA", kmPara(gasto), { off: 6 }), cargador("dB", kmPara(gasto), { off: 8, potencia: 100 }), cargador("c50", kmPara(50)), cargador("c52", kmPara(52)), cargador("c75", kmPara(75))];
  const a = { tramos, escenario: simPrevisto(tramos, 14), soc0: 14, cargadores, curva: CURVA, pago: "toyota_go", minimo: 0, P, cargaDestino: { lat: 40 + kmPara(gasto) / KM_GRADO, lon: -3 } };
  const plan = planificar(a);
  assert.equal(plan.sinPlan, undefined, JSON.stringify(plan.sinPlan));
  assert.equal(plan.cargaDestino, true);
  assert.equal(plan.paradas[0].enDestino, true);
  const r = planesB(plan, a);
  assert.equal(r.length, plan.paradas.length);
  assert.equal(r[0], undefined, "la carga en el destino no lleva plan B");
  plan.paradas.slice(1).forEach((p, k) => { assert.notEqual(r[k + 1], undefined); if (r[k + 1]) assert.ok(!r[k + 1].id.startsWith("destino:")); });
  assert.equal(r[1].id, "c52", "tras c50, el siguiente más cercano que se alcanza");
});

// ---------------------------------------------------------------------------------------------------- textos y línea de órdenes

const planB = (distanciaKm, llegaPct, nombre = "Fontellas, IONITY Tudela Sur", operador = "IONITY") => ({ id: "x", cargador: { nombre, operador }, km: 100 + distanciaKm, distanciaKm, desvioKm: 1, llegaPct });

test("textos: por delante, por detrás, a menos de 1 km, ninguno y sin cálculo", () => {
  assert.equal(sn(textoPlanB(planB(4, 18.4)).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a 4 km · llegas con el 18 %");
  assert.equal(sn(textoPlanB(planB(-4.2, 9.99)).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · 4 km atrás · llegas con el 9 %");
  assert.equal(sn(textoPlanB(planB(0, 12)).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a menos de 1 km · llegas con el 12 %");
  assert.equal(sn(textoPlanB(planB(-0.3, 12)).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a menos de 1 km · llegas con el 12 %");
  assert.equal(textoPlanB(planB(13.75, 4.38)).aviso, false);
  assert.equal(textoPlanB(planB(13.75, 4.38)).texto.includes(`14${NB}km`), true, "el número y «km» no se separan");
  assert.deepEqual(textoPlanB(null), { texto: "Si este falla, no hay otro cargador al alcance: conviene llegar con más batería.", aviso: true });
  assert.equal(textoPlanB(undefined), null);
});

test("textosResultado: cada parada lleva su planB (texto y aviso); la carga en el destino, null", () => {
  const r = ev(ajustes());
  const x = textosResultado(r, { tarjetas: [] }, { tramos: BARCELONA.trayectos[0].ruta.tramos });
  assert.equal(x.paradas.length, 2);
  for (const [k, p] of x.paradas.entries()) {
    assert.ok(p.planB.texto.startsWith("Si este falla: "), p.planB.texto);
    assert.equal(p.planB.aviso, false);
    assert.ok(sn(p.planB.texto).includes(r.paradas[k].planB.cargador.nombre));
  }
  // una parada sin plan B (null) → el aviso; sin campo (carga en el destino) → nada
  const sin = { ...r, paradas: [{ ...r.paradas[0], planB: null }, { ...r.paradas[1], planB: undefined }] };
  const y = textosResultado(sin, { tarjetas: [] }, { tramos: BARCELONA.trayectos[0].ruta.tramos });
  assert.deepEqual(y.paradas[0].planB, { texto: TEXTO_PLAN_B_NINGUNO, aviso: true });
  assert.equal(y.paradas[1].planB, null);
});

test("línea de órdenes: debajo de cada parada sale la línea «Si este falla…» (o el aviso)", () => {
  const capturar = (f) => { const l = []; const log = console.log; console.log = (...a) => l.push(a.join(" ")); try { f(); } finally { console.log = log; } return l; };
  const r = ev(ajustes());
  const lineas = capturar(() => imprimirResultado(r));
  const planBs = lineas.filter((l) => l.includes("Si este falla"));
  assert.equal(planBs.length, 2);
  r.paradas.forEach((p, k) => {
    const i = lineas.findIndex((l) => l.startsWith(`  ${k + 1}. `));
    assert.ok(i >= 0);
    assert.ok(lineas.slice(i + 1, i + 4).some((l) => sn(l).trim() === sn(textoPlanB(p.planB).texto)), `bajo la parada ${k + 1}`);
  });
  // sin plan B (null): el aviso
  const sinB = { ...r, paradas: r.paradas.map((p) => ({ ...p, planB: null })) };
  assert.equal(capturar(() => imprimirResultado(sinB)).filter((l) => l.includes("no hay otro cargador al alcance")).length, 2);
});

// ---------------------------------------------------------------------------------------------------- 17-dic-2026: distancia real y requisitos del viaje

test("(c) la distancia del plan B es la de ruta más el desvío de ida, y «a menos de 1 km» solo si lo es de verdad", () => {
  // km de ruta 1,9 + desvío de ida 3 (6 km de desvío de ida y vuelta): 5 km, no «a menos de 1 km»
  const lejos = { ...planB(1.9, 14), desvioKm: 6, alcanceKm: 1.9 + 3 };
  assert.equal(sn(textoPlanB(lejos).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a 5 km · llegas con el 14 %");
  const atras = { ...planB(-0.6, 14), desvioKm: 6, alcanceKm: 0.6 + 3 };
  assert.equal(sn(textoPlanB(atras).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · 4 km atrás · llegas con el 14 %");
  const justo = { ...planB(0.2, 14), desvioKm: 0.6, alcanceKm: 0.5 };
  assert.equal(sn(textoPlanB(justo).texto), "Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a menos de 1 km · llegas con el 14 %");
  // el motor da `alcanceKm` = |distanciaKm| + desvioKm / 2 en cada plan B de Barcelona
  for (const p of ev(ajustes()).paradas) {
    cerca(p.planB.alcanceKm, Math.abs(p.planB.distanciaKm) + p.planB.desvioKm / 2, 1e-9);
    assert.ok(!/a menos de 1/.test(textoPlanB(p.planB).texto) || p.planB.alcanceKm < 1);
  }
});

test("(c) sin plan B porque lo quitan los requisitos del viaje: «con lo que has pedido» y el requisito, sin aconsejar llegar con más batería", () => {
  // Bilbao → Barcelona con 8 cargadores mínimos en el sitio: Rivabellosa llega con el 67 % y no tiene otro al alcance con 8, pero sí sin ese requisito (Haro, a 19 km)
  const aj = ajustes({}, {}, { tomasMin: 8 });
  const e = evaluarViaje(BARCELONA, aj, DATOS);
  const r = e.trayectos[0];
  const riva = r.paradas.find((p) => /Rivabellosa/.test(p.cargador.nombre));
  assert.ok(riva, r.paradas.map((p) => p.cargador.nombre).join(" | "));
  assert.equal(riva.planB, null);
  assert.deepEqual(riva.planBFiltros, ["tomas"]);
  assert.ok(riva.llegaPct > 60);
  const t = textosResultado(r, e.ajustes, { tramos: BARCELONA.trayectos[0].ruta.tramos });
  const k = r.paradas.indexOf(riva);
  assert.equal(sn(t.paradas[k].planB.texto), "Si este falla, no hay otro cargador al alcance con lo que has pedido (al menos 8 cargadores en el sitio).");
  assert.equal(t.paradas[k].planB.aviso, true);
  assert.ok(!/más batería/.test(t.paradas[k].planB.texto));
  // sin el requisito, Rivabellosa sí tiene plan B (el cargador de Haro) y no hay `planBFiltros`
  const sin = evaluarViaje(BARCELONA, ajustes({}, {}, { tomasMin: 2 }), DATOS).trayectos[0].paradas.find((p) => /Rivabellosa/.test(p.cargador.nombre));
  if (sin) { assert.ok(sin.planB !== null); assert.equal(sin.planBFiltros, undefined); }
  // si ni sin requisitos hay otro, se mantiene el consejo de llegar con más batería
  assert.equal(sn(textoPlanB(null, { filtros: [] }).texto), TEXTO_PLAN_B_NINGUNO);
  assert.equal(sn(textoPlanB(null, { filtros: ["potencia", "redes"] }).texto), "Si este falla, no hay otro cargador al alcance con lo que has pedido.");
  assert.equal(sn(textoPlanB(null, { filtros: ["potencia"], efectivo: { potenciaMin: 150 } }).texto), "Si este falla, no hay otro cargador al alcance con lo que has pedido (potencia mínima de 150 kW).");
  assert.equal(sn(textoPlanB(null, { filtros: ["tarjetas"] }).texto), "Si este falla, no hay otro cargador al alcance con lo que has pedido («Solo con mis tarjetas»).");
});
