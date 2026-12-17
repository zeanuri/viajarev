// Escenarios de un trayecto sin paradas y «¿llega?» (Plan 02). Ver docs/CONTRATO.md § Veredicto y § Plan 02.
// Dos escenarios: previsto (la meteo tal cual) y exigente (ADVERSO de contrato.js).
// «Llegar» = al llegar socFin ≥ minimo del usuario y en ningún punto socMin ≥ margen (10, 15 o 20 %, de los ajustes).
import { ADVERSO, MARGEN_DEFECTO } from "./contrato.js";
import { masa, simular } from "./motor.js";

const CENTRAL = { dT: 0, dVientoKmh: 0 };

function correr(a, soc0, esc) {
  return simular({
    tramos: a.tramos, P: a.P, velocidad: a.velocidad, meteo: a.meteo, salidaMs: a.salidaMs, soc0,
    masaKg: a.masaKg ?? masa(a.P), dT: esc.dT, dVientoKmh: esc.dVientoKmh, factorConsumo: a.factorConsumo ?? 1,
  });
}

const EPS = 1e-9;

/**
 * Lo que falta (puntos de %) para que un escenario «llegue»: al llegar `socFin ≥ minimo` y en ningún punto `socMin ≥ margen` (MARGEN_DEFECTO si no se da).
 * 0 si llega. Es lo que hay que añadir a la salida para cumplir las dos condiciones.
 */
export function falta({ socMin, socFin }, minimo = 0, margen = MARGEN_DEFECTO) {
  return Math.max(0, minimo - socFin, margen - socMin);
}

/** ¿Llega el escenario? (las dos condiciones; con una tolerancia de coma flotante). `margen` (10, 15 o 20 %) es el de los ajustes. */
export const llega = (r, minimo = 0, margen = MARGEN_DEFECTO) => falta(r, minimo, margen) <= EPS;

/**
 * Los dos escenarios de un trayecto SIN paradas: `previsto` (la meteo tal cual) y `exigente` (ADVERSO: 5 °C menos y 10 km/h más de viento de cara).
 * Mismos argumentos que `simular` (tramos, P, velocidad, meteo, salidaMs, soc0, masaKg, factorConsumo). → { previsto, exigente }, cada uno el resultado de `simular`.
 * `soc0Exigente` (opcional) es la batería de salida del escenario exigente cuando difiere de la del previsto (la vuelta de una ida sin paradas encadena cada escenario con el suyo).
 */
export function simularEscenarios({ tramos, P, velocidad, meteo, salidaMs, soc0, soc0Exigente = soc0, masaKg, factorConsumo = 1 }) {
  const a = { tramos, P, velocidad, meteo, salidaMs, masaKg, factorConsumo };
  return { previsto: correr(a, soc0, CENTRAL), exigente: correr(a, soc0Exigente, ADVERSO) };
}
