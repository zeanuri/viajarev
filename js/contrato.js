// Constantes compartidas de ViajarEV. Solo las cambia el principal (ver docs/CONTRATO.md).

export const TRAMO_M = 250;

// Mínimo de autonomía WLTP para entrar en el listado de coches (decisión del usuario, 28-nov-2026): por debajo, el coche no puede usar la app.
export const AUTONOMIA_MIN_WLTP_KM = 250;
export const PREFIJO = "calcConsumo:";
export const ZONA = "Europe/Madrid";
export const DIAS_PREVISION = 15;

// Límite cuando Valhalla no da dato, por clase de vía (km/h)
export const LIMITE_SIN_DATO = { autopista: 120, nacional: 90, urbana: 50 };

// Escenario adverso (decisión del usuario, 27-nov): −5 °C y +10 km/h de viento de cara a la vez
export const ADVERSO = { dT: -5, dVientoKmh: 10 };

// Margen en ruta (usuario, 28-nov; ajuste desde el 16-dic-2026): en ningún punto del trayecto, llegada incluida, la batería baja de este %. Es un ajuste de «Configuración general»
// (10 · 15 · 20 %; 10 de serie). El «llegar con al menos» del usuario (minimo) se exige solo al llegar al destino. Ver docs/CONTRATO.md § Plan 02.
export const MARGENES = [10, 15, 20];
export const MARGEN_DEFECTO = 10;
/** «Llegar con al menos» (batería al llegar al destino) cuando el campo está vacío: 20 % (usuario, 16-dic-2026). */
export const MINIMO_DEFECTO = 20;

// Carga (parte 2, decisiones del usuario, 28-nov): ver docs/CONTRATO.md § Carga (parte 2)
export const RADIO_CARGADOR_KM = 3;     // un cargador es candidato si está a ≤ 3 km en línea recta del centro de algún tramo
export const POTENCIA_MIN_KW = 50; // usuario, 28-nov: nunca un cargador de menos de 50 kW (sin dato de potencia, fuera); es el mínimo por defecto y el suelo
// «Potencia mínima del cargador» del plan (usuario, 28-nov): el usuario puede subir el mínimo a uno de estos escalones (niveles fijados por el usuario a la vista del censo)
export const POTENCIAS_MIN = [50, 100, 150, 200, 300];
// «Cargadores en el sitio» del plan (decisión del usuario, 11-dic): mínimo de tomas de carga rápida (`tomasCc`) que tiene el sitio. Con un solo cargador, si está averiado u ocupado el viaje se complica.
// Gemelo de la potencia mínima: un sitio sin dato numérico de `tomasCc` cuenta como 1; 1 = sin filtro (y el suelo). Por defecto 2: cambia a propósito algunos planes de antes.
export const TOMAS_MIN = [1, 2, 4, 8];
export const TOMAS_MIN_DEFECTO = 2;
export const RADIO_CARGA_DESTINO_KM = 10; // la carga en el destino (primera parada de la vuelta) admite cargadores a ≤ 10 km del destino
export const FACTOR_DESVIO = 1.3;       // km de desvío = 2 × FACTOR_DESVIO × distancia en línea recta
export const V_DESVIO_KMH = 40;         // velocidad del desvío
// «Prioridad» del viaje (Plan 03, usuario, 16-dic-2026): dos opciones exactas. «tiempo» (por defecto) = el plan que llega antes (conducir + cargar + desvíos + MIN_POR_PARADA por parada).
// «paradas» = el menor número de paradas y, entre esos planes, el más rápido. Nada de penalizaciones de 10/20/40 min por parada.
export const PRIORIDADES = ["tiempo", "paradas"];
export const PRIORIDAD_DEFECTO = "tiempo";
export const MIN_POR_PARADA = 10;       // penalización fija por parada, en minutos (aparcar, enchufar, pagar; decisión del usuario, 28-nov: 10)
export const MARGEN_EMPATE_MIN = 5;     // dos planes a ±5 min o menos están empatados: gana el de menos paradas del censo (más de la lista revisada)
export const TOPE_CARGA = 80;           // no se carga por encima de este % (salvo que ningún plan quepa; entonces 100)
export const EFICIENCIA_CARGA = 0.95;   // a la batería llega el 95 % de lo que entrega el cargador
export const MAX_PARADAS = 8;           // tope de paradas que busca el planificador (no es decisión del usuario)
// Parada solo para cumplir el «Llegar con al menos» (usuario, 17-dic-2026): si sin parar la batería nunca baja del margen y solo la llegada queda por debajo del mínimo, y la única parada que añadiría el plan
// está a ≤ este número de km de ruta del destino, no se para: sale sin paradas con un aviso («carga al llegar»). Ver docs/CONTRATO.md § «Parada solo para el mínimo».
export const PARADA_MINIMO_CERCA_KM = 15;

// Formas de pago: son las claves de `precios` de datos/cargadores.json. «directo» = pago directo en el cargador (sin tarjeta Toyota).
export const PAGOS = ["directo", "toyota_go", "toyota_active", "toyota_activeplus", "zunder_app", "tesla_app"];

// Redes de carga y tarjetas (Plan 03, usuario, 16-dic-2026). La RED de una estación es su `operador` partido por " | ". Las preferidas son de la configuración general (se eligen entre las MAX_REDES_PREFERIDAS
// mayores); en el viaje se pueden añadir hasta MAX_REDES_ANADIDAS más y desmarcar las preferidas. Sin ninguna red elegida valen todas.
export const MAX_REDES_PREFERIDAS = 12;
export const MAX_REDES_ANADIDAS = 5;
export const SEPARADOR_REDES = " | ";
// Uso de las tarjetas (ajuste del viaje): «flexible» (por defecto) prefiere los cargadores donde vale alguna tarjeta del usuario sin añadir paradas y con hasta PENALIZACION_TARJETA_MIN min de tolerancia por parada;
// «solo» = solo los cargadores donde vale alguna.
export const MODOS_TARJETAS = ["flexible", "solo"];
export const MODO_TARJETAS_DEFECTO = "flexible";
export const PENALIZACION_TARJETA_MIN = 10;
// «Plan B» de cada parada (usuario, 17-dic-2026): el cargador al que ir si el de la parada falla al llegar. Ver docs/CONTRATO.md § «Plan B».
export const PLAN_B_LLEGADA_MIN_PCT = 3; // se llega al plan B con al menos este % de batería (y en ningún punto del camino baja de él)
export const PLAN_B_ATRAS_KM = 10;       // se admiten cargadores hasta 10 km de ruta por DETRÁS de la parada (se puede volver un poco)
export const PLAN_B_MISMO_SITIO_KM = 0.15; // a ≤ 150 m del cargador de la parada es el mismo sitio: no vale de plan B
export const PLAN_B_MISMO_OPERADOR_KM = 1; // del mismo operador y a ≤ 1 km también es el mismo sitio (el gemelo del otro sentido de la autovía: comparte la avería de red)
// Ajustes guardados (claves `calcConsumo:*`: no se renombran, ver CLAUDE.md)
export const CLAVE_AJUSTES = `${PREFIJO}ajustes:v1`;

// Privacidad (decisión del usuario, 27-nov): ~100 m en los extremos
export const DECIMALES_EXTREMOS = 3;
export const DECIMALES_RUTA = 4;
export const DECIMALES_METEO = 2;
export const ZONA_EXTREMOS_M = 2000;

export const URL = {
  valhalla: "https://valhalla1.openstreetmap.de",
  altitud: "https://api.open-meteo.com/v1/elevation",
  prevision: "https://api.open-meteo.com/v1/forecast",
  archivo: "https://archive-api.open-meteo.com/v1/archive",
  photon: "https://photon.komoot.io/api/",
  nominatim: "https://nominatim.openstreetmap.org/search",
};

// Redondeo al par, como round() de Python (para comparar con el prototipo)
export function redondeo(x, n = 0) {
  const f = 10 ** n;
  const y = x * f;
  const r = Math.round(y);
  const empate = Math.abs(y % 1) === 0.5;
  return (empate && r % 2 !== 0 ? r - 1 : r) / f;
}

// Texto de coordenada con n decimales, sin ceros de cola raros
export function coord(x, n) {
  return redondeo(x, n).toFixed(n);
}
