// Precios que dependen de la hora (Zunder, Eranovum): forma, validación y precio en un instante. Puro: sin DOM, sin red y sin fs.
// Contrato en docs/CONTRATO.md § Carga (parte 2) → «Precios por hora».
//
// Un precio (€/kWh con IVA) es un número, como siempre, o un objeto horario:
//   { "porHora": [ { "de": 0, "a": 8, "precio": 0.55 }, ... ], "festivo": 0.55 }
//  · `porHora`: tramos en horas de pared de Madrid (península), `de` incluida y `a` excluida, que cubren de 0 a 24 sin huecos ni solapes.
//  · `festivo` (opcional): precio de todo el día en sábado, domingo y festivo nacional; sin él, los tramos valen todos los días.
// La hora y el día de la semana salen de `partesMadrid` (el mismo Intl que `hora()` de vista.js): nunca de la zona del ordenador.
import { partesMadrid } from "./meteo.js";

export const ETIQUETA_FESTIVO = "fin de semana o festivo";

const finito = (x) => typeof x === "number" && Number.isFinite(x);
const positivo = (x) => finito(x) && x > 0;

/** Tramos de un precio horario ordenados por `de` (sin tocar el original). */
const ordenados = (x) => [...x.porHora].sort((a, b) => a.de - b.de);

/**
 * Por qué un objeto no es un precio horario válido (texto en castellano), o null si lo es: solo `porHora` y `festivo`; tramos con horas enteras
 * 0 ≤ de < a ≤ 24 y precio > 0; cubren de 0 a 24 sin huecos ni solapes; `festivo`, si está, es un número > 0.
 */
export function errorPrecioHorario(x) {
  if (x === null || typeof x !== "object" || Array.isArray(x)) return "no es un objeto";
  for (const k of Object.keys(x)) if (k !== "porHora" && k !== "festivo") return `clave desconocida «${k}»`;
  if (!Array.isArray(x.porHora) || !x.porHora.length) return "falta `porHora` (una lista de tramos)";
  if (x.festivo !== undefined && !positivo(x.festivo)) return "`festivo` no es un precio positivo";
  for (const t of x.porHora) {
    if (t === null || typeof t !== "object" || Array.isArray(t)) return "un tramo no es un objeto";
    if (!Number.isInteger(t.de) || !Number.isInteger(t.a) || t.de < 0 || t.a > 24 || t.de >= t.a) return `tramo con horas no válidas (de ${t.de} a ${t.a})`;
    if (!positivo(t.precio)) return `el tramo de ${t.de} a ${t.a} no tiene un precio positivo`;
  }
  let fin = 0;
  for (const t of ordenados(x)) {
    if (t.de < fin) return `los tramos se solapan en la hora ${t.de}`;
    if (t.de > fin) return `hueco entre las ${fin} y las ${t.de} h`;
    fin = t.a;
  }
  return fin === 24 ? null : `los tramos acaban a las ${fin} h, no a las 24`;
}

/** ¿Es un precio horario válido? */
export const esPrecioHorario = (x) => errorPrecioHorario(x) === null;

/** El precio tal cual si vale (un número > 0 o un objeto horario válido); si no, null. Es la regla de «tiene precio» de un cargador. */
export const tarifaValida = (x) => (positivo(x) || (x !== null && typeof x === "object" && esPrecioHorario(x)) ? x : null);

/** Precios de un precio horario: los de cada tramo y, si lo hay, el festivo. */
const todos = (x) => [...x.porHora.map((t) => t.precio), ...(x.festivo !== undefined ? [x.festivo] : [])];

/** El más caro de un precio (un número, él mismo; uno horario, su tramo o festivo más caro). null si no vale. */
export function precioMaximo(valor) {
  const v = tarifaValida(valor);
  if (v === null) return null;
  return typeof v === "number" ? v : Math.max(...todos(v));
}

/** { min, max } de un precio horario (todos sus tramos y el festivo); null para un número o un valor no válido: un número no tiene rango. */
export function rangoPrecio(valor) {
  const v = tarifaValida(valor);
  if (v === null || typeof v === "number") return null;
  const t = todos(v);
  return { min: Math.min(...t), max: Math.max(...t) };
}

const dosCifras = (n) => String(n).padStart(2, "0");

/** «AAAA-MM-DD» y día de la semana (0 = domingo … 6 = sábado) de un instante, en el calendario de Madrid. */
function diaMadrid(ms) {
  const p = partesMadrid(ms);
  return { iso: `${p.anio}-${dosCifras(p.mes)}-${dosCifras(p.dia)}`, semana: new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay(), hora: p.hora };
}

/** ¿Es sábado, domingo o una fecha de `festivos` (lista o Set de «AAAA-MM-DD») ese día en Madrid? Sin festivos, solo cuenta el fin de semana. */
export function esFestivo(ms, festivos) {
  const d = diaMadrid(ms);
  if (d.semana === 0 || d.semana === 6) return true;
  return festivos instanceof Set ? festivos.has(d.iso) : Array.isArray(festivos) && festivos.includes(d.iso);
}

/**
 * Precio en un instante: { precio, franja } o null si `valor` no es un precio válido.
 *  · un número → { precio, franja: null };
 *  · un precio horario con instante (`ms` finito) → el del tramo de esa hora de Madrid (o el festivo, si lo hay y el día lo es) y `franja`, «de 14 a 18 h»
 *    o «fin de semana o festivo»;
 *  · un precio horario sin instante → el más caro de todos (tramos y festivo) y `franja: null`.
 */
export function resolverPrecio(valor, ms, festivos) {
  const v = tarifaValida(valor);
  if (v === null) return null;
  if (typeof v === "number") return { precio: v, franja: null };
  if (!Number.isFinite(ms)) return { precio: Math.max(...todos(v)), franja: null };
  if (v.festivo !== undefined && esFestivo(ms, festivos)) return { precio: v.festivo, franja: ETIQUETA_FESTIVO };
  const { hora } = diaMadrid(ms);
  const t = v.porHora.find((x) => hora >= x.de && hora < x.a);
  return { precio: t.precio, franja: `de ${t.de} a ${t.a} h` };
}
