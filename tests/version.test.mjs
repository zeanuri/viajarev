// index.html pide cada módulo de js/ con la huella de su contenido (tools/version.mjs): si un fichero cambia y no se corre la herramienta, esto falla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { conVersiones, mismoTexto, huellaDe } from "../tools/version.mjs";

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

test("index.html pide css/app.css con la huella de sus estilos de hoy (si falla: node tools/version.mjs)", () => {
  const raiz = fileURLToPath(new URL("..", import.meta.url));
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const m = /<link rel="stylesheet" href="css\/app\.css(?:\?v=([0-9a-f]{8}))?">/.exec(html);
  assert.ok(m, "hay un enlace a css/app.css");
  assert.equal(m[1], huellaDe(raiz, "css/app.css"), "la hoja de estilos cambió y index.html lleva otra huella: node tools/version.mjs");
});

test("conVersiones sustituye la huella de la hoja de estilos: la vieja o la ausente", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const sin = html.replace(/href="css\/app\.css\?v=[0-9a-f]+"/, 'href="css/app.css"');
  const vieja = html.replace(/href="css\/app\.css\?v=[0-9a-f]+"/, 'href="css/app.css?v=00000000"');
  assert.notEqual(sin, html);
  assert.ok(mismoTexto(conVersiones(sin), html));
  assert.ok(mismoTexto(conVersiones(vieja), html));
  assert.throws(() => conVersiones(html.replace(/<link rel="stylesheet" href="css\/app\.css[^>]*>/, "")), /css\/app\.css/);
});
