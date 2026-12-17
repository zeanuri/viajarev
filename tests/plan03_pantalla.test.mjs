// La pantalla de la carga por viaje (Plan 02 § 9, decisiones 10-14 del 16-dic-2026): el bloque «Carga», las redes preferidas, «Mis tarjetas», el resumen plegado, el pago de cada parada
// y la línea de la otra prioridad. Piezas puras de formulario.js y vista.js, y la estructura de index.html / app.js comprobada sobre el texto (sin navegador).
//   node --test tests/plan03_pantalla.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cargaDe, cargaEfectiva, editarCarga, valoresDeCarga, buscarRedes, tarjetasDe, CARGA_DEFECTO, CLAVES_CARGA,
} from "../js/formulario.js";
import { redesEfectivas, ajustesGuardadosDe, guardadoDeAjustes } from "../js/ajustes.js";
import {
  textosResultado, textoRedes, resumenCarga, textoPagoParada, textoAlternativa, notasDelResultado, textoResumenTarjetas, textoOtraPrioridad, textoPrioridad, TEXTO_PRIORIDAD, TEXTO_MODO_TARJETAS, TEXTO_VER, NB, NOTA_DIRECTO,
} from "../js/vista.js";
import { resultadoBarcelonaConParadas, resultadoBurgosSinParar, efectivo } from "./plan02_resultados.mjs";

const sn = (s) => String(s).replaceAll(NB, " ");
const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), "utf8");
const html = leer("index.html");
const app = leer("js/app.js");
const css = leer("css/app.css");

// ------------------------------------------------------------------------------------------------ valores de carga del viaje

test("cargaDe: lo que no vale cae al valor de siempre; las redes añadidas, hasta 5", () => {
  assert.deepEqual(cargaDe(undefined), { ...CARGA_DEFECTO });
  assert.deepEqual(cargaDe({ potenciaMin: 150, tomasMin: 4, prioridad: "paradas", modoTarjetas: "solo", redesAnadidas: ["Tesla"], redesQuitadas: ["Iberdrola"] }),
    { potenciaMin: 150, tomasMin: 4, prioridad: "paradas", modoTarjetas: "solo", redesAnadidas: ["Tesla"], redesQuitadas: ["Iberdrola"] });
  const roto = cargaDe({ potenciaMin: 75, tomasMin: "x", prioridad: "equilibrado", modoTarjetas: "otro", redesAnadidas: ["a", "a", "", 3, "b", "c", "d", "e", "f", "g"], redesQuitadas: "x" });
  assert.deepEqual([roto.potenciaMin, roto.tomasMin, roto.prioridad, roto.modoTarjetas], [50, 2, "tiempo", "flexible"]);
  assert.deepEqual(roto.redesAnadidas, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(roto.redesQuitadas, []);
  // las claves del bloque son las seis de los ajustes del viaje
  assert.deepEqual([...CLAVES_CARGA].sort(), Object.keys(CARGA_DEFECTO).sort());
});

test("cargaEfectiva y editarCarga: lo de «solo este viaje» se superpone y se suelta al tocar el mismo control", () => {
  const base = cargaDe({ potenciaMin: 100, redesAnadidas: ["Tesla"] });
  // «Todas las redes» (sugerencia del motor): quita las preferidas y las añadidas
  const solo = { redesAnadidas: [], redesQuitadas: ["Iberdrola", "Repsol"], prioridad: "paradas", exigente: true };
  const ef = cargaEfectiva(base, solo);
  assert.deepEqual([ef.potenciaMin, ef.prioridad, ef.redesAnadidas, ef.redesQuitadas], [100, "paradas", [], ["Iberdrola", "Repsol"]]);
  assert.equal(base.prioridad, "tiempo", "la base no se toca");
  // el usuario cambia la potencia: la prioridad y las redes de «solo este viaje» siguen siendo solo de este viaje
  const a = editarCarga(base, solo, { potenciaMin: 150 });
  assert.equal(a.base.potenciaMin, 150);
  assert.equal(a.base.prioridad, "tiempo");
  assert.deepEqual(a.solo, solo);
  // toca la prioridad: pasa a lo guardado y se suelta del parche
  const b = editarCarga(base, solo, { prioridad: "tiempo" });
  assert.equal(b.base.prioridad, "tiempo");
  assert.ok(!("prioridad" in b.solo) && b.solo.exigente === true && "redesQuitadas" in b.solo);
  // toca la red: las dos claves de la red pasan juntas a lo guardado (lo que se veía) y se sueltan del parche
  const c = editarCarga(base, solo, { redesQuitadas: ["Iberdrola"] });
  assert.deepEqual([c.base.redesAnadidas, c.base.redesQuitadas], [[], ["Iberdrola"]]);
  assert.ok(!("redesAnadidas" in c.solo) && !("redesQuitadas" in c.solo) && c.solo.prioridad === "paradas");
  // sin parche: un cambio es solo del viaje
  assert.deepEqual(editarCarga(base, {}, { tomasMin: 1 }).base.tomasMin, 1);
});

test("valoresDeCarga: «Solo con mis tarjetas» sin ninguna tarjeta no existe: siempre con flexibilidad", () => {
  const b = cargaDe({ modoTarjetas: "solo", prioridad: "paradas" });
  assert.equal(valoresDeCarga(b, { hayTarjetas: true }).modoTarjetas, "solo");
  assert.equal(valoresDeCarga(b, { hayTarjetas: false }).modoTarjetas, "flexible");
  assert.equal(valoresDeCarga(b).modoTarjetas, "flexible");
  assert.deepEqual(Object.keys(valoresDeCarga(b)).sort(), Object.keys(CARGA_DEFECTO).sort());
});

test("redes: las preferidas menos las quitadas más las añadidas; vacía = todas; buscar sin mayúsculas ni tildes, sin repetir las ya elegidas", () => {
  assert.deepEqual(redesEfectivas([], [], []), []);
  assert.deepEqual(redesEfectivas(["Iberdrola", "Repsol"], ["Tesla"], ["Repsol"]), ["Iberdrola", "Tesla"]);
  assert.deepEqual(redesEfectivas(["Iberdrola"], [], ["Iberdrola"]), [], "quitar la única preferida deja todas las redes");
  const redes = [{ nombre: "Iberdrola", sitios: 900 }, { nombre: "Repsol", sitios: 700 }, { nombre: "Electrolineras Ñandú", sitios: 12 }, { nombre: "Tesla", sitios: 80 }];
  assert.deepEqual(buscarRedes(redes, "REPS").map((r) => r.nombre), ["Repsol"]);
  assert.deepEqual(buscarRedes(redes, "nandu").map((r) => r.nombre), ["Electrolineras Ñandú"]);
  assert.deepEqual(buscarRedes(redes, "e", { excluir: ["Repsol"] }).map((r) => r.nombre), ["Iberdrola", "Electrolineras Ñandú", "Tesla"]);
  assert.deepEqual(buscarRedes(redes, "", { excluir: ["Iberdrola"], max: 2 }).map((r) => r.nombre), ["Repsol", "Electrolineras Ñandú"], "sin texto, las mayores que quedan");
  assert.deepEqual(buscarRedes(redes, "zzz"), []);
  assert.deepEqual(buscarRedes(undefined, "a"), []);
});

test("tarjetasDe: el catálogo solo con las que tienen id y nombre; sin catálogo, ninguna", () => {
  assert.deepEqual(tarjetasDe([{ id: "a", nombre: "A" }, { id: "b" }, null, { nombre: "C" }]).map((t) => t.id), ["a"]);
  assert.deepEqual(tarjetasDe({ tarjetas: [{ id: "a", nombre: "A" }] }).map((t) => t.id), ["a"]);
  assert.deepEqual(tarjetasDe(undefined), []);
  assert.deepEqual(tarjetasDe("x"), []);
});

test("lo guardado de antes llega a los controles nuevos: potencia, cargadores y paradas de antes pasan a la carga del viaje; el pago de marca, a ninguna red", () => {
  const v1 = { v: 1, margen: 15, dondeCargas: "toyota_go", potenciaMin: 150, tomasMin: 4, menosParadas: "minimas", preguntaPago: "pendiente" };
  const m = ajustesGuardadosDe(v1, null);
  assert.deepEqual(cargaDe(m.carga), { potenciaMin: 150, tomasMin: 4, prioridad: "paradas", modoTarjetas: "flexible", redesAnadidas: [], redesQuitadas: [] });
  assert.equal(m.general.margen, 15);
  assert.equal(m.escribir, true);
  // del formulario de antes (sin ajustes guardados)
  const f = ajustesGuardadosDe(null, { v: 1, valores: { "potencia-min": "100", "tomas-min": "1", "menos-paradas": "equilibrado", pago: "tesla_app" } });
  assert.deepEqual(cargaDe(f.carga), { potenciaMin: 100, tomasMin: 1, prioridad: "tiempo", modoTarjetas: "flexible", redesAnadidas: ["Tesla"], redesQuitadas: [] });
  // ida y vuelta por el guardado nuevo: lo que la pantalla escribe es lo que lee al abrir
  const escrito = guardadoDeAjustes({ margen: 20, redesPreferidas: ["Iberdrola"], tarjetas: ["waylet"] }, cargaDe({ prioridad: "paradas", redesAnadidas: ["Tesla"] }));
  const leido = ajustesGuardadosDe(escrito, null);
  assert.equal(leido.escribir, false);
  assert.deepEqual([leido.general.margen, leido.general.redesPreferidas, leido.general.tarjetas], [20, ["Iberdrola"], ["waylet"]]);
  assert.deepEqual([leido.carga.prioridad, leido.carga.redesAnadidas], ["paradas", ["Tesla"]]);
});

// ------------------------------------------------------------------------------------------------ textos

test("redes y resumen del viaje plegado: «Todas las redes · 150 kW o más · 2+ cargadores · menos tiempo»", () => {
  assert.equal(textoRedes([]), "Todas las redes");
  assert.equal(textoRedes(["Iberdrola"]), "Solo Iberdrola");
  assert.equal(textoRedes(["Iberdrola", "Repsol"]), "Solo Iberdrola y Repsol");
  assert.equal(textoRedes(["Iberdrola", "Repsol", "Endesa"]), "Solo Iberdrola, Repsol y Endesa");
  assert.equal(textoRedes(["a", "b", "c", "d", "e"]), "Solo a, b, c y 2 más");
  const base = { redes: [], potenciaMin: 150, tomasMin: 2, prioridad: "tiempo", modoTarjetas: "flexible", hayTarjetas: false };
  assert.equal(sn(resumenCarga(base)), "Todas las redes · 150 kW o más · 2+ cargadores · menos tiempo");
  assert.equal(sn(resumenCarga({ ...base, prioridad: "paradas", tomasMin: 1 })), "Todas las redes · 150 kW o más · cualquier número de cargadores · menos paradas");
  // «solo mis tarjetas» solo se dice con tarjetas y con ese modo
  assert.equal(sn(resumenCarga({ ...base, modoTarjetas: "solo", hayTarjetas: true, redes: ["Iberdrola"] })), "Solo Iberdrola · 150 kW o más · 2+ cargadores · menos tiempo · solo mis tarjetas");
  assert.equal(sn(resumenCarga({ ...base, modoTarjetas: "solo", hayTarjetas: false })), "Todas las redes · 150 kW o más · 2+ cargadores · menos tiempo");
  assert.equal(sn(resumenCarga({ ...base, modoTarjetas: "flexible", hayTarjetas: true })), "Todas las redes · 150 kW o más · 2+ cargadores · menos tiempo");
});

test("las dos prioridades y los dos usos de las tarjetas, con su ayuda", () => {
  assert.deepEqual(Object.keys(TEXTO_PRIORIDAD), ["tiempo", "paradas"]);
  assert.equal(textoPrioridad("tiempo"), "Menos tiempo");
  assert.equal(textoPrioridad("paradas"), "Menos paradas");
  assert.deepEqual(Object.keys(TEXTO_MODO_TARJETAS), ["flexible", "solo"]);
  assert.equal(TEXTO_MODO_TARJETAS.flexible.etiqueta, "Con flexibilidad");
  assert.equal(TEXTO_MODO_TARJETAS.solo.etiqueta, "Solo con mis tarjetas");
  assert.equal(TEXTO_MODO_TARJETAS.flexible.ayuda, "Usa tus tarjetas cuando cuadran bien; si no, otros cargadores que cumplen lo pedido.");
  for (const t of [...Object.values(TEXTO_PRIORIDAD), ...Object.values(TEXTO_MODO_TARJETAS)]) assert.ok(t.ayuda.length < 260 && t.ayuda.split(/(?<=\.)\s/).length <= 2, "ayuda corta: dos frases como mucho");
});

test("cómo se paga cada parada: con tarjeta, sin ella, y nada si el usuario no tiene tarjetas", () => {
  const con = { pago: { tarjeta: "electromaps", nombre: "Electromaps", precioKwh: 0.49, aprox: false } };
  const sin = { pago: { tarjeta: null, nombre: null, precioKwh: 0.65, aprox: true } };
  assert.equal(sn(textoPagoParada(con, { hayTarjetas: true })), "con Electromaps · 0,49 €/kWh");
  assert.equal(sn(textoPagoParada(sin, { hayTarjetas: true })), "sin tu tarjeta · pago directo ≈ 0,65 €/kWh");
  assert.equal(sn(textoPagoParada({ pago: { ...sin.pago, aprox: false } }, { hayTarjetas: true })), "sin tu tarjeta · pago directo 0,65 €/kWh");
  assert.equal(sn(textoPagoParada({ pago: { ...con.pago, aprox: true } }, { hayTarjetas: true })), "con Electromaps · ≈ 0,49 €/kWh");
  assert.equal(textoPagoParada(con, { hayTarjetas: false }), null);
  assert.equal(textoPagoParada(con), null);
  assert.equal(textoPagoParada({}, { hayTarjetas: true }), null, "sin `pago` (motor antiguo) no se inventa nada");
});

test("resumen de tarjetas: «2 paradas con tu tarjeta · 1 sin ella», con el ahorro solo si es positivo", () => {
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 2, sinTarjeta: 1, ahorroEuros: 0 })), "2 paradas con tu tarjeta · 1 sin ella");
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 1, sinTarjeta: 0, ahorroEuros: 0 })), "1 parada con tu tarjeta");
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 0, sinTarjeta: 2, ahorroEuros: 0 })), "Ninguna parada con tu tarjeta · 2 sin ella");
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 2, sinTarjeta: 1, ahorroEuros: 5.62 })), "2 paradas con tu tarjeta · 1 sin ella · ahorras ≈ 6 €");
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 2, sinTarjeta: 0, ahorroEuros: -3 })), "2 paradas con tu tarjeta");
  assert.equal(sn(textoResumenTarjetas({ conTarjeta: 2, sinTarjeta: 0, ahorroEuros: 0.3 })), "2 paradas con tu tarjeta", "un ahorro que redondea a 0 € no se dice");
  assert.equal(textoResumenTarjetas(null), null);
});

test("la otra prioridad: «Con menos paradas: 2 paradas en vez de 3, llegas 12 min más tarde» + «Ver», o «Es a la vez el más rápido y el de menos paradas»", () => {
  const r = resultadoBarcelonaConParadas(); // 2 paradas
  const hacia = (otra) => textoOtraPrioridad({ ...r, otraPrioridad: otra });
  const menos = hacia({ prioridad: "paradas", paradas: 1, minutosTotal: 410, difMinutos: 12.4, difParadas: -1, ajustes: { prioridad: "paradas" } });
  assert.equal(sn(menos.texto), "Con menos paradas: 1 parada en vez de 2, llegas 12 min más tarde");
  assert.deepEqual(menos.boton, { texto: TEXTO_VER, ajustes: { prioridad: "paradas" } });
  assert.equal(TEXTO_VER, "Ver");
  const mejor = hacia({ prioridad: "tiempo", paradas: 3, minutosTotal: 380, difMinutos: -15.2, difParadas: 1 });
  assert.equal(sn(mejor.texto), "Con menos tiempo: 3 paradas en vez de 2, llegas 15 min antes");
  assert.deepEqual(mejor.boton.ajustes, { prioridad: "tiempo" }, "sin parche del motor, el de la prioridad");
  assert.equal(sn(hacia({ prioridad: "paradas", paradas: 1, minutosTotal: 396, difMinutos: 0.2, difParadas: -1 }).texto), "Con menos paradas: 1 parada en vez de 2, llegas a la misma hora");
  assert.equal(sn(hacia({ prioridad: "paradas", paradas: 1, minutosTotal: 470, difMinutos: 75, difParadas: -1 }).texto), "Con menos paradas: 1 parada en vez de 2, llegas 1 h 15 min más tarde");
  // el mismo plan es a la vez el más rápido y el de menos paradas
  assert.deepEqual(hacia(null), { texto: "Es a la vez el más rápido y el de menos paradas", boton: null });
  // sin el campo (motor anterior) o fuera de «con paradas»: nada
  assert.equal(textoOtraPrioridad(r), null);
  assert.equal(textoOtraPrioridad({ ...resultadoBurgosSinParar(), otraPrioridad: null }), null);
});

test("la tarjeta de un trayecto: el pago de cada parada y el resumen solo con tarjetas; sin tarjetas, el texto de siempre", () => {
  const base = resultadoBarcelonaConParadas();
  const pagos = [{ tarjeta: "waylet", nombre: "Waylet", precioKwh: 0.62, aprox: false }, { tarjeta: null, nombre: null, precioKwh: 0.65, aprox: true }];
  const r = { ...base, paradas: base.paradas.map((p, i) => ({ ...p, pago: pagos[i] })), resumenTarjetas: { conTarjeta: 1, sinTarjeta: 1, ahorroEuros: 2.1 }, otraPrioridad: null };
  const con = textosResultado(r, efectivo(), { tarjetas: 1 });
  assert.equal(sn(con.paradas[0].pago), "con Waylet · 0,62 €/kWh");
  assert.equal(sn(con.paradas[1].pago), "sin tu tarjeta · pago directo ≈ 0,65 €/kWh");
  assert.equal(sn(con.tarjetas), "1 parada con tu tarjeta · 1 sin ella · ahorras ≈ 2 €");
  assert.equal(con.otraPrioridad.boton, null);
  // sin tarjetas: ni una palabra de tarjetas; el resto de la tarjeta es el de siempre
  const sin = textosResultado(r, efectivo(), { tarjetas: 0 });
  assert.deepEqual([sin.paradas[0].pago, sin.paradas[1].pago, sin.tarjetas], [null, null, null]);
  const antes = textosResultado(base, efectivo());
  assert.deepEqual(sin.paradas.map((p) => p.texto), antes.paradas.map((p) => p.texto));
  assert.equal(sin.resumen, antes.resumen);
  // las tarjetas también se leen de los ajustes efectivos (`tarjetas`: ids)
  assert.equal(sn(textosResultado(r, efectivo({ tarjetas: ["waylet"] })).tarjetas), "1 parada con tu tarjeta · 1 sin ella · ahorras ≈ 2 €");
  // un trayecto sin paradas no lleva resumen de tarjetas
  assert.equal(textosResultado({ ...resultadoBurgosSinParar(), resumenTarjetas: { conTarjeta: 0, sinTarjeta: 0, ahorroEuros: 0 } }, efectivo(), { tarjetas: 1 }).tarjetas, null);
  assert.match(NOTA_DIRECTO, /^Pago directo/);
});

// ------------------------------------------------------------------------------------------------ la página

test("index.html: el bloque «Carga» está dentro de «El viaje», antes de «Calcular», y se pliega con el formulario", () => {
  for (const id of ["parte-carga", "carga-redes", "redes-texto", "redes-preferidas", "redes-anadidas", "anadir-red", "buscar-red", "resultados-red", "carga-potencia", "carga-tomas",
    "opciones-prioridad", "grupo-tarjetas", "opciones-tarjetas", "resumen-carga", "pref-redes", "pref-tarjetas", "pref-tarjetas-vacio"]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, "g")) ?? []).length, 1, `#${id} una sola vez`);
  }
  const iForm = html.indexOf('id="formulario"');
  const iCarga = html.indexOf('id="parte-carga"');
  assert.ok(iForm < iCarga && iCarga < html.indexOf('id="btn-calcular"') && html.indexOf('id="btn-calcular"') < html.indexOf('id="resultado"'));
  assert.ok(html.indexOf('id="franja"') < iCarga, "el bloque va después de la franja y antes del botón");
  for (const t of ["Red de carga", "Potencia mínima del cargador", "Cargadores mínimos en el sitio", "Prioridad", "Tarjetas", "+ Añadir red"]) assert.ok(html.includes(t), t);
  // la tarjetas del bloque solo se ven con alguna tarjeta
  assert.match(html, /<fieldset[^>]*id="grupo-tarjetas"[^>]*hidden/);
  // «Redes preferidas» y «Mis tarjetas» en la configuración general
  const pref = html.slice(html.indexOf('id="preferencias"'), html.indexOf("</details>", html.indexOf('id="preferencias"')));
  assert.ok(pref.includes("Redes preferidas") && pref.includes("Mis tarjetas") && pref.includes("Sin tarjetas") && pref.includes("Margen de seguridad"));
  assert.ok(!/id="pref-(donde|potencia|tomas|paradas)"|Dónde cargas|Cómo pagas/.test(html));
});

test("sin duplicados: lo de la carga ya no está en «Más ajustes» ni en la configuración general, y no queda la pregunta única ni los atajos de antes", () => {
  const mas = html.slice(html.indexOf('id="mas-ajustes"'), html.indexOf("</details>", html.indexOf('id="mas-ajustes"')));
  for (const t of ["Potencia mínima", "Cargadores en el sitio", "Cargadores mínimos", "Prioridad", "Paradas", "atajo-", "atajos-carga", "Dónde cargas"]) assert.ok(!mas.includes(t), `«${t}» fuera de «Más ajustes»`);
  const pref = html.slice(html.indexOf('id="preferencias"'), html.indexOf("</details>", html.indexOf('id="preferencias"')));
  assert.ok(!/Potencia mínima|Cargadores en el sitio|Prioridad/.test(pref));
  assert.equal((html.match(/Potencia mínima del cargador/g) ?? []).length, 1);
  assert.ok(!/atajoCarga|atajo-donde|pregunta-pago|#atajos-carga/.test(app + html + css));
  assert.ok(!/\.pregunta-pago|\.campo-pago/.test(css));
});

test("ningún texto de carga o de pago de la pantalla nombra una tarjeta de marca", () => {
  const visible = html.replace(/Coche de referencia: Toyota C-HR\+[^<]*/, "").replace(/<script[\s\S]*?<\/script>/g, "");
  assert.ok(!/Toyota/i.test(visible), "index.html (salvo el coche de referencia)");
  assert.ok(!/Toyota/i.test(app.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")), "app.js (sin comentarios)");
  assert.ok(!/Toyota/.test(NOTA_DIRECTO));
});

test("app.js: «Carga» se pliega con el formulario, recalcula sin red al cambiar y los datos de carga se leen al abrir", () => {
  const plegar = app.slice(app.indexOf("function plegar()"), app.indexOf("function desplegar()"));
  assert.match(plegar, /\$\("#parte-carga"\)\.hidden = true/);
  const desplegar = app.slice(app.indexOf("function desplegar()"), app.indexOf('$("#btn-editar").addEventListener'));
  assert.match(desplegar, /\$\("#parte-carga"\)\.hidden = false/);
  const cambiar = app.slice(app.indexOf("function cambiarCarga("), app.indexOf("function opcionesRadio("));
  assert.match(cambiar, /editarCarga\(carga, viaje\?\.solo \?\? \{\}, cambios\)/);
  assert.match(cambiar, /guardarCarga\(\)/);
  assert.match(cambiar, /if \(viaje\) reevaluar\(\)/);
  // los valores de carga van a `ajustes.viaje` desde el estado, no desde el DOM: un cambio sin confirmar no se cuela
  assert.match(app, /viajeCarga = \{ \.\.\.v\.viaje, \.\.\.valoresDeCarga\(carga,/);
  // las redes añadidas que ya no existen en los datos no llegan al motor (se conservan en lo guardado)
  assert.match(app, /redesAnadidas: anadidasVigentes\(viajeCarga\.redesAnadidas\)/);
  // un «Calcular» nuevo vacía lo de «solo este viaje» (incluida la prioridad de «Ver») y reutiliza los datos ya leídos
  assert.match(app, /const nuevo = \{ entrada, viaje: ajViaje, solo: \{\},/);
  assert.match(app, /datosCarga: previos/);
  assert.match(app, /cargarDatosUI\(\);/);
  // «Ver» y los botones de «sin plan» pasan por el mismo camino de «solo este viaje»
  assert.match(app, /aplicarBoton\(x\.otraPrioridad\.boton\.ajustes\)/);
  assert.match(app, /h\("span", \{ class: "parada-pago" \}, p\.pago\)/);
  assert.match(app, /x\.tarjetas \? h\("p", \{ class: "t-tarjetas" \}, x\.tarjetas\)/);
  // el motor recibe solo las redes preferidas que siguen en los datos: lo que dice la pantalla («Todas las redes») es lo que filtra
  assert.match(app, /general: \{ \.\.\.general, redesPreferidas: preferidasVigentes\(\), coche: datosDelCoche\(\) \}/);
  assert.match(app, /const preferidasVigentes = \(\) => \(redes\.length \? redes\.filter\(\(r\) => general\.redesPreferidas\.includes\(r\.nombre\)\)/);
  // el resumen plegado dice lo que se carga
  assert.match(app, /resumenCarga\(\{ redes: redesDelViaje\(\), \.\.\.cargaDelViaje\(\), hayTarjetas: hayTarjetas\(\) \}\)/);
});

test("app.js: sin imports que el motor pueda retirar (la página carga aunque cambie la lista de formas de pago)", () => {
  const cabecera = app.slice(0, app.indexOf("const SIN_FAVORITOS"));
  for (const viejo of ["DONDE_CARGAS", "NIVELES_PARADAS", "PAGOS", "PARADAS_TEXTO", "etiquetaDonde", "ajustesGeneralesDe"]) assert.ok(!cabecera.includes(viejo), viejo);
});

test("css: estilos del bloque «Carga», las redes y las tarjetas", () => {
  for (const c of [".carga", ".lista-marcas", ".marca", ".chips", ".chip", ".chip-quitar", ".anadir-red-caja", ".red-resultado", ".opciones-ayuda", ".opcion-ayuda", ".t-otra", ".t-tarjetas", ".parada-pago", ".resumen-carga", ".pref-grupo"]) {
    assert.ok(css.includes(c), c);
  }
});

test("(e) una tarjeta que vale pero no publica precio: el texto dice que el precio es el directo del operador (aproximado) y la nota «Pago directo» se queda", () => {
  const sinPrecio = { pago: { tarjeta: "electromaps", nombre: "Electromaps", precioKwh: 0.61, aprox: true, precioDeTarjeta: false } };
  assert.equal(sn(textoPagoParada(sinPrecio, { hayTarjetas: true })), "con Electromaps · sin precio de tarjeta: pago directo ≈ 0,61 €/kWh");
  assert.ok(!/^con Electromaps · ≈/.test(sn(textoPagoParada(sinPrecio, { hayTarjetas: true }))), "no parece el precio de la tarjeta");
  // con precio de tarjeta, como siempre
  assert.equal(sn(textoPagoParada({ pago: { tarjeta: "electromaps", nombre: "Electromaps", precioKwh: 0.49, aprox: false, precioDeTarjeta: true } }, { hayTarjetas: true })), "con Electromaps · 0,49 €/kWh");
  // la nota de pago directo sale si alguna parada paga el precio directo, también con una tarjeta sin precio
  const r = resultadoBarcelonaConParadas();
  const ev = { ajustes: efectivo(), parcial: false, trayectos: [{ ...r, paradas: r.paradas.map((p) => ({ ...p, pago: { tarjeta: "electromaps", nombre: "Electromaps", precioKwh: 0.61, aprox: true, precioDeTarjeta: false } })) }] };
  assert.ok(notasDelResultado(ev).includes(NOTA_DIRECTO));
  const conTarjeta = { ...ev, trayectos: [{ ...r, paradas: r.paradas.map((p) => ({ ...p, pago: { tarjeta: "electromaps", nombre: "Electromaps", precioKwh: 0.49, aprox: false, precioDeTarjeta: true } })) }] };
  assert.ok(!notasDelResultado(conTarjeta).includes(NOTA_DIRECTO));
});

test("(g) «Cambiar»: «1 parada en vez de 2» en singular", () => {
  const a = (paradas, antes) => ({ id: "x", cargador: { nombre: "Fontellas, X", operador: "IONITY" }, km: 100, desvioKm: 1, precio: 0.5, enDestino: false, replanifica: { paradas, antes, cambian: [], difMinutos: 0 } });
  assert.match(sn(textoAlternativa(a(1, 2))), /1 parada en vez de 2/);
  assert.doesNotMatch(sn(textoAlternativa(a(1, 2))), /1 paradas/);
  assert.match(sn(textoAlternativa(a(2, 1))), /2 paradas en vez de 1/);
});
