// Veredicto de un trayecto o de un viaje (ida y vuelta): escenarios, hueco y palancas.
// Ver docs/CONTRATO.md § Veredicto. Dos escenarios: central (meteo tal cual) y adverso (ADVERSO de contrato.js).
// «Llegar» = al llegar socFin ≥ minimo del usuario y en ningún punto socMin ≥ MARGEN_RUTA (contrato.js).
import { ADVERSO, MARGEN_RUTA } from "./contrato.js";
import { masa, simular, velocidadElegida, DESPACIO_PCT } from "./motor.js";

const CENTRAL = { dT: 0, dVientoKmh: 0 };

// Velocidad del trayecto: `velocidad` { relativa, maxima }, o `crucero` suelto (llamadas de antes de la velocidad relativa: rama legado de motor.js)
const velocidadDe = (a) => a.velocidad ?? { crucero: a.crucero };
// palanca «más despacio»: un DESPACIO_PCT % menos de velocidad (× 0,9) en cada tramo de autovía y carretera, sin bajar de 30 km/h

function correr(a, soc0, esc, despacioPct = 0) {
  return simular({
    tramos: a.tramos, P: a.P, velocidad: { ...velocidadDe(a), despacioPct }, meteo: a.meteo, salidaMs: a.salidaMs, soc0,
    masaKg: a.masaKg ?? masa(a.P), dT: esc.dT, dVientoKmh: esc.dVientoKmh, factorConsumo: a.factorConsumo ?? 1,
  });
}

const EPS = 1e-9;

/**
 * Lo que falta (puntos de %) para que un escenario «llegue»: al llegar `socFin ≥ minimo` y en ningún punto `socMin ≥ MARGEN_RUTA`.
 * 0 si llega. Es lo que hay que añadir a la salida para cumplir las dos condiciones.
 */
export function falta({ socMin, socFin }, minimo = 0) {
  return Math.max(0, minimo - socFin, MARGEN_RUTA - socMin);
}

/** ¿Llega el escenario? (las dos condiciones; con una tolerancia de coma flotante). */
export const llega = (r, minimo = 0) => falta(r, minimo) <= EPS;

// % de salida que cumple las dos condiciones. Primera aproximación: soc0 + falta, exacta mientras la batería no
// toque el tope de bateria_util. Por encima de 100 % no hay nada que comprobar (el contrato admite valores > 100 y la
// simulación recorta a 100 en el primer tramo); por debajo se verifica simulando y se corrige si el tope, al
// regenerar en una bajada, mueve el resultado. El error es max(minimo − socFin, MARGEN_RUTA − socMin).
function salirConNecesario(a, esc, soc0, r, minimo) {
  let s = soc0 + Math.max(minimo - r.socFin, MARGEN_RUTA - r.socMin);
  if (s > 100) return s;
  const error = (x) => Math.max(minimo - x.socFin, MARGEN_RUTA - x.socMin);
  const e0 = error(correr(a, s, esc));
  if (Math.abs(e0) < 1e-9) return s;
  if (e0 > 0) {
    // Falta batería y s es una cota baja (el tope de 100 % solo resta efecto). Si ni con 100 % llega, devuelve > 100 (100 + lo que falta con 100 %);
    // si no, bisección entre s y 100: el punto de partida de un trayecto que empieza en bajada se atasca contra el tope y la iteración no avanza.
    const e100 = error(correr(a, 100, esc));
    if (e100 > EPS) return 100 + e100;
    let lo = s;
    let hi = 100;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (error(correr(a, mid, esc)) <= EPS) hi = mid; else lo = mid;
    }
    return hi;
  }
  for (let i = 0; i < 8; i++) {
    const x = correr(a, s, esc);
    const err = error(x);
    if (Math.abs(err) < 1e-9) break;
    s += err;
    if (s > 100) break;
  }
  return s;
}

// Evaluación con la salida de cada escenario por separado (la vuelta encadena central con central y adverso con adverso)
function evaluar(a, soc0Central, soc0Adverso) {
  const minimo = a.minimo ?? 0;
  const central = correr(a, soc0Central, CENTRAL);
  const adverso = correr(a, soc0Adverso, ADVERSO);
  let veredicto;
  if (llega(adverso, minimo)) veredicto = "sin_carga";
  else if (llega(central, minimo)) veredicto = "recomendada";
  else veredicto = "necesaria";
  const out = {
    central, adverso, veredicto,
    hueco: falta(central, minimo),
    salirCon: {
      central: salirConNecesario(a, CENTRAL, soc0Central, central, minimo),
      adverso: salirConNecesario(a, ADVERSO, soc0Adverso, adverso, minimo),
    },
  };
  if (veredicto !== "sin_carga") {
    const al100 = { central: correr(a, 100, CENTRAL), adverso: correr(a, 100, ADVERSO) };
    out.palancas = {
      salirCon100: {
        socMinCentral: al100.central.socMin, socFinCentral: al100.central.socFin,
        socMinAdverso: al100.adverso.socMin, socFinAdverso: al100.adverso.socFin,
      },
      masDespacio: null,
    };
    // Solo hay palanca si algún tramo de autovía o carretera cambia de velocidad (no con rutas solo urbanas ni con `v` fija)
    const vel = velocidadDe(a);
    if (a.tramos.some((tr) => velocidadElegida(tr, { ...vel, despacioPct: DESPACIO_PCT }) !== velocidadElegida(tr, vel))) {
      const lento = { central: correr(a, soc0Central, CENTRAL, DESPACIO_PCT), adverso: correr(a, soc0Adverso, ADVERSO, DESPACIO_PCT) };
      out.palancas.masDespacio = {
        pct: DESPACIO_PCT,
        socMinCentral: lento.central.socMin, socFinCentral: lento.central.socFin,
        socMinAdverso: lento.adverso.socMin, socFinAdverso: lento.adverso.socFin,
      };
    }
  }
  return out;
}

export function evaluarTrayecto(args) {
  return evaluar(args, args.soc0, args.soc0);
}

// ida y vuelta opcional; la vuelta sale con el socFin de la ida en cada escenario (su soc0 se ignora si viene).
// `socVuelta` (opcional, % de 0 a 100): «Salgo de vuelta con N %» — el usuario habrá cargado en el destino por su cuenta y la vuelta sale con
// ese % en los dos escenarios, sin depender de la ida. Sin él (null o ausente), todo como siempre. El 0 es un valor, no «vacío».
export function evaluarViaje({ ida, vuelta, socVuelta = null }) {
  const rIda = evaluarTrayecto(ida);
  const fijo = typeof socVuelta === "number" && Number.isFinite(socVuelta);
  const rVuelta = vuelta ? evaluar(vuelta, fijo ? socVuelta : rIda.central.socFin, fijo ? socVuelta : rIda.adverso.socFin) : null;
  return { ida: rIda, vuelta: rVuelta };
}
