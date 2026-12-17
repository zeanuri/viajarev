// La página: formulario plegable con franja de ajustes, selectores de lugar con mapa, favoritos, configuración general y el resultado por trayecto.
// El cálculo está en calculo.js (obtener con red, evaluar sin red) y ajustes.js, y los textos en vista.js; aquí solo hay DOM.
// La pantalla no calcula nada (ni porcentajes ni estados ni «cuánto falta»): lo lee del `Resultado` de cada trayecto (docs/CONTRATO.md § Plan 02).
// Privacidad: Photon solo mientras se escribe (con pausa y cancelación), Nominatim solo con «Buscar» o Intro y con
// «Ver su dirección»; marcar o arrastrar la chincheta no llama a ningún buscador.
import { PREFIJO, CLAVE_AJUSTES, MINIMO_DEFECTO, MARGENES, MARGEN_DEFECTO, POTENCIAS_MIN, TOMAS_MIN, MAX_REDES_PREFERIDAS, MAX_REDES_ANADIDAS, MODOS_TARJETAS, PRIORIDADES } from "./contrato.js";
import { parametros, LIMITES_RELATIVA, LIMITES_MAXIMA, RELATIVA_DEFECTO } from "./motor.js";
import { instanteMadrid, partesMadrid } from "./meteo.js";
import * as calculo from "./calculo.js";
import { validarAjustes, ajustesGuardadosDe, guardadoDeAjustes, redesEfectivas, aplicarSugerencia, fijarParada, soltarParada } from "./ajustes.js";
import { sugerir, buscar, describir, favoritos, filtrarFavoritos } from "./lugares.js";
import { crearMapa, mostrarRuta } from "./mapa.js";
import { MAX_POR } from "./ruta.js";
import { navegacionDelTrayecto, urlGoogleMaps } from "./navegacion.js";
import {
  CAMPOS_VIAJE, superaLimite, guardadoDeFormulario, leerGuardado, puntosPorDelFormulario, indiceHuecoPor, lugarDeFavorito, nombreDeFavorito,
  contadorEdiciones, retardar, cargaDe, cargaEfectiva, editarCarga, valoresDeCarga,
  buscarRedes, tarjetasDe,
} from "./formulario.js";
import { graficoSvg, curvasDeResultado, rotuloParada } from "./grafico.js";
import { CLAVE_COCHE, leerCoche, hayFicha, guardadoDeCoche, validarCoche, aplicarCoche, cocheDefecto, factorDeCoche } from "./coche.js";
import { indexarVehiculos, datosDeGrupo, grupoDeFicha, acabadosDeGrupo, acabadoVigente, conReferenciaDeLista, textoAutonomiaReferencia, avisoBateria, textoEstadoConsumo } from "./coches.js";
const SIN_FAVORITOS = "Todavía sin definir favoritos.";
import {
  textosResultado, notasDelResultado, tablaDetalle, definicionVeredicto, NOTA_TIEMPO, lineaPeso, leerNumero, numero, numeroCorto, lineaCoche, LINEA_SIN_COCHE, textoCoche, correoCoche, NB, NOMBRE_TRAYECTO,
  textoAlternativa, correoCargador, TEXTO_INFORMAR, TEXTO_CAMBIAR, TEXTO_AUTOMATICA, TEXTO_REINTENTAR, resumenFormulario,
  textoSoloEsteViaje, textoPotenciaOpcion, textoTomasOpcion, textoParadaDescartada, textoExigente, pct,
  TEXTO_PRIORIDAD, TEXTO_MODO_TARJETAS, textoRedes, resumenCarga, pagoParaCorreo, textoValeEn, textoPrecioTarjeta,
} from "./vista.js";

const CLAVE_FORMULARIO = `${PREFIJO}formulario:v1`;
const CLAVE_SIN_COCHE = `${PREFIJO}cocheSinIndicar:v1`; // true tras «Continuar» sin indicar el coche (usuario, 28-nov)
const PAUSA_SUGERENCIAS_MS = 300;
const PAUSA_FRANJA_MS = 280; // los campos de texto de la franja se aplican 250-300 ms después de teclear (o con Intro o al salir del campo)
const TIEMPO_MANUAL = { T: 10, v: 0, d: 0, p: 0 };

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const red = (url, init) => fetch(url, init);

/** Crea un elemento: h("div", { class, on<evento>, ...atributos }, ...hijos). Los textos nunca se interpretan como HTML. */
function h(etiqueta, props = {}, ...hijos) {
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  const anadir = (x) => {
    if (x === false || x === null || x === undefined) return;
    if (Array.isArray(x)) x.forEach(anadir);
    else e.append(x);
  };
  hijos.forEach(anadir);
  return e;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ almacenamiento

function leerAlmacen(clave) {
  try {
    const t = globalThis.localStorage?.getItem(clave);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}
function escribirAlmacen(clave, valor) {
  try {
    globalThis.localStorage?.setItem(clave, JSON.stringify(valor));
  } catch { /* sin almacenamiento: la página funciona igual */ }
}

// ------------------------------------------------------------------------------------------------ selector de lugar

const letras = (t) => (String(t).match(/\p{L}|\p{N}/gu) ?? []).length;

// `corta`: cómo se nombra para los lectores de pantalla («origen»); `marca`: texto del marcador del mapa (puntos intermedios).
function crearLugar({ clave, etiqueta, corta = etiqueta.toLowerCase(), ejemplo, nombreDelMapa, sesgo, alCambiar, marca }) {
  const id = `lugar-${clave}`;
  let marcaActual = marca;
  let lugar = null;          // { nombre, detalle, lat, lon, origen: "busqueda" | "favorito" | "mapa" }
  let textoElegido = "";
  let mapa = null;
  let guardado = false;      // el punto actual ya es un favorito
  let poniendoNombre = false; // el campo «Nombre del favorito» está desplegado
  let pausa = null;
  let abortar = null;
  let opciones = [];
  let activo = -1;
  let turno = 0;             // las respuestas de una búsqueda antigua se descartan

  const input = h("input", {
    id, type: "text", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": `${id}-lista`,
    "aria-describedby": `${id}-ayuda ${id}-estado`, autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    placeholder: ejemplo, enterkeyhint: "search",
  });
  const lista = h("ul", { id: `${id}-lista`, class: "lista-sugerencias", role: "listbox", "aria-label": `Sugerencias de ${corta}`, hidden: true });
  const botonBuscar = h("button", { type: "button", class: "boton", onclick: () => buscarPrecisa() }, "Buscar");
  const ayuda = h("p", { id: `${id}-ayuda`, class: "ayuda" },
    "Escribe un favorito, un sitio o una dirección de España. También puedes marcar el punto en el mapa sin escribir la dirección: así no se envía a ningún buscador, salvo que pidas ver su dirección.");
  const estado = h("p", { id: `${id}-estado`, class: "lugar-estado", role: "status" });
  const elegido = h("p", { class: "lugar-elegido", hidden: true });
  const botonMapa = h("button", { type: "button", class: "boton", onclick: () => alternarMapa() }, "Marcar en el mapa");
  const botonDireccion = h("button", { type: "button", class: "boton", hidden: true, onclick: () => verDireccion() }, "Ver su dirección");
  const caja = h("div", { class: "mapa-caja", role: "group", "aria-label": `Mapa del ${corta}` });
  const notaMapa = h("p", { class: "ayuda" }, "Pulsa en el mapa para marcar el punto, o arrastra la chincheta para afinar (portal, garaje, aparcamiento).");
  const bloqueMapa = h("div", { class: "lugar-mapa", hidden: true }, notaMapa, caja);
  const nombreFav = h("input", { id: `${id}-nombre-fav`, type: "text", placeholder: "Por ejemplo: Casa, CEE", maxlength: "80", autocomplete: "off" });
  const botonPedirNombre = h("button", { type: "button", class: "boton boton-fav", hidden: true, "aria-expanded": "false", "aria-controls": `${id}-bloque-fav`, onclick: () => pedirNombre() }, "★ Guardar como favorito");
  const bloqueFav = h("div", { id: `${id}-bloque-fav`, class: "lugar-fav", hidden: true },
    h("div", { class: "campo" }, h("label", { for: `${id}-nombre-fav` }, "Nombre del favorito"), nombreFav),
    h("div", { class: "lugar-fav-botones" },
      h("button", { type: "button", class: "boton", onclick: () => guardarFavorito() }, "Guardar"),
      h("button", { type: "button", class: "boton", onclick: () => cancelarNombre() }, "Cancelar")));

  const rotulo = h("label", { for: id }, etiqueta);
  const raiz = h("div", { class: "lugar" },
    rotulo,
    h("div", { class: "lugar-fila" }, h("div", { class: "combo" }, input, lista), botonBuscar),
    ayuda, estado, elegido, botonPedirNombre, bloqueFav,
    h("div", { class: "lugar-acciones" }, botonMapa, botonDireccion),
    bloqueMapa);

  // ---- estado visible
  function decir(texto, error = false) {
    estado.textContent = texto ?? "";
    estado.classList.toggle("error", Boolean(error));
  }

  function refrescar() {
    elegido.hidden = !lugar;
    elegido.replaceChildren();
    if (lugar) {
      elegido.append(`${guardado ? "★" : "✓"} ${lugar.nombre}`);
      if (lugar.detalle) elegido.append(h("small", {}, lugar.detalle));
      else if (lugar.origen === "mapa") elegido.append(h("small", {}, `${lugar.lat.toFixed(5)}, ${lugar.lon.toFixed(5)}`));
    }
    botonDireccion.hidden = !(lugar && lugar.origen === "mapa" && !lugar.detalle);
    // «★ Guardar como favorito» justo bajo el lugar elegido, salvo que ya sea un favorito; al pulsarlo se despliega el nombre
    const guardable = Boolean(lugar) && !guardado;
    botonPedirNombre.hidden = !guardable || poniendoNombre;
    botonPedirNombre.setAttribute("aria-expanded", String(guardable && poniendoNombre));
    bloqueFav.hidden = !guardable || !poniendoNombre;
    botonMapa.textContent = bloqueMapa.hidden ? (lugar ? "Ver y ajustar en el mapa" : "Marcar en el mapa") : "Ocultar el mapa";
  }

  // ---- lista de sugerencias
  function abrirLista(abierta) {
    lista.hidden = !abierta;
    input.setAttribute("aria-expanded", String(abierta));
    if (!abierta) { input.removeAttribute("aria-activedescendant"); activo = -1; }
  }

  function marcarActivo(i) {
    activo = i;
    [...lista.querySelectorAll('[role="option"]')].forEach((li, k) => li.setAttribute("aria-selected", String(k === i)));
    if (i >= 0) {
      const li = $(`#${id}-op${i}`, lista);
      input.setAttribute("aria-activedescendant", `${id}-op${i}`);
      li?.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function pintar({ favs = [], res = [], cabRes = "Sugerencias mientras escribes", pista = false, vacio = "" }) {
    lista.replaceChildren();
    opciones = [];
    const cab = (t) => lista.append(h("li", { class: "cab", role: "presentation" }, t));
    const opcion = (l, esFav) => {
      const i = opciones.length;
      opciones.push({ l, esFav });
      lista.append(h("li", { id: `${id}-op${i}`, role: "option", "aria-selected": "false", onclick: () => elegir(l, esFav ? "favorito" : "busqueda") },
        h("span", { class: "nombre" }, `${esFav ? "★ " : ""}${l.nombre}`),
        l.detalle ? h("span", { class: "detalle" }, l.detalle) : null));
    };
    if (favs.length) { cab("Tus favoritos"); favs.forEach((f) => opcion(f, true)); }
    if (res.length) { cab(cabRes); res.forEach((r) => opcion(r, false)); }
    if (vacio) lista.append(h("li", { class: "pista", role: "presentation" }, vacio));
    if (pista) lista.append(h("li", { class: "pista", role: "presentation" }, "¿No está? Pulsa «Buscar» o Intro para una búsqueda más precisa."));
    abrirLista(lista.children.length > 0);
    marcarActivo(-1);
  }

  function alEscribir() {
    clearTimeout(pausa);
    abortar?.abort();
    const texto = input.value.trim();
    const favs = filtrarFavoritos(texto);
    const hay = letras(texto) >= 3;
    pintar({ favs, pista: hay });
    if (!hay) { decir(""); return; }
    const mio = ++turno;
    pausa = setTimeout(async () => {
      abortar = new AbortController();
      try {
        const res = await sugerir(texto, { fetch: red, sesgo: sesgo?.(), signal: abortar.signal });
        if (mio !== turno) return;
        decir("");
        pintar({ favs, res, pista: true, vacio: res.length ? "" : "Sin sugerencias en la España peninsular." });
      } catch (e) {
        if (e?.name === "AbortError" || mio !== turno) return;
        decir(e.mensaje ?? "No se han podido cargar las sugerencias.", true);
      }
    }, PAUSA_SUGERENCIAS_MS);
  }

  async function buscarPrecisa() {
    const texto = input.value.trim();
    if (letras(texto) < 3) { decir("Escribe al menos tres letras para buscar.", true); return; }
    clearTimeout(pausa);
    abortar?.abort();
    const mio = ++turno;
    decir("Buscando…");
    botonBuscar.disabled = true;
    try {
      const res = await buscar(texto, { fetch: red });
      if (mio !== turno) return;
      decir(res.length ? "" : "Sin resultados en la España peninsular. Prueba con otra forma de escribirlo o marca el punto en el mapa.");
      pintar({ favs: filtrarFavoritos(texto), res, cabRes: "Resultados de la búsqueda" });
    } catch (e) {
      if (mio === turno) decir(e.mensaje ?? "No se ha podido buscar.", true);
    } finally {
      botonBuscar.disabled = false;
      if (!lugar) input.focus(); // el clic en «Buscar» le quitó el foco: se devuelve al campo
    }
  }

  // ---- elegir y limpiar
  function elegir(l, origen) {
    turno++;
    clearTimeout(pausa);
    abortar?.abort();
    lugar = { nombre: l.nombre, detalle: l.detalle ?? "", lat: l.lat, lon: l.lon, origen };
    guardado = origen === "favorito";
    poniendoNombre = false;
    textoElegido = lugar.nombre;
    input.value = textoElegido;
    abrirLista(false);
    decir("");
    mostrarMapa();
    mapa.poner(l.lat, l.lon, { zoom: 16 });
    refrescar();
    alCambiar();
  }

  function limpiarElegido() {
    lugar = null;
    guardado = false;
    poniendoNombre = false;
    textoElegido = "";
    mapa?.quitar();
    refrescar();
    alCambiar();
  }

  // ---- mapa
  function mostrarMapa() {
    bloqueMapa.hidden = false;
    const nuevo = !mapa;
    if (nuevo) mapa = crearMapa(caja, { alMover: moverChincheta, marca: marcaActual });
    requestAnimationFrame(() => mapa.mapa.invalidateSize());
    // mapa recién creado (p. ej. un punto restaurado del formulario guardado): cerca del punto, no en toda la península
    if (lugar) mapa.poner(lugar.lat, lugar.lon, { zoom: nuevo || lugar.origen !== "mapa" ? 16 : mapa.mapa.getZoom() });
    refrescar();
  }
  function alternarMapa() {
    if (bloqueMapa.hidden) mostrarMapa();
    else { bloqueMapa.hidden = true; refrescar(); }
  }
  // Marcar o arrastrar: no se llama a ningún buscador
  function moverChincheta({ lat, lon }) {
    lugar = { nombre: nombreDelMapa, detalle: "", lat, lon, origen: "mapa" };
    guardado = false;
    poniendoNombre = false;
    textoElegido = lugar.nombre;
    input.value = textoElegido;
    abrirLista(false);
    decir("");
    refrescar();
    alCambiar();
  }

  async function verDireccion() {
    if (!lugar || lugar.origen !== "mapa") return;
    const { lat, lon } = lugar;
    decir("Buscando la dirección de ese punto…");
    botonDireccion.disabled = true;
    try {
      const d = await describir(lat, lon, { fetch: red });
      if (!lugar || lugar.lat !== lat || lugar.lon !== lon) return;
      if (d) { lugar.detalle = d.detalle; decir(""); } else decir("No hay una dirección conocida para ese punto.");
      refrescar();
      alCambiar();
    } catch (e) {
      decir(e.mensaje ?? "No se ha podido buscar la dirección.", true);
    } finally {
      botonDireccion.disabled = false;
    }
  }

  function pedirNombre() {
    if (!lugar) return;
    poniendoNombre = true;
    nombreFav.value = "";   // vacío: si se guarda así, el nombre es el del sitio
    refrescar();
    nombreFav.focus();
  }
  function cancelarNombre() {
    poniendoNombre = false;
    refrescar();
    botonPedirNombre.focus();
  }
  function guardarFavorito() {
    if (!lugar) return;
    const nombre = nombreDeFavorito(nombreFav.value, lugar);
    try {
      favoritos.guardar({ nombre, detalle: lugar.detalle, lat: lugar.lat, lon: lugar.lon });
    } catch (e) {
      decir(e.mensaje ?? "No se ha podido guardar el favorito.", true);
      nombreFav.focus();
      return;
    }
    lugar.nombre = nombre;
    textoElegido = nombre;
    input.value = nombre;
    guardado = true;
    poniendoNombre = false;
    refrescar();
    decir(`★ Guardado como favorito: ${nombre}.`);
    alCambiar();
    document.dispatchEvent(new CustomEvent("favoritos-cambiados"));
  }

  // ---- teclado y foco
  nombreFav.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); guardarFavorito(); } // Intro aquí guarda el favorito, no envía el formulario
    else if (e.key === "Escape") { e.preventDefault(); cancelarNombre(); }
  });
  input.addEventListener("input", () => {
    if (lugar && input.value !== textoElegido) limpiarElegido();
    alEscribir();
  });
  input.addEventListener("focus", () => {
    if (!lugar && !input.value.trim()) {
      const favs = filtrarFavoritos("");
      // sin favoritos, un aviso en lugar de una lista vacía (usuario, 28-nov)
      pintar(favs.length ? { favs } : { vacio: SIN_FAVORITOS });
    }
  });
  input.addEventListener("blur", () => setTimeout(() => abrirLista(false), 150));
  lista.addEventListener("mousedown", (e) => e.preventDefault()); // que pulsar una opción no quite el foco antes de elegir
  input.addEventListener("keydown", (e) => {
    const abierta = !lista.hidden;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!abierta) alEscribir();
      else if (opciones.length) marcarActivo(Math.min(opciones.length - 1, activo + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (abierta && opciones.length) marcarActivo(Math.max(0, activo - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (abierta && activo >= 0) elegir(opciones[activo].l, opciones[activo].esFav ? "favorito" : "busqueda");
      else buscarPrecisa();
    } else if (e.key === "Escape" && abierta) {
      e.preventDefault();
      abrirLista(false);
    }
  });

  refrescar();
  return {
    raiz, input,
    obtener: () => lugar,
    restaurar(l) {
      if (!l) return;
      lugar = { nombre: l.nombre, detalle: l.detalle ?? "", lat: l.lat, lon: l.lon, origen: l.origen ?? "busqueda" };
      guardado = lugar.origen === "favorito";
      poniendoNombre = false;
      textoElegido = lugar.nombre;
      input.value = textoElegido;
      refrescar();
    },
    // Fija un lugar desde fuera (p. ej. un favorito del diálogo «Mis favoritos»): igual que elegirlo en las sugerencias del campo
    fijar(l, origen = "favorito") { elegir(l, origen); },
    lleno: () => lugar !== null,
    // Cambia el rótulo y el número del marcador (al quitar el primero de dos puntos, el segundo pasa a ser el 1)
    rotular(nuevaEtiqueta, nuevaCorta, nuevaMarca) {
      rotulo.textContent = nuevaEtiqueta;
      lista.setAttribute("aria-label", `Sugerencias de ${nuevaCorta}`);
      caja.setAttribute("aria-label", `Mapa del ${nuevaCorta}`);
      marcaActual = nuevaMarca;
      mapa?.marcar(nuevaMarca);
    },
    destruir() { clearTimeout(pausa); abortar?.abort(); mapa?.destruir(); mapa = null; },
    marcarError(texto) { input.setAttribute("aria-invalid", "true"); decir(texto, true); },
    quitarError() { input.removeAttribute("aria-invalid"); },
  };
}

// ------------------------------------------------------------------------------------------------ fechas y números

function fechaMadrid(ms) {
  const p = partesMadrid(ms);
  return `${p.anio}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
}
const hoy = () => fechaMadrid(Date.now());

function sumarDias(fecha, dias) {
  const [a, m, d] = fecha.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}


// ------------------------------------------------------------------------------------------------ el motor (adaptador)

/**
 * LO ÚNICO que sabe de las firmas de calculo.js (docs/CONTRATO.md § Plan 02): el resto de la pantalla llama a `motor.*`. `import * as calculo` y no nombres sueltos: si el motor
 * todavía no exporta algo, la página carga igual y `disponible` es false. Integrar = ajustar solo esta función.
 */
function adaptadorMotor() {
  const c = calculo;
  const disponible = ["obtenerViaje", "evaluarViaje", "necesitaRed", "reintentarDatos", "alternativasDeParada"].every((n) => typeof c[n] === "function");
  return {
    disponible,
    /** Con red: ruta, altitud, meteo y datos de carga → `obtenido`. */
    obtener: (entrada, deps) => c.obtenerViaje(entrada, deps),
    /** Sin red: simula y planifica → `Evaluacion`. */
    evaluar: (obtenido, ajustes, datosCarga, opciones) => c.evaluarViaje(obtenido, ajustes, datosCarga, opciones),
    /** ¿Hay que volver a pedir algo? → { hay, ida, vuelta }. */
    necesitaRed: (obtenido, cambios) => c.necesitaRed(obtenido, cambios),
    /** Vuelve a leer solo los datos de carga (el censo) → `obtenido` nuevo. */
    reintentar: (obtenido, leerJson) => c.reintentarDatos(obtenido, leerJson),
    /** Los cargadores que pueden sustituir a la parada `indice` del trayecto `id`. */
    alternativas: (obtenido, ajustes, datosCarga, id, indice) => c.alternativasDeParada(obtenido, ajustes, datosCarga, id, indice),
    /** Los datos de carga (cargadores, curva, censo y, si el motor las trae, las tarjetas) antes del primer «Calcular»: de ahí salen las redes y las tarjetas de la pantalla. */
    cargarDatos: (leerJson) => c.cargarDatosCarga(leerJson),
    /** Las redes de carga de los datos y cuántos sitios tiene cada una: [{ nombre, sitios }] de más a menos (el motor; sin él, ninguna). */
    redes: (datosCarga) => (typeof c.redesDeDatos === "function" ? c.redesDeDatos(datosCarga) : []),
  };
}

// ------------------------------------------------------------------------------------------------ resultado (piezas sin estado)

const siguienteCuadro = () => new Promise((r) => requestAnimationFrame(() => r()));

/** Leyenda del gráfico: solo lo que se dibuja (con paradas, una sola curva; sin ellas, las dos). */
function leyenda(evaluacion) {
  const rayita = (color, dash) => `<svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="${color}" stroke-width="3"${dash ? ` stroke-dasharray="${dash}"` : ""}/></svg>`;
  const escenarios = new Set(evaluacion.trayectos.flatMap((r) => curvasDeResultado(r).map((c) => c.escenario)));
  const hayParadas = evaluacion.trayectos.some((r) => r.paradas.length);
  const ul = h("ul", { class: "leyenda" });
  ul.innerHTML = (escenarios.has("previsto") ? `<li>${rayita("#1B7A45")}Tiempo previsto</li>` : "")
    + (escenarios.has("exigente") ? `<li>${rayita("#C2410C", "5 3")}Tiempo exigente (${textoExigente().replaceAll(NB, " ")})</li>` : "")
    + (hayParadas ? '<li><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="#1B7A45"/></svg>Paradas de carga</li>' : "")
    + '<li><svg width="14" height="10" aria-hidden="true"><rect width="14" height="10" fill="#E4E4DE"/></svg>Altitud</li>';
  return ul;
}

/** Avisos de la ruta y la meteo de cada trayecto, los del viaje y las paradas elegidas que ya no valen (dichas una vez). */
function listaAvisos(evaluacion, extra = []) {
  const varios = evaluacion.trayectos.length > 1;
  const filas = [];
  for (const r of evaluacion.trayectos) for (const a of r.avisos ?? []) filas.push(varios ? `${NOMBRE_TRAYECTO[r.id]}: ${a}` : a);
  for (const a of [...(evaluacion.avisos ?? []), ...extra]) filas.push(a);
  if (!filas.length) return null;
  return h("section", { class: "avisos", "aria-labelledby": "titulo-avisos" },
    h("h3", { id: "titulo-avisos" }, "Avisos"), h("ul", {}, filas.map((f) => h("li", {}, f))));
}

function tablaHtml(evaluacion) {
  const tabla = tablaDetalle(evaluacion.trayectos, evaluacion.ajustes);
  const rango = evaluacion.trayectos.some((r) => r.tiempos.conducirLentoMin - r.tiempos.conducirMin >= 1);
  return h("section", { class: "detalle", "aria-labelledby": "titulo-detalle" },
    h("h3", { id: "titulo-detalle" }, "Detalle"),
    h("div", { class: "tabla-caja" },
      h("table", {},
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, h("span", { class: "solo-lectores" }, "Dato")), tabla.columnas.map((c) => h("th", { scope: "col" }, c)))),
        h("tbody", {}, tabla.filas.map((f) => h("tr", {}, h("th", { scope: "row" }, f.etiqueta), f.celdas.map((c, i) => h("td", { class: c.alerta ? "alerta" : "", "data-etiqueta": tabla.columnas[i] }, c.texto))))))),
    h("div", { class: "definicion" }, [...definicionVeredicto(evaluacion.ajustes), rango ? NOTA_TIEMPO : null].filter(Boolean).map((p) => h("p", {}, p))));
}

/** Las opciones de un selector de preferencia: [valor, texto]. */
const opcionesSelect = (el, pares, valor) => {
  el.replaceChildren(...pares.map(([v, t]) => h("option", { value: String(v) }, t)));
  el.value = String(valor);
};
const OPCIONES = {
  margen: () => MARGENES.map((m) => [m, `${m} %`]),
  potenciaMin: () => POTENCIAS_MIN.map((kw) => [kw, textoPotenciaOpcion(kw).replaceAll(NB, " ")]),
  tomasMin: () => TOMAS_MIN.map((n) => [n, textoTomasOpcion(n)]),
};
const NUMERICAS = new Set(["margen", "potenciaMin", "tomasMin"]);
const leerPreferencia = (clave, texto) => (NUMERICAS.has(clave) ? Number(texto) : texto);

/** La configuración general que entiende la pantalla: margen, redes preferidas (hasta 12) y tarjetas (ids). Lo demás que traiga lo guardado se descarta. */
function generalDe(g) {
  const lista = (x) => (Array.isArray(x) ? [...new Set(x.filter((t) => typeof t === "string" && t.trim()))] : []);
  return { margen: MARGENES.includes(g?.margen) ? g.margen : MARGEN_DEFECTO, redesPreferidas: lista(g?.redesPreferidas).slice(0, MAX_REDES_PREFERIDAS), tarjetas: lista(g?.tarjetas) };
}

// ------------------------------------------------------------------------------------------------ aplicación

async function iniciar() {
  const formulario = $("#formulario");
  const btnCalcular = $("#btn-calcular");
  const cajaErrores = $("#errores");
  const seccionResultado = $("#resultado");
  const progreso = $("#progreso");
  const contenido = $("#contenido-resultado");
  let P = null;
  let coche = null;           // la ficha «Mi coche» en uso: la guardada o, sin ficha, la del C-HR+ por defecto
  let sinCoche = false;       // «Continuar» sin elegir coche (usuario, 28-nov): se calcula con la ficha por defecto (el C-HR+); la línea dice LINEA_SIN_COCHE (vista.js) y el correo del cargador no lleva coche
  let observador = null;
  let mapaDelViaje = null;    // { figura, caja, leyenda, mapa, clave }: el mapa del viaje en pantalla (se conserva entre recálculos para no volver a pedir las teselas)
  let calculando = false;     // hay un «Calcular» con red en marcha: la franja no recalcula entonces

  const motor = adaptadorMotor();
  const edicion = contadorEdiciones(); // cada edición abre un número y solo se pinta el resultado de la última

  // ---- configuración general (Plan 02): margen, redes preferidas y tarjetas. Se lee y se migra ANTES de cualquier guardado del formulario: la migración mira lo que el
  // formulario y los ajustes guardaron de antes (potencia, cargadores en el sitio, paradas, forma de pago) y el primer `guardarFormulario()` de la página nueva ya no lo escribe.
  const migracion = ajustesGuardadosDe(leerAlmacen(CLAVE_AJUSTES), leerAlmacen(CLAVE_FORMULARIO));
  let general = generalDe(migracion.general);   // { margen, redesPreferidas, tarjetas }
  // lo del bloque «Carga» del viaje: lo de la última vez; cada viaje empieza con ello (el motor lo guarda junto a la configuración general)
  let carga = cargaDe(migracion.carga);         // { potenciaMin, tomasMin, prioridad, redesAnadidas, redesQuitadas, modoTarjetas }
  const guardarGeneral = () => escribirAlmacen(CLAVE_AJUSTES, guardadoDeAjustes(general, carga));
  const guardarCarga = guardarGeneral;
  if (migracion.escribir) escribirAlmacen(CLAVE_AJUSTES, migracion.guardado);
  // los datos de carga (redes y catálogo de tarjetas) se leen al abrir la página: hacen falta antes del primer «Calcular»
  let datosCarga = null;
  let redes = [];                                // [{ nombre, sitios }] de más a menos sitios
  let catalogo = [];                             // tarjetas de datos/tarjetas.json
  let estadoDatos = "cargando";                  // "cargando" | "listo" | "fallo"

  // El viaje en pantalla: { entrada, obtenido (con red), viaje (ajustes.viaje), solo (ajustes.soloEsteViaje), evaluacion, fechas, snapshot, descartes }
  let viaje = null;

  const leerJson = async (ruta) => {
    const r = await fetch(ruta, { cache: "no-cache" }); // los datos cambian entre versiones: siempre se pregunta al servidor si hay otros
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };

  /** Los tres niveles de ajustes del viaje en pantalla (`general` lleva el coche de «Mi coche»; sus redes preferidas, solo las que siguen en los datos: lo que ve la pantalla es lo que filtra el motor). */
  const datosDelCoche = () => ({ P: aplicarCoche(P, coche), factorConsumo: coche ? factorDeCoche(coche, P) : 1, cargaMaxKw: coche?.cargaMaxKw ?? null, consumoRef: coche?.consumoRef ?? null, nombre: sinCoche ? null : coche?.nombre ?? null });
  const ajustesCompletos = (v = viaje) => {
    const viajeCarga = { ...v.viaje, ...valoresDeCarga(carga, { hayTarjetas: tarjetasDelUsuario().length > 0 }) };
    const solo = v.solo?.redesAnadidas === undefined ? v.solo : { ...v.solo, redesAnadidas: anadidasVigentes(v.solo.redesAnadidas) };
    return { general: { ...general, redesPreferidas: preferidasVigentes(), coche: datosDelCoche() }, viaje: { ...viajeCarga, redesAnadidas: anadidasVigentes(viajeCarga.redesAnadidas) }, soloEsteViaje: solo };
  };
  /** Las tarjetas del usuario que existen en el catálogo (mientras los datos cargan, las guardadas tal cual; sin catálogo, ninguna). */
  const tarjetasDelUsuario = () => (estadoDatos === "cargando" ? general.tarjetas : general.tarjetas.filter((id) => catalogo.some((t) => t.id === id)));

  // ---- lugares
  let guardarPendiente = null;
  const programarGuardado = () => {
    clearTimeout(guardarPendiente);
    guardarPendiente = setTimeout(guardarFormulario, 400);
  };
  const origen = crearLugar({
    clave: "origen", etiqueta: "Origen", ejemplo: "Un favorito, un sitio o una dirección", nombreDelMapa: "Origen en el mapa",
    alCambiar: () => { origen.quitarError(); programarGuardado(); },
  });
  const destino = crearLugar({
    clave: "destino", etiqueta: "Destino", ejemplo: "Un favorito, un sitio o una dirección", nombreDelMapa: "Destino en el mapa",
    sesgo: () => { const o = origen.obtener(); return o ? { lat: o.lat, lon: o.lon } : undefined; },
    alCambiar: () => { destino.quitarError(); programarGuardado(); },
  });
  $("#slot-origen").replaceWith(origen.raiz);
  $("#slot-destino").replaceWith(destino.raiz);

  // ---- puntos intermedios («Pasando por»): hasta MAX_POR, solo en la ida, con «Solo ida» y con «Ida y vuelta»
  const contenedorPor = $("#intermedios");
  const filaPor = $(".fila-por");
  const btnPor = $("#anadir-intermedio");
  const camposPor = [];   // [{ lugar, caja }] en el orden de la ruta
  let contadorPor = 0;

  function rotularPor() {
    camposPor.forEach((c, i) => {
      const n = i + 1;
      const sufijo = $("#tr-idavuelta").checked ? " (solo en la ida)" : "";
      const rotulo = (camposPor.length > 1 ? `Pasando por ${n}` : "Pasando por") + sufijo;
      c.lugar.rotular(rotulo, `punto intermedio ${n}`, String(n));
      c.quitar.setAttribute("aria-label", `Quitar el punto intermedio ${n}`);
    });
    filaPor.hidden = camposPor.length >= MAX_POR;
    // la ayuda sigue a la elección: con «Ida y vuelta» se dice que la vuelta no pasa por ellos
    $("#ayuda-por").textContent = $("#tr-idavuelta").checked
      ? `Hasta ${MAX_POR} puntos intermedios, solo en la ida. La vuelta va de destino a origen sin pasar por ellos.`
      : `Hasta ${MAX_POR} puntos intermedios en el camino.`;
  }

  function anadirPor(restaurado = null) {
    if (camposPor.length >= MAX_POR) return null;
    const lugar = crearLugar({
      clave: `por${++contadorPor}`, etiqueta: "Pasando por (solo en la ida)", corta: "punto intermedio", marca: "1",
      ejemplo: "Un favorito, un sitio o una dirección", nombreDelMapa: "Punto intermedio en el mapa",
      sesgo: () => { const o = origen.obtener(); return o ? { lat: o.lat, lon: o.lon } : undefined; },
      alCambiar: () => { lugar.quitarError(); programarGuardado(); },
    });
    const quitar = h("button", { type: "button", class: "enlace-boton peligro quitar-por", onclick: () => quitarPor(campo) }, "× Quitar");
    const caja = h("div", { class: "intermedio" }, lugar.raiz, quitar);
    const campo = { lugar, caja, quitar };
    camposPor.push(campo);
    contenedorPor.append(caja);
    if (restaurado) lugar.restaurar(restaurado);
    rotularPor();
    return campo;
  }

  function quitarPor(campo) {
    const i = camposPor.indexOf(campo);
    if (i < 0) return;
    campo.lugar.destruir();
    campo.caja.remove();
    camposPor.splice(i, 1);
    rotularPor();
    guardarFormulario();
    btnPor.focus();
  }

  btnPor.addEventListener("click", () => {
    const campo = anadirPor();
    campo?.lugar.input.focus();
    guardarFormulario();
  });

  // ---- parámetros del coche
  try {
    const r = await fetch("datos/vehiculo.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(String(r.status));
    P = parametros(await r.json());
  } catch {
    mostrarErrores(["No se han podido cargar los datos del coche (datos/vehiculo.json). Recarga la página."]);
    btnCalcular.disabled = true;
  }

  // ---- «Mi coche»: la ficha (Marca → Modelo → Año → Versión, batería disponible, consumo de referencia, carga rápida máxima) se guarda en el dispositivo.
  // Lista cerrada (usuario, 28-nov): el coche se elige del listado de eléctricos de batería matriculados en España desde 2020 con al menos 250 km WLTP
  // (datos/vehiculos_es.json, que se carga al abrir la página). Quien no está en el listado no puede usar la app: «Mi coche no está» solo explica eso y
  // ofrece «Proponer un coche que falta» (mailto). Una ficha guardada que no corresponde a un grupo del listado (las viejas de texto libre, un grupo que ya no
  // existe) no vale: sale la ficha obligatoria, VACÍA (usuario, 28-nov: nada preseleccionado; Modelo, Versión y Año desactivados hasta elegir el anterior). Si el listado no carga, la app no se puede usar.
  const seccionCoche = $("#mi-coche");
  const lineaCocheEl = $("#coche-linea");
  const fichaCoche = $("#coche-ficha");
  const erroresCoche = $("#coche-errores");
  const cambiarCoche = $("#coche-cambiar");
  const cancelarCoche = $("#coche-cancelar");
  const guardarCoche = $("#coche-guardar");
  const continuarCoche = $("#coche-continuar");
  const bloqueLista = $("#coche-lista");
  const bloqueResto = $("#coche-resto");
  const estadoLista = $("#coche-cargando");
  const origenCoche = $("#coche-origen");
  const botonNoEsta = $("#coche-no-esta");
  const avisoNoEsta = $("#coche-falta");
  const seleccion = { marca: $("#coche-sel-marca"), modelo: $("#coche-sel-modelo"), anio: $("#coche-sel-anio"), version: $("#coche-sel-version") };
  const numeros = { bateria: $("#coche-bateria"), consumo: $("#coche-consumo"), carga: $("#coche-carga") };
  // Acabado: lista cerrada de la versión elegida (viene en la fila del listado, de la lista propia); sin acabados en la versión, el campo no aparece. Solo para reconocer el coche: no entra en ningún cálculo
  const acabado = $("#coche-acabado");
  const campoAcabado = $("#coche-acabado-campo");
  // Consumo de referencia (usuario, 11-dic): Wh/km a 110 km/h constantes, en llano, a 23 °C y sin viento; editable. La lista sugiere uno para cada versión (datosDeGrupo) y «Volver al sugerido»
  // lo recupera; escrito a mano, la ficha lo guarda como propio (`consumoRefPropio`) y la lista deja de pisarlo. La batería, la autonomía a 110 km/h y el aviso de una batería que no cuadra se pintan en vivo.
  const consumoSugerido = $("#coche-consumo-sugerido");
  const estadoConsumo = $("#coche-consumo-estado");
  const lineaAutonomia = $("#coche-autonomia");
  const avisoBat = $("#coche-bateria-aviso");
  function pintarEstadoNumeros() {
    const g = grupoElegido();
    const d = g ? datosDeGrupo(g, P) : null;
    const ref = leerNumero(numeros.consumo.value), bat = leerNumero(numeros.bateria.value);
    const estado = textoEstadoConsumo(ref, d?.textoReferencia ?? null);
    estadoConsumo.hidden = !estado;
    estadoConsumo.textContent = estado ?? "";
    consumoSugerido.hidden = !(d?.consumoRef != null && ref !== d.consumoRef);
    const autonomia = textoAutonomiaReferencia(bat, ref);
    lineaAutonomia.hidden = !autonomia;
    lineaAutonomia.textContent = autonomia ?? "";
    // la regla de la batería es de cada versión (su autonomía y su consumo WLTP): el aviso no impide guardar
    const aviso = g && Number.isFinite(bat) ? avisoBateria(g, bat) : null;
    avisoBat.hidden = !aviso;
    avisoBat.textContent = aviso ?? "";
  }
  $("#coche-falta-enlace").href = correoCoche();
  let hayCocheGuardado = false;
  let vehiculos = null;        // índice del listado; null mientras no ha cargado (o si no cargó)
  let estadoFicha = "cargando"; // "cargando" | "lista" | "fallo" (el listado no cargó: la app no se puede usar)
  let versionesDelModelo = []; // opciones del selector de versión (las del año elegido): [{ id, etiqueta, etiquetaAnios, grupo }]

  const todosLosCampos = () => [...Object.values(seleccion), ...Object.values(numeros), acabado];
  const rellenarSelect = (el, opciones, textoVacio, valor = "") => {
    el.replaceChildren(h("option", { value: "" }, textoVacio), ...opciones.map(([v, t]) => h("option", { value: v }, t)));
    el.disabled = opciones.length === 0;
    el.value = opciones.some(([v]) => v === valor) ? valor : "";
  };
  const grupoElegido = () => versionesDelModelo.find((v) => v.id === seleccion.version.value)?.grupo ?? null;

  function aplicarEstado() {
    estadoLista.textContent = estadoFicha === "fallo" ? "No se pudo cargar la lista de coches. Recarga la página." : "Cargando la lista de coches…";
    estadoLista.hidden = estadoFicha === "lista";
    bloqueLista.hidden = estadoFicha !== "lista";
    bloqueResto.hidden = estadoFicha !== "lista";
    if (estadoFicha !== "lista") origenCoche.hidden = true;
  }
  function decirNoEsta(abierto) {
    avisoNoEsta.hidden = !abierto;
    botonNoEsta.setAttribute("aria-expanded", String(abierto));
  }

  /**
   * Marca → Modelo → Año → Versión → Acabado (usuario, 28-nov): cada nivel vacía lo que depende de él y queda desactivado hasta elegir el anterior. El año ofrece la unión de los
   * años de las versiones del modelo (con uno solo, se elige solo); la versión, las que tienen matriculaciones ese año, con sus años de venta; el acabado, los de la versión.
   */
  function poblarCadena({ marca = "", modelo = "", anio = "", id = "", acabado: acabadoElegido = "" } = {}) {
    rellenarSelect(seleccion.marca, vehiculos.marcas().map((m) => [m, m]), "Elige la marca", marca);
    rellenarSelect(seleccion.modelo, seleccion.marca.value ? vehiculos.modelos(seleccion.marca.value).map((m) => [m, m]) : [], "Elige el modelo", modelo);
    const anios = seleccion.modelo.value ? vehiculos.anios(seleccion.marca.value, seleccion.modelo.value).map((a) => [String(a), String(a)]) : [];
    rellenarSelect(seleccion.anio, anios, "Elige el año", String(anio));
    if (anios.length === 1) seleccion.anio.value = anios[0][0];
    versionesDelModelo = seleccion.anio.value ? vehiculos.versiones(seleccion.marca.value, seleccion.modelo.value, seleccion.anio.value) : [];
    rellenarSelect(seleccion.version, versionesDelModelo.map((v) => [v.id, v.etiquetaAnios]), "Elige la versión", id);
    const g = grupoElegido();
    const acabados = acabadosDeGrupo(g);
    campoAcabado.hidden = acabados.length === 0;
    rellenarSelect(acabado, acabados.map((a) => [a, a]), "Sin indicar", acabadoElegido);
  }

  // ¿La batería y la carga de la ficha son las del grupo? (al abrir la ficha, para decir de dónde salen solo si es verdad; el consumo de referencia tiene su propia línea)
  function numerosSonDe(d) {
    const igual = (campo, x) => x == null || leerNumero(numeros[campo].value) === x;
    return igual("bateria", d.bateriaKwh) && igual("carga", d.cargaMaxKw);
  }
  function decirOrigen(g, { rellenar }) {
    const d = datosDeGrupo(g, P);
    if (rellenar) {
      // lo que el grupo no trae queda vacío: lo escribe el usuario (no se arrastra el dato del coche anterior)
      numeros.bateria.value = d.bateriaKwh != null ? numeroCorto(d.bateriaKwh) : "";
      numeros.carga.value = d.cargaMaxKw != null ? numeroCorto(d.cargaMaxKw) : "";
      numeros.consumo.value = d.consumoRef != null ? numeroCorto(d.consumoRef) : "";
    }
    pintarEstadoNumeros();
    const ver = rellenar || numerosSonDe(d);
    origenCoche.hidden = !ver;
    if (ver) origenCoche.textContent = d.texto;
  }

  /** La parte de identidad de la ficha: el grupo del listado al que corresponde (si lo hay); si no, la cadena vacía. */
  function ponerIdentidad(c) {
    if (estadoFicha !== "lista") return;
    const g = grupoDeFicha(vehiculos, c);
    if (g) {
      poblarCadena({ marca: g.marca, modelo: g.modelo, anio: c.anio ?? "", id: g.id, acabado: c.acabado ?? "" });
      decirOrigen(g, { rellenar: false });
    } else {
      poblarCadena({});
      origenCoche.hidden = true;
    }
  }

  // quita los errores de un intento de guardar (al elegir o escribir algo, ya no valen)
  function quitarErrores() {
    erroresCoche.hidden = true;
    erroresCoche.replaceChildren();
    for (const el of todosLosCampos()) el.removeAttribute("aria-invalid");
  }
  function limpiarErrores() { quitarErrores(); decirNoEsta(false); }
  // sin versión elegida los números quedan vacíos
  const vaciarNumeros = () => { for (const el of Object.values(numeros)) el.value = ""; pintarEstadoNumeros(); };

  function ponerFicha(c) {
    numeros.bateria.value = numeroCorto(c.bateriaKwh);
    numeros.consumo.value = numeroCorto(c.consumoRef);
    numeros.carga.value = numeroCorto(c.cargaMaxKw);
    limpiarErrores();
    ponerIdentidad(c);
    pintarEstadoNumeros();
  }
  /** La ficha de la primera vez (o sin ficha válida): nada elegido, Modelo, Versión y Año desactivados, y los números vacíos hasta elegir la versión. */
  function ponerFichaVacia() {
    vaciarNumeros();
    limpiarErrores();
    origenCoche.hidden = true;
    if (estadoFicha === "lista") poblarCadena({});
  }

  function asegurarVehiculos() {
    return fetch("datos/vehiculos_es.json", { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((j) => { const idx = indexarVehiculos(j.vehiculos, { anioFinal: Number(String(j.datosHasta ?? "").slice(0, 4)) || null, idsFusionados: j.idsFusionados ?? {} }); if (!idx.marcas().length) throw new Error("lista vacía"); vehiculos = idx; return true; })
      .catch(() => false);
  }

  // Se puede calcular con una ficha guardada o tras «Continuar» sin indicar el coche (usuario, 28-nov)
  const puedeCalcular = () => hayCocheGuardado || sinCoche;
  function mostrarFicha(abierta) {
    fichaCoche.hidden = !abierta;
    // sin ficha válida ni «Continuar», no se ve el formulario del viaje
    $("#formulario").hidden = !puedeCalcular();
    $("#coche-obligatorio").hidden = puedeCalcular() || estadoFicha !== "lista";
    lineaCocheEl.hidden = abierta || !puedeCalcular();
    cancelarCoche.hidden = !puedeCalcular();
    continuarCoche.hidden = puedeCalcular() || estadoFicha !== "lista";
    $("#preferencias").hidden = !puedeCalcular(); // la primera visita pide solo el coche; margen y preferencias (con sus valores por defecto ya activos) van plegados debajo
    cambiarCoche.setAttribute("aria-expanded", String(abierta));
    if (!abierta && coche) $("#coche-texto").textContent = sinCoche ? LINEA_SIN_COCHE : lineaCoche(coche).replaceAll(NB, " ");
  }

  if (P) {
    const guardada = leerAlmacen(CLAVE_COCHE);
    coche = leerCoche(guardada, P);
    ponerFicha(coche);
    aplicarEstado();
    mostrarFicha(true); // mientras carga el listado solo se ve «Cargando la lista de coches…»
    asegurarVehiculos().then((ok) => {
      estadoFicha = ok ? "lista" : "fallo";
      // vale la ficha guardada si es de un grupo del listado; si no, se vuelve a elegir, con la ficha vacía (`coche` queda en el de por defecto, que no se ve ni se usa: el formulario del viaje está oculto)
      const grupoGuardado = ok ? grupoDeFicha(vehiculos, coche) : null;
      hayCocheGuardado = ok && hayFicha(guardada) && grupoGuardado !== null;
      if (ok && !hayCocheGuardado) coche = cocheDefecto(P);
      // un acabado guardado que ya no está en la lista de la versión se lee como «Sin indicar»
      else if (hayCocheGuardado && coche.acabado && acabadoVigente(grupoGuardado, coche.acabado) === "") { const { acabado: _viejo, ...sinAcabado } = coche; coche = sinAcabado; }
      // «Continuar» de una visita anterior: sin ficha, se sigue con la de por defecto
      sinCoche = ok && !hayCocheGuardado && leerAlmacen(CLAVE_SIN_COCHE) === true;
      // el consumo de referencia: el propio del usuario se respeta; si no, sigue lo que sugiere la lista (y una ficha de antes, con factor y ajuste, se convierte)
      if (hayCocheGuardado) coche = conReferenciaDeLista(coche, guardada, grupoGuardado, P);
      aplicarEstado();
      if (hayCocheGuardado || !ok) ponerFicha(coche); else ponerFichaVacia();
      mostrarFicha(!puedeCalcular());
    });
  } else {
    seccionCoche.hidden = true;
  }

  // Selectores encadenados: cada cambio vacía lo que depende de él; al elegir la versión se rellenan los tres números (y el año si solo hay uno)
  for (const el of [...Object.values(seleccion), acabado, ...Object.values(numeros)]) el.addEventListener(el.tagName === "SELECT" ? "change" : "input", quitarErrores);
  // (sin versión elegida los números quedan vacíos: no se arrastra el dato del coche anterior)
  seleccion.marca.addEventListener("change", () => { poblarCadena({ marca: seleccion.marca.value }); vaciarNumeros(); origenCoche.hidden = true; });
  seleccion.modelo.addEventListener("change", () => { poblarCadena({ marca: seleccion.marca.value, modelo: seleccion.modelo.value }); vaciarNumeros(); origenCoche.hidden = true; });
  // otro año del mismo modelo: si la versión elegida también se vende ese año, se queda (con sus números y su acabado); si no, hay que elegir otra
  seleccion.anio.addEventListener("change", () => {
    poblarCadena({ marca: seleccion.marca.value, modelo: seleccion.modelo.value, anio: seleccion.anio.value, id: seleccion.version.value, acabado: acabado.value });
    if (!grupoElegido()) { vaciarNumeros(); origenCoche.hidden = true; }
  });
  // otra versión = otro coche: se rellenan los números, con el consumo de referencia que sugiere la lista para esa versión
  seleccion.version.addEventListener("change", () => {
    poblarCadena({ marca: seleccion.marca.value, modelo: seleccion.modelo.value, anio: seleccion.anio.value, id: seleccion.version.value });
    const g = grupoElegido();
    if (g) decirOrigen(g, { rellenar: true }); else { vaciarNumeros(); origenCoche.hidden = true; }
  });
  // la batería o la carga escritas a mano ya no son «de la lista»; las líneas en vivo (consumo, autonomía, aviso de la batería) se repintan con cualquier número
  for (const k of ["bateria", "carga"]) numeros[k].addEventListener("input", () => { origenCoche.hidden = true; });
  for (const k of Object.keys(numeros)) numeros[k].addEventListener("input", pintarEstadoNumeros);
  // «Volver al sugerido»: el consumo de referencia que la lista da a esta versión (la ficha deja de ser «propia» al guardar)
  consumoSugerido.addEventListener("click", () => {
    const g = grupoElegido();
    const d = g ? datosDeGrupo(g, P) : null;
    if (d?.consumoRef == null) return;
    numeros.consumo.value = numeroCorto(d.consumoRef);
    quitarErrores();
    pintarEstadoNumeros();
    numeros.consumo.focus();
  });

  // «Mi coche no está»: no abre ningún modo manual; dice que la calculadora no está disponible para ese coche y ofrece proponerlo
  botonNoEsta.addEventListener("click", () => decirNoEsta(avisoNoEsta.hidden));

  // sin coche elegido, la ficha se abre vacía (para elegir uno)
  cambiarCoche.addEventListener("click", () => { if (sinCoche) ponerFichaVacia(); else ponerFicha(coche); mostrarFicha(true); seleccion.marca.focus(); });
  // «Continuar» (usuario, 28-nov): sigue sin elegir coche, con la ficha por defecto (el C-HR+); se recuerda en este navegador
  continuarCoche.addEventListener("click", () => {
    if (estadoFicha !== "lista") return;
    sinCoche = true;
    coche = cocheDefecto(P);
    escribirAlmacen(CLAVE_SIN_COCHE, true);
    limpiarErrores();
    mostrarFicha(false);
    cambiarCoche.focus();
  });
  cancelarCoche.addEventListener("click", () => { mostrarFicha(false); cambiarCoche.focus(); });
  fichaCoche.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (guardarCoche.disabled || estadoFicha !== "lista") return;
    const g = grupoElegido();
    const datos = {
      marca: seleccion.marca.value, modelo: seleccion.modelo.value, version: g ? versionesDelModelo.find((v) => v.id === g.id).etiqueta : "",
      anio: seleccion.anio.value ? Number(seleccion.anio.value) : null, id: g ? g.id : null, acabado: g ? acabadoVigente(g, acabado.value) : "",
    };
    // el consumo de referencia es del usuario («propio») si no es el que sugiere la lista para esta versión (sin sugerencia, siempre)
    const sugerido = g ? datosDeGrupo(g, P).consumoRef : null;
    const referencia = leerNumero(numeros.consumo.value);
    const erroresExtra = seleccion.anio.value ? [] : [{ campo: "anio", texto: "Año: elige el año de matriculación." }];
    const { coche: nuevo, errores: errs } = validarCoche({
      ...datos,
      bateriaKwh: leerNumero(numeros.bateria.value) ?? Number.NaN,
      consumoRef: referencia ?? Number.NaN,
      consumoRefPropio: sugerido == null || Math.round(referencia) !== sugerido,
      cargaMaxKw: leerNumero(numeros.carga.value) ?? Number.NaN,
    });
    // Marca → Modelo → Versión → Año, y luego los números (el orden de la pantalla)
    const orden = ["marca", "modelo", "anio", "version", "acabado", "bateria", "carga", "consumo"];
    // los tres selectores sin elegir dicen «elige…» (no «obligatoria»)
    const ELIGE = { marca: "Marca: elige la marca.", modelo: "Modelo: elige el modelo.", version: "Versión: elige la versión." };
    const errores = [...errs, ...erroresExtra.filter((e) => !errs.some((x) => x.campo === e.campo))]
      .map((e) => (ELIGE[e.campo] && !seleccion[e.campo].value ? { ...e, texto: ELIGE[e.campo] } : e))
      .sort((a, b) => orden.indexOf(a.campo) - orden.indexOf(b.campo));
    for (const el of todosLosCampos()) el.removeAttribute("aria-invalid");
    const campoDe = (c) => seleccion[c] ?? numeros[c] ?? acabado;
    if (errores.length) {
      for (const e of errores) campoDe(e.campo).setAttribute("aria-invalid", "true");
      erroresCoche.hidden = false;
      erroresCoche.replaceChildren(errores.length === 1 ? h("p", {}, errores[0].texto) : h("ul", {}, errores.map((e) => h("li", {}, e.texto))));
      campoDe(errores[0].campo).focus();
      return;
    }
    // el acabado no cambia ningún cálculo: solo con otro coche (o otros números) un resultado ya calculado deja de valer
    const sinAcabado = (c) => JSON.stringify({ ...c, acabado: undefined });
    const cambio = sinAcabado(nuevo) !== sinAcabado(coche);
    coche = nuevo;
    hayCocheGuardado = true;
    // con un coche guardado se deja de calcular «sin indicar» (y el resultado de antes, hecho con los valores de referencia, ya no vale)
    const veniaSinCoche = sinCoche;
    sinCoche = false;
    escribirAlmacen(CLAVE_SIN_COCHE, false);
    escribirAlmacen(CLAVE_COCHE, guardadoDeCoche(coche));
    // el factor de consumo vivía en el formulario de cada viaje: ya está en la ficha guardada, se quita del formulario guardado
    const viejo = leerAlmacen(CLAVE_FORMULARIO);
    if (viejo?.valores && "factor" in viejo.valores) { delete viejo.valores.factor; escribirAlmacen(CLAVE_FORMULARIO, viejo); }
    // con otro coche, un resultado ya calculado (y su plan de carga) deja de valer
    if (cambio || veniaSinCoche) reevaluar();
    ponerFicha(coche);
    mostrarFicha(false);
    cambiarCoche.focus();
  });


  // ---- formulario: valores por defecto y guardado
  const campos = CAMPOS_VIAJE; // sin las cuatro preferencias de carga de antes: son de la configuración general
  const val = (id) => $(`#${id}`).value;
  const poner = (id, v) => { $(`#${id}`).value = v; };

  const minFecha = hoy();
  for (const id of ["salida-fecha", "vuelta-fecha"]) $(`#${id}`).min = minFecha;
  poner("salida-fecha", sumarDias(minFecha, 1));
  poner("salida-hora", "08:00");
  poner("vuelta-fecha", sumarDias(minFecha, 1));
  poner("vuelta-hora", "17:00");

  // Con «Solo ida» no hay fecha ni hora de vuelta ni «Salgo de vuelta con». Con un viaje en pantalla, lo que cuenta es el del último «Calcular»
  const conVuelta = () => (viaje ? viaje.entrada.idaYVuelta : $("#tr-idavuelta").checked);
  function actualizarTrayecto() {
    $("#grupo-vuelta-fecha").hidden = !$("#tr-idavuelta").checked;
    $("#grupo-vuelta").hidden = !conVuelta();
    rotularPor();
  }

  function guardarFormulario() {
    escribirAlmacen(CLAVE_FORMULARIO, guardadoDeFormulario({
      origen: origen.obtener(), destino: destino.obtener(),
      por: camposPor.map((c) => c.lugar.obtener()),
      idaYVuelta: $("#tr-idavuelta").checked,
      valores: Object.fromEntries(campos.map((id) => [id, val(id)])),
    }));
  }

  /** Pone en el formulario lo guardado (al abrir la página y, con «Cancelar», lo del último «Calcular»). `soloViaje`: solo lo que esconde el formulario plegado. */
  function restaurarFormulario(g, { soloViaje = false } = {}) {
    if (!g) return;
    if (g.origen) origen.restaurar(g.origen);
    if (g.destino) destino.restaurar(g.destino);
    while (camposPor.length) { const c = camposPor.pop(); c.lugar.destruir(); c.caja.remove(); }
    for (const l of g.por) anadirPor(l);
    rotularPor();
    $("#tr-idavuelta").checked = g.idaYVuelta;
    $("#tr-ida").checked = !g.idaYVuelta;
    // una fecha ya pasada no se restaura (lo filtra leerGuardado): se queda la de mañana
    const ids = soloViaje ? ["salida-fecha", "vuelta-fecha", "ocupantes", "equipaje"] : Object.keys(g.valores);
    for (const id of ids) if (g.valores[id] !== undefined) poner(id, g.valores[id]);
    // un valor a medias guardado mientras se tecleaba (p. ej. «1» al borrar cifras de la velocidad) no se recupera: vuelve el de fábrica
    const fuera = (id, [min, max]) => { const x = leerNumero(val(id)); return x !== null && (Number.isNaN(x) || x < min || x > max); };
    if (val("velocidad-relativa") === "" || fuera("velocidad-relativa", LIMITES_RELATIVA)) poner("velocidad-relativa", String(RELATIVA_DEFECTO));
    if (fuera("velocidad-maxima", LIMITES_MAXIMA)) poner("velocidad-maxima", "");
    if (val("vuelta-fecha") < val("salida-fecha")) poner("vuelta-fecha", val("salida-fecha"));
  }
  restaurarFormulario(leerGuardado(leerAlmacen(CLAVE_FORMULARIO), { campos, minFecha }));
  actualizarTrayecto();

  // ---- velocidad: el campo «Velocidad» de la franja; el aviso, cuando el valor supera el límite. Una sugerencia «solo este viaje» (p. ej. «Ir al 90 %») se ve en el campo
  const campoVelocidad = $("#velocidad-relativa");
  function actualizarVelocidad() {
    const solo = viaje?.solo.velocidadRelativa;
    if (solo !== undefined && document.activeElement !== campoVelocidad && leerNumero(campoVelocidad.value) !== solo) campoVelocidad.value = numeroCorto(solo);
    $("#aviso-velocidad").hidden = !superaLimite(campoVelocidad.value);
  }

  function actualizarPeso() {
    const o = leerNumero(val("ocupantes"));
    const e = leerNumero(val("equipaje"));
    const linea = $("#linea-peso");
    if (!P || o === null || e === null || Number.isNaN(o) || Number.isNaN(e) || o < 0 || e < 0 || !Number.isInteger(o)) {
      linea.textContent = "";
      return;
    }
    const total = P.masa_vacio + P.peso_ocupante * o + e;
    const sobra = total > P.masa_maxima;
    linea.textContent = sobra
      ? `Con ese peso (${numero(total)} kg) se supera la masa máxima autorizada del coche (${numero(P.masa_maxima)} kg).`
      : lineaPeso(total, P.peso_ocupante);
    linea.classList.toggle("error", sobra);
  }
  actualizarPeso();

  // ---- configuración general (margen, redes preferidas, tarjetas) y bloque «Carga» del viaje
  const pref = { margen: $("#pref-margen") };
  opcionesSelect(pref.margen, OPCIONES.margen(), general.margen);
  const selCarga = { potenciaMin: $("#carga-potencia"), tomasMin: $("#carga-tomas") };
  for (const [k, el] of Object.entries(selCarga)) opcionesSelect(el, OPCIONES[k](), carga[k]);

  const cargaDelViaje = () => cargaEfectiva(carga, viaje?.solo ?? {});
  /** Las redes preferidas que existen en los datos, de más a menos sitios (con los datos sin cargar, las guardadas tal cual). */
  const preferidasVigentes = () => (redes.length ? redes.filter((r) => general.redesPreferidas.includes(r.nombre)).map((r) => r.nombre) : general.redesPreferidas);
  /** Las redes añadidas solo para un viaje que siguen existiendo en los datos (como las preferidas: una red que un censo nuevo renombró deja de contar, pero lo guardado se conserva). Con los datos sin cargar, tal cual. */
  const anadidasVigentes = (lista) => (redes.length ? (lista ?? []).filter((n) => redes.some((r) => r.nombre === n)) : (lista ?? []));
  const sitiosDe = (nombre) => redes.find((r) => r.nombre === nombre)?.sitios;
  const textoSitios = (n) => (Number.isFinite(n) ? `${numero(n)} ${n === 1 ? "sitio" : "sitios"}` : "");
  /** Las redes del viaje en pantalla (o del próximo): las preferidas menos las quitadas, más las añadidas. Vacía = todas. */
  const redesDelViaje = () => { const c = cargaDelViaje(); return redesEfectivas(preferidasVigentes(), anadidasVigentes(c.redesAnadidas), c.redesQuitadas); };
  const hayTarjetas = () => tarjetasDelUsuario().length > 0;

  /** Una casilla con su nombre y, debajo, lo que se sepa de ella (discreto). */
  const marca = ({ id, nombre, detalle, extra, marcada, alCambiar, dato }) => h("label", { class: "marca", for: id },
    h("input", { type: "checkbox", id, checked: marcada, "data-dato": dato, onchange: alCambiar }),
    h("span", { class: "marca-texto" }, h("span", { class: "marca-nombre" }, nombre), detalle ? h("small", { class: "marca-detalle" }, detalle) : null, extra ?? null));
  const fechaCorta = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f)) ? String(f).split("-").reverse().join("/") : String(f ?? ""));
  const TIPO_TARJETA = { red: "De una red", itinerancia: "De itinerancia" };
  /** Lo que se sabe de una tarjeta, discreto y debajo de su nombre: dónde vale, su precio (o «no publicado»), una nota si la hay y la fuente con su fecha (con enlace si es una dirección). */
  function fuenteTarjeta(t) {
    const fuente = String(t.fuente ?? "");
    const enlace = /^https?:\/\//.test(fuente) ? (() => { try { return h("a", { href: fuente, target: "_blank", rel: "noopener" }, new globalThis.URL(fuente).hostname.replace(/^www\./, "")); } catch { return fuente; } })() : fuente;
    return [
      h("small", { class: "marca-detalle marca-vale" }, textoValeEn(t)),
      h("small", { class: "marca-detalle marca-precio" }, textoPrecioTarjeta(t)),
      typeof t.nota === "string" && t.nota ? h("small", { class: "marca-detalle marca-nota" }, t.nota) : null,
      t.fuente || t.fecha ? h("small", { class: "marca-fuente" }, "Fuente: ", enlace || null, t.fecha ? `${fuente ? ", " : ""}${fechaCorta(t.fecha)}` : "") : null,
    ];
  }

  /** Configuración general: el margen, las 12 redes mayores (con sus sitios) y el catálogo de tarjetas; y la línea de resumen. */
  function pintarGeneral() {
    pref.margen.value = String(general.margen);
    const top = redes.slice(0, MAX_REDES_PREFERIDAS);
    const estado = $("#pref-redes-estado");
    estado.hidden = top.length > 0;
    estado.textContent = estadoDatos === "cargando" ? "Cargando las redes…" : "No se han podido cargar las redes de carga. Recarga la página.";
    $("#pref-redes").replaceChildren(...top.map((r, i) => marca({
      id: `pref-red-${i}`, nombre: r.nombre, detalle: textoSitios(r.sitios), dato: r.nombre, marcada: general.redesPreferidas.includes(r.nombre), alCambiar: alCambiarRedesPreferidas,
    })));
    $("#pref-tarjetas-grupo").hidden = catalogo.length === 0;
    $("#pref-tarjetas").replaceChildren(...catalogo.map((t, i) => marca({
      id: `pref-tarjeta-${i}`, nombre: t.nombre, detalle: TIPO_TARJETA[t.tipo] ?? "", extra: fuenteTarjeta(t), dato: t.id, marcada: general.tarjetas.includes(t.id), alCambiar: alCambiarTarjetas,
    })));
    pintarResumenGeneral();
  }
  function pintarResumenGeneral() {
    const nRedes = preferidasVigentes().length;
    const partes = [`${general.margen} %`, nRedes ? `${nRedes} ${nRedes === 1 ? "red preferida" : "redes preferidas"}` : "todas las redes"];
    if (catalogo.length) partes.push(hayTarjetas() ? `${tarjetasDelUsuario().length} ${tarjetasDelUsuario().length === 1 ? "tarjeta" : "tarjetas"}` : "sin tarjetas");
    $("#preferencias-resumen").textContent = partes.join(" · ");
    $("#pref-tarjetas-vacio").hidden = hayTarjetas();
  }
  const marcadas = (selector) => [...$(selector).querySelectorAll('input[type="checkbox"]')].filter((i) => i.checked).map((i) => i.dataset.dato);
  /** Cambiar la configuración general con un viaje en pantalla lo recalcula sin red (nada se descarta). */
  function cambioGeneral() {
    guardarGeneral();
    pintarResumenGeneral();
    sincronizarFranja();
    reevaluar();
  }
  function alCambiarRedesPreferidas() {
    general = { ...general, redesPreferidas: marcadas("#pref-redes") };
    // lo desmarcado «solo para un viaje» de una red que ya no es preferida no tiene sentido: se quita
    carga = { ...carga, redesQuitadas: carga.redesQuitadas.filter((n) => general.redesPreferidas.includes(n)) };
    guardarCarga();
    cambioGeneral();
  }
  function alCambiarTarjetas() {
    general = { ...general, tarjetas: marcadas("#pref-tarjetas") };
    cambioGeneral();
  }
  pref.margen.addEventListener("change", () => { general = { ...general, margen: leerPreferencia("margen", pref.margen.value) }; cambioGeneral(); });

  // ---- el bloque «Carga»: lo que el usuario cambia vale para este viaje y para los siguientes; lo que una sugerencia o «Ver» cambió solo para este viaje se superpone hasta el próximo «Calcular»
  /** Un cambio del usuario en «Carga»: pasa a lo guardado, suelta de «solo este viaje» lo que ese control tenía encima y, con un viaje en pantalla, lo recalcula sin red. */
  function cambiarCarga(cambios) {
    const r = editarCarga(carga, viaje?.solo ?? {}, cambios);
    carga = r.base;
    if (viaje) viaje.solo = r.solo;
    guardarCarga();
    sincronizarFranja();
    if (viaje) reevaluar();
  }
  function opcionesRadio(caja, nombre, textos, claves, alElegir) {
    caja.replaceChildren(...claves.map((clave) => h("label", { class: "opcion opcion-ayuda" },
      h("input", { type: "radio", name: nombre, value: clave, onchange: () => alElegir(clave) }),
      h("span", { class: "opcion-texto" }, h("span", {}, textos[clave].etiqueta), h("small", { class: "opcion-ayuda-texto" }, textos[clave].ayuda)))));
  }
  const marcarRadio = (caja, valor) => { for (const i of caja.querySelectorAll("input")) i.checked = i.value === valor; };
  opcionesRadio($("#opciones-prioridad"), "carga-prioridad", TEXTO_PRIORIDAD, PRIORIDADES, (p) => cambiarCarga({ prioridad: p }));
  opcionesRadio($("#opciones-tarjetas"), "carga-tarjetas", TEXTO_MODO_TARJETAS, MODOS_TARJETAS, (m) => cambiarCarga({ modoTarjetas: m }));
  for (const [k, el] of Object.entries(selCarga)) el.addEventListener("change", () => cambiarCarga({ [k]: leerPreferencia(k, el.value) }));

  function cambiarRedes({ quitadas, anadidas }) {
    const ef = cargaDelViaje();
    cambiarCarga({ redesQuitadas: quitadas ?? ef.redesQuitadas, redesAnadidas: anadidas ?? ef.redesAnadidas });
  }
  const cajaAnadir = $("#anadir-red-caja");
  const botonAnadir = $("#anadir-red");
  const campoBuscar = $("#buscar-red");
  const resultadosRed = $("#resultados-red");
  function cerrarBusqueda() {
    cajaAnadir.hidden = true;
    botonAnadir.setAttribute("aria-expanded", "false");
    campoBuscar.value = "";
  }
  function pintarBusqueda() {
    const vigentes = anadidasVigentes(cargaDelViaje().redesAnadidas);
    const llenas = vigentes.length >= MAX_REDES_ANADIDAS;
    $("#ayuda-buscar-red").textContent = llenas ? `Ya hay ${MAX_REDES_ANADIDAS} redes añadidas: quita una para añadir otra.` : `Hasta ${MAX_REDES_ANADIDAS} redes más (llevas ${vigentes.length}).`;
    const hallados = llenas ? [] : buscarRedes(redes, campoBuscar.value, { excluir: [...vigentes, ...preferidasVigentes()] });
    resultadosRed.hidden = llenas;
    resultadosRed.replaceChildren(...(hallados.length
      ? hallados.map((r) => h("li", {}, h("button", { type: "button", class: "red-resultado", onclick: () => anadirRed(r.nombre) }, h("span", { class: "nombre" }, r.nombre), h("small", { class: "detalle" }, textoSitios(r.sitios)))))
      : [h("li", { class: "pista" }, campoBuscar.value.trim() ? "Ninguna red coincide." : "No hay más redes que añadir.")]));
  }
  function anadirRed(nombre) {
    const ef = cargaDelViaje();
    if (anadidasVigentes(ef.redesAnadidas).length >= MAX_REDES_ANADIDAS || ef.redesAnadidas.includes(nombre)) return;
    cambiarRedes({ anadidas: [...ef.redesAnadidas, nombre] });
    campoBuscar.value = "";
    if (anadidasVigentes(cargaDelViaje().redesAnadidas).length >= MAX_REDES_ANADIDAS) { cerrarBusqueda(); botonAnadir.focus(); } else { pintarBusqueda(); campoBuscar.focus(); }
  }
  function quitarRed(nombre) {
    cambiarRedes({ anadidas: cargaDelViaje().redesAnadidas.filter((n) => n !== nombre) });
    botonAnadir.focus();
  }
  botonAnadir.addEventListener("click", () => {
    const abrir = cajaAnadir.hidden;
    if (!abrir) { cerrarBusqueda(); return; }
    cajaAnadir.hidden = false;
    botonAnadir.setAttribute("aria-expanded", "true");
    pintarBusqueda();
    campoBuscar.focus();
  });
  campoBuscar.addEventListener("input", pintarBusqueda);
  campoBuscar.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { cerrarBusqueda(); botonAnadir.focus(); }
    if (ev.key === "Enter") { ev.preventDefault(); resultadosRed.querySelector("button")?.click(); }
  });

  /** Pone en el bloque «Carga» lo que vale ahora: lo guardado con lo de «solo este viaje» por encima. */
  function pintarCarga() {
    const ef = cargaDelViaje();
    const foco = document.activeElement?.id;
    const preferidas = preferidasVigentes();
    $("#redes-preferidas").replaceChildren(...preferidas.map((nombre, i) => marca({
      id: `carga-red-${i}`, nombre, detalle: textoSitios(sitiosDe(nombre)), dato: nombre, marcada: !ef.redesQuitadas.includes(nombre),
      alCambiar: () => {
        const quitadas = new Set(cargaDelViaje().redesQuitadas);
        for (const i of $("#redes-preferidas").querySelectorAll("input")) { if (i.checked) quitadas.delete(i.dataset.dato); else quitadas.add(i.dataset.dato); }
        cambiarRedes({ quitadas: [...quitadas] });
      },
    })));
    $("#redes-anadidas").replaceChildren(...anadidasVigentes(ef.redesAnadidas).map((nombre) => h("li", { class: "chip" }, nombre,
      h("button", { type: "button", class: "chip-quitar", "aria-label": `Quitar la red ${nombre}`, onclick: () => quitarRed(nombre) }, "×"))));
    $("#redes-texto").textContent = textoRedes(redesDelViaje());
    botonAnadir.disabled = redes.length === 0;
    if (!cajaAnadir.hidden) pintarBusqueda();
    for (const [k, el] of Object.entries(selCarga)) el.value = String(ef[k]);
    marcarRadio($("#opciones-prioridad"), ef.prioridad);
    $("#grupo-tarjetas").hidden = !hayTarjetas();
    marcarRadio($("#opciones-tarjetas"), ef.modoTarjetas);
    if (foco && document.activeElement?.id !== foco) document.getElementById(foco)?.focus();
  }
  /** La segunda línea del viaje plegado: lo que se carga, con lo de «solo este viaje» y «Ver» incluido. */
  function pintarResumenCarga() {
    const el = $("#resumen-carga");
    el.hidden = !viaje;
    el.textContent = viaje ? resumenCarga({ redes: redesDelViaje(), ...cargaDelViaje(), hayTarjetas: hayTarjetas() }).replaceAll(NB, " ") : "";
  }

  /** Lo que muestra la franja de su estado: tiempo exigente, «Solo este viaje», el bloque «Carga» y su resumen. */
  function sincronizarFranja() {
    const hay = viaje !== null;
    const solo = viaje?.solo ?? {};
    const exigente = solo.exigente === true;
    $("#tiempo-previsto").disabled = !hay;
    $("#tiempo-exigente").disabled = !hay;
    $("#tiempo-previsto").setAttribute("aria-pressed", String(!exigente));
    $("#tiempo-exigente").setAttribute("aria-pressed", String(exigente));
    const texto = textoSoloEsteViaje(solo, { redes: redesDelViaje() });
    $("#solo-texto").textContent = texto ? ` · Solo este viaje: ${texto.replaceAll(NB, " ")}` : "";
    pintarCarga();
    pintarResumenCarga();
    actualizarVelocidad();
    actualizarTrayecto();
  }

  // ---- los datos de carga al abrir la página: las redes y las tarjetas se eligen antes del primer «Calcular»
  function adoptarDatos(d) {
    datosCarga = d;
    redes = motor.redes(d);
    if (d?.tarjetas !== undefined) catalogo = tarjetasDe(d.tarjetas);
  }
  async function cargarDatosUI() {
    try {
      const d = await motor.cargarDatos(leerJson);
      adoptarDatos(d);
      estadoDatos = "listo";
    } catch {
      estadoDatos = "fallo";
    }
    pintarGeneral();
    sincronizarFranja();
  }

  // ---- la franja: interruptor, al momento; campos de texto, 250-300 ms después de teclear (o con Intro o al salir del campo)
  const aplicarFranja = retardar(() => { if (viaje && !calculando) reevaluar(); }, PAUSA_FRANJA_MS);
  /** Lo que cambia un campo de la franja a mano sustituye el atajo «solo este viaje» de ese mismo valor. */
  const CLAVE_SOLO = { "velocidad-relativa": "velocidadRelativa", "velocidad-maxima": "velocidadMaxima", minimo: "minimo" };
  function quitarSolo(clave) {
    if (!viaje || viaje.solo[clave] === undefined) return;
    const { [clave]: _quitado, ...resto } = viaje.solo;
    viaje.solo = resto;
    sincronizarFranja();
  }
  for (const id of ["bateria", "salida-hora", "minimo", "soc-vuelta", "vuelta-hora", "velocidad-relativa", "velocidad-maxima"]) {
    const el = $(`#${id}`);
    el.addEventListener("input", () => { if (CLAVE_SOLO[id]) quitarSolo(CLAVE_SOLO[id]); actualizarVelocidad(); aplicarFranja.llamar(); });
    el.addEventListener("change", () => aplicarFranja.ahora());
    el.addEventListener("blur", () => aplicarFranja.ahora());
    el.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || !viaje || !formulario.classList.contains("plegado")) return;
      ev.preventDefault(); // con el formulario plegado, Intro aplica el cambio (no vuelve a pedir la ruta)
      if (!aplicarFranja.ahora()) reevaluar();
    });
  }
  $("#tiempo-previsto").addEventListener("click", () => { if (viaje) { viaje.solo = { ...viaje.solo, exigente: false }; sincronizarFranja(); reevaluar(); } });
  $("#tiempo-exigente").addEventListener("click", () => { if (viaje) { viaje.solo = { ...viaje.solo, exigente: true }; sincronizarFranja(); reevaluar(); } });

  formulario.addEventListener("input", () => programarGuardado());
  formulario.addEventListener("change", () => guardarFormulario());
  for (const id of ["ocupantes", "equipaje"]) $(`#${id}`).addEventListener("input", actualizarPeso);
  for (const r of formulario.querySelectorAll('input[name="trayecto"]')) r.addEventListener("change", () => { actualizarTrayecto(); guardarFormulario(); });
  pintarGeneral();
  sincronizarFranja();
  cargarDatosUI();

  // ---- errores del formulario y estados (junto a la franja, sin saltar arriba)
  function mostrarErrores(lista, foco) {
    cajaErrores.hidden = false;
    cajaErrores.replaceChildren(lista.length === 1 ? h("p", {}, lista[0]) : h("ul", {}, lista.map((t) => h("li", {}, t))));
    // Mientras se escribe en un campo de la franja (p. ej. al borrar cifras de la velocidad), el foco se queda en el campo: el error se lee, pero no saca al usuario de donde escribe
    if (escribiendoEnFranja()) return;
    if (foco) foco.focus(); else cajaErrores.focus({ preventScroll: true });
  }
  function escribiendoEnFranja() {
    const a = document.activeElement;
    return Boolean(a && a.matches?.("input, select, textarea") && a.closest?.(".franja, #mas-ajustes"));
  }
  function ocultarErrores() {
    cajaErrores.hidden = true;
    cajaErrores.replaceChildren();
    for (const el of formulario.querySelectorAll('[aria-invalid="true"]')) el.removeAttribute("aria-invalid");
  }

  function marcar(id) { $(`#${id}`).setAttribute("aria-invalid", "true"); }

  /**
   * Lo que va en `ajustes.viaje` (batería, salida y vuelta, velocidad, mínimo, «Salgo de vuelta con», ocupantes y equipaje), leído de los campos. `fechaSalida` / `fechaVuelta`: el día (los de
   * «Calcular»; con un viaje en pantalla, los del último cálculo: la franja solo cambia la hora). `base`: ocupantes y equipaje de ese cálculo, que la franja no toca.
   */
  function leerViaje({ idaYVuelta, fechaSalida, fechaVuelta, base = null }) {
    const errores = [];
    let primero = null;
    const falla = (texto, el) => { errores.push(texto); if (!primero && el) primero = el; };
    const fechaHora = (fecha, idH, nombre) => {
      if (!fecha || !val(idH)) { marcar(fecha ? idH : idH.replace("hora", "fecha")); falla(`Pon la fecha y la hora de ${nombre}.`, $(`#${fecha ? idH : idH.replace("hora", "fecha")}`)); return null; }
      return instanteMadrid(`${fecha}T${val(idH)}`);
    };
    const salidaMs = fechaHora(fechaSalida, "salida-hora", "salida");
    const vueltaMs = idaYVuelta ? fechaHora(fechaVuelta, "vuelta-hora", "la vuelta") : null;
    const numero = (id, nombre, { vacio } = {}) => {
      const x = leerNumero(val(id));
      if (x === null && vacio !== undefined) return vacio;
      if (x === null || Number.isNaN(x)) { marcar(id); falla(`${nombre}: pon un número.`, $(`#${id}`)); return null; }
      return x;
    };
    // fuera de rango: el aviso lleva al campo (antes lo decía el motor, sin señalar dónde)
    const enRango = (x, id, nombre, [min, max]) => {
      if (x === null || (x >= min && x <= max)) return x;
      marcar(id); falla(`${nombre}: pon un número entre ${min} y ${max}.`, $(`#${id}`)); return null;
    };
    const v = {
      soc0: numero("bateria", "Batería al salir"),
      salidaMs, vueltaMs,
      // «Salgo de vuelta con» (opcional, vacío = null): solo cuenta con ida y vuelta
      socVuelta: idaYVuelta ? numero("soc-vuelta", "Salgo de vuelta con", { vacio: null }) : null,
      velocidadRelativa: enRango(numero("velocidad-relativa", "Velocidad relativa"), "velocidad-relativa", "Velocidad", LIMITES_RELATIVA),
      // «Velocidad máxima» (opcional, vacío = null): sin tope
      velocidadMaxima: enRango(numero("velocidad-maxima", "Velocidad máxima", { vacio: null }), "velocidad-maxima", "Velocidad máxima", LIMITES_MAXIMA),
      ocupantes: base ? base.ocupantes : numero("ocupantes", "Ocupantes", { vacio: 0 }),
      equipajeKg: base ? base.equipajeKg : numero("equipaje", "Equipaje", { vacio: 0 }),
      minimo: numero("minimo", "Llegar con al menos", { vacio: MINIMO_DEFECTO }),
    };
    return { viaje: v, errores, primero };
  }

  /** Lo que se manda a `obtenerViaje` (los lugares y los instantes) y los ajustes del viaje, leídos del formulario. */
  function leerEntrada() {
    const errores = [];
    let primero = null;
    const falla = (texto, el) => { errores.push(texto); if (!primero && el) primero = el; };
    const o = origen.obtener();
    const d = destino.obtener();
    if (!o) { falla("Elige el origen de la lista de sugerencias o márcalo en el mapa.", origen.input); origen.input.setAttribute("aria-invalid", "true"); }
    if (!d) { falla("Elige el destino de la lista de sugerencias o márcalo en el mapa.", destino.input); destino.input.setAttribute("aria-invalid", "true"); }
    const { por, errores: porVacios } = puntosPorDelFormulario(camposPor.map((c) => c.lugar.obtener()));
    for (const i of porVacios) {
      falla(`Elige el punto intermedio ${i + 1} de la lista de sugerencias o márcalo en el mapa, o quítalo con «× Quitar».`, camposPor[i].lugar.input);
      camposPor[i].lugar.input.setAttribute("aria-invalid", "true");
    }
    const idaYVuelta = $("#tr-idavuelta").checked;
    const fechas = { salida: val("salida-fecha"), vuelta: val("vuelta-fecha") };
    const lectura = leerViaje({ idaYVuelta, fechaSalida: fechas.salida, fechaVuelta: fechas.vuelta });
    errores.push(...lectura.errores);
    primero ??= lectura.primero;
    const entrada = { origen: o, destino: d, por, idaYVuelta, salidaMs: lectura.viaje.salidaMs, vueltaMs: lectura.viaje.vueltaMs, meteoManual: null };
    return { entrada, viaje: lectura.viaje, fechas, errores, primero };
  }

  // ---- progreso
  function iniciarProgreso() {
    progreso.hidden = false;
    progreso.replaceChildren(h("p", {}, "Calculando…"), h("ol", {}));
  }
  function alProgreso({ texto }) {
    const ol = $("ol", progreso);
    if (!ol) return;
    const previo = ol.lastElementChild;
    if (previo) { previo.classList.remove("activo"); previo.classList.add("hecho"); }
    ol.append(h("li", { class: "activo" }, texto));
  }
  function terminarProgreso() {
    progreso.hidden = true;
    progreso.replaceChildren();
  }
  function ocupado(si) {
    btnCalcular.disabled = si;
    cambiarCoche.disabled = si;   // no se cambia de coche con un cálculo en marcha
    guardarCoche.disabled = si;
    btnCalcular.textContent = si ? "Calculando…" : "Calcular";
    seccionResultado.setAttribute("aria-busy", String(si));
  }
  /** El plan anterior, atenuado mientras se recalcula (se pinta solo el resultado de la última edición). */
  function atenuar(si) {
    contenido.classList.toggle("recalculando", si);
    seccionResultado.setAttribute("aria-busy", String(si));
  }

  // ---- el formulario plegado: una línea con lo que esconde, con «Editar» y «Cancelar»
  const resumenViaje = $("#resumen-viaje");
  function plegar() {
    formulario.classList.add("plegado");
    $("#parte-lugares").hidden = true;
    $("#parte-datos").hidden = true;
    $("#parte-carga").hidden = true;
    resumenViaje.hidden = false;
    $("#btn-editar").hidden = false;
    $("#btn-cancelar-edicion").hidden = true;
    btnCalcular.hidden = true;
    const s = viaje.snapshot;
    $("#resumen-texto").textContent = resumenFormulario({
      origen: s.origen.nombre, destino: s.destino.nombre, por: s.por.map((p) => p.nombre), idaYVuelta: s.idaYVuelta, salidaMs: viaje.viaje.salidaMs, vueltaMs: viaje.viaje.vueltaMs, ocupantes: viaje.viaje.ocupantes,
    }).replaceAll(NB, " ");
    actualizarTrayecto();
  }
  function desplegar() {
    formulario.classList.remove("plegado");
    $("#parte-lugares").hidden = false;
    $("#parte-datos").hidden = false;
    $("#parte-carga").hidden = false;
    $("#btn-editar").hidden = true;
    $("#btn-cancelar-edicion").hidden = !viaje;
    btnCalcular.hidden = false;
    actualizarTrayecto();
  }
  $("#btn-editar").addEventListener("click", () => { desplegar(); origen.input.focus({ preventScroll: true }); });
  $("#btn-cancelar-edicion").addEventListener("click", () => {
    // cerrar sin perder el resultado: el formulario vuelve a lo del último «Calcular» (lo de la franja ya se aplicó al momento y se queda)
    restaurarFormulario(viaje.snapshotFormulario, { soloViaje: true });
    ocultarErrores();
    plegar();
    $("#btn-editar").focus();
  });

  // ---- «Abrir en Google Maps»: un botón por tramo (hasta 3 paradas por enlace en el móvil); el enlace se construye SOLO al pulsar, nunca antes (privacidad: el recorrido no sale hasta entonces)
  function botonesMapa(r, i) {
    if (r.estado === "sin_plan" || r.estado === "fallo_datos") return null;
    const tramos = navegacionDelTrayecto({ de: r.de, a: r.a, por: r.por, puntos: viaje.obtenido.trayectos[i]?.ruta?.puntos ?? [] }, r);
    return h("div", { class: "navegacion" }, tramos.map((tramo) => h("button", {
      type: "button", class: "boton boton-mapa",
      onclick: () => { window.open(urlGoogleMaps(tramo), "_blank", "noopener"); },
    }, tramo.texto)));
  }

  // «Contar cómo funciona este cargador»: abre el correo con los datos del cargador (y nada del viaje)
  // (con el nombre del coche y su potencia máxima de carga de «Mi coche» en la línea «modelo de coche»; nada más del usuario)
  // la forma de pago de la parada del plan que lleva ese cargador («con Electromaps», o el pago directo si es otra parada o una alternativa)
  const pagoDelCargador = (c) => pagoParaCorreo(viaje?.evaluacion?.trayectos.flatMap((r) => r.paradas).find((p) => p.cargador?.id === c?.id));
  const enlaceInforme = (cargador, precio, aprox, franja, rango) => h("a", { class: "informar", href: correoCargador({ cargador, precio, pago: pagoDelCargador(cargador), franja, rango, aprox, coche: sinCoche ? undefined : coche }), rel: "noopener" }, TEXTO_INFORMAR);

  // ---- cambiar una parada a mano: «Cambiar» abre las alternativas y elegir una la FIJA (solo este viaje); «Automática» vuelve a la propuesta de la app
  async function alternar(r, i, boton, caja) {
    const abierta = boton.getAttribute("aria-expanded") === "true";
    boton.setAttribute("aria-expanded", String(!abierta));
    caja.hidden = abierta;
    if (abierta || caja.dataset.listo) return;
    caja.dataset.listo = "1";
    caja.replaceChildren(h("p", { class: "ayuda" }, "Buscando otros cargadores…"));
    await siguienteCuadro();
    let alts;
    try {
      alts = await motor.alternativas(viaje.obtenido, ajustesCompletos(), viaje.obtenido.datosCarga, r.id, i);
    } catch (e) {
      caja.replaceChildren(h("p", { class: "ayuda", role: "alert" }, e?.mensaje ?? "No se han podido buscar otros cargadores."));
      delete caja.dataset.listo;
      return;
    }
    caja.replaceChildren(...(alts.length
      ? [h("p", { class: "ayuda" }, "Otro cargador para esta parada:"),
        h("ul", { class: "alternativas" }, alts.map((a) => h("li", {}, h("button", { type: "button", class: "alternativa", onclick: () => cambiarParada(r, i, a.id) }, textoAlternativa(a)), enlaceInforme(a.cargador, a.precio, a.precioAprox, a.precioFranja, a.precioRango))))]
      : [h("p", { class: "ayuda" }, "No hay otro cargador rápido que sirva para esta parada.")]));
  }
  async function cambiarParada(r, i, idNuevo) {
    viaje.solo = fijarParada(ajustesCompletos(), r.id, idNuevo, r.paradas[i].id).soloEsteViaje;
    await reevaluar();
    document.querySelector(`#cambiar-${r.id}-${i}`)?.focus();
  }
  async function soltar(r, p) {
    viaje.solo = soltarParada(ajustesCompletos(), r.id, p.id).soloEsteViaje;
    await reevaluar();
  }
  /** Un botón de «sin plan» o de «llegas justo»: su parche vale solo para este viaje y hasta el próximo «Calcular». */
  function aplicarBoton(ajustes) {
    viaje.solo = aplicarSugerencia(ajustesCompletos(), { ajustes }).soloEsteViaje;
    sincronizarFranja();
    reevaluar();
  }

  // ---- una tarjeta por trayecto
  function tarjetaResultado(r, i, ev) {
    const x = textosResultado(r, ev.ajustes, { tramos: viaje.obtenido.trayectos[i]?.ruta?.tramos, tarjetas: tarjetasDelUsuario().length });
    const conPlan = r.estado === "con_paradas";
    const sinPastilla = r.estado === "sin_parar" || r.estado === "justo";
    const reintentar = (texto = TEXTO_REINTENTAR) => h("button", { type: "button", class: "boton", onclick: () => reevaluar({ datos: true }) }, texto);
    return h("article", { class: `trayecto e-${r.estado} c-${r.carga}`, "aria-label": x.titulo },
      // «IDA» / «VUELTA» bien visibles (usuario, 17-dic-2026); el resto del título (origen → destino, hora), debajo y pequeño
      h("h3", { class: `t-titulo t-${r.id}` }, h("span", { class: "t-sentido" }, NOMBRE_TRAYECTO[r.id] ?? ""), h("span", { class: "t-ruta" }, x.titulo.split(" · ").slice(1).join(" · "))),
      sinPastilla ? null : h("p", { class: "pastilla" }, x.etiqueta),
      x.resumen ? h("p", { class: "t-principal" }, x.resumen) : null,
      x.tarjetas ? h("p", { class: "t-tarjetas" }, x.tarjetas) : null,
      x.otraPrioridad ? h("div", { class: "t-otra" }, h("p", { class: "t-secundaria" }, x.otraPrioridad.texto),
        x.otraPrioridad.boton ? h("button", { type: "button", class: "boton", onclick: () => aplicarBoton(x.otraPrioridad.boton.ajustes) }, x.otraPrioridad.boton.texto) : null) : null,
      x.secundaria && !x.justo ? h("p", { class: "t-secundaria" }, x.secundaria) : null,
      x.justo ? h("div", { class: "t-justo" }, h("p", { class: "t-secundaria" }, x.justo.aviso),
        h("button", { type: "button", class: "boton", onclick: () => aplicarBoton(x.justo.boton.ajustes) }, x.justo.boton.texto)) : null,
      x.sinPlan ? h("div", { class: "t-sinplan" }, h("p", { class: "t-principal t-causa" }, x.sinPlan.mensaje),
        x.sinPlan.botones.length ? h("div", { class: "t-botones" }, x.sinPlan.botones.map((b) => h("button", { type: "button", class: "boton", onclick: () => aplicarBoton(b.ajustes) }, b.texto))) : null,
        x.sinPlan.reintentar ? reintentar() : null) : null,
      x.falloDatos ? h("div", { class: "t-sinplan" }, h("p", { class: "t-principal t-causa", role: "alert" }, x.falloDatos.mensaje), reintentar(x.falloDatos.boton.texto)) : null,
      x.parcial ? h("div", { class: "t-parcial" }, h("p", { class: "ayuda plan-aviso" }, x.parcial.mensaje), reintentar(x.parcial.boton.texto)) : null,
      h("p", { class: "ayuda t-nota" }, x.notaEscenario),
      conPlan ? h("p", { class: "t-salida" }, x.salida) : null,
      conPlan ? h("ol", { class: "paradas" }, x.paradas.map((p, k) => {
        const real = r.paradas[k];
        const caja = h("div", { class: "alternativas-caja", id: `alt-${r.id}-${k}`, hidden: true });
        const boton = h("button", {
          type: "button", class: "boton", id: `cambiar-${r.id}-${k}`, "aria-expanded": "false", "aria-controls": `alt-${r.id}-${k}`,
          onclick: () => alternar(r, k, boton, caja),
        }, TEXTO_CAMBIAR);
        return h("li", { class: "parada" },
          h("div", { class: "parada-fila" },
            h("p", { class: "parada-texto" }, h("span", { class: `marca-chip ${r.id === "vuelta" ? "parada-vuelta" : "parada"}` }, rotuloParada(r.id, k)), " ", p.prefijo, h("strong", {}, p.nombre), ` (${p.operador}) · ${p.detalle}`,
              // un espacio antes de cada etiqueta: sin él, un lector de pantalla lee «sin revisarElegida por ti» de corrido
              p.manual ? " " : null, p.manual ? h("span", { class: "etiqueta-manual" }, p.etiquetaManual) : null,
              p.pago ? " " : null, p.pago ? h("span", { class: "parada-pago" }, p.pago) : null),
            h("div", { class: "parada-botones" }, boton, p.manual ? h("button", { type: "button", class: "boton", onclick: () => soltar(r, real) }, TEXTO_AUTOMATICA) : null)),
          // Plan B: a dónde ir si este cargador falla (sin cálculo, p. ej. la carga en el destino, no se dice nada)
          p.planB ? h("p", { class: p.planB.aviso ? "parada-planb plan-b-aviso" : "parada-planb" }, p.planB.texto) : null,
          enlaceInforme(real.cargador, real.precio, real.precioAprox, real.precioFranja, real.precioRango),
          caja);
      })) : null,
      x.llegada && (conPlan || sinPastilla) ? h("p", { class: "t-llegada" }, x.llegada) : null,
      // la distancia, el tiempo de conducción y el reparto por vías van DEBAJO de las paradas: el estado y la primera parada se ven sin desplazarse (móvil de 375 × 667)
      h("p", { class: "t-distancia" }, x.distanciaTiempo),
      x.reparto ? h("p", { class: "t-reparto" }, x.reparto) : null,
      botonesMapa(r, i),
      x.desglose.meteorologia ? h("p", { class: "t-desglose" }, x.desglose.meteorologia) : null,
      x.desglose.porQue ? h("p", { class: "t-desglose" }, x.desglose.porQue) : null,
      h("p", { class: "t-fuente" }, x.fuente));
  }

  // ---- mapa del viaje: la ruta de la ida con A, 1, 2, B y las paradas de la ida (P1…) y de la vuelta (V1…), diferenciadas; se conserva entre recálculos
  function soltarMapa() {
    try { mapaDelViaje?.mapa?.destruir(); } catch { /* ya no está */ }
    mapaDelViaje = null;
  }
  function marcasDelViaje(ev) {
    const ida = ev.trayectos[0];
    const extremos = [
      { lat: ida.de.lat, lon: ida.de.lon, texto: "A", titulo: ida.de.nombre },
      ...(ida.por ?? []).map((p, i) => ({ lat: p.lat, lon: p.lon, texto: String(i + 1), titulo: p.nombre })),
      { lat: ida.a.lat, lon: ida.a.lon, texto: "B", titulo: ida.a.nombre },
    ];
    const paradas = ev.trayectos.flatMap((r) => r.paradas.map((p, i) => ({
      lat: p.cargador.lat, lon: p.cargador.lon, texto: rotuloParada(r.id, i), titulo: p.cargador.nombre, clase: r.id === "vuelta" ? "parada-vuelta" : "parada",
    })));
    return { extremos, paradas };
  }
  /** La figura del mapa para este pintado, o null si no hay nada que marcar (ni paradas ni puntos intermedios). */
  function figuraMapa(ev) {
    const { extremos, paradas } = marcasDelViaje(ev);
    if (!paradas.length && extremos.length <= 2) { soltarMapa(); return null; }
    const todas = [...extremos, ...paradas];
    if (!mapaDelViaje) {
      const caja = h("div", { id: "mapa-ruta-caja", class: "mapa-caja", role: "group", "aria-label": "Mapa de la ruta de ida, con las paradas de carga" });
      const leyendaMapa = h("p", { class: "ayuda" });
      mapaDelViaje = { caja, leyendaMapa, mapa: null, clave: null, figura: h("figure", { class: "mapa-ruta" }, h("figcaption", {}, h("h3", {}, "Mapa del viaje"), leyendaMapa), caja) };
    }
    mapaDelViaje.leyendaMapa.textContent = todas.map((m) => `${m.texto} ${m.titulo}`).join(" · ");
    mapaDelViaje.marcas = todas;
    return mapaDelViaje.figura;
  }
  /** Con la figura ya en el documento: crea el mapa la primera vez y redibuja solo si cambiaron las marcas (así no salta el encuadre que el usuario haya movido). */
  function dibujarMapa() {
    if (!mapaDelViaje) return;
    const m = mapaDelViaje;
    try {
      m.mapa ??= crearMapa(m.caja, { interactivo: false });
      const clave = JSON.stringify(m.marcas.map((x) => [x.texto, x.lat, x.lon]));
      if (clave !== m.clave) {
        mostrarRuta(m.mapa, viaje.obtenido.trayectos[0].ruta.puntos, { marcadores: m.marcas });
        m.clave = clave;
      }
      requestAnimationFrame(() => m.mapa?.mapa.invalidateSize());
    } catch (e) {
      console.error(e);   // sin mapa la página sigue funcionando: la ruta y las cifras no dependen de él
      m.caja.replaceChildren(h("p", { class: "ayuda" }, "No se ha podido dibujar el mapa."));
    }
  }

  // ---- gráfico
  function dibujarGrafico() {
    const caja = $("#grafico-caja");
    if (!caja || !viaje) return;
    const ancho = Math.floor(caja.clientWidth) || 360;
    if (caja.dataset.ancho === String(ancho)) return; // el ancho no cambió: nada que redibujar
    caja.dataset.ancho = String(ancho);
    caja.innerHTML = graficoSvg(viaje.evaluacion.trayectos, { ancho, efectivo: viaje.evaluacion.ajustes, rutas: viaje.obtenido.trayectos.map((t) => t.ruta?.tramos ?? null) });
  }

  // ---- pintar el resultado (de la última edición)
  function pintarResultado() {
    const ev = viaje.evaluacion;
    observador?.disconnect();
    atenuar(false);
    const cocheTexto = textoCoche({ coche: ev.ajustes.nombre, factorConsumo: ev.ajustes.factorConsumo, consumoRef: ev.ajustes.consumoRef });
    const notas = notasDelResultado(ev);
    const mapa = figuraMapa(ev);
    // replaceChildren convierte null y undefined en texto («null»): lo que no hay (avisos, mapa) se quita antes
    contenido.replaceChildren(...[
      cocheTexto ? h("p", { class: "ayuda nota-coche" }, cocheTexto) : null,
      h("div", { class: "tarjetas" }, ev.trayectos.map((r, i) => tarjetaResultado(r, i, ev))),
      notas.length ? h("section", { class: "notas", "aria-label": "Notas" }, notas.map((n) => h("p", { class: "ayuda nota-censo" }, n))) : null,
      listaAvisos(ev, viaje.descartes),
      mapa,
      h("figure", { class: "grafico" },
        h("figcaption", {}, h("h3", {}, "Batería a lo largo del viaje"), leyenda(ev)),
        h("div", { id: "grafico-caja", class: "grafico-svg" })),
      tablaHtml(ev),
    ].filter(Boolean));
    dibujarMapa();
    dibujarGrafico();
    const caja = $("#grafico-caja");
    if (typeof ResizeObserver !== "undefined") {
      // redibujar en el siguiente cuadro y solo si el ancho cambió: así el navegador no avisa de «ResizeObserver loop»
      observador = new ResizeObserver(() => requestAnimationFrame(dibujarGrafico));
      observador.observe(caja);
    }
  }

  function pintarError(e) {
    viaje = null;
    soltarMapa();
    sincronizarFranja();
    const botones = [h("button", { type: "button", class: "boton", onclick: () => ejecutar(ultimoCalculo) }, "Reintentar")];
    const soloMeteo = e.servicio === "meteo";
    if (soloMeteo) {
      botones.push(h("button", { type: "button", class: "boton", onclick: () => ejecutar({ ...ultimoCalculo, entrada: { ...ultimoCalculo.entrada, meteoManual: TIEMPO_MANUAL } }) },
        "Calcular con 10 °C sin viento"));
    }
    const nombres = { valhalla: "el servicio de rutas", altitud: "el servicio de altitud", meteo: "el servicio del tiempo" };
    contenido.replaceChildren(h("section", { class: "error-servicio", role: "alert" },
      h("h3", {}, `No se ha podido calcular: falla ${nombres[e.servicio] ?? "un servicio"}`),
      h("p", {}, e.mensaje ?? "Algo ha fallado. Inténtalo de nuevo."),
      soloMeteo ? h("p", { class: "ayuda" }, "Con «10 °C sin viento» el cálculo sale sin previsión: sirve de orientación, no de previsión del día.") : null,
      h("div", { class: "botones" }, botones)));
  }

  // ---- «Calcular» (con red) y recalcular (sin red mientras se pueda)
  let ultimoCalculo = null; // { entrada, viaje, fechas, snapshot }: lo que se manda otra vez con «Reintentar»

  /** Los datos de carga que devuelve el motor sustituyen a los de la página (un censo que ahora sí llegó, unas tarjetas nuevas); si al abrir no cargaron, se pintan ahora. */
  function aceptarDatos(obtenido) {
    if (!obtenido?.datosCarga || obtenido.datosCarga === datosCarga) return;
    const eraFallo = estadoDatos !== "listo";
    adoptarDatos(obtenido.datosCarga);
    if (eraFallo) { estadoDatos = "listo"; pintarGeneral(); }
  }

  /**
   * Un «Calcular»: obtiene (ruta, altitud, meteo y cargadores, con red) y evalúa. Lo de «solo este viaje» y el tiempo exigente se vacían aquí. El resultado anterior (y su mapa) se retira cuando
   * el cálculo ya ha pasado la validación de la entrada: `obtenerViaje` avisa del primer paso solo después de validar. Si la entrada no vale, queda el viaje que había y solo salen los errores.
   */
  async function ejecutar(calculo) {
    const { entrada, viaje: ajViaje, fechas, snapshot } = calculo;
    ocultarErrores();
    aplicarFranja.cancelar();
    const seq = edicion.abrir();
    const nuevo = { entrada, viaje: ajViaje, solo: {}, fechas, snapshotFormulario: snapshot, snapshot: { origen: entrada.origen, destino: entrada.destino, por: entrada.por, idaYVuelta: entrada.idaYVuelta }, obtenido: null, evaluacion: null, descartes: [] };
    try {
      validarAjustes(ajustesCompletos(nuevo), { ahoraMs: Date.now(), manual: Boolean(entrada.meteoManual) });
    } catch (e) {
      mostrarErrores([e?.mensaje ?? "Revisa los datos del viaje."]);
      return;
    }
    if (!motor.disponible) { mostrarErrores(["El cálculo del viaje todavía no está disponible en esta versión."]); return; }
    ultimoCalculo = calculo;
    calculando = true;
    ocupado(true);
    iniciarProgreso();
    let retirado = false;
    const retirarAnterior = () => {
      if (retirado) return;
      retirado = true;
      soltarMapa();
      contenido.replaceChildren();
    };
    try {
      // los datos de carga ya leídos al abrir la página se reutilizan (salvo un censo que no cargó: entonces el motor lo vuelve a intentar)
      const previos = datosCarga && !datosCarga.sinCenso ? datosCarga : undefined;
      const obtenido = await motor.obtener(entrada, { alProgreso: (paso) => { retirarAnterior(); alProgreso(paso); }, leerJson, ahoraMs: Date.now(), secuencia: seq, datosCarga: previos });
      if (!edicion.esUltima(seq)) return;
      aceptarDatos(obtenido);
      const evaluacion = motor.evaluar(obtenido, ajustesCompletos(nuevo), obtenido.datosCarga, { secuencia: seq });
      retirarAnterior();
      terminarProgreso();
      nuevo.obtenido = obtenido;
      nuevo.evaluacion = evaluacion;
      viaje = nuevo;
      sincronizarFijadas();
      sincronizarFranja();
      pintarResultado();
      plegar();
      // la pantalla salta al resumen del viaje, no a la cabecera: el estado y la primera parada se ven sin desplazarse.
      // En pantalla estrecha la franja ya no deja sitio a la primera parada: se salta a la tarjeta del resultado (la franja queda justo encima)
      const estrecha = window.matchMedia?.("(max-width: 559px)").matches;
      const destino = (estrecha && document.querySelector("#resultado .trayecto")) || resumenViaje;
      requestAnimationFrame(() => destino.scrollIntoView({ block: "start", behavior: "smooth" }));
    } catch (e) {
      terminarProgreso();
      if (e?.servicio === "entrada") mostrarErrores([e.mensaje]);
      else { retirarAnterior(); pintarError(e ?? {}); }
    } finally {
      calculando = false;
      ocupado(false);
    }
  }

  /** Lo que el motor devuelve de las paradas a mano: las que siguen valiendo se conservan; las descartadas se dicen UNA vez y se quitan del estado. */
  function sincronizarFijadas() {
    const v = viaje;
    v.descartes = [];
    const fijadas = { ida: [], vuelta: [] };
    const nombres = Object.fromEntries(v.evaluacion.trayectos.flatMap((r) => r.paradas.map((p) => [p.id, p.cargador.nombre])));
    for (const r of v.evaluacion.trayectos) {
      fijadas[r.id] = r.fijadas?.vigentes ?? [];
      for (const d of r.fijadas?.descartadas ?? []) v.descartes.push(`${v.evaluacion.trayectos.length > 1 ? `${NOMBRE_TRAYECTO[r.id]}: ` : ""}${textoParadaDescartada(d, nombres)}`);
    }
    if (v.solo.fijadas !== undefined || fijadas.ida.length || fijadas.vuelta.length) v.solo = { ...v.solo, fijadas };
  }

  /**
   * Recalcula el viaje en pantalla tras un cambio de la franja, de la configuración general, del coche o de una parada: sin red (`evaluarViaje`) salvo que `necesitaRed` diga lo contrario
   * (otro día en una previsión lejana, cruzar los 15 días). Solo vale la última edición: cada llamada abre un número y solo se pinta el resultado del último; mientras tanto el plan
   * anterior se ve atenuado. `datos`: vuelve a pedir solo los cargadores (el «Reintentar» del censo).
   */
  async function reevaluar({ datos = false } = {}) {
    const v = viaje;
    if (!v || calculando) return;
    ocultarErrores();
    // la franja se lee primero: un campo mal escrito no toca el plan que hay en pantalla
    const lectura = leerViaje({ idaYVuelta: v.entrada.idaYVuelta, fechaSalida: v.fechas.salida, fechaVuelta: v.fechas.vuelta, base: v.viaje });
    if (lectura.errores.length) { const escribiendo = escribiendoEnFranja(); mostrarErrores(lectura.errores, null); if (!escribiendo) lectura.primero?.focus?.(); return; }
    const anterior = v.viaje;
    v.viaje = lectura.viaje;
    const seq = edicion.abrir();
    atenuar(true);
    await siguienteCuadro(); // deja pintar «recalculando» antes de simular (evaluarViaje es síncrona)
    if (!edicion.esUltima(seq)) return;
    try {
      const ajustes = ajustesCompletos(v);
      validarAjustes(ajustes, { ahoraMs: Date.now(), manual: Boolean(v.entrada.meteoManual) });
      let obtenido = v.obtenido;
      if (datos) { obtenido = await motor.reintentar(obtenido, leerJson); aceptarDatos(obtenido); }
      const entrada = { ...v.entrada, salidaMs: lectura.viaje.salidaMs, vueltaMs: lectura.viaje.vueltaMs };
      if (motor.necesitaRed(obtenido, { entrada, salidaMs: entrada.salidaMs, vueltaMs: entrada.vueltaMs })?.hay) {
        iniciarProgreso();
        try {
          obtenido = await motor.obtener(entrada, { previo: obtenido, alProgreso, leerJson, ahoraMs: Date.now(), secuencia: seq });
        } finally { terminarProgreso(); }
      }
      if (!edicion.esUltima(seq)) return;
      const evaluacion = motor.evaluar(obtenido, ajustes, obtenido.datosCarga, { secuencia: seq });
      if (!edicion.esUltima(seq)) return;
      v.obtenido = obtenido;
      v.entrada = entrada;
      v.evaluacion = evaluacion;
      sincronizarFijadas();
      sincronizarFranja();
      pintarResultado();
    } catch (e) {
      if (!edicion.esUltima(seq)) return;
      v.viaje = anterior; // el plan que sigue en pantalla es el de antes
      atenuar(false);
      mostrarErrores([e?.mensaje ?? "No se ha podido recalcular el viaje."]);
    }
  }

  formulario.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!P || btnCalcular.disabled) return;
    ocultarErrores();
    const { entrada, viaje: ajViaje, fechas, errores, primero } = leerEntrada();
    if (errores.length) { mostrarErrores(errores, null); primero?.focus?.(); return; }
    guardarFormulario();
    ejecutar({ entrada, viaje: ajViaje, fechas, snapshot: leerGuardado(leerAlmacen(CLAVE_FORMULARIO), { campos, minFecha }) });
  });

  // ---- favoritos
  const dialogo = $("#dlg-favoritos");
  const listaFav = $("#lista-favoritos");
  const estadoFav = $("#estado-favoritos");
  let borrando = null;
  function decirFav(texto, error = false) { estadoFav.textContent = texto; estadoFav.classList.toggle("error", error); }

  // Usar un favorito: «Usar como origen», «Usar como destino» y «Pasando por» (el primer punto intermedio libre; si no hay hueco, desactivado)
  let abierto = null;   // id del favorito con sus botones de uso desplegados
  function usarFavorito(f, como) {
    const l = lugarDeFavorito(f);
    let selector;
    if (como === "origen") selector = origen;
    else if (como === "destino") selector = destino;
    else {
      const i = indiceHuecoPor(camposPor.map((c) => c.lugar.obtener()));
      if (i < 0) return;
      selector = (camposPor[i] ?? anadirPor()).lugar;
    }
    selector.fijar(l);
    abierto = null;
    dialogo.close();
    guardarFormulario();
    selector.raiz.scrollIntoView({ block: "nearest" });
  }

  function pintarFavoritos() {
    const todos = favoritos.listar();
    $("#sin-favoritos").hidden = todos.length > 0;
    const hayHueco = indiceHuecoPor(camposPor.map((c) => c.lugar.obtener())) >= 0;
    listaFav.replaceChildren(...todos.map((f) => {
      const li = h("li", {});
      const desplegado = abierto === f.id;
      const texto = h("button", {
        type: "button", class: "fav-texto", "aria-expanded": String(desplegado), "aria-controls": `fav-usos-${f.id}`,
        onclick: () => { abierto = desplegado ? null : f.id; pintarFavoritos(); },
      }, h("span", { class: "fav-nombre" }, `★ ${f.nombre}`), f.detalle ? h("span", { class: "fav-detalle" }, f.detalle) : null);
      const botones = h("div", { class: "fav-botones" },
        h("button", { type: "button", class: "enlace-boton", onclick: () => renombrar(li, f) }, "Renombrar"),
        h("button", { type: "button", class: "enlace-boton peligro", onclick: (ev) => borrar(ev.currentTarget, f) }, borrando === f.id ? "Confirmar borrado" : "Borrar"));
      li.append(texto, botones);
      if (desplegado) {
        li.append(h("div", { class: "fav-usos", id: `fav-usos-${f.id}` },
          h("button", { type: "button", class: "boton", onclick: () => usarFavorito(f, "origen") }, "Usar como origen"),
          h("button", { type: "button", class: "boton", onclick: () => usarFavorito(f, "destino") }, "Usar como destino"),
          h("button", { type: "button", class: "boton", disabled: !hayHueco, onclick: () => usarFavorito(f, "por") }, "Pasando por"),
          hayHueco ? null : h("p", { class: "ayuda" }, `Ya hay ${MAX_POR} puntos «Pasando por»: quita uno para usar este.`)));
      }
      return li;
    }));
  }
  function renombrar(li, f) {
    const campo = h("input", { type: "text", value: f.nombre, maxlength: "80", "aria-label": `Nuevo nombre de ${f.nombre}` });
    const guardar = () => {
      try {
        favoritos.renombrar(f.id, campo.value);
        decirFav("Nombre cambiado.");
        pintarFavoritos();
      } catch (e) { decirFav(e.mensaje ?? "No se ha podido cambiar el nombre.", true); }
    };
    campo.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); guardar(); } if (ev.key === "Escape") pintarFavoritos(); });
    li.replaceChildren(h("div", { class: "renombrar" }, campo,
      h("button", { type: "button", class: "boton", onclick: guardar }, "Guardar"),
      h("button", { type: "button", class: "boton", onclick: pintarFavoritos }, "Cancelar")));
    campo.focus();
    campo.select();
  }
  function borrar(boton, f) {
    if (borrando !== f.id) {
      borrando = f.id;
      pintarFavoritos();
      decirFav(`Pulsa «Confirmar borrado» para borrar «${f.nombre}».`);
      setTimeout(() => { if (borrando === f.id) { borrando = null; pintarFavoritos(); decirFav(""); } }, 5000);
      return;
    }
    borrando = null;
    favoritos.borrar(f.id);
    decirFav(`«${f.nombre}» borrado.`);
    pintarFavoritos();
  }

  $("#abrir-favoritos").addEventListener("click", () => { decirFav(""); borrando = null; abierto = null; pintarFavoritos(); dialogo.showModal(); });
  $("#cerrar-favoritos").addEventListener("click", () => dialogo.close());
  dialogo.addEventListener("click", (ev) => { if (ev.target === dialogo) dialogo.close(); });
  document.addEventListener("favoritos-cambiados", pintarFavoritos);

  $("#exportar-favoritos").addEventListener("click", () => {
    const enlace = h("a", {
      href: URL.createObjectURL(new Blob([favoritos.exportar()], { type: "application/json" })),
      download: "favoritos-viajarev.json",
    });
    document.body.append(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
    decirFav("Fichero descargado.");
  });
  $("#importar-favoritos").addEventListener("click", () => $("#fichero-favoritos").click());
  $("#fichero-favoritos").addEventListener("change", async (ev) => {
    const fichero = ev.target.files?.[0];
    ev.target.value = "";
    if (!fichero) return;
    try {
      const n = favoritos.importar(await fichero.text());
      decirFav(n ? `${n} favorito${n === 1 ? "" : "s"} añadido${n === 1 ? "" : "s"}.` : "No había favoritos nuevos en el fichero.");
      pintarFavoritos();
    } catch (e) {
      decirFav(e.mensaje ?? "No se ha podido leer el fichero.", true);
    }
  });
}

if (typeof document !== "undefined") {
  iniciar().catch((e) => {
    console.error(e);
    const caja = document.getElementById("errores");
    if (caja) { caja.hidden = false; caja.textContent = "La página no ha podido arrancar. Recárgala; si sigue igual, prueba otro navegador."; }
  });
}
