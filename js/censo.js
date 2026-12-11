// Censo oficial de puntos de recarga (DGT / MITECO) como cargadores de la parte 2. Puro: sin DOM, sin red y sin fs.
// Contrato en docs/CONTRATO.md § Carga (parte 2) → «Censo oficial». Lo genera `tools/censo.mjs` (datos/censo.json) y
// `datos/operadores.json` lo casa con nuestras marcas y le pone un precio APROXIMADO por forma de pago.
import { PAGOS } from "./contrato.js";
import { tarifaValida } from "./precios.js";

/** Prefijo de los ids del censo: no choca con los slugs de la lista revisada ni con `destino:<id>`. */
export const PREFIJO_ID_CENSO = "censo-";

const TARIFAS_TOYOTA = ["toyota_go", "toyota_active", "toyota_activeplus"];

/** Texto sin tildes ni signos, en minúsculas y con espacios simples: la forma en que se comparan los nombres de operador. */
export const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Índice de `datos/operadores.json`: { porCodigo, porMarca, nombres, porDefecto }.
 * Cada operador: { marca, codigos: ["ES*REP"], nombres: ["repsol soluciones"], aceptaToyota, inferido?, preciosAprox }.
 * `preciosAprox` por forma de pago: un número = precio aproximado (€/kWh con IVA); null = esa forma no vale con ese operador;
 * clave ausente en una tarifa Toyota de un operador de la tarjeta = «sin precio conocido»: vale `porDefecto`.
 * Un precio puede ser también un objeto horario (precios.js): `{ porHora: [{ de, a, precio }], festivo? }` (hoy, solo el pago directo de Eranovum).
 * `preciosVariables` (opcional): lista de claves de pago cuyo precio en ese operador cambia cada día y solo es aproximado (Zunder: ["zunder_app"]); ver `variablesDeOperador`.
 * `directo` (opcional): precio propio del pago directo según la potencia de la estación: `[{ desdeKw: 50, precio }, { desdeKw: 100, precio }, …]` (`precio` = un número o un
 * objeto horario); vale el tramo de mayor `desdeKw` que no pase de la potencia de la estación; por debajo del primero, o sin potencia, no hay precio directo propio.
 */
export function indexarOperadores(tabla) {
  const lista = Array.isArray(tabla?.operadores) ? tabla.operadores : null;
  if (!lista) throw new Error("operadores.json no es válido.");
  const porCodigo = new Map();
  const porMarca = new Map();
  const nombres = [];
  for (const o of lista) {
    porMarca.set(o.marca, o);
    for (const c of o.codigos ?? []) porCodigo.set(String(c).toUpperCase(), o);
    for (const n of o.nombres ?? []) nombres.push({ n: normalizar(n), o });
  }
  return { porCodigo, porMarca, nombres, porDefecto: tabla.porDefecto ?? {} };
}

/** Operador de nuestra tabla para una estación del censo: por código del operador (ES*XXX) y, si no hay código o no está, por nombre. null si no casa. */
export function casarOperador(codigo, nombre, indice) {
  const c = String(codigo ?? "").trim().toUpperCase();
  if (c && indice.porCodigo.has(c)) return indice.porCodigo.get(c);
  const n = normalizar(nombre);
  if (n) for (const x of indice.nombres) if (x.n && (n === x.n || n.startsWith(`${x.n} `))) return x.o;
  return null;
}

/**
 * Precio de pago directo propio de un operador para una estación de `potenciaKw` (ver `directo` en `indexarOperadores`), o null si no lo tiene:
 * sin lista `directo`, sin potencia, con una potencia menor que el primer `desdeKw` o con un precio que no vale.
 */
export function directoOperador(operador, potenciaKw) {
  if (!Array.isArray(operador?.directo) || !Number.isFinite(potenciaKw)) return null;
  let mejor = null;
  for (const t of operador.directo) if (Number.isFinite(t?.desdeKw) && potenciaKw >= t.desdeKw && (mejor === null || t.desdeKw > mejor.desdeKw)) mejor = t;
  return mejor === null ? null : tarifaValida(mejor.precio);
}

/** Precios aproximados de un operador (entrada de la tabla o null) para una estación de `potenciaKw` (opcional): las cinco formas de pago, null donde no vale. */
export function preciosDeOperador(operador, indice, potenciaKw = null) {
  const out = Object.fromEntries(PAGOS.map((p) => [p, null]));
  if (!operador) return out;
  for (const p of PAGOS) {
    if (p === "directo") continue;
    const x = operador.preciosAprox?.[p];
    if (typeof x === "number") out[p] = x;
    else if (x !== null && typeof x === "object" && tarifaValida(x) !== null) out[p] = x; // precio horario
    else if (x === undefined && operador.aceptaToyota && TARIFAS_TOYOTA.includes(p) && typeof indice.porDefecto?.[p] === "number") out[p] = indice.porDefecto[p];
  }
  // Pago directo en el cargador (siempre aproximado): el propio del operador según la potencia de la estación (Eranovum), si lo tiene; si no, Tesla, el de su app;
  // Zunder, el de su app; los demás, el de la tarjeta Toyota Go de ese operador y, si no acepta la tarjeta (Carrefour, Galp…), el de por defecto. Un operador sin casar no tiene precio.
  out.directo = directoOperador(operador, potenciaKw) ?? out.tesla_app ?? out.zunder_app ?? out.toyota_go ?? (typeof indice.porDefecto?.toyota_go === "number" ? indice.porDefecto.toyota_go : null);
  return out;
}

/**
 * Claves de pago de `precios` cuyo precio es variable en un operador (`preciosVariables` de operadores.json: el operador lo cambia cada día y solo es aproximado; Zunder),
 * para una estación de `potenciaKw`. Solo las claves que tienen precio; `directo` entra cuando su precio sale de una clave variable (la misma cadena que `preciosDeOperador`:
 * el propio del operador, Tesla, Zunder, la tarjeta Toyota Go) o cuando el operador lo declara. Las claves de la tarjeta Toyota no entran si el operador no las declara.
 */
export function variablesDeOperador(operador, indice, potenciaKw = null) {
  const lista = Array.isArray(operador?.preciosVariables) ? operador.preciosVariables : [];
  if (!lista.length) return [];
  const precios = preciosDeOperador(operador, indice, potenciaKw);
  const propio = directoOperador(operador, potenciaKw) !== null;
  const origenDirecto = propio ? "directo" : ["tesla_app", "zunder_app", "toyota_go"].find((k) => precios[k] !== null) ?? null;
  const out = lista.filter((k) => PAGOS.includes(k) && k !== "directo" && precios[k] !== null);
  if (precios.directo !== null && (lista.includes("directo") || lista.includes(origenDirecto))) out.push("directo");
  return out;
}

/**
 * Estaciones de `datos/censo.json` como cargadores de la parte 2: con el precio aproximado de su operador (por su marca) y `sinRevisar: true`.
 * Las de un operador que no está en la tabla salen sin ningún precio (no valen con ninguna forma de pago).
 */
export function cargadoresDeCenso(censo, indice) {
  const lista = Array.isArray(censo) ? censo : censo?.estaciones;
  if (!Array.isArray(lista)) throw new Error("censo.json no es válido.");
  return lista.map((e) => {
    const op = indice.porMarca.get(e.operador) ?? null;
    const variables = variablesDeOperador(op, indice, e.potenciaKw);
    return {
      id: e.id, nombre: e.nombre, operador: e.operador, lat: e.lat, lon: e.lon, potenciaKw: e.potenciaKw, tomasCc: e.tomasCc,
      precios: preciosDeOperador(op, indice, e.potenciaKw), ...(variables.length ? { preciosVariables: variables } : {}), sinRevisar: true, actualizado: e.actualizado ?? null,
    };
  });
}
