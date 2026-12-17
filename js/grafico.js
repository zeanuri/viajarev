// Gráfico de la batería a lo largo del viaje (SVG como texto, sin DOM; docs/CONTRATO.md § `Serie`): un `Resultado` por trayecto, ida y vuelta seguidas con una marca en el destino,
// sobre el perfil de altitud; cada tramo entre paradas es su propio trazo y cada carga, un salto vertical. Con la línea del margen en ruta (10, 15 o 20 %, a todo lo ancho) y, si lo hay,
// el mínimo del usuario, que solo vale al llegar: un segmento corto al final del eje.
// El ancho es el del contenedor (1 unidad = 1 píxel): así el texto mide lo mismo en un móvil que en un monitor.
import { descripcionGrafico, numero, NB } from "./vista.js";

const COLOR = {
  central: "#1B7A45", adverso: "#C2410C", altitud: "#E4E4DE", rejilla: "#ECECE7", cero: "#9B1C1C",
  texto: "#4B5563", textoFuerte: "#374151", marca: "#6B7280", minimo: "#1B1F24", margen: "#B45309",
};
const FUENTE = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const ANCHO_LETRA = 6.4; // píxeles de una letra a 12 px, para recortar nombres largos

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const f1 = (x) => (Math.round(x * 10) / 10).toString();

function recortar(texto, px) {
  const max = Math.max(4, Math.floor(px / ANCHO_LETRA));
  const t = String(texto);
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

// Quita puntos para que el SVG no pese: como mucho `max` por serie, conservando siempre el primero y el último
function submuestra(puntos, max = 340) {
  if (puntos.length <= max) return puntos;
  const paso = (puntos.length - 1) / (max - 1);
  const out = [];
  for (let i = 0; i < max; i++) out.push(puntos[Math.round(i * paso)]);
  return out;
}

// ================================================================================================ el gráfico del plan
// Cada tramo entre paradas es su propio trazo (`data-tramo`) y cada carga, un salto vertical en el mismo km (`data-salto`):
// antes del desvío → llegada al cargador → salida del cargador → después del desvío de vuelta. Eje de 0 a 100 %. Sin paradas, las dos curvas (previsto y exigente); con paradas, solo la del
// escenario activo; sin plan, la del escenario activo, que cruza el margen (el trazo se recorta en 0 %: ningún valor negativo se dibuja ni se escribe). La ida y la vuelta no se unen: la
// vuelta empieza donde le toca (sale con lo que deja la ida, o con «Salgo de vuelta con»), así que no hay rampa falsa en el destino.

const ESCENARIO = { previsto: { color: COLOR.central, ancho: 3, trazo: "" }, exigente: { color: COLOR.adverso, ancho: 2.5, trazo: ' stroke-dasharray="6 4"' } };

/** Qué curvas se dibujan de un `Resultado`: [{ escenario, tramos: [{ kmNodo, socNodo }], saltos }]. */
export function curvasDeResultado(r) {
  const sinParaditas = r.estado === "sin_parar" || r.estado === "justo";
  if (sinParaditas) {
    return ["previsto", "exigente"].map((e) => ({ escenario: e, tramos: [r.serie.sinParar[e]], saltos: [] }));
  }
  if (r.estado === "con_paradas") return [{ escenario: r.serie.escenario, tramos: r.serie.tramos, saltos: r.serie.saltos }];
  return [{ escenario: r.escenario, tramos: [r.serie.sinParar[r.escenario === "exigente" ? "exigente" : "previsto"]], saltos: [] }];
}

/** Marca de una parada en el gráfico y el mapa: «P1», «P2» en la ida; «V1», «V2» en la vuelta. */
export const rotuloParada = (idTrayecto, i) => `${idTrayecto === "vuelta" ? "V" : "P"}${i + 1}`;

/** El gráfico del viaje: un `Resultado` por trayecto, con `efectivo` (los ajustes efectivos) y, si se dan, los `tramos` de cada ruta para el perfil de altitud. */
export function graficoSvg(resultados, { ancho = 720, efectivo = {}, rutas = [] } = {}) {
  const W = Math.max(280, Math.round(ancho));
  const ml = 46, mr = 12, mt = 30, mb = 46;
  const H = W < 520 ? 250 : 280;
  const pw = W - ml - mr;
  const ph = H - mt - mb;
  const margen = efectivo.margen ?? resultados[0].margen;
  const minimo = efectivo.minimo ?? 0;

  let acumulado = 0;
  const partes = resultados.map((r, i) => {
    const off = acumulado;
    acumulado += r.km;
    return { r, off, tramosRuta: rutas[i] ?? null };
  });
  const totalKm = acumulado;
  const x = (km) => ml + (km / totalKm) * pw;
  const y = (s) => mt + ((100 - Math.max(0, Math.min(100, s))) / 100) * ph;
  const yRaw = (s) => mt + ((100 - s) / 100) * ph; // sin recortar: lo que cae fuera del eje lo recorta el clip
  const camino = (kms, socs, off) => submuestra(kms.map((k, i) => [off + k, socs[i]])).map(([k, s], i) => `${i ? "L" : "M"}${f1(x(k))},${f1(yRaw(s))}`).join(" ");

  // Altitud (si se dan los tramos de la ruta)
  const alturas = partes.flatMap(({ off, tramosRuta }) => (tramosRuta ?? []).map((tr) => [off + tr.km0 + tr.L / 2000, tr.alt]));
  let altitud = "";
  let etiquetaAltitud = "";
  if (alturas.length) {
    const zs = alturas.map(([, z]) => z);
    const zMin = Math.min(...zs);
    const zMax = Math.max(...zs);
    const base = mt + ph;
    const banda = ph * 0.42;
    const yz = (z) => base - 3 - ((z - zMin) / Math.max(1, zMax - zMin)) * banda;
    const pts = submuestra(alturas);
    altitud = `<path data-serie="altitud" d="M${f1(x(pts[0][0]))},${f1(base)} L${pts.map(([k, z]) => `${f1(x(k))},${f1(yz(z))}`).join(" L")} L${f1(x(pts[pts.length - 1][0]))},${f1(base)} Z" fill="${COLOR.altitud}"/>`;
    const [kMax] = alturas.reduce((m, p) => (p[1] > m[1] ? p : m));
    const xt = Math.min(Math.max(x(kMax), ml + 24), W - mr - 24);
    etiquetaAltitud = `<text x="${f1(xt)}" y="${f1(yz(zMax) - 5)}" text-anchor="middle" font-size="11" fill="${COLOR.texto}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(numero(zMax))}${NB}m</text>`;
  }

  // Por debajo del margen: zona sombreada y su línea (a todo lo ancho)
  const zona = `<rect data-zona="margen" x="${ml}" y="${f1(y(margen))}" width="${pw}" height="${f1(mt + ph - y(margen))}" fill="${COLOR.margen}" fill-opacity="0.10"/>`;
  const rejilla = [100, 50].map((s) => `<line x1="${ml}" y1="${f1(y(s))}" x2="${ml + pw}" y2="${f1(y(s))}" stroke="${COLOR.rejilla}" stroke-width="1"/>`).join("");
  const ejeY = [[100, 400], [50, 400], [0, 400]].map(([s, w]) => `<text x="${ml - 6}" y="${f1(y(s) + 4)}" text-anchor="end" font-size="11" font-weight="${w}" fill="${COLOR.texto}">${s}${NB}%</text>`).join("");
  const lineaMargen = `<line data-linea="margen" x1="${ml}" y1="${f1(y(margen))}" x2="${ml + pw}" y2="${f1(y(margen))}" stroke="${COLOR.margen}" stroke-width="1.25" stroke-dasharray="5 3"/>`
    + `<text x="${ml + 4}" y="${f1(y(margen) - 5)}" font-size="11" font-weight="600" fill="${COLOR.margen}" stroke="#fff" stroke-width="3" paint-order="stroke">margen ${numero(margen)}${NB}%</text>`;
  const xMinimo = ml + pw * 0.92;
  const lineaMinimo = minimo > margen
    ? `<line data-linea="minimo" x1="${f1(xMinimo)}" y1="${f1(y(minimo))}" x2="${ml + pw}" y2="${f1(y(minimo))}" stroke="${COLOR.minimo}" stroke-width="2" stroke-dasharray="2 3"/>`
      + `<text x="${ml + pw - 4}" y="${f1(y(minimo) - 5)}" text-anchor="end" font-size="11" font-weight="600" fill="${COLOR.minimo}" stroke="#fff" stroke-width="3" paint-order="stroke">mínimo al llegar ${numero(minimo)}${NB}%</text>`
    : "";

  // Las curvas: un trazo por tramo y un salto por parada
  let curvas = "";
  let marcas = "";
  for (const { r, off } of partes) {
    for (const c of curvasDeResultado(r)) {
      const e = ESCENARIO[c.escenario] ?? ESCENARIO.previsto;
      const estilo = `fill="none" stroke="${e.color}" stroke-width="${e.ancho}"${e.trazo}`;
      c.tramos.forEach((t, k) => {
        curvas += `<path data-trayecto="${r.id}" data-serie="${c.escenario}" data-tramo="${k}" d="${camino(t.kmNodo, t.socNodo, off)}" ${estilo}/>`;
      });
      c.saltos.forEach((s, k) => {
        const px = f1(x(off + s.km));
        const d = `M${px},${f1(yRaw(s.antesPct))} L${px},${f1(yRaw(s.llegaPct))} L${px},${f1(yRaw(s.salePct))} L${px},${f1(yRaw(s.despuesPct))}`;
        curvas += `<path data-trayecto="${r.id}" data-serie="${c.escenario}" data-salto="${k}" d="${d}" ${estilo}/>`;
        const cy = y(s.salePct) - 11;
        marcas += `<g data-parada="${esc(rotuloParada(r.id, k))}"><circle cx="${px}" cy="${f1(Math.max(mt + 2, cy))}" r="10" fill="${COLOR.central}" stroke="#fff" stroke-width="2"/>`
          + `<text x="${px}" y="${f1(Math.max(mt + 2, cy) + 4)}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(rotuloParada(r.id, k))}</text></g>`;
      });
    }
  }

  // Marca del destino (solo con vuelta) y rótulos del eje x
  const conVuelta = resultados.length > 1;
  const yEje = mt + ph;
  const mitad = pw / 2 - 18;
  const km0 = `<text x="${ml}" y="${yEje + 15}" font-size="11" fill="${COLOR.texto}">km 0</text>`;
  let marcaDestino = "";
  let rotulos;
  if (conVuelta) {
    const xd = x(partes[1].off);
    marcaDestino = `<line data-marca="destino" x1="${f1(xd)}" y1="${mt - 6}" x2="${f1(xd)}" y2="${yEje}" stroke="${COLOR.marca}" stroke-width="1" stroke-dasharray="3 3"/>`
      + `<text x="${f1(xd)}" y="${mt - 12}" text-anchor="middle" font-size="12" font-weight="600" fill="${COLOR.textoFuerte}">${esc(recortar(resultados[0].a.nombre, pw * 0.5))}</text>`;
    rotulos = km0
      + `<text x="${f1(xd)}" y="${yEje + 15}" text-anchor="middle" font-size="11" fill="${COLOR.texto}">km ${numero(partes[1].off)}</text>`
      + `<text x="${ml + pw}" y="${yEje + 15}" text-anchor="end" font-size="11" fill="${COLOR.texto}">km ${numero(totalKm)}</text>`
      + `<text x="${ml}" y="${yEje + 31}" font-size="12" fill="${COLOR.textoFuerte}">${esc(recortar(resultados[0].de.nombre, mitad))}</text>`
      + `<text x="${ml + pw}" y="${yEje + 31}" text-anchor="end" font-size="12" fill="${COLOR.textoFuerte}">${esc(recortar(resultados[1].a.nombre, mitad))}</text>`;
  } else {
    rotulos = km0
      + `<text x="${ml + pw}" y="${yEje + 15}" text-anchor="end" font-size="11" fill="${COLOR.texto}">km ${numero(totalKm)}</text>`
      + `<text x="${ml}" y="${yEje + 31}" font-size="12" fill="${COLOR.textoFuerte}">${esc(recortar(resultados[0].de.nombre, mitad))}</text>`
      + `<text x="${ml + pw}" y="${yEje + 31}" text-anchor="end" font-size="12" fill="${COLOR.textoFuerte}">${esc(recortar(resultados[0].a.nombre, mitad))}</text>`;
  }

  const etiqueta = esc(descripcionGrafico(resultados, { ...efectivo, margen, minimo }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${etiqueta}" `
    + `style="width:100%;height:auto;display:block" font-family="${FUENTE}">`
    + `<defs><clipPath id="g-recorte"><rect x="${ml}" y="${mt}" width="${pw}" height="${ph}"/></clipPath></defs>`
    + altitud + zona + rejilla + lineaMargen + lineaMinimo + marcaDestino
    + `<g clip-path="url(#g-recorte)">${curvas}</g>`
    + marcas + ejeY + etiquetaAltitud + rotulos
    + `</svg>`;
}
