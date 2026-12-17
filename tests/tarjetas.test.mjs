// Validación de datos/tarjetas.json (catálogo de tarjetas y apps de carga): formato, ids únicos, redes que existen en los datos, precios plausibles (por tramos de potencia y por horas), exclusiones. Sin red.
// Los nombres de red se comprueban contra los ficheros que mantenemos nosotros (cargadores.json y operadores.json). El censo se actualiza solo cada mes (tarea ViajarEV-Censo, que descarta el
// censo nuevo si esta suite falla): un nombre que el censo de hoy no tiene es un AVISO (diagnóstico de la prueba), nunca un fallo; en la app, una red que no existe no casa con ninguna estación.
//   node --test tests/tarjetas.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tarjetasValidas } from "../js/calculo.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const leer = (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));

const TARJETAS = leer("datos/tarjetas.json");
const CENSO = leer("datos/censo.json");
const CARGADORES = leer("datos/cargadores.json");
const OPERADORES = leer("datos/operadores.json");

const partes = (operador) => (typeof operador === "string" ? operador.split(" | ").map((x) => x.trim()).filter(Boolean) : []);
// Redes de los ficheros que cambian solo cuando los cambiamos nosotros: el `operador` de cargadores.json y la `marca` de operadores.json, partidos por " | "
const REDES_FIJAS = new Set();
for (const e of CARGADORES) for (const n of partes(e.operador)) REDES_FIJAS.add(n);
for (const o of OPERADORES.operadores) for (const n of partes(o.marca)) REDES_FIJAS.add(n);
// Redes del censo de hoy (cambia cada mes)
const REDES_CENSO = new Set();
for (const e of CENSO.estaciones) for (const n of partes(e.operador)) REDES_CENSO.add(n);
const REDES = new Set([...REDES_FIJAS, ...REDES_CENSO]);

/** Comprueba que la red existe en los datos (fallo si no está en ninguno de los tres) y avisa si el censo de hoy no la tiene. */
function existeRed(t, red, msg, { fijas = REDES_FIJAS, censo = REDES_CENSO } = {}) {
  assert.ok(fijas.has(red) || censo.has(red), msg);
  if (!censo.has(red)) t.diagnostic(`AVISO: la red «${red}» no está en el censo de hoy (sí en cargadores.json u operadores.json): puede que el censo la haya renombrado.`);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const esFecha = (s) => typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const precioValido = (p) => p === null || (typeof p === "number" && Number.isFinite(p) && p >= 0.1 && p <= 1.5);

test("cabecera: version 1, actualizado ISO, nota y lista de tarjetas", () => {
  assert.equal(TARJETAS.version, 1);
  assert.ok(esFecha(TARJETAS.actualizado), "actualizado ISO");
  assert.equal(typeof TARJETAS.nota, "string");
  assert.ok(TARJETAS.nota.length > 0);
  assert.ok(Array.isArray(TARJETAS.tarjetas));
  assert.ok(TARJETAS.tarjetas.length >= 10, "al menos 10 tarjetas");
});

test("ids: ascii, minúsculas, guiones, únicos", () => {
  const vistos = new Set();
  for (const t of TARJETAS.tarjetas) {
    assert.match(t.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `id ${t.id}`);
    assert.ok(!vistos.has(t.id), `id repetido ${t.id}`);
    vistos.add(t.id);
  }
});

test("cada tarjeta: campos, tipo, nombre, cuota, fuente https, fecha ISO", () => {
  for (const t of TARJETAS.tarjetas) {
    assert.equal(typeof t.nombre, "string", t.id);
    assert.ok(t.nombre.length > 0, t.id);
    assert.ok(["red", "itinerancia"].includes(t.tipo), `tipo de ${t.id}`);
    assert.ok(t.cuota === null || (typeof t.cuota === "string" && t.cuota.length > 0), `cuota de ${t.id}`);
    assert.equal(typeof t.fuente, "string", t.id);
    assert.match(t.fuente, /^https:\/\/[^\s/]+\.[^\s/]+/, `fuente https de ${t.id}`);
    assert.ok(esFecha(t.fecha), `fecha ISO de ${t.id}`);
    assert.ok(t.fecha <= TARJETAS.actualizado, `fecha de ${t.id} no posterior a «actualizado»`);
  }
});

test("redes: «todas» o lista no vacía de redes que existen en los datos; una «red» no es «todas»", (t) => {
  for (const tj of TARJETAS.tarjetas) {
    if (tj.redes === "todas") { assert.equal(tj.tipo, "itinerancia", `${tj.id}: «todas» solo en itinerancia`); continue; }
    assert.ok(Array.isArray(tj.redes) && tj.redes.length > 0, `redes de ${tj.id}`);
    assert.equal(new Set(tj.redes).size, tj.redes.length, `redes repetidas en ${tj.id}`);
    for (const r of tj.redes) existeRed(t, r, `${tj.id}: la red «${r}» no está en los datos`);
    if (tj.tipo === "red") assert.ok(tj.redes.length <= 3, `${tj.id}: una «red» con más de 3 redes pide ser itinerancia`);
  }
});

test("nombres limpios: sin « | » ni rutas, para mostrarlos tal cual en «Mis tarjetas»; `nota`, si hay, es texto", () => {
  for (const x of TARJETAS.tarjetas) {
    assert.ok(!x.nombre.includes(" | "), `nombre de ${x.id}: «${x.nombre}»`);
    if (x.nota !== undefined) assert.ok(typeof x.nota === "string" && x.nota.length > 0, `nota de ${x.id}`);
  }
});

/** Todos los precios de una entrada de `precios` (`porDefecto` o `porRed[red]`): un número, un precio horario o `tramos` → lista de números. */
function numerosDe(e) {
  if (e === null) return [];
  if (typeof e === "number") return [e];
  if (Array.isArray(e.tramos)) return e.tramos.flatMap((x) => numerosDe(x.precio));
  return [...e.porHora.map((x) => x.precio), ...(e.festivo !== undefined ? [e.festivo] : [])];
}

test("precios: porDefecto y porRed nulos, un número, por horas o por tramos de potencia, entre 0,1 y 1,5 €/kWh; porRed solo con redes de la tarjeta; `aprox` booleano", (t) => {
  for (const x of TARJETAS.tarjetas) {
    assert.equal(typeof x.precios, "object", x.id);
    assert.ok(x.precios !== null, x.id);
    assert.ok("porDefecto" in x.precios, `porDefecto de ${x.id}`);
    for (const p of numerosDe(x.precios.porDefecto)) assert.ok(precioValido(p), `${x.id}: porDefecto ${p}`);
    if (x.precios.aprox !== undefined) assert.equal(typeof x.precios.aprox, "boolean", `aprox de ${x.id}`);
    for (const [red, e] of Object.entries(x.precios.porRed ?? {})) {
      existeRed(t, red, `${x.id}: porRed «${red}» no está en los datos`);
      if (Array.isArray(x.redes)) assert.ok(x.redes.includes(red), `${x.id}: porRed «${red}» fuera de redes`);
      for (const p of numerosDe(e)) assert.ok(precioValido(p), `${x.id}: porRed ${red} = ${p}`);
    }
  }
  // todo el catálogo lo acepta el motor: ninguna tarjeta se tira por mal formada
  assert.equal(tarjetasValidas(TARJETAS).length, TARJETAS.tarjetas.length, "tarjetasValidas descarta alguna tarjeta del catálogo");
});

test("tramos de potencia: desdeKw distintos y ≥ 0, y un tramo sin tope inferior (desdeKw ≤ 50) para que toda estación de 50 kW o más tenga precio; `aprox` booleano", () => {
  let hay = 0;
  for (const x of TARJETAS.tarjetas) {
    const entradas = [x.precios.porDefecto, ...Object.values(x.precios.porRed ?? {})].filter((e) => e !== null && typeof e === "object" && Array.isArray(e.tramos));
    for (const e of entradas) {
      hay++;
      const kw = e.tramos.map((y) => y.desdeKw);
      assert.ok(kw.every((v) => Number.isFinite(v) && v >= 0), `${x.id}: desdeKw`);
      assert.equal(new Set(kw).size, kw.length, `${x.id}: desdeKw repetido`);
      assert.ok(Math.min(...kw) <= 50, `${x.id}: ningún tramo cubre los 50 kW`);
      for (const y of e.tramos) if (y.aprox !== undefined) assert.equal(typeof y.aprox, "boolean", `${x.id}: aprox de un tramo`);
    }
  }
  assert.ok(hay >= 3, "Waylet, Wenea y Eranovum llevan tramos");
});

test("precios que se sabe que valen solo para una potencia o que son un «desde»: Waylet (Repsol), Wenea, Eranovum e IONITY", () => {
  const por = (id) => TARJETAS.tarjetas.find((x) => x.id === id);
  const kws = (e) => e.tramos.map((y) => [y.desdeKw, y.aprox === true]);
  assert.deepEqual(kws(por("waylet").precios.porRed.Repsol), [[150, false], [0, true]], "0,62 solo ultrarrápida; «desde 0,48» por debajo, aproximado");
  assert.deepEqual(por("wenea").precios.porDefecto.tramos.map((y) => [y.desdeKw, y.precio]), [[150, 0.59], [0, 0.49]]);
  assert.deepEqual(por("eranovum").precios.porDefecto.tramos.map((y) => y.desdeKw), [150, 100, 50]);
  assert.equal(por("ionity").precios.aprox, true, "«desde 0,62»");
});

test("excluye: lista de redes que existen en los datos; toda tarjeta de itinerancia excluye Tesla; la de Toyota, los operadores que no aceptan su tarjeta (operadores.json)", (t) => {
  for (const x of TARJETAS.tarjetas) {
    if (x.excluye !== undefined) {
      assert.ok(Array.isArray(x.excluye) && x.excluye.length > 0, `excluye de ${x.id}`);
      assert.equal(new Set(x.excluye).size, x.excluye.length, `excluye repetido en ${x.id}`);
      for (const r of x.excluye) existeRed(t, r, `${x.id}: excluye «${r}», que no está en los datos`);
    }
    if (x.tipo === "itinerancia" && x.redes === "todas") assert.ok(x.excluye?.includes("Tesla"), `${x.id}: una tarjeta de itinerancia no vale en Tesla`);
  }
  const noToyota = OPERADORES.operadores.filter((o) => o.aceptaToyota === false).map((o) => o.marca).sort();
  assert.ok(noToyota.length >= 7 && noToyota.includes("Tesla") && noToyota.includes("Galp"));
  assert.deepEqual([...TARJETAS.tarjetas.find((x) => x.id === "toyota-charging").excluye].sort(), noToyota);
});

test("nota: dice que la validez de las tarjetas de itinerancia se da por buena según cada emisor", () => {
  assert.match(TARJETAS.nota, /itinerancia/);
  assert.match(TARJETAS.nota, /emisor/);
});

test("un nombre de red que falta en el censo es un aviso, no un fallo; uno que no está en ningún dato sigue siendo un fallo", () => {
  const avisos = [];
  const t = { diagnostic: (m) => avisos.push(m) };
  // la red está en operadores.json / cargadores.json pero el censo (renombrado en la tarea mensual) ya no la trae: aviso
  existeRed(t, "Wenea", "Wenea", { fijas: new Set(["Wenea"]), censo: new Set(["Otra"]) });
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /AVISO.*Wenea.*censo/);
  // en el censo pero no en los ficheros fijos: vale, sin aviso
  existeRed(t, "Nueva", "Nueva", { fijas: new Set(), censo: new Set(["Nueva"]) });
  assert.equal(avisos.length, 1);
  // en ningún dato: un nombre mal escrito al añadir una tarjeta
  assert.throws(() => existeRed(t, "Wenae", "no está", { fijas: new Set(["Wenea"]), censo: new Set(["Wenea"]) }), /no está/);
});
