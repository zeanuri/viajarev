// index.html pide cada módulo de js/ con la huella de su contenido (tools/version.mjs): si un fichero cambia y no se corre la herramienta, esto falla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conVersiones, mismoTexto } from "../tools/version.mjs";

test("index.html lleva las huellas de los módulos de hoy (si falla: node tools/version.mjs)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(mismoTexto(conVersiones(html), html), "versiones desfasadas: node tools/version.mjs");
});

test("la huella no depende de los finales de línea (un clon con CRLF y otro con LF dan las mismas)", () => {
  assert.ok(mismoTexto("a\r\nb", "a\nb"));
  assert.ok(!mismoTexto("a\nb", "a\nc"));
});

test("el módulo de entrada se carga por el import map (con <script src> la huella no se aplicaría a app.js)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(!/<script[^>]+src="js\/app\.js"/.test(html));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('import "./js/app.js"'));
});
