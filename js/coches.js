// Elegir coche en la ficha «Mi coche» (decisión del usuario, 28-nov): Marca → Modelo → Versión → Año, con selectores encadenados de un listado cerrado de eléctricos de
// batería matriculados en España desde 2020 (datos/vehiculos_es.json, que genera tools/matriculaciones.mjs desde los microdatos de matriculaciones de la DGT).
// Funciones puras, sin DOM ni red: la página (app.js) las usa con sus campos. Ver docs/CONTRATO.md § Mi coche.
import { consumoRefMotor, autonomiaReferencia, CONSUMO_REF_WH_KM, FACTOR_LIMITES, LIMITES, ID_DEFECTO, REF_VELOCIDAD_KMH, RANGO_HABITUAL_CONSUMO } from "./coche.js";
import { numeroCorto } from "./vista.js";

/** Atribución obligatoria de los datos de la lista (DGT) y de la batería y carga aproximadas (Open EV Data, MIT): el pie de la página. */
export const ATRIBUCION_DGT = "Vehículos matriculados: DGT (microdatos de matriculaciones)";
export const ATRIBUCION_OPEN_EV = "Open EV Data (github.com/KilowattApp/open-ev-data), MIT";

/** Minúsculas, sin acentos y con los espacios normalizados: la clave con la que se comparan dos textos de marca, modelo o versión. */
export const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Marca + modelo + versión normalizados (sin el año): cuándo dos entradas de tools/coches.mjs (Open EV Data) son el mismo coche. */
export const claveCoche = (c) => [c.marca, c.modelo, c.version].map(normalizar).join("|");

const slug = (s) => normalizar(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** El id de un grupo de la lista: marca, modelo, kW, autonomía y consumo («toyota-c-hr-167-605-134»). No se guarda en el JSON: sale de sus campos. */
export const idGrupo = (g) => `${slug(g.marca)}-${slug(g.modelo)}-${g.kw}-${g.km ?? "x"}-${g.wh ?? "x"}`;

// Tracción: «4x4» para AWD o doble motor, «4x2» para delantera o trasera; si no se sabe, null (no se adivina).
const RE_4X4 = /(?:^|[^a-z0-9])(?:awd|4wd|4x4|4matic\+?|quattro|xdrive|4motion|e-?4orce|dual motor)(?![a-z0-9])/;
const RE_4X2 = /(?:^|[^a-z0-9])(?:rwd|fwd|2wd|4x2|[se]drive\d*)(?![a-z0-9])/;
/** La tracción que dice un texto («Long Range AWD» → «4x4», «Long Range 2WD» → «4x2», «IX1 EDRIVE20» → «4x2»); null si no dice ninguna o dice las dos. */
export function traccionDeTexto(texto) {
  const t = normalizar(texto);
  const a = RE_4X4.test(t), b = RE_4X2.test(t);
  if (a === b) return null;
  return a ? "4x4" : "4x2";
}

/** Etiqueta técnica de un grupo: «4x4 · 250 kW · 510 km» (sin tracción si no se sabe; sin autonomía si falta). */
export function etiquetaTecnica(g) {
  const km = g.km == null ? null : g.kmMax != null && g.kmMax !== g.km ? `${numeroCorto(g.km)}–${numeroCorto(g.kmMax)} km` : `${numeroCorto(g.km)} km`;
  return [g.traccion, g.kwRango ? null : `${numeroCorto(g.kw)} kW`, km].filter(Boolean).join(" · ");
}

/**
 * Los años de venta de una versión, para la etiqueta del selector: «2021–2023»; «2021» si es uno solo; «desde 2026» si el último año con datos es `anioFinal`
 * (el año de `datosHasta` del JSON: sigue a la venta). Vacío si no hay años.
 */
export function textoAnios(anios, anioFinal = null) {
  if (!Array.isArray(anios) || !anios.length) return "";
  const primero = Math.min(...anios), ultimo = Math.max(...anios);
  if (anioFinal != null && ultimo >= anioFinal) return `desde ${primero}`;
  return primero === ultimo ? String(primero) : `${primero}–${ultimo}`;
}

/**
 * Índice del listado cerrado (`vehiculos` de datos/vehiculos_es.json). Todo se compara sin mayúsculas ni acentos; lo que se ofrece al usuario es la grafía del fichero.
 * `anioFinal`: el último año con datos (el de `datosHasta`), para el «desde AAAA» de las versiones; `idsFusionados`: id viejo → id nuevo de los grupos que la herramienta juntó
 * (una ficha guardada con un id viejo sigue valiendo; si el id es también el de un grupo vivo, manda el vivo).
 * → { marcas(), modelos(marca), anios(marca, modelo), versiones(marca, modelo, anio?), grupo(id), buscar(marca, modelo, id) }
 */
export function indexarVehiculos(vehiculos, { anioFinal = null, idsFusionados = {} } = {}) {
  const marcas = new Map();
  const porId = new Map();
  for (const v of Array.isArray(vehiculos) ? vehiculos : []) {
    if (!v?.marca || !v?.modelo || !Number.isFinite(v.kw) || !Array.isArray(v.anios) || !v.anios.length) continue;
    const g = { ...v, id: idGrupo(v) };
    if (porId.has(g.id)) continue; // un id repetido no se ofrece dos veces (el informe de la herramienta lo avisa)
    porId.set(g.id, g);
    const km = normalizar(g.marca), kmo = normalizar(g.modelo);
    if (!marcas.has(km)) marcas.set(km, { nombre: g.marca, modelos: new Map() });
    const m = marcas.get(km);
    if (!m.modelos.has(kmo)) m.modelos.set(kmo, { nombre: g.modelo, grupos: [] });
    m.modelos.get(kmo).grupos.push(g);
  }
  const ordenar = (a, b) => a.localeCompare(b, "es", { sensitivity: "base", numeric: true });
  const modelosDe = (marca) => marcas.get(normalizar(marca))?.modelos;
  return {
    /** Marcas, en orden alfabético. */
    marcas: () => [...marcas.values()].map((m) => m.nombre).sort(ordenar),
    /** Modelos de una marca (vacío si no se conoce). */
    modelos: (marca) => [...(modelosDe(marca)?.values() ?? [])].map((m) => m.nombre).sort(ordenar),
    /** Los años de matriculación de un modelo (la unión de los de sus versiones), del más reciente al más antiguo. */
    anios(marca, modelo) {
      const m = modelosDe(marca)?.get(normalizar(modelo));
      return m ? [...new Set(m.grupos.flatMap((g) => g.anios))].sort((a, b) => b - a) : [];
    },
    /**
     * Versiones de un modelo: [{ id, etiqueta, etiquetaAnios, grupo }]. `etiqueta` es lo que se guarda en la ficha; `etiquetaAnios` es lo que se ve en el selector, con los años de
     * venta detrás («· 2021–2023», «· desde 2026»). Con `anio`, solo las versiones con matriculaciones ese año. Con nombre comercial propio, ese nombre («Electric 250 · 77 kWh · 4x2»); si no, la etiqueta técnica
     * («4x4 · 250 kW · 510 km»). Dos del mismo modelo con la misma etiqueta se distinguen por el consumo WLTP («· 138 Wh/km»), y si aun así coinciden, por las matriculaciones.
     */
    versiones(marca, modelo, anio = null) {
      const m = modelosDe(marca)?.get(normalizar(modelo));
      if (!m) return [];
      const base = m.grupos.filter((g) => anio == null || g.anios.includes(Number(anio))).map((g) => ({ id: g.id, grupo: g, etiqueta: g.version ?? etiquetaTecnica(g) }));
      const cuenta = (campo) => base.reduce((c, x) => c.set(x.etiqueta, (c.get(x.etiqueta) ?? 0) + 1), new Map());
      let c = cuenta();
      for (const x of base) if (c.get(x.etiqueta) > 1) x.etiqueta += ` · ${x.grupo.wh != null ? `${numeroCorto(x.grupo.wh)} Wh/km` : "consumo sin dato"}`;
      c = cuenta();
      for (const x of base) if (c.get(x.etiqueta) > 1) x.etiqueta += ` · ${numeroCorto(x.grupo.n)} matric.`;
      for (const x of base) x.etiquetaAnios = [x.etiqueta, textoAnios(x.grupo.anios, anioFinal)].filter(Boolean).join(" · ");
      return base.sort((a, b) => a.grupo.kw - b.grupo.kw || (a.grupo.km ?? 0) - (b.grupo.km ?? 0) || (a.grupo.wh ?? 0) - (b.grupo.wh ?? 0) || ordenar(a.etiqueta, b.etiqueta));
    },
    /** El grupo con ese id (vivo, o viejo de un grupo juntado), o null. */
    grupo: (id) => porId.get(id) ?? porId.get(idsFusionados?.[id]) ?? null,
    /** El grupo de ese modelo con ese id, o null (el id tiene que ser de esa marca y ese modelo). */
    buscar(marca, modelo, id) {
      const g = porId.get(id) ?? porId.get(idsFusionados?.[id]);
      return g && normalizar(g.marca) === normalizar(marca) && normalizar(g.modelo) === normalizar(modelo) ? g : null;
    },
  };
}

/**
 * Batería que cuadra con la autonomía y el consumo WLTP de un grupo (decisión del usuario, 11-dic-2026): autonomía WLTP × consumo WLTP ÷ batería tiene que estar entre
 * COCIENTE_BATERIA[0] y COCIENTE_BATERIA[1]. Por debajo de 0,98 la batería anotada sería más grande de lo que el WLTP necesita (el coche gastaría más energía de la que cabe
 * en el consumo declarado); por encima de 1,30 es más pequeña de lo que el WLTP exige (típico: la batería de otra versión del mismo modelo). La usan la herramienta que
 * genera la lista (tools/matriculaciones.mjs) y la página («Mi coche»), para que las dos digan lo mismo.
 */
export const COCIENTE_BATERIA = [0.98, 1.30];

/**
 * ¿Cuadra la batería `bateriaKwh` con el grupo `g`? true / false; null si no se puede decir (falta la autonomía o el consumo WLTP del grupo, o la batería no es un número
 * positivo). En un grupo juntado con autonomía en rango (`kmMax`) se usa `km`, la menor.
 */
export function bateriaCuadra(g, bateriaKwh) {
  const km = g?.km, wh = g?.wh;
  if (![km, wh, bateriaKwh].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) return null;
  const cociente = (km * wh) / 1000 / bateriaKwh;
  return cociente >= COCIENTE_BATERIA[0] && cociente <= COCIENTE_BATERIA[1];
}

/**
 * Divisor de la batería sugerida cuando el grupo no trae ninguna: autonomía × consumo WLTP ÷ 1,20. El cociente de los coches de la lista va de 0,98 a 1,30: dividir por
 * 1,20 (y no por 1,14, el centro) tira a una batería algo MENOR que la verdadera, que es el lado seguro: la app avisaría de una llegada con menos margen del que hay,
 * no con más.
 */
export const DIVISOR_BATERIA_SUGERIDA = 1.20;

/** La batería sugerida (kWh, entera) para un grupo sin ella: km × wh ÷ 1000 ÷ 1,20. null si no hay autonomía y consumo WLTP, o si sale fuera de los límites de la ficha. */
export function bateriaSugerida(g) {
  if (!(Number.isFinite(g?.km) && g.km > 0 && Number.isFinite(g?.wh) && g.wh > 0)) return null;
  const kwh = Math.round((g.km * g.wh) / 1000 / DIVISOR_BATERIA_SUGERIDA);
  return kwh >= LIMITES.bateriaKwh[0] && kwh <= LIMITES.bateriaKwh[1] ? kwh : null;
}

/** Marcas del grupo Toyota: su consumo WLTP de la lista queda bajo frente al uso real en autopista, y su referencia conserva el cociente con el C-HR+ (CONSUMO_REF_WH_KM). */
const MARCAS_COMO_CHR = new Set(["toyota", "lexus", "subaru"]);
/**
 * Consumo de referencia de las demás marcas = 1,20 × su consumo WLTP (Wh/km). Antes se usaba para todos el cociente con el C-HR+ (WLTP ÷ 134), y eso sobrestimaba el consumo
 * de los otros coches; el grupo Toyota (Toyota, Lexus, Subaru) lo conserva porque sus cifras WLTP sí quedan bajas frente al uso real en autopista.
 */
export const FACTOR_REFERENCIA_WLTP = 1.20;

/**
 * Consumo de referencia sugerido (Wh/km a 110 km/h, en llano y a 23 °C, entero) para un grupo de la lista: Toyota, Lexus y Subaru, consumoRefMotor(P) × WLTP ÷ 134 (el C-HR+
 * de 134 Wh/km da 180); el resto, 1,20 × WLTP; acotado a los límites de la ficha. null si el grupo no trae consumo WLTP (lo escribe el usuario).
 */
export function referenciaDeGrupo(g, P) {
  const bruto = referenciaBruta(g, P);
  return bruto == null ? null : Math.min(LIMITES.consumoRef[1], Math.max(LIMITES.consumoRef[0], bruto));
}
/** La sugerencia antes de acotarla (entera), o null sin consumo WLTP: si pasa del máximo de la ficha, el coche gasta más de lo que la calculadora admite. */
function referenciaBruta(g, P) {
  if (!(Number.isFinite(g?.wh) && g.wh > 0)) return null;
  return Math.round(MARCAS_COMO_CHR.has(normalizar(g.marca)) ? (consumoRefMotor(P) * g.wh) / CONSUMO_REF_WH_KM : FACTOR_REFERENCIA_WLTP * g.wh);
}

/**
 * Lo que rellena un grupo en la ficha: { bateriaKwh (null = sin dato), bateriaAprox (true si es la sugerida con la autonomía y el consumo WLTP), cargaMaxKw (null = sin dato: el
 * usuario la escribe), consumoRef (null = sin consumo), textoReferencia (la línea bajo el consumo), version, texto }. `texto` dice de dónde sale la batería y la carga: dato
 * propio, aproximado de Open EV Data, calculado con el WLTP o «escríbela tú». `P` son los parámetros del C-HR+ (de ellos sale el consumo de referencia de los Toyota).
 */
export function datosDeGrupo(g, P) {
  const consumoRef = referenciaDeGrupo(g, P);
  const cargaMaxKw = Number.isFinite(g.cargaMaxKw) ? g.cargaMaxKw : null;
  let bateriaKwh = Number.isFinite(g.bateriaKwh) ? g.bateriaKwh : null;
  let bateriaAprox = false;
  const partes = [];
  if (g.origen === "propio") {
    partes.push(`Datos propios revisados${g.fecha ? ` (${g.fecha})` : ""}: batería ${numeroCorto(bateriaKwh)} kWh${cargaMaxKw != null ? ` y carga ${numeroCorto(cargaMaxKw)} kW` : ""}.`);
    if (cargaMaxKw == null) partes.push("Potencia de carga sin dato: escríbela tú.");
  } else if (bateriaKwh != null) {
    partes.push(`Batería ${numeroCorto(bateriaKwh)} kWh${cargaMaxKw != null ? ` y carga ${numeroCorto(cargaMaxKw)} kW` : ""} aproximadas, de Open EV Data: compruébalas.`);
    if (cargaMaxKw == null) partes.push("Potencia de carga sin dato: escríbela tú.");
  } else if ((bateriaKwh = bateriaSugerida(g)) != null) {
    bateriaAprox = true;
    partes.push("Batería aproximada de esta versión, calculada con su autonomía y su consumo WLTP: compruébala.");
    partes.push("Potencia de carga sin dato: escríbela tú.");
  } else {
    partes.push("Batería y potencia de carga sin dato: escríbelas tú.");
  }
  // el grupo del C-HR+ de por defecto no es aproximado: su referencia sale de viajes reales
  const textoReferencia = consumoRef == null ? "Consumo de referencia sin dato: escríbelo tú."
    : idGrupo(g) === ID_DEFECTO ? `Sugerido: ${numeroCorto(consumoRef)} Wh/km, contrastado con viajes reales.`
      : `Sugerido para tu coche: ${numeroCorto(consumoRef)} Wh/km, calculado con su consumo WLTP (aproximado).${referenciaBruta(g, P) > LIMITES.consumoRef[1] ? ` Es el máximo que admite la calculadora: tu coche probablemente gasta más y llegarás con menos batería de la que dice.` : ""}`;
  return { bateriaKwh, bateriaAprox, cargaMaxKw, consumoRef, textoReferencia, version: g.version ?? etiquetaTecnica(g), texto: partes.join(" ") };
}

/** Los acabados que admite un grupo (lista cerrada de datos/coches_propios.json: p. ej. ["Advance"]); [] si no tiene (el campo no se ofrece). */
export const acabadosDeGrupo = (g) => (Array.isArray(g?.acabados) ? g.acabados.filter((a) => typeof a === "string" && a.trim()) : []);
/** El acabado si sigue en la lista de ese grupo; si no (ficha de antes, acabado retirado, grupo sin acabados), "" = «Sin indicar». */
export const acabadoVigente = (g, acabado) => (typeof acabado === "string" && acabadosDeGrupo(g).includes(acabado) ? acabado : "");

/**
 * El grupo del listado al que corresponde una ficha, o null: la ficha tiene que llevar el `id` de un grupo que sigue en el listado y que coincide con su marca y su modelo.
 * Las fichas de antes (texto libre, sin `id`), las de un grupo que ya no está (el listado se regenera) y la ausencia de listado no valen: hay que volver a elegir el coche.
 */
export function grupoDeFicha(indice, coche) {
  return indice && coche?.id ? indice.buscar(coche.marca, coche.modelo, coche.id) : null;
}

/**
 * El consumo de referencia de la ficha cargada, según lo que había guardado (`guardada`) y el grupo del listado al que corresponde (su consumo sugerido, `referenciaDeGrupo`).
 * `leerCoche` ya convirtió lo guardado (una ficha de antes trae un factor, no un consumo); aquí se decide si manda la lista:
 *  - ficha v 3 con `consumoRefPropio`: el valor del usuario, que la lista no pisa nunca; sin él, sigue la sugerencia (que cambia si se actualiza la lista).
 *  - ficha v 2: con ajuste distinto de ×1 es lo que el usuario calibró (180 × su factor guardado × su ajuste, ya convertido, propio); con ajuste ×1 o sin él, sigue la sugerencia.
 *  - ficha de antes (sin `v`, con un factor escrito a mano): propio, salvo que coincida con lo que daba la lista entonces (180 × consumo WLTP ÷ 134 a 2 decimales).
 * Sin sugerencia (el grupo no trae consumo WLTP) la ficha queda como está. Una ficha sin grupo (manual) no pasa por aquí: se queda con lo guardado.
 */
export function conReferenciaDeLista(coche, guardada, grupo, P) {
  const sugerida = referenciaDeGrupo(grupo, P);
  if (sugerida == null) return coche;
  const { consumoRefPropio: _p, ...resto } = coche;
  const sigueLaLista = { ...resto, consumoRef: sugerida };
  if (guardada?.v === 3 || guardada?.v === 2) return coche.consumoRefPropio ? coche : sigueLaLista;
  const factorDeAntes = Math.min(FACTOR_LIMITES[1], Math.max(FACTOR_LIMITES[0], Math.round((grupo.wh / CONSUMO_REF_WH_KM) * 100) / 100));
  return coche.consumoRef === Math.round(consumoRefMotor(P) * factorDeAntes) ? sigueLaLista : { ...resto, consumoRef: coche.consumoRef, consumoRefPropio: true };
}

/** «Autonomía a 110 km/h: 400 km (72 kWh ÷ 180 Wh/km).»; null si falta la batería o el consumo, o no valen. */
export function textoAutonomiaReferencia(bateriaKwh, consumoRef) {
  const km = autonomiaReferencia(bateriaKwh, consumoRef);
  return km == null ? null : `Autonomía a ${REF_VELOCIDAD_KMH} km/h: ${numeroCorto(km)} km (${numeroCorto(bateriaKwh)} kWh ÷ ${numeroCorto(consumoRef)} Wh/km).`;
}

/** Aviso (no impide guardar) bajo la batería escrita cuando no cuadra con la autonomía WLTP del grupo; null si cuadra o no se puede decir. */
export function avisoBateria(g, bateriaKwh) {
  return bateriaCuadra(g, bateriaKwh) === false ? `Con esta batería no cuadra la autonomía WLTP de tu coche (${numeroCorto(g.km)} km): compruébala.` : null;
}

/** Aviso (no impide guardar) si el consumo de referencia está fuera de lo habitual (RANGO_HABITUAL_CONSUMO); null si es habitual o no es un número. */
export function avisoConsumo(consumoRef) {
  const [min, max] = RANGO_HABITUAL_CONSUMO;
  if (!(Number.isFinite(consumoRef) && consumoRef > 0) || (consumoRef >= min && consumoRef <= max)) return null;
  return `Poco habitual: la mayoría de coches están entre ${min} y ${max} Wh/km. Compruébalo.`;
}

/** La línea viva bajo el consumo de referencia: el mismo valor en kWh/100 km, el aviso si es poco habitual y, si hay grupo, de dónde sale lo sugerido. null si no hay nada que decir. */
export function textoEstadoConsumo(consumoRef, textoReferencia = null) {
  const equivale = Number.isFinite(consumoRef) && consumoRef > 0 ? `Son ${numeroCorto(Math.round(consumoRef) / 10)} kWh/100 km.` : null;
  return [equivale, avisoConsumo(consumoRef), textoReferencia].filter(Boolean).join(" ") || null;
}
