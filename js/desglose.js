// «¿Por qué gasta más (o menos) que la referencia?»: el consumo de un trayecto, en el escenario central (el tiempo previsto), repartido en términos que suman.
// Sin DOM y sin red; la física no se toca: solo llama a `simular` varias veces. Contrato en docs/CONTRATO.md § Desglose del consumo.
//
// Atribución secuencial: se enciende UNA condición cada vez, siempre en este orden, y cada término es el consumo después del paso menos el de antes.
//   E0  el consumo de referencia de la ficha (Wh/km a 110 km/h constantes, en llano, a 23 °C, sin viento, con el peso por defecto): consumoRefMotor(P) × factorConsumo
//   E1  los tramos y las velocidades del trayecto, pero en llano (sin pendiente, altitud 0 m), a 23 °C, sin viento ni lluvia y con el peso por defecto → «velocidad y tipo de vía»
//   E2  con el peso real del viaje (ocupantes y equipaje)                                                                       → «ocupantes y equipaje»
//   E3  con las pendientes y las altitudes reales                                                                               → «desnivel y altitud»
//   E4  con la temperatura prevista en cada tramo y hora                                                                        → «frío» (o «calor»)
//   E5  con el viento previsto                                                                                                   → «viento» (puede ser negativo)
//   E6  con la lluvia prevista = el resultado central del trayecto                                                               → «lluvia»
// Los términos de la meteorología (frío, viento, lluvia) se miden además sobre E3: el % que añade el tiempo a lo que gastaría con buen tiempo.
//
// El orden importa (los términos no son independientes: el viento pesa más con el coche cargado, el frío más a velocidad alta), por eso está fijo.
import { masa, simular } from "./motor.js";
import { consumoRefMotor, REF_TEMPERATURA_C } from "./coche.js";
import { ADVERSO } from "./contrato.js";

/** Los términos de la lista, en el orden en que se atribuyen. `clave` es la de `terminos` de lo que devuelve `desgloseConsumo`. */
export const TERMINOS = [
  { clave: "velocidad", texto: "velocidad y tipo de vía" },
  { clave: "ocupantes", texto: "ocupantes y equipaje" },
  { clave: "desnivel", texto: "desnivel y altitud" },
  { clave: "temperatura", texto: "temperatura" }, // el texto real es «frío» o «calor» según el trayecto (`etiquetaTemperatura`)
  { clave: "viento", texto: "viento" },
  { clave: "lluvia", texto: "lluvia" },
];

/** Una meteo que devuelve lo mismo que `meteo` pero con la temperatura neutra y/o sin viento y/o sin lluvia. Solo expone `en` (lo único que lee `simular`). */
function meteoCon(meteo, { temperatura, viento, lluvia }) {
  return {
    en(km, instanteMs) {
      const w = meteo.en(km, instanteMs);
      return { ...w, T: temperatura ? w.T : REF_TEMPERATURA_C, v: viento ? w.v : 0, p: lluvia ? w.p : 0 };
    },
  };
}

/**
 * Reparte el consumo de un trayecto en el escenario `escenario` («previsto», por defecto: el central de siempre; o «exigente»: ADVERSO, 5 °C menos y 10 km/h más de viento de cara, también sobre
 * un tiempo manual). Mismos argumentos que `simular` (tramos, P, velocidad, meteo, salidaMs, soc0, masaKg, factorConsumo); `masaKg` es la real del viaje.
 * Con el exigente, el frío y el viento extra cuentan como parte de los términos «temperatura» y «viento» (la referencia y los términos de antes no los llevan).
 * → {
 *   E: [E0 … E6]            Wh/km en la batería de cada paso (E6 es el consumo central: kwh100 × 10),
 *   terminos: { velocidad, ocupantes, desnivel, temperatura, viento, lluvia }   Wh/km, sin redondear (suman E6 − E0),
 *   referencia: E0, total: E6,
 *   etiquetaTemperatura: "frío" | "calor" | "temperatura"   según la temperatura media del trayecto frente a los 23 °C de la referencia,
 *   tMedia: temperatura media del trayecto (°C),
 *   meteo: { base: E3, total: E6 − E3 }                    lo que añade el tiempo a lo que se gastaría con buen tiempo (ver `porcentajesMeteo`)
 * }
 */
export function desgloseConsumo({ tramos, P, velocidad, meteo, salidaMs, soc0, masaKg, factorConsumo = 1, escenario = "previsto" }) {
  const adv = escenario === "exigente" ? ADVERSO : { dT: 0, dVientoKmh: 0 };
  const f = factorConsumo;
  const llano = tramos.map((tr) => ({ ...tr, dh: 0, alt: 0 }));
  const masaDefecto = masa(P);
  const masaReal = masaKg ?? masaDefecto;
  const correr = (t, m, cond) => simular({
    tramos: t, P, velocidad: { ...velocidad, despacioPct: 0 }, meteo: meteoCon(meteo, cond), salidaMs, soc0, masaKg: m, factorConsumo: f,
    dT: cond.temperatura ? adv.dT : 0, dVientoKmh: cond.viento ? adv.dVientoKmh : 0,
  });
  const NADA = { temperatura: false, viento: false, lluvia: false };
  const E0 = consumoRefMotor(P) * f;
  const E1 = correr(llano, masaDefecto, NADA).kwh100 * 10;
  const E2 = correr(llano, masaReal, NADA).kwh100 * 10;
  const E3 = correr(tramos, masaReal, NADA).kwh100 * 10;
  const r4 = correr(tramos, masaReal, { ...NADA, temperatura: true });
  const E4 = r4.kwh100 * 10;
  const E5 = correr(tramos, masaReal, { temperatura: true, viento: true, lluvia: false }).kwh100 * 10;
  const E6 = correr(tramos, masaReal, { temperatura: true, viento: true, lluvia: true }).kwh100 * 10;
  const E = [E0, E1, E2, E3, E4, E5, E6];
  const terminos = { velocidad: E1 - E0, ocupantes: E2 - E1, desnivel: E3 - E2, temperatura: E4 - E3, viento: E5 - E4, lluvia: E6 - E5 };
  // Etiqueta del término de temperatura: por la temperatura MEDIA del trayecto (ponderada por tramo, la de la simulación con temperatura real) frente a los 23 °C de la referencia.
  // «Frío» si es menor, «calor» si es mayor; un término negativo con «frío» es posible (un poco por debajo de 23 °C el aire más denso pesa menos que lo que no se calienta).
  const tMedia = r4.filas.reduce((s, fila) => s + fila.T, 0) / r4.filas.length;
  const etiquetaTemperatura = tMedia < REF_TEMPERATURA_C - 0.5 ? "frío" : tMedia > REF_TEMPERATURA_C + 0.5 ? "calor" : "temperatura";
  return { E, terminos, referencia: E0, total: E6, etiquetaTemperatura, tMedia, meteo: { base: E3, total: E6 - E3 } };
}

/** Redondeo al entero más cercano, sin «-0». */
const entero = (x) => Math.round(x) + 0;

/**
 * Enteros que suman exactamente lo que se enseña: cada término redondeado y el resto del redondeo (la diferencia entre `round(total) − round(referencia)`
 * y la suma de los redondeados) sobre el término más grande. → { referencia, total, terminos: { velocidad, … } } todo en Wh/km enteros.
 */
export function enterosDelDesglose(d) {
  const referencia = entero(d.referencia);
  const total = entero(d.total);
  const claves = TERMINOS.map((t) => t.clave);
  const enteros = Object.fromEntries(claves.map((k) => [k, entero(d.terminos[k])]));
  const resto = total - referencia - claves.reduce((s, k) => s + enteros[k], 0);
  if (resto !== 0) {
    const mayor = claves.reduce((a, k) => (Math.abs(d.terminos[k]) > Math.abs(d.terminos[a]) ? k : a), claves[0]);
    enteros[mayor] += resto;
  }
  return { referencia, total, terminos: enteros };
}

/**
 * La parte del tiempo: % que añade (o quita) la meteorología a lo que gastaría con buen tiempo (E3), y lo que pesa cada término (frío, viento, lluvia), enteros.
 * → { total, frio, viento, lluvia } en %, o null si no hay base (E3 ≤ 0).
 */
export function porcentajesMeteo(d) {
  const base = d.meteo.base;
  if (!(base > 0)) return null;
  const p = (x) => entero((100 * x) / base);
  const partes = { temperatura: p(d.terminos.temperatura), viento: p(d.terminos.viento), lluvia: p(d.terminos.lluvia) };
  // las partes suman exactamente el total que se muestra: el resto del redondeo va a la de más peso (como en enterosDelDesglose)
  const total = p(d.meteo.total);
  const resto = total - partes.temperatura - partes.viento - partes.lluvia;
  if (resto !== 0) {
    const mayor = Object.keys(partes).reduce((a, k) => (Math.abs(d.terminos[k]) > Math.abs(d.terminos[a]) ? k : a), "temperatura");
    partes[mayor] += resto;
  }
  return { total, ...partes };
}
