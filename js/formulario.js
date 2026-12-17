// Guardado y restauración del último formulario (localStorage): funciones puras, sin DOM, para poder probarlas.
// La página (app.js) las usa con sus campos. Formato `v: 1`; `por` (puntos intermedios) es opcional, así que lo guardado
// antes de existir «Pasando por» se sigue leyendo.
import { MAX_POR } from "./ruta.js";
import { velocidadDeModoLegado } from "./motor.js";
import { POTENCIAS_MIN, TOMAS_MIN, POTENCIA_MIN_KW, TOMAS_MIN_DEFECTO, PRIORIDADES, PRIORIDAD_DEFECTO, MODOS_TARJETAS, MODO_TARJETAS_DEFECTO, MAX_REDES_ANADIDAS } from "./contrato.js";
import { leerNumero } from "./vista.js";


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

// ================================================================================================ Plan 02: la franja y la edición del viaje
/**
 * Los campos de `valores` del formulario guardado (ids de la página). `soc-vuelta` («Salgo de vuelta con», opcional) se añadió después: un formulario guardado sin él se lee igual y el campo
 * queda vacío (la vuelta sale con lo que deja la ida). `velocidad-relativa` («Velocidad relativa», %) y `velocidad-maxima` («Velocidad máxima», km/h, vacío = sin tope) sustituyen a los
 * antiguos `modo` y `crucero`: ver `leerGuardado`. Las preferencias de carga ya no son campos del formulario: viven en el bloque «Carga» del viaje (`cargaDe` y `CLAVES_CARGA`, más abajo) y en la configuración general
 * (`CLAVE_AJUSTES` = `calcConsumo:ajustes:v1`, `ajustes.js`). De un formulario guardado antes con `pago`, `potencia-min`, `tomas-min` o `menos-paradas` las migra `ajustesGuardadosDe` (`ajustes.js`), una sola vez y antes del primer guardado de la página nueva, que ya no los escribe.
 */
export const CAMPOS_VIAJE = ["bateria", "soc-vuelta", "velocidad-relativa", "velocidad-maxima", "ocupantes", "equipaje", "minimo", "salida-fecha", "salida-hora", "vuelta-fecha", "vuelta-hora"];

/**
 * Contador de ediciones: cada edición (botón, o campo de texto ya esperado) abre un número nuevo y SOLO se pinta el resultado de la última abierta. `abrir()` devuelve el número;
 * `esUltima(n)` dice si sigue siendo el último; `ultima()` es el último abierto.
 */
export function contadorEdiciones() {
  let ultimo = 0;
  return { abrir: () => ++ultimo, esUltima: (n) => n === ultimo, ultima: () => ultimo };
}

/**
 * Retrasa `fn` `ms` milisegundos desde la última llamada (los campos de texto de la franja: 250-300 ms tras teclear). `ahora()` la ejecuta ya (Intro o salir del campo) si hay una pendiente;
 * `cancelar()` la descarta; `pendiente()` dice si hay una. `reloj` (para las pruebas): { setTimeout, clearTimeout }.
 */
export function retardar(fn, ms, reloj = { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) }) {
  let id = null;
  const lanzar = () => { id = null; fn(); };
  return {
    llamar() { if (id !== null) reloj.clearTimeout(id); id = reloj.setTimeout(lanzar, ms); },
    ahora() { if (id === null) return false; reloj.clearTimeout(id); lanzar(); return true; },
    cancelar() { if (id !== null) { reloj.clearTimeout(id); id = null; } },
    pendiente: () => id !== null,
  };
}

// ================================================================================================ Carga del viaje (Plan 02, decisiones 10-14 del 16-dic-2026)
// El bloque «Carga» de «El viaje»: red de carga, potencia mínima, cargadores en el sitio, prioridad y, con alguna tarjeta, cómo se usan. Son valores de `ajustes.viaje`; cada viaje
// empieza con los del anterior (el motor los guarda con la configuración general: `guardadoDeAjustes`). Las sugerencias («Todas las redes», «Con flexibilidad»), «Ver» de la otra prioridad y los atajos de «sin plan» los cambian solo para ese viaje
// (`soloEsteViaje`): `cargaEfectiva` los superpone y `editarCarga` los suelta cuando el usuario toca el mismo control. Puro: sin DOM.

/** Las seis claves del bloque «Carga»: el `viaje` de los ajustes las lleva todas. */
export const CLAVES_CARGA = ["potenciaMin", "tomasMin", "prioridad", "redesAnadidas", "redesQuitadas", "modoTarjetas"];
/** Las dos claves de la red de carga se cambian juntas. */
export const CLAVES_REDES = ["redesAnadidas", "redesQuitadas"];
export const CARGA_DEFECTO = Object.freeze({ potenciaMin: POTENCIA_MIN_KW, tomasMin: TOMAS_MIN_DEFECTO, prioridad: PRIORIDAD_DEFECTO, redesAnadidas: [], redesQuitadas: [], modoTarjetas: MODO_TARJETAS_DEFECTO });

const textos = (x) => (Array.isArray(x) ? [...new Set(x.filter((t) => typeof t === "string" && t.trim()))] : []);

/** Lee con desconfianza lo que sea (lo guardado, lo migrado, un trozo de ajustes): cada valor fuera de su lista cae al de por defecto. */
export function cargaDe(x) {
  const o = x && typeof x === "object" ? x : {};
  const potencia = Number(o.potenciaMin);
  const tomas = Number(o.tomasMin);
  return {
    potenciaMin: POTENCIAS_MIN.includes(potencia) ? potencia : CARGA_DEFECTO.potenciaMin,
    tomasMin: TOMAS_MIN.includes(tomas) ? tomas : CARGA_DEFECTO.tomasMin,
    prioridad: PRIORIDADES.includes(o.prioridad) ? o.prioridad : CARGA_DEFECTO.prioridad,
    redesAnadidas: textos(o.redesAnadidas).slice(0, MAX_REDES_ANADIDAS),
    redesQuitadas: textos(o.redesQuitadas),
    modoTarjetas: MODOS_TARJETAS.includes(o.modoTarjetas) ? o.modoTarjetas : CARGA_DEFECTO.modoTarjetas,
  };
}

/** Los valores de carga que ve el usuario: lo del viaje, con lo de «solo este viaje» por encima. */
export function cargaEfectiva(base, solo = {}) {
  const e = { ...cargaDe(base) };
  for (const k of CLAVES_CARGA) if (solo?.[k] !== undefined) e[k] = solo[k];
  return cargaDe(e);
}

/**
 * Un cambio del usuario en el bloque «Carga»: pasa a lo del viaje (lo que vale para los viajes que vengan) y suelta de «solo este viaje» lo que ese control tenía superpuesto
 * (las dos claves de la red, juntas): lo demás que valga solo para este viaje se queda. `cambios` = { clave: valor } con claves de `CLAVES_CARGA`. → { base, solo }.
 */
export function editarCarga(base, solo = {}, cambios = {}) {
  const efectiva = cargaEfectiva(base, solo);
  const nuevaBase = { ...cargaDe(base) };
  const nuevoSolo = { ...solo };
  for (const clave of Object.keys(cambios)) {
    const grupo = CLAVES_REDES.includes(clave) ? CLAVES_REDES : [clave];
    for (const k of grupo) { nuevaBase[k] = efectiva[k]; delete nuevoSolo[k]; }
  }
  return { base: cargaDe({ ...nuevaBase, ...cambios }), solo: nuevoSolo };
}

/** Los seis valores que lleva `ajustes.viaje`. `modoTarjetas` «solo» sin ninguna tarjeta no tiene sentido: sin tarjetas, siempre «flexible». */
export function valoresDeCarga(base, { hayTarjetas = false } = {}) {
  const c = cargaDe(base);
  return { ...c, modoTarjetas: hayTarjetas ? c.modoTarjetas : "flexible" };
}

const sinTildes = (t) => String(t).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * La búsqueda de «Añadir red»: las redes (`[{ nombre, sitios }]`, de más a menos sitios) cuyo nombre contiene lo escrito (sin mayúsculas ni tildes), sin las de `excluir`. Sin texto,
 * las mayores que quedan. Hasta `max`.
 */
export function buscarRedes(redes, texto, { excluir = [], max = 8 } = {}) {
  const q = sinTildes(texto).trim();
  const fuera = new Set(excluir);
  return (redes ?? []).filter((r) => !fuera.has(r.nombre) && (!q || sinTildes(r.nombre).includes(q))).slice(0, max);
}

/**
 * Las tarjetas del catálogo `datos/tarjetas.json`, vengan como `{ tarjetas: [...] }` o ya como lista (lo que dé el motor en `datosCarga.tarjetas`): solo las que tienen `id` y `nombre`.
 * Sin catálogo, lista vacía (la sección «Mis tarjetas» no muestra nada).
 */
export function tarjetasDe(x) {
  const lista = Array.isArray(x) ? x : Array.isArray(x?.tarjetas) ? x.tarjetas : [];
  return lista.filter((t) => t && typeof t.id === "string" && t.id && typeof t.nombre === "string" && t.nombre);
}
