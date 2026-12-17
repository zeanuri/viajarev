// Planificación de la carga (parte 2): qué cargadores usar en un trayecto, cuánto cargar en cada uno y qué cuesta.
// Puro: sin DOM, sin red y sin fs. Contrato y decisiones del usuario en docs/CONTRATO.md § Carga (parte 2).
//
// Idea: la energía neta de cada tramo (`filas[i].e` del escenario del plan, el central) no depende de la batería (solo el recorte a
// 100 % de `simular`), así que el trayecto se simula UNA vez y el % de batería con paradas se reconstruye sumando esas
// `e` (`socNodos` da lo mismo que `simular` sin paradas). En cada parada se carga «lo justo»: lo mínimo para llegar a la
// siguiente parada (o al destino) cumpliendo las reglas, sin pasar del tope (80 %; solo si nada cabe, 100 %).
import {
  MARGEN_DEFECTO, RADIO_CARGADOR_KM, RADIO_CARGA_DESTINO_KM, FACTOR_DESVIO, V_DESVIO_KMH, MIN_POR_PARADA, TOPE_CARGA, EFICIENCIA_CARGA, MAX_PARADAS, POTENCIA_MIN_KW, MARGEN_EMPATE_MIN,
  TOMAS_MIN_DEFECTO, PRIORIDAD_DEFECTO, PRIORIDADES, MODO_TARJETAS_DEFECTO, MODOS_TARJETAS, PENALIZACION_TARJETA_MIN, SEPARADOR_REDES, PLAN_B_LLEGADA_MIN_PCT, PLAN_B_ATRAS_KM, PLAN_B_MISMO_SITIO_KM, PLAN_B_MISMO_OPERADOR_KM,
} from "./contrato.js";
import { tarifaValida, resolverPrecio, rangoPrecio, precioMaximo } from "./precios.js";

/** Cargador utilizable: potencia conocida de al menos `min` kW (la «potencia mínima» del plan; nunca menos de POTENCIA_MIN_KW, 50 kW). */
export const potenciaValida = (c, min = POTENCIA_MIN_KW) => typeof c?.potenciaKw === "number" && c.potenciaKw >= Math.max(POTENCIA_MIN_KW, Number(min) || 0);

/** Tomas de carga rápida del sitio: `tomasCc` si es un número; sin dato numérico, 1 (y nunca menos de 1). */
export const tomasDe = (c) => (typeof c?.tomasCc === "number" && Number.isFinite(c.tomasCc) ? Math.max(1, c.tomasCc) : 1);
/** Sitio utilizable por sus cargadores: al menos `min` tomas («Cargadores en el sitio» del plan; por defecto TOMAS_MIN_DEFECTO). Sin dato de `tomasCc` cuenta 1. */
export const tomasValida = (c, min = TOMAS_MIN_DEFECTO) => tomasDe(c) >= (Number(min) || 1);

// ------------------------------------------------------------------------------------------------ redes y tarjetas (Plan 03)

const REDES_DE = new WeakMap();
/** Las redes de una estación: su `operador` partido por « | » (sin vacíos ni repetidos). Sin operador, []. */
export function redesDeCargador(c) {
  if (c === null || typeof c !== "object") return [];
  let r = REDES_DE.get(c);
  if (!r) { r = [...new Set(String(c.operador ?? "").split(SEPARADOR_REDES).map((x) => x.trim()).filter(Boolean))]; REDES_DE.set(c, r); }
  return r;
}

/** ¿Está la estación en alguna de `redes`? (lista vacía o ausente = todas las redes). */
export function enRedes(c, redes) {
  if (!redes?.length) return true;
  const mias = redesDeCargador(c);
  return redes.some((n) => mias.includes(n));
}

/**
 * Las redes de una lista de estaciones y cuántas estaciones (sitios) tiene cada una: [{ nombre, sitios }] de más a menos sitios (a igualdad, por nombre).
 * Una estación con dos redes suma en las dos.
 */
export function redesDeLista(lista) {
  const cuenta = new Map();
  for (const c of lista ?? []) for (const n of redesDeCargador(c)) cuenta.set(n, (cuenta.get(n) ?? 0) + 1);
  return [...cuenta].map(([nombre, sitios]) => ({ nombre, sitios })).sort((a, b) => b.sitios - a.sitios || a.nombre.localeCompare(b.nombre, "es"));
}

/** Redes de la estación en las que vale la tarjeta: las de `redes` (o todas, con «todas») menos las de `excluye` (p. ej. Tesla, que se paga en su propia app). */
export function redesDondeVale(tarjeta, c) {
  const excluye = Array.isArray(tarjeta?.excluye) ? tarjeta.excluye : [];
  const mias = redesDeCargador(c).filter((n) => !excluye.includes(n));
  if (tarjeta?.redes === "todas") return mias;
  return Array.isArray(tarjeta?.redes) ? mias.filter((n) => tarjeta.redes.includes(n)) : [];
}

/**
 * ¿Vale la tarjeta en la estación? `redes` de la tarjeta = «todas» o la lista de redes; `excluye` (opcional) = redes donde no vale aunque sea de itinerancia.
 * Una estación sin operador conocido solo vale para una tarjeta de «todas». Una red que no existe en los datos no casa con nada.
 */
export const tarjetaValeEn = (tarjeta, c) => (tarjeta?.redes === "todas" && !redesDeCargador(c).length) || redesDondeVale(tarjeta, c).length > 0;

/**
 * De una entrada de precios de tarjeta (`porDefecto` o `porRed[red]`) saca { tarifa, aprox } para una estación de `potenciaKw`, o null si no hay precio.
 * La entrada es un número, un precio horario (ver precios.js), null, o `{ tramos: [{ desdeKw, precio, aprox? }], aprox? }`: vale el tramo de mayor `desdeKw` que no pase de la potencia
 * (sin potencia conocida, el de menor `desdeKw`, siempre aproximado; por debajo del primero, ninguno). Es aproximado si lo dice el tramo, la entrada o `precios.aprox`.
 */
export function precioDeEntrada(entrada, potenciaKw, aproxTarjeta = false) {
  if (entrada === null || entrada === undefined) return null;
  if (!(typeof entrada === "object" && Array.isArray(entrada.tramos))) {
    const t = tarifaValida(entrada);
    return t === null ? null : { tarifa: t, aprox: aproxTarjeta };
  }
  const tramos = entrada.tramos.filter((t) => t && Number.isFinite(t.desdeKw) && tarifaValida(t.precio) !== null).sort((a, b) => b.desdeKw - a.desdeKw);
  if (!tramos.length) return null;
  const conocida = typeof potenciaKw === "number" && Number.isFinite(potenciaKw);
  const t = conocida ? tramos.find((x) => x.desdeKw <= potenciaKw) : tramos[tramos.length - 1];
  if (!t) return null;
  return { tarifa: t.precio, aprox: !conocida || (t.aprox ?? entrada.aprox ?? aproxTarjeta) === true };
}

/**
 * Precio de una tarjeta en una estación: { tarifa, aprox } (la tarifa tal cual: un número > 0 o un precio horario válido) o null si la tarjeta no vale ahí o no se conoce el precio:
 * el más barato de `porRed[red] ?? porDefecto` (con su tramo de potencia) entre las redes de la estación en las que vale la tarjeta.
 */
export function precioTarjetaEn(tarjeta, c) {
  if (!tarjetaValeEn(tarjeta, c)) return null;
  const precios = tarjeta.precios ?? {};
  const aproxTarjeta = precios.aprox === true;
  const kw = c?.potenciaKw;
  const redes = redesDondeVale(tarjeta, c);
  if (!redes.length) return precioDeEntrada(precios.porDefecto ?? null, kw, aproxTarjeta);
  let mejor = null;
  for (const n of redes) {
    const r = precioDeEntrada(precios.porRed?.[n] ?? precios.porDefecto ?? null, kw, aproxTarjeta);
    if (r !== null && (mejor === null || (precioMaximo(r.tarifa) ?? Infinity) < (precioMaximo(mejor.tarifa) ?? Infinity))) mejor = r;
  }
  return mejor;
}

/** La tarifa de una tarjeta en una estación (sin el aviso de aproximado), o null si no vale ahí o no se conoce el precio. Ver `precioTarjetaEn`. */
export const tarifaTarjeta = (tarjeta, c) => precioTarjetaEn(tarjeta, c)?.tarifa ?? null;

const EPS = 1e-9;
const CAPAS_EXTRA = 3; // capas (paradas) más allá de la primera con solución que se siguen mirando: cada parada de más cuesta MIN_POR_PARADA = 10 min, así que 3 más (30 min) ya no compensan
const PASO_CARGA = 0.25; // % de batería por paso al integrar el tiempo de carga

// ------------------------------------------------------------------------------------------------ geometría y candidatos

/** Distancia en línea recta (haversine), en km. */
export function distanciaKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Cargadores de al menos `potenciaMin` kW y de sitios con al menos `tomasMin` tomas a ≤ RADIO_CARGADOR_KM en línea recta del centro de algún tramo, sin mirar la forma de pago.
 * → [{ cargador, id, idx, km, distanciaKm, desvioKm }] ordenados por posición. `idx` = índice del tramo más cercano (la
 * batería en ese punto es el nodo `idx`), `km` = su `km0`, `desvioKm` = 2 × FACTOR_DESVIO × distancia en línea recta.
 */
export function cercanos(tramos, cargadores, potenciaMin = POTENCIA_MIN_KW, tomasMin = TOMAS_MIN_DEFECTO, indice = null) {
  // Plan 02: con el índice de la obtención (`indexarCercanos`: el filtro más abierto, 50 kW y 1 toma) solo se filtra; sale lo mismo y en el mismo orden
  if (indice) return indice.filter((c) => potenciaValida(c.cargador, potenciaMin) && tomasValida(c.cargador, tomasMin));
  const out = [];
  // Caja de la ruta con el radio de margen: descarta de un vistazo las estaciones lejanas (el censo trae miles)
  let latMin = Infinity; let latMax = -Infinity; let lonMin = Infinity; let lonMax = -Infinity;
  for (const t of tramos) { if (t.lat < latMin) latMin = t.lat; if (t.lat > latMax) latMax = t.lat; if (t.lon < lonMin) lonMin = t.lon; if (t.lon > lonMax) lonMax = t.lon; }
  const dLat = RADIO_CARGADOR_KM / 111;
  const dLon = dLat / Math.max(0.2, Math.cos((Math.max(Math.abs(latMin), Math.abs(latMax)) * Math.PI) / 180));
  for (const c of (cargadores ?? []).filter((x) => potenciaValida(x, potenciaMin) && tomasValida(x, tomasMin))) {
    if (c.lat < latMin - dLat || c.lat > latMax + dLat || c.lon < lonMin - dLon || c.lon > lonMax + dLon) continue;
    let idx = -1;
    let mejor = Infinity;
    for (let i = 0; i < tramos.length; i++) {
      const d = distanciaKm(c.lat, c.lon, tramos[i].lat, tramos[i].lon);
      if (d < mejor) { mejor = d; idx = i; }
    }
    if (idx >= 0 && mejor <= RADIO_CARGADOR_KM) {
      out.push({ cargador: c, id: c.id, idx, km: tramos[idx].km0, distanciaKm: mejor, desvioKm: 2 * FACTOR_DESVIO * mejor });
    }
  }
  // A igual posición, primero los de la lista revisada: a igualdad de tiempo y coste el planificador se queda con el primero que ve
  return out.sort((a, b) => a.idx - b.idx || revisado(a.cargador) - revisado(b.cargador) || a.id.localeCompare(b.id));
}

/**
 * Plan 02: los cercanos de una ruta con el filtro más abierto (50 kW, 1 toma), calculados UNA vez por obtención; `cercanos(..., indice)` y `planificar({ indice })`
 * filtran de él en lugar de recorrer todas las estaciones en cada plan. `indice` solo vale con los mismos `tramos` y `cargadores` con los que se hizo.
 */
export const indexarCercanos = (tramos, cargadores) => cercanos(tramos, cargadores, POTENCIA_MIN_KW, 1);

/** 0 = de la lista revisada, 1 = del censo oficial (sin revisar): desempata el orden de los candidatos. */
const revisado = (c) => (c?.sinRevisar ? 1 : 0);

/**
 * Tarifa de un cargador con una forma de pago, tal cual está en los datos: un número > 0, un precio horario válido (ver precios.js) o null si esa forma
 * de pago no vale ahí o no se conoce. «directo» (pago directo en el cargador, sin tarjeta Toyota; siempre es aproximado): el precio directo publicado
 * (`precios.directo`, solo si hay un dato real); si no, el de la app de Tesla en un Tesla, el de la app de Zunder en un Zunder y, en los demás, el de la
 * tarjeta Toyota Go de ese operador. «Tiene precio» = la tarifa no es null.
 */
export function tarifaDe(cargador, pago) {
  const k = claveTarifa(cargador, pago);
  return k === null ? null : tarifaValida(cargador.precios[k]);
}

/**
 * La clave de `precios` de la que sale el precio de un cargador con una forma de pago: la propia forma si tiene precio; con «directo», `directo` si hay un dato real y,
 * si no, la clave del fallback usado (`tesla_app` en un Tesla, `zunder_app` en un Zunder, `toyota_go` en los demás). null si no tiene precio. Es la regla de `tarifaDe`.
 */
export function claveTarifa(cargador, pago) {
  const p = cargador?.precios;
  if (pago !== "directo") return tarifaValida(p?.[pago]) !== null ? pago : null;
  if (tarifaValida(p?.directo) !== null) return "directo";
  if (cargador?.operador === "Tesla" && tarifaValida(p?.tesla_app) !== null) return "tesla_app";
  if (cargador?.operador === "Zunder" && tarifaValida(p?.zunder_app) !== null) return "zunder_app";
  return tarifaValida(p?.toyota_go) !== null ? "toyota_go" : null;
}

/**
 * ¿El precio de un cargador con esta forma de pago es variable? (el operador lo cambia cada día y solo se conoce aproximado: Zunder). Lo dice `preciosVariables` del cargador
 * (lista de claves de `precios`, p. ej. ["zunder_app"]) sobre la clave de la que sale el precio aplicado (`claveTarifa`): con el pago directo y el fallback a `zunder_app`
 * también es variable; las claves de la tarjeta Toyota no, aunque el sitio sea de Zunder.
 */
export function precioVariable(cargador, pago) {
  const k = claveTarifa(cargador, pago);
  return k !== null && Array.isArray(cargador?.preciosVariables) && cargador.preciosVariables.includes(k);
}

/**
 * Precio de un cargador con una forma de pago en el instante `ms` (hora de Madrid; `festivos` = lista o Set de «AAAA-MM-DD»): { precio, franja, rango } o null si no tiene.
 * `precio` = €/kWh con IVA; `franja` = el tramo horario aplicado («de 14 a 18 h», «fin de semana o festivo»; null con un precio de un solo número o sin instante);
 * `rango` = { min, max } si el precio depende de la hora (null si es un número). Sin instante, un precio horario vale su tramo más caro.
 */
export function precioInfo(cargador, pago, ms = null, festivos = null) {
  const t = tarifaDe(cargador, pago);
  const r = resolverPrecio(t, ms, festivos);
  return r && { ...r, rango: rangoPrecio(t) };
}

/** Precio (€/kWh con IVA) de un cargador con una forma de pago en el instante `ms`, o null si esa forma no vale ahí o no se conoce. Sin instante, el más caro. */
export const precioDe = (cargador, pago, ms = null, festivos = null) => precioInfo(cargador, pago, ms, festivos)?.precio ?? null;

/**
 * Precio que paga el usuario en un candidato en el instante `ms` (Plan 03): { precio, franja, rango, aprox, variable, tarjeta: { id, nombre } | null, precioSinTarjeta } o null si no hay precio.
 * `cand.tarjetas` = las tarjetas del usuario que valen en la estación ([{ id, nombre, tarifa, aprox }]; `tarifa` null = vale pero no se conoce su precio; `aprox` = su precio es un «desde» o no es el de la potencia de la estación). Con precio de tarjeta, gana la más barata de las que valen
 * (exacto salvo que la tarjeta lo marque aproximado); si no, el precio de siempre (`precioInfo` con `pago`), aproximado como hasta ahora, y `tarjeta` es la primera que vale (o null). `precioSinTarjeta` = el de siempre.
 */
export function infoPrecio(cand, pago, ms = null, festivos = null) {
  let mejor = null;
  for (const t of cand.tarjetas ?? []) {
    const r = t.tarifa === null ? null : resolverPrecio(t.tarifa, ms, festivos);
    if (r && (mejor === null || r.precio < mejor.r.precio)) mejor = { t, r };
  }
  const directo = precioInfo(cand.cargador, pago, ms, festivos);
  if (mejor) return { precio: mejor.r.precio, franja: mejor.r.franja, rango: rangoPrecio(mejor.t.tarifa), aprox: mejor.t.aprox === true, variable: false, tarjeta: { id: mejor.t.id, nombre: mejor.t.nombre }, precioDeTarjeta: true, precioSinTarjeta: directo?.precio ?? null };
  if (!directo) return null;
  const variable = precioVariable(cand.cargador, pago);
  const primera = cand.tarjetas?.[0] ?? null;
  return {
    precio: directo.precio, franja: directo.franja, rango: directo.rango, aprox: pago === "directo" || cand.cargador.sinRevisar === true || variable, variable,
    // `precioDeTarjeta` false: vale una tarjeta pero no se conoce su precio, y el que sale es el directo del operador (no el de la tarjeta)
    tarjeta: primera && { id: primera.id, nombre: primera.nombre }, precioDeTarjeta: false, precioSinTarjeta: directo.precio,
  };
}

/**
 * Candidatos de un trayecto (`{ tramos }`) para una forma de pago: los cercanos (de al menos `potenciaMin` kW y `tomasMin` tomas) con precio para ella. Añade `precio`.
 * `reloj` (opcional) = { salidaMs, tNodo, festivos }: con él, el precio es el de la hora a la que se pasa por el punto (salida + `tNodo[idx]` segundos, sin contar paradas); sin él, el más caro.
 */
export function candidatos(trayecto, cargadores, pago, potenciaMin = POTENCIA_MIN_KW, reloj = {}, tomasMin = TOMAS_MIN_DEFECTO) {
  return cercanos(trayecto.tramos, cargadores, potenciaMin, tomasMin)
    .map((c) => ({ ...c, precio: precioDe(c.cargador, pago, msDePaso(reloj.salidaMs, reloj.tNodo, c.idx), reloj.festivos) }))
    .filter((c) => c.precio !== null);
}

/** Hora (ms) a la que se pasa por el nodo `idx` sin contar paradas: salida + `tNodo[idx]` segundos; null si falta el reloj. */
const msDePaso = (salidaMs, tNodo, idx) => (Number.isFinite(salidaMs) && Number.isFinite(tNodo?.[idx]) ? salidaMs + Math.round(tNodo[idx] * 1000) : null);

// ------------------------------------------------------------------------------------------------ batería y carga

/**
 * % de batería en cada nodo (n + 1 valores) sin paradas, reconstruido de la energía neta `e` (kWh por tramo) con el mismo
 * recorte a la batería llena que `simular`. Con las `e` de un escenario da exactamente su `socNodo`.
 */
export function socNodos(e, bateria, soc0) {
  let kwh = (soc0 / 100) * bateria;
  const out = [soc0];
  for (const x of e) {
    kwh = Math.min(bateria, kwh - x);
    out.push((kwh / bateria) * 100);
  }
  return out;
}

/** Puntos de la curva ordenados: acepta el JSON de datos/curva_carga.json ({ puntos }) o la lista [[%, kW]...]. */
export function puntosCurva(curva) {
  const p = Array.isArray(curva) ? curva : curva?.puntos;
  if (!Array.isArray(p) || p.length < 2) throw new Error("La curva de carga no es válida.");
  return p.map(([x, y]) => [x, y]).sort((a, b) => a[0] - b[0]);
}
/** Tablas del tiempo acumulado de carga (`tablaG` de `preparar`), por curva, batería y potencia del cargador: no cambian, así que no se rehacen en cada contexto. */
const TABLAS_G = new Map();
// La curva ordenada de cada objeto de curva (la planificación llama a `minutosCarga` cientos de miles de veces con la misma)
const PUNTOS_CURVA = new WeakMap();
const puntosDe = (curva) => {
  if (curva === null || typeof curva !== "object") return puntosCurva(curva);
  let p = PUNTOS_CURVA.get(curva);
  if (!p) { p = puntosCurva(curva); PUNTOS_CURVA.set(curva, p); }
  return p;
};

/** kW que entrega el cargador con la batería al `pct` %: la curva interpolada, con tope en la potencia del cargador (null = sin tope). */
export function potenciaCarga(puntos, potenciaKw, pct) {
  const x = Math.min(Math.max(pct, puntos[0][0]), puntos[puntos.length - 1][0]);
  let k = 1;
  while (k < puntos.length - 1 && puntos[k][0] < x) k++;
  const [x0, y0] = puntos[k - 1];
  const [x1, y1] = puntos[k];
  const kw = x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  return potenciaKw == null ? kw : Math.min(kw, potenciaKw);
}

/**
 * Minutos para cargar de `desde` % a `hasta` %: integral de (Δ% × batería útil / 100) / (EFICIENCIA_CARGA × P(%)) en pasos
 * de 0,25 %, con P el kW que entrega el cargador en ese % (curva con tope en el cargador).
 */
export function minutosCarga({ curva, bateria, potenciaKw = null, desde, hasta }) {
  if (!(hasta > desde)) return 0;
  const puntos = puntosDe(curva);
  const pasos = Math.max(1, Math.ceil((hasta - desde) / PASO_CARGA - 1e-9));
  const dp = (hasta - desde) / pasos;
  let horas = 0;
  for (let k = 0; k < pasos; k++) {
    const kw = potenciaCarga(puntos, potenciaKw, desde + (k + 0.5) * dp);
    if (!(kw > 0)) throw new Error("La curva de carga tiene una potencia que no es positiva.");
    horas += ((dp * bateria) / 100) / (EFICIENCIA_CARGA * kw);
  }
  return horas * 60;
}

const centimos = (x) => Math.round(x * 100 + 1e-9) / 100;

// ------------------------------------------------------------------------------------------------ contexto de un trayecto

/**
 * Prepara un trayecto: la energía por tramo, los candidatos y las funciones de arista (tramo entre dos puntos de parada).
 * Nodos del grafo: 0 = salida, 1..m = candidatos (por posición), m + 1 = destino.
 */
function preparar({ tramos, escenario, adverso: advArg, soc0: soc0Arg, cargadores, curva, pago, minimo = 0, P, cargaDestino, potenciaMin = POTENCIA_MIN_KW, tomasMin = TOMAS_MIN_DEFECTO, prioridad = PRIORIDAD_DEFECTO, redes: redesArg = null, tarjetas: tarjetasArg = null, modoTarjetas = MODO_TARJETAS_DEFECTO, festivos = null, margen = MARGEN_DEFECTO, fijadas, objetivoLlegada = null, indice = null, compartido = null }, { destino = false } = {}) {
  // Plan 02. `margen` (10, 15 o 20; 10 si no se da): la batería no baja de él en ningún punto, también al llegar a la carga en el destino.
  const MG = margen;
  // Plan 03. `prioridad`: «tiempo» | «paradas». `redes`: solo estaciones de alguna de esas redes (vacío = todas). `tarjetas`: las tarjetas del usuario (objetos de datos/tarjetas.json); con `modoTarjetas` «solo» solo valen las
  // estaciones donde vale alguna; con «flexible» cada parada sin tarjeta cuenta PENALIZACION_TARJETA_MIN min más AL ELEGIR entre planes (el tiempo que se muestra es siempre el real).
  if (!PRIORIDADES.includes(prioridad)) throw new Error(`Prioridad: «${prioridad}» no es ninguna de las opciones (${PRIORIDADES.join(", ")}).`);
  if (!MODOS_TARJETAS.includes(modoTarjetas)) throw new Error(`Tarjetas: «${modoTarjetas}» no es ninguno de los modos (${MODOS_TARJETAS.join(", ")}).`);
  const redes = redesArg?.length ? redesArg : null;
  const tarjetas = Array.isArray(tarjetasArg) ? tarjetasArg : [];
  const soloTarjetas = tarjetas.length > 0 && modoTarjetas === "solo";
  const penalizar = tarjetas.length > 0 && !soloTarjetas;
  const conTarjetas = (c) => tarjetas.filter((t) => tarjetaValeEn(t, c)).map((t) => { const p = precioTarjetaEn(t, c); return { id: t.id, nombre: t.nombre, tarifa: p?.tarifa ?? null, aprox: p?.aprox === true }; });
  const admite = (x) => enRedes(x.cargador, redes) && (!soloTarjetas || x.tarjetas.length > 0);
  let soc0 = soc0Arg;
  // `escenario`: el Resultado de `simular` con el que se planifica (la página pasa el central, el tiempo previsto: usuario,
  // 28-nov); `adverso` se acepta por compatibilidad (pruebas y llamadas antiguas).
  const adverso = escenario ?? advArg;
  if (!tramos?.length || !adverso?.filas?.length) throw new Error("Faltan los tramos del trayecto.");
  const bat = P.bateria_util;
  // Lo que no cambia entre contextos del mismo trayecto (`compartido`, que da `calculo.js` solo dentro de «Cambiar»: mismo escenario, mismos cargadores y mismos ajustes; solo difieren las paradas a mano, la llegada pedida y la batería de salida):
  // candidatos, tablas del tramo y tramos entre candidatos. Si el escenario o los cargadores no son los mismos, no se comparte nada.
  const base = (() => {
    if (!compartido) return {};
    const k = destino && cargaDestino ? `d|${cargaDestino.lat}|${cargaDestino.lon}` : "n";
    let b = compartido.get(k);
    const huella = `${potenciaMin}|${tomasMin}|${margen}|${bat}|${minimo}|${pago}|${modoTarjetas}|${(redesArg ?? []).join(",")}|${(tarjetasArg ?? []).map((t) => t.id).join(",")}`;
    if (!b || b.adverso !== adverso || b.cargadores !== cargadores || b.curva !== curva || b.indice !== indice || b.huella !== huella) { b = { adverso, cargadores, curva, indice, huella }; compartido.set(k, b); }
    return b;
  })();
  const e = (base.e ??= adverso.filas.map((f) => f.e));
  const n = e.length;
  const kmTotal = adverso.km;
  const kwhKm = Math.max(0, adverso.kwh / kmTotal); // consumo medio del trayecto en el escenario del plan (kWh/km)
  // Reloj (solo con la hora de salida y los tiempos acumulados del escenario; si falta cualquiera, todo el reloj queda en null)
  const salidaMs = Number.isFinite(adverso.salidaMs) && Array.isArray(adverso.tNodo) && adverso.tNodo.length === n + 1 ? adverso.salidaMs : null;
  // Precio de los candidatos para ELEGIR (solo desempata): el de la hora a la que se pasa por su punto, sin contar las paradas (aproximado a propósito);
  // el que se cobra y se muestra es el de la hora real de llegada, en `evaluar`. Sin reloj, el más caro.
  const msPaso = (idx) => (salidaMs === null ? null : msDePaso(salidaMs, adverso.tNodo, idx));
  if (!base.cands) {
    base.todos = cercanos(tramos, cargadores, potenciaMin, tomasMin, indice)
      .map((c) => (tarjetas.length ? { ...c, tarjetas: conTarjetas(c.cargador) } : { ...c, tarjetas: [] }))
      .filter(admite);
    base.deRuta = base.todos.map((c) => ({ ...c, precio: infoPrecio(c, pago, msPaso(c.idx), festivos)?.precio ?? null })).filter((c) => c.precio !== null);
    // Carga en el destino (solo la vuelta): cargadores a ≤ RADIO_CARGA_DESTINO_KM del origen de este trayecto, con precio para el pago.
    // Van los primeros (nodos 1..k), con posición 0 y clave `destino:<id>`: así una misma estación puede ser también parada de ruta.
    base.deDestino = destino && cargaDestino
      ? (cargadores ?? [])
        .map((c) => ({ c, d: distanciaKm(c.lat, c.lon, cargaDestino.lat, cargaDestino.lon) }))
        .filter((x) => x.d <= RADIO_CARGA_DESTINO_KM && potenciaValida(x.c, potenciaMin) && tomasValida(x.c, tomasMin))
        .map((x) => ({ ...x, cargador: x.c, tarjetas: tarjetas.length ? conTarjetas(x.c) : [] }))
        .filter(admite)
        .map((x) => ({ ...x, precio: infoPrecio(x, pago, msPaso(0), festivos)?.precio ?? null }))
        .filter((x) => x.precio !== null)
        .sort((x, y) => x.d - y.d || revisado(x.c) - revisado(y.c) || x.c.id.localeCompare(y.c.id))
        .map(({ c, d, precio, tarjetas: tj }) => ({ cargador: c, id: `destino:${c.id}`, idx: 0, km: 0, distanciaKm: d, desvioKm: 2 * FACTOR_DESVIO * d, precio, enDestino: true, tarjetas: tj }))
      : [];
    base.cands = [...base.deDestino, ...base.deRuta];
  }
  const { todos, deRuta, deDestino, cands } = base;
  const m = cands.length;
  const modoDestino = destino && cargaDestino != null;
  const esDestino = (a) => a >= 1 && a <= m && cands[a - 1].enDestino === true;
  const DEST = m + 1;
  const W = m + 2;
  const mitadKwh = (a) => (cands[a - 1].desvioKm / 2) * kwhKm; // energía de media vuelta de desvío
  const idxDe = (a) => (a === 0 ? 0 : a === DEST ? n : cands[a - 1].idx);

  // Sumas acumuladas de la energía por tramo y sus máximos y mínimos por rangos (tablas dispersas): con ellas el mínimo y el final de un tramo entre dos puntos salen sin recorrerlo
  // nodo a nodo mientras la batería no llegue al tope del 100 % (el recorte de `simular`); si llega, se recorre como siempre. Con centenares de candidatos hay cientos de miles de tramos.
  const { cum, tmax, tmin } = (base.tablas ??= (() => {
    const cum = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) cum[k + 1] = cum[k] + e[k];
    const niveles = Math.max(1, Math.floor(Math.log2(n)) + 1);
    const tmax = [cum];
    const tmin = [cum];
    for (let L = 1; L < niveles; L++) {
      const largo = n + 1 - (1 << L) + 1;
      if (largo <= 0) break;
      const mx = new Float64Array(largo);
      const mn = new Float64Array(largo);
      for (let k = 0; k < largo; k++) { mx[k] = Math.max(tmax[L - 1][k], tmax[L - 1][k + (1 << (L - 1))]); mn[k] = Math.min(tmin[L - 1][k], tmin[L - 1][k + (1 << (L - 1))]); }
      tmax.push(mx);
      tmin.push(mn);
    }
    return { cum, tmax, tmin };
  })());
  const rango = (l, r, tabla, f) => { const L = 31 - Math.clz32(r - l + 1); return f(tabla[L][l], tabla[L][r - (1 << L) + 1]); };

  // simula del nodo i al j desde `kwh0` (ya con el desvío de ida descontado) y descuenta `post` kWh al final
  function simTramo(i, j, kwh0, post) {
    if (j > i) {
      const base = cum[i];
      // sin recorte a 100 % en ningún nodo (kwh0 − D[t] ≤ bat siempre): el mínimo y el final salen de las sumas acumuladas
      if (rango(i + 1, j, tmin, Math.min) - base >= kwh0 - bat) {
        const bajada = Math.max(0, rango(i + 1, j, tmax, Math.max) - base);
        const fin = ((kwh0 - (cum[j] - base) - post) / bat) * 100;
        return { min: Math.min(((kwh0 - bajada) / bat) * 100, fin), fin };
      }
    }
    let kwh = kwh0;
    let min = (kwh / bat) * 100;
    for (let k = i; k < j; k++) {
      kwh = Math.min(bat, kwh - e[k]);
      const s = (kwh / bat) * 100;
      if (s < min) min = s;
    }
    const fin = ((kwh - post) / bat) * 100;
    return { min: Math.min(min, fin), fin };
  }
  const cumple = (r, req) => r.min >= MG - EPS && r.fin >= req - EPS;

  // % con el que hay que salir del nodo `a` (tras la media vuelta de desvío) para llegar al `b` cumpliendo las reglas; null si ni con 100 %
  function salidaNecesaria(a, b, req) {
    const i = idxDe(a);
    const j = idxDe(b);
    const pre = a >= 1 ? mitadKwh(a) : 0;
    const post = b <= m ? mitadKwh(b) : 0;
    const c = j > i ? cum[j] - cum[i] : 0;
    const maxC = j > i ? Math.max(0, rango(i + 1, j, tmax, Math.max) - cum[i]) : 0;
    // sin recorte a 100 %: s ≥ 10 + (pre + maxC), s ≥ req + (pre + post + c); el recorte solo puede empeorarlo
    const s0 = Math.max(MG + ((pre + maxC) / bat) * 100, req + ((pre + post + c) / bat) * 100);
    const prueba = (s) => simTramo(i, j, (s / 100) * bat - pre, post);
    if (s0 > 100 + EPS) return null;
    if (cumple(prueba(s0), req)) return s0;
    if (!cumple(prueba(100), req)) return null;
    let lo = s0;
    let hi = 100;
    for (let it = 0; it < 60; it++) {
      const mid = (lo + hi) / 2;
      if (cumple(prueba(mid), req)) hi = mid; else lo = mid;
    }
    return hi;
  }

  // Paradas a mano (Plan 02): un CONJUNTO fijado. Cada una que sea candidata de este contexto es obligatoria; las demás se ignoran aquí (las descarta `planificar`).
  // Planificar «por tramos obligados» = prohibir las aristas que saltan por encima de una obligada (a < f < b, nodos por orden de ruta) y las paradas que ocupan
  // el mismo punto de la ruta que una obligada (no pueden ir las dos).
  const obligadas = [];
  for (const id of fijadas ?? []) {
    const k = cands.findIndex((c) => c.id === id) + 1;
    if (k > 0 && !obligadas.includes(k)) obligadas.push(k);
  }
  obligadas.sort((x, y) => x - y);
  const excluidos = new Set();
  for (const f of obligadas) {
    if (cands[f - 1].enDestino) continue;
    for (let x = 1; x <= m; x++) if (x !== f && !cands[x - 1].enDestino && cands[x - 1].idx === cands[f - 1].idx) excluidos.add(x);
  }
  const saltaObligada = (a, b) => obligadas.some((f) => a < f && f < b);

  const aristas = new Map();
  /**
   * El tramo de a (≥ 1) a b sin las paradas a mano: { out (% con el que se sale de a), arr (% al llegar a b, tras media vuelta de desvío) } o null si no cabe. No depende de la batería de salida ni de las
   * paradas a mano, solo (al destino) de lo que se pide al llegar: se comparte entre los contextos de `base` (la mayoría de los tramos de cada contexto de «Cambiar» ya estaban calculados en otro).
   */
  function cruda(a, b) {
    if (b <= m && cands[b - 1].enDestino) return null; // carga en el destino: solo como primera parada
    if (b <= m && !esDestino(a) && cands[a - 1].idx >= cands[b - 1].idx) return null; // posiciones estrictamente crecientes
    // Al destino se llega con el mínimo del usuario, el margen y, si la ida ha de dejar a la vuelta con más batería (decisión A), con `objetivoLlegada`
    const req = b === DEST ? Math.max(minimo, MG, objetivoLlegada ?? 0) : MG;
    const memoria = b === DEST ? (base.crudasDest ??= new Map()) : (base.crudas ??= new Map());
    const clave = b === DEST ? `${req}|${a}` : a * W + b;
    let r = memoria.get(clave);
    if (r === undefined) {
      const i = idxDe(a);
      const j = idxDe(b);
      const post = b <= m ? mitadKwh(b) : 0;
      const s = salidaNecesaria(a, b, req);
      r = s === null ? null : { out: s, arr: simTramo(i, j, (s / 100) * bat - mitadKwh(a), post).fin };
      memoria.set(clave, r);
    }
    return r;
  }
  /** Tramo de a a b: { out (% con el que se sale de a), arr (% al llegar a b, tras media vuelta de desvío) } o null si no cabe. */
  function aristaBruta(a, b) {
    if (a >= b) return null;
    if (obligadas.length && (saltaObligada(a, b) || excluidos.has(a) || excluidos.has(b))) return null;
    if (b <= m && cands[b - 1].enDestino) {
      // Carga en el destino: solo como primera parada.
      if (a !== 0) return null;
      const arr = soc0 - (mitadKwh(b) / bat) * 100;
      // Se llega con el margen, como en cualquier otro punto (decisión A, 16-dic-2026)
      return arr >= MG - EPS ? { out: soc0, arr } : null;
    }
    if (a === 0 && modoDestino) return null; // en este modo todo plan empieza por una carga en el destino
    if (a >= 1) return cruda(a, b);
    const req = b === DEST ? Math.max(minimo, MG, objetivoLlegada ?? 0) : MG;
    const r = simTramo(idxDe(a), idxDe(b), (soc0 / 100) * bat, b <= m ? mitadKwh(b) : 0);
    return cumple(r, req) ? { out: soc0, arr: r.fin } : null;
  }
  // Los tramos que salen de cada parada b hacia otra parada c (c ≤ m) y su salida, sin paradas a mano ni tope: una vez por `base`
  const salidasCrudas = () => base.salidas ??= (() => {
    const t = [];
    for (let b = 1; b <= m; b++) {
      const lista = [];
      for (let c = b + 1; c <= m; c++) { const r = cruda(b, c); if (r) lista.push([c, r]); }
      t[b] = lista;
    }
    return t;
  })();
  const cacheSalidas = new Map();
  /** Los tramos que salen de cada parada b (b = 1..m) hacia c > b, hasta el destino, con el tope de carga: [[c, tramo]], por c creciente. */
  const salidasDe = (tope) => {
    let t = cacheSalidas.get(tope);
    if (t) return t;
    const crudas = salidasCrudas();
    t = [];
    for (let b = 1; b <= m; b++) {
      const lista = [];
      if (!obligadas.length || !(excluidos.has(b))) {
        for (const par of crudas[b]) {
          const r = par[1];
          if (r.out > tope + EPS) continue;
          if (obligadas.length && (saltaObligada(b, par[0]) || excluidos.has(par[0]))) continue;
          lista.push(par);
        }
      }
      const d = arista(b, DEST, tope);
      if (d) lista.push([DEST, d]);
      t[b] = lista;
    }
    cacheSalidas.set(tope, t);
    return t;
  };
  function arista(a, b, tope) {
    const k = a * W + b;
    if (!aristas.has(k)) aristas.set(k, aristaBruta(a, b));
    const r = aristas.get(k);
    return r && (a === 0 || r.out <= tope + EPS) ? r : null;
  }
  // Solo las aristas que salen de la salida (nodo 0) dependen de la batería con la que se sale: cambiarla no invalida las demás
  const cachePlanes = new Map(); // los planes de cada (tope, penalización): dependen de la batería de salida, así que `fijarSoc0` la vacía
  const fijarSoc0 = (x) => {
    soc0 = x;
    cachePlanes.clear();
    for (const k of [...aristas.keys()]) if (Math.floor(k / W) === 0) aristas.delete(k);
  };

  // Minutos de carga por (parada, desde, hasta). Claves numéricas anidadas: con centenares de candidatos la búsqueda pide millones de combinaciones
  const cargas = [];
  const minutosDe = (b, desde, hasta) => {
    const porB = (cargas[b] ??= new Map());
    let porDesde = porB.get(desde);
    if (porDesde === undefined) porB.set(desde, (porDesde = new Map()));
    let v = porDesde.get(hasta);
    if (v === undefined) {
      v = minutosCarga({ curva, bateria: bat, potenciaKw: cands[b - 1].cargador.potenciaKw ?? null, desde, hasta });
      porDesde.set(hasta, v);
    }
    return v;
  };
  const desvioMin = (b) => (cands[b - 1].desvioKm / V_DESVIO_KMH) * 60;
  // Para ELEGIR entre planes, el tiempo de carga sale de una tabla del tiempo acumulado de 0 a x % (una por potencia de cargador, cada 0,05 %) con interpolación lineal: la búsqueda
  // lo pide centenares de miles de veces con valores distintos y la integral de `minutosCarga` (pasos de 0,25 %) tardaría segundos. Lo que se muestra y se cobra (`evaluar`) sigue
  // saliendo de `minutosCarga`, la integral de siempre; las dos difieren en milésimas de minuto.
  const puntosC = puntosDe(curva);
  const huellaCurva = `${bat}|${puntosC.join(";")}|`; // las tablas se comparten entre contextos (una consulta de «Cambiar» prepara centenares) con la misma curva y batería
  const PASO_TABLA = 0.05;
  const tablaG = (potenciaKw) => {
    const clave = huellaCurva + (potenciaKw ?? -1);
    let g = TABLAS_G.get(clave);
    if (!g) {
      const N = Math.round(100 / PASO_TABLA);
      g = new Float64Array(N + 1);
      for (let k = 0; k < N; k++) {
        const kw = potenciaCarga(puntosC, potenciaKw, (k + 0.5) * PASO_TABLA);
        g[k + 1] = g[k] + (((PASO_TABLA * bat) / 100) / (EFICIENCIA_CARGA * (kw > 0 ? kw : 1e-9))) * 60;
      }
      if (TABLAS_G.size > 256) TABLAS_G.clear();
      TABLAS_G.set(clave, g);
    }
    return g;
  };
  const enTabla = (g, x) => { const t = Math.min(100, Math.max(0, x)) / PASO_TABLA; const k = Math.min(g.length - 2, t | 0); return g[k] + (g[k + 1] - g[k]) * (t - k); };
  const minutosAprox = (b, desde, hasta) => (hasta > desde ? (() => { const g = tablaG(cands[b - 1].cargador.potenciaKw ?? null); return enTabla(g, hasta) - enTabla(g, desde); })() : 0);
  /** Minutos que cuesta la parada b llegando con `arr` % y saliendo con `out` %: cargar + desvío + gestión. */
  // A igualdad de minutos gana lo más barato: se suma el precio con un peso (1 € = 0,000001 min) que solo desempata
  const eurosParada = (b, arr, out) => (((out - arr) * bat) / 100 / EFICIENCIA_CARGA) * cands[b - 1].precio;
  const minutosParada = (b, arr, out) => minutosAprox(b, arr, out) + desvioMin(b) + MIN_POR_PARADA;
  // Plan 03: con `penalizarTarjetas` (modo flexible con tarjetas), la parada donde no vale ninguna tarjeta cuesta PENALIZACION_TARJETA_MIN min más al elegir
  const costeParada = (b, arr, out, penalizarTarjetas = false) => minutosParada(b, arr, out) + (penalizarTarjetas && !cands[b - 1].tarjetas.length ? PENALIZACION_TARJETA_MIN : 0) + 1e-6 * eurosParada(b, arr, out);
  // Lo mismo que `costeParada`, separado para la búsqueda por capas: coste = (G_b(out) − G_b(arr)) + fijo + 1e-6 · k · (out − arr), con G_b la tabla de minutos de carga de la parada b,
  // `fijo` el desvío, la gestión y (con `penalizarTarjetas`) la penalización, y k los euros por punto de batería. Así la búsqueda calcula cada término una vez por (parada, llegada) y por (parada, salida), no por trío.
  const coefsDe = (base.coefs ??= [[], []]);
  const coefParada = (b, penalizarTarjetas = false) => (coefsDe[penalizarTarjetas ? 1 : 0][b] ??= {
    g: tablaG(cands[b - 1].cargador.potenciaKw ?? null),
    fijo: desvioMin(b) + MIN_POR_PARADA + (penalizarTarjetas && !cands[b - 1].tarjetas.length ? PENALIZACION_TARJETA_MIN : 0),
    k: (bat / 100 / EFICIENCIA_CARGA) * cands[b - 1].precio,
  });

  return {
    e, bat, n, m, W, DEST, cands, todos, deRuta, deDestino, kwhKm, kmTotal, minimo, get soc0() { return soc0; }, fijarSoc0, margen: MG, obligadas, pago, prioridad, penalizar, cachePlanes, almacen: (base.almacen ??= new Map()), arista, salidasDe, minutosDe, desvioMin, costeParada, coefParada, enTabla,
    mitadPct: (b) => (mitadKwh(b) / bat) * 100, mitadKwh, simTramo, idxDe,
    minutosConducir: adverso.tCondH * 60,
    salidaMs, tNodo: adverso.tNodo, festivos,
  };
}

// ------------------------------------------------------------------------------------------------ plan

function planVacio(ctx, sinPlan) {
  return {
    paradas: [], llegadaPct: null, minutosConducir: ctx.minutosConducir, minutosCargar: 0, minutosDesvio: 0, minutosGestion: 0,
    minutosTotal: ctx.minutosConducir, euros: 0, topeUsado: null, sinPlan, salidaPct: ctx.soc0, kmTotal: ctx.kmTotal,
    salidaMs: ctx.salidaMs, llegadaMs: null,
  };
}

/** Plan de una secuencia de candidatos (índices de ctx.cands, 1..m) con un tope de carga, o null si no cumple las reglas. */
function evaluar(ctx, seq, tope) {
  const nodos = [0, ...seq, ctx.DEST];
  const paradas = [];
  let minutosCargar = 0;
  let minutosDesvio = 0;
  let euros = 0;
  let llegadaPct = null;
  const reloj = ctx.salidaMs !== null;
  const aMs = (min) => Math.round(min * 60000);
  let minutosPrevios = 0; // desvío + carga + gestión de las paradas ya hechas: lo que ha corrido el reloj además de conducir
  for (let t = 1; t < nodos.length; t++) {
    const entra = ctx.arista(nodos[t - 1], nodos[t], tope);
    if (!entra) return null;
    if (t === nodos.length - 1) { llegadaPct = entra.arr; break; }
    const b = nodos[t];
    const sale = ctx.arista(b, nodos[t + 1], tope);
    if (!sale) return null;
    if (sale.out <= entra.arr + EPS) return null; // parada sin nada que cargar: sobra
    const c = ctx.cands[b - 1];
    const kwhBateria = ((sale.out - entra.arr) * ctx.bat) / 100;
    const kwhFacturados = kwhBateria / EFICIENCIA_CARGA;
    const minCarga = ctx.minutosDe(b, entra.arr, sale.out);
    const minDesvio = ctx.desvioMin(b);
    // Hora de llegada al cargador: salida + conducir hasta su nodo (`tNodo`, a la velocidad elegida) + lo de las paradas anteriores
    // + la mitad del desvío de esta (la que va antes de enchufar); sale tras cargar y la gestión (la otra mitad va ya de vuelta a la ruta)
    const llegadaMs = reloj ? ctx.salidaMs + aMs(ctx.tNodo[c.idx] / 60 + minutosPrevios + minDesvio / 2) : null;
    const salidaMs = reloj ? llegadaMs + aMs(minCarga + MIN_POR_PARADA) : null;
    minutosPrevios += minDesvio + minCarga + MIN_POR_PARADA;
    // El precio que se cobra es el de la hora real de llegada (una carga que cruza de franja conserva el de la hora en que empieza); sin reloj, el más caro
    const info = infoPrecio(c, ctx.pago, llegadaMs, ctx.festivos);
    const precio = info?.precio ?? c.precio;
    const variable = info?.variable ?? false;
    const aprox = info?.aprox ?? true;
    const e = centimos(kwhFacturados * precio);
    minutosCargar += minCarga;
    minutosDesvio += minDesvio;
    euros += e;
    paradas.push({
      cargador: c.cargador, id: c.id, enDestino: c.enDestino === true, nodo: c.idx, km: c.km, desvioKm: c.desvioKm, distanciaKm: c.distanciaKm, precio,
      precioFranja: info?.franja ?? null, precioRango: info?.rango ?? null,
      precioAprox: aprox, precioVariable: variable,
      // Plan 03: con qué se paga y a qué precio. `tarjeta` = id de la tarjeta del usuario que vale ahí (null si no vale ninguna); `aprox` si el precio no es el de la tarjeta (valga o no alguna)
      conTarjeta: c.tarjetas.length > 0, precioSinTarjeta: info?.precioSinTarjeta ?? null,
      pago: { tarjeta: info?.tarjeta?.id ?? null, nombre: info?.tarjeta?.nombre ?? null, precioKwh: precio, aprox, precioDeTarjeta: info?.precioDeTarjeta === true },
      llegaPct: entra.arr, salePct: sale.out, sobre80: sale.out > TOPE_CARGA + EPS,
      // Plan 02: el % POR LA RUTA justo antes de desviarse al cargador y justo después de volver a ella (llegaPct y salePct llevan ya la media vuelta del desvío)
      antesPct: entra.arr + ctx.mitadPct(b), despuesPct: sale.out - ctx.mitadPct(b),
      kwhBateria, kwhFacturados, minutosCarga: minCarga, minutosDesvio: minDesvio, euros: e,
      llegadaMs, salidaMs,
    });
  }
  const minutosGestion = MIN_POR_PARADA * paradas.length;
  const minutosTotal = ctx.minutosConducir + minutosDesvio + minutosCargar + minutosGestion;
  return {
    paradas, llegadaPct, minutosConducir: ctx.minutosConducir, minutosCargar, minutosDesvio, minutosGestion,
    minutosTotal,
    euros: centimos(euros), topeUsado: tope, salidaPct: ctx.soc0, kmTotal: ctx.kmTotal, cargaDestino: paradas[0]?.enDestino === true,
    salidaMs: ctx.salidaMs, llegadaMs: reloj ? ctx.salidaMs + aMs(minutosTotal) : null,
  };
}

/**
 * Los mejores planes de cada número de paradas con un tope de carga (criterio del usuario, 28-nov; Plan 03): programación dinámica por capas. La capa k tiene el mejor tiempo con k paradas, para cada
 * estado (parada anterior, parada siguiente) y para cada número c de paradas del censo (así el desempate de la lista revisada se aplica de verdad, no solo a igualdad exacta). Una etiqueta (c, t) se tira
 * si otra del mismo estado tiene menos o las mismas paradas del censo y no más tiempo. Cada capa aporta, por cada c, su mejor plan completo. «Lo justo» en cada parada no cambia: el tiempo solo decide
 * QUÉ paradas. Con `penalizar` (modo flexible con tarjetas), la parada sin tarjeta cuenta PENALIZACION_TARJETA_MIN min más. → [{ plan (ya evaluado), censo }]; `elegirUno` escoge entre ellos según la prioridad.
 */
function planesDe(ctx, tope, penalizar) {
  const clave = `${tope}|${penalizar}`;
  const hecho = ctx.cachePlanes.get(clave);
  if (hecho) return hecho;
  const planes = calcularPlanes(ctx, tope, penalizar);
  ctx.cachePlanes.set(clave, planes);
  return planes;
}

/**
 * La parte de la búsqueda por capas que NO depende de lo que se pide al llegar al destino (`objetivoLlegada`): los tramos entre paradas (y los que salen del origen) como vectores, y las capas de costes hasta cada parada.
 * Los estados son tramos (a → b): la parada anterior a y la siguiente b. Cada tramo que existe tiene un número («celda»); los de la parada a ocupan [desde[a], desde[a] + largo[a]), por b creciente (la salida, a = 0, y las
 * paradas 1..m); `entran[b]` son las celdas que llegan a b, por a creciente. Así los costes de cada capa son vectores y no tablas de W × W (con centenares de candidatos, casi todas vacías). Los tramos al destino van
 * aparte (los calcula `calcularPlanes` para cada llegada pedida). Se guarda en `ctx.almacen` por (paradas a mano, batería de salida, tope, penalización): «Cambiar» planifica la misma ida con once llegadas distintas
 * y las capas son las mismas; las capas se calculan cuando hacen falta.
 */
const ALMACEN_MAX = 8;
function intermediaDe(ctx, tope, penalizar) {
  const clave = `${ctx.obligadas.join(",")}|${ctx.soc0}|${tope}|${penalizar ? 1 : 0}`;
  let S = ctx.almacen.get(clave);
  if (!S) {
    S = construirIntermedia(ctx, tope, penalizar);
    ctx.almacen.set(clave, S);
    // solo se guardan las últimas (cada una pesa megas: capas de vectores); las de una parada a mano ya no vuelven a hacer falta cuando se pasa a la siguiente
    if (ctx.almacen.size > ALMACEN_MAX) ctx.almacen.delete(ctx.almacen.keys().next().value);
  }
  return S;
}

function construirIntermedia(ctx, tope, penalizar) {
  const { m } = ctx;
  const salidas = ctx.salidasDe(tope);
  const delCenso = new Int8Array(m + 2);
  for (let b = 1; b <= m; b++) delCenso[b] = ctx.cands[b - 1].cargador.sinRevisar ? 1 : 0;
  const desde = new Int32Array(m + 2);
  const largo = new Int32Array(m + 2);
  const listas = [];
  const salida0 = [];
  for (let b = 1; b <= m; b++) { const r = ctx.arista(0, b, tope); if (r) salida0.push([b, r]); }
  listas[0] = salida0;
  let E = salida0.length;
  largo[0] = E;
  for (let a = 1; a <= m; a++) {
    const lista = salidas[a];
    const hasta = lista.length && lista[lista.length - 1][0] > m ? lista.length - 1 : lista.length; // sin el tramo al destino (el último)
    listas[a] = hasta === lista.length ? lista : lista.slice(0, hasta);
    desde[a] = E;
    largo[a] = hasta;
    E += hasta;
  }
  const origen = new Int32Array(E);
  const destino = new Int32Array(E);
  const eOut = new Float64Array(E);
  const eArr = new Float64Array(E);
  const eG = new Float64Array(E); // G_a(out) de la parada de la que sale el tramo (la salida, a = 0, no carga)
  const coefs = [];
  for (let a = 1; a <= m; a++) coefs[a] = ctx.coefParada(a, penalizar);
  for (let a = 0; a <= m; a++) {
    const lista = listas[a];
    const g = a === 0 ? null : coefs[a].g;
    for (let j = 0; j < lista.length; j++) {
      const t = desde[a] + j;
      origen[t] = a; destino[t] = lista[j][0]; eOut[t] = lista[j][1].out; eArr[t] = lista[j][1].arr;
      if (g) eG[t] = ctx.enTabla(g, lista[j][1].out);
    }
  }
  // las celdas que llegan a cada parada b: entranIdx[entranOff[b] .. entranOff[b + 1]), por parada anterior creciente (t crece con a)
  const entranOff = new Int32Array(m + 3);
  for (let t = 0; t < E; t++) entranOff[destino[t] + 1]++;
  for (let b = 0; b <= m + 1; b++) entranOff[b + 1] += entranOff[b];
  const entranIdx = new Int32Array(E);
  const llenado = new Int32Array(m + 2);
  for (let t = 0; t < E; t++) { const b = destino[t]; entranIdx[entranOff[b] + llenado[b]++] = t; }
  let maxEntran = 0;
  for (let b = 1; b <= m; b++) maxEntran = Math.max(maxEntran, entranOff[b + 1] - entranOff[b]);
  // capas[k][c] = Float64Array(E) con el coste del tramo con k paradas y c del censo (la anterior incluida), o undefined; padres[k][c] = Int32Array: el tramo anterior de cada tramo (k ≥ 1)
  const capa0 = [new Float64Array(E).fill(Infinity)];
  for (let t = 0; t < largo[0]; t++) capa0[0][t] = 0; // (salida → b), 0 paradas
  return {
    m, E, desde, largo, origen, eOut, eArr, eG, entranOff, entranIdx, delCenso, coefs, enTabla: ctx.enTabla, capas: [capa0], padres: [null], hay: [true], marca: new Int32Array(E), estampa: 0,
    porBase: new Float64Array(maxEntran), porLlega: new Float64Array(maxEntran), porTramo: new Int32Array(maxEntran), orden: new Int32Array(maxEntran), prefijo: new Int32Array(maxEntran),
  };
}

/** La capa k (k ≥ 1) de costes hasta cada parada: se calcula a partir de la k − 1 cuando se pide por primera vez. */
function capaIntermedia(S, k) {
  while (S.capas.length <= k) siguienteCapa(S);
  return S.capas[k];
}

function siguienteCapa(S) {
  const { m, E, desde, largo, eOut, eArr, eG, entranOff, entranIdx, delCenso, coefs, enTabla, porBase, porLlega, porTramo, orden, prefijo } = S;
  const k = S.capas.length - 1;
  const sig = [];
  const pad = [];
  const tocados = [];
  S.capas[k].forEach((costes, c) => {
    if (!costes) return;
    for (let b = 1; b <= m; b++) {
      const hacia = largo[b];
      if (hacia === 0) continue;
      const co = coefs[b];
      // Los tramos que llegan a b con coste, y lo que cuesta llegar a b por cada uno (`base`, ver `coefParada`)
      let n = 0;
      for (let i = entranOff[b], fin = entranOff[b + 1]; i < fin; i++) {
        const t0 = entranIdx[i];
        const coste = costes[t0];
        if (coste === Infinity) continue;
        const llega = eArr[t0];
        porBase[n] = coste - enTabla(co.g, llega) + co.fijo - 1e-6 * co.k * llega;
        porLlega[n] = llega;
        porTramo[n] = t0;
        n++;
      }
      if (n === 0) continue;
      const c2 = c + delCenso[b];
      const d0 = desde[b];
      let s = null;
      let pd = null;
      let tc = null;
      if (n <= 3) {
        // pocos tramos: se miran todos, por parada anterior creciente (gana el primero que mejora en más de 1e-9)
        for (let t = d0; t < d0 + hacia; t++) {
          const out = eOut[t];
          let mejor = Infinity;
          let mejorX = -1;
          for (let x = 0; x < n; x++) {
            if (out <= porLlega[x] + EPS) continue;
            const total = porBase[x] + eG[t] + 1e-6 * co.k * out;
            if (total < mejor - 1e-9) { mejor = total; mejorX = x; }
          }
          if (mejorX < 0) continue;
          if (s === null) { s = (sig[c2] ??= new Float64Array(E).fill(Infinity)); pd = (pad[c2] ??= new Int32Array(E).fill(-1)); tc = (tocados[c2] ??= []); }
          if (mejor < s[t] - 1e-9) { if (s[t] === Infinity) tc.push(t); s[t] = mejor; pd[t] = porTramo[mejorX]; }
        }
        continue;
      }
      // Cada salida de b admite los tramos que llegan con menos batería de la que se sale de ella (`out > llega + EPS`): un prefijo de los tramos por batería de llegada, y de él vale el de menor `base`
      // (a igualdad, el de la parada anterior más baja, que es el primero que se miraba)
      for (let i = 0; i < n; i++) orden[i] = i;
      for (let i = 1; i < n; i++) { const x = orden[i]; let j = i - 1; while (j >= 0 && (porLlega[orden[j]] > porLlega[x] || (porLlega[orden[j]] === porLlega[x] && orden[j] > x))) { orden[j + 1] = orden[j]; j--; } orden[j + 1] = x; }
      let mejorI = orden[0];
      for (let i = 0; i < n; i++) {
        const x = orden[i];
        if (i > 0 && (porBase[x] < porBase[mejorI] - 1e-9 || (porBase[x] <= porBase[mejorI] + 1e-9 && x < mejorI))) mejorI = x;
        prefijo[i] = mejorI;
      }
      for (let t = d0; t < d0 + hacia; t++) {
        const out = eOut[t];
        let lo = 0;
        let hi = n;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (out <= porLlega[orden[mid]] + EPS) hi = mid; else lo = mid + 1; }
        if (lo === 0) continue;
        const x = prefijo[lo - 1];
        const total = porBase[x] + eG[t] + 1e-6 * co.k * out;
        if (s === null) { s = (sig[c2] ??= new Float64Array(E).fill(Infinity)); pd = (pad[c2] ??= new Int32Array(E).fill(-1)); tc = (tocados[c2] ??= []); }
        if (total < s[t] - 1e-9) { if (s[t] === Infinity) tc.push(t); s[t] = total; pd[t] = porTramo[x]; }
      }
    }
  });
  // Se tira lo dominado: con más paradas del censo y no menos tiempo que otra etiqueta del mismo estado (solo entre los tramos que han recibido algo)
  const cs = [];
  sig.forEach((_, c) => cs.push(c));
  let hay = false;
  if (cs.length === 1) hay = tocados[cs[0]].length > 0;
  else if (cs.length > 1) {
    const est = ++S.estampa;
    const union = [];
    for (const c of cs) for (const t of tocados[c]) if (S.marca[t] !== est) { S.marca[t] = est; union.push(t); }
    for (const t of union) {
      let mejor = Infinity;
      for (const c of cs) {
        const v = sig[c][t];
        if (v === Infinity) continue;
        if (v >= mejor - 1e-9) sig[c][t] = Infinity; else { mejor = v; hay = true; }
      }
    }
  }
  S.capas.push(sig);
  S.padres.push(pad);
  S.hay.push(hay);
}

function calcularPlanes(ctx, tope, penalizar) {
  const { m, DEST } = ctx;
  const S = intermediaDe(ctx, tope, penalizar);
  const { origen, delCenso, coefs, enTabla, entranOff, entranIdx, eArr } = S;
  // Los tramos al destino (cada parada → destino) con lo que se pide al llegar: lo único de la búsqueda que depende de ello
  const dOut = new Float64Array(m + 1);
  const dG = new Float64Array(m + 1);
  const hayD = new Uint8Array(m + 1);
  for (let a = 0; a <= m; a++) {
    const r = ctx.arista(a, DEST, tope);
    if (!r) continue;
    hayD[a] = 1; dOut[a] = r.out;
    if (a > 0) dG[a] = enTabla(coefs[a].g, r.out);
  }
  // Los costes de llegar al destino con k paradas (k ≥ 1), por parada anterior al destino b y número c de paradas del censo: se llega a b por el tramo que, de los que llegan con menos batería de la que se sale
  // hacia el destino, cuesta menos (a igualdad, el de la parada anterior más baja, que es el primero que se miraba). Lo dominado se tira, como en las capas.
  const capasDestino = [];
  const haciaDestino = (k) => {
    capaIntermedia(S, k - 1);
    const costes = [];
    const preds = [];
    S.capas[k - 1].forEach((capa, c) => {
      if (!capa) return;
      for (let b = 1; b <= m; b++) {
        if (!hayD[b]) continue;
        const co = coefs[b];
        const out = dOut[b];
        let mejor = Infinity;
        let mejorT = -1;
        for (let i = entranOff[b], fin = entranOff[b + 1]; i < fin; i++) {
          const t0 = entranIdx[i];
          const coste = capa[t0];
          if (coste === Infinity) continue;
          const llega = eArr[t0];
          if (out <= llega + EPS) continue;
          const total = coste - enTabla(co.g, llega) + co.fijo - 1e-6 * co.k * llega + dG[b] + 1e-6 * co.k * out;
          if (total < mejor - 1e-9) { mejor = total; mejorT = t0; }
        }
        if (mejorT < 0) continue;
        const c2 = c + delCenso[b];
        (costes[c2] ??= new Float64Array(m + 1).fill(Infinity))[b] = mejor;
        (preds[c2] ??= new Int32Array(m + 1).fill(-1))[b] = mejorT;
      }
    });
    let hay = false;
    for (let b = 1; b <= m; b++) {
      let mejor = Infinity;
      for (let c = 0; c < costes.length; c++) {
        const v = costes[c]?.[b];
        if (v === undefined || v === Infinity) continue;
        if (v >= mejor - 1e-9) costes[c][b] = Infinity; else { mejor = v; hay = true; }
      }
    }
    return { costes, preds, hay };
  };
  const destinoDe = (k) => (capasDestino[k] ??= haciaDestino(k));
  const planes = [];
  let primera = -1;
  for (let k = 0; k <= MAX_PARADAS; k++) {
    // planes completos de esta capa: el mejor de cada número de paradas del censo
    if (k === 0) {
      if (hayD[0]) { const plan = evaluar(ctx, [], tope); if (plan) planes.push({ plan, censo: 0 }); }
    } else {
      const d = destinoDe(k);
      d.costes.forEach((costes, c) => {
        if (!costes) return;
        let mejor = Infinity;
        let mejorA = -1;
        for (let a = 1; a <= m; a++) if (costes[a] < mejor - 1e-9) { mejor = costes[a]; mejorA = a; }
        if (mejorA < 0) return;
        const seq = [mejorA];
        let t = d.preds[c][mejorA];
        let cc = c - delCenso[mejorA];
        for (let kk = k - 1; kk >= 1; kk--) { const a = origen[t]; seq.push(a); t = S.padres[kk][cc][t]; cc -= delCenso[a]; }
        const plan = evaluar(ctx, seq.reverse(), tope);
        if (plan) planes.push({ plan, censo: c });
      });
    }
    if (planes.length && primera < 0) primera = k;
    // más paradas que las de la primera capa con solución + CAPAS_EXTRA no compensan (cada una cuesta MIN_POR_PARADA minutos)
    if (k === MAX_PARADAS || (primera >= 0 && k >= primera + CAPAS_EXTRA)) break;
    // ¿queda algún estado en la capa siguiente (de las paradas o de las que llegan al destino)?
    if (!destinoDe(k + 1).hay) { capaIntermedia(S, k + 1); if (!S.hay[k + 1]) break; }
  }
  return planes;
}

/** Minutos con los que se ELIGE un plan: el tiempo total mostrado y, con `penalizar` (modo flexible con tarjetas), PENALIZACION_TARJETA_MIN más por cada parada donde no vale ninguna tarjeta del usuario. */
export const puntuacion = (plan, penalizar = false) => plan.minutosTotal + (penalizar ? PENALIZACION_TARJETA_MIN * plan.paradas.filter((p) => !p.conTarjeta).length : 0);

const nCenso = (p) => p.paradas.filter((x) => x.cargador.sinRevisar).length;

/**
 * Elige entre los planes de un tope de carga según la prioridad (Plan 03, definiciones exactas):
 *  · «tiempo»: gana el de menor tiempo total (`puntuacion`). Los que quedan a ≤ MARGEN_EMPATE_MIN min del mejor están empatados: gana el de menos paradas del censo (más de la lista revisada), luego el de menos paradas,
 *    luego el más rápido y luego el más barato (el criterio de siempre del usuario, 28-nov: el desempate del censo es el único desvío de «el que llega antes»).
 *  · «paradas»: el menor número de paradas y, entre esos, el más rápido (a igualdad, menos paradas del censo y luego más barato).
 */
function elegirUno(planes, prioridad, penalizar) {
  if (!planes.length) return null;
  const pt = (p) => puntuacion(p, penalizar);
  if (prioridad === "paradas") {
    const n = Math.min(...planes.map((x) => x.plan.paradas.length));
    const dentro = planes.filter((x) => x.plan.paradas.length === n);
    dentro.sort((x, y) => (Math.abs(pt(x.plan) - pt(y.plan)) > 1e-9 ? pt(x.plan) - pt(y.plan) : 0) || nCenso(x.plan) - nCenso(y.plan) || x.plan.euros - y.plan.euros);
    return dentro[0].plan;
  }
  const mejorT = Math.min(...planes.map((x) => pt(x.plan)));
  const dentro = planes.filter((x) => pt(x.plan) <= mejorT + MARGEN_EMPATE_MIN + 1e-9);
  dentro.sort((x, y) => nCenso(x.plan) - nCenso(y.plan) || x.plan.paradas.length - y.plan.paradas.length || pt(x.plan) - pt(y.plan) || x.plan.euros - y.plan.euros);
  return dentro[0].plan;
}

/**
 * El plan de una prioridad: el de tope 80 % y el de tope 100 % (usuario, 28-nov: se carga hasta el 80 %; si no hay plan así, hasta el 100 %; y el de 100 % gana también si ahorra lo bastante),
 * comparados con la regla de la prioridad: con «tiempo» gana el de 100 % si llega más de MARGEN_EMPATE_MIN min antes (por `puntuacion`) o si tiene menos paradas y llega antes; con «paradas» gana el que tiene menos paradas y, a igualdad, el
 * de 100 % solo si llega más de MARGEN_EMPATE_MIN min antes. `maxParadas`: ningún plan con más paradas (el tope de «con flexibilidad»: nunca más paradas que sin tarjetas).
 */
function elegirPlan(ctx, prioridad, penalizar, maxParadas = Infinity) {
  const entre = (tope) => elegirUno(planesDe(ctx, tope, penalizar).filter((x) => x.plan.paradas.length <= maxParadas), prioridad, penalizar);
  const p80 = entre(TOPE_CARGA);
  const p100 = entre(100);
  if (!p80 || !p100) return p80 ?? p100;
  if (prioridad === "paradas" && p100.paradas.length !== p80.paradas.length) return p100.paradas.length < p80.paradas.length ? p100 : p80;
  // «tiempo» (usuario, 17-dic-2026): un plan que pasa del 80 % también se acepta si tiene MENOS paradas y llega antes, aunque sea por menos de MARGEN_EMPATE_MIN min
  if (prioridad === "tiempo" && p100.paradas.length < p80.paradas.length && puntuacion(p100, penalizar) < puntuacion(p80, penalizar) - 1e-9) return p100;
  return puntuacion(p100, penalizar) < puntuacion(p80, penalizar) - MARGEN_EMPATE_MIN - 1e-9 ? p100 : p80;
}

const posiciones = (ctx, ids) => {
  const seq = ids.map((id) => ctx.cands.findIndex((c) => c.id === id) + 1);
  return seq.every((x) => x > 0) ? seq : null;
};

/**
 * Plan de carga de UN trayecto con el escenario central (el tiempo previsto).
 *   tramos     tramos del trayecto (con lat/lon y km0)
 *   escenario  Resultado de `simular` en el escenario central (`filas[i].e`, `km`, `kwh`, `tCondH`); `adverso` se acepta como sinónimo
 *   soc0       % con el que sale (en la vuelta, el % con el que acaba el plan de la ida o, si el usuario ha indicado «Salgo de vuelta con N %», N)
 *   prioridad  (opcional, Plan 03) "tiempo" (por defecto: el plan que llega antes) | "paradas" (el menor número de paradas y, entre esos, el más rápido); el resultado trae `otra` (el plan de la otra prioridad, o null)
 *   redes      (opcional, Plan 03) nombres de red: solo estaciones cuyo `operador` (partido por « | ») tenga alguna; vacío = todas
 *   tarjetas   (opcional, Plan 03) tarjetas del usuario (objetos de datos/tarjetas.json) y `modoTarjetas` "flexible" (por defecto) | "solo"; ver `infoPrecio`
 *   cargadores datos/cargadores.json · curva datos/curva_carga.json · pago una clave de PAGOS (con «directo», el precio de siempre; no es un ajuste del usuario) · potenciaMin (opcional) kW mínimos del cargador, uno de POTENCIAS_MIN (50 por defecto) · tomasMin (opcional) cargadores mínimos en el sitio, uno de TOMAS_MIN (TOMAS_MIN_DEFECTO = 2 por defecto; sin `tomasCc` numérico, el sitio cuenta 1)
 *   minimo     «llegar con al menos» (al destino se llega con max(minimo, margen)) · P parámetros del coche (`bateria_util`)
 *   margen     (opcional, Plan 02) 10 | 15 | 20 (MARGEN_DEFECTO si no se da): la batería no baja de él en ningún punto; la carga en el destino exige también el margen
 *   fijadas    (opcional, Plan 02) ids de paradas a mano: se conservan (validadas en orden de ruta); el resultado trae `fijadasVigentes` y `fijadasDescartadas`
 *   objetivoLlegada (opcional, Plan 02) % mínimo con el que debe llegar el trayecto (decisión A: la ida sube su llegada para que la vuelta pueda cargar en el destino)
 *   indice     (opcional, Plan 02) resultado de `indexarCercanos(tramos, cargadores)`: evita recalcular los cercanos en cada llamada
 *   preferir   (opcional) ids de cargadores de un plan anterior: se mantienen si siguen cumpliendo las reglas
 *   cargaDestino (opcional, solo la vuelta) { lat, lon } del origen del trayecto: si no hay plan con las reglas normales, la primera
 *              parada es una carga en un cargador a ≤ 10 km (RADIO_CARGA_DESTINO_KM) de ese punto. Esa parada puede llegar por debajo del 10 % (no por debajo de 0 %).
 *              `calculo.js` no lo pasa con «Salgo de vuelta con N %» (el usuario ya ha cargado allí por su cuenta).
 *   festivos   (opcional) Set o lista de «AAAA-MM-DD» de festivos nacionales (datos/festivos.json), para los precios por hora (precios.js); sin ellos solo cuentan los fines de semana
 * Devuelve { paradas: [{ cargador, id, km, desvioKm, precio (el de la hora de llegada si es por horas), precioFranja ("de 14 a 18 h" | null), precioRango ({ min, max } | null), precioAprox (con «directo», en el censo o con precio variable; nunca con el precio de una tarjeta), pago ({ tarjeta: id | null, nombre, precioKwh, aprox, precioDeTarjeta }: con qué se paga y a qué precio, Plan 03; `precioDeTarjeta` false con una tarjeta sin precio publicado: el precio es el directo del operador), conTarjeta (vale alguna tarjeta del usuario ahí), precioSinTarjeta (€/kWh de siempre), precioVariable (true si el precio aplicado sale de una clave de `preciosVariables` del cargador: Zunder), enDestino, llegaPct, salePct, sobre80, kwhBateria, kwhFacturados,
 *   minutosCarga, minutosDesvio, euros, llegadaMs, salidaMs }] (llegada al cargador y salida de él; null sin reloj), llegadaPct, minutosConducir, minutosCargar, minutosDesvio, minutosGestion,
 *   minutosTotal, euros, topeUsado (80 | 100 | null), salidaPct, kmTotal, salidaMs + llegadaMs (reloj: salida del trayecto y llegada al destino; null si el escenario no trae `salidaMs` y `tNodo`), cargaDestino (true si la primera parada es la carga en el destino),
 *   sinPlan?, sinCargaDestino? (true si se pidió la carga en destino y no hay cargador a ≤ 10 km con precio) } con sinPlan
 *   "sin_cargadores" (ninguno a ≤ 3 km de la ruta aunque se aflojen todos los filtros) | "redes" | "potencia" | "tomas" | "tarjetas" (los hay, pero el filtro de redes, de potencia mínima, de cargadores en el sitio o de «solo con mis tarjetas» no deja ninguno; con varios a la vez, "potencia_tomas", "redes_potencia"…: ver `motivoSinCandidatos`) | "pago" (hay, pero ninguno tiene precio) | "imposible".
 */
export function planificar(args) {
  return args.fijadas?.length ? planificarConFijadas(args) : sesionPlan(args).planificar();
}

/**
 * Sesión de planificación de UN trayecto (Plan 02): lo que cuesta preparar (candidatos, aristas, carga) se hace una vez y sirve para varias preguntas sobre
 * el mismo trayecto con distinta batería de salida: `planificar()` (lo de siempre), `factible()` (¿existe algún plan?, sin buscar el mejor: reachability) y
 * `socMinimo(desde)` (la menor batería de salida con la que existe plan; decisión A). `fijarSoc0(x)` cambia la batería de salida: solo se recalculan las aristas que salen de la salida.
 */
export function sesionPlan(args) {
  let soc0 = args.soc0;
  let normal = null;
  let destino = null;
  const conSoc0 = () => ({ ...args, soc0 });
  const ctxNormal = () => (normal ??= preparar(conSoc0()));
  const ctxDestino = () => (destino ??= preparar(conSoc0(), { destino: true }));
  const sesion = {
    fijarSoc0(x) { soc0 = x; normal?.fijarSoc0(x); destino?.fijarSoc0(x); },
    planificar() {
      const plan = planNormal(ctxNormal(), conSoc0());
      if (!plan.sinPlan || !args.cargaDestino) return plan;
      // Sin plan con las reglas normales: la primera parada es una carga en el destino (decisión del usuario, 28-nov)
      const ctx = ctxDestino();
      if (!ctx.deDestino.length) return { ...plan, sinCargaDestino: true };
      return (hayCadena(ctx) ? buscarPlan(ctx, args.preferir) : null) ?? plan;
    },
    factible() {
      if (hayCadena(ctxNormal())) return true;
      if (!args.cargaDestino) return false;
      const ctx = ctxDestino();
      return ctx.deDestino.length > 0 && hayCadena(ctx);
    },
    socMinimo(desde = 0, tol = 0.1) {
      const original = soc0;
      const probar = (x) => { sesion.fijarSoc0(x); return sesion.factible(); };
      let r = null;
      if (probar(100)) {
        if (probar(desde)) r = desde;
        else {
          let lo = desde;
          let hi = 100;
          while (hi - lo > tol) { const mid = (lo + hi) / 2; if (probar(mid)) hi = mid; else lo = mid; }
          r = Math.min(100, Math.ceil(hi * 10 - 1e-9) / 10); // hacia arriba, a 0,1 puntos: siempre alcanza
        }
      }
      sesion.fijarSoc0(original);
      return r;
    },
  };
  return sesion;
}

/** ¿Existe una cadena de paradas válida (sin buscar la mejor)? Con las aristas de `preparar`: la salida llega a algún nodo desde el que se llega al destino. */
function hayCadena(ctx) {
  if (!ctx.bueno) {
    // bueno[b]: desde la parada b se llega al destino (las aristas que salen de una parada no dependen de la batería con la que se salió de casa)
    const bueno = new Array(ctx.m + 2).fill(false);
    for (let b = ctx.m; b >= 1; b--) {
      if (ctx.arista(b, ctx.DEST, 100)) { bueno[b] = true; continue; }
      for (let c = b + 1; c <= ctx.m; c++) if (bueno[c] && ctx.arista(b, c, 100)) { bueno[b] = true; break; }
    }
    ctx.bueno = bueno;
  }
  if (ctx.arista(0, ctx.DEST, 100)) return true;
  for (let b = 1; b <= ctx.m; b++) if (ctx.bueno[b] && ctx.arista(0, b, 100)) return true;
  return false;
}

/** ¿Hay una cadena válida de `a` a `b` (nodos de `preparar`)? */
function alcanza(ctx, a, b) {
  // Los nodos a los que se llega desde a, hasta b (los tramos solo van hacia delante): se avanza por los tramos de cada nodo visitado
  const salidas = ctx.salidasDe(100);
  const visto = new Uint8Array(b + 1);
  visto[a] = 1;
  for (let y = a; y < b; y++) {
    if (!visto[y]) continue;
    if (y === 0) { for (let x = 1; x <= b; x++) if (ctx.arista(0, x, 100)) visto[x] = 1; }
    else for (const [x] of salidas[y]) { if (x > b) break; visto[x] = 1; }
  }
  return visto[b] === 1;
}

/**
 * Paradas a mano (Plan 02): `fijadas` = ids de cargadores que el usuario ha elegido, un CONJUNTO (el orden de entrada no importa). Se planifica por tramos obligados: cada fijada vigente
 * va en el plan y entre dos obligadas la búsqueda pone las automáticas que haga falta. Se procesan en el ORDEN DE LA RUTA: una fijada que no es candidata con los filtros de ahora
 * (o no está en los datos) se descarta con motivo «filtro»; la que no se alcanza con el margen, «inalcanzable»; la que no cabe junto a otra ya conservada (mismo punto de la ruta o
 * no se llega de una a otra), «choque» (con `sustituidaPor` = la conservada); si el trayecto ya llega sin paradas, «innecesaria»; la que dejaría una parada sin nada que cargar, «innecesaria».
 * No modifica `args`. → el plan de siempre más `fijadasVigentes: [id]` y `fijadasDescartadas: [{ id, motivo, sustituidaPor? }]`.
 */
function planificarConFijadas(args) {
  const { fijadas, ...resto } = args;
  const ids = [...new Set(fijadas)];
  const conDestino = ids.some((id) => id.startsWith("destino:")) && args.cargaDestino;
  const ctx0 = preparar(resto, { destino: Boolean(conDestino) });
  const descartadas = [];
  const descartar = (id, motivo, sustituidaPor) => descartadas.push(sustituidaPor ? { id, motivo, sustituidaPor } : { id, motivo });
  const final = (plan, vigentes) => ({ ...plan, fijadasVigentes: vigentes, fijadasDescartadas: descartadas });

  // ¿ya llega sin parar? Entonces no hace falta ninguna
  if (!ctx0.obligadas.length && ctx0.arista(0, ctx0.DEST, 100) && !conDestino) {
    ids.forEach((id) => descartar(id, "innecesaria"));
    return final(sesionPlan(resto).planificar(), []);
  }
  // candidatas de este contexto, en el orden de la ruta
  const nodoDe = (id) => ctx0.cands.findIndex((c) => c.id === id) + 1;
  const validas = [];
  for (const id of ids) { if (nodoDe(id) > 0) validas.push(id); else descartar(id, "filtro"); }
  validas.sort((x, y) => nodoDe(x) - nodoDe(y));
  const K = [];
  for (const id of validas) {
    const f = nodoDe(id);
    const previa = K.length ? K[K.length - 1] : null;
    const sola = alcanza(ctx0, 0, f) && alcanza(ctx0, f, ctx0.DEST);
    const mismoPunto = previa !== null && !ctx0.cands[f - 1].enDestino && ctx0.cands[f - 1].idx === ctx0.cands[nodoDe(previa) - 1].idx;
    if (previa === null) {
      if (sola) K.push(id); else descartar(id, "inalcanzable");
    } else if (!mismoPunto && alcanza(ctx0, nodoDe(previa), f) && alcanza(ctx0, f, ctx0.DEST)) {
      K.push(id);
    } else if (sola || mismoPunto) {
      descartar(id, "choque", previa);
    } else {
      descartar(id, "inalcanzable");
    }
  }
  // el plan con las vigentes; si alguna dejara una parada sin nada que cargar, se suelta (la última primero)
  let vigentes = K;
  for (;;) {
    const plan = sesionPlan({ ...resto, fijadas: vigentes }).planificar();
    if (!plan.sinPlan || !vigentes.length) return final(plan, vigentes);
    descartar(vigentes[vigentes.length - 1], "innecesaria");
    vigentes = vigentes.slice(0, -1);
  }
}

// Por qué no hay ningún cargador candidato con los filtros pedidos (redes, potencia mínima, cargadores en el sitio y, en el modo «solo con mis tarjetas», las tarjetas): el filtro cuya relajación SOLA da candidatos
// ("redes" · "potencia" · "tomas" · "tarjetas", en ese orden si valen varios) y, si ninguno solo basta, el menor conjunto de filtros que aflojados a la vez los dan, unidos con «_» ("potencia_tomas", "redes_potencia"…);
// si ni aflojándolos todos hay candidatos, "sin_cargadores". Los nombres salen siempre en el orden redes, potencia, tomas, tarjetas.
function motivoSinCandidatos(args) {
  const pot = args.potenciaMin ?? POTENCIA_MIN_KW;
  const tom = args.tomasMin ?? TOMAS_MIN_DEFECTO;
  const redes = args.redes?.length ? args.redes : null;
  const tarjetas = Array.isArray(args.tarjetas) ? args.tarjetas : [];
  const solo = tarjetas.length > 0 && args.modoTarjetas === "solo";
  const activos = [redes ? "redes" : null, pot > POTENCIA_MIN_KW ? "potencia" : null, tom > 1 ? "tomas" : null, solo ? "tarjetas" : null].filter(Boolean);
  const hay = (relajar) => cercanos(args.tramos, args.cargadores, relajar.includes("potencia") ? POTENCIA_MIN_KW : pot, relajar.includes("tomas") ? 1 : tom, args.indice ?? null)
    .some((c) => (relajar.includes("redes") || !redes || enRedes(c.cargador, redes)) && (relajar.includes("tarjetas") || !solo || tarjetas.some((t) => tarjetaValeEn(t, c.cargador))));
  const combinaciones = (n) => {
    const out = [];
    const rec = (desde, actual) => { if (actual.length === n) { out.push(actual); return; } for (let i = desde; i < activos.length; i++) rec(i + 1, [...actual, activos[i]]); };
    rec(0, []);
    return out;
  };
  // Lo que se nombra es el filtro (o el menor conjunto de filtros) cuya retirada da PLAN, no solo candidatos (usuario, 17-dic-2026): con redes y «solo con mis tarjetas» a la vez, quitar las redes da candidatos pero
  // quizá ninguna cadena de paradas, mientras que quitar las tarjetas sí da plan; culpar al primer filtro de la lista era un diagnóstico falso.
  const sinFiltros = (relajar) => ({
    ...args, fijadas: [],
    ...(relajar.includes("redes") ? { redes: null } : {}), ...(relajar.includes("potencia") ? { potenciaMin: POTENCIA_MIN_KW } : {}),
    ...(relajar.includes("tomas") ? { tomasMin: 1 } : {}), ...(relajar.includes("tarjetas") ? { modoTarjetas: "flexible" } : {}),
  });
  // Si varios conjuntos del mismo tamaño dan plan, se nombra el que deja más cargadores (quitar las redes y quedarse con un único cargador de tus tarjetas, en el origen, «da plan» pero no es el filtro que estorba)
  for (let n = 1; n <= activos.length; n++) {
    let mejor = null;
    for (const c of combinaciones(n)) {
      if (!hay(c)) continue;
      const ctx = preparar(sinFiltros(c));
      if (hayCadena(ctx) && (mejor === null || ctx.todos.length > mejor.cargadores)) mejor = { nombre: c.join("_"), cargadores: ctx.todos.length };
    }
    if (mejor) return mejor.nombre;
  }
  // ningún conjunto de filtros da plan: el que da al menos candidatos (el criterio de antes)
  for (let n = 1; n <= activos.length; n++) for (const c of combinaciones(n)) if (hay(c)) return c.join("_");
  return "sin_cargadores";
}

// Plan con las reglas normales: sin paradas si ya llega; si no, tope 80 % y, solo si nada cabe, 100 %
function planNormal(ctx, args) {
  if (ctx.arista(0, ctx.DEST, 100)) return { ...evaluar(ctx, [], TOPE_CARGA), otra: null };
  if (!ctx.todos.length) return planVacio(ctx, motivoSinCandidatos(args));
  if (!ctx.deRuta.length) return planVacio(ctx, "pago");
  // Sin una sola cadena válida de paradas no hay nada que buscar (la búsqueda por capas, con centenares de candidatos, sería lo más lento de todo el cálculo): mismo resultado, mucho antes
  return (hayCadena(ctx) ? buscarPlan(ctx, args.preferir) : null) ?? { ...planVacio(ctx, "imposible"), frontera: fronteraDe(ctx) };
}

/**
 * Hasta dónde llega una cadena válida de paradas (Plan 02, para el diagnóstico «sin plan»): el km del ÚLTIMO cargador alcanzable desde la salida y el km del primer candidato
 * posterior (que ya no se alcanza). null si ningún cargador es alcanzable desde la salida. Sale de la propia búsqueda (las aristas de `preparar`), no de una estimación.
 */
function fronteraDe(ctx) {
  const alcanzables = [];
  for (let b = 1; b <= ctx.m; b++) {
    if (ctx.arista(0, b, 100) || alcanzables.some((a) => ctx.arista(a, b, 100))) alcanzables.push(b);
  }
  if (!alcanzables.length) return null;
  const ult = alcanzables[alcanzables.length - 1];
  const sig = ctx.cands.findIndex((c, i) => i + 1 > ult && c.idx > ctx.cands[ult - 1].idx);
  return { km: ctx.cands[ult - 1].km, kmSiguiente: sig >= 0 ? ctx.cands[sig].km : null };
}

// El plan de la prioridad pedida y, aparte, el de la otra (Plan 03): `otra` = { prioridad, paradas, minutosTotal, ids } del plan que daría la otra prioridad (null si es el mismo plan o no cambia el número de paradas).
// Con tarjetas en modo flexible, el plan elegido (con la penalización por parada sin tarjeta) NUNCA tiene más paradas que el mejor plan sin tarjetas de esa misma prioridad.
function buscarPlan(ctx, preferir) {
  const preferida = preferir?.length ? posiciones(ctx, preferir) : null;
  if (preferida) {
    for (const tope of [TOPE_CARGA, 100]) {
      const p = evaluar(ctx, preferida, tope);
      if (p) return { ...p, otra: null };
    }
  }
  const pen = ctx.penalizar;
  const tope = (prioridad) => (pen ? elegirPlan(ctx, prioridad, false)?.paradas.length ?? Infinity : Infinity);
  const otraPrioridad = ctx.prioridad === "tiempo" ? "paradas" : "tiempo";
  const plan = elegirPlan(ctx, ctx.prioridad, pen, tope(ctx.prioridad)) ?? elegirPlan(ctx, ctx.prioridad, pen);
  if (!plan) return null;
  const otro = elegirPlan(ctx, otraPrioridad, pen, tope(otraPrioridad));
  const ids = (p) => p.paradas.map((x) => x.id).join("|");
  const distinta = otro && otro.paradas.length !== plan.paradas.length && ids(otro) !== ids(plan);
  return { ...plan, otra: distinta ? { prioridad: otraPrioridad, paradas: otro.paradas.length, minutosTotal: otro.minutosTotal, ids: otro.paradas.map((x) => x.id) } : null };
}

/**
 * Sustituye la parada `indice` por otro cargador (`idNuevo`) y recalcula las cantidades de todas las paradas (lo justo en
 * cada una, con el mismo tope que el plan). Mismos `args` que `planificar`. Devuelve el plan nuevo o null si no cumple las reglas.
 */
export function cambiarParada(plan, indice, idNuevo, args) {
  if (!plan?.paradas?.[indice]) return null;
  const ctx = preparar(args, { destino: plan.cargaDestino });
  const ids = plan.paradas.map((p) => p.id);
  ids[indice] = idNuevo;
  const seq = posiciones(ctx, ids);
  return seq ? evaluar(ctx, seq, plan.topeUsado ?? TOPE_CARGA) : null;
}

/**
 * Cargadores que, en lugar de la parada `indice`, siguen dando un plan válido (mismo número de paradas y tope). Mismos `args`.
 * → [{ id, cargador, km, desvioKm, precio, plan }] por posición; el cargador actual no sale.
 */
/** Los cargadores candidatos de un trayecto (los que cumplen los requisitos del viaje y están junto a la ruta): { id, km, cargador, desvioKm, enDestino }. */
export function candidatosDe(plan, args) {
  const ctx = preparar(args, { destino: plan?.cargaDestino });
  return ctx.cands.map((c) => ({ id: c.id, km: c.km, cargador: c.cargador, desvioKm: c.desvioKm, enDestino: c.enDestino === true }));
}

export function alternativas(plan, indice, args) {
  if (!plan?.paradas?.[indice]) return [];
  const ctx = preparar(args, { destino: plan.cargaDestino });
  const ids = plan.paradas.map((p) => p.id);
  const tope = plan.topeUsado ?? TOPE_CARGA;
  const out = [];
  for (const c of ctx.cands) {
    if (ids.includes(c.id)) continue;
    const nuevo = ids.slice();
    nuevo[indice] = c.id;
    const seq = posiciones(ctx, nuevo);
    const p = seq && evaluar(ctx, seq, tope);
    // El precio y la franja son los de la parada ya evaluada (a la hora real de llegada): lo mismo que dará «Cambiar»
    const q = p?.paradas[indice];
    if (p) out.push({ id: c.id, enDestino: c.enDestino === true, cargador: c.cargador, km: c.km, desvioKm: c.desvioKm, precio: q?.precio ?? c.precio, precioFranja: q?.precioFranja ?? null, precioRango: q?.precioRango ?? null, precioAprox: q?.precioAprox ?? true, precioVariable: q?.precioVariable ?? false, pago: q?.pago ?? null, conTarjeta: q?.conTarjeta ?? false, plan: p });
  }
  return out;
}

/**
 * «Plan B» de cada parada (usuario, 17-dic-2026; docs/CONTRATO.md § «Plan B»): el cargador al que ir SI EL DE LA PARADA FALLA AL LLEGAR. Se está en el cargador averiado con la batería con la que se llega (`llegaPct`) y sin cargar.
 * Candidatos = los del planificador (`preparar`: potencia mínima, cargadores en el sitio, redes, «solo con mis tarjetas», con precio), menos el propio cargador y su sitio (≤ PLAN_B_MISMO_SITIO_KM) y menos los de «carga en el destino»,
 * desde PLAN_B_ATRAS_KM km de ruta por detrás de la parada en adelante. Se elige el que se alcanza antes (km de ruta hasta él + su desvío de ida) y con al menos PLAN_B_LLEGADA_MIN_PCT % al llegar a él,
 * sin bajar de ese % en ningún punto del camino. Hacia delante se usa la energía del trayecto (la del escenario del plan); hacia atrás (la energía de ir en sentido contrario no se modela), el consumo medio del escenario.
 * Función pura del plan ya calculado: no replanifica ni mira nada fuera de `args`. `args` = los de `planificar`.
 * → una entrada por parada: `{ id, cargador, km, distanciaKm (km de ruta desde la parada; negativo = atrás), desvioKm, llegaPct }`, `null` si no hay ninguno al alcance, `undefined` en la carga en el destino.
 */
export function planesB(plan, args) {
  if (!plan?.paradas?.length) return [];
  const ctx = preparar({ ...args, fijadas: [] }, { destino: plan.cargaDestino === true });
  return plan.paradas.map((p) => (p.enDestino ? undefined : planBDe(ctx, p)));
}

/** ¿Comparten alguna red (su `operador`)? Sin operador conocido, no. */
export function mismoOperador(c1, c2) {
  const r2 = redesDeCargador(c2);
  return redesDeCargador(c1).some((r) => r2.includes(r));
}

/**
 * ¿Es `c2` el gemelo de `c1`? Del mismo operador y a ≤ PLAN_B_MISMO_OPERADOR_KM km en línea recta: el mismo sitio visto desde el otro sentido de la autovía (Gallur M.D / M.I, Sobradiel, Montblanc),
 * que comparte la avería de red. No vale de plan B ni se ofrece en «Cambiar» (usuario, 17-dic-2026).
 */
export const esGemelo = (c1, c2) => distanciaKm(c1.lat, c1.lon, c2.lat, c2.lon) <= PLAN_B_MISMO_OPERADOR_KM && mismoOperador(c1, c2);

function planBDe(ctx, p) {
  const a = ctx.cands.findIndex((c) => c.id === p.id) + 1;
  if (a === 0) return null; // la parada no es candidata de estos `args` (no pasa con los de su plan)
  const ca = ctx.cands[a - 1];
  const pre = ctx.mitadKwh(a); // media vuelta de desvío para volver a la ruta desde el cargador averiado
  const i = ctx.idxDe(a);
  const bat = ctx.bat;
  let mejor = null;
  for (let b = 1; b <= ctx.m; b++) {
    const cb = ctx.cands[b - 1];
    if (cb.enDestino || cb.id === p.id) continue;
    const d = cb.km - ca.km; // km de ruta desde la parada (negativo = atrás)
    if (d < -PLAN_B_ATRAS_KM - EPS) continue;
    const sep = distanciaKm(cb.cargador.lat, cb.cargador.lon, ca.cargador.lat, ca.cargador.lon);
    if (sep <= PLAN_B_MISMO_SITIO_KM) continue;
    if (esGemelo(ca.cargador, cb.cargador)) continue;
    const post = ctx.mitadKwh(b);
    let llega;
    let minimo; // el % más bajo del camino (incluidos la salida a la ruta y el punto de llegada): nunca por debajo del suelo
    if (cb.idx >= i) {
      const r = ctx.simTramo(i, cb.idx, (p.llegaPct / 100) * bat - pre, post);
      llega = r.fin;
      minimo = r.min;
    } else {
      llega = p.llegaPct - ((pre + (-d) * ctx.kwhKm + post) / bat) * 100; // hacia atrás solo baja
      minimo = llega;
    }
    if (minimo < PLAN_B_LLEGADA_MIN_PCT - EPS) continue;
    const alcance = Math.abs(d) + cb.desvioKm / 2; // km de ruta + el desvío de ida (el de la parada es el mismo para todos)
    if (mejor === null || alcance < mejor.alcance - EPS || (Math.abs(alcance - mejor.alcance) <= EPS && revisado(cb.cargador) < revisado(mejor.cb.cargador))) mejor = { cb, d, llega, alcance };
  }
  return mejor && { id: mejor.cb.id, cargador: mejor.cb.cargador, km: mejor.cb.km, distanciaKm: mejor.d, alcanceKm: mejor.alcance, desvioKm: mejor.cb.desvioKm, llegaPct: mejor.llega };
}

/**
 * Por qué una parada no tiene plan B (usuario, 17-dic-2026): para cada parada de `plan` cuyo plan B (`planes[k]`, lo que devolvió `planesB`) es `null`, qué requisitos del viaje quitan el cargador que serviría: calcula el plan B de nuevo SIN uno de ellos
 * (potencia mínima, cargadores en el sitio, redes elegidas, «solo con mis tarjetas»; solo los que están activos) y devuelve los nombres («potencia» · «tomas» · «redes» · «tarjetas», como `diagnostico.filtros`) de los que, quitados solos, dan plan B;
 * si ninguno solo basta pero quitándolos todos sí, todos los activos; [] si ni sin requisitos hay otro al alcance (entonces sí conviene llegar con más batería). `undefined` para las paradas que tienen plan B o no lo calculan. `args` = los de `planesB`.
 */
export function filtrosPlanB(plan, args, planes) {
  if (!plan?.paradas?.length || !planes?.some((x) => x === null)) return plan?.paradas?.map(() => undefined) ?? [];
  const tarjetas = Array.isArray(args.tarjetas) ? args.tarjetas : [];
  const activos = [
    args.redes?.length ? "redes" : null,
    (args.potenciaMin ?? POTENCIA_MIN_KW) > POTENCIA_MIN_KW ? "potencia" : null,
    (args.tomasMin ?? TOMAS_MIN_DEFECTO) > 1 ? "tomas" : null,
    tarjetas.length > 0 && args.modoTarjetas === "solo" ? "tarjetas" : null,
  ].filter(Boolean);
  const contextos = new Map();
  const sin = (quitar) => {
    const clave = quitar.join("_");
    let ctx = contextos.get(clave);
    if (!ctx) {
      ctx = preparar({
        ...args, fijadas: [],
        ...(quitar.includes("redes") ? { redes: null } : {}), ...(quitar.includes("potencia") ? { potenciaMin: POTENCIA_MIN_KW } : {}),
        ...(quitar.includes("tomas") ? { tomasMin: 1 } : {}), ...(quitar.includes("tarjetas") ? { modoTarjetas: "flexible" } : {}),
      }, { destino: plan.cargaDestino === true });
      contextos.set(clave, ctx);
    }
    return ctx;
  };
  return plan.paradas.map((p, k) => {
    if (planes[k] !== null || p.enDestino) return undefined;
    const solos = activos.filter((f) => planBDe(sin([f]), p) !== null);
    if (solos.length) return solos;
    return activos.length > 1 && planBDe(sin(activos), p) !== null ? [...activos] : [];
  });
}

