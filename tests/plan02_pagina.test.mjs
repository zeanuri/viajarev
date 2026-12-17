// La pantalla del Plan 02 (fases 2 y 3): estructura de index.html y cableado de app.js, comprobados sobre el texto (sin navegador).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TEXTO_AUTOMATICA } from "../js/vista.js";

const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), "utf8");
const app = leer("js/app.js");
const html = leer("index.html");
const css = leer("css/app.css");

test("index.html: configuración general, franja y «Más ajustes» con sus controles", () => {
  for (const id of ["preferencias", "pref-margen", "pref-redes", "pref-tarjetas",
    "resumen-viaje", "btn-editar", "btn-cancelar-edicion", "franja", "bateria", "salida-hora", "tiempo-previsto", "tiempo-exigente",
    "mas-ajustes", "solo-texto", "minimo", "grupo-vuelta", "vuelta-hora", "soc-vuelta", "velocidad-relativa", "velocidad-maxima", "errores", "btn-calcular"]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, "g")) ?? []).length, 1, `#${id} una sola vez`);
  }
  assert.ok(html.indexOf('id="mi-coche"') < html.indexOf('id="formulario"'), "el coche va antes del viaje");
  // el primer uso pide solo el coche: las preferencias están ocultas hasta que haya coche
  assert.match(html, /<details[^>]*id="preferencias"[^>]*hidden/);
  assert.ok(!/Te falta|palancas|Para llegar con más margen/.test(html + app));
});

test("app.js: un solo adaptador de motor; sin import nominal del motor nuevo (la página carga aunque falte)", () => {
  assert.match(app, /import \* as calculo from "\.\/calculo\.js";/);
  const ini = app.indexOf("function adaptadorMotor");
  const adaptador = app.slice(ini, app.indexOf("\n}\n", ini));
  for (const f of ["obtenerViaje", "evaluarViaje", "necesitaRed", "reintentarDatos", "alternativasDeParada"]) assert.ok(adaptador.includes(`c.${f}(`), `${f} solo en el adaptador`);
  const fuera = app.replace(adaptador, "");
  assert.ok(!/calculo\.(obtenerViaje|evaluarViaje|necesitaRed|reintentarDatos|alternativasDeParada)\(|\bc\.(obtenerViaje|evaluarViaje)\(/.test(fuera), "ninguna otra llamada directa al motor");
  assert.ok(!/import \{[^}]*\b(obtenerViaje|evaluarViaje)\b[^}]*\} from "\.\/calculo\.js"/.test(app));
});

test("app.js: la migración de lo guardado se lee antes de cualquier guardarFormulario(), y la pregunta única de antes ya no existe", () => {
  const i = app.indexOf("ajustesGuardadosDe(leerAlmacen(CLAVE_AJUSTES), leerAlmacen(CLAVE_FORMULARIO))");
  assert.ok(i > 0);
  assert.ok(i < app.search(/\n\s+guardarFormulario\(\);/), "migración antes del primer guardado del formulario");
  assert.ok(!/botonesPreguntaPago|textoPreguntaPago|pregunta-pago|preguntaPago/.test(app + html + css));
});

test("app.js: un solo mapa del viaje, sin clic; las marcas de la vuelta llevan su clase", () => {
  const creaciones = app.match(/crearMapa\([^)]*\)/g) ?? [];
  assert.equal(creaciones.filter((c) => c.includes("interactivo: false")).length, 1);
  assert.match(app, /parada-vuelta/);
});

test("app.js: los últimos cálculos mandan (secuencia) y los botones actúan al momento", () => {
  assert.match(app, /secuencia/);
  assert.match(app, /requestAnimationFrame/);
  assert.match(app, /PAUSA_FRANJA_MS/);
  assert.match(app, /retardar\(/);
});

test("css: estilos del Plan 02 presentes y sin los de «palancas»", () => {
  for (const c of [".resumen-viaje", ".franja", ".recalculando", ".e-sin_plan", ".marca-chip", ".etiqueta-manual", ".formulario.plegado"]) assert.ok(css.includes(c), c);
  assert.ok(!/t-palancas|t-hueco/.test(css));
});

// El cuerpo de una función de `app.js` (hasta su cierre, a la sangría de dos espacios), para comprobar su cableado sin navegador
const cuerpoDe = (nombre) => {
  const i = app.indexOf(`function ${nombre}(`);
  assert.ok(i > 0, `${nombre} existe`);
  return app.slice(i, app.indexOf("\n  }\n", i));
};

test("«Automática»: el botón solo sale en una parada a mano, la suelta del conjunto de «solo este viaje» y recalcula sin red", () => {
  const soltar = cuerpoDe("soltar");
  assert.match(soltar, /viaje\.solo = soltarParada\(ajustesCompletos\(\), r\.id, p\.id\)\.soloEsteViaje;/);
  assert.match(soltar, /await reevaluar\(\)/);
  assert.match(app, /p\.manual \? h\("button", \{ type: "button", class: "boton", onclick: \(\) => soltar\(r, real\) \}, TEXTO_AUTOMATICA\) : null/);
  assert.equal(TEXTO_AUTOMATICA, "Automática");
});

test("«Solo este viaje»: cada «Calcular» parte de un conjunto vacío y no toca la configuración general", () => {
  const ejecutar = cuerpoDe("ejecutar");
  assert.match(ejecutar, /const nuevo = \{ entrada, viaje: ajViaje, solo: \{\},/, "el viaje nuevo nace con `solo` vacío (atajos, sugerencias, paradas a mano y tiempo exigente)");
  assert.ok(!/\bgeneral\s*=[^=]/.test(ejecutar) && !/guardarGeneral\(\)/.test(ejecutar), "un «Calcular» no cambia ni guarda la configuración general");
  // los atajos y las sugerencias escriben solo en `viaje.solo`, nunca en `general`
  for (const f of ["aplicarBoton", "cambiarParada", "soltar"]) {
    const c = cuerpoDe(f);
    assert.match(c, /viaje\.solo = /, f);
    assert.ok(!/\bgeneral\s*=[^=]/.test(c), `${f} no toca la configuración general`);
  }
  assert.match(app, /\$\("#tiempo-exigente"\)\.addEventListener\("click", \(\) => \{ if \(viaje\) \{ viaje\.solo = \{ \.\.\.viaje\.solo, exigente: true \}/);
});

test("pantalla estrecha: velocidad (campo) y tiempo cada uno en su fila; las distancias van debajo de las paradas; tras «Calcular» la pantalla va al resumen", () => {
  assert.match(html, /<div class="franja-fila franja-fila-atajos">/);
  assert.match(css, /@media \(max-width: 559px\)[^}]*\{[\s\S]*?\.franja-fila-atajos \{ grid-template-columns: minmax\(0, 1fr\)/);
  const tarjeta = app.slice(app.indexOf("function tarjetaResultado("), app.indexOf("// ---- mapa del viaje"));
  assert.ok(tarjeta.indexOf('class: "paradas"') < tarjeta.indexOf('class: "t-distancia"'), "la distancia va después de las paradas");
  assert.ok(tarjeta.indexOf('class: "t-titulo"') < tarjeta.indexOf('class: "pastilla"') && tarjeta.indexOf('class: "pastilla"') < tarjeta.indexOf('class: "t-distancia"'));
  const ejecutar = cuerpoDe("ejecutar");
  // en ancha, al resumen del viaje; en estrecha (< 560 px), a la tarjeta del resultado, para que se vea la primera parada entera
  assert.match(ejecutar, /max-width: 559px/);
  assert.match(ejecutar, /#resultado \.trayecto"\)\) \|\| resumenViaje/);
  assert.match(ejecutar, /destino\.scrollIntoView\(\{ block: "start"/);
});

test("(f) la velocidad máxima fuera de 30-200 km/h señala su propio campo, como la velocidad relativa", () => {
  assert.match(app, /velocidadRelativa: enRango\(numero\("velocidad-relativa"/);
  assert.match(app, /velocidadMaxima: enRango\(numero\("velocidad-maxima", "Velocidad máxima", \{ vacio: null \}\), "velocidad-maxima", "Velocidad máxima", LIMITES_MAXIMA\)/);
});

test("(h) «sin revisar» y «Elegida por ti» no salen pegados: hay un espacio antes de cada etiqueta de la parada", () => {
  assert.match(app, /p\.manual \? " " : null, p\.manual \? h\("span", \{ class: "etiqueta-manual" \}/);
  assert.match(app, /p\.pago \? " " : null, p\.pago \? h\("span", \{ class: "parada-pago" \}/);
});

test("(j) «Calcular» valida los ajustes (masa máxima incluida) antes de pedir nada a la red", () => {
  const ini = app.indexOf("async function ejecutar(calculo)");
  const cuerpo = app.slice(ini, app.indexOf("\n  }\n", ini));
  assert.ok(cuerpo.indexOf("validarAjustes(") > 0 && cuerpo.indexOf("validarAjustes(") < cuerpo.indexOf("motor.obtener("), "validarAjustes antes de motor.obtener");
});
