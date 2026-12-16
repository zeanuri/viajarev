#!/usr/bin/env node
// Versiona los módulos de la página por su contenido: escribe en index.html, entre las marcas «versiones», un import map que pide cada
// js/*.js con «?v=<huella>» (los 8 primeros caracteres de su SHA-256), y pone la misma huella en el enlace a css/app.css (fuera del bloque:
// un import map no vale para una hoja de estilos). Así un navegador nunca mezcla un módulo o unos estilos viejos de su caché con otros
// nuevos (pasó el 11-dic-2026 en local: un `coches.js` viejo sin `avisoBateria` paró la página entera). Se corre antes de publicar;
// tests/version.test.mjs falla si index.html no tiene las huellas de los ficheros de hoy.
//
//   node tools/version.mjs [--comprobar]
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
export const INICIO = "<!-- versiones: las escribe tools/version.mjs; no se editan a mano -->";
export const FIN = "<!-- /versiones -->";

/** Los 8 primeros caracteres del SHA-256 de un fichero de la web (`ruta` desde la raíz, p. ej. «js/app.js»). */
// la huella es del texto con los finales de línea en LF: así sale igual en un clon con CRLF (Windows, core.autocrlf) que en uno con LF
export const huellaDe = (raiz, ruta) => createHash("sha256").update(readFileSync(join(raiz, ruta), "utf8").replace(/\r\n/g, "\n")).digest("hex").slice(0, 8);

/** El bloque del import map para los módulos de js/ de hoy (ordenados por nombre). */
export function bloqueVersiones(raiz = RAIZ) {
  const modulos = readdirSync(join(raiz, "js")).filter((f) => f.endsWith(".js")).sort();
  const imports = Object.fromEntries(modulos.map((f) => [`./js/${f}`, `./js/${f}?v=${huellaDe(raiz, `js/${f}`)}`]));
  return `${INICIO}\n<script type="importmap">\n${JSON.stringify({ imports }, null, 1)}\n</script>\n${FIN}`;
}

/** Dos textos iguales sin contar los finales de línea (CRLF o LF). */
export const mismoTexto = (a, b) => a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");

/** index.html con el bloque al día (sustituye el que haya entre las marcas). */
export function conVersiones(html, raiz = RAIZ) {
  const i = html.indexOf(INICIO), f = html.indexOf(FIN);
  if (i < 0 || f < i) throw new Error("index.html no tiene las marcas de «versiones».");
  const hoja = /href="css\/app\.css(\?v=[0-9a-f]+)?"/;
  if (!hoja.test(html)) throw new Error("index.html no enlaza css/app.css.");
  return (html.slice(0, i) + bloqueVersiones(raiz) + html.slice(f + FIN.length)).replace(hoja, `href="css/app.css?v=${huellaDe(raiz, "css/app.css")}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ruta = join(RAIZ, "index.html");
  const html = readFileSync(ruta, "utf8");
  const nuevo = conVersiones(html);
  const igual = mismoTexto(nuevo, html);
  if (process.argv.includes("--comprobar")) { console.log(igual ? "Versiones al día." : "Versiones desfasadas: corre node tools/version.mjs"); process.exit(igual ? 0 : 1); }
  if (!igual) writeFileSync(ruta, nuevo);
  console.log(igual ? "Versiones ya al día." : "Versiones actualizadas en index.html.");
}
