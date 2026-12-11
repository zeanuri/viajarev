// Guardado y restauración del último formulario (localStorage): funciones puras, sin DOM, para poder probarlas.
// La página (app.js) las usa con sus campos. Formato `v: 1`; `por` (puntos intermedios) es opcional, así que lo guardado
// antes de existir «Pasando por» se sigue leyendo.
import { MAX_POR } from "./ruta.js";
import { velocidadDeModoLegado } from "./motor.js";
import { PAGOS, POTENCIAS_MIN, TOMAS_MIN, NIVELES_PARADAS } from "./contrato.js";
import { leerNumero } from "./vista.js";

/**
 * Los campos de `valores` del formulario guardado (ids de la página). `soc-vuelta` («Salgo de vuelta con», opcional) se añadió después:
 * un formulario guardado sin él se lee igual y el campo queda vacío (la vuelta sale con lo que deja la ida). `velocidad-relativa` («Velocidad relativa», %) y
 * `velocidad-maxima` («Velocidad máxima», km/h, vacío = sin tope) sustituyen a los antiguos `modo` y `crucero`: ver `leerGuardado`.
 */
export const CAMPOS_FORMULARIO = ["bateria", "soc-vuelta", "velocidad-relativa", "velocidad-maxima", "ocupantes", "equipaje", "minimo", "pago", "potencia-min", "tomas-min", "menos-paradas", "salida-fecha", "salida-hora", "vuelta-fecha", "vuelta-hora"];

/** Los atajos de «Velocidad relativa» (% del límite): botones que ponen su valor en el campo. */
export const ATAJOS_VELOCIDAD = [90, 100, 110];

/** El atajo de `ATAJOS_VELOCIDAD` que coincide con lo escrito en «Velocidad relativa» (el botón que se ve pulsado), o null si no coincide con ninguno. */
export function atajoPulsado(texto) {
  const x = leerNumero(texto);
  return ATAJOS_VELOCIDAD.find((a) => a === x) ?? null;
}

/** ¿Supera el límite lo escrito en «Velocidad relativa»? (más de 100 %: sale el aviso de que la calculadora solo estima el consumo). Vacío o no numérico, no. */
export const superaLimite = (texto) => leerNumero(texto) > 100;

const lugarValido = (l) => Boolean(l) && typeof l.nombre === "string" && Number.isFinite(l.lat) && Number.isFinite(l.lon);
const lugarOnull = (l) => (lugarValido(l) ? l : null);

/**
 * Lo que se guarda. `por` es la lista de campos «Pasando por» tal como están en pantalla, en orden: un lugar o
 * null si el campo está vacío (así al volver aparecen los mismos campos).
 */
export function guardadoDeFormulario({ origen, destino, por = [], idaYVuelta, valores }) {
  return {
    v: 1,
    origen: origen ?? null,
    destino: destino ?? null,
    por: por.slice(0, MAX_POR).map((l) => l ?? null),
    idaYVuelta: Boolean(idaYVuelta),
    valores,
  };
}

/**
 * Lee lo guardado con desconfianza (puede venir roto o de una versión anterior).
 * Devuelve { origen, destino, por, idaYVuelta, valores } o null si no sirve. `campos`: los ids de `valores` que existen;
 * `minFecha` («AAAA-MM-DD»): una fecha anterior o mal formada no se restaura.
 */
export function leerGuardado(g, { campos, minFecha }) {
  if (!g || typeof g !== "object" || g.v !== 1) return null;
  const v = g.valores && typeof g.valores === "object" ? g.valores : {};
  const valores = {};
  for (const id of campos) {
    if (typeof v[id] !== "string") continue;
    if (id.endsWith("-fecha") && (v[id] < minFecha || !/^\d{4}-\d{2}-\d{2}$/.test(v[id]))) continue;
    valores[id] = v[id];
  }
  // Velocidad: un formulario de antes de la velocidad relativa trae `modo` y/o `crucero` (el de antes de los modos, solo `crucero`): se convierte con la función única
  // de migración de motor.js (normal → 100 %; ahorro → 92 %; rápido → 108 %; personalizado hasta 120 → 100 % con esa máxima; por encima de 120 → % aproximado, sin máxima).
  // Si trae algún campo nuevo, mandan los nuevos y lo antiguo se ignora.
  if (campos.includes("velocidad-relativa") && valores["velocidad-relativa"] === undefined && valores["velocidad-maxima"] === undefined
      && (typeof v.modo === "string" || typeof v.crucero === "string")) {
    const { relativa, maxima } = velocidadDeModoLegado({ modo: v.modo, crucero: v.crucero });
    valores["velocidad-relativa"] = String(relativa);
    if (maxima !== null) valores["velocidad-maxima"] = String(maxima);
  }
  // Cómo pagas (parte 2): opcional; un valor que no es ninguna forma de pago se descarta (queda la de por defecto)
  if (campos.includes("pago") && !PAGOS.includes(valores.pago)) delete valores.pago;
  // Potencia mínima del cargador: solo uno de los escalones; otro valor se descarta (quedan los 50 kW de por defecto)
  if (campos.includes("potencia-min") && !POTENCIAS_MIN.map(String).includes(valores["potencia-min"])) delete valores["potencia-min"];
  // Cargadores en el sitio: solo uno de los valores; otro valor (o un formulario guardado antes de existir) se descarta (queda el de por defecto, 2)
  if (campos.includes("tomas-min") && !TOMAS_MIN.map(String).includes(valores["tomas-min"])) delete valores["tomas-min"];
  // Paradas: solo uno de los niveles; otro valor (o un formulario guardado antes de existir) se descarta (queda el de por defecto, «rapido»)
  if (campos.includes("menos-paradas") && !NIVELES_PARADAS.includes(valores["menos-paradas"])) delete valores["menos-paradas"];
  return {
    origen: lugarOnull(g.origen),
    destino: lugarOnull(g.destino),
    por: Array.isArray(g.por) ? g.por.slice(0, MAX_POR).map(lugarOnull) : [],
    idaYVuelta: g.idaYVuelta !== false,
    valores,
  };
}

/**
 * Puntos intermedios para el cálculo, a partir de los campos de pantalla. Un campo sin elegir es un error del
 * formulario (no se ignora en silencio). Un punto marcado en el mapa sin nombre propio se llama «Punto intermedio N».
 * → { por: [{ lat, lon, nombre }], errores: [índice del campo vacío...] }
 */
export function puntosPorDelFormulario(campos) {
  const por = [];
  const errores = [];
  campos.forEach((l, i) => {
    if (!lugarValido(l)) { errores.push(i); return; }
    const delMapa = l.origen === "mapa" && !l.detalle;
    por.push({ lat: l.lat, lon: l.lon, nombre: delMapa ? `Punto intermedio ${i + 1}` : l.nombre });
  });
  return { por, errores };
}

// ---------------------------------------------------------------------------------------------- favoritos

/**
 * Dónde va un favorito usado como «Pasando por»: el índice del primer campo libre de `lugares` (la lista de lugares de los campos
 * «Pasando por» que ya hay, con null o undefined en los vacíos), `lugares.length` si todavía cabe otro campo (hay menos de `max`)
 * o -1 si no hay hueco (ya están los `max` y todos llenos).
 */
export function indiceHuecoPor(lugares, max = MAX_POR) {
  const libre = lugares.findIndex((l) => !lugarValido(l));
  if (libre >= 0) return libre;
  return lugares.length < max ? lugares.length : -1;
}

/** El lugar que recibe un selector al usar un favorito (sin el id ni lo demás del favorito). */
export const lugarDeFavorito = (f) => ({ nombre: f.nombre, detalle: f.detalle ?? "", lat: f.lat, lon: f.lon });

/** Nombre con el que se guarda un favorito: el que teclea el usuario (sin espacios sobrantes) o, si lo deja vacío, el del sitio. */
export function nombreDeFavorito(texto, lugar) {
  return String(texto ?? "").trim() || lugar.nombre;
}
