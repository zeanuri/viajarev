// Textos y cifras de pantalla: funciones puras que convierten el resultado de calcularViaje en lo que ve el usuario.
// Castellano de España (coma decimal, punto de miles). Sin DOM: todo lo comprobable está aquí y en tests/vista.test.mjs.
//
// Reglas de redondeo (para que el texto nunca contradiga al veredicto, que se decide con los números sin redondear):
//  · lo que queda al llegar se redondea hacia ABAJO («Llegas con 38 %» si hay 38,9);
//  · lo que hace falta (salir con N %, hueco) hacia ARRIBA, y un hueco mayor que 0 nunca sale «0 %».
// «Llegar» = al llegar no bajar del mínimo del usuario y, en ningún punto, no bajar del margen en ruta (MARGEN_RUTA).
import { ADVERSO, MARGEN_RUTA, RADIO_CARGA_DESTINO_KM, AUTONOMIA_MIN_WLTP_KM } from "./contrato.js";
import { cruceSoc } from "./motor.js";
import { falta, llega as llegaEscenario } from "./veredicto.js";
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
/** Lo que falta: hacia arriba y nunca «0 %» si falta algo (un hueco de 0,0000001 sigue siendo un hueco). */
export const pctFalta = (x) => `${numero(Math.max(1, Math.ceil(x - EPS)))}${NB}%`;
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

export const ETIQUETAS = { sin_carga: "Sin carga", recomendada: "Carga recomendada", necesaria: "Carga necesaria" };
export const etiquetaVeredicto = (v) => ETIQUETAS[v] ?? v;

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

/** «164 km · ≈ 1 h 33 min» (distancia de la ruta y tiempo de conducción previsto). */
export function distanciaTiempo(t) {
  return `${km(t.km)} · ≈ ${duracionRango(t.evaluacion.central)}`;
}

/** Frase de ayuda del tiempo de conducción, bajo la tabla: solo si algún trayecto lo muestra como rango; si no, null. */
export const NOTA_TIEMPO = "Tiempo de conducción: la primera cifra es a la velocidad que has elegido; la segunda, con las velocidades habituales de cada vía.";
export const notaTiempo = (trayectos) => (trayectos.some((t) => hayRangoTiempo(t.evaluacion.central)) ? NOTA_TIEMPO : null);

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

const MAS_FRIO = "con más frío y viento desfavorable";

/** El campo opcional «Salgo de vuelta con» (el % con el que sale la vuelta cuando el usuario carga en el destino por su cuenta). */
export const CAMPO_SALGO_VUELTA = "«Salgo de vuelta con»";
/** «La vuelta sale con el 80 % que has indicado.» (con el campo «Salgo de vuelta con» lleno). */
export const textoSalidaIndicada = (n) => `La vuelta sale con el ${numeroCorto(n)}${NB}% que has indicado.`;
/** Lo que no cuenta la app con «Salgo de vuelta con»: se muestra una sola vez, en la tarjeta de la vuelta. */
export const NOTA_CARGA_PROPIA = "La energía y el coste de esa carga en el destino no se cuentan: la app no conoce su precio.";

// «llegas con X %» / «no llegas, te faltaría Y %» (r = { socMin, socFin } de un escenario o de una palanca)
function llega(r, minimo) {
  return llegaEscenario(r, minimo)
    ? `llegas con ${pctAbajo(r.socFin)}`
    : `no llegas, te faltaría ${pctFalta(falta(r, minimo))}`;
}
function llegaAdverso(r, minimo) {
  return llegaEscenario(r, minimo) ? `${pctAbajo(r.socFin)} ${MAS_FRIO}` : `no llegas ${MAS_FRIO}`;
}

// Una palanca: «Saliendo con el 100 % llegas con 52 % (46 % con más frío y viento desfavorable).»
function frasePalanca(cabecera, central, adverso, minimo) {
  return `${cabecera} ${llega(central, minimo)} (${llegaAdverso(adverso, minimo)}).`;
}

/**
 * Por qué no llega un escenario, para la explicación y el texto del gráfico:
 *  · { margen: true, km } si baja del margen en ruta (km = dónde, o null si no se localiza);
 *  · { margen: false, minimo: true } si solo falla el mínimo al llegar;
 *  · null si llega.
 * Si fallan las dos, manda el margen (es el que tiene un «dónde»).
 */
export function causaFallo(r, minimo = 0) {
  if (llegaEscenario(r, minimo)) return null;
  if (r.socMin < MARGEN_RUTA - EPS) return { margen: true, minimo: r.socFin < minimo - EPS, km: cruceSoc(r, MARGEN_RUTA) };
  return { margen: false, minimo: true, km: null };
}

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

/**
 * Textos de la tarjeta de un trayecto. `socVuelta` (opcional, % de «Salgo de vuelta con»): con valor, en la vuelta la salida es la que ha indicado el usuario
 * (no la que deja la ida) y la tarjeta lo dice (`explicacion`) y añade `nota` (lo que no se cuenta); vacío o sin él, los textos de siempre y sin `nota`.
 * Decisiones de redacción (la tarea no las fija):
 *  · sin carga y recomendada: «Llegas con X %» (central); «recomendada» añade qué pasa con más frío y viento desfavorable.
 *  · necesaria (ida o vuelta): «Sal de {origen} con al menos N %»; si N pasa de 100, «Ni saliendo con el 100 % llegas».
 *  · «llegar» = llegar con al menos el mínimo y no bajar del margen en ruta (10 %) en ningún punto; «llegas con X» es la batería al llegar.
 */
export function textosTrayecto(t, { minimo = 0, socVuelta = null } = {}) {
  const ev = t.evaluacion;
  const { central: c, adverso: a } = ev;
  const m = minimo;
  const conMinimo = m > 0;
  const soc0 = c.socNodo[0];
  const esVuelta = t.id === "vuelta";
  const fijo = esVuelta && typeof socVuelta === "number" && Number.isFinite(socVuelta); // la vuelta sale con el % que ha indicado el usuario
  const salida = fijo ? textoSalidaIndicada(socVuelta) : null;
  const salvo = conMinimo ? ` (tu mínimo es ${pct(m)})` : "";
  const o = {
    titulo: tituloTrayecto(t),
    distanciaTiempo: distanciaTiempo(t),
    reparto: repartoVia(t.tramos),
    veredicto: ev.veredicto,
    etiqueta: etiquetaVeredicto(ev.veredicto),
    principal: "",
    secundaria: null,
    hueco: null,
    explicacion: null,
    palancas: [],
    fuente: fuenteTiempo(t),
    avisos: t.avisos ?? [],
    ...textosDesglose(t.desglose),
  };
  if (fijo) o.nota = NOTA_CARGA_PROPIA;

  if (ev.veredicto === "sin_carga") {
    o.principal = `Llegas con ${pctAbajo(c.socFin)}${salvo}`;
    o.secundaria = `Con más frío y viento desfavorable, ${pctAbajo(a.socFin)}.`;
    if (fijo) o.explicacion = salida;
    return o;
  }

  if (ev.veredicto === "recomendada") {
    o.principal = `Llegas con ${pctAbajo(c.socFin)}${salvo}`;
    o.secundaria = `Con más frío y viento desfavorable no llegas: te faltaría ${pctFalta(falta(a, m))}.`;
    if (fijo) o.explicacion = salida;
  } else {
    const n = ev.salirCon.central;
    const sale = `Sal de ${t.de.nombre}`;
    if (n <= 100 + EPS) {
      o.principal = `${sale} con al menos ${pctArriba(n)}${conMinimo ? ` para llegar con un mínimo de ${pct(m)}` : ""}${fijo ? ` (súbelo en ${CAMPO_SALGO_VUELTA})` : ""}`;
    } else {
      const al100 = ev.palancas.salirCon100;
      o.principal = `Ni saliendo con el 100${NB}% llegas: te faltaría ${pctFalta(falta({ socMin: al100.socMinCentral, socFin: al100.socFinCentral }, m))}`;
    }
    const na = ev.salirCon.adverso;
    o.secundaria = na <= 100 + EPS ? `Con más frío y viento desfavorable, ${pctArriba(na)}.` : `Con más frío y viento desfavorable, tendrás que cargar al menos un ${pctFalta(falta(a, m))} más.`; // usuario, 11-dic: «ni saliendo con el 100 %» repetía el veredicto; ahora, lo que habría que cargar (con la batería con la que sales)
    o.hueco = `Te falta ${pctFalta(ev.hueco)}.`;

    // Por qué y dónde falla, con lo que hay al salir
    const causa = causaFallo(c, m);
    if (fijo) {
      // «La vuelta sale con el N % que has indicado.» y, detrás, por qué no llega con eso
      o.explicacion = causa?.margen
        ? `${salida} ${soc0 < MARGEN_RUTA ? `Está por debajo del margen del ${pct(MARGEN_RUTA)}.` : `Bajas del ${pct(MARGEN_RUTA)} en el km ${numero(causa.km ?? 0)} de ${numero(t.km)}.`}`
        : `${salida} Llegas con ${pctAbajo(c.socFin)}, por debajo de tu mínimo (${pct(m)}).`;
    } else if (soc0 <= 0 && esVuelta) {
      o.explicacion = "Esta vuelta cuenta con que cargues en el destino: la ida no llega con la batería que sale.";
    } else if (causa?.margen) {
      const que = esVuelta ? "que queda de la ida" : "con el que sales";
      o.explicacion = soc0 < MARGEN_RUTA
        ? `Ya sales con ${pctAbajo(soc0)}, por debajo del margen del ${pct(MARGEN_RUTA)}.`
        : `Con el ${pctAbajo(soc0)} ${que} bajas del ${pct(MARGEN_RUTA)} en el km ${numero(causa.km ?? 0)} de ${numero(t.km)}.`;
    } else if (causa) {
      o.explicacion = `Llegas con ${pctAbajo(c.socFin)}, por debajo de tu mínimo (${pct(m)}).`;
    }
  }

  // Palancas (el veredicto no es «sin carga»)
  const p = ev.palancas;
  if (p) {
    const de = (x, esc) => ({ socMin: x[`socMin${esc}`], socFin: x[`socFin${esc}`] });
    if (soc0 < 99.95) {
      o.palancas.push(frasePalanca(fijo ? `Con ${CAMPO_SALGO_VUELTA} al 100${NB}%,` : `Saliendo con el 100${NB}%`, de(p.salirCon100, "Central"), de(p.salirCon100, "Adverso"), m));
    }
    if (p.masDespacio) {
      o.palancas.push(frasePalanca(`Yendo un ${numero(p.masDespacio.pct)}${NB}% más despacio en autovía y carretera,`, de(p.masDespacio, "Central"), de(p.masDespacio, "Adverso"), m));
    }
  }
  return o;
}

// ------------------------------------------------------------------------------------------------ tabla de detalle

/** Tabla de detalle: { columnas: ["Ida", "Vuelta"], filas: [{ etiqueta, celdas: [{ texto, alerta }] }] } */
export function tablaDetalle(trayectos, { minimo = 0 } = {}) {
  const columnas = trayectos.map((t) => NOMBRE_TRAYECTO[t.id]);
  const fila = (etiqueta, f) => ({ etiqueta, celdas: trayectos.map((t) => {
    const r = f(t.evaluacion.central, t.evaluacion.adverso, t);
    return typeof r === "string" ? { texto: r, alerta: false } : r;
  }) });
  const llegada = (r) => (llegaEscenario(r, minimo) ? { texto: pctAbajo(r.socFin), alerta: false } : { texto: "no llega", alerta: true });
  return {
    columnas,
    filas: [
      fila("Distancia · desnivel", (c, a, t) => `${km(t.km)} · sube ${metros(c.subidaM)}, baja ${metros(c.bajadaM)}`),
      fila("Tiempo · velocidad media", (c) => `${duracionRango(c)} · ${numero(c.velMedia)}${NB}km/h`),
      fila("Temperatura", (c) => rangoTemperatura(c)),
      fila("Consumo (previsto · con más frío y viento desfavorable)", (c, a) => `${kwh(c.kwh100)} · ${kwh(a.kwh100)}${NB}kWh/100${NB}km`),
      fila("Energía (previsto · con más frío y viento desfavorable)", (c, a) => `${kwh(c.kwh)} · ${kwh(a.kwh)}${NB}kWh`),
      fila("Batería al llegar (previsto · con más frío y viento desfavorable)", (c, a) => {
        const x = llegada(c);
        const y = llegada(a);
        return { texto: `${x.texto} · ${y.texto}`, alerta: x.alerta || y.alerta };
      }),
    ],
  };
}

/** Definición del veredicto, bajo la tabla: dos líneas, con las cifras del escenario adverso sacadas del contrato. */
export function definicionVeredicto() {
  const menos = numero(Math.abs(ADVERSO.dT));
  const viento = numero(ADVERSO.dVientoKmh);
  return [
    `Más frío y viento desfavorable: ${menos}${NB}°C menos y ${viento}${NB}km/h más de viento de cara.`,
    "Sin carga: llegas incluso así · Recomendada: solo con el tiempo previsto · Necesaria: no llegas.",
  ];
}

/** Texto alternativo del gráfico: las cifras que dibuja. */
export function descripcionGrafico(trayectos, { minimo = 0 } = {}) {
  const partes = trayectos.map((t) => {
    const { central: c, adverso: a } = t.evaluacion;
    const nombre = NOMBRE_TRAYECTO[t.id];
    const sale = `sale con ${pctAbajo(c.socNodo[0])}`;
    const causa = causaFallo(c, minimo);
    if (!causa) {
      const adv = llegaEscenario(a, minimo) ? `${pctAbajo(a.socFin)} ${MAS_FRIO}` : `no llega ${MAS_FRIO}`;
      return `${nombre}: ${sale}, llega a ${t.a.nombre} con ${pctAbajo(c.socFin)} (${adv})`;
    }
    if (!causa.margen) return `${nombre}: ${sale}, llega a ${t.a.nombre} con ${pctAbajo(c.socFin)} y no llega: queda por debajo de tu mínimo (${pct(minimo)})`;
    return `${nombre}: ${sale} y no llega: la batería baja del ${pct(MARGEN_RUTA)}${causa.km !== null ? ` en el km ${numero(causa.km)} de ${numero(t.km)}` : ""}`;
  });
  return `Batería a lo largo del viaje. ${partes.join(". ")}.`;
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

/** «Paradas» del plan (usuario, 11-dic): el texto de cada nivel de NIVELES_PARADAS (contrato.js) y la ayuda del selector. */
export const PARADAS_TEXTO = { rapido: "Las justas para ir más rápido", equilibrado: "Equilibrado", minimas: "Las menos posibles" };
export const AYUDA_PARADAS = "La app siempre muestra el tiempo real; esto solo decide qué plan prefiere cuando uno tiene menos paradas y otro es algo más rápido.";

export const NOTA_PLAN = "Calculado con el tiempo previsto.";
export const MENSAJE_SIN_PLAN = "Con los cargadores rápidos conocidos no se puede hacer este trayecto.";
export const MENSAJE_SIN_CARGADORES = "No hay cargadores rápidos en esta ruta.";
/** Detrás del motivo, cuando el usuario ha subido la potencia mínima del cargador. */
export const MENSAJE_BAJAR_POTENCIA = "Prueba con una potencia mínima del cargador más baja.";
/** Detrás del motivo «tomas»: ningún sitio de la ruta tiene los cargadores mínimos pedidos. */
export const MENSAJE_BAJAR_TOMAS = "Prueba con menos.";
/** Detrás de los motivos «pago» e «imposible», cuando el usuario pide 2 o más cargadores en el sitio (el remedio puede ser pedir menos). */
export const MENSAJE_MENOS_CARGADORES = "Prueba con menos cargadores en el sitio.";
/** Detrás del motivo «potencia_tomas»: solo aflojando las dos cosas a la vez hay sitios. */
export const MENSAJE_BAJAR_AMBOS = "Prueba con menos cargadores en el sitio o con una potencia mínima más baja.";
/** Bajo «Calculado con el tiempo previsto.», cuando el plan usa estaciones del censo oficial (sin revisar). */
export const NOTA_CENSO = "Cargadores sin revisar: datos oficiales (DGT/MITECO) y precio aproximado; compruébalo en la app del operador.";
/** Cuando no se ha podido cargar el censo: el plan solo usa la lista revisada. */
export const AVISO_SIN_CENSO = "No se ha podido cargar el censo oficial de cargadores: el plan usa solo la lista revisada (de momento, Bilbao-Madrid).";
export const SIN_REVISAR = "sin revisar";
/** Con «Pago directo»: los precios son siempre aproximados (≈). */
export const NOTA_DIRECTO = "Pago directo: precio aproximado (el de la tarjeta Toyota Go de cada operador; en Zunder y Tesla, el de su app; en Eranovum, el suyo según la potencia); compruébalo en el cargador.";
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
/** ¿Alguna parada del plan es del censo? (entonces la nota del censo) */
export const usaCenso = (plan) => (plan?.paradas ?? []).some((p) => sinRevisar(p?.cargador));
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
  if (dudoso) partes.push(SIN_REVISAR);
  return `${a.cargador.nombre} (${operador(a.cargador)}) · ${partes.join(" · ")}`;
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

/** Por qué un trayecto no tiene plan (`plan.sinPlan`), en una frase. `pago` = forma de pago elegida; `potenciaMin` = kW mínimos pedidos (50 por defecto); `tomasMin` = cargadores mínimos en el sitio pedidos (1 por defecto: sin pedirlos no se dice nada de ellos). */
export function mensajeSinPlan(plan, { pago, id = "ida", potenciaMin = 50, tomasMin = 1 } = {}) {
  const subida = potenciaMin > 50; // con la potencia mínima subida, el remedio puede ser bajarla
  const pocas = tomasMin > 1; // con 2 o más cargadores en el sitio, el remedio puede ser pedir menos
  switch (plan.sinPlan) {
    case "sin_cargadores": return MENSAJE_SIN_CARGADORES;
    case "potencia": return `No hay cargadores de al menos ${numero(potenciaMin)}${NB}kW en esta ruta. ${MENSAJE_BAJAR_POTENCIA}`;
    case "tomas": return `No hay sitios con al menos ${numero(tomasMin)} cargadores en esta ruta. ${MENSAJE_BAJAR_TOMAS}`;
    case "potencia_tomas": return `No hay sitios con al menos ${numero(tomasMin)} cargadores y de al menos ${numero(potenciaMin)}${NB}kW en esta ruta. ${MENSAJE_BAJAR_AMBOS}`;
    case "pago": return `Con «${nombrePago(pago)}» no hay ningún cargador rápido en esta ruta.${subida ? ` ${MENSAJE_BAJAR_POTENCIA}` : ""}${pocas ? ` ${MENSAJE_MENOS_CARGADORES}` : ""}`;
    case "ida": return MENSAJE_SIN_IDA;
    default:
      // La vuelta empieza con una carga en el destino si puede; si no hay ningún cargador cerca del destino, se dice
      return [MENSAJE_SIN_PLAN, plan.sinCargaDestino ? MENSAJE_SIN_CARGADORES_DESTINO : null, subida ? MENSAJE_BAJAR_POTENCIA : null, pocas ? MENSAJE_MENOS_CARGADORES : null].filter(Boolean).join(" ");
  }
}

/**
 * Textos del plan de un trayecto: { mensaje, vacio, paradas: [{ nombre, operador, detalle, texto }], totales }.
 *  · sin plan → `mensaje` (y nada más);
 *  · sin paradas → `vacio` («Sin paradas: llegas con 34 %.»);
 *  · si no, las paradas y los totales.
 */
export function textosPlan(plan, { pago, id = "ida", kmTotal, potenciaMin, tomasMin } = {}) {
  const o = { mensaje: null, vacio: null, paradas: [], totales: null };
  if (plan.sinPlan) { o.mensaje = mensajeSinPlan(plan, { pago, id, potenciaMin, tomasMin }); return o; }
  if (!plan.paradas.length) { o.vacio = `Sin paradas: llegas con ${pctAbajo(plan.llegadaPct)}.`; return o; }
  o.paradas = plan.paradas.map((p) => textoParada(p, kmTotal ?? plan.kmTotal, { salidaMs: plan.salidaMs }));
  o.totales = textoTotales(plan);
  return o;
}
