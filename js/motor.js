// Motor de cálculo de ViajarEV: misma física, línea a línea, que simular() de
// calculadora.py (ver docs/CONTRATO.md § Motor). Sin red, sin DOM, sin dependencias.
import { LIMITE_SIN_DATO, TRAMO_M, redondeo } from "./contrato.js";

export const G = 9.81;

// vehiculo.json ({ clave: { valor, unidad, fuente, ... } }) → P plano { clave: valor }, como cargar_vehiculo() de Python
export function parametros(json) {
  const P = {};
  for (const [k, v] of Object.entries(json)) if (!k.startsWith("_")) P[k] = v.valor;
  return P;
}

// Masa total: el peso en vacío ya incluye 75 kg de conductor (EV Database); se suman los ocupantes extra y el equipaje.
export function masa(P, ocupantesExtra = 0, equipajeKg = 50) {
  const m = P.masa_vacio + P.peso_ocupante * ocupantesExtra + equipajeKg;
  if (m > P.masa_maxima) {
    throw new Error(`Masa de ${m} kg: supera la máxima autorizada del coche (${P.masa_maxima} kg).`);
  }
  return m;
}

export function densidadAire(h, tC) {
  const p = 101325.0 * (1 - 2.2557e-5 * h) ** 5.2559;
  return p / (287.05 * (tC + 273.15));
}

// Componente del viento en contra (positiva = de cara). `desdeDeg` = de dónde SOPLA el viento.
export function vientoEnContraKmh(vKmh, desdeDeg, rumboDeg) {
  return vKmh * Math.cos(((desdeDeg - rumboDeg) * Math.PI) / 180);
}

// Velocidad de crucero con tope (decisión del usuario): ver CONTRATO § Velocidad de cada tramo
export function velocidadTramo(tr, crucero) {
  if (tr.v != null) return tr.v;
  const limite = tr.vLimite ?? LIMITE_SIN_DATO[tr.clase];
  if (tr.clase === "urbana") return Math.max(15, Math.min(crucero, limite, tr.vEstimada ?? limite));
  return Math.min(crucero, limite);
}

// Velocidad relativa y velocidad máxima (decisión del usuario, 11-dic): ver CONTRATO § Velocidad de cada tramo.
//   100 % = el límite de cada tramo (respetando todas las señales); la ciudad no cambia con el %.
export const RELATIVA_DEFECTO = 100;
export const LIMITES_RELATIVA = [50, 150]; // % del límite
export const LIMITES_MAXIMA = [30, 200];   // km/h
const VEL_MIN = 15;                        // suelo de un tramo con el % aplicado (como el de la ciudad)
export const DESPACIO_PCT = 10;            // palanca «más despacio» del veredicto: un 10 % menos de velocidad
const VEL_MIN_PALANCA = 30;                // la palanca no baja un tramo por debajo de 30 km/h

const limiteTramo = (tr) => tr.vLimite ?? LIMITE_SIN_DATO[tr.clase];
const esUrbana = (tr) => tr.clase === "urbana";

/**
 * Velocidad de un tramo para una velocidad relativa (% del límite) y una máxima (km/h, null = sin tope). `tr.v`, si existe, manda sobre todo (casos de paridad).
 * Urbana: la velocidad típica de la vía con tope en el límite (el % no la cambia), y en la máxima si la hay. Autovía y carretera: `límite × relativa / 100`
 * (límite = `tr.vLimite` o el de fábrica de su clase), nunca menos de 15 km/h, con tope en la máxima.
 */
export function velocidadRelativa(tr, { relativa = RELATIVA_DEFECTO, maxima = null } = {}) {
  if (tr.v != null) return tr.v;
  const tope = maxima ?? Infinity;
  if (esUrbana(tr)) return velocidadTramo(tr, tope);
  return Math.min(tope, Math.max(VEL_MIN, limiteTramo(tr) * (relativa / 100)));
}

/**
 * LEGADO, solo para llamadas de antes de la velocidad relativa (la rama de `simular` sin `velocidad`, la calibración externa y las pruebas de paridad):
 * el antiguo modo «personalizado». `crucero` con tope en el límite (`velocidadTramo`) y, si pasa de 120, el exceso se suma como margen a cada límite
 * (crucero 130 → 130 donde el límite es 120, 110 donde es 100); la ciudad es `velocidadTramo`. Hasta 120 equivale a `velocidadRelativa` con 100 % y esa máxima. No se ofrece en la página.
 */
export function velocidadCruceroLegado(tr, crucero) {
  if (!Number.isFinite(crucero)) throw new Error("Falta la velocidad de crucero.");
  if (tr.v != null) return tr.v;
  if (esUrbana(tr)) return velocidadTramo(tr, crucero);
  return velocidadTramo(tr, crucero) + Math.max(0, crucero - 120);
}

/**
 * Velocidad de un tramo según `vel`: `{ relativa, maxima, despacioPct }` (ver `velocidadRelativa`) o, legado, `{ crucero, despacioPct }` (ver `velocidadCruceroLegado`).
 * `despacioPct` (solo la palanca «más despacio» del veredicto) multiplica la velocidad por `1 − despacioPct/100` en autovía y carretera, sin bajar de 30 km/h;
 * la ciudad y `tr.v` no cambian.
 */
export function velocidadElegida(tr, vel = {}) {
  const v = "crucero" in vel ? velocidadCruceroLegado(tr, vel.crucero) : velocidadRelativa(tr, vel);
  const d = vel.despacioPct ?? 0;
  if (d > 0 && tr.v == null && !esUrbana(tr) && v > VEL_MIN_PALANCA) return Math.max(VEL_MIN_PALANCA, v * (1 - d / 100));
  return v;
}

/**
 * Los modos de antes (ahorro / normal / rápido / personalizado) como velocidad relativa y máxima. Función única de migración: la usan el formulario guardado,
 * `normalizarEntrada` (llamadas antiguas con `modo` y `crucero`) y las pruebas. `modo` ausente: un `crucero` suelto es «personalizado» (formularios de antes de los modos) y,
 * sin nada, «normal». Un valor desconocido da los de por defecto (100 %, sin máxima). `crucero` puede venir como texto («115», «115,5»).
 *   normal → 100 % · ahorro → 92 % · rápido → 108 % · personalizado hasta 120 → 100 % con esa máxima (mismos resultados) ·
 *   personalizado por encima de 120 → crucero / 120 × 100 redondeado, sin máxima (aproximado: antes el exceso se sumaba en km/h a cada límite).
 */
export const MODOS_LEGADO = ["ahorro", "normal", "rapido", "personalizado"];
export function velocidadDeModoLegado({ modo, crucero } = {}) {
  const defecto = { relativa: RELATIVA_DEFECTO, maxima: null };
  const c = typeof crucero === "string" ? (crucero.trim() === "" ? null : Number(crucero.replace(",", "."))) : crucero ?? null;
  const m = modo === undefined || modo === null || modo === "" ? (c !== null ? "personalizado" : "normal") : modo;
  if (m === "ahorro") return { relativa: 92, maxima: null };
  if (m === "rapido") return { relativa: 108, maxima: null };
  if (m === "personalizado") {
    if (typeof c !== "number" || !Number.isFinite(c)) return defecto;
    return c <= 120 ? { relativa: RELATIVA_DEFECTO, maxima: c } : { relativa: Math.round((c / 120) * 100), maxima: null };
  }
  return defecto; // «normal» y lo desconocido
}

// Ruta sintética recta para pruebas: pendiente uniforme dhTotal/km, altitud desde alt0. `v` opcional fija la velocidad.
export function tramosSinteticos(km, { clase = "autopista", alt0 = 0, dhTotal = 0, rumbo = 0, vEstimada = 100, v } = {}) {
  const n = Math.max(1, redondeo((km * 1000) / TRAMO_M, 0));
  const L = (km * 1000) / n;
  const dh = dhTotal / n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const tr = {
      km0: (i * L) / 1000, L, dh, alt: alt0 + dh * (i + 0.5), rumbo, clase,
      vLimite: null, vEstimada, lat: 40.0, lon: -3.0, via: "sintética",
    };
    if (v !== undefined) tr.v = v;
    out.push(tr);
  }
  return out;
}

// Meteo constante (pruebas y modo manual): mismo contrato que las de meteo.js
export function meteoFija({ T = 15, v = 0, d = 0, p = 0 } = {}) {
  const w = { T, v, d, p };
  return { fuente: "manual", orientativo: false, avisos: [], en: () => w };
}

const vEstimadaValida = (x) => typeof x === "number" && Number.isFinite(x) && x > 0;

// `velocidad` = { relativa, maxima, despacioPct } (ver velocidadElegida); sin él se usa `crucero` por la rama legado de velocidadCruceroLegado (paridad con el Python).
export function simular({ tramos, P, crucero, velocidad, meteo, salidaMs, soc0, masaKg, dT = 0, dVientoKmh = 0, factorConsumo = 1 }) {
  const vel = velocidad ?? { crucero };
  const m = masaKg ?? masa(P);
  const bat = P.bateria_util;
  const f = factorConsumo;
  let kwh = (soc0 / 100.0) * bat;
  let tCond = 0.0;
  let tLento = 0.0; // tiempo al ritmo habitual de cada vía (solo tiempo: no toca energía ni batería)
  const tNodo = [0]; // segundos de conducción acumulados en cada nodo (n+1 valores), como socNodo y kmNodo
  const socNodo = [soc0];
  const filas = [];
  const tot = { aero: 0.0, rodadura: 0.0, pendiente: 0.0, electronica: 0.0, clima: 0.0, frio_bateria: 0.0 };
  let regen = 0.0, trac = 0.0, sube = 0.0, baja = 0.0;

  for (const tr of tramos) {
    const eta = salidaMs + tCond * 1000;
    const kmMid = tr.km0 + tr.L / 2000;
    const w = meteo.en(kmMid, eta);
    const T = w.T + dT;
    const hw = vientoEnContraKmh(w.v, w.d, tr.rumbo) + dVientoKmh;
    const vKmh = velocidadElegida(tr, vel);
    const v = vKmh / 3.6;
    const L = tr.L;
    const t = L / v;
    // Tiempo «lento»: a min(velocidad usada, velocidad típica del servicio de rutas, `vEstimada`) si ésta es positiva; con `tr.v` forzado (paridad) o sin dato, la usada
    tLento += tr.v == null && vEstimadaValida(tr.vEstimada) ? L / (Math.min(vKmh, tr.vEstimada) / 3.6) : t;
    const rho = densidadAire(tr.alt, T);
    const vAire = v + (P.viento_factor_altura * hw) / 3.6;
    const crr = P.crr * (w.p >= P.lluvia_umbral_mm_h ? P.lluvia_factor_crr : 1.0);
    const th = Math.atan2(tr.dh, L);
    const pAero = 0.5 * rho * P.cda * vAire * Math.abs(vAire) * v;
    const pRod = crr * m * G * Math.cos(th) * v;
    const pPen = m * G * Math.sin(th) * v;
    const pW = pAero + pRod + pPen;
    let eAe, eRo, ePe, eFr;
    if (pW > 0) {
      const ef = 1.0 / P.eta_traccion;
      const cf = 1.0 + (P.k_bat_frio * Math.max(0.0, P.bat_frio_t_ref - T)) / P.bat_frio_escala;
      eAe = (pAero * t * ef) / 3.6e6;
      eRo = (pRod * t * ef) / 3.6e6;
      ePe = (pPen * t * ef) / 3.6e6;
      eFr = ((pW * t * ef) / 3.6e6) * (cf - 1.0);
      trac += ((pW * t * ef) / 3.6e6) * cf * f;
    } else {
      eAe = (pAero * t * P.eta_regen) / 3.6e6;
      eRo = (pRod * t * P.eta_regen) / 3.6e6;
      ePe = (pPen * t * P.eta_regen) / 3.6e6;
      eFr = 0.0;
      regen += (-pW * t * P.eta_regen) / 3.6e6;
    }
    const pCal = Math.min(P.calef_cap_kw, P.k_calef * Math.max(0.0, P.calef_t_ref - T));
    const pAir = Math.min(P.aire_cap_kw, P.k_aire * Math.max(0.0, T - P.aire_t_ref));
    const h = t / 3600;
    const eEle = P.aux_base_kw * h;
    const eCli = (pCal + pAir) * h;
    // factorConsumo (usuario, 27-nov) multiplica lo que se gasta: tracción, electrónica y clima.
    // La recuperación en bajada no se multiplica (un coche que gasta más no recupera más).
    const fm = pW > 0 ? f : 1;
    const cAe = eAe * fm, cRo = eRo * fm, cPe = ePe * fm, cFr = eFr * fm, cEle = eEle * f, cCli = eCli * f;
    const e = cAe + cRo + cPe + cFr + cEle + cCli;
    tot.aero += cAe;
    tot.rodadura += cRo;
    tot.pendiente += cPe;
    tot.frio_bateria += cFr;
    tot.electronica += cEle;
    tot.clima += cCli;
    kwh = Math.min(bat, kwh - e);
    tCond += t;
    tNodo.push(tCond);
    sube += Math.max(0.0, tr.dh);
    baja += Math.max(0.0, -tr.dh);
    socNodo.push((kwh / bat) * 100);
    filas.push({ e, T, hw, v: vKmh, lluvia: w.p, viento: w.v, vientoDesde: w.d, rumbo: tr.rumbo, alt: tr.alt });
  }

  const ultimo = tramos[tramos.length - 1];
  const km = ultimo.km0 + ultimo.L / 1000;
  let eTot = 0;
  for (const fila of filas) eTot += fila.e;
  let iMin = 0;
  for (let k = 1; k < socNodo.length; k++) if (socNodo[k] < socNodo[iMin]) iMin = k;
  const kmNodo = tramos.map((tr) => tr.km0);
  kmNodo.push(km);
  const tCondH = tCond / 3600;
  return {
    km, tCondH, tCondLentoH: tLento / 3600, tNodo, kwh: eTot, kwh100: (eTot / km) * 100, velMedia: km / tCondH,
    socFin: socNodo[socNodo.length - 1], socMin: socNodo[iMin], kmSocMin: kmNodo[iMin],
    desglose: tot, regenKwh: regen, traccionKwh: trac, subidaM: sube, bajadaM: baja,
    socNodo, kmNodo, filas, salidaMs, llegadaMs: salidaMs + tCond * 1000,
  };
}

// Primer km en que la batería baja de `umbral` % (null si no baja)
export function cruceSoc(res, umbral) {
  const s = res.socNodo, k = res.kmNodo;
  for (let i = 1; i < s.length; i++) {
    if (s[i] < umbral && umbral <= s[i - 1]) {
      const fr = (s[i - 1] - umbral) / (s[i - 1] - s[i]);
      return k[i - 1] + fr * (k[i] - k[i - 1]);
    }
  }
  return s[0] < umbral ? k[0] : null;
}

// kWh/100 km en la batería sobre una recta llana sintética (pruebas y calibración)
export function consumoLlano(P, vKmh, T, { alt = 0, km = 100, clase = "autopista", masaKg, vientoKmh = 0, desde = 0, rumbo = 0, lluvia = 0 } = {}) {
  const tramos = tramosSinteticos(km, { clase, alt0: alt, rumbo, v: vKmh });
  const r = simular({
    tramos, P, crucero: vKmh, meteo: meteoFija({ T, v: vientoKmh, d: desde, p: lluvia }),
    salidaMs: Date.UTC(2026, 11, 1, 8, 0), soc0: 100, masaKg: masaKg ?? masa(P),
  });
  return r.kwh100;
}
