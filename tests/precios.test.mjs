// Pruebas de los precios que dependen de la hora (hoy solo Eranovum; el resto, con objetos sintéticos): js/precios.js, el pago directo por potencia (js/censo.js), los festivos,
// los textos sin instante, los precios variables de Zunder (`preciosVariables`) y los datos. El plan con estos precios está en tests/carga.test.mjs («precios por hora»). Sin red.
//   node --test tests/precios.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import {
  errorPrecioHorario, esPrecioHorario, tarifaValida, precioMaximo, rangoPrecio, esFestivo, resolverPrecio, ETIQUETA_FESTIVO,
} from "../js/precios.js";
import { tarifaDe, precioDe, precioInfo, candidatos, claveTarifa, precioVariable } from "../js/carga.js";
import { indexarOperadores, cargadoresDeCenso, directoOperador, preciosDeOperador, variablesDeOperador } from "../js/censo.js";
import { cargarDatosCarga } from "../js/calculo.js";
import { textoParada, textoAlternativa, textoTotales, correoCargador, precioKwh, notaPrecioVariable, NB } from "../js/vista.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const leer = (ruta) => JSON.parse(readFileSync(join(raiz, ruta), "utf8"));
const OPERADORES = leer("datos/operadores.json");
const CARGADORES = leer("datos/cargadores.json");
const FESTIVOS = leer("datos/festivos.json");
const INDICE = indexarOperadores(OPERADORES);
const sn = (s) => s.replaceAll(NB, " ");

// Un precio horario con festivo (tipo «Zunder» del 1-dic-2026), SINTÉTICO: los datos ya no lo traen (Zunder tiene un precio aproximado único); sirve para probar el mecanismo
const ZUNDER = { porHora: [
  { de: 0, a: 8, precio: 0.55 }, { de: 8, a: 10, precio: 0.66 }, { de: 10, a: 14, precio: 0.69 },
  { de: 14, a: 18, precio: 0.66 }, { de: 18, a: 22, precio: 0.69 }, { de: 22, a: 24, precio: 0.66 },
], festivo: 0.55 };
const SOLO_BANDAS = { porHora: [{ de: 0, a: 9, precio: 0.46 }, { de: 9, a: 16, precio: 0.43 }, { de: 16, a: 24, precio: 0.46 }] };
const FEST = new Set(FESTIVOS.festivos);

// Instantes de Madrid (invierno = UTC+1, verano = UTC+2) como Date.UTC explícito
const invierno = (anio, mes, dia, h, min = 0) => Date.UTC(anio, mes - 1, dia, h - 1, min);
const verano = (anio, mes, dia, h, min = 0) => Date.UTC(anio, mes - 1, dia, h - 2, min);

// ------------------------------------------------------------------------------------------------ forma

test("un precio horario válido: tramos de 0 a 24 sin huecos ni solapes, en cualquier orden; festivo opcional", () => {
  assert.equal(errorPrecioHorario(ZUNDER), null);
  assert.equal(errorPrecioHorario(SOLO_BANDAS), null);
  assert.equal(errorPrecioHorario({ porHora: [{ de: 12, a: 24, precio: 0.6 }, { de: 0, a: 12, precio: 0.5 }] }), null, "desordenados");
  assert.equal(errorPrecioHorario({ porHora: [{ de: 0, a: 24, precio: 0.5 }] }), null);
  assert.ok(esPrecioHorario(ZUNDER));
  assert.equal(esPrecioHorario(0.55), false, "un número no es un objeto horario");
});

test("formas no válidas: cada una da su motivo y no vale como precio", () => {
  const caso = (x, re) => {
    assert.match(String(errorPrecioHorario(x)), re, JSON.stringify(x));
    assert.equal(esPrecioHorario(x), false);
    assert.equal(tarifaValida(x), null);
    assert.equal(resolverPrecio(x, Date.UTC(2026, 11, 14, 12)), null);
    assert.equal(precioMaximo(x), null);
    assert.equal(rangoPrecio(x), null);
  };
  caso(null, /no es un objeto/);
  caso([], /no es un objeto/);
  caso("0,55", /no es un objeto/);
  caso({}, /porHora/);
  caso({ porHora: [] }, /porHora/);
  caso({ porHora: "x" }, /porHora/);
  caso({ porHora: [{ de: 0, a: 24, precio: 0.5 }], extra: 1 }, /clave desconocida «extra»/);
  caso({ porHora: [{ de: 0, a: 24, precio: 0.5 }], festivo: 0 }, /festivo/);
  caso({ porHora: [{ de: 0, a: 24, precio: 0.5 }], festivo: "0.5" }, /festivo/);
  caso({ porHora: [{ de: 0, a: 12, precio: 0.5 }] }, /acaban a las 12 h, no a las 24/);
  caso({ porHora: [{ de: 1, a: 24, precio: 0.5 }] }, /hueco entre las 0 y las 1/);
  caso({ porHora: [{ de: 0, a: 10, precio: 0.5 }, { de: 12, a: 24, precio: 0.5 }] }, /hueco entre las 10 y las 12/);
  caso({ porHora: [{ de: 0, a: 12, precio: 0.5 }, { de: 10, a: 24, precio: 0.5 }] }, /se solapan/);
  caso({ porHora: [{ de: 0, a: 25, precio: 0.5 }] }, /horas no válidas/);
  caso({ porHora: [{ de: -1, a: 24, precio: 0.5 }] }, /horas no válidas/);
  caso({ porHora: [{ de: 5, a: 5, precio: 0.5 }] }, /horas no válidas/);
  caso({ porHora: [{ de: 0.5, a: 24, precio: 0.5 }] }, /horas no válidas/);
  caso({ porHora: [{ de: 0, a: 24, precio: 0 }] }, /precio positivo/);
  caso({ porHora: [{ de: 0, a: 24, precio: "0.5" }] }, /precio positivo/);
  caso({ porHora: [{ de: 0, a: 24 }] }, /precio positivo/);
  caso({ porHora: [7] }, /no es un objeto/);
});

test("tarifaValida: un número > 0 o un objeto horario válido; lo demás, null", () => {
  assert.equal(tarifaValida(0.55), 0.55);
  assert.equal(tarifaValida(ZUNDER), ZUNDER);
  for (const x of [0, -1, NaN, Infinity, "0,5", null, undefined, true]) assert.equal(tarifaValida(x), null, String(x));
});

// ------------------------------------------------------------------------------------------------ precio en un instante

test("Zunder: cada tramo, con su franja, en un día laborable de invierno (lunes 14-dic-2026)", () => {
  const en = (h, min = 0) => resolverPrecio(ZUNDER, invierno(2026, 12, 14, h, min), FEST);
  assert.deepEqual(en(0, 0), { precio: 0.55, franja: "de 0 a 8 h" });
  assert.deepEqual(en(7, 59), { precio: 0.55, franja: "de 0 a 8 h" }, "07:59 todavía es el tramo de la noche");
  assert.deepEqual(en(8, 0), { precio: 0.66, franja: "de 8 a 10 h" }, "08:00 empieza el siguiente: `de` incluida, `a` excluida");
  assert.deepEqual(en(9, 59), { precio: 0.66, franja: "de 8 a 10 h" });
  assert.deepEqual(en(10, 0), { precio: 0.69, franja: "de 10 a 14 h" });
  assert.deepEqual(en(13, 59), { precio: 0.69, franja: "de 10 a 14 h" });
  assert.deepEqual(en(14, 0), { precio: 0.66, franja: "de 14 a 18 h" });
  assert.deepEqual(en(17, 59), { precio: 0.66, franja: "de 14 a 18 h" });
  assert.deepEqual(en(18, 0), { precio: 0.69, franja: "de 18 a 22 h" });
  assert.deepEqual(en(22, 0), { precio: 0.66, franja: "de 22 a 24 h" });
  assert.deepEqual(en(23, 59), { precio: 0.66, franja: "de 22 a 24 h" });
});

test("sábado, domingo y festivo nacional entre semana: el precio festivo de todo el día; el lunes siguiente, el normal", () => {
  const sab = invierno(2026, 12, 12, 15); // sábado
  const dom = invierno(2026, 12, 13, 19); // domingo
  assert.deepEqual(resolverPrecio(ZUNDER, sab, FEST), { precio: 0.55, franja: ETIQUETA_FESTIVO });
  assert.deepEqual(resolverPrecio(ZUNDER, dom, FEST), { precio: 0.55, franja: "fin de semana o festivo" });
  assert.deepEqual(resolverPrecio(ZUNDER, invierno(2026, 12, 14, 15), FEST), { precio: 0.66, franja: "de 14 a 18 h" });
  // 6-ene-2027 es miércoles y está en la lista; 13-ene, no
  assert.equal(new Date(Date.UTC(2027, 0, 6, 12)).getUTCDay(), 3);
  assert.deepEqual(resolverPrecio(ZUNDER, invierno(2027, 1, 6, 15), FEST), { precio: 0.55, franja: ETIQUETA_FESTIVO });
  assert.deepEqual(resolverPrecio(ZUNDER, invierno(2027, 1, 13, 15), FEST), { precio: 0.66, franja: "de 14 a 18 h" });
  // la lista de festivos puede ser un Set o una lista; sin ella (o con una lista de otro año), el miércoles es un día normal
  assert.equal(resolverPrecio(ZUNDER, invierno(2027, 1, 6, 15), FESTIVOS.festivos).franja, ETIQUETA_FESTIVO);
  assert.equal(resolverPrecio(ZUNDER, invierno(2027, 1, 6, 15), null).franja, "de 14 a 18 h");
  assert.equal(resolverPrecio(ZUNDER, invierno(2027, 1, 6, 15)).franja, "de 14 a 18 h");
  assert.equal(resolverPrecio(ZUNDER, invierno(2027, 1, 6, 15), new Set(["2026-12-25"])).franja, "de 14 a 18 h");
  assert.equal(resolverPrecio(ZUNDER, invierno(2026, 12, 12, 15), null).franja, ETIQUETA_FESTIVO, "sin lista, el fin de semana cuenta igual");
  assert.equal(esFestivo(invierno(2026, 12, 14, 12), undefined), false);
  assert.equal(esFestivo(invierno(2026, 12, 12, 12), "no es una lista"), true);
});

test("sin `festivo`, los tramos valen todos los días (Eranovum, también sábados, domingos y festivos)", () => {
  assert.deepEqual(resolverPrecio(SOLO_BANDAS, invierno(2026, 12, 12, 12), FEST), { precio: 0.43, franja: "de 9 a 16 h" }, "sábado, horario solar");
  assert.deepEqual(resolverPrecio(SOLO_BANDAS, invierno(2026, 12, 25, 20), FEST), { precio: 0.46, franja: "de 16 a 24 h" }, "Navidad");
  assert.deepEqual(resolverPrecio(SOLO_BANDAS, invierno(2026, 12, 14, 8, 59), FEST), { precio: 0.46, franja: "de 0 a 9 h" });
  assert.deepEqual(resolverPrecio(SOLO_BANDAS, invierno(2026, 12, 14, 9, 0), FEST), { precio: 0.43, franja: "de 9 a 16 h" });
});

test("hora de Madrid, no la del ordenador: el mismo instante UTC cae en tramos distintos en invierno y en verano, y la medianoche cambia de día en Madrid", () => {
  // 12:30 UTC: 13:30 en invierno (tramo de 10 a 14) y 14:30 en verano (de 14 a 18)
  assert.deepEqual(resolverPrecio(ZUNDER, Date.UTC(2027, 0, 13, 12, 30), FEST), { precio: 0.69, franja: "de 10 a 14 h" });
  assert.deepEqual(resolverPrecio(ZUNDER, Date.UTC(2027, 6, 14, 12, 30), FEST), { precio: 0.66, franja: "de 14 a 18 h" });
  assert.deepEqual(resolverPrecio(ZUNDER, verano(2027, 7, 14, 7, 59), FEST), { precio: 0.55, franja: "de 0 a 8 h" });
  assert.deepEqual(resolverPrecio(ZUNDER, verano(2027, 7, 14, 8, 0), FEST), { precio: 0.66, franja: "de 8 a 10 h" });
  // viernes 23:30 UTC en invierno = sábado 00:30 en Madrid → fin de semana; en verano, viernes 22:30 UTC
  assert.equal(new Date(Date.UTC(2026, 11, 11, 12)).getUTCDay(), 5);
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2026, 11, 11, 23, 30), FEST).franja, ETIQUETA_FESTIVO);
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2026, 11, 11, 22, 30), FEST).franja, "de 22 a 24 h", "22:30 UTC = 23:30 del viernes en Madrid");
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2027, 6, 16, 22, 30), FEST).franja, ETIQUETA_FESTIVO, "verano: 22:30 UTC del viernes ya es sábado");
  // domingo 23:30 UTC en invierno = lunes en Madrid → día normal; víspera de festivo y festivo mismo
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2026, 11, 13, 23, 30), FEST).franja, "de 0 a 8 h");
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2027, 0, 5, 23, 30), FEST).franja, ETIQUETA_FESTIVO, "6-ene 00:30 en Madrid");
  assert.equal(resolverPrecio(ZUNDER, Date.UTC(2027, 0, 6, 23, 30), FEST).franja, "de 0 a 8 h", "7-ene 00:30 en Madrid: ya no es festivo");
});

test("el resultado no depende de la zona horaria del proceso", () => {
  const url = pathToFileURL(join(raiz, "js", "precios.js")).href;
  const codigo = `import { resolverPrecio } from ${JSON.stringify(url)};
    const z = ${JSON.stringify(ZUNDER)};
    const f = new Set(${JSON.stringify(FESTIVOS.festivos)});
    const ms = [Date.UTC(2026, 11, 14, 6, 59), Date.UTC(2026, 11, 14, 7, 0), Date.UTC(2027, 6, 14, 12, 30), Date.UTC(2026, 11, 11, 23, 30), Date.UTC(2027, 0, 5, 23, 30)];
    console.log(JSON.stringify(ms.map((x) => resolverPrecio(z, x, f))));`;
  const salidas = ["UTC", "Asia/Tokyo", "America/Los_Angeles", "Pacific/Auckland"].map((TZ) => execFileSync(process.execPath, ["--input-type=module", "-e", codigo], { env: { ...process.env, TZ }, encoding: "utf8" }).trim());
  assert.equal(new Set(salidas).size, 1, salidas.join("\n"));
  assert.deepEqual(JSON.parse(salidas[0]).map((x) => x.franja), ["de 0 a 8 h", "de 8 a 10 h", "de 14 a 18 h", ETIQUETA_FESTIVO, ETIQUETA_FESTIVO]);
});

test("sin instante: el tramo más caro (con el festivo incluido), sin franja; un número no tiene franja ni rango", () => {
  for (const ms of [undefined, null, NaN, "ayer"]) assert.deepEqual(resolverPrecio(ZUNDER, ms, FEST), { precio: 0.69, franja: null }, String(ms));
  assert.deepEqual(resolverPrecio({ porHora: [{ de: 0, a: 24, precio: 0.5 }], festivo: 0.8 }, null), { precio: 0.8, franja: null }, "un festivo más caro que los tramos también cuenta");
  assert.deepEqual(resolverPrecio(SOLO_BANDAS, null), { precio: 0.46, franja: null });
  assert.deepEqual(resolverPrecio(0.6, invierno(2026, 12, 14, 12)), { precio: 0.6, franja: null });
  assert.deepEqual(resolverPrecio(0.6, null), { precio: 0.6, franja: null });
  assert.equal(resolverPrecio(0, null), null);
  assert.equal(resolverPrecio(null, null), null);
  assert.equal(precioMaximo(ZUNDER), 0.69);
  assert.equal(precioMaximo(0.6), 0.6);
  assert.deepEqual(rangoPrecio(ZUNDER), { min: 0.55, max: 0.69 });
  assert.deepEqual(rangoPrecio(SOLO_BANDAS), { min: 0.43, max: 0.46 });
  assert.equal(rangoPrecio(0.6), null);
});

// ------------------------------------------------------------------------------------------------ cargadores: tarifa, precio y «tiene precio»

const sinPrecios = { toyota_go: null, toyota_active: null, toyota_activeplus: null, zunder_app: null, tesla_app: null };
const zunder = { id: "z", nombre: "Zunder X", operador: "Zunder", lat: 41, lon: -3, potenciaKw: 360, tomasCc: 8, precios: { ...sinPrecios, toyota_go: 0.77, zunder_app: ZUNDER } };

test("precioDe e precioInfo: con instante, el del tramo; sin él, el más caro; el pago directo de un Zunder usa su app por horas", () => {
  const lunes15 = invierno(2026, 12, 14, 15);
  assert.equal(precioDe(zunder, "zunder_app", lunes15, FEST), 0.66);
  assert.equal(precioDe(zunder, "zunder_app"), 0.69);
  assert.equal(precioDe(zunder, "directo", lunes15, FEST), 0.66, "directo en un Zunder = su app, por horas");
  assert.equal(precioDe(zunder, "directo"), 0.69);
  assert.equal(precioDe(zunder, "toyota_go", lunes15), 0.77, "la tarjeta Toyota en Zunder sigue siendo un precio fijo");
  assert.deepEqual(precioInfo(zunder, "zunder_app", lunes15, FEST), { precio: 0.66, franja: "de 14 a 18 h", rango: { min: 0.55, max: 0.69 } });
  assert.deepEqual(precioInfo(zunder, "zunder_app"), { precio: 0.69, franja: null, rango: { min: 0.55, max: 0.69 } });
  assert.deepEqual(precioInfo(zunder, "toyota_go", lunes15), { precio: 0.77, franja: null, rango: null });
  assert.equal(precioInfo(zunder, "tesla_app"), null);
  assert.equal(tarifaDe(zunder, "zunder_app"), ZUNDER);
});

test("«tiene precio»: vale un número > 0 o un objeto horario válido; un objeto mal formado no vale (ni con pago directo)", () => {
  const malo = { ...zunder, precios: { ...sinPrecios, zunder_app: { porHora: [{ de: 0, a: 12, precio: 0.5 }] } } };
  assert.equal(precioDe(malo, "zunder_app"), null);
  assert.equal(precioDe(malo, "directo"), null, "con el objeto roto y sin tarjeta Toyota, el pago directo no tiene precio");
  assert.equal(candidatos({ tramos: [{ lat: 41, lon: -3, km0: 0 }] }, [malo, zunder], "zunder_app").length, 1);
  assert.equal(precioDe({ ...zunder, precios: { ...sinPrecios, directo: ZUNDER } }, "directo", invierno(2026, 12, 14, 9), FEST), 0.66, "`directo` también puede ser un precio horario");
});

test("candidatos: con reloj, el precio es el de la hora a la que se pasa por el punto (salida + tNodo); sin reloj, el más caro", () => {
  const tramos = [{ lat: 41, lon: -3, km0: 0 }, { lat: 41.01, lon: -3, km0: 1 }];
  const salidaMs = invierno(2026, 12, 14, 7, 30);
  const tNodo = [0, 3600]; // el nodo 1 se pasa a las 08:30
  const a = candidatos({ tramos }, [zunder], "zunder_app", 50, { salidaMs, tNodo, festivos: FEST });
  assert.equal(a[0].idx, 0);
  assert.equal(a[0].precio, 0.55, "07:30");
  const b = candidatos({ tramos: [tramos[1], tramos[1]] }, [{ ...zunder, lat: 41.01 }], "zunder_app", 50, { salidaMs, tNodo: [3600, 3600], festivos: FEST });
  assert.equal(b[0].precio, 0.66, "08:30");
  assert.equal(candidatos({ tramos }, [zunder], "zunder_app")[0].precio, 0.69, "sin reloj");
});

// ------------------------------------------------------------------------------------------------ Eranovum: pago directo por potencia

const eranovum = (potenciaKw) => cargadoresDeCenso({ estaciones: [{ id: "censo-e", nombre: "E", operador: "Eranovum", lat: 41, lon: -3, potenciaKw, tomasCc: 2 }] }, INDICE)[0];
const DOMINGO = invierno(2026, 12, 13, 12);
const LUNES_SOLAR = invierno(2026, 12, 14, 12); // 12:00, horario solar
const LUNES_NOCHE = invierno(2026, 12, 14, 20); // 20:00, resto del día

test("Eranovum: el pago directo depende de la potencia (50-99, 100-149 y 150 o más) y de la hora (9-16 solar, el resto), igual todos los días", () => {
  const esperado = [[50, 0.43, 0.46], [99, 0.43, 0.46], [100, 0.46, 0.50], [149, 0.46, 0.50], [150, 0.49, 0.55], [400, 0.49, 0.55]];
  for (const [kw, solar, resto] of esperado) {
    const c = eranovum(kw);
    assert.equal(precioDe(c, "directo", LUNES_SOLAR, FEST), solar, `${kw} kW solar`);
    assert.equal(precioDe(c, "directo", LUNES_NOCHE, FEST), resto, `${kw} kW resto del día`);
    assert.equal(precioDe(c, "directo", DOMINGO, FEST), solar, `${kw} kW domingo a las 12`);
    assert.equal(precioDe(c, "directo", invierno(2026, 12, 25, 12), FEST), solar, `${kw} kW Navidad a las 12`);
    assert.equal(precioDe(c, "directo"), resto, `${kw} kW sin instante: el más caro`);
    assert.equal(precioInfo(c, "directo", LUNES_SOLAR, FEST).franja, "de 9 a 16 h");
    assert.equal(precioInfo(c, "directo", LUNES_NOCHE, FEST).franja, "de 16 a 24 h");
    assert.equal(precioInfo(c, "directo", invierno(2026, 12, 14, 8, 59), FEST).franja, "de 0 a 9 h");
  }
  // el borde de 9 y de 16 h
  assert.equal(precioDe(eranovum(150), "directo", invierno(2026, 12, 14, 9, 0), FEST), 0.49);
  assert.equal(precioDe(eranovum(150), "directo", invierno(2026, 12, 14, 15, 59), FEST), 0.49);
  assert.equal(precioDe(eranovum(150), "directo", invierno(2026, 12, 14, 16, 0), FEST), 0.55);
});

test("Eranovum por debajo de 50 kW (o sin potencia): no hay precio directo propio y vale el de siempre (la tarjeta Toyota Go por defecto); las demás formas de pago no cambian", () => {
  for (const kw of [49, 49.9, 20, null, undefined]) {
    const c = eranovum(kw);
    assert.equal(c.precios.directo, OPERADORES.porDefecto.toyota_go, `${kw} kW`);
    assert.equal(precioDe(c, "directo", LUNES_SOLAR, FEST), 0.65, `${kw} kW`);
  }
  const c = eranovum(150);
  assert.equal(c.precios.toyota_go, OPERADORES.porDefecto.toyota_go, "la tarjeta Toyota en Eranovum sigue siendo la de por defecto");
  assert.equal(c.precios.zunder_app, null);
  assert.equal(precioDe(c, "toyota_go", LUNES_SOLAR), 0.65);
  assert.equal(precioDe(c, "zunder_app", LUNES_SOLAR), null);
  // la función suelta, con y sin lista `directo`
  const o = INDICE.porMarca.get("Eranovum");
  assert.equal(directoOperador(o, 49), null);
  assert.deepEqual(directoOperador(o, 50), o.directo[0].precio);
  assert.equal(directoOperador(INDICE.porMarca.get("Zunder"), 150), null, "un operador sin `directo`");
  assert.equal(directoOperador(null, 150), null);
  assert.equal(preciosDeOperador(o, INDICE).directo, 0.65, "sin potencia (llamada de antes): el de siempre");
  assert.deepEqual(preciosDeOperador(o, INDICE, 100).directo, o.directo[1].precio);
});

test("directo del operador: los tramos pueden venir en cualquier orden, valen números y objetos, y uno que no vale se ignora", () => {
  const op = { marca: "X", aceptaToyota: false, directo: [{ desdeKw: 150, precio: 0.7 }, { desdeKw: 50, precio: 0.5 }, { desdeKw: 100, precio: { porHora: [{ de: 0, a: 24, precio: 0.6 }] } }, { desdeKw: 120, precio: "caro" }] };
  assert.equal(directoOperador(op, 60), 0.5);
  assert.deepEqual(directoOperador(op, 110), { porHora: [{ de: 0, a: 24, precio: 0.6 }] });
  assert.equal(directoOperador(op, 125), null, "el tramo de 120 kW tiene un precio que no vale: ese tramo no da precio (no se cae al de abajo)");
  assert.equal(directoOperador(op, 200), 0.7);
});

// ------------------------------------------------------------------------------------------------ textos sin instante

test("sin instante, todo texto con un precio por horas da el rango («0,55–0,69 €/kWh según la hora») y nunca «[object Object]» ni NaN", () => {
  const rango = { min: 0.55, max: 0.69 };
  assert.equal(sn(precioKwh(0.69, { rango })), "0,55–0,69 €/kWh según la hora");
  assert.equal(sn(precioKwh(0.69, { rango, aproximado: true })), "≈ 0,55–0,69 €/kWh según la hora");
  assert.equal(sn(precioKwh(0.66, { franja: "de 14 a 18 h", rango })), "0,66 €/kWh (de 14 a 18 h)", "con franja, la franja");
  assert.equal(sn(precioKwh(0.57)), "0,57 €/kWh", "un número, como siempre");
  assert.equal(sn(precioKwh(0.57, { rango: null, aproximado: true })), "≈ 0,57 €/kWh");
  assert.equal(sn(precioKwh(0.5, { rango: { min: 0.5, max: 0.5 } })), "0,50 €/kWh", "un rango sin diferencia es un precio");
  const info = precioInfo(zunder, "zunder_app");
  const parada = {
    cargador: zunder, id: "z", km: 100, desvioKm: 2, distanciaKm: 1, precio: info.precio, precioFranja: null, precioRango: info.rango, llegaPct: 15, salePct: 70, sobre80: false,
    kwhBateria: 40, kwhFacturados: 42, minutosCarga: 25, minutosDesvio: 3, euros: 28.98, llegadaMs: null, salidaMs: null,
  };
  const t = sn(textoParada(parada, 400).texto);
  assert.match(t, / · 25 min · 0,55–0,69 €\/kWh según la hora · 28,98 € · desvío 2 km$/, t);
  const alt = sn(textoAlternativa({ id: "z", cargador: zunder, km: 100, desvioKm: 2, precio: info.precio, precioFranja: null, precioRango: info.rango }));
  assert.match(alt, / · 0,55–0,69 €\/kWh según la hora$/, alt);
  // con franja
  const conFranja = sn(textoParada({ ...parada, precio: 0.66, precioFranja: "de 14 a 18 h", llegadaMs: invierno(2026, 12, 14, 14, 40) }, 400).texto);
  assert.match(conFranja, / · llegas a las 14:40 con 15 % · .* · 25 min · 0,66 €\/kWh \(de 14 a 18 h\) · 28,98 € · desvío 2 km$/, conFranja);
  assert.match(sn(textoAlternativa({ id: "z", cargador: zunder, km: 100, desvioKm: 2, precio: 0.66, precioFranja: "de 14 a 18 h", precioRango: info.rango })), / · 0,66 €\/kWh \(de 14 a 18 h\)$/);
  // el aviso por correo: el precio con su franja, el rango, o el rango de un objeto horario pasado tal cual
  const cuerpo = (x) => decodeURIComponent(correoCargador({ cargador: zunder, pago: "zunder_app", fecha: "2026-12-11", ...x }).split("body=")[1]);
  assert.match(cuerpo({ precio: 0.66, franja: "de 14 a 18 h" }), /Precio que muestra la app: 0,66 €\/kWh \(de 14 a 18 h\) \(App de Zunder\)/);
  assert.match(cuerpo({ precio: 0.69, rango: info.rango, aprox: true }), /Precio que muestra la app: ≈ 0,55–0,69 €\/kWh según la hora \(App de Zunder\)/);
  assert.match(cuerpo({ precio: ZUNDER }), /Precio que muestra la app: 0,55–0,69 €\/kWh según la hora \(App de Zunder\)/);
  assert.match(cuerpo({ precio: 0.6 }), /Precio que muestra la app: 0,60 €\/kWh \(App de Zunder\)/);
  assert.match(cuerpo({}), /Precio que muestra la app: sin precio/);
  for (const s of [t, alt, conFranja, cuerpo({ precio: ZUNDER })]) assert.ok(!/object|NaN|undefined/.test(s), s);
});

// ------------------------------------------------------------------------------------------------ festivos y datos

test("cargarDatosCarga: carga datos/festivos.json como un Set; si falta o no vale, Set vacío, sin error y sin «sinCenso»", async () => {
  const real = async (ruta) => leer(ruta);
  const datos = await cargarDatosCarga(real);
  assert.ok(datos.festivos instanceof Set);
  assert.deepEqual([...datos.festivos], FESTIVOS.festivos);
  assert.ok(datos.festivos.has("2026-12-25") && datos.festivos.has("2027-01-06"));
  assert.equal(datos.sinCenso, undefined);
  for (const malo of [async () => { throw new Error("404"); }, async () => null, async () => ({ festivos: "no" }), async () => ({})]) {
    const d = await cargarDatosCarga(async (ruta) => (ruta === "datos/festivos.json" ? malo() : leer(ruta)));
    assert.ok(d.festivos instanceof Set && d.festivos.size === 0);
    assert.equal(d.sinCenso, undefined, "los festivos no son el censo");
    assert.ok(d.censo.length > 1000 && d.cargadores.length === CARGADORES.length);
  }
  const algunos = await cargarDatosCarga(async (ruta) => (ruta === "datos/festivos.json" ? { festivos: ["2026-12-25", 5, "mal", "2027-1-6"] } : leer(ruta)));
  assert.deepEqual([...algunos.festivos], ["2026-12-25"]);
});

test("datos/festivos.json: fuente y nota (con el límite a festivos nacionales), fechas ISO ordenadas y sin repetir, y las dadas", () => {
  assert.ok(typeof FESTIVOS.fuente === "string" && FESTIVOS.fuente.length > 10);
  assert.match(FESTIVOS.nota, /NACIONALES/);
  assert.match(FESTIVOS.nota, /autonómic|comunidad autónoma/);
  assert.match(FESTIVOS.nota, /ampliar la lista cada año/);
  assert.deepEqual(FESTIVOS.festivos, ["2026-12-25", "2027-01-01", "2027-01-06", "2027-03-26", "2027-05-01", "2027-08-15", "2027-10-12", "2027-11-01", "2027-12-06", "2027-12-08", "2027-12-25"]);
  assert.deepEqual([...FESTIVOS.festivos].sort(), FESTIVOS.festivos);
  assert.equal(new Set(FESTIVOS.festivos).size, FESTIVOS.festivos.length);
  for (const f of FESTIVOS.festivos) assert.ok(!Number.isNaN(Date.parse(`${f}T12:00:00Z`)) && new Date(`${f}T12:00:00Z`).toISOString().startsWith(f), f);
});

/** Todos los valores de `precios`/`preciosAprox`/`directo` de un fichero de datos que son objetos, con su sitio. */
function objetosHorarios() {
  const out = [];
  for (const c of CARGADORES) for (const [k, v] of Object.entries(c.precios)) if (v !== null && typeof v === "object") out.push([`cargadores.json ${c.id}.${k}`, v]);
  for (const o of OPERADORES.operadores) {
    for (const [k, v] of Object.entries(o.preciosAprox ?? {})) if (v !== null && typeof v === "object") out.push([`operadores.json ${o.marca}.${k}`, v]);
    for (const t of o.directo ?? []) out.push([`operadores.json ${o.marca}.directo[${t.desdeKw}]`, t.precio]);
  }
  return out;
}

test("datos: cada precio horario de los ficheros cubre de 0 a 24 sin huecos ni solapes", () => {
  const todos = objetosHorarios();
  assert.equal(todos.length, 3, `los precios horarios de los datos son los 3 tramos del pago directo de Eranovum: ${todos.length}`);
  assert.ok(todos.every(([donde]) => donde.includes("Eranovum")), "ni Zunder ni ningún sitio revisado trae ya un precio horario");
  for (const [donde, v] of todos) {
    assert.equal(errorPrecioHorario(v), null, `${donde}: ${errorPrecioHorario(v)}`);
    // y cada hora de 0 a 23 cae en exactamente un tramo
    for (let h = 0; h < 24; h++) assert.equal(v.porHora.filter((t) => h >= t.de && h < t.a).length, 1, `${donde}: hora ${h}`);
  }
});

test("datos: Zunder (7 sitios revisados y el operador) con un solo precio aproximado y la marca de variable, fecha 2026-12 y notas; Eranovum con su directo por potencia", () => {
  const zunders = CARGADORES.filter((c) => c.operador === "Zunder");
  assert.equal(zunders.length, 7);
  for (const c of zunders) {
    assert.equal(c.precios.zunder_app, c.id === "zunder-vallecas-m40" ? 0.47 : 0.69, c.id);
    assert.deepEqual(c.preciosVariables, ["zunder_app"], `${c.id}: la marca de precio variable`);
    assert.equal(c.fechaPrecios.zunder_app, "2026-12", c.id);
    if (c.precios.toyota_go !== null) assert.deepEqual([c.precios.toyota_go, c.precios.toyota_active, c.precios.toyota_activeplus], [0.77, 0.73, 0.69], `${c.id}: la tarjeta Toyota no se toca`);
    assert.match(c.notas, /aproximado: cambia cada día y según la hora/, c.id);
    assert.doesNotMatch(c.notas, /franjas/, c.id);
  }
  // solo los Zunder llevan la marca
  assert.deepEqual(CARGADORES.filter((c) => c.preciosVariables !== undefined).map((c) => c.id), zunders.map((c) => c.id));
  const opZunder = OPERADORES.operadores.find((o) => o.marca === "Zunder");
  assert.equal(opZunder.preciosAprox.zunder_app, 0.69);
  assert.deepEqual(opZunder.preciosVariables, ["zunder_app"]);
  assert.deepEqual(OPERADORES.operadores.filter((o) => o.preciosVariables !== undefined).map((o) => o.marca), ["Zunder"]);
  assert.match(OPERADORES.nota, /cambia cada día y según la hora/);
  assert.match(OPERADORES.nota, /zunder\.com\/usuario-ve\/#tarifas/);
  assert.match(OPERADORES.nota, /11-dic-2026/);
  assert.match(OPERADORES.nota, /entre 0,58 y 0,70/);
  assert.match(OPERADORES.nota, /app, el lector de tarjetas o RFID/);
  assert.match(OPERADORES.nota, /\(toyota_\*\) no se han comprobado/);
  assert.doesNotMatch(OPERADORES.nota, /prensa|vigentes desde|franjas horarias/, "ni la prensa ni las franjas anunciadas");
  assert.match(FESTIVOS.nota, /ningún precio de los datos usa \`festivo\`/);
  assert.match(OPERADORES.fuente, /eranovum\.energy\/es\/nuestras-tarifas/);
  const era = OPERADORES.operadores.find((o) => o.marca === "Eranovum");
  assert.deepEqual(era.directo.map((t) => t.desdeKw), [50, 100, 150]);
  assert.equal(Object.keys(era.preciosAprox).filter((k) => k.startsWith("toyota")).length, 0, "sus precios de la tarjeta Toyota siguen siendo los de por defecto");
  assert.equal(era.directo.every((t) => t.precio.festivo === undefined), true, "igual todos los días");
  for (const o of OPERADORES.operadores) if (o.marca !== "Eranovum") assert.ok(Object.values(o.preciosAprox).every((v) => v === null || typeof v === "number"), o.marca);
  assert.ok(OPERADORES.operadores.every((o) => o.marca === "Eranovum" || o.directo === undefined), "solo Eranovum tiene `directo`");
});

// ------------------------------------------------------------------------------------------------ precios variables (Zunder)

const REAL_ALFOZ = CARGADORES.find((c) => c.id === "zunder-el-alfoz");
const REAL_VALLECAS = CARGADORES.find((c) => c.id === "zunder-vallecas-m40");
const ADELANTE = invierno(2026, 12, 14, 15);

test("precioVariable y claveTarifa: la clave de la que sale el precio manda; pago directo con el fallback a zunder_app también es variable; la tarjeta Toyota no", () => {
  assert.equal(claveTarifa(REAL_ALFOZ, "zunder_app"), "zunder_app");
  assert.equal(claveTarifa(REAL_ALFOZ, "directo"), "zunder_app", "directo en un Zunder sin precio directo real: el de su app");
  assert.equal(claveTarifa(REAL_ALFOZ, "toyota_go"), "toyota_go");
  assert.equal(claveTarifa(REAL_ALFOZ, "tesla_app"), null);
  assert.equal(precioVariable(REAL_ALFOZ, "zunder_app"), true);
  assert.equal(precioVariable(REAL_ALFOZ, "directo"), true);
  for (const k of ["toyota_go", "toyota_active", "toyota_activeplus"]) assert.equal(precioVariable(REAL_ALFOZ, k), false, k);
  assert.equal(precioVariable(REAL_ALFOZ, "tesla_app"), false, "sin precio no hay nada variable");
  // un Zunder sin precio de su app: el pago directo cae a la tarjeta Toyota Go, que no es variable
  const sinApp = { ...REAL_ALFOZ, precios: { ...REAL_ALFOZ.precios, zunder_app: null } };
  assert.equal(claveTarifa(sinApp, "directo"), "toyota_go");
  assert.equal(precioVariable(sinApp, "directo"), false);
  // un precio directo real manda y solo es variable si «directo» está en la lista
  assert.equal(claveTarifa({ ...REAL_ALFOZ, precios: { ...REAL_ALFOZ.precios, directo: 0.6 } }, "directo"), "directo");
  assert.equal(precioVariable({ ...REAL_ALFOZ, precios: { ...REAL_ALFOZ.precios, directo: 0.6 } }, "directo"), false);
  // sin la lista, o con una lista que no es una lista, nada es variable
  assert.equal(precioVariable({ ...REAL_ALFOZ, preciosVariables: undefined }, "zunder_app"), false);
  assert.equal(precioVariable({ ...REAL_ALFOZ, preciosVariables: "zunder_app" }, "zunder_app"), false);
  assert.equal(precioVariable(null, "directo"), false);
  // el precio no cambia con la hora: un número, sin franja ni rango
  assert.deepEqual(precioInfo(REAL_ALFOZ, "zunder_app", ADELANTE, FEST), { precio: 0.69, franja: null, rango: null });
  assert.equal(precioDe(REAL_VALLECAS, "zunder_app"), 0.47);
});

test("variablesDeOperador y las estaciones del censo: una de Zunder lleva la marca (su app y el pago directo); Eranovum y los demás, no", () => {
  const zun = INDICE.porMarca.get("Zunder");
  assert.deepEqual(variablesDeOperador(zun, INDICE, 150), ["zunder_app", "directo"]);
  assert.deepEqual(variablesDeOperador(INDICE.porMarca.get("Eranovum"), INDICE, 150), []);
  assert.deepEqual(variablesDeOperador(INDICE.porMarca.get("Repsol"), INDICE, 150), []);
  assert.deepEqual(variablesDeOperador(null, INDICE, 150), []);
  // un operador que declara «directo» o una clave sin precio
  assert.deepEqual(variablesDeOperador({ marca: "X", aceptaToyota: false, preciosAprox: { tesla_app: 0.5 }, preciosVariables: ["tesla_app", "zunder_app"] }, INDICE), ["tesla_app", "directo"], "una clave sin precio no entra; directo sale de tesla_app");
  assert.deepEqual(variablesDeOperador({ marca: "X", aceptaToyota: false, preciosAprox: {}, preciosVariables: ["directo"] }, INDICE), ["directo"], "el de por defecto, declarado");
  const estaciones = ["Zunder", "Eranovum", "Repsol", "Tesla"].map((operador, i) => ({ id: `censo-${i}`, nombre: operador, operador, lat: 41, lon: -3, potenciaKw: 150, tomasCc: 2 }));
  const [z, e, r, t] = cargadoresDeCenso({ estaciones }, INDICE);
  assert.deepEqual(z.preciosVariables, ["zunder_app", "directo"]);
  assert.equal(precioVariable(z, "directo"), true);
  assert.equal(precioVariable(z, "zunder_app"), true);
  assert.equal(precioVariable(z, "toyota_go"), false);
  for (const x of [e, r, t]) assert.equal(x.preciosVariables, undefined, x.operador);
  // Eranovum sigue siendo por horas (rango) y no variable
  assert.equal(precioVariable(e, "directo"), false);
  assert.equal(precioInfo(e, "directo", ADELANTE, FEST).franja, "de 9 a 16 h");
  assert.notEqual(precioInfo(e, "directo").rango, null);
});

test("textos de una parada con precio variable: «≈ 0,69 €/kWh · ≈ euros», también en la alternativa y en los totales; la nota sale del operador de los datos", () => {
  const base = {
    cargador: REAL_ALFOZ, id: "z", km: 100, desvioKm: 2, distanciaKm: 1, precio: 0.69, precioFranja: null, precioRango: null, precioAprox: true, precioVariable: true,
    llegaPct: 15, salePct: 70, sobre80: false, kwhBateria: 40, kwhFacturados: 42, minutosCarga: 25, minutosDesvio: 3, euros: 28.98, llegadaMs: null, salidaMs: null,
  };
  assert.match(sn(textoParada(base, 400).texto), / · 25 min · ≈ 0,69 €\/kWh · ≈ 28,98 € · desvío 2 km$/);
  assert.match(sn(textoAlternativa({ ...base })), / · ≈ 0,69 €\/kWh$/);
  // un precio fijo de una tarjeta Toyota: el texto de siempre (sin precio por kWh ni «≈»)
  const toyota = { ...base, precio: 0.77, precioAprox: false, precioVariable: false };
  assert.match(sn(textoParada(toyota, 400).texto), / · 25 min · 28,98 € · desvío 2 km$/);
  assert.match(sn(textoTotales({ paradas: [base], minutosTotal: 300, minutosCargar: 25, euros: 28.98 })), / · ≈ 28,98 €/);
  assert.doesNotMatch(sn(textoTotales({ paradas: [toyota], minutosTotal: 300, minutosCargar: 25, euros: 28.98 })), /≈/);
  // la nota: una vez, con el nombre del operador de los datos
  const nota = "El precio de Zunder cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de Zunder antes de cargar.";
  assert.equal(notaPrecioVariable([toyota, base, { ...base, id: "z2" }]), nota);
  assert.equal(notaPrecioVariable([toyota]), null);
  assert.equal(notaPrecioVariable([]), null);
  assert.equal(notaPrecioVariable(undefined), null);
  const otro = { ...base, cargador: { ...REAL_ALFOZ, operador: "Otra Red | Marca" } };
  assert.equal(notaPrecioVariable([otro]), "El precio de Otra Red / Marca cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de Otra Red / Marca antes de cargar.");
  assert.equal(notaPrecioVariable([base, otro]), "Los precios de Zunder y Otra Red / Marca cambian cada día y según la hora: los de aquí son aproximados. Míralos en la app de cada operador antes de cargar.");
  // el aviso por correo lleva el «≈» del precio mostrado
  const cuerpo = decodeURIComponent(correoCargador({ cargador: REAL_ALFOZ, precio: 0.69, pago: "zunder_app", aprox: true, fecha: "2026-12-11" }).split("body=")[1]);
  assert.match(cuerpo, /Precio que muestra la app: ≈ 0,69 €\/kWh \(App de Zunder\)/);
});
