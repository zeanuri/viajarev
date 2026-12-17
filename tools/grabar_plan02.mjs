#!/usr/bin/env node
// Graba (una vez; no forma parte de `node --test`) las respuestas reales de los servicios para los casos de aceptación del Plan 02
// (docs/CONTRATO.md § «Plan 02»): Bilbao → Catedral de Barcelona (ida y vuelta) y Bilbao → Burgos (ida y vuelta), entre PUNTOS PÚBLICOS.
// Deja en tests/casos/plan02/:
//   <caso>_<ida|vuelta>.json   ruta (Valhalla /route y /trace_attributes recortadas como en tests/grabadas/ruta_*.json, y /height) y previsión de
//                              Open-Meteo de ESE trayecto (respuesta tal cual, con la URL pedida y el instante de la grabación)
//   datos_carga.json           los datos de carga congelados: cargadores revisados, censo y operadores (los de la zona de las dos rutas),
//                              curva y festivos. Se leen con `cargarDatosCarga` del propio módulo, así que la conversión del censo se ejercita de verdad.
// Las pruebas los reproducen sin red con tests/casos/plan02/servidor.mjs.
//
//   node tools/grabar_plan02.mjs            graba los cuatro trayectos y los datos de carga
//   node tools/grabar_plan02.mjs datos      solo los datos de carga (sin red)
//   node tools/grabar_plan02.mjs normales   solo las normales (10 años, Open-Meteo archive) de Bilbao → Burgos con salida a 30 días (usa la ruta ya grabada; no toca Valhalla)
//                                           → tests/casos/plan02/bilbao_burgos_ida_normales.json (viaje a más de 15 días: § 6, prueba 5)
//
// Gasta cupo de Open-Meteo (la previsión de ~26 puntos por trayecto) y 1 petición por segundo a Valhalla: tarda unos minutos. No toca nada fuera de tests/casos/plan02/.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { obtenerTrayecto, vaciarCacheMemoria, decodificarPolyline } from "../js/ruta.js";
import { obtenerMeteo, instanteMadrid } from "../js/meteo.js";
import { distanciaKm } from "../js/carga.js";
import { servidorGrabado } from "../tests/casos/plan02/servidor.mjs";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, "tests", "casos", "plan02");

// Puntos públicos (centro de Bilbao, Catedral de Barcelona, centro de Burgos). Nunca la casa de nadie.
const BILBAO = { lat: 43.2627, lon: -2.9253, nombre: "Bilbao" };
const BARCELONA = { lat: 41.3840, lon: 2.1762, nombre: "Catedral de Barcelona" };
const BURGOS = { lat: 42.3408, lon: -3.6997, nombre: "Burgos" };
const CASOS = [
  { id: "bilbao_barcelona", a: BILBAO, b: BARCELONA },
  { id: "bilbao_burgos", a: BILBAO, b: BURGOS },
];
const SALIDA_IDA = "2026-12-17T08:00";   // jueves 17-dic-2026, hora de Madrid
const SALIDA_VUELTA = "2026-12-17T17:00";
const MARGEN_KM = 12;                      // datos de carga a ≤ 12 km de cualquier punto de las rutas (10 km de la carga en el destino + holgura)

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function grabarTrayecto({ id, de, a, vuelta }) {
  const t0 = Date.now();
  const fix = { alturaValhalla: {}, valhalla: { route: null, trace: null } };
  let meteo = null;
  const envoltorio = async (url, init = {}) => {
    const u = String(url);
    let res;
    for (let i = 0; i < 6; i++) {
      res = await fetch(url, init);
      if (res.status !== 429) break;
      console.log("  429, espero 65 s…");
      await esperar(65_000);
    }
    const texto = await res.text();
    if (res.ok) {
      const j = JSON.parse(texto);
      if (u.endsWith("/route")) {
        const t = j.trip;
        fix.valhalla.route = { trip: { locations: t.locations, summary: t.summary, status: t.status, legs: t.legs.map((l) => ({ summary: l.summary, shape: l.shape })) } };
      } else if (u.endsWith("/trace_attributes")) {
        delete j.alternate_paths;
        fix.valhalla.trace = j;
      } else if (u.endsWith("/height")) {
        const forma = JSON.parse(init.body).shape;
        forma.forEach((p, k) => { fix.alturaValhalla[`${p.lat},${p.lon}`] = j.height[k]; });
      } else if (u.startsWith("https://api.open-meteo.com/v1/forecast")) {
        meteo = { grabadoMs: Date.now(), url: u, respuesta: j };
      }
    }
    return new Response(texto, { status: res.status, headers: res.headers });
  };
  vaciarCacheMemoria();
  const ruta = await obtenerTrayecto({ lat: de.lat, lon: de.lon }, { lat: a.lat, lon: a.lon }, { fetch: envoltorio, cache: null });
  if (ruta.avisos?.some((x) => /reserva/i.test(x))) throw new Error(`${id}: la altitud cayó en la reserva de Open-Meteo; no se graba así (${ruta.avisos})`);
  const ahoraMs = Date.now();
  const salidaMs = instanteMadrid(vuelta ? SALIDA_VUELTA : SALIDA_IDA);
  await obtenerMeteo(ruta.tramos, salidaMs, { fetch: envoltorio, ahoraMs });
  if (!meteo) throw new Error(`${id}: no se grabó la previsión`);
  const salida = {
    _nota: `${de.nombre} → ${a.nombre}. Respuestas reales de Valhalla público, de su /height y de la previsión de Open-Meteo, grabadas el ${new Date().toISOString().slice(0, 10)} `
      + "con tools/grabar_plan02.mjs (casos de aceptación del Plan 02, docs/CONTRATO.md). /route recortada a resumen y forma. Puntos públicos.",
    id: `${id}_${vuelta ? "vuelta" : "ida"}`, origen: { lat: de.lat, lon: de.lon, nombre: de.nombre }, destino: { lat: a.lat, lon: a.lon, nombre: a.nombre },
    resultadoAlGrabar: { km: ruta.km, tramos: ruta.tramos.length, sinLimiteKm: ruta.sinLimiteKm, avisos: ruta.avisos },
    valhalla: fix.valhalla, alturaValhalla: fix.alturaValhalla,
    meteo: { ...meteo, ahoraMs, salidaPrevistaMs: salidaMs },
  };
  const fichero = join(destino, `${id}_${vuelta ? "vuelta" : "ida"}.json`);
  writeFileSync(fichero, JSON.stringify(salida));
  console.log(`${salida.id}: ${ruta.km.toFixed(1)} km, ${ruta.tramos.length} tramos, ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${fichero}`);
  return ruta;
}

// Datos de carga: lo que lee `cargarDatosCarga`, pero solo lo que cae cerca de las rutas grabadas (el resto no influye en estos casos y pesaría casi 1 MB)
function grabarDatos(puntosRutas) {
  const leer = (r) => JSON.parse(readFileSync(join(raiz, r), "utf8"));
  const cerca = (c) => puntosRutas.some((p) => Math.abs(p[0] - c.lat) < 0.2 && distanciaKm(p[0], p[1], c.lat, c.lon) <= MARGEN_KM);
  const cargadores = leer("datos/cargadores.json");
  const censo = leer("datos/censo.json");
  const datos = {
    _nota: `Datos de carga congelados el ${new Date().toISOString().slice(0, 10)} para los casos del Plan 02: cargadores revisados, censo (estaciones a ≤ ${MARGEN_KM} km de las rutas) `
      + "y operadores, tal como están en datos/ ese día. Se leen con cargarDatosCarga (tests/casos/plan02/servidor.mjs). Los graba tools/grabar_plan02.mjs.",
    "datos/cargadores.json": cargadores.filter(cerca),
    "datos/censo.json": { ...censo, estaciones: censo.estaciones.filter(cerca) },
    "datos/operadores.json": leer("datos/operadores.json"),
    "datos/curva_carga.json": leer("datos/curva_carga.json"),
    "datos/festivos.json": leer("datos/festivos.json"),
  };
  writeFileSync(join(destino, "datos_carga.json"), JSON.stringify(datos));
  console.log(`datos_carga.json: ${datos["datos/cargadores.json"].length} cargadores revisados, ${datos["datos/censo.json"].estaciones.length} estaciones del censo`);
}

// Normales de un viaje a más de 15 días: las peticiones al archivo de Open-Meteo que hace `obtenerMeteo` (una por año, 10), tal cual, con su URL.
// La ruta sale de la grabación de Bilbao → Burgos (servidor falso), así que solo se gasta cupo de Open-Meteo archive.
const SALIDA_NORMALES = "2027-01-15T08:00";   // viernes, 30 días después de la grabación
async function grabarNormales() {
  const ruta = await obtenerTrayecto({ lat: BILBAO.lat, lon: BILBAO.lon }, { lat: BURGOS.lat, lon: BURGOS.lon }, { fetch: servidorGrabado().fetch, cache: null, esperar: async () => {} });
  const peticiones = [];
  const envoltorio = async (url, init = {}) => {
    let res;
    for (let i = 0; i < 6; i++) {
      res = await fetch(url, init);
      if (res.status !== 429) break;
      console.log("  429, espero 65 s…");
      await esperar(65_000);
    }
    const texto = await res.text();
    if (res.ok) peticiones.push({ url: String(url), respuesta: JSON.parse(texto) });
    return new Response(texto, { status: res.status, headers: res.headers });
  };
  const ahoraMs = Date.now();
  const salidaMs = instanteMadrid(SALIDA_NORMALES);
  await obtenerMeteo(ruta.tramos, salidaMs, { fetch: envoltorio, ahoraMs });
  const salida = {
    _nota: `Normales de 10 años (Open-Meteo archive) de Bilbao → Burgos para una salida el ${SALIDA_NORMALES} (más de 15 días después de la grabación). Respuestas reales, `
      + `grabadas el ${new Date().toISOString().slice(0, 10)} con tools/grabar_plan02.mjs normales. La ruta es la de bilbao_burgos_ida.json.`,
    id: "bilbao_burgos_ida_normales", origen: { lat: BILBAO.lat, lon: BILBAO.lon, nombre: BILBAO.nombre }, destino: { lat: BURGOS.lat, lon: BURGOS.lon, nombre: BURGOS.nombre },
    ahoraMs, salidaMs, peticiones,
  };
  writeFileSync(join(destino, "bilbao_burgos_ida_normales.json"), JSON.stringify(salida));
  console.log(`bilbao_burgos_ida_normales.json: ${peticiones.length} peticiones al archivo`);
}

mkdirSync(destino, { recursive: true });
if (process.argv[2] === "normales") {
  await grabarNormales();
} else if (process.argv[2] === "datos") {
  const puntos = [];
  for (const c of CASOS) for (const s of ["ida", "vuelta"]) {
    const f = JSON.parse(readFileSync(join(destino, `${c.id}_${s}.json`), "utf8"));
    puntos.push(...decodificarPolyline(f.valhalla.route.trip.legs[0].shape));
  }
  grabarDatos(puntos);
} else {
  const puntos = [];
  for (const c of CASOS) {
    for (const vuelta of [false, true]) {
      const ruta = await grabarTrayecto({ id: c.id, de: vuelta ? c.b : c.a, a: vuelta ? c.a : c.b, vuelta });
      puntos.push(...ruta.puntos);
      await esperar(1500);
    }
  }
  grabarDatos(puntos);
}
