// Textos y cifras de pantalla: funciones puras que convierten el `Resultado` de cada trayecto (`evaluarViaje`) en lo que ve el usuario.
// Castellano de España (coma decimal, punto de miles). Sin DOM: todo lo comprobable está aquí y en tests/vista.test.mjs.
//
// Reglas de redondeo (para que el texto nunca contradiga al veredicto, que se decide con los números sin redondear):
//  · lo que queda al llegar se redondea hacia ABAJO («Llegas con 38 %» si hay 38,9);
//  · lo que hace falta (lo que se carga, lo que falta) hacia ARRIBA, y una falta mayor que 0 nunca sale «0 %».
// «Llegar» = al llegar no bajar del mínimo del usuario y, en ningún punto, no bajar del margen en ruta (10, 15 o 20 %, de los ajustes).
import { ADVERSO, MARGEN_DEFECTO, RADIO_CARGA_DESTINO_KM, AUTONOMIA_MIN_WLTP_KM } from "./contrato.js";
import { partesMadrid } from "./meteo.js";
import { precioMaximo, rangoPrecio } from "./precios.js";
import { TERMINOS, enterosDelDesglose, porcentajesMeteo } from "./desglose.js";

export const NB = " "; // espacio duro: «38 %» no se parte entre líneas
const EPS = 1e-9;

// ------------------------------------------------------------------------------------------------ números

const formateadores = new Map();
function formateador(dec) {
  let f = formateadores.get(dec);
  if (!f) {
    // useGrouping "always": es-ES no agrupa los números de cuatro cifras («2015») y aquí se quiere «2.015»
    f = new Intl.NumberFormat("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: "always" });
    formateadores.set(dec, f);
  }
  return f;
}

/** «1,5» o «1.5» → 1.5; «1.234,5» → 1234.5; vacío → null; cualquier otra cosa → NaN. */
export function leerNumero(texto) {
  const t = String(texto ?? "").trim().replace(/\s+/g, "");
  if (!t) return null;
  const normal = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/** 2015 → «2.015»; 24,87 con 1 decimal → «24,9». Nunca «-0». */
export function numero(x, dec = 0) {
  const s = formateador(dec).format(x + 0);
  return /^-0(,0+)?$/.test(s) ? s.slice(1) : s;
}

/** Porcentaje hacia abajo, para lo que queda: 38,9 → «38 %». */
export const pctAbajo = (x) => `${numero(Math.floor(x + EPS))}${NB}%`;
/** Porcentaje hacia arriba, para lo que hace falta: 38,1 → «39 %». */
export const pctArriba = (x) => `${numero(Math.ceil(x - EPS))}${NB}%`;
/** Porcentaje entero tal cual (entradas del usuario). */
export const pct = (x) => `${numero(x)}${NB}%`;

export const km = (x) => `${numero(x)}${NB}km`;
export const metros = (x) => `${numero(x)}${NB}m`;
export const kwh = (x) => numero(x, 1);

/** 1,55 h → «1 h 33 min»; 0,75 → «45 min»; 2 → «2 h». */
export function duracion(horas) {
  const total = Math.round(horas * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}${NB}min`;
  if (m === 0) return `${h}${NB}h`;
  return `${h}${NB}h ${m}${NB}min`;
}

/** «08:00», hora de Madrid. */
export function hora(ms) {
  const p = partesMadrid(ms);
  return `${String(p.hora).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/**
 * «10:42»; si cae en un día de Madrid posterior al de `refMs` (la salida del trayecto), «00:15 (12/12)» con el día y el mes. Sin `refMs`, solo la hora.
 */
export function horaConDia(ms, refMs) {
  if (!Number.isFinite(refMs)) return hora(ms);
  const a = partesMadrid(refMs);
  const b = partesMadrid(ms);
  if (Date.UTC(b.anio, b.mes - 1, b.dia) <= Date.UTC(a.anio, a.mes - 1, a.dia)) return hora(ms);
  return `${hora(ms)} (${String(b.dia).padStart(2, "0")}/${String(b.mes).padStart(2, "0")})`;
}

const MIN_RANGO = 1; // minutos de diferencia a partir de los cuales el tiempo de conducción se muestra como rango

/** ¿Difieren el tiempo a la velocidad elegida y el lento (velocidades habituales de cada vía) en al menos un minuto? Sin `tCondLentoH`, no. */
export const hayRangoTiempo = (r) => Number.isFinite(r?.tCondLentoH) && (r.tCondLentoH - r.tCondH) * 60 >= MIN_RANGO - EPS;

/** Tiempo de conducción de un resultado: «3 h 40 min – 4 h» si hay rango (ver `hayRangoTiempo`); si no, una sola cifra, «3 h 40 min». */
export const duracionRango = (r) => (hayRangoTiempo(r) ? `${duracion(r.tCondH)} – ${duracion(r.tCondLentoH)}` : duracion(r.tCondH));

/** Rango de temperaturas de un resultado: «0 a 4 °C», o «4 °C» si es una sola. */
export function rangoTemperatura(res) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const f of res.filas) { lo = Math.min(lo, f.T); hi = Math.max(hi, f.T); }
  const a = Math.round(lo);
  const b = Math.round(hi);
  return a === b ? `${numero(a)}${NB}°C` : `${numero(a)} a ${numero(b)}${NB}°C`;
}

// ------------------------------------------------------------------------------------------------ etiquetas

export const NOMBRE_TRAYECTO = { ida: "Ida", vuelta: "Vuelta" };

/** «por Lerma» o «por Lerma y Aranda»: los puntos intermedios del trayecto, o "" si no hay. */
export function textoPor(por) {
  const n = (por ?? []).map((p) => p.nombre);
  return n.length ? `por ${n.length > 1 ? `${n.slice(0, -1).join(", ")} y ${n.at(-1)}` : n[0]}` : "";
}

/** «Ida · Origen → Destino · 08:00», y «· por Lerma y Aranda» si la ida pasa por puntos intermedios. */
export function tituloTrayecto(t) {
  const por = textoPor(t.por);
  return `${NOMBRE_TRAYECTO[t.id]} · ${t.de.nombre} → ${t.a.nombre} · ${hora(t.salidaMs)}${por ? ` · ${por}` : ""}`;
}

/** Nota junto al consumo (contraste del 27-nov-2026 con viajes reales de otros dueños del C-HR+). */
export const NOTA_CONSUMO = "El consumo en kWh/100 km sale de media un 9 % por encima del que marca el ordenador del coche; el % de batería, que es lo que decide si llegas, cuadra.";

/** Frase de ayuda del tiempo de conducción, bajo la tabla: solo si algún trayecto lo muestra como rango; si no, null. */
export const NOTA_TIEMPO = "Tiempo de conducción: la primera cifra es a la velocidad que has elegido; la segunda, con las velocidades habituales de cada vía.";

/** Fuente del tiempo de un trayecto, tal como se rotula bajo su tarjeta. */
export function fuenteTiempo(t) {
  if (t.meteoFuente === "prevision") return "Tiempo: previsión de Open-Meteo";
  if (t.meteoFuente === "normal") return "Tiempo: media de los últimos 10 años (orientativa)";
  if (t.meteoFuente === "manual") {
    const m = t.meteoManual ?? {};
    const viento = m.v ? `viento de ${numero(m.v)}${NB}km/h` : "sin viento";
    return `Tiempo: ${numero(m.T ?? 10)}${NB}°C, ${viento} (valor fijo que has elegido, no es previsión)`;
  }
  return "Tiempo: origen desconocido";
}

/**
 * La velocidad elegida, con los mismos textos en la página y en la línea de órdenes: «Velocidad: 100 % del límite» o, con máxima,
 * «Velocidad: 90 % del límite, máximo 110 km/h». 100 % = el límite de cada tramo (respetando todas las señales).
 */
export function textoVelocidad({ velocidadRelativa = 100, velocidadMaxima = null } = {}) {
  const tope = Number.isFinite(velocidadMaxima) ? `, máximo ${numeroCorto(velocidadMaxima)}${NB}km/h` : "";
  return `Velocidad: ${numeroCorto(velocidadRelativa)}${NB}% del límite${tope}`;
}

const VIAS = [["autopista", "autovía"], ["nacional", "carretera"], ["urbana", "ciudad"]];

/**
 * Reparto de los km por tipo de vía: «312 km de autovía · 41 de carretera · 9 de ciudad». Km redondeados a entero; se omiten
 * las clases sin km (o con menos de medio km, que saldrían «0»). "" si no hay tramos.
 */
export function repartoVia(tramos) {
  if (!tramos?.length) return "";
  const m = { autopista: 0, nacional: 0, urbana: 0 };
  for (const tr of tramos) m[tr.clase] = (m[tr.clase] ?? 0) + tr.L / 1000;
  const partes = VIAS.map(([clase, nombre]) => [Math.round(m[clase] ?? 0), nombre]).filter(([n]) => n > 0);
  if (!partes.length) return `menos de 1${NB}km`;
  return partes.map(([n, nombre], i) => `${i === 0 ? km(n) : numero(n)} de ${nombre}`).join(" · ");
}

/** 72 → «72»; 72,5 → «72,5»; 1,1 → «1,1» (hasta 2 decimales, sin ceros de cola). */
export const numeroCorto = (x) => new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2, useGrouping: false }).format(x);

/** Línea compacta de «Mi coche» (la página le añade el botón «Cambiar»): «Mi coche: Toyota C-HR+ · 72 kWh · consumo 180 Wh/km · carga hasta 150 kW». */
export function lineaCoche(c) {
  // el acabado (si lo hay) va entre paréntesis detrás de la versión, antes del año: «Toyota C-HR+ Electric 250 · 77 kWh · 4x2 (Advance) 2026»
  const nombre = c.acabado ? [c.marca, c.modelo, `${c.version} (${c.acabado})`, c.anio].filter(Boolean).join(" ") : c.nombre;
  return `Mi coche: ${nombre} · ${numeroCorto(c.bateriaKwh)}${NB}kWh · consumo ${numeroCorto(c.consumoRef)}${NB}Wh/km · carga hasta ${numeroCorto(c.cargaMaxKw)}${NB}kW`;
}

/** Línea compacta cuando el usuario ha seguido con «Continuar» sin elegir coche (usuario, 28-nov): se calcula con los valores del coche de referencia. */
export const LINEA_SIN_COCHE = "Coche similar al Toyota C-HR+ Advance";

/**
 * Línea discreta del resultado, solo si el consumo de referencia no es el del motor (factorConsumo ≠ 1): «Coche: Mi coche, consumo de referencia 211 Wh/km.» (sin nombre:
 * «Coche: consumo de referencia 211 Wh/km.»). `consumoRef` viaja en la entrada del cálculo; sin él, o con factor 1, null.
 */
export function textoCoche({ coche, factorConsumo, consumoRef }) {
  if (!(Number.isFinite(factorConsumo) && factorConsumo !== 1 && Number.isFinite(consumoRef))) return null;
  return `Coche: ${coche ? `${coche}, ` : ""}consumo de referencia ${numeroCorto(consumoRef)} Wh/km.`;
}

export function lineaPeso(masaKg, pesoOcupante = 75) {
  return `Peso de cálculo ${numero(masaKg)}${NB}kg: el conductor ya va en el peso de fábrica; cada ocupante suma ${numero(pesoOcupante)}${NB}kg.`;
}

// ------------------------------------------------------------------------------------------------ frases de un trayecto


/** Lo que no cuenta la app con «Salgo de vuelta con»: se muestra una sola vez, en la tarjeta de la vuelta. */
export const NOTA_CARGA_PROPIA = "La energía y el coste de esa carga en el destino no se cuentan: la app no conoce su precio.";

/** Entero con signo para los desgloses: «+9», «−6» (con el menos tipográfico) y «0». */
const conSigno = (n) => (n > 0 ? `+${numero(n)}` : n < 0 ? `−${numero(-n)}` : "0");

/**
 * Las dos líneas de «¿por qué gasta más que la referencia?» de un trayecto, a partir de su `desglose` (js/desglose.js; escenario central):
 *  · `meteorologia`: «Meteorología: +14 % (frío +9, viento +4, lluvia +1).» (% sobre lo que se gastaría con buen tiempo; se omiten los términos que redondean a 0;
 *    «Meteorología: sin efecto apreciable.» si todo es 0);
 *  · `porQue`: «Por qué gasta 212 Wh/km y no 180: velocidad y tipo de vía +18, desnivel y altitud +4, frío +9, viento −6, lluvia +7.» Los enteros suman exactamente
 *    la diferencia de los dos que se enseñan (el resto del redondeo va al término más grande); si todos los términos son 0 (gasta lo mismo que la referencia), null.
 * Sin `desglose` (trayectos armados a mano), las dos son null.
 */
export function textosDesglose(d) {
  if (!d) return { meteorologia: null, porQue: null };
  const nombre = (clave) => (clave === "temperatura" ? d.etiquetaTemperatura : TERMINOS.find((t) => t.clave === clave).texto);
  const m = porcentajesMeteo(d);
  let meteorologia = null;
  if (m) {
    const partes = ["temperatura", "viento", "lluvia"].filter((k) => m[k] !== 0).map((k) => `${nombre(k)} ${conSigno(m[k])}`);
    meteorologia = m.total === 0 && !partes.length
      ? "Meteorología: sin efecto apreciable."
      : `Meteorología: ${conSigno(m.total)}${NB}%${partes.length ? ` (${partes.join(", ")})` : ""}.`;
  }
  const e = enterosDelDesglose(d);
  const partes = TERMINOS.filter((t) => e.terminos[t.clave] !== 0).map((t) => `${nombre(t.clave)} ${conSigno(e.terminos[t.clave])}`);
  let porQue = null;
  if (partes.length) {
    const gasta = `${numero(e.total)}${NB}Wh/km`;
    porQue = e.total === e.referencia
      ? `Gasta ${gasta}, igual que la referencia, porque unas cosas compensan a otras: ${partes.join(", ")}.`
      : `Por qué gasta ${gasta} y no ${numero(e.referencia)}: ${partes.join(", ")}.`;
  }
  return { meteorologia, porQue };
}

// ------------------------------------------------------------------------------------------------ plan de carga (parte 2)

/** Forma de pago → rótulo (el selector «Cómo pagas»). Las claves son las de `precios` en datos/cargadores.json. */
export const PAGOS_TEXTO = {
  directo: "Pago directo en el cargador",
  toyota_go: "Tarjeta Toyota Go",
  toyota_active: "Tarjeta Toyota Active",
  toyota_activeplus: "Tarjeta Toyota Active+",
  zunder_app: "App de Zunder",
  tesla_app: "App de Tesla",
};
export const nombrePago = (pago) => PAGOS_TEXTO[pago] ?? String(pago);

export const MENSAJE_SIN_PLAN = "Con los cargadores rápidos conocidos no se puede hacer este trayecto.";
export const MENSAJE_SIN_CARGADORES = "No hay cargadores rápidos en esta ruta.";
/** Bajo «Calculado con el tiempo previsto.», cuando el plan usa estaciones del censo oficial (sin revisar). */
export const NOTA_CENSO = "Cargadores sin revisar: datos oficiales (DGT/MITECO) y precio aproximado; compruébalo en la app del operador.";
/** Cuando no se ha podido cargar el censo: el plan solo usa la lista revisada. */
export const AVISO_SIN_CENSO = "No se ha podido cargar el censo oficial de cargadores: el plan usa solo la lista revisada (de momento, Bilbao-Madrid).";
export const SIN_REVISAR = "sin revisar";
/** Con «Pago directo»: los precios son siempre aproximados (≈). */
export const NOTA_DIRECTO = "Pago directo: precio aproximado (el de cada operador; en Zunder y Tesla, el de su app; en Eranovum, el suyo según la potencia); compruébalo en el cargador.";
export const PREFIJO_DESTINO = "Carga en el destino, antes de volver: ";
export const MENSAJE_SIN_CARGADORES_DESTINO = `No hay cargadores rápidos a menos de ${RADIO_CARGA_DESTINO_KM} km del destino.`;
export const MENSAJE_SIN_IDA = "La vuelta sale de donde acaba la ida: sin plan para la ida, no se puede planificar la vuelta.";

/** «0,57 €/kWh». */
export const eurosKwh = (x) => `${numero(x, 2)}${NB}€/kWh`;
/**
 * Precio por kWh de una parada o alternativa. Con la franja del instante («de 14 a 18 h»): «0,66 €/kWh (de 14 a 18 h)»; con un precio horario sin instante,
 * el rango: «0,55–0,69 €/kWh según la hora»; si no, «0,57 €/kWh». `aproximado` pone «≈» delante.
 */
export function precioKwh(precio, { franja = null, rango = null, aproximado = false } = {}) {
  const texto = franja ? `${eurosKwh(precio)} (${franja})`
    : rango && rango.max > rango.min ? `${numero(rango.min, 2)}–${numero(rango.max, 2)}${NB}€/kWh según la hora` : eurosKwh(precio);
  return aproximado ? aprox(texto) : texto;
}
/** ¿Depende de la hora el precio de esta parada o alternativa? (lleva franja, o un rango con precios distintos) */
const precioPorHora = (x) => Boolean(x?.precioFranja) || (x?.precioRango != null && x.precioRango.max > x.precioRango.min);
/** ¿El precio de la parada o alternativa es variable (el operador lo cambia cada día: Zunder)? Es el `precioVariable` del plan; siempre va con «≈» (`precioAprox`). */
const precioVariable = (x) => x?.precioVariable === true;

/**
 * Nota bajo el plan cuando alguna parada o alternativa tiene un precio variable (`precioVariable`): el nombre del operador sale de los datos de esas paradas
 * (el `operador` de su cargador), no está escrito aquí. `items` = paradas y/o alternativas (de cualquier trayecto); null si ninguna es variable.
 * Un operador: «El precio de Zunder cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de Zunder antes de cargar.»
 */
export function notaPrecioVariable(items) {
  const nombres = [...new Set((items ?? []).filter(precioVariable).map((x) => operador(x.cargador)).filter(Boolean))];
  if (!nombres.length) return null;
  if (nombres.length === 1) return `El precio de ${nombres[0]} cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de ${nombres[0]} antes de cargar.`;
  const lista = `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`;
  return `Los precios de ${lista} cambian cada día y según la hora: los de aquí son aproximados. Míralos en la app de cada operador antes de cargar.`;
}
/** «28,50 €». */
export const euros = (x) => `${numero(x, 2)}${NB}€`;
/** Cifra aproximada: «≈ 28,50 €» (el precio de una estación del censo es la media de su operador, no el suyo). */
const aprox = (texto) => `≈${NB}${texto}`;
/** ¿Es una estación del censo oficial, sin revisar? */
export const sinRevisar = (cargador) => cargador?.sinRevisar === true;
/** ¿El precio de la parada es aproximado? Con pago directo siempre (`precioAprox` del plan); si no, solo el de una estación del censo. */
const precioAproximado = (p) => p?.precioAprox ?? sinRevisar(p?.cargador);

const operador = (c) => String(c?.operador ?? "").replaceAll(" | ", " / ");
/** «360 kW · 14 cargadores» (potencia del cargador y número de tomas de continua; lo que se sepa). */
export function equipoCargador(c) {
  const partes = [];
  if (typeof c?.potenciaKw === "number") partes.push(`${numero(c.potenciaKw)}${NB}kW`);
  if (typeof c?.tomasCc === "number") partes.push(`${numero(c.tomasCc)} ${c.tomasCc === 1 ? "cargador" : "cargadores"}`);
  return partes.join(" · ");
}
const desvio = (x) => (Math.round(x) >= 1 ? `desvío ${km(Math.round(x))}` : "");

/**
 * Una parada del plan: { nombre, operador, detalle, texto }, p. ej.
 * «Villagonzalo, El Alfoz (Zunder) · km 152 de 405 · llegas a las 10:42 con 12 % · cargas hasta 64 % · 37 kWh · 19 min · 28,50 €»
 * (con «· desvío 2 km» al final si lo hay). Las cifras: llegada hacia abajo, hasta dónde se carga hacia arriba, kWh los que
 * entran en la batería. Por encima del 80 %: «cargas hasta el 92 %, más lenta por encima del 80 %».
 */
export function textoParada(p, kmTotal, { salidaMs } = {}) {
  const hasta = p.sobre80
    ? `cargas hasta el ${pctArriba(p.salePct)}, más lenta por encima del 80${NB}%`
    : `cargas hasta ${pctArriba(p.salePct)}`;
  const dudoso = sinRevisar(p.cargador);
  // Con reloj (`llegadaMs`): «llegas a las 10:42 con 12 %», con día y mes si es otro día que la salida (`salidaMs` del trayecto); sin él, como siempre
  const llegas = Number.isFinite(p.llegadaMs) ? `llegas a las ${horaConDia(p.llegadaMs, salidaMs)} con` : "llegas con";
  const comun = [`${llegas} ${pctAbajo(p.llegaPct)}`, hasta, `${numero(p.kwhBateria)}${NB}kWh`, duracion(p.minutosCarga / 60),
    // con un precio por hora o variable, el precio por kWh (y su franja); con un precio fijo no se muestra: el texto es el de siempre
    ...(precioPorHora(p) || precioVariable(p) ? [precioKwh(p.precio, { franja: p.precioFranja, rango: p.precioRango, aproximado: precioAproximado(p) })] : []),
    precioAproximado(p) ? aprox(euros(p.euros)) : euros(p.euros)];
  // La carga en el destino (primera parada de la vuelta) no tiene «km»: va antes de salir; el desvío, delante
  const equipo = equipoCargador(p.cargador);
  const partes = (p.enDestino ? [equipo, desvio(p.desvioKm), ...comun] : [equipo, `km ${numero(p.km)} de ${numero(kmTotal)}`, ...comun, desvio(p.desvioKm)]).filter(Boolean);
  if (dudoso) partes.push(SIN_REVISAR);
  const nombre = p.cargador.nombre;
  const op = operador(p.cargador);
  const detalle = partes.join(" · ");
  const prefijo = p.enDestino ? PREFIJO_DESTINO : "";
  return { prefijo, nombre, operador: op, detalle, texto: `${prefijo}${nombre} (${op}) · ${detalle}` };
}

/**
 * «2 paradas · viaje 4 h 35 min (cargando 38 min) · 52,40 € · llegada hacia las 13:10» (con «≈» delante del coste si alguna parada es del censo;
 * la llegada, con día y mes si es otro día que la salida; sin reloj en el plan, sin la llegada).
 */
export function textoTotales(plan) {
  const n = plan.paradas.length;
  const coste = (plan.paradas ?? []).some(precioAproximado) ? aprox(euros(plan.euros)) : euros(plan.euros);
  return `${n} ${n === 1 ? "parada" : "paradas"} · viaje ${duracion(plan.minutosTotal / 60)} (cargando ${duracion(plan.minutosCargar / 60)}) · ${coste}${Number.isFinite(plan.llegadaMs) ? ` · llegada hacia las ${horaConDia(plan.llegadaMs, plan.salidaMs)}` : ""}`;
}

/** Línea de una alternativa a una parada: «Burgos, Arlanzón (Iberdrola / bp pulse) · km 150 · desvío 2 km · 0,61 €/kWh» (una del censo: «… · ≈ 0,65 €/kWh · sin revisar»). */
export function textoAlternativa(a) {
  const d = desvio(a.desvioKm) || "sin desvío";
  const dudoso = sinRevisar(a.cargador);
  const partes = [equipoCargador(a.cargador), a.enDestino ? "en el destino" : `km ${numero(a.km)}`, d, precioKwh(a.precio, { franja: a.precioFranja, rango: a.precioRango, aproximado: precioAproximado(a) })].filter(Boolean);
  // sin alternativa que deje el resto igual: el viaje se recoloca alrededor de este cargador; se dice qué cambia
  if (a.replanifica) {
    const x = a.replanifica;
    const otras = x.cambian.map((c) => c.nombre.split(",")[0]);
    if (otras.length) partes.push(`cambia también ${otras.join(" y ")}`);
    if (x.paradas !== x.antes) partes.push(`${numeroParadas(x.paradas)} en vez de ${x.antes}`);
    // si el otro trayecto cambia (ida y vuelta), se dice qué cambia: la cuenta de las paradas, cuáles son o, si son las mismas, con cuánta batería llega
    const o = x.otro;
    if (o) {
      const el = o.id === "ida" ? "la ida" : "la vuelta";
      const nombres = (l) => l.map((c) => c.nombre.split(",")[0]).join(" y ");
      if (o.paradas !== o.antes) partes.push(`cambia también ${el}: ${numeroParadas(o.paradas)} en vez de ${o.antes}`);
      else if (o.ponen.length) partes.push(`cambia también ${el} (${nombres(o.ponen)} en vez de ${nombres(o.quitan)})`);
      else if (Number.isFinite(o.llegaAntesPct) && Number.isFinite(o.llegaAhoraPct) && pctQueda(o.llegaAntesPct) !== pctQueda(o.llegaAhoraPct)) partes.push(`cambia también ${el} (llega con ${pctQueda(o.llegaAhoraPct)} en vez de ${pctQueda(o.llegaAntesPct)})`);
      else partes.push(`cambia también ${el}`);
    }
    // los minutos son los del viaje entero: en ida y vuelta, los de los dos trayectos juntos
    const m = Math.round(x.difMinutos);
    if (x.viajeCompleto) partes.push(m > 0 ? `ida y vuelta ${m}${NB}min más` : m < 0 ? `ida y vuelta ${-m}${NB}min menos` : "ida y vuelta, el mismo tiempo");
    else partes.push(m > 0 ? `llegas ${m}${NB}min más tarde` : m < 0 ? `llegas ${-m}${NB}min antes` : "llegas a la misma hora");
  }
  // obliga a cargar por encima del 80 % en otra parada (o en esta): se dice dónde y hasta cuánto
  if (a.cargaMas) partes.push(`obliga a cargar hasta el ${Math.round(a.cargaMas.pct)}${NB}% en ${a.cargaMas.cargador.nombre.split(",")[0]}`);
  if (dudoso) partes.push(SIN_REVISAR);
  return `${a.cargador.nombre} (${operador(a.cargador)}) · ${partes.join(" · ")}`;
}

/** Lo que se dice bajo una parada sin plan B (§ «Plan B» del contrato): el aviso, con el estilo de los avisos. */
export const TEXTO_PLAN_B_NINGUNO = "Si este falla, no hay otro cargador al alcance: conviene llegar con más batería.";
/** Cuando sí hay otro al alcance pero lo quitan los requisitos del viaje: sin el consejo de llegar con más batería. */
export const TEXTO_PLAN_B_SIN_REQUISITOS = "Si este falla, no hay otro cargador al alcance con lo que has pedido";

/** Un requisito del viaje (nombre de `planBFiltros`), tal como se nombra en la frase del plan B. */
function requisitoPlanB(f, efectivo) {
  switch (f) {
    case "potencia": return efectivo?.potenciaMin ? `potencia mínima de ${numero(efectivo.potenciaMin)}${NB}kW` : "la potencia mínima";
    case "tomas": return efectivo?.tomasMin ? `al menos ${numero(efectivo.tomasMin)} cargadores en el sitio` : "los cargadores mínimos en el sitio";
    case "redes": return "las redes elegidas";
    default: return "«Solo con mis tarjetas»";
  }
}

/**
 * La línea de «plan B» de una parada: «Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a 4 km · llegas con el 18 %» (por detrás: «4 km atrás»; a menos de 1 km de verdad: «a menos de 1 km»).
 * La distancia es el `alcanceKm` del plan B (km de ruta hasta él + su desvío de ida); sin él, los km de ruta (`distanciaKm`).
 * `planB` = el campo de la `Parada`: un objeto, `null` (ninguno al alcance → { texto: TEXTO_PLAN_B_NINGUNO, aviso: true }) o `undefined` (la carga en el destino, o sin cálculo → null: no se dice nada).
 * `planBFiltros` (opcional, de la `Parada`) con `planB` null: los requisitos del viaje que quitan el cargador que serviría; entonces el texto dice «no hay otro cargador al alcance con lo que has pedido» (con el requisito entre paréntesis
 * si es uno) y no aconseja llegar con más batería. `efectivo` = los ajustes efectivos (para las cifras del requisito).
 */
export function textoPlanB(planB, { filtros = null, efectivo = null } = {}) {
  if (planB === undefined) return null;
  if (planB === null) {
    if (filtros?.length) return { texto: `${TEXTO_PLAN_B_SIN_REQUISITOS}${filtros.length === 1 ? ` (${requisitoPlanB(filtros[0], efectivo)})` : ""}.`, aviso: true };
    return { texto: TEXTO_PLAN_B_NINGUNO, aviso: true };
  }
  const alcance = Number.isFinite(planB.alcanceKm) ? planB.alcanceKm : Math.abs(planB.distanciaKm);
  const d = Math.round(alcance);
  const donde = alcance < 1 ? "a menos de 1" + NB + "km" : planB.distanciaKm < 0 ? `${km(d)} atrás` : `a ${km(d)}`;
  return { texto: `Si este falla: ${planB.cargador.nombre} (${operador(planB.cargador)}) · ${donde} · llegas con el ${pctQueda(planB.llegaPct)}`, aviso: false };
}

// ------------------------------------------------------------------------------------------------ avisos de los usuarios (mailto, sin servidor)

/** A dónde llegan los avisos de los usuarios (decisión del usuario, 28-nov): su correo, con `mailto:`; sin servidor. */
export const CORREO_DESARROLLO = "developer@zeanuri.com";
export const TEXTO_INFORMAR = "Contar cómo funciona este cargador";
export const TEXTO_PROPONER = "Proponer un cargador que falta";
export const FRASE_PRIVACIDAD_AVISOS = "Lo que cuentas se envía por tu correo; solo lleva los datos del cargador, el modelo de tu coche con su potencia máxima de carga y lo que escribas.";

const mailto = (asunto, cuerpo) => `mailto:${CORREO_DESARROLLO}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
const limpiarLinea = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const sinNb = (s) => String(s).replaceAll(NB, " ");

/**
 * `mailto:` «Contar cómo funciona este cargador» de un cargador de una parada o una alternativa. SOLO lleva los datos del cargador (nombre, operador, id, posición,
 * origen del dato, potencia, cargadores, precio mostrado con su forma de pago y la fecha): nunca el origen, el destino, los favoritos ni nada del viaje.
 *   cargador  el cargador (id, nombre, operador, lat, lon, potenciaKw, tomasCc, sinRevisar) · precio  €/kWh que muestra la página
 *   pago      clave de la forma de pago · aprox  si el precio se muestra con «≈» · fecha  «AAAA-MM-DD» (por defecto, hoy)
 *   franja    (opcional) el tramo horario del precio mostrado («de 14 a 18 h») · rango  (opcional) { min, max } si el precio depende de la hora y no hay instante;
 *             `precio` puede ser también un precio horario (objeto): entonces sale su rango
 *   coche     (opcional) la ficha «Mi coche»: de ella SOLO salen el nombre y la potencia máxima de carga, en la línea «modelo de coche»
 */
export function correoCargador({ cargador: c, precio, pago, aprox = false, franja = null, rango = null, coche, fecha = new Date().toISOString().slice(0, 10) }) {
  const nombre = String(c?.nombre ?? "");
  const cinco = (x) => (Number.isFinite(x) ? x.toFixed(5) : "?");
  const maximo = typeof precio === "number" ? precio : precioMaximo(precio);
  const elRango = rango ?? rangoPrecio(precio);
  const precioMostrado = !Number.isFinite(maximo) ? "sin precio"
    : franja ? `${aprox ? "≈ " : ""}${numero(maximo, 2)} €/kWh (${franja})`
      : elRango && elRango.max > elRango.min ? `${aprox ? "≈ " : ""}${numero(elRango.min, 2)}–${numero(elRango.max, 2)} €/kWh según la hora`
        : `${aprox ? "≈ " : ""}${numero(maximo, 2)} €/kWh`;
  const lineas = [
    `Cargador: ${nombre}`,
    `Operador: ${String(c?.operador ?? "")}`,
    `Id: ${String(c?.id ?? "")}`,
    `Posición: ${cinco(c?.lat)}, ${cinco(c?.lon)}`,
    `Dato de: ${sinRevisar(c) ? "censo oficial (sin revisar)" : "lista revisada"}`,
    `Potencia que muestra la app: ${typeof c?.potenciaKw === "number" ? `${numero(c.potenciaKw)} kW` : "sin dato"}`,
    `Cargadores que muestra la app: ${typeof c?.tomasCc === "number" ? numero(c.tomasCc) : "sin dato"}`,
    `Precio que muestra la app: ${precioMostrado} (${nombrePago(pago)})`,
    `Fecha: ${fecha}`,
    "",
    "Cuéntanos cómo funcionó de verdad (rellena lo que sepas):",
    "Fecha de tu carga:",
    "¿Funcionó? (sí / no / a medias):",
    "Cargadores funcionando / averiados:",
    // con la ficha «Mi coche» (nombre y potencia máxima de carga) la línea ya va con el modelo; sin ella, la plantilla de siempre
    `Potencia máxima que recibió tu coche (kW) y modelo de coche:${coche ? ` ${limpiarLinea(coche.nombre)} (carga hasta ${numeroCorto(coche.cargaMaxKw)} kW)` : ""}`,
    "De qué % a qué % cargaste y cuántos minutos:",
    "Precio pagado (€/kWh o total) y cómo pagaste:",
    "¿Esperaste turno? ¿Cuánto?:",
    "Otros (horario, acceso, servicios, cable corto…):",
    "",
  ];
  return mailto(`ViajarEV: experiencia en ${nombre}`, sinNb(lineas.join("\n")));
}

export const TEXTO_PROPONER_COCHE = "Proponer un coche que falta";

/**
 * `mailto:` «Proponer un coche que falta» (ficha «Mi coche»): una plantilla para que el usuario escriba marca, modelo, versión, año, autonomía WLTP y, si lo sabe,
 * batería, carga y consumo, y la línea de que solo se incluyen coches con al menos `AUTONOMIA_MIN_WLTP_KM` km WLTP. No lleva nada del viaje ni de la ficha.
 */
export function correoCoche() {
  return mailto("Coche que falta", [
    "Coche que falta en ViajarEV",
    `Solo se incluyen coches con al menos ${AUTONOMIA_MIN_WLTP_KM} km de autonomía WLTP.`,
    "",
    "Marca:",
    "Modelo:",
    "Versión:",
    "Año de matriculación:",
    "Acabado (si lo sabes):",
    "Autonomía WLTP (km):",
    "Batería disponible (kWh), si la sabes:",
    "Potencia máxima de carga rápida (kW), si la sabes:",
    "Consumo medio, si lo sabes:",
    "Fuente del dato (ficha técnica, enlace…):",
    "",
  ].join("\n"));
}

/** `mailto:` «Proponer un cargador que falta»: un cuerpo guía; no lleva ningún dato del viaje. */
export function correoPropuesta() {
  return mailto("ViajarEV: proponer un cargador", [
    "Cargador que falta en ViajarEV",
    "",
    "Nombre del sitio:",
    "Dirección o enlace de mapa:",
    "Operador:",
    "Potencia (kW):",
    "Número de cargadores:",
    "Precio (si lo sabes):",
    "",
  ].join("\n"));
}

// ================================================================================================ Plan 02: el resultado por trayecto
// Las funciones de esta sección leen un `Resultado` (docs/CONTRATO.md § Plan 02) y los ajustes efectivos (`ajustesEfectivos`); no calculan nada, solo redondean y componen frases.
// Redondeo, como siempre: lo que queda, hacia abajo; lo que se carga, hacia arriba. Ningún texto de un `Resultado` imprime un % de batería de un trayecto sin plan (puede ser negativo)
// ni uno por encima de 100 (`tope100`).

const tope100 = (x) => Math.min(100, x);
const pctQueda = (x) => pctAbajo(tope100(x));

export const TEXTO_CAMBIAR = "Cambiar";
export const TEXTO_AUTOMATICA = "Automática";
export const TEXTO_PARADA_MANUAL = "Elegida por ti";
export const TEXTO_REINTENTAR = "Reintentar";
export const TEXTO_VER_EXIGENTE = "Ver plan con tiempo exigente";

/** «5 °C menos y 10 km/h más de viento de cara»: el tiempo exigente (`ADVERSO`). */
export const textoExigente = () => `${numero(Math.abs(ADVERSO.dT))}${NB}°C menos y ${numero(ADVERSO.dVientoKmh)}${NB}km/h más de viento de cara`;

/** «Calculado con el tiempo previsto.» o con el exigente. */
export const notaEscenario = (escenario) => (escenario === "exigente" ? `Calculado con el tiempo exigente (${textoExigente()}).` : "Calculado con el tiempo previsto.");

/** Bajo las tarjetas, con alguna parada: qué incluye el viaje y por qué los parciales no suman el total al minuto. */
export const NOTA_TOTAL = "El viaje incluye conducir, cargar, los desvíos a los cargadores y 10 min por parada (aparcar, enchufar, pagar). Las cifras se redondean al leerlas, por eso los parciales pueden no sumar el total al minuto.";

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const numeroParadas = (n) => plural(n, "parada", "paradas");

// ------------------------------------------------------------------------------------------------ el bloque «Carga» del viaje: redes, prioridad, tarjetas (Plan 02, decisiones 10-14)

export const TEXTO_TODAS_LAS_REDES = "Todas las redes";
/** Los dos modos de la prioridad del plan, con la ayuda de cada uno. */
export const TEXTO_PRIORIDAD = {
  tiempo: { etiqueta: "Menos tiempo", ayuda: "Entre los planes a 5 min o menos del más rápido, el de menos cargadores sin revisar y, luego, el de menos paradas. Carga hasta el 80 %; más, solo si no hay otro plan, si llegas más de 5 min antes o si lleva menos paradas y llegas antes." },
  paradas: { etiqueta: "Menos paradas", ayuda: "El menor número de paradas y, entre esos, el más rápido." },
};
/** Los dos modos de uso de las tarjetas (solo se ofrecen con alguna tarjeta), con la ayuda de cada uno y la forma corta del resumen. */
export const TEXTO_MODO_TARJETAS = {
  flexible: { etiqueta: "Con flexibilidad", corto: "con flexibilidad", ayuda: "Usa tus tarjetas cuando cuadran bien; si no, otros cargadores que cumplen lo pedido." },
  solo: { etiqueta: "Solo con mis tarjetas", corto: "solo mis tarjetas", ayuda: "Solo cargadores donde vale alguna de tus tarjetas; si así no hay plan, te lo diremos." },
};
export const textoPrioridad = (p) => TEXTO_PRIORIDAD[p]?.etiqueta ?? String(p);

/** Las redes del viaje: «Todas las redes» (lista vacía), «Solo Iberdrola», «Solo Iberdrola y Repsol», «Solo Iberdrola, Repsol y Endesa» y, con más, «Solo Iberdrola, Repsol, Endesa y 2 más». */
export function textoRedes(nombres = []) {
  const n = nombres.length;
  if (!n) return TEXTO_TODAS_LAS_REDES;
  if (n <= 3) return `Solo ${n === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`}`;
  return `Solo ${nombres.slice(0, 3).join(", ")} y ${n - 3} más`;
}

/**
 * La línea de lo que se carga, bajo el viaje plegado: «Todas las redes · 150 kW o más · 2+ cargadores · menos tiempo» (y «solo mis tarjetas» si así se ha pedido).
 * `redes` = las redes efectivas del viaje (vacía = todas); `hayTarjetas` = el usuario tiene alguna tarjeta.
 */
export function resumenCarga({ redes = [], potenciaMin, tomasMin, prioridad, modoTarjetas, hayTarjetas = false }) {
  const partes = [textoRedes(redes), textoPotenciaMin(potenciaMin), tomasMin > 1 ? `${numero(tomasMin)}+ cargadores` : "cualquier número de cargadores", textoPrioridad(prioridad).toLowerCase()];
  if (hayTarjetas && modoTarjetas === "solo") partes.push(TEXTO_MODO_TARJETAS.solo.corto);
  return partes.join(" · ");
}

/**
 * Cómo se paga una parada, solo con alguna tarjeta (sin tarjetas no hay texto: queda el precio de siempre): «con Electromaps · 0,49 €/kWh» o «sin tu tarjeta · pago directo ≈ 0,65 €/kWh»,
 * a partir de `Parada.pago` = { tarjeta, nombre, precioKwh, aprox }. null si no procede o no hay `pago`.
 */
export function textoPagoParada(p, { hayTarjetas = false } = {}) {
  const pago = p?.pago;
  if (!hayTarjetas || !pago) return null;
  const precio = Number.isFinite(pago.precioKwh) ? eurosKwh(pago.precioKwh) : null;
  // una tarjeta que vale pero no publica precio: el precio que sale es el del operador (pago directo, aproximado), no el de la tarjeta
  if (pago.tarjeta && pago.precioDeTarjeta === false) return `con ${pago.nombre ?? "tu tarjeta"} · sin precio de tarjeta: pago directo${precio ? ` ${aprox(precio)}` : ""}`;
  if (pago.tarjeta) {
    const cifra = precio ? (pago.aprox ? aprox(precio) : precio) : null;
    return `con ${pago.nombre ?? "tu tarjeta"}${cifra ? ` · ${cifra}` : ""}`;
  }
  return `sin tu tarjeta · pago directo${precio ? ` ${pago.aprox ? aprox(precio) : precio}` : ""}`;
}

/** La forma de pago de una parada para el correo del cargador: «con Electromaps» o la clave de siempre (pago directo). */
export const pagoParaCorreo = (p) => (p?.pago?.tarjeta && p.pago.precioDeTarjeta !== false ? `con ${p.pago.nombre ?? "una tarjeta"}` : "directo");

/** Dónde vale una tarjeta del catálogo, para «Mis tarjetas»: «Vale en: todas las redes salvo Tesla, Galp» o «Vale en: Iberdrola, bp pulse». */
export function textoValeEn(t) {
  const excluye = Array.isArray(t?.excluye) ? t.excluye : [];
  if (t?.redes === "todas") return `Vale en: todas las redes${excluye.length ? ` salvo ${excluye.join(", ")}` : ""}`;
  const redes = (Array.isArray(t?.redes) ? t.redes : []).filter((n) => !excluye.includes(n));
  return redes.length ? `Vale en: ${redes.join(", ")}` : "Vale en: ninguna red";
}

/**
 * El precio de una tarjeta del catálogo, para «Mis tarjetas»: «Precio: no publicado» si no tiene ninguno; si no, el rango de todos sus precios («Precio: 0,43–0,55 €/kWh según la potencia y la hora»),
 * con «≈» delante si alguno es aproximado (un «desde» o uno que no es el de la potencia de la estación). Un solo precio: «Precio: 0,55 €/kWh».
 */
export function textoPrecioTarjeta(t) {
  const p = t?.precios ?? {};
  const salidas = []; // { min, max, aprox }
  let potencia = false;
  let horas = false;
  const entrada = (e, aproxPor) => {
    const tramos = e !== null && typeof e === "object" && Array.isArray(e.tramos) ? e.tramos : null;
    if (tramos) { potencia = true; for (const x of tramos) entrada(x.precio, (x.aprox ?? e.aprox ?? aproxPor) === true); return; }
    const max = precioMaximo(e);
    if (max === null) return;
    const r = rangoPrecio(e);
    if (r) horas = true;
    salidas.push({ min: r ? r.min : max, max, aprox: aproxPor === true });
  };
  entrada(p.porDefecto ?? null, p.aprox === true);
  for (const v of Object.values(p.porRed ?? {})) entrada(v, p.aprox === true);
  if (!salidas.length) return "Precio: no publicado";
  const min = Math.min(...salidas.map((x) => x.min));
  const max = Math.max(...salidas.map((x) => x.max));
  const cifra = max > min ? `${numero(min, 2)}–${numero(max, 2)}${NB}€/kWh` : eurosKwh(max);
  const segun = potencia || horas ? ` según ${potencia && horas ? "la potencia y la hora" : potencia ? "la potencia" : "la hora"}` : "";
  const texto = `${cifra}${segun}`;
  return `Precio: ${salidas.some((x) => x.aprox) ? aprox(texto) : texto}`;
}

/** «2 paradas con tu tarjeta · 1 sin ella» (con `Resultado.resumenTarjetas` = { conTarjeta, sinTarjeta, ahorroEuros }); con un ahorro que redondea a 1 € o más, «· ahorras ≈ 6 €». null sin resumen. */
export function textoResumenTarjetas(rt) {
  if (!rt || !Number.isFinite(rt.conTarjeta) || !Number.isFinite(rt.sinTarjeta)) return null;
  const con = rt.conTarjeta === 0 ? "Ninguna parada con tu tarjeta" : `${numeroParadas(rt.conTarjeta)} con tu tarjeta`;
  const partes = [con];
  if (rt.sinTarjeta > 0) partes.push(`${numero(rt.sinTarjeta)} sin ella`);
  if (Number.isFinite(rt.ahorroEuros) && Math.round(rt.ahorroEuros) >= 1) partes.push(`ahorras ≈${NB}${numero(Math.round(rt.ahorroEuros))}${NB}€`);
  return partes.join(" · ");
}

/**
 * La línea de la otra prioridad, bajo el resumen de un trayecto con paradas: «Con menos paradas: 2 paradas en vez de 3, llegas 12 min más tarde» + botón «Ver» que pasa a esa prioridad,
 * o «Es a la vez el más rápido y el de menos paradas» (`otraPrioridad` null). Los minutos: `difMinutos` (positivo = la otra llega más tarde). Sin el campo `otraPrioridad`
 * en el `Resultado` (o fuera de «con paradas»), null. El botón lleva el parche de `soloEsteViaje` que da el motor (`otraPrioridad.ajustes`).
 * → { texto, boton: { texto, ajustes: { prioridad } } | null } | null
 */
export function textoOtraPrioridad(r) {
  if (r?.estado !== "con_paradas" || !("otraPrioridad" in r)) return null;
  const o = r.otraPrioridad;
  if (!o) return { texto: "Es a la vez el más rápido y el de menos paradas", boton: null };
  const n = r.paradas.length;
  const paradas = o.paradas === n ? "las mismas paradas" : `${numeroParadas(o.paradas)} en vez de ${n}`;
  // `difMinutos` = minutos de la otra − los de este plan (positivo: la otra llega más tarde); sin él, la diferencia de los totales
  const dif = Number.isFinite(o.difMinutos) ? o.difMinutos : Number.isFinite(o.minutosTotal) && Number.isFinite(r.tiempos?.totalMin) ? o.minutosTotal - r.tiempos.totalMin : null;
  const m = dif === null ? null : Math.round(dif);
  const llegas = m === null ? "" : m === 0 ? ", llegas a la misma hora" : `, llegas ${duracion(Math.abs(m) / 60)} ${m > 0 ? "más tarde" : "antes"}`;
  return { texto: `Con ${textoPrioridad(o.prioridad).toLowerCase()}: ${paradas}${llegas}`, boton: { texto: TEXTO_VER, ajustes: o.ajustes ?? { prioridad: o.prioridad } } };
}
export const TEXTO_VER = "Ver";

// ------------------------------------------------------------------------------------------------ la tarjeta de un trayecto

function textoCoste(c) {
  return c.aproximado ? `≈${NB}${numero(Math.round(c.euros))}${NB}€` : euros(c.euros);
}

/** «Llegas a Burgos a las 09:27 con 16 %» (con día y mes si es otro día). null si no hay llegada (sin plan). */
function textoLlegadaResultado(r) {
  const ms = r.tiempos?.llegadaMs;
  if (!Number.isFinite(ms)) return null;
  return `Llegas a ${r.a.nombre} a las ${horaConDia(ms, r.salidaMs)} con ${pctQueda(r.bateria.finalPct)}`;
}

/** Una línea de «sin plan»: la causa en castellano. `km` del fallo solo si el motor lo justifica (diagnostico.km). */
function causaSinPlan(r, efectivo) {
  const d = r.diagnostico ?? {};
  const esVuelta = r.id === "vuelta";
  switch (d.causa) {
    case "bajo_margen_al_salir":
      return `${esVuelta ? "La vuelta sale" : "Sales"} con ${pctQueda(d.socSalidaPct ?? r.bateria.salidaPct)}, por debajo de tu margen del ${pct(d.margen ?? r.margen)}.`;
    case "datos":
      return "No se ha podido cargar el censo oficial de cargadores y, con la lista revisada sola, este trayecto no tiene plan.";
    case "filtro_sin_cargadores": {
      const potencia = numero(efectivo?.potenciaMin ?? 50);
      const tomas = numero(efectivo?.tomasMin ?? 2);
      // `detalle` junta los filtros que se quedaron sin cargadores («potencia_tomas», «redes_tarjetas»…)
      const filtros = String(d.detalle ?? "").split("_").filter(Boolean);
      const solo = (...quien) => filtros.length === quien.length && quien.every((f) => filtros.includes(f));
      // con redes elegidas Y «solo con mis tarjetas», el cargador que falta es la combinación: el texto lo dice para que no culpe a lo que no estorba
      const conRedes = (efectivo?.redes?.length ?? 0) > 0;
      const soloTarjetas = efectivo?.modoTarjetas === "solo" && (efectivo?.tarjetas?.length ?? 0) > 0;
      if (solo("redes")) return `En las redes que has elegido no hay ningún cargador rápido${soloTarjetas ? " de tus tarjetas" : ""} en esta ruta.`;
      if (solo("tarjetas")) return `Con «Solo con mis tarjetas» no hay ningún cargador rápido de tus tarjetas ${conRedes ? "en las redes que has elegido" : "en esta ruta"}.`;
      if (solo("potencia")) return `No hay cargadores de al menos ${potencia}${NB}kW en esta ruta.`;
      if (solo("tomas")) return `No hay sitios con al menos ${tomas} cargadores en esta ruta.`;
      if (solo("potencia", "tomas")) return `No hay sitios con al menos ${tomas} cargadores y de al menos ${potencia}${NB}kW en esta ruta.`;
      const exigencias = { redes: "de las redes elegidas", potencia: `de al menos ${potencia}${NB}kW`, tomas: `en un sitio con al menos ${tomas} cargadores`, tarjetas: "de tus tarjetas" };
      const lista = ["redes", "potencia", "tomas", "tarjetas"].filter((f) => filtros.includes(f)).map((f) => exigencias[f]);
      return lista.length
        ? `No hay ningún cargador rápido en esta ruta que sea ${lista.length === 1 ? lista[0] : `${lista.slice(0, -1).join(", ")} y ${lista.at(-1)}`}.`
        : "Con lo que has elegido no hay ningún cargador rápido en esta ruta.";
    }
    case "sin_itinerario":
      switch (d.detalle) {
        case "ruta_sin_cargadores": return MENSAJE_SIN_CARGADORES;
        case "destino_sin_cargadores": return MENSAJE_SIN_CARGADORES_DESTINO;
        case "ida_sin_plan": return MENSAJE_SIN_IDA;
        case "ida_no_alcanza": return "La ida no puede llegar con la batería que necesita la vuelta para cargar en el destino.";
        default: // no_encadenan: el km solo si el motor lo da (último cargador alcanzable desde la salida)
          // el último cargador alcanzable es el destino mismo (p. ej. «Llegar con al menos» = 100 %): no falta un siguiente cargador, lo que no se cumple es la llegada
          if (Number.isFinite(d.km) && Number.isFinite(r.km) && d.km >= r.km - 1 && !Number.isFinite(d.kmSiguiente)) {
            return `Con estos ajustes no se puede llegar al destino con el ${pct(r.llegadaMinPct ?? efectivo?.minimo ?? 0)} que pides.`;
          }
          return Number.isFinite(d.km)
            ? `Con estos ajustes, pasado el km ${numero(d.km)} no se llega al siguiente cargador${Number.isFinite(d.kmSiguiente) ? ` (km ${numero(d.kmSiguiente)})` : ""}.`
            : "Con estos ajustes los cargadores no se encadenan para hacer este trayecto.";
      }
    default: return MENSAJE_SIN_PLAN;
  }
}

/** «Probar con todos los cargadores (2 paradas · 6 h 36 min)»: lo que dice un botón de «sin plan» (la etiqueta es la del contrato; la cifra, el resumen ya probado). */
export function textoSugerencia(s) {
  const x = s.resumen;
  const cifra = x ? (x.paradas === 0 ? `sin parar · llegas con ${pctQueda(x.finalPct)}` : `${numeroParadas(x.paradas)} · ${duracion(x.totalMin / 60)}`) : null;
  return cifra ? `${s.etiqueta} (${cifra})` : s.etiqueta;
}

/**
 * Los textos de la tarjeta de un trayecto, a partir de su `Resultado` y de los ajustes efectivos. `opciones.tramos` (la ruta del trayecto, de `obtenido`) añade el reparto por tipo de vía.
 * → { titulo, etiqueta, resumen, notaEscenario, salida, paradas: [{ …textoParada, id, manual, etiquetaManual }], llegada,
 *     justo: { aviso, boton: { texto, ajustes } } | null,
 *     sinPlan: { mensaje, botones: [{ texto, ajustes }], reintentar } | null,
 *     falloDatos: { mensaje, boton: { texto } } | null, aviso: string[], desglose: { meteorologia, porQue },
 *     // añadidos (Fase 3): estado, carga, distanciaTiempo, reparto, fuente, secundaria, parcial: { mensaje, boton } | null,
 *     // añadidos (Plan 03): tarjetas (resumen «2 paradas con tu tarjeta · 1 sin ella», solo con tarjetas), otraPrioridad (`textoOtraPrioridad`); cada parada lleva `pago` (`textoPagoParada`) y `planB` (`textoPlanB`: { texto, aviso } | null) }
 *     `opciones.tarjetas`: cuántas tarjetas tiene el usuario (por defecto, las de `efectivo.tarjetas`); sin ninguna, ningún texto de tarjetas.
 */
export function textosResultado(r, efectivo = {}, { tramos, tarjetas } = {}) {
  const hayTarjetas = (tarjetas ?? efectivo?.tarjetas?.length ?? 0) > 0;
  const exigente = r.escenario === "exigente";
  const n = r.paradas.length;
  const sufijo = exigente ? " (tiempo exigente)" : "";
  const o = {
    titulo: tituloTrayecto(r),
    etiqueta: "",
    resumen: null,
    notaEscenario: notaEscenario(r.escenario),
    salida: `Sales a las ${hora(r.salidaMs)} con el ${pctQueda(r.bateria.salidaPct)}`,
    paradas: [],
    llegada: null,
    justo: null,
    sinPlan: null,
    falloDatos: null,
    aviso: r.avisos ?? [],
    desglose: textosDesglose(r.desglose),
    estado: r.estado,
    carga: r.carga,
    distanciaTiempo: `${km(r.km)} · conduciendo ≈ ${duracionRango({ tCondH: r.tiempos.conducirMin / 60, tCondLentoH: r.tiempos.conducirLentoMin / 60 })}`,
    reparto: tramos ? repartoVia(tramos) : "",
    fuente: fuenteTiempo({ meteoFuente: r.meteo.fuente, meteoManual: r.meteo.manual }),
    secundaria: null,
    parcial: r.parcial ? { mensaje: AVISO_SIN_CENSO, boton: { texto: TEXTO_REINTENTAR } } : null,
    tarjetas: hayTarjetas && r.estado === "con_paradas" ? textoResumenTarjetas(r.resumenTarjetas) : null,
    otraPrioridad: textoOtraPrioridad(r),
  };
  switch (r.estado) {
    case "sin_parar":
    case "justo":
      o.etiqueta = "Llegas sin parar";
      o.resumen = `Llegas sin parar, con ${pctQueda(r.bateria.finalPct)}`;
      o.llegada = textoLlegadaResultado(r);
      if (r.estado === "justo") {
        o.secundaria = "Con tiempo exigente te quedarías corto.";
        o.justo = { aviso: o.secundaria, boton: { texto: TEXTO_VER_EXIGENTE, ajustes: { exigente: true } } };
      } else if (!exigente) {
        o.secundaria = `Con tiempo exigente llegarías con ${pctQueda(r.sinParar.exigente.finalPct)}.`;
      }
      break;
    case "con_paradas": {
      o.etiqueta = `${r.carga === "recomendada" ? "Carga recomendada" : "Carga necesaria"} · ${numeroParadas(n)}${sufijo}`;
      o.resumen = `Viaje ${duracion(r.tiempos.totalMin / 60)} (cargando ${duracion(r.tiempos.cargarMin / 60)}) · ${textoCoste(r.coste)} · llegas hacia las ${horaConDia(r.tiempos.llegadaMs, r.salidaMs)} con ${pctQueda(r.bateria.finalPct)}`;
      o.paradas = r.paradas.map((p) => ({
        ...textoParada(p, r.km, { salidaMs: r.salidaMs }), id: p.id, manual: p.manual === true, etiquetaManual: p.manual ? TEXTO_PARADA_MANUAL : null, pago: textoPagoParada(p, { hayTarjetas }), planB: textoPlanB(p.planB, { filtros: p.planBFiltros, efectivo }),
      }));
      o.llegada = textoLlegadaResultado(r);
      break;
    }
    case "sin_plan": {
      o.etiqueta = "Sin plan";
      const d = r.diagnostico ?? {};
      o.sinPlan = {
        mensaje: causaSinPlan(r, efectivo),
        botones: (d.sugerencias ?? []).slice(0, 2).map((s) => ({ texto: textoSugerencia(s), ajustes: s.ajustes })),
        reintentar: d.causa === "datos",
      };
      break;
    }
    default: // fallo_datos
      o.etiqueta = "No se pudieron cargar los cargadores";
      o.falloDatos = {
        mensaje: "No se han podido cargar los datos de los cargadores, y este trayecto necesita cargar. Comprueba la conexión y vuelve a intentarlo.",
        boton: { texto: TEXTO_REINTENTAR },
      };
  }
  return o;
}

/**
 * Las notas que salen UNA sola vez bajo las tarjetas (no repetidas por trayecto): censo parcial, qué incluye el viaje, precios aproximados, cargadores sin revisar, precio variable y la carga propia
 * del destino («Salgo de vuelta con»). `evaluacion` = lo que devuelve `evaluarViaje`. Sin paradas, casi todas se omiten.
 */
export function notasDelResultado(evaluacion) {
  const paradas = evaluacion.trayectos.flatMap((t) => t.paradas ?? []);
  const notas = [];
  if (evaluacion.parcial) notas.push(AVISO_SIN_CENSO);
  if (paradas.length) notas.push(NOTA_TOTAL);
  if (paradas.some((p) => sinRevisar(p.cargador))) notas.push(NOTA_CENSO);
  if (paradas.some((p) => !p.pago?.tarjeta || p.pago.precioDeTarjeta === false)) notas.push(NOTA_DIRECTO);
  const variable = notaPrecioVariable(paradas);
  if (variable) notas.push(variable);
  const fijo = evaluacion.ajustes?.socVuelta;
  if (evaluacion.trayectos.length > 1 && typeof fijo === "number" && Number.isFinite(fijo)) notas.push(NOTA_CARGA_PROPIA);
  return notas;
}

// ------------------------------------------------------------------------------------------------ tabla, definición y texto alternativo del gráfico

const simActiva = (r) => r.sim[r.escenario === "exigente" ? "exigente" : "previsto"];

/** «17 % (con tiempo exigente, 10 %)» / «16 % (con tiempo exigente, no llega)» / «10 %» (con plan) / «sin plan». Nunca un % negativo ni «no llega» en rojo si hay plan. */
function bateriaAlLlegar(r) {
  switch (r.estado) {
    case "con_paradas": return { texto: pctQueda(r.bateria.finalPct), alerta: false };
    case "sin_parar":
    case "justo": {
      const ex = r.sinParar.exigente;
      const detalle = r.escenario === "exigente" ? "" : ` (con tiempo exigente, ${ex.llega ? pctQueda(ex.finalPct) : "no llega"})`;
      return { texto: `${pctQueda(r.bateria.finalPct)}${detalle}`, alerta: false };
    }
    case "sin_plan": return { texto: "sin plan", alerta: true };
    default: return { texto: "sin datos de cargadores", alerta: true };
  }
}

/** Tabla de detalle: { columnas: ["Ida", "Vuelta"], filas: [{ etiqueta, celdas: [{ texto, alerta }] }] }, una columna por `Resultado`. */
export function tablaDetalle(resultados) {
  const columnas = resultados.map((r) => NOMBRE_TRAYECTO[r.id]);
  const fila = (etiqueta, f) => ({ etiqueta, celdas: resultados.map((r) => { const x = f(r, simActiva(r)); return typeof x === "string" ? { texto: x, alerta: false } : x; }) });
  const conPlan = (r) => r.estado === "con_paradas";
  return {
    columnas,
    filas: [
      fila("Distancia · desnivel", (r, c) => `${km(r.km)} · sube ${metros(c.subidaM)}, baja ${metros(c.bajadaM)}`),
      fila("Conducción · velocidad media", (r, c) => `${duracionRango(c)} · ${numero(c.velMedia)}${NB}km/h`),
      fila("Temperatura", (r, c) => rangoTemperatura(c)),
      fila("Consumo (previsto · tiempo exigente)", (r) => `${kwh(r.sim.previsto.kwh100)} · ${kwh(r.sim.exigente.kwh100)}${NB}kWh/100${NB}km`),
      fila("Paradas · tiempo cargando", (r) => (conPlan(r) ? `${numeroParadas(r.paradas.length)} · cargando ${duracion(r.tiempos.cargarMin / 60)}` : r.estado === "sin_plan" || r.estado === "fallo_datos" ? "sin plan" : "Sin paradas")),
      fila("Energía cargada · coste", (r) => (conPlan(r) ? `${kwh(r.energia.cargadaKwh)}${NB}kWh · ${textoCoste(r.coste)}` : "–")),
      fila("Viaje total · llegada", (r) => (Number.isFinite(r.tiempos.llegadaMs) ? `${duracion(r.tiempos.totalMin / 60)} · ${horaConDia(r.tiempos.llegadaMs, r.salidaMs)}` : "–")),
      fila("Batería al llegar", (r) => bateriaAlLlegar(r)),
    ],
  };
}

/** Definición de los estados, bajo la tabla, con «tiempo exigente» y el margen elegido (`efectivo` = ajustes efectivos). */
export function definicionVeredicto(efectivo = {}) {
  const margen = efectivo.margen ?? MARGEN_DEFECTO;
  const minimo = efectivo.minimo > margen ? ` Al llegar, al menos ${pct(efectivo.minimo)}.` : "";
  return [
    `Tiempo exigente: ${textoExigente()}, también sobre un tiempo fijado a mano.`,
    `Margen de seguridad: la batería no baja del ${pct(margen)} en ningún punto del trayecto.${minimo}`,
    "Llegas sin parar: no hace falta cargar, ni con el tiempo exigente · Llegas justo: solo llegas sin parar con el tiempo previsto · Carga necesaria: no llegas sin cargar.",
  ];
}

/** Texto alternativo del gráfico: las cifras que dibuja. */
export function descripcionGrafico(resultados, efectivo = {}) {
  const partes = resultados.map((r) => {
    const nombre = NOMBRE_TRAYECTO[r.id];
    const sale = `sale con ${pctQueda(r.bateria.salidaPct)}`;
    const margen = pct(r.margen);
    switch (r.estado) {
      case "con_paradas": {
        const lista = r.paradas.map((p) => p.cargador.nombre).join(", ");
        return `${nombre}: ${sale}, carga en ${numeroParadas(r.paradas.length)} (${lista}) y llega a ${r.a.nombre} con ${pctQueda(r.bateria.finalPct)}, sin bajar del margen del ${margen}`;
      }
      case "sin_parar":
      case "justo": {
        const ex = r.sinParar.exigente;
        const adv = r.escenario === "exigente" ? "" : ` (con tiempo exigente, ${ex.llega ? pctQueda(ex.finalPct) : "no llega"})`;
        return `${nombre}: ${sale} y llega a ${r.a.nombre} sin parar con ${pctQueda(r.bateria.finalPct)}${adv}`;
      }
      case "sin_plan":
        return `${nombre}: ${sale}; sin cargar, la batería baja del margen del ${margen}, y no hay plan de paradas`;
      default:
        return `${nombre}: ${sale}; no se pudieron cargar los cargadores`;
    }
  });
  const escenario = (efectivo.exigente ?? resultados.some((r) => r.escenario === "exigente")) ? " Con el tiempo exigente." : "";
  return `Batería a lo largo del viaje.${escenario} ${partes.join(". ")}.`;
}

// ------------------------------------------------------------------------------------------------ resumen del formulario plegado

const DIAS_SEMANA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
/** «jue 17»: día de la semana y día del mes, en hora de Madrid. */
export function diaCorto(ms) {
  const p = partesMadrid(ms);
  return `${DIAS_SEMANA[new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay()]} ${p.dia}`;
}

/**
 * La línea del formulario plegado: «Bilbao → Catedral de Barcelona · jue 17 · solo ida». Solo lo que el formulario esconde: «pasando por …» y los ocupantes solo si se usan;
 * con ida y vuelta, el día de la vuelta («· vuelta vie 18»). La batería y la hora ya están en la franja.
 */
export function resumenFormulario({ origen, destino, por = [], idaYVuelta, salidaMs, vueltaMs, ocupantes = 0 }) {
  const partes = [`${origen} → ${destino}`, diaCorto(salidaMs), idaYVuelta ? `ida y vuelta${Number.isFinite(vueltaMs) ? ` (vuelta ${diaCorto(vueltaMs)})` : ""}` : "solo ida"];
  const t = textoPor(por.map((nombre) => ({ nombre })));
  if (t) partes.push(t);
  if (ocupantes > 0) partes.push(`${plural(ocupantes, "ocupante", "ocupantes")} además del conductor`);
  return partes.join(" · ");
}

// ------------------------------------------------------------------------------------------------ «Solo este viaje» y paradas elegidas a mano

const textoPotenciaMin = (kw) => `${numero(kw)}${NB}kW o más`;
const textoTomasMin = (n) => (n === 1 ? "1 o más cargadores" : `${numero(n)} o más cargadores`);

/**
 * Lo que cambia «solo este viaje» (el `soloEsteViaje` de los ajustes), para la franja: «Todas las redes · margen 10 %». El tiempo exigente y las paradas a mano no entran
 * (el interruptor y las tarjetas ya los dicen). `redes`: las redes efectivas del viaje (la lista vacía = todas), para decir la red si la cambia. "" si no hay nada.
 */
export function textoSoloEsteViaje(solo = {}, { redes = null } = {}) {
  const partes = [];
  if ((solo.redesAnadidas !== undefined || solo.redesQuitadas !== undefined) && redes !== null) partes.push(textoRedes(redes));
  if (solo.potenciaMin !== undefined) partes.push(textoPotenciaMin(solo.potenciaMin));
  if (solo.tomasMin !== undefined) partes.push(textoTomasMin(solo.tomasMin));
  if (solo.prioridad !== undefined) partes.push(textoPrioridad(solo.prioridad).toLowerCase());
  if (solo.modoTarjetas !== undefined) partes.push(TEXTO_MODO_TARJETAS[solo.modoTarjetas]?.corto ?? solo.modoTarjetas);
  if (solo.margen !== undefined) partes.push(`margen ${pct(solo.margen)}`);
  if (solo.minimo !== undefined) partes.push(`llegar con al menos ${pct(solo.minimo)}`);
  if (solo.velocidadRelativa !== undefined) partes.push(`velocidad ${pct(solo.velocidadRelativa)}`);
  if (solo.velocidadMaxima !== undefined) partes.push(solo.velocidadMaxima === null ? "sin velocidad máxima" : `máximo ${numeroCorto(solo.velocidadMaxima)}${NB}km/h`);
  return partes.join(" · ");
}

/** Rótulos de las opciones de las preferencias de carga (los selectores de la configuración general y los atajos de la franja). */
export const textoPotenciaOpcion = (kw) => (kw === 50 ? `${numero(kw)}${NB}kW (todos)` : textoPotenciaMin(kw));
export const textoTomasOpcion = (n) => (n === 1 ? "1 o más (todos)" : `${numero(n)} o más`);

/**
 * Una parada elegida a mano que el motor ha descartado (`Resultado.fijadas.descartadas[i]` = { id, nombre, motivo, sustituidaPor? }), dicha una sola vez.
 * `nombres` = { id → nombre } de las paradas del plan, para decir cuál se conserva si chocan.
 */
export function textoParadaDescartada(d, nombres = {}) {
  const nombre = d.nombre ? `«${d.nombre}»` : "elegida";
  switch (d.motivo) {
    case "filtro": return `La parada ${nombre} que elegiste ya no cumple tus filtros de cargadores: se propone otra.`;
    case "inalcanzable": return `La parada ${nombre} que elegiste ya no se alcanza con estos ajustes: se propone otra.`;
    case "innecesaria": return `La parada ${nombre} que elegiste ya no hace falta: llegas sin parar.`;
    case "choque": {
      const otra = nombres[d.sustituidaPor];
      return `La parada ${nombre} no cabe con otra que elegiste${otra ? ` (se conserva «${otra}»)` : ""}: se propone otra.`;
    }
    default: return `La parada ${nombre} que elegiste ya no sirve: se propone otra.`;
  }
}
