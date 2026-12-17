// Pruebas de los textos del Plan 02 de js/vista.js (docs/CONTRATO.md § «Textos»), con `Resultado`s armados a mano (tests/plan02_resultados.mjs). Sin red ni DOM.
//   node --test tests/plan02_vista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  textosResultado, notasDelResultado, tablaDetalle, definicionVeredicto, descripcionGrafico, resumenFormulario, textoSugerencia,
  diaCorto, textoSoloEsteViaje, textoPotenciaOpcion, textoTomasOpcion, textoParadaDescartada, NB, NOTA_DIRECTO, NOTA_CENSO, NOTA_TOTAL, AVISO_SIN_CENSO, NOTA_CARGA_PROPIA, TEXTO_VER_EXIGENTE,
} from "../js/vista.js";
import { instanteMadrid } from "../js/meteo.js";
import {
  SALIDA, resultadoBarcelonaConParadas, resultadoBurgosSinParar, resultadoBurgosJusto, resultadoBurgosRecomendada, resultadoBarcelonaSinPlan, resultadoBarcelonaFalloDatos,
  resultadoBarcelonaVuelta, efectivo, evaluacion, CARGADORES,
} from "./plan02_resultados.mjs";

const sn = (s) => String(s).replaceAll(NB, " ");
const TODOS = () => [
  resultadoBarcelonaConParadas(), resultadoBurgosSinParar(), resultadoBurgosJusto(), resultadoBurgosRecomendada(), resultadoBarcelonaSinPlan(), resultadoBarcelonaFalloDatos(), resultadoBarcelonaVuelta(),
];
/** Todo el texto que sale de una tarjeta, en una lista. */
function textosPlanos(x) {
  const planos = [];
  const mirar = (v) => {
    if (typeof v === "string") planos.push(v);
    else if (Array.isArray(v)) v.forEach(mirar);
    else if (v && typeof v === "object") Object.values(v).forEach((y) => (typeof y === "object" || typeof y === "string" ? mirar(y) : null));
  };
  mirar(x);
  return planos;
}

test("textosResultado: la forma (las claves del contrato y las añadidas) es siempre la misma, en los cinco estados", () => {
  const contrato = ["titulo", "etiqueta", "resumen", "notaEscenario", "salida", "paradas", "llegada", "justo", "sinPlan", "falloDatos", "aviso", "desglose"];
  const anadidas = ["estado", "carga", "distanciaTiempo", "reparto", "fuente", "secundaria", "parcial", "tarjetas", "otraPrioridad"];
  for (const r of TODOS()) {
    const x = textosResultado(r, efectivo());
    assert.deepEqual(Object.keys(x).sort(), [...contrato, ...anadidas].sort(), r.estado);
    assert.deepEqual(Object.keys(x.desglose).sort(), ["meteorologia", "porQue"]);
  }
});

test("con paradas (Bilbao → Barcelona, 95 %): los textos literales del contrato y del plan", () => {
  const x = textosResultado(resultadoBarcelonaConParadas(), efectivo());
  assert.equal(x.etiqueta, "Carga necesaria · 2 paradas");
  assert.equal(sn(x.resumen), "Viaje 6 h 36 min (cargando 39 min) · ≈ 51 € · llegas hacia las 14:35 con 10 %");
  assert.equal(x.notaEscenario, "Calculado con el tiempo previsto.");
  assert.equal(sn(x.salida), "Sales a las 08:00 con el 95 %");
  assert.equal(sn(x.llegada), "Llegas a Catedral de Barcelona a las 14:35 con 10 %");
  assert.equal(x.titulo, "Ida · Bilbao → Catedral de Barcelona · 08:00");
  assert.equal(x.paradas.length, 2);
  assert.equal(x.paradas[0].nombre, "Gallur");
  assert.match(sn(x.paradas[0].texto), /^Gallur \(Repsol\) · 180 kW · 2 cargadores · km 258 de 613 · llegas a las 10:18 con 10 % · cargas hasta 59 % · 35 kWh · 18 min · ≈ 22,44 €/);
  assert.match(sn(x.paradas[1].texto), /Fraga \(Iberdrola\) · 180 kW · 8 cargadores · km 416 de 613 · llegas a las 12:09 con 10 % · cargas hasta 68 % · 41 kWh · 22 min · ≈ 28,98 € · desvío 6 km/);
  assert.deepEqual(x.paradas.map((p) => [p.id, p.manual, p.etiquetaManual]), [[CARGADORES.gallur.id, false, null], [CARGADORES.fraga.id, false, null]]);
  assert.equal(x.justo, null);
  assert.equal(x.sinPlan, null);
  assert.equal(x.falloDatos, null);
  assert.equal(sn(x.distanciaTiempo), "613 km · conduciendo ≈ 5 h 28 min – 5 h 52 min");
  assert.equal(x.fuente, "Tiempo: previsión de Open-Meteo");
});

test("una parada elegida a mano lleva su etiqueta; un trayecto con tiempo exigente lo dice en la etiqueta y en la nota", () => {
  const r = resultadoBarcelonaConParadas();
  r.paradas[0].manual = true;
  assert.deepEqual(textosResultado(r, efectivo()).paradas.map((p) => [p.manual, p.etiquetaManual]), [[true, "Elegida por ti"], [false, null]]);
  const x = textosResultado(resultadoBurgosRecomendada(), efectivo({ exigente: true, margen: 15 }));
  assert.equal(x.etiqueta, "Carga recomendada · 1 parada (tiempo exigente)");
  assert.equal(sn(x.notaEscenario), "Calculado con el tiempo exigente (5 °C menos y 10 km/h más de viento de cara).");
  assert.equal(sn(x.resumen), "Viaje 1 h 46 min (cargando 2 min) · ≈ 3 € · llegas hacia las 09:45 con 15 %");
});

test("sin parar: «Llegas sin parar, con 16 %» y, con tiempo previsto, lo que quedaría con el exigente", () => {
  const x = textosResultado(resultadoBurgosSinParar(), efectivo());
  assert.equal(x.etiqueta, "Llegas sin parar");
  assert.equal(sn(x.resumen), "Llegas sin parar, con 16 %");
  assert.equal(sn(x.secundaria), "Con tiempo exigente llegarías con 10 %.");
  assert.equal(x.justo, null);
  assert.deepEqual(x.paradas, []);
  assert.match(sn(x.llegada), /^Llegas a Burgos a las 09:27 con 16 %$/);
  // con el exigente activo, la cifra del titular ya es la del exigente y no hay frase de más
  const e = resultadoBurgosSinParar({ escenario: "exigente", bateria: { salidaPct: 75, minPct: 10.1, kmMin: 162.9, finalPct: 10.1 } });
  const y = textosResultado(e, efectivo({ exigente: true }));
  assert.equal(sn(y.resumen), "Llegas sin parar, con 10 %");
  assert.equal(y.secundaria, null);
});

test("llegas justo: aviso sin cifra y el botón que activa el tiempo exigente", () => {
  const x = textosResultado(resultadoBurgosJusto(), efectivo({ margen: 15, llegadaMinPct: 15 }));
  assert.equal(sn(x.resumen), "Llegas sin parar, con 16 %");
  assert.equal(x.justo.aviso, "Con tiempo exigente te quedarías corto.");
  assert.deepEqual(x.justo.boton, { texto: TEXTO_VER_EXIGENTE, ajustes: { exigente: true } });
  assert.equal(TEXTO_VER_EXIGENTE, "Ver plan con tiempo exigente");
  assert.ok(!/\d\s?%/.test(x.justo.aviso), "sin cifras (el exigente puede ser negativo o quedar bajo el margen)");
});

test("sin plan: la causa, el km solo si el motor lo da, y como mucho 2 botones con su cifra", () => {
  const conKm = textosResultado(resultadoBarcelonaSinPlan(), efectivo({ redes: ["Tesla"] }));
  assert.equal(conKm.etiqueta, "Sin plan");
  assert.equal(sn(conKm.sinPlan.mensaje), "Con estos ajustes, pasado el km 258 no se llega al siguiente cargador (km 330).");
  assert.equal(conKm.sinPlan.botones.length, 1);
  assert.equal(sn(conKm.sinPlan.botones[0].texto), "Todas las redes (2 paradas · 6 h 36 min)");
  assert.deepEqual(conKm.sinPlan.botones[0].ajustes, { redesAnadidas: [], redesQuitadas: ["Tesla"] });
  assert.equal(conKm.sinPlan.reintentar, false);
  assert.equal(conKm.resumen, null);
  assert.equal(conKm.llegada, null);
  // sin km: no se inventa uno
  const sinKm = textosResultado(resultadoBarcelonaSinPlan({ km: undefined, kmSiguiente: undefined }), efectivo());
  assert.ok(!/km \d/.test(sinKm.sinPlan.mensaje));
  // un juego de filtros sin salida: la explicación sin botones
  const sin = textosResultado(resultadoBarcelonaSinPlan({ causa: "filtro_sin_cargadores", detalle: "redes", sugerencias: [] }), efectivo());
  assert.equal(sin.sinPlan.mensaje, "En las redes que has elegido no hay ningún cargador rápido en esta ruta.");
  assert.deepEqual(sin.sinPlan.botones, []);
  // nunca más de dos botones aunque el motor mande más
  const tres = ["a", "b", "c"].map((e) => ({ etiqueta: e, ajustes: { margen: 10 }, resumen: { paradas: 0, totalMin: 90, finalPct: 40 } }));
  assert.equal(textosResultado(resultadoBarcelonaSinPlan({ sugerencias: tres }), efectivo()).sinPlan.botones.length, 2);
  assert.equal(sn(textoSugerencia(tres[0])), "a (sin parar · llegas con 40 %)");
});

test("sin plan: cada causa tiene su frase (salida bajo el margen, datos, filtros, destino, ida)", () => {
  const frase = (d, ef = efectivo()) => sn(textosResultado(resultadoBarcelonaSinPlan(d), ef).sinPlan.mensaje);
  assert.equal(frase({ causa: "bajo_margen_al_salir", detalle: "salida", socSalidaPct: 18, margen: 20, sugerencias: [] }), "Sales con 18 %, por debajo de tu margen del 20 %.");
  assert.match(frase({ causa: "datos", detalle: "censo", sugerencias: [] }), /censo oficial/);
  assert.equal(textosResultado(resultadoBarcelonaSinPlan({ causa: "datos", detalle: "censo", sugerencias: [] }), efectivo()).sinPlan.reintentar, true);
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "potencia", sugerencias: [] }, efectivo({ potenciaMin: 150 })), "No hay cargadores de al menos 150 kW en esta ruta.");
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "tomas", sugerencias: [] }, efectivo({ tomasMin: 4 })), "No hay sitios con al menos 4 cargadores en esta ruta.");
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "potencia_tomas", sugerencias: [] }, efectivo({ tomasMin: 4, potenciaMin: 150 })), "No hay sitios con al menos 4 cargadores y de al menos 150 kW en esta ruta.");
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "tarjetas", sugerencias: [] }), "Con «Solo con mis tarjetas» no hay ningún cargador rápido de tus tarjetas en esta ruta.");
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "redes_potencia", sugerencias: [] }, efectivo({ potenciaMin: 150 })), "No hay ningún cargador rápido en esta ruta que sea de las redes elegidas y de al menos 150 kW.");
  assert.equal(frase({ causa: "filtro_sin_cargadores", detalle: "redes_potencia_tomas_tarjetas", sugerencias: [] }, efectivo({ potenciaMin: 100, tomasMin: 4 })),
    "No hay ningún cargador rápido en esta ruta que sea de las redes elegidas, de al menos 100 kW, en un sitio con al menos 4 cargadores y de tus tarjetas.");
  assert.match(frase({ causa: "sin_itinerario", detalle: "ruta_sin_cargadores", sugerencias: [] }), /No hay cargadores rápidos en esta ruta/);
  assert.match(frase({ causa: "sin_itinerario", detalle: "destino_sin_cargadores", sugerencias: [] }), /a menos de 10 km del destino/);
  assert.match(frase({ causa: "sin_itinerario", detalle: "ida_sin_plan", dependeDeIda: true, sugerencias: [] }), /sin plan para la ida/);
  assert.match(frase({ causa: "sin_itinerario", detalle: "ida_no_alcanza", sugerencias: [] }), /La ida no puede llegar con la batería que necesita la vuelta/);
  const vuelta = resultadoBarcelonaSinPlan({ causa: "bajo_margen_al_salir", detalle: "salida", socSalidaPct: 8, margen: 10, sugerencias: [] }, { id: "vuelta" });
  assert.equal(sn(textosResultado(vuelta, efectivo()).sinPlan.mensaje), "La vuelta sale con 8 %, por debajo de tu margen del 10 %.");
});

test("fallo de datos: aviso y «Reintentar»; con el censo parcial, la nota y el mismo botón", () => {
  const x = textosResultado(resultadoBarcelonaFalloDatos(), efectivo());
  assert.equal(x.etiqueta, "No se pudieron cargar los cargadores");
  assert.equal(x.falloDatos.boton.texto, "Reintentar");
  assert.match(x.falloDatos.mensaje, /necesita cargar/);
  assert.equal(x.sinPlan, null);
  const p = textosResultado(resultadoBarcelonaConParadas({ parcial: true }), efectivo());
  assert.deepEqual(p.parcial, { mensaje: AVISO_SIN_CENSO, boton: { texto: "Reintentar" } });
  assert.equal(textosResultado(resultadoBarcelonaConParadas(), efectivo()).parcial, null);
});

test("ningún texto de ningún estado lleva un % por encima de 100, un % negativo ni las palancas de antes", () => {
  const malos = [/Te falta/i, /te faltaría/i, /palanca/i, /Para llegar con más margen/i, /no llegas/i];
  for (const r of TODOS()) {
    for (const exigente of [false, true]) {
      const x = textosResultado(r, efectivo({ exigente, redes: ["Tesla"] }), { tramos: [{ clase: "autopista", L: 1000 }] });
      for (const t of textosPlanos(x)) {
        for (const m of sn(t).matchAll(/(-?\d[\d.,]*) %/g)) {
          const n = Number(m[1].replace(/\./g, "").replace(",", "."));
          assert.ok(n >= 0 && n <= 100, `${r.estado}: «${t}» → ${m[0]}`);
        }
        for (const mal of malos) assert.ok(!mal.test(t), `${r.estado}: «${t}» no debe decir ${mal}`);
      }
    }
  }
  // y con un porcentaje que el motor deja pasar de 100 por redondeo, el texto lo recorta
  const r = resultadoBurgosSinParar({ bateria: { salidaPct: 100.0000001, minPct: 16.8, kmMin: 1, finalPct: 100.4 } });
  assert.match(sn(textosResultado(r, efectivo()).resumen), /con 100 %/);
});

test("el reparto por tipo de vía solo sale si se le dan los tramos de la ruta", () => {
  const r = resultadoBurgosSinParar();
  assert.equal(textosResultado(r, efectivo()).reparto, "");
  assert.match(sn(textosResultado(r, efectivo(), { tramos: [{ clase: "autopista", L: 100_000 }, { clase: "nacional", L: 62_000 }] }).reparto), /^100 km de autovía · 62 de carretera$/);
});

// ------------------------------------------------------------------------------------------------ notas, tabla, definición, gráfico

test("notasDelResultado: una sola vez, solo las que tocan", () => {
  const ev = evaluacion([resultadoBarcelonaConParadas()], efectivo());
  assert.deepEqual(notasDelResultado(ev), [NOTA_TOTAL, NOTA_CENSO, NOTA_DIRECTO]);
  assert.match(NOTA_DIRECTO, /^Pago directo: precio aproximado/);
  assert.ok(!/Toyota/.test(NOTA_DIRECTO), "ninguna nota de la pantalla nombra una tarjeta de marca");
  // sin paradas no hay notas de precios
  assert.deepEqual(notasDelResultado(evaluacion([resultadoBurgosSinParar()], efectivo())), []);
  // con todas las paradas pagadas con tarjeta no sale la nota del pago directo; con una sola parada directa, sí
  const conTarjeta = (r, quien) => ({ ...r, paradas: r.paradas.map((p, i) => ({ ...p, pago: { tarjeta: quien(i) ? "t1" : null, nombre: "Una tarjeta", precioKwh: 0.5, aprox: false } })) });
  assert.deepEqual(notasDelResultado(evaluacion([conTarjeta(resultadoBarcelonaConParadas(), () => true)], efectivo())), [NOTA_TOTAL, NOTA_CENSO]);
  assert.deepEqual(notasDelResultado(evaluacion([conTarjeta(resultadoBarcelonaConParadas(), (i) => i === 0)], efectivo())), [NOTA_TOTAL, NOTA_CENSO, NOTA_DIRECTO]);
  // parcial: primera; precio variable (Zunder) y carga propia del destino
  const v = notasDelResultado(evaluacion([conTarjeta(resultadoBurgosRecomendada({ parcial: true }), () => true)], efectivo()));
  assert.equal(v[0], AVISO_SIN_CENSO);
  assert.ok(v.some((n) => /precio de Zunder cambia/.test(n)));
  const propia = notasDelResultado(evaluacion([resultadoBarcelonaConParadas(), resultadoBarcelonaVuelta()], efectivo({ socVuelta: 80, vueltaMs: SALIDA + 9 * 3_600_000 })));
  assert.ok(propia.includes(NOTA_CARGA_PROPIA));
  assert.equal(new Set(propia).size, propia.length, "ninguna repetida");
});

test("tablaDetalle de Resultados: el plan manda (paradas, cargando, energía y coste, batería al llegar del plan) y nunca «no llega» con plan", () => {
  const t = tablaDetalle([resultadoBarcelonaConParadas(), resultadoBarcelonaVuelta()], efectivo());
  assert.deepEqual(t.columnas, ["Ida", "Vuelta"]);
  const fila = (nombre) => t.filas.find((f) => f.etiqueta.startsWith(nombre));
  assert.equal(sn(fila("Paradas").celdas[0].texto), "2 paradas · cargando 39 min");
  assert.equal(sn(fila("Paradas").celdas[1].texto), "3 paradas · cargando 49 min");
  assert.equal(sn(fila("Energía").celdas[0].texto), "76,1 kWh · ≈ 51 €");
  assert.equal(sn(fila("Batería al llegar").celdas[0].texto), "10 %");
  assert.equal(sn(fila("Viaje total").celdas[0].texto), "6 h 36 min · 14:35");
  for (const f of t.filas) for (const c of f.celdas) { assert.ok(!/no llega/.test(c.texto), c.texto); assert.equal(c.alerta, false); }
  // sin parar y justo: la cifra del previsto y qué pasa con el exigente; sin plan: aviso en rojo, sin cifras negativas
  const s = tablaDetalle([resultadoBurgosJusto(), resultadoBarcelonaSinPlan()], efectivo({ margen: 15 }));
  const b = s.filas.find((f) => f.etiqueta === "Batería al llegar").celdas;
  assert.equal(sn(b[0].texto), "16 % (con tiempo exigente, no llega)");
  assert.equal(b[0].alerta, false);
  assert.deepEqual([b[1].texto, b[1].alerta], ["sin plan", true]);
  assert.equal(sn(tablaDetalle([resultadoBurgosSinParar()], efectivo()).filas.find((f) => f.etiqueta === "Batería al llegar").celdas[0].texto), "16 % (con tiempo exigente, 10 %)");
  for (const f of s.filas) for (const c of f.celdas) assert.ok(!/-\d/.test(c.texto), c.texto);
});

test("definicionVeredicto(efectivo): «tiempo exigente» y el margen elegido; sin argumentos, el margen por defecto", () => {
  for (const margen of [10, 15, 20]) {
    const d = definicionVeredicto(efectivo({ margen }));
    assert.ok(sn(d[0]).includes("Tiempo exigente: 5 °C menos y 10 km/h más de viento de cara"));
    assert.ok(sn(d[1]).includes(`no baja del ${margen} %`), d[1]);
  }
  assert.match(sn(definicionVeredicto(efectivo({ margen: 15, minimo: 30 }))[1]), /Al llegar, al menos 30 %/);
  assert.ok(sn(definicionVeredicto()[1]).includes("no baja del 10 %"), "sin ajustes, el margen por defecto");
});

test("descripcionGrafico(Resultados, efectivo): lo que dibuja, con el margen y sin cifras negativas", () => {
  const d = sn(descripcionGrafico([resultadoBarcelonaConParadas()], efectivo()));
  assert.equal(d, "Batería a lo largo del viaje. Ida: sale con 95 %, carga en 2 paradas (Gallur, Fraga) y llega a Catedral de Barcelona con 10 %, sin bajar del margen del 10 %.");
  assert.match(sn(descripcionGrafico([resultadoBurgosRecomendada({ margen: 15 })], efectivo({ exigente: true, margen: 15 }))), /Con el tiempo exigente\./);
  const sp = sn(descripcionGrafico([resultadoBurgosJusto()], efectivo({ margen: 15 })));
  assert.match(sp, /llega a Burgos sin parar con 16 % \(con tiempo exigente, no llega\)/);
  const np = sn(descripcionGrafico([resultadoBarcelonaSinPlan({}, { margen: 20 })], efectivo({ margen: 20 })));
  assert.ok(!/-\d/.test(np) && np.includes("el margen del 20 %"), np);
});

// ------------------------------------------------------------------------------------------------ pregunta única y resumen

test("resumenFormulario: solo lo que el formulario esconde; «pasando por» y ocupantes solo si se usan", () => {
  const salidaMs = instanteMadrid("2026-12-17T08:00");
  assert.equal(diaCorto(salidaMs), "jue 17");
  assert.equal(resumenFormulario({ origen: "Bilbao", destino: "Catedral de Barcelona", idaYVuelta: false, salidaMs }), "Bilbao → Catedral de Barcelona · jue 17 · solo ida");
  assert.equal(
    resumenFormulario({ origen: "Bilbao", destino: "Burgos", idaYVuelta: true, salidaMs, vueltaMs: instanteMadrid("2026-12-18T17:00"), por: ["Lerma"], ocupantes: 2 }),
    "Bilbao → Burgos · jue 17 · ida y vuelta (vuelta vie 18) · por Lerma · 2 ocupantes además del conductor",
  );
});

test("textoSoloEsteViaje: lo que vale solo para este viaje, sin el exigente ni las paradas a mano", () => {
  assert.equal(textoSoloEsteViaje({}), "");
  assert.equal(textoSoloEsteViaje({ exigente: true, fijadas: { ida: ["x"], vuelta: [] } }), "");
  assert.equal(textoSoloEsteViaje({ redesQuitadas: ["Iberdrola"] }, { redes: [] }), "Todas las redes");
  assert.equal(textoSoloEsteViaje({ redesQuitadas: ["Iberdrola"] }), "", "sin saber las redes del viaje, no dice nada de ellas");
  assert.equal(sn(textoSoloEsteViaje({ redesAnadidas: ["Tesla"], potenciaMin: 50, margen: 10 }, { redes: ["Tesla"] })), "Solo Tesla · 50 kW o más · margen 10 %");
  assert.equal(sn(textoSoloEsteViaje({ tomasMin: 1, prioridad: "paradas", modoTarjetas: "flexible", minimo: 0, velocidadRelativa: 90, velocidadMaxima: null })), "1 o más cargadores · menos paradas · con flexibilidad · llegar con al menos 0 % · velocidad 90 % · sin velocidad máxima");
  assert.equal(sn(textoSoloEsteViaje({ velocidadMaxima: 110 })), "máximo 110 km/h");
});

test("las opciones de las preferencias de carga llevan los rótulos de siempre", () => {
  assert.equal(sn(textoPotenciaOpcion(50)), "50 kW (todos)");
  assert.equal(sn(textoPotenciaOpcion(150)), "150 kW o más");
  assert.equal(textoTomasOpcion(1), "1 o más (todos)");
  assert.equal(textoTomasOpcion(4), "4 o más");
});

test("textoParadaDescartada: cada motivo se dice una vez y con su nombre", () => {
  const d = (motivo, extra = {}) => ({ id: "a", nombre: "Gallur", motivo, ...extra });
  assert.match(textoParadaDescartada(d("filtro")), /«Gallur».*ya no cumple tus filtros de cargadores: se propone otra\./);
  assert.match(textoParadaDescartada(d("inalcanzable")), /ya no se alcanza/);
  assert.match(textoParadaDescartada(d("innecesaria")), /ya no hace falta: llegas sin parar\./);
  assert.match(textoParadaDescartada(d("choque", { sustituidaPor: "b" }), { b: "Fraga" }), /no cabe con otra que elegiste \(se conserva «Fraga»\)/);
  assert.ok(!/se conserva/.test(textoParadaDescartada(d("choque", { sustituidaPor: "zz" }))));
  assert.match(textoParadaDescartada(d("otro")), /ya no sirve/);
});
