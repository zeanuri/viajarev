// Pruebas de las piezas puras de la franja y la edición del Plan 02 (js/formulario.js): contador de ediciones, retardo de los campos de texto
// y los campos que se guardan con el viaje (sin «Dónde cargas» ni las otras tres preferencias, que pasan a la configuración general).
//   node --test tests/plan02_formulario.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMPOS_VIAJE, contadorEdiciones, retardar, guardadoDeFormulario, leerGuardado } from "../js/formulario.js";

test("el viaje guarda sus campos sin las preferencias de carga, que van al bloque «Carga» y a la configuración general", () => {
  const CAMPOS_LEGADO = ["pago", "potencia-min", "tomas-min", "menos-paradas"];
  for (const id of CAMPOS_LEGADO) assert.ok(!CAMPOS_VIAJE.includes(id), id);
  assert.equal(new Set(CAMPOS_VIAJE).size, CAMPOS_VIAJE.length);
  assert.equal(CAMPOS_VIAJE.length, 11);
  for (const id of ["bateria", "soc-vuelta", "velocidad-relativa", "velocidad-maxima", "ocupantes", "equipaje", "minimo", "salida-fecha", "salida-hora", "vuelta-fecha", "vuelta-hora"]) assert.ok(CAMPOS_VIAJE.includes(id), id);
  // un formulario guardado antes trae los campos viejos: se leen sin error y no pasan a `valores` (los migra `ajustesGuardadosDe`, en ajustes.js)
  const viejo = { v: 1, origen: null, destino: null, por: [], idaYVuelta: true, valores: { bateria: "90", pago: "toyota_go", "potencia-min": "100", "tomas-min": "4", "menos-paradas": "minimas" } };
  const nuevo = leerGuardado(viejo, { campos: CAMPOS_VIAJE, minFecha: "2020-01-01" });
  assert.deepEqual(Object.keys(nuevo.valores), ["bateria"]);
  const g = guardadoDeFormulario({ origen: null, destino: null, idaYVuelta: false, valores: Object.fromEntries(CAMPOS_VIAJE.map((id) => [id, "1"])) });
  assert.ok(!("pago" in g.valores));
});

test("contador de ediciones: solo vale la última", () => {
  const c = contadorEdiciones();
  const a = c.abrir();
  const b = c.abrir();
  assert.ok(!c.esUltima(a));
  assert.ok(c.esUltima(b));
  assert.equal(c.ultima(), b);
  const d = c.abrir();
  assert.ok(!c.esUltima(b) && c.esUltima(d));
});

test("retardar: una sola ejecución tras la última llamada; Intro o salir del campo la adelantan; cancelar la descarta", () => {
  // reloj de mentira
  let ahora = 0;
  let cola = [];
  const reloj = {
    setTimeout: (f, ms) => { const t = { f, en: ahora + ms }; cola.push(t); return t; },
    clearTimeout: (t) => { cola = cola.filter((x) => x !== t); },
  };
  const avanzar = (ms) => { ahora += ms; for (const t of cola.filter((x) => x.en <= ahora)) { cola = cola.filter((x) => x !== t); t.f(); } };
  let n = 0;
  const r = retardar(() => { n++; }, 300, reloj);
  r.llamar(); avanzar(100); r.llamar(); avanzar(100); r.llamar();
  assert.equal(n, 0);
  assert.ok(r.pendiente());
  avanzar(299);
  assert.equal(n, 0);
  avanzar(1);
  assert.equal(n, 1, "tres pulsaciones, una ejecución");
  assert.ok(!r.pendiente());
  r.llamar();
  assert.equal(r.ahora(), true);
  assert.equal(n, 2);
  assert.equal(r.ahora(), false, "sin nada pendiente no hace nada");
  avanzar(1000);
  assert.equal(n, 2);
  r.llamar(); r.cancelar(); avanzar(1000);
  assert.equal(n, 2);
});
