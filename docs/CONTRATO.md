# Contrato de datos — ViajarEV

Fijado el 27-nov-2026 antes de repartir el trabajo. Cada módulo respeta estas formas; nadie cambia
este fichero sin el principal. JavaScript puro con módulos ES, sin compilación ni dependencias de
npm; corre en Node ≥ 24 (línea de órdenes y pruebas, `node --test`) y en el navegador.

## Ficheros y dueños

| Fichero                         | Qué                                                         | Tarea |
|---------------------------------|-------------------------------------------------------------|-------|
| `js/contrato.js`                | constantes compartidas (no se edita salvo el principal)      | T1    |
| `datos/vehiculo.json`           | parámetros del coche                                        | T2-T3 |
| `js/motor.js`                   | física, `simular`, `cruceSoc`, `masa`, `velocidadTramo`, `velocidadRelativa` | T2-T3 |
| `js/veredicto.js`               | escenarios, veredicto, hueco y palancas                     | T2-T3 |
| `js/desglose.js`                | «¿por qué gasta más que la referencia?»: el consumo central de un trayecto repartido en términos (llama a `simular` 6 veces más; la física no cambia) | desglose |
| `js/ruta.js`                    | Valhalla, límites, altitud, tramos, caché de ruta           | T4    |
| `js/meteo.js`                   | previsión, normales, meteo manual, hora de Madrid           | T5    |
| `js/lugares.js` · `js/mapa.js`  | Photon, Nominatim, favoritos, mapa con chincheta            | T6    |
| `js/coche.js` | la ficha «Mi coche»: lectura, validación, `aplicarCoche`, `escalarCurva` | Mi coche |
| `js/coches.js` · `tools/matriculaciones.mjs` · `datos/vehiculos_es.json` · `datos/vehiculos_es_informe.txt` · `datos/coches_propios.json` · `tools/coches.mjs` · `datos/coches.json` · `datos/coches_informe.txt` | elección de coche de la ficha: listado cerrado de eléctricos matriculados en España desde 2020 con al menos 250 km WLTP (DGT), nombres propios, cruce con Open EV Data | Mi coche |
| `js/carga.js` · `datos/cargadores.json` · `datos/curva_carga.json` | plan de paradas de carga (parte 2) y sus datos | parte 2 |
| `js/precios.js` · `datos/festivos.json` | precios por hora (forma, validación, precio en un instante) y festivos nacionales | parte 2 |
| `js/censo.js` · `tools/censo.mjs` · `datos/censo.json` · `datos/operadores.json` · `datos/censo_informe.txt` | censo oficial de puntos de recarga de toda España (parte 2) | parte 2 |
| `index.html` · `js/app.js` · `js/grafico.js` · `css/app.css` | la página                       | T7    |
| `js/navegacion.js` | «Abrir en Google Maps»: puntos del recorrido en su orden real, tramos de ≤ 3 paradas y URL (puro, sin DOM ni red) | Google Maps |
| `cli/calcular.mjs`              | línea de órdenes en Node                                    | T7    |
| `tests/*.test.mjs`              | pruebas de cada módulo, con su dueño                        | todas |
| `tests/grabadas/`               | respuestas reales grabadas de los servicios (sin red en las pruebas) | T4-T6 |
| `tests/casos/`                  | casos de paridad congelados desde el Python                 | T2    |

## Unidades y convenciones

- Distancias de tramo en metros (`L`, `dh`, `alt`); posiciones en km (`km0`).
- Velocidades en km/h. Energía en kWh. Batería en % (0-100, puede quedar negativa en la simulación).
- Instantes: **milisegundos de época (UTC)** (`Date.now()`-compatible). Toda hora local es de
  **Europe/Madrid** y solo la convierte `meteo.js` (con `Intl.DateTimeFormat`, nunca con la zona del
  navegador). La página construye los instantes de salida desde lo que teclea el usuario como hora de Madrid.
- Rumbo: grados 0-360 hacia donde va el coche. Viento `d`: grados **desde** donde sopla.
- Redondeo: la función `redondeo(x, n)` de `contrato.js` (redondeo al par, igual que `round` de Python)
  allí donde se compare con el Python; `Math.round` no.

## Privacidad (decisión del usuario, 27-nov)

- A Valhalla y a Open-Meteo Elevation, los puntos a **≤ 2 km de origen, destino o de un punto intermedio** (en línea
  recta) van con **3 decimales** (~100 m), deduplicados; el resto de la ruta con 4. A la meteo, 2 decimales. Las
  coordenadas de los puntos intermedios van en `/route` con 3 decimales; su nombre no sale del navegador.
- Ningún dato personal en el repo. Los casos de prueba salen de **puntos públicos** (centro de Bilbao,
  catedral de Burgos, Puerta del Sol), nunca de «casa».
- localStorage solo con claves que empiezan por `PREFIJO` (`calcConsumo:`; la ficha del coche es `calcConsumo:coche:v1`), porque el origen
  lo compartían todas las páginas del usuario (`zeanuri.github.io`, hasta el 16-dic-2026; desde entonces la app va en `viajarev.com`).
- Sin recursos de terceros que no hagan falta (nada de Google Fonts; fuentes del sistema). Leaflet,
  copiado en `vendor/`.

## Tramo

Ruta troceada cada 250 m (`TRAMO_M`). Lo produce `ruta.js` (o los casos de prueba):

```js
{
  km0: 12.25,          // km desde el inicio del trayecto
  L: 250,              // m (el último puede ser más corto)
  dh: 3.1,             // m de desnivel (altitud suavizada a 1 km; en autopista recortado a ±7 % de L)
  alt: 412.0,          // m, altitud media del tramo
  rumbo: 187.5,        // grados, hacia donde va (sobre ±2 tramos)
  clase: "autopista",  // "autopista" | "nacional" | "urbana"
  vLimite: 120,        // km/h, límite legal (Valhalla edge.speed_limit) o null si no hay dato
  vEstimada: 104,      // km/h, velocidad típica de Valhalla (edge.speed), suavizada (mediana de 5)
  lat: 43.2, lon: -2.9,// centro del tramo, sin redondear (uso interno, no sale a ningún servicio)
  via: "AP-68",        // referencia o nombre de la vía, para el informe
  v: undefined         // km/h OPCIONAL: si viene, manda sobre velocidadTramo (casos de paridad)
}
```

`clase`: `motorway`/`trunk` → autopista; si no, `urbana` cuando el límite es ≤ 50 o la vía es
`residential`/`service_other`/`unclassified`/`living_street`; si no, `nacional`.

## Velocidad de cada tramo (velocidad relativa y velocidad máxima, decisión del usuario, 11-dic)

Los cuatro modos de conducción (Ahorro, Normal, Rápido y Personalizado) se sustituyeron por dos campos, como en los planificadores de rutas: la **velocidad relativa**
(`relativa`, % del límite de cada tramo; por defecto **100**, de 50 a 150, con decimales) y la **velocidad máxima** (`maxima`, km/h; opcional, vacía = sin tope; de 30 a 200).
**El 100 % es el límite legal de cada tramo (respetando todas las señales)**: 90 % = un 10 % por debajo; 110 % = un 10 % por encima (y entonces se supera el límite).
`velocidadRelativa(tr, { relativa = 100, maxima = null })` en `motor.js`:
- Si `tr.v` existe → `tr.v` (manda sobre el %, la máxima y la palanca; casos de paridad).
- Límite efectivo = `tr.vLimite ?? LIMITE_SIN_DATO[tr.clase]` (120 / 90 / 50).
- **urbana** → `max(15, min(límite efectivo, tr.vEstimada ?? límite efectivo))` (la velocidad típica de la calle con tope en el límite): **el % no la cambia**; si hay máxima, también la limita (`velocidadTramo(tr, maxima)`).
- **autopista y nacional** → `min(maxima, max(15, límite efectivo × relativa / 100))`: el suelo de 15 km/h va antes de la máxima, y la máxima no se supera aunque el límite lo permita.
- Palanca «más despacio» (solo la usa el veredicto, ver más abajo): `velocidadElegida(tr, { ..., despacioPct })` multiplica la velocidad por `1 − despacioPct/100` (× 0,9 con 10) en autopista y nacional, sin bajar de 30 km/h (un tramo que ya está en 30 o menos no cambia); la ciudad y `tr.v` no cambian.

Equivalencias con los modos de antes (probadas en `tests/modos.test.mjs` con una ruta sintética variada y la ruta real grabada de `tests/casos/`): relativa 100 % sin máxima = el «Normal» de antes;
relativa 100 % con máxima C (C ≤ 120) = el «Personalizado» con crucero C de antes. Ahorro y Rápido no tienen equivalente exacto (eran ± 10 km/h por tramo): se migran a 92 % y 108 %.

**Rama legado.** `velocidadTramo(tr, crucero)` sigue intacta y exportada (`min(crucero, límite)` en autopista y nacional): la usan las pruebas de paridad con el Python. `simular({ ..., crucero })` llamado **sin** `velocidad`
(la calibración externa, los casos de paridad) da exactamente los resultados de siempre para cualquier crucero: usa `velocidadCruceroLegado(tr, crucero)` = `velocidadTramo` y, si el crucero pasa de 120, el exceso
se suma como margen a cada límite en autopista y nacional (crucero 130 → 130 donde el límite es 120, 110 donde es 100). No se ofrece en la página ni en la línea de órdenes.
`simular` acepta `velocidad: { relativa, maxima, despacioPct }` (ver `velocidadElegida`); con `{ crucero }` toma la rama legado.

**Migración de los modos de antes.** `velocidadDeModoLegado({ modo, crucero })` de `motor.js` es la función única, y la usan el formulario guardado, `normalizarEntrada` y las pruebas:
normal → 100 %; ahorro → 92 %; rápido → 108 %; personalizado con crucero ≤ 120 → 100 % con esa máxima (mismos resultados); personalizado con crucero > 120 → `crucero / 120 × 100` redondeado a la unidad (130 → 108), sin máxima
(aproximado: antes el exceso se sumaba en km/h a cada límite); sin `modo`, un `crucero` suelto es personalizado (formularios de antes de los modos) y, sin nada, normal; un valor desconocido da los de por defecto (100 %, sin máxima).

Entrada de `calcularViaje`: `velocidadRelativa` (50-150, por defecto 100) y `velocidadMaxima` (30-200, vacía o `null` = sin tope); `entrada` los devuelve así (no lleva `modo` ni `crucero`). **Entrada legado:** si llegan `modo` y/o `crucero`
y ningún campo nuevo, se convierten con `velocidadDeModoLegado` en vez de fallar; si llega algún campo nuevo, mandan los nuevos y lo legado se ignora.

**Formulario** (`#grupo-velocidad`): campo «Velocidad relativa» (`#velocidad-relativa`, %, valor 100) con tres atajos «90 %», «100 %» y «110 %» (`button.atajo`, `data-velocidad`, `aria-pressed` = el campo vale ese número; `atajoPulsado`, `ATAJOS_VELOCIDAD` de `formulario.js`)
y campo opcional «Velocidad máxima» (`#velocidad-maxima`, km/h, vacío). La ayuda (`#ayuda-velocidad`) dice: «100 % = al límite de cada tramo, respetando todas las señales; 90 % = un 10 % por debajo; 110 % = un 10 % por encima. En ciudad no cambia: la velocidad habitual de cada calle, sin pasar del límite. La velocidad máxima no se supera aunque el límite lo permita.»
Con más de 100 % sale el aviso `#aviso-velocidad` (superas el límite legal; la calculadora solo estima el consumo, no lo recomienda). Los errores salen como en los demás campos numéricos («Velocidad relativa: pon un número entre 50 y 150.», «Velocidad máxima: pon un número entre 30 y 200.»).
El formulario guardado lleva `valores["velocidad-relativa"]` y `valores["velocidad-maxima"]` (texto; la máxima vacía es `""`) en lugar de `modo` y `crucero`; uno antiguo con `modo` y/o `crucero` se migra al leerlo (`leerGuardado`, con `velocidadDeModoLegado`);
si trae algún campo nuevo, mandan los nuevos.

**Texto** (`textoVelocidad` de `vista.js`, el mismo en la línea de órdenes): «Velocidad: 100 % del límite» y, con máxima, «Velocidad: 90 % del límite, máximo 110 km/h».

**Línea de órdenes:** `--velocidad N` (% del límite, de 50 a 150; por defecto 100) y `--maxima N` (km/h, de 30 a 200; por defecto sin tope). `--modo` y `--crucero` ya no existen: dan un error de una línea que nombra los flags nuevos
(`--crucero 110` equivale a `--velocidad 100 --maxima 110`).

La referencia del 100 % es siempre el **límite legal de cada tramo**. El **rango de tiempo** que se muestra («3 h 40 min – 4 h», límite frente a velocidades habituales de la vía; ver Motor, `tCondLentoH`) es **independiente** de esto: `tCondLentoH` sigue siendo el tiempo a `min(velocidad usada, tr.vEstimada)`, sea cual sea el % o la máxima.

Reparto por tipo de vía (28-nov): `repartoVia(tramos)` de `vista.js` suma los metros de cada `clase` y los escribe como
«312 km de autovía · 41 de carretera · 9 de ciudad» (`autopista` → autovía, `nacional` → carretera, `urbana` → ciudad; km redondeados a entero,
siempre en ese orden, sin las clases que redondean a 0). Sale en la tarjeta de cada trayecto (`textosTrayecto(t).reparto`) y en la línea de órdenes.

## Meteo

Objeto con método y metadatos, lo producen `meteo.js` o las pruebas:

```js
meteo.en(kmMitad, instanteMs) → { T: °C, v: km/h a 10 m, d: grados desde donde sopla, p: mm/h }
meteo.fuente       // "prevision" | "normal" | "manual"
meteo.orientativo  // true con normales (media de 10 años, decisión del usuario)
meteo.avisos       // string[] en castellano para el usuario (p. ej. «hora fuera de la previsión»)
```

Cada trayecto elige su fuente por **su** hora de salida: previsión si sale entre ahora y ahora + 15 días;
normales si sale más tarde; fecha pasada = error para el usuario. Si una hora pedida cae fuera de la
serie, se usa la más cercana **y se añade un aviso** (nunca en silencio).

## Motor

```js
masa(P, ocupantesExtra = 0, equipajeKg = 50)
  // P.masa_vacio (ya incluye 75 kg de conductor) + P.peso_ocupante × ocupantesExtra + equipajeKg
  // lanza Error si supera P.masa_maxima (2.520 kg)

simular({ tramos, P, velocidad /* { relativa, maxima, despacioPct } */ | crucero /* legado */, meteo, salidaMs, soc0, masaKg,
          dT = 0, dVientoKmh = 0, factorConsumo = 1 }) → Resultado
  // misma física que simular() de calculadora.py; dT y dVientoKmh se suman a cada tramo
  // factorConsumo (usuario, 27-nov): 1 = C-HR+; 1,1 o 1,2 = coche que gasta un 10 o 20 % más. Desde el 28-nov sale de la ficha «Mi coche» (desde el 11-dic, consumo de referencia ÷ 180)
  // (ya no es un campo del formulario del viaje). La batería con que se calcula es `P.bateria_util`, que la ficha sustituye (ver § Mi coche).
  //   Multiplica la energía neta de cada tramo (e). Con 1 la paridad con el Python es exacta.

Resultado = {
  km, tCondH, tCondLentoH, kwh, kwh100, velMedia, socFin, socMin, kmSocMin,
  desglose: { aero, rodadura, pendiente, electronica, clima, frio_bateria },
  regenKwh, traccionKwh, subidaM, bajadaM,
  socNodo: number[],  // n+1 valores, % al inicio de cada tramo y al final
  kmNodo: number[],   // n+1 valores
  tNodo: number[],    // n+1 valores: segundos de conducción acumulados al inicio de cada tramo y al final (el primero, 0; el último, tCondH × 3600)
  filas: [{ e, T, hw, v, lluvia, viento, vientoDesde, rumbo, alt }],
  salidaMs, llegadaMs
}

cruceSoc(res, umbral) → km del primer cruce por debajo de umbral, o null
```

**Tiempo de conducción como rango.** `tCondH` es el tiempo a la velocidad elegida (la de cada tramo según la velocidad relativa y la máxima; es el que mueve `llegadaMs`, `tNodo` y `velMedia`). `tCondLentoH` es la misma suma con cada tramo
a `min(velocidad usada, tr.vEstimada)` si `tr.vEstimada` es un número positivo, y a la velocidad usada si no hay `vEstimada` o si `tr.v` está forzada (casos de paridad); siempre `tCondLentoH ≥ tCondH`.
Es la velocidad habitual de cada vía según el servicio de rutas, y solo afecta al **tiempo**: la energía, la batería (`socNodo`, `filas[i].e`) y la velocidad de cada tramo (`filas[i].v`) usan la de siempre.
La vista muestra el tiempo de cada trayecto como rango «3 h 40 min – 4 h» (de `tCondH` a `tCondLentoH`) cuando difieren en al menos un minuto, y como una sola cifra si no; la velocidad media se sigue
calculando con `tCondH`. Sin `tCondLentoH` (resultados de antes) se muestra una sola cifra.

## Veredicto (decisiones del usuario)

`veredicto.js`. Escenarios: **central** (meteo tal cual) y **adverso** (`dT = −5`, `dVientoKmh = +10`
de cara en todo el trayecto). En la pantalla el adverso se llama «con más frío y viento desfavorable».

```js
evaluarTrayecto({ tramos, P, velocidad: { relativa, maxima }, meteo, salidaMs, soc0, masaKg, minimo = 0, factorConsumo = 1 })
→ {
  central: Resultado, adverso: Resultado,
  veredicto: "sin_carga" | "recomendada" | "necesaria",
     // sin_carga: llega el adverso; recomendada: llega solo el central; necesaria: no llega ni el central
  hueco: number,                 // la falta del central: max(0, minimo − socFin, MARGEN_RUTA − socMin) (0 si llega)
  salirCon: { central, adverso },// % de salida que cumple las dos condiciones de «llegar» (puede pasar de 100)
  palancas: {                    // solo si veredicto ≠ sin_carga
    salirCon100: { socMinCentral, socFinCentral, socMinAdverso, socFinAdverso },   // saliendo al 100 %
    masDespacio: { pct: 10, socMinCentral, socFinCentral, socMinAdverso, socFinAdverso } // «un 10 % más despacio»: velocidad × 0,9 en cada tramo de autovía y carretera (mínimo 30 km/h)
                                                             // (urbanos sin cambio); null si ningún tramo cambia (ruta solo urbana, `v` fija o todo a 30 km/h o menos)
  }
}

evaluarViaje({ ida, vuelta?, socVuelta? }) // vuelta.soc0 = socFin de la ida en cada escenario (central con central,
                               // adverso con adverso); devuelve { ida, vuelta } con el mismo formato.
                               // socVuelta (opcional, % de 0 a 100): «Salgo de vuelta con N %» — la vuelta sale con N en los DOS escenarios (ver más abajo)
```

**«Salgo de vuelta con N %» (decisión del usuario, 11-dic-2026).** Campo **opcional** del bloque «Vuelta» (`#soc-vuelta`, % sin valor por defecto) para quien, en el destino, carga por su cuenta (hotel, casa de un familiar). Dos modos:
- **Vacío** (el de siempre): la vuelta sale con lo que deja la ida (`socFin` de cada escenario en el veredicto; `ida.llegadaPct` en el plan) y, si no hay plan así, el plan propone la carga rápida en el destino (§ Carga en el destino). Con el campo vacío **todo** es idéntico a lo anterior (las pruebas lo comparan con `deepEqual`).
- **Con un valor N**: la vuelta sale con **N en los dos escenarios** (central y adverso: `socNodo[0] = N`) y en el plan (`soc0` de la vuelta = N, `salidaPct = N`). El plan **no ofrece la carga rápida en el destino** (no se pasa `cargaDestino`: ni candidatos `enDestino` ni `sinCargaDestino`, así que nunca sale «No hay cargadores rápidos a menos de 10 km del destino»); si N no basta para volver, rige el plan normal de la vuelta con paradas en ruta y, si tampoco hay, los mensajes de siempre. La vuelta **no depende de la ida**: se planifica aunque la ida no tenga plan (no sale «sin plan para la ida») y cambiar una parada de la ida no recalcula la vuelta. El 0 es un valor, no «vacío».
- **No se cuenta** la energía ni el coste de esa carga en el destino (la app no sabe su precio): ni en los totales del plan ni en ninguna cifra.
- **Entrada** (`normalizarEntrada` de `calculo.js`): `socVuelta` (`undefined`, `null` o `""` → `null`); con valor, los límites de «Batería al salir» (número de 0 a 100; «Salgo de vuelta con: pon un número entre 0 y 100.») y solo con ida y vuelta (con «Solo ida» un valor es un error; la página no lo envía y oculta el campo con el bloque). `viaje.entrada.socVuelta` es el número o `null`, y es de donde lo lee `planificarViaje`.
- **Textos** (`vista.js`; los comparten la página y la línea de órdenes): `textosTrayecto(t, { minimo, socVuelta })`. Con valor, la tarjeta de la **vuelta** dice «La vuelta sale con el N % que has indicado.» (`textoSalidaIndicada`, en `explicacion`, sustituye a «… que queda de la ida» y a «Esta vuelta cuenta con que cargues en el destino») y añade `nota` = «La energía y el coste de esa carga en el destino no se cuentan: la app no conoce su precio.» (`NOTA_CARGA_PROPIA`; **una sola vez**, en la tarjeta de la vuelta, para que salga aunque no haya panel de plan); lo que hay que subir es el campo: «Sal de X con al menos N % (súbelo en «Salgo de vuelta con»)» y «Con «Salgo de vuelta con» al 100 %, …». El aviso de `calculo.js` de una vuelta que sale antes de que acabe la ida acaba en «La vuelta se calcula igualmente con el N % que has indicado.» en lugar de «… con la batería que queda de la ida.». Vacío, ni `nota` ni ningún texto cambia.
- **Formulario guardado:** `valores["soc-vuelta"]` (texto, como los demás; `CAMPOS_FORMULARIO` de `formulario.js`); uno guardado antes de existir el campo se lee igual y el campo queda vacío.
- **Línea de órdenes:** `--soc-vuelta N` (0-100), solo con `--vuelta` (sin ella es un error; `socVueltaDeArgumentos`).

«Llegar» (decisión del usuario, 28-nov) = dos condiciones a la vez: al llegar `socFin ≥ minimo` (el del usuario; 0 si lo deja vacío) y en
ningún punto, llegada incluida, `socMin ≥ MARGEN_RUTA` (10 %, `contrato.js`). Así el mínimo del usuario solo cuenta al llegar y en el
camino basta el margen. La falta de un escenario es `max(0, minimo − socFin, MARGEN_RUTA − socMin)`: lo que hay que añadir a la salida.

## Desglose del consumo: «¿por qué gasta más que la referencia?» (decisión del usuario, 11-dic)

`desglose.js` (puro, sin DOM ni red; solo llama a `simular`, no toca la física). Reparte el consumo del escenario **central** de un trayecto (el tiempo previsto; el «con más frío y viento desfavorable» no se toca) en términos aditivos, en Wh/km (= `kwh100 × 10`), encendiendo UNA condición cada vez, siempre en este orden (atribución secuencial: cada término es el consumo después del paso menos el de antes; no son independientes, por eso el orden está fijo). Todas las simulaciones usan los mismos tramos, la misma velocidad, `salidaMs`, `soc0` y `factorConsumo` que el cálculo real.

| Paso | Qué se enciende | Término |
|------|-----------------|---------|
| E0 | el consumo de referencia de la ficha: `consumoRefMotor(P) × factorConsumo` (= `consumoRef`; sin ficha, 180) | — |
| E1 | los tramos y velocidades del trayecto, pero **en llano** (`dh = 0`, altitud 0 m), 23 °C, sin viento ni lluvia y con la masa por defecto `masa(P)` | `velocidad`: «velocidad y tipo de vía» = E1 − E0 |
| E2 | la masa real del viaje (ocupantes y equipaje) | `ocupantes`: «ocupantes y equipaje» = E2 − E1 |
| E3 | las pendientes y altitudes reales | `desnivel`: «desnivel y altitud» = E3 − E2 |
| E4 | la temperatura prevista en cada tramo y hora | `temperatura`: «frío» (o «calor») = E4 − E3 |
| E5 | el viento previsto | `viento` = E5 − E4 (negativo con viento de cola) |
| E6 | la lluvia prevista = el resultado central | `lluvia` = E6 − E5 |

La meteo neutra es un envoltorio de `meteo.en` que devuelve lo mismo con `T = 23`, `v = 0` y/o `p = 0` (no se toca `motor.js`); el llano son copias de los tramos con `dh = 0` y `alt = 0`. **E6 es exactamente el consumo central** (`evaluacion.central.kwh100 × 10`; las pruebas lo exigen con 0,1 Wh/km de margen).

```js
desgloseConsumo({ tramos, P, velocidad, meteo, salidaMs, soc0, masaKg, factorConsumo = 1 })
→ { E: [E0 … E6], terminos: { velocidad, ocupantes, desnivel, temperatura, viento, lluvia }, // suman E6 − E0
    referencia: E0, total: E6, etiquetaTemperatura: "frío" | "calor" | "temperatura", tMedia,
    meteo: { base: E3, total: E6 − E3 } }
enterosDelDesglose(d)  → { referencia, total, terminos }   // enteros: cada término redondeado y el resto del redondeo sobre el más grande
porcentajesMeteo(d)    → { total, temperatura, viento, lluvia } | null   // % sobre E3 (lo que se gastaría con buen tiempo)
```

**Etiqueta de la temperatura.** Un solo término para toda la temperatura (calefacción, batería fría, aire acondicionado y densidad del aire). Se llama «frío» si la temperatura media del trayecto (por tramos, la de la simulación) está por debajo de 22,5 °C, «calor» por encima de 23,5 °C y «temperatura» entre medias; el signo lo pone el número (con calor suave puede salir «calor −1»: el aire menos denso ahorra más de lo que gasta el aire acondicionado).

**Dónde se calcula y dónde se escribe.** `calcularViaje` pone `trayecto.desglose` en cada trayecto (ida y vuelta; 6 simulaciones más cada uno, ~2 ms en la ruta Bilbao-Burgos). `textosTrayecto` añade dos campos, que comparten la página y la línea de órdenes (`textosDesglose(desglose)` de `vista.js`; `null` los dos si el trayecto no trae `desglose`):

- `meteorologia`: «Meteorología: +14 % (frío +9, viento +4, lluvia +1).» El % es `(E6 − E3) / E3` y el de cada término, su parte sobre E3, cada uno redondeado por separado; con signo («−3» con viento de cola; el menos es el tipográfico «−»); se omiten los términos que redondean a 0; si todo es 0, «Meteorología: sin efecto apreciable.»
- `porQue`: «Por qué gasta 212 Wh/km y no 180: velocidad y tipo de vía +18, desnivel y altitud +4, frío +9, viento −6, lluvia +7.» Los enteros suman exactamente `212 − 180` (se redondea cada término y el resto va al término más grande); se omiten los términos a 0; con menos que la referencia, igual («Por qué gasta 165 Wh/km y no 180: …»). Si gasta lo mismo que la referencia pero unas cosas compensan a otras: «Gasta 180 Wh/km, igual que la referencia, porque unas cosas compensan a otras: …»; si todos los términos son 0, `null` (no hay nada que explicar).

La página los pone, discretos (`.t-desglose`), en la tarjeta de cada trayecto antes de la fuente del tiempo; la línea de órdenes, justo debajo de «Salida: … consumo …».

## Ruta

```js
async obtenerTrayecto(origen, destino, { fetch = globalThis.fetch, cache } = {})
  // origen/destino: { lat, lon } sin redondear; el módulo redondea según «Privacidad»
  → { tramos, km, puntos: [[lat, lon]...] (para el mapa), sinLimiteKm, avisos: string[] }
```

Puntos intermedios («Pasando por», decisión del usuario, 27-nov): `opciones.por = [{ lat, lon, nombre? }]`, **como mucho 2**
(`MAX_POR` de `ruta.js`; más es `ErrorRuta`). En `/route` van como `locations` intermedias con `"type": "through"` (pasa por
ahí sin parar ni dar la vuelta; la respuesta sigue siendo una sola etapa, `legs[0]`: si llegaran varias, error).
`/trace_attributes`, la altitud y los tramos siguen sobre la forma completa. La clave de caché de ruta los incluye en
orden (`origen>p1>p2>destino`; sin puntos es la de siempre). Si no hay ruta (códigos 154, 170, 171, 442, 443) con puntos
intermedios, el `ErrorRuta` nombra el punto: con uno, ese; con dos, tras probar la ruta solo con el primero (`error.punto`
= 0 o 1). `calcularViaje(entrada)` admite `entrada.por` (mismo formato; solo para la **ida**, con «Solo ida» y con «Ida y
vuelta»: la vuelta va de destino a origen sin ellos); `trayectos[0].por` los devuelve con su nombre («Punto intermedio N»
si no lo tienen) y el título de la ida añade «· por A y B». El formulario guardado (`calcConsumo:formulario:v1`) lleva
`por` (lista de lugares, o null por campo vacío; opcional al leer).

Valhalla `https://valhalla1.openstreetmap.de`: `/route` (costing `auto`, sin ferris) y
`/trace_attributes` por POST (límites, clase, velocidad estimada). Máximo 1 petición por segundo.
Altitud (decisión del usuario, 27-nov noche): **Valhalla `/height`**, todos los nodos de 250 m en una
sola petición, misma regla de privacidad. **Reserva** si falla: Open-Meteo Elevation en lotes de 100
puntos, cada 500 m con interpolación (Open-Meteo cuenta 600 puntos por minuto y 10.000 al día por IP), y
caché de altitud por celda de 3 decimales (`calcConsumo:altitud:v1`), con aviso «altitud de reserva». Caché de rutas: memoria + localStorage (`calcConsumo:ruta:…`, como mucho 10 rutas). Una ruta con
ferri es un error para el usuario. Errores: `Error` con `mensaje` en castellano y
`servicio` (`"valhalla"` | `"altitud"`).

### Límites del Valhalla público y cómo se adapta la app (decisión del usuario, 28-nov)

`https://valhalla1.openstreetmap.de` (FOSSGIS e.V.) tiene límites más estrictos que los de fábrica de Valhalla. **Medidos el 28-nov-2026** con peticiones reales (un código de error del servidor por cada uno); donde hay fuente publicada, se cita:

| Límite | Valor | Fuente |
|---|---|---|
| Ritmo | 1 petición por segundo y usuario, 100 por segundo en total | publicado: discusión de lanzamiento del servidor, github.com/valhalla/valhalla/discussions/3373 (nilsnolde, 15-nov-2021) |
| `/route`, `auto`: distancia | **1.500 km** de **suma en línea recta** entre las localizaciones consecutivas (no es la distancia por carretera), error 154 | medido («Path distance exceeds the max distance limit: 1500000 meters», Bilbao → Cádiz → Bilbao); coincide con lo publicado en github.com/valhalla/valhalla/issues/5235 («1,500 km maximum distance», «20 stops») |
| `/route`: localizaciones | **10**, error 150 («Exceeded max locations: 10»). La app usa 4 como mucho (origen, 2 intermedios, destino). El «20» publicado en el issue 5235 ya no es el valor | medido con 20 y 21 localizaciones |
| `/trace_attributes` con `edge_walk`: distancia | **1.000 km** de forma, error 154 («…1000000 meters») | medido (ruta Bilbao → Madrid → Cádiz, 1.058 km); la ruta directa Bilbao → Cádiz, 983 km, pasa |
| `/trace_attributes` con `map_snap`: distancia | **200 km**, error 154 («…200000 meters») | medido; es el `trace.max_distance` por defecto de Valhalla (200.000 m, scripts/valhalla_build_config) |
| `/trace_attributes`: puntos de la forma | **16.000**, error 153 («Too many shape points: (16001). The limit is 16000») | medido; es el `trace.max_shape` por defecto de Valhalla |
| `/height`: puntos por petición | al menos **20.000** (la app pide como mucho 5.000, `LOTE_ALTURA`) | medido con 5.000 y 20.000 |

Sin puntos intermedios, ninguna ruta de la península se acerca al límite de `/route` (≈ 1.000 km en línea recta como mucho). Con puntos intermedios la suma sí puede pasarse (Bilbao → Cádiz → Bilbao: 1.603 km).

**Cómo se adapta `js/ruta.js`** (sin cambiar la forma de salida de `obtenerTrayecto`):

1. **Aviso previo.** `comprobarLimiteRuta(origen, por, destino)`, antes de cualquier petición, suma las distancias en línea recta; si pasan de 1.500 km, `ErrorRuta` en castellano («El servicio público de rutas no calcula trayectos tan largos: este suma unos 1.603 km en línea recta entre origen, puntos intermedios y destino, y el límite es de 1.500 km. Acorta el viaje o quita algún punto intermedio.»). Si el servidor aun así devuelve 154 en `/route`, `mensajeValhalla` da el mensaje del límite (`MENSAJE_LIMITE_RUTA`) y no culpa a un punto.
2. **Una ruta que cabe pide lo de siempre**: `/route`, un `/trace_attributes` con `edge_walk` de la forma tal cual, `/height`; y si `edge_walk` da 400 en una forma de ≤ 190 km, `map_snap` de la forma entera. Hasta 1.000 km y 16.000 puntos, las rutas sin puntos intermedios (Bilbao → Cádiz, 978 km) hacen exactamente las mismas peticiones que antes.
3. **Atributos por trozos** (`atributosPorTrozos`) cuando la forma no cabe en un `edge_walk` (más de 1.000 km o 16.000 puntos) o `edge_walk` no la casa y pasa de 190 km. Trozos de ≤ `TROZO_KM` = 150 km, uno tras otro (1 petición por segundo): `edge_walk` de cada trozo y, si un trozo da 400, `map_snap` de **ese trozo** (cabe en sus 200 km). **Unión sin duplicar aristas**: cada trozo, salvo el último, descarta su última arista (puede venir cortada) y el siguiente empieza en el nodo donde esa arista empezaba; `begin_shape_index` y `end_shape_index` se reindexan sobre la forma unida. La salida es `{ edges, shape }` como la de `trace_attributes`, así que `prepararAristas` y `construirTramos` no cambian.

**Por qué ocurría (causa medida).** Bilbao → Cádiz por Madrid (1.058 km): `edge_walk` de la forma entera da 154 con su tope de 1.000 km y `map_snap`, la reserva, da 154 con el suyo de 200 km: el «200000 meters» que veía el usuario. Bilbao → Cádiz por Valladolid (989 km, bajo ambos topes): `edge_walk` da 443 («failed to find exact route match») y `map_snap` de la forma entera vuelve a dar 154. Cortada la forma en trozos de 150 km, solo falla el que contiene el punto intermedio (km 284): con un punto `through` Valhalla rodea la manzana y pasa dos veces por el mismo sitio (el vértice 41,66058, −4,73386 aparece en los índices 4975 y 5194), y `edge_walk` no casa eso; `map_snap` de ese trozo sí. Con `break` (que parte la ruta en etapas) cada etapa casa con `edge_walk`, pero `break` permite dar la vuelta en el punto y cambia lo que significa «Pasando por»; con `break_through` una de las dos etapas también falló en una prueba. Por eso se conserva `through` y se trocea la forma.

## Lugares

```js
async sugerir(texto, { fetch }) → [{ nombre, detalle, lat, lon, fuente: "photon" }]   // Photon
async buscar(texto, { fetch })  → [{ nombre, detalle, lat, lon, fuente: "nominatim" }] // 1/s
favoritos: listar(), guardar({ nombre, detalle, lat, lon }), renombrar(id, nombre), borrar(id),
           exportar() → texto JSON, importar(texto)   // clave calcConsumo:favoritos:v1
```

Solo España peninsular (sin Baleares, Canarias, Ceuta ni Melilla: no hay ruta sin ferri).

Además (añadido al cerrar T6): `describir(lat, lon, { fetch, aproximado })` (Nominatim reverse; manda
el punto a Nominatim, así que **la página solo lo llama cuando el usuario pulsa «Ver su dirección»**,
nunca al marcar o arrastrar la chincheta), `filtrarFavoritos(texto)`, `sugerir(…, { sesgo, signal })`,
`crearNominatim`, `crearFavoritos`, y en `mapa.js` `mostrarRuta(mapa, puntos)` (cada marcador con nombre lleva además una ventana con ese nombre, visible al tocarlo) y `crearMapa(caja, { interactivo })` (`interactivo: false` en los mapas de solo lectura del resultado: tocar el mapa no pone chincheta). Errores con `mensaje`
y `servicio` (`"photon"` | `"nominatim"`). Photon no admite `lang=es`: los nombres llegan en la forma
local («Bizkaia»).

## Hora (añadido al cerrar T5)

Open-Meteo con `timezone=Europe/Madrid` pone a toda la respuesta el desfase de hoy, no el de cada día:
`meteo.js` pide `timeformat=unixtime`. La hora que teclea el usuario se convierte con
`instanteMadrid()` de `meteo.js`. Los avisos de `meteo` se completan al simular: leerlos después.

## Carga (parte 2)

Decisiones del usuario (28-nov-2026). Constantes en `contrato.js`: `RADIO_CARGADOR_KM = 3`, `RADIO_CARGA_DESTINO_KM = 10`, `FACTOR_DESVIO = 1.3`, `V_DESVIO_KMH = 40`,
`MIN_POR_PARADA = 10`, `PENALIZACION_PARADA_MIN = 20`, `MARGEN_EMPATE_MIN = 5`, `TOPE_CARGA = 80`, `EFICIENCIA_CARGA = 0.95`, `PAGOS` (con `directo` el primero), `PAGO_DEFECTO = "toyota_go"`, `TOMAS_MIN = [1, 2, 4, 8]` y `TOMAS_MIN_DEFECTO = 2` (cargadores en el sitio), `NIVELES_PARADAS = ["rapido", "equilibrado", "minimas"]`, `NIVEL_PARADAS_DEFECTO = "rapido"` y `PENALIZACION_NIVEL_MIN = { rapido: 10, equilibrado: 20, minimas: 40 }` («Paradas») y, sin ser decisión del usuario,
`MAX_PARADAS = 8` (tope de la búsqueda).

**Datos.** `datos/cargadores.json`: lista de `{ id, nombre, operador, lat, lon, via, potenciaKw (null = sin tope), tomasCc, precios:
{ toyota_go, toyota_active, toyota_activeplus, zunder_app, tesla_app, directo? } (€/kWh con IVA, **un número o un precio por horas** —ver «Precios por hora»—; null = esa forma de pago no vale ahí o no se conoce; `directo` solo existe si hay un precio directo publicado real), `preciosVariables?` (lista de claves de `precios` cuyo precio cambia cada día y solo es aproximado; hoy `["zunder_app"]` en los Zunder; ver «Precios variables»),
fechaPrecios, … }`. `datos/curva_carga.json`: `puntos` = pares `[% de batería, kW que entrega el cargador]` de 0 a 100 cada 5 %. Se cargan con
`cargarDatosCarga(leerJson)` de `calculo.js` (la página, con `fetch`; la línea de órdenes, con `fs`).

**Batería con paradas.** **El plan se calcula con el escenario central, el tiempo previsto** (decisión del usuario, 28-nov: «Bilbao-Madrid con 1 parada y nunca menos del 10 %»; el margen del 10 %
hace de colchón frente al frío y el viento): `planificarViaje` pasa `escenario: t.evaluacion.central` y el `soc0` de la ida sale del central (`socNodo[0]`); `adverso` se sigue aceptando por
compatibilidad. La energía neta de cada tramo (`filas[i].e` del escenario elegido) NO depende del % de batería: `simular` solo recorta
a 100 % (`kwh = min(bateria, kwh − e)`). Por eso el trayecto se simula una vez (el escenario del plan) y el % con paradas se reconstruye sumando esas `e`
con el mismo recorte (`socNodos(e, bateria, soc0)`, igual que `socNodo` de `simular` con tolerancia 1e-9). No se vuelve a llamar a `simular`.
Simplificación: parar cambia la hora y, con ella, la meteo de los tramos siguientes; no se recalcula.

**Reglas.** Candidatos: cargadores (la lista revisada y el censo) a ≤ `RADIO_CARGADOR_KM` en línea recta del centro de algún tramo y con precio para la forma de pago (un número > 0 o un precio por horas válido; ver «Precios por hora»). Nunca un cargador de menos de `POTENCIA_MIN_KW` (50 kW) ni sin dato de potencia, tampoco en la carga en el destino (usuario, 28-nov). **Potencia mínima del cargador** (usuario, 28-nov): selector `#potencia-min` del panel del plan, junto a «Cómo pagas», con los escalones `POTENCIAS_MIN` = 50, 100, 150, 200 y 300 kW (niveles fijados por el usuario a la vista del censo: de 4.828 cargadores, 1.720 de ≥ 100 kW, 1.001 de ≥ 150, 297 de ≥ 200 y 196 de ≥ 300, el 28-nov); **50 kW si no se elige otra cosa**, y nunca menos. Solo cuentan los cargadores de al menos esa potencia, en ruta, en el destino, en las alternativas y al cambiar una parada (`potenciaMin` de `planificarViaje`, guardado en el estado del plan). Sin ninguno que llegue a ella pero con alguno de 50 kW en la ruta, `sinPlan: "potencia"` («No hay cargadores de al menos 150 kW en esta ruta. Prueba con una potencia mínima del cargador más baja.»); con la potencia subida, «imposible» lleva la misma pista. Cambiarla recalcula el plan desde cero. Cada parada y cada alternativa muestran la potencia del cargador y su número de cargadores («360 kW · 14 cargadores»).

**Cargadores en el sitio** (usuario, 11-dic; gemelo exacto de la potencia mínima): un sitio con un solo cargador rápido deja sin alternativa si está ocupado o averiado. Selector `#tomas-min` del panel del plan, junto a «Potencia mínima del cargador», con las opciones `TOMAS_MIN` = 1, 2, 4 y 8 («1 o más (todos)», «2 o más», «4 o más», «8 o más»); **2 por defecto** (`TOMAS_MIN_DEFECTO`; decisión del usuario: **cambia a propósito algunos planes de antes**, que podían parar en sitios de un solo cargador); 1 = sin filtro y es el suelo. Cuenta `tomasCc` del cargador (la lista revisada y el censo); **sin dato numérico de `tomasCc`, el sitio cuenta 1**. Solo cuentan los sitios con al menos esas tomas, en ruta, en la carga en el destino, en las alternativas de «Cambiar» y al cambiar una parada (`tomasMin` de `planificar` y de `planificarViaje`, validado contra `TOMAS_MIN`; guardado en el estado del plan junto a `potenciaMin`). Si ningún sitio llega pero sí lo habría con menos, el plan queda vacío con el motivo del filtro cuya relajación **sola** da candidatos: `sinPlan: "potencia"` (la potencia; si cualquiera de los dos bastaría por sí solo, manda la potencia, el motivo de siempre), `"tomas"` («No hay sitios con al menos 4 cargadores en esta ruta. Prueba con menos.») o, si solo aflojando los dos a la vez hay candidatos, `"potencia_tomas"` («No hay sitios con al menos 4 cargadores y de al menos 150 kW en esta ruta. Prueba con menos cargadores en el sitio o con una potencia mínima más baja.»); sin ningún cargador en la ruta, `"sin_cargadores"`. Con 2 o más pedidos, «imposible» y «pago» llevan además «Prueba con menos cargadores en el sitio.» (solo si la llamada pasa `tomasMin` a `textosPlan`). Cambiarlo recalcula el plan desde cero.
Posición = `km0` del tramo más cercano (la batería en ese punto es el nodo `idx`). Desvío = `2 × 1,3 × distancia` km; energía = km × consumo medio del
trayecto en el escenario del plan (el central); tiempo = km a 40 km/h. **Mitad del desvío antes y mitad después**: «llegas con» es el % en el cargador (tras la ida) y
la vuelta a la ruta se descuenta al salir. En ningún punto se baja del 10 %; a cada cargador se llega con ≥ 10 %; al destino, con `max(minimo, 10)`.
En cada parada se carga lo justo para la siguiente parada o el destino (hasta el % mínimo que cumple esas reglas, sin pasar de `TOPE_CARGA`).
Con tope 100 % las paradas que pasan del 80 % llevan `sobre80` y el plan `topeUsado: 100`. Una parada sin nada que cargar
no existe. **Elección (decisión del usuario, 28-nov; sustituye a «menos paradas primero»):** gana el plan de **menor tiempo total** (conducir + desvíos + cargar +
`MIN_POR_PARADA` = 10 min por parada; el mismo tiempo que se muestra en «viaje …»). Si varios planes quedan a `MARGEN_EMPATE_MIN` = 5 min o menos del mejor, gana el
que tiene **menos paradas del censo** (más de la lista revisada); si siguen iguales, menos paradas. Con las mismas paradas gana el más rápido: el precio solo desempata a igualdad de minutos (en la búsqueda, 1 € pesa 0,000001 min; decisión del usuario, 16-dic-2026: no se cambian minutos por céntimos). **Elegir entre capas:** no se compara `minutosTotal` sino la **puntuación** `puntuacion(plan) = minutosTotal + (PENALIZACION_PARADA_MIN − MIN_POR_PARADA) × paradas`, es decir, cada parada
cuenta `PENALIZACION_PARADA_MIN` = 20 min (usuario, 28-nov: «Bilbao-Madrid 2 paradas ni hablar»: 10 de gestión que se muestran + 10 de preferir menos paradas); el tiempo mostrado sigue con 10 por parada. **Paradas** (usuario, 11-dic): selector `#menos-paradas` del panel del plan, junto a los otros dos, que fija cuánto cuenta cada parada **solo al elegir** entre planes (`puntuacion(plan, nivel)` de `carga.js`, y la comparación 80 %/100 % de `buscarPlan`): «Las justas para ir más rápido» (`rapido`: 10 min, es decir, solo la gestión, sin preferencia por menos paradas: la llegada más rápida; **el de por defecto**, usuario, 11-dic), «Equilibrado» (`equilibrado`: 20 min = `PENALIZACION_PARADA_MIN`; el de por defecto hasta el 11-dic) y «Las menos posibles» (`minimas`: 40 min). La app siempre muestra el tiempo real: `MIN_POR_PARADA`, `minutosGestion` y `minutosTotal` no dependen del nivel. Opción `menosParadas` de `planificar` y de `planificarViaje` (validada contra `NIVELES_PARADAS`; devuelta en el estado junto a `potenciaMin` y `tomasMin`); cambiarla recalcula el plan desde cero. Con «equilibrado», o sin la opción, el plan es exactamente el de antes de existir el selector.
El empate (`MARGEN_EMPATE_MIN`) se mide con la puntuación. **Tope de carga:** `buscarPlan` calcula el mejor plan con tope 80 % y el mejor con tope 100 % y elige por puntuación: el de 100 % solo gana
si mejora por más de `MARGEN_EMPATE_MIN` (una parada por encima del 80 %, más lenta, gana a dos al 80 % cuando ahorra tiempo y paradas; si solo uno de los dos existe, ese). **«Lo justo» en cada parada no cambia**:
el tiempo solo decide QUÉ paradas, no cuánto se carga en ellas.
Algoritmo (`buscar`): programación dinámica por capas; la capa k tiene el mejor tiempo con k paradas para cada estado (parada anterior, siguiente) **y para cada número
c de paradas del censo** (una etiqueta (c, t) se tira si otra del mismo estado tiene c' ≤ c y t' ≤ t), así que el desempate de la lista revisada se aplica también dentro
de una capa y no solo entre capas. Cada capa da, por cada c, su mejor plan completo; se elige entre todos con el criterio de arriba (por puntuación). Se miran las capas hasta `CAPAS_EXTRA` = 3
más allá de la primera con solución (y como mucho `MAX_PARADAS`): cada parada de más cuesta 10 min, y 3 más ya no compensan (es una cota práctica, no una demostración).
`preferir`, «Cambiar» y las alternativas siguen igual (las paradas elegidas a mano o conservadas se recalculan con «lo justo»).

**Carga.** `P(%) = min(curva interpolada linealmente, potenciaKw del cargador)`; a la batería llega `EFICIENCIA_CARGA` de eso. Tiempo de A % a B % =
integral en pasos de 0,25 % de `(Δ% × bateria_util / 100) / (0,95 × P)`. kWh facturados = kWh en la batería / 0,95; € = facturados × precio (a céntimos).
Con la curva de `datos/curva_carga.json` y sin tope, de 10 a 80 % salen 29,4 min.

**API de `js/carga.js`** (puro, sin DOM ni red):

```js
cercanos(tramos, cargadores, potenciaMin?, tomasMin?) → [{ cargador, id, idx, km, distanciaKm, desvioKm }]   // por posición, sin mirar el pago; 50 kW y TOMAS_MIN_DEFECTO (2) por defecto
candidatos({ tramos }, cargadores, pago, potenciaMin?, { salidaMs, tNodo, festivos }?, tomasMin?) → lo anterior con `precio`, solo los que valen con `pago` (con el reloj, el precio de la hora de paso; sin él, el más caro)
precioDe(cargador, pago, ms?, festivos?) → número | null · precioInfo(…) → { precio, franja, rango } | null · tarifaDe(cargador, pago) → la tarifa tal cual (número u objeto por horas) | null

planificar({ tramos, escenario, soc0, cargadores, curva, pago, minimo = 0, P, potenciaMin = 50, tomasMin = 2, menosParadas = "rapido", preferir?, cargaDestino?, festivos? })   // festivos: Set o lista de «AAAA-MM-DD» (los de datos/festivos.json), para los precios por hora
  // tramos: con lat/lon y km0 · escenario: Resultado de simular con el que se planifica, el central (filas[i].e, km, kwh, tCondH); `adverso` se acepta como sinónimo
  // soc0: % al salir · P: parámetros del coche (bateria_util) · preferir: ids de un plan anterior que se mantienen si siguen valiendo
→ { paradas: [{ cargador, id, enDestino, km, desvioKm, distanciaKm, precio, precioFranja, precioRango, precioAprox, precioVariable, llegaPct, salePct, sobre80,
                kwhBateria, kwhFacturados, minutosCarga, minutosDesvio, euros,
                llegadaMs, salidaMs /* hora de llegada al cargador y de salida de él (ms de época); null sin reloj */ }],
    salidaMs, llegadaMs /* salida del trayecto y llegada al destino con las paradas; null sin reloj */,
    llegadaPct, minutosConducir, minutosCargar, minutosDesvio, minutosGestion, minutosTotal, euros,
    topeUsado /* 80 | 100 | null */, salidaPct, kmTotal, cargaDestino, sinCargaDestino?,
    sinPlan? /* "sin_cargadores" (ninguno a ≤ 3 km) | "potencia" | "tomas" | "potencia_tomas" (los hay, pero no con la potencia mínima y/o los cargadores en el sitio pedidos) | "pago" (hay, pero ninguno vale con esa forma de pago) | "imposible" */ }
  // Sin paradas (el trayecto ya cumple las reglas, haya o no cargadores): paradas [], sin `sinPlan`, llegadaPct = lo que queda.

cambiarParada(plan, indice, idCargadorNuevo, args) → plan nuevo | null   // `args` = los de planificar; mismo tope; recalcula todas las paradas
alternativas(plan, indice, args) → [{ id, enDestino, cargador, km, desvioKm, precio, precioFranja, precioRango, precioAprox, precioVariable, plan }]   // los que dejan un plan válido con el mismo número de paradas; precio, precioFranja y precioRango, los de esa parada en el plan nuevo
minutosCarga({ curva, bateria, potenciaKw, desde, hasta }) · potenciaCarga(puntos, potenciaKw, pct) · socNodos(e, bateria, soc0)
```

**Reloj del plan (`llegadaMs`, `salidaMs`).** Con el escenario del plan se conocen la hora de salida del trayecto (`escenario.salidaMs`; en la vuelta, la de la vuelta) y las horas de paso
por cada nodo conduciendo a la velocidad elegida (`escenario.tNodo`, en segundos). Para cada parada `k`, en el nodo `idx` del tramo más cercano al cargador:
- `llegadaMs` (llegada al cargador) = `salidaMs` del trayecto + `tNodo[idx]` + por cada parada anterior su desvío entero, su carga y `MIN_POR_PARADA` (gestión) + **la mitad del desvío de esta parada**.
- `salidaMs` (salida del cargador) = `llegadaMs` + sus minutos de carga + `MIN_POR_PARADA`. La otra mitad del desvío (la vuelta a la ruta) va después de esta hora y ya cuenta en la parada siguiente o en el destino.
- `plan.llegadaMs` (llegada al destino) = `plan.salidaMs` + `minutosTotal` (conducir + desvíos + cargas + gestión), con o sin paradas. **Invariante**: `plan.llegadaMs − plan.salidaMs = minutosTotal` minutos (a 1 ms por el
  redondeo de cada hora) y, en cada parada, `salidaMs − llegadaMs = minutosCarga + MIN_POR_PARADA` minutos.
- **Por qué la mitad del desvío antes y la mitad después:** `desvioKm` es de ida y vuelta (`2 × FACTOR_DESVIO × distancia`) y el plan ya reparte así la energía (media vuelta antes de enchufar, media al volver; ver «Batería con paradas»);
  el tiempo sigue el mismo reparto. El reparto solo decide la hora de llegada al cargador; no cambia `plan.llegadaMs`.
- La carga en el destino de la vuelta (`enDestino`, en el km 0) sigue la misma regla: `tNodo[0] = 0`, así que llega a la salida de la vuelta más la mitad de su desvío.
- Sin `escenario.salidaMs` finito o sin `escenario.tNodo` de la longitud de los tramos (datos sintéticos de algunas pruebas), `salidaMs` y `llegadaMs` del plan y de cada parada son `null` y los textos son los de antes. Un plan sin solución (`sinPlan`) tampoco lleva `llegadaMs`.
- **No se recalcula la meteo con estas horas** (parar cambia la hora; ver la simplificación de «Batería con paradas»): el tiempo de cada tramo sale de las horas del trayecto sin paradas, como antes. Las horas son solo para mostrar.

**Viaje (`calculo.js`).** `planificarViaje(viaje, { cargadores, curva, P }, { pago, potenciaMin = 50, tomasMin = 2, menosParadas = "rapido", previo? }) → { pago, potenciaMin, tomasMin, menosParadas, ida, vuelta | null }` sobre un viaje ya calculado (sin
servicios de ruta ni meteo). La ida sale con su batería; **la vuelta sale con `ida.llegadaPct`** (el % con el que acaba el plan de la ida, escenario central),
sea cual sea el veredicto de la vuelta sin paradas. Si la ida no tiene plan, la vuelta queda con `sinPlan: "ida"`. **Excepción: con «Salgo de vuelta con N %» (`viaje.entrada.socVuelta`, ver § Veredicto) la vuelta sale con N**, sin depender de la ida ni de su plan, y sin carga en el destino. `cambiarParadaViaje(viaje, estado, id, indice, idNuevo, datos)`
y `alternativasViaje(viaje, estado, id, indice, datos)` operan sobre un trayecto; si cambia el % con el que acaba la ida, la vuelta se recalcula conservando sus paradas si aún valen.

**Censo oficial (decisión del usuario, 28-nov).** La lista revisada (`cargadores.json`, con sus precios y su tarjeta) **manda**; fuera de ella se usan las estaciones del censo de puntos de recarga de España (Punto de Acceso Nacional de la DGT, datos de MITECO; DATEX II v3, sin registro), marcadas **«sin revisar»** y con **precio aproximado por operador**. Las reglas del plan no cambian (50 kW mínimo, potencia y número de cargadores en cada parada, 3 km en ruta y 10 km en el destino, formas de pago).
- `tools/censo.mjs` (Node, no corre en el navegador): baja el fichero (`--fichero` lee uno local, también `.gz`; el de la DGT viene sin comprimir y `fetch` ya descomprime el gzip del transporte, así que no hay ZIP) y lo lee sin dependencias. Una estación = una instalación de la fuente con al menos un conector CCS de continua de 50 kW o más; las instalaciones **del mismo operador a ≤ 100 m se unen** (un aparcamiento dado de alta en varias); id = `censo-<código menor>`, posición = media de sus conectores CCS rápidos (5 decimales), `potenciaKw` = el máximo, `tomasCc` = los puntos de recarga distintos con algún CCS rápido, `actualizado` = la fecha más reciente. Quedan fuera los conectores de menos de 50 kW, los de alterna, CHAdeMO y los de continua «Tipo 2» (no CCS), y lo que cae fuera de España. **Se excluyen las estaciones a ≤ 150 m de un sitio de `cargadores.json`** (ahí manda la lista revisada). No escribe nada si la descarga parece rota (menos de 12.000 instalaciones, publicada hace más de 3 días o caída de más del 10 % frente al `censo.json` anterior; `--forzar` lo salta). Nunca modifica `cargadores.json` ni `operadores.json`.
- `datos/censo.json`: `{ fuente, url, licencia, publicado, version, generado, nota, estaciones: [{ id, nombre, operador (nuestra marca o, si no casa, el nombre de la fuente), lat, lon, potenciaKw, tomasCc, actualizado? }] }`, una estación por línea. `datos/censo_informe.txt`: informe de diferencias para revisar a mano (cifras, operadores sin casar, cada sitio revisado frente al censo, altas cerca de la ruta); la app no lo carga.
- `datos/operadores.json`: `{ fecha, fuente, nota, porDefecto: { toyota_go, toyota_active, toyota_activeplus }, operadores: [{ marca, codigos: ["ES*REP"], nombres: ["repsol soluciones"], aceptaToyota, inferido?, sitiosTabla, preciosAprox: { toyota_go, toyota_active, toyota_activeplus, zunder_app, tesla_app }, directo? }] }` (`preciosAprox` admite un número, null o un precio por horas; `directo`, solo Eranovum: ver «Precios por hora»). El operador del censo casa **por código** (el `ES*XXX` del censo) y, si no hay código o no está, por **nombre** (prefijo del nombre normalizado, por palabras). `aceptaToyota` = está entre los 38 operadores de la tarjeta Toyota (27-nov-2026). `preciosAprox`: la **media** de los precios conocidos de ese operador en la tabla de la tarjeta (27-nov-2026); una tarifa **ausente** en un operador de la tarjeta = sin precio conocido → `porDefecto` (la media de toda la tabla); `null` = esa forma de pago no vale (los `toyota_*` de los que no aceptan la tarjeta, como Tesla); `zunder_app` solo Zunder (un número aproximado y variable: ver «Precios variables») y `tesla_app` = 0,52 solo Tesla, como en `cargadores.json`. `preciosVariables` (opcional): lista de claves de `preciosAprox` cuyo precio cambia cada día (Zunder: `["zunder_app"]`); `cargadoresDeCenso` la copia a cada estación (`variablesDeOperador`, js/censo.js). `inferido: true` = el estudio da el casamiento por inferencia (Charging Together SL → Iberdrola | bp pulse, Punto Recargas SL → Powerdot, The F Charging España → Powy). Un operador sin casar queda sin ningún precio: no vale con ninguna forma de pago. Los precios de `operadores.json` salen de los de `cargadores.json` (una prueba lo comprueba): si cambian los precios revisados, se regenera.
- `cargarDatosCarga` lee también `datos/censo.json` y `datos/operadores.json` (solo cuando se pide planificar: son unos 900 KB) y devuelve `{ cargadores, curva, censo, festivos, sinCenso? }`: `censo` son las estaciones ya como cargadores (`js/censo.js`: `precios` del operador para las cinco formas de pago, `sinRevisar: true`; con `potenciaKw` de la estación para el `directo` propio del operador). `festivos` es un `Set` de «AAAA-MM-DD» leído de `datos/festivos.json` (se pide siempre que se planifica; si falta o no vale, `Set` vacío, sin error y sin `sinCenso`). Si falta alguno o no vale, `censo` queda vacío, `sinCenso` es `true` y el plan sigue con la lista revisada sola (`estado.sinCenso`; texto `AVISO_SIN_CENSO`). Los candidatos son `cargadores` + `censo`. **A igualdad de tiempo y coste gana la lista revisada**: en `carga.js` los candidatos de la misma posición van con los revisados primero y el planificador se queda con el primero que ve.
- Textos (`vista.js`): una parada o alternativa del censo lleva al final «· sin revisar» y su precio va con «≈» («≈ 23,40 €», «≈ 0,65 €/kWh»); en los totales, «≈» delante del coste si alguna parada es del censo; con un plan que use el censo, una línea fija bajo «Calculado con el tiempo previsto.» (`NOTA_CENSO`). Sin cargadores en la ruta: «No hay cargadores rápidos en esta ruta.». Los demás mensajes («de la lista…») no se han cambiado.
- Fuente y licencia: los datos son de MITECO (Registro de Puntos de Recarga, RIPREE), licencia Creative Commons Attribution 4.0 (ficha del recurso en el catálogo de datos abiertos de MITECO). El fichero del Punto de Acceso Nacional de la DGT dice «licencia y gratuito» con las condiciones del aviso legal de la DGT, que no fija fórmula de cita ni menciona CC BY (solo que no garantiza exactitud ni actualización). Atribución en el pie de `index.html`: «Puntos de recarga: Punto de Acceso Nacional de la DGT y MITECO (CC BY 4.0).»

**Carga en el destino (decisión del usuario, 28-nov).** (Solo con el campo «Salgo de vuelta con» vacío: con un valor el usuario ya ha cargado allí por su cuenta y esta carga no se ofrece; ver § Veredicto.) Con las reglas normales, si la ida acaba con el 10 % la vuelta no llega a ningún cargador. Por eso, **solo en la
vuelta** (`args.cargaDestino = { lat, lon }` = el destino de la ida, que `argumentosPlan` de `calculo.js` pone), si no hay plan con las reglas normales (tope 80 % y, si no cabe, 100 %)
la primera parada es una carga en un cargador de la lista a ≤ `RADIO_CARGA_DESTINO_KM` (10 km; las paradas de ruta siguen en 3 km) del origen de la vuelta y con precio para la forma de pago. Excepción al margen solo para esa parada: llega con
`salida − energía de la media vuelta de desvío`, recortado a 0 (si queda por debajo de 0, no vale); se carga lo justo para seguir con las reglas normales (mismo tope) y el resto de la vuelta
se planifica como siempre. La elección es global, con el criterio de arriba (menor tiempo total, empate a ±5 min por menos paradas del censo y menos paradas; el precio, solo a igualdad de minutos). Esa parada lleva
`enDestino: true` y `id = "destino:<id del cargador>"` (la clave con la que se identifica en `cambiarParada`/`alternativas`, para que una misma estación pueda ser también parada de ruta), y el plan,
`cargaDestino: true`. Sus «Cambiar» son los otros cargadores de destino; las demás paradas no ofrecen cargadores de destino. Si no hay ningún cargador a ≤ 10 km del destino con precio para el pago,
el plan sigue sin plan y lleva `sinCargaDestino: true` (texto: «Con los cargadores rápidos conocidos no se puede hacer este trayecto. No hay cargadores rápidos a menos de 10 km del destino.»). El desvío se cuenta igual (2 × 1,3 × distancia en línea recta) y se muestra si es ≥ 0,5 km.. Si la vuelta ya
tiene plan con las reglas normales, no se fuerza la carga en destino.

**Textos (`vista.js`).** `textosPlan(plan, { pago, id, kmTotal })` → `{ mensaje, vacio, paradas: [{ nombre, operador, detalle, texto }], totales }`;
`textoParada(p, kmTotal, { salidaMs })`, `textoTotales`, `textoAlternativa`, `nombrePago`, `NOTA_PLAN`. Llegada hacia abajo, hasta dónde se carga hacia arriba, kWh = los que entran en la batería.
Con reloj, la parada dice «llegas a las 10:42 con 12 %» y los totales terminan en «· llegada hacia las 13:10» (`horaConDia`: si cae en un día de Madrid posterior al de la salida del trayecto, la hora lleva el día y el mes,
«00:15 (29/11)»); sin reloj (`llegadaMs` null), «llegas con 12 %» y los totales como antes. El tiempo de conducción (`distanciaTiempo`, fila «Tiempo · velocidad media» de `tablaDetalle`) sale como rango o como una sola
cifra (`duracionRango`; ver «Tiempo de conducción como rango»), y `notaTiempo(trayectos)` da la frase de ayuda (`NOTA_TIEMPO`) cuando algún trayecto muestra rango, para la página (bajo la tabla) y la línea de órdenes.

**Precios por hora (hoy solo Eranovum; el mecanismo vale para cualquier operador; decisión del usuario, 11-dic-2026).** Un precio (€/kWh con IVA) es un número, como siempre, o un **objeto por horas** (`js/precios.js`):
```
{ "porHora": [ { "de": 0, "a": 8, "precio": 0.55 }, ... ], "festivo": 0.55 }
```
- `porHora`: tramos en horas de pared de Madrid (península), `de` incluida y `a` excluida, enteras, que cubren de 0 a 24 sin huecos ni solapes (en cualquier orden). `festivo` (opcional): el precio de **todo el día** en sábado, domingo y festivo nacional; sin él, los tramos valen todos los días. Solo se admiten esas dos claves. `errorPrecioHorario(x)` da el motivo si no vale (null si vale) y `tarifaValida(x)` devuelve el precio si es un número > 0 o un objeto válido (si no, null). **Un cargador «tiene precio» con una forma de pago cuando su valor es un número > 0 o un objeto por horas válido**; lo demás (null, 0, un objeto mal formado) es «sin precio» y la regla de excluir los cargadores sin precio para el pago elegido sigue igual.
- `resolverPrecio(valor, ms, festivos)` → `{ precio, franja }` (null si el valor no vale). Con un objeto y un instante: el precio del tramo de esa hora de Madrid —o el `festivo`, si lo hay y el día es sábado, domingo o está en `festivos`— y `franja`, la etiqueta («de 14 a 18 h», «fin de semana o festivo»). Con un número: `franja: null`. **Sin instante** (`ms` no finito): el más caro de todos los tramos y del festivo, y `franja: null`. La hora y el día salen de `partesMadrid` (meteo.js: el mismo Intl que `hora()` de vista.js), nunca de la zona del ordenador; el día de la semana, del calendario de Madrid.
- **Festivos** (`datos/festivos.json`: `{ fuente, nota, festivos: ["AAAA-MM-DD", ...] }`): solo **festivos nacionales** (hoy, de 25-dic-2026 a 25-dic-2027). **No** incluye los de comunidad autónoma ni los locales (un festivo regional cuenta como día normal) y **hay que ampliarla cada año** (hoy ningún precio de los datos usa `festivo`: el mecanismo sigue leyéndola por si se añade uno): pasada la última fecha, los festivos de entre semana cuentan como un día normal (los sábados y domingos cuentan siempre). `cargarDatosCarga` la lee junto a los demás datos (página y línea de órdenes), la devuelve como `datos.festivos` (un `Set`), `planificarViaje` la pasa como `festivos` a `planificar` y esta, a `precioDe`; si falta o no vale, no falla nada.
- **Qué hora cuenta.** (1) *Al preparar los candidatos y durante la búsqueda* (el precio solo desempata, con peso 1 € = 10⁻⁶ min): la hora a la que se pasa por el punto **sin contar las paradas**, `escenario.salidaMs + escenario.tNodo[idx] × 1000` (aproximada a propósito). (2) *Al cerrar el plan* (`evaluar`): cada parada se vuelve a valorar con su `llegadaMs` real; ese precio es el que se cobra (`euros = kWh facturados × precio`, a céntimos) y se muestra. **Una carga que cruza a otro tramo conserva el precio de la hora a la que empieza.** (3) *Sin reloj* (`salidaMs` null, como en algunos datos sintéticos): un precio por horas vale su tramo más caro y `precioFranja` es null.
- **Campos de la parada.** `precio` es el número aplicado (con un precio por horas, el del tramo de `llegadaMs`); `precioFranja`, la etiqueta («de 14 a 18 h»; null con un precio de un número o sin reloj); `precioRango`, `{ min, max }` de todos los tramos y el festivo si el precio depende de la hora (null con un número). Con precios numéricos el plan es el de siempre (más esos dos campos en null). Las alternativas llevan los mismos tres campos, los de esa parada en el plan alternativo (lo mismo que dará «Cambiar»). `precioAprox` y `precioVariable` (parada y alternativa): ver «Precios variables».
- **Textos** (`vista.js`, para la página y la línea de órdenes). Con un precio por horas o variable, la parada añade antes del coste «0,66 €/kWh (de 14 a 18 h)» (con «≈» si el precio es aproximado: pago directo, censo o precio variable); sin reloj, «0,55–0,69 €/kWh según la hora» (el rango). La alternativa muestra lo mismo en lugar del precio fijo. Con precios de un número, los textos no cambian. El aviso por correo (`correoCargador({ …, franja?, rango? })`) lleva el precio con su franja o el rango, y acepta también el objeto por horas. `precioKwh(precio, { franja, rango, aproximado })` es el formateador. Ningún texto imprime un objeto: sin instante, siempre el rango.
- **Datos.** Hoy el único precio por horas de los datos es el de **Eranovum** (abajo). **Zunder ya no lo tiene** (decisión del usuario, 11-dic-2026): la tabla por franjas que se publicó el mismo día salía de la prensa y no coincidía con las cifras de la propia Zunder, que publica el precio **por estación y por día** (su buscador, https://www.zunder.com/usuario-ve/#tarifas, leído el 11-dic-2026: ese día la mayoría de las estaciones estaban entre 0,58 y 0,70 €/kWh, y 0,69 durante la mayor parte del día), y una app estática no puede seguirlo. Ahora hay un solo precio aproximado y prudente: `zunder_app` = 0,69 (en `operadores.json` y en seis de los 7 sitios Zunder de `cargadores.json`; 0,47 en `zunder-vallecas-m40`, el hub de Vallecas, que ese día estaba entre 0,42 y 0,47), `fechaPrecios.zunder_app` = «2026-12», marcado como variable (ver «Precios variables»). Zunder dice que el precio es el mismo con la app, el lector de tarjetas o RFID. Los precios de la tarjeta Toyota en Zunder no se han comprobado y no se tocan. **Eranovum** (solo en el censo): precio público por potencia y hora (https://eranovum.energy/es/nuestras-tarifas/, leído el 11-dic-2026), el mismo todos los días (sin `festivo`), de 9 a 16 h («horario solar») y el resto del día: DC 50-90 kW, 0,43 / 0,46 · 100-149 kW, 0,46 / 0,50 · 150 kW o más, 0,49 / 0,55. Es su precio de **pago directo**; su tarjeta Toyota sigue siendo la de por defecto.
- **`directo` de un operador** (`operadores.json`, opcional): `[{ desdeKw, precio }, ...]`, con `precio` un número o un objeto por horas. Para una estación de `potenciaKw` vale el tramo de **mayor `desdeKw` que no pase de su potencia** (Eranovum: 50, 100 y 150 kW: una de 99 kW es del primero; la fuente no dice qué pasa de 91 a 99 kW y se trata como la de 50-90). Por debajo del primer `desdeKw` (49 kW) o sin potencia no hay precio directo propio y vale la cadena de siempre (`tesla_app` ?? `zunder_app` ?? `toyota_go` ?? el de por defecto). Lo resuelve `preciosDeOperador(operador, indice, potenciaKw)` (`js/censo.js`) al convertir cada estación del censo en cargador: el `precios.directo` de la estación ya es el objeto por horas de su tramo. `tools/censo.mjs` y `mapa.js` no leen precios: no cambian.
- **Precios variables** (`preciosVariables`; decisión del usuario, 11-dic-2026). Un operador cuyo precio cambia cada día (Zunder) lleva en `operadores.json` y en cada sitio revisado `"preciosVariables": ["zunder_app"]`: las claves de `precios` cuyo valor es un solo número **aproximado** que la app no puede seguir. `claveTarifa(cargador, pago)` (js/carga.js) da la clave de la que sale el precio aplicado (la propia forma de pago; con «directo», `directo` si hay dato real y, si no, `tesla_app` / `zunder_app` / `toyota_go`, la misma cadena que `tarifaDe`) y `precioVariable(cargador, pago)` dice si esa clave está en `preciosVariables` del cargador: con `zunder_app` sí, con «directo» y el fallback a `zunder_app` también, con las claves de la tarjeta Toyota **no**, aunque el sitio sea de Zunder. En el censo, `variablesDeOperador(operador, indice, potenciaKw)` (js/censo.js) calcula la lista de cada estación (para Zunder, `["zunder_app", "directo"]`: el `directo` del censo ya es el de su app) y `cargadoresDeCenso` la pone en `preciosVariables` solo si no está vacía. Una parada (y una alternativa, y lo que da «Cambiar») cuyo precio sale de una clave variable lleva **`precioAprox: true`** (la misma marca que ya pinta «≈»; no hay una segunda) y **`precioVariable: true`** (`false` en las demás). Textos (`vista.js`): la parada muestra el precio por kWh aunque sea de un solo número, con «≈» («… · 25 min · ≈ 0,69 €/kWh · ≈ 28,98 € · desvío 2 km»), la alternativa igual, y el coste total y el aviso por correo («Precio que muestra la app: ≈ 0,69 €/kWh») llevan «≈». Bajo el plan, una sola vez (en la página, debajo de las demás notas; en la CLI, tras ellas), `notaPrecioVariable(paradas y alternativas)`: «El precio de Zunder cambia cada día y según la hora: el de aquí es aproximado. Míralo en la app de Zunder antes de cargar.»; el nombre sale del `operador` del cargador de las paradas y alternativas con `precioVariable` (con varios operadores, los nombra a todos y pasa al plural), no está escrito en el código. La página también cuenta las alternativas ya abiertas con «Cambiar».

**Pago directo en el cargador (decisión del usuario, 28-nov).** Clave `directo`, la primera de `PAGOS` y del selector «Cómo pagas» (el valor por defecto sigue siendo `toyota_go`), para quien no tiene la tarjeta Toyota.
Vale en todos los cargadores con operador conocido, Tesla incluido (cobra sin suscripción por su app). Precio (`precioDe(cargador, "directo")`): `precios.directo` si existe (solo con dato real
publicado); si no, `tesla_app` en un Tesla, `zunder_app` en un Zunder (un precio aproximado y variable) y `toyota_go` en los demás; en el censo, `preciosDeOperador` lo calcula igual, **salvo que el operador lleve `directo` propio** (Eranovum: precio por potencia de la estación y hora; ver «Precios por hora»), y usa el de por defecto si el operador no acepta la
tarjeta; un operador sin casar no vale). Es **siempre aproximado**: los planes llevan `precioAprox` (en cada parada y alternativa) y la vista pone «≈» en las paradas, las alternativas y el total, y
la nota `NOTA_DIRECTO`; la CLI acepta `--pago directo`.

**Avisos de los usuarios (decisión del usuario, 28-nov; sin servidor, solo `mailto:`).** `correoCargador` y `correoPropuesta` (`js/vista.js`) construyen la URL con `encodeURIComponent`; el destino es
`CORREO_DESARROLLO` = developer@zeanuri.com. En cada parada y cada alternativa, «Contar cómo funciona este cargador»: asunto «ViajarEV: experiencia en <nombre>»; cuerpo con los datos del cargador
(nombre, operador, id —el de la lista revisada o `censo-…`—, lat/lon con 5 decimales, «lista revisada» o «censo oficial (sin revisar)», potencia y cargadores que muestra la app, precio mostrado con su
forma de pago y «≈» si lo lleva, fecha) y una plantilla para rellenar (fecha de la carga, ¿funcionó?, cargadores funcionando/averiados, potencia máxima recibida y modelo de coche, % y minutos, precio
pagado y forma de pago, espera, otros). Al pie de la página, «Proponer un cargador que falta»: cuerpo guía (sitio, dirección o mapa, operador, potencia, nº de cargadores, precio). **Privacidad:** el
correo NO lleva origen, destino, favoritos ni nada del viaje; solo los datos del cargador, el modelo del coche con su potencia máxima de carga y lo que escriba el usuario (frase en el pie: «Lo que cuentas se envía
por tu correo; solo lleva los datos del cargador, el modelo de tu coche con su potencia máxima de carga y lo que escribas.»).

**Mi coche (decisión del usuario, 28-nov).** Ver § Mi coche, más abajo: la batería y la potencia máxima de carga de la ficha entran en la carga (`datos.P` y `datos.cargaMaxKw` de `planificarViaje`) y el nombre y la potencia, en el correo.

**Formulario.** El campo opcional «Salgo de vuelta con» se guarda en `valores["soc-vuelta"]` (ver § Veredicto). El selector «Cómo pagas» se guarda en `valores.pago` de `calcConsumo:formulario:v1`; es opcional al leer (formularios anteriores) y un valor
que no es ninguna forma de pago se descarta. La potencia mínima se guarda igual, en `valores["potencia-min"]` (texto del escalón); un valor que no es un escalón se descarta (quedan los 50 kW). Los cargadores en el sitio, en `valores["tomas-min"]` (texto de la opción); un valor que no es una opción se descarta, y un formulario guardado antes de existir el campo se lee igual y queda con el de por defecto (2). «Paradas», en `valores["menos-paradas"]` (`rapido`, `equilibrado` o `minimas`); un valor que no es un nivel se descarta y un formulario guardado antes de existir el campo queda con «equilibrado».

## Abrir en Google Maps (decisión del usuario, 28-nov; solo Google Maps, Waze descartado)

- **Dónde.** En el panel del plan de cada trayecto (la ida y la vuelta por separado), debajo de las paradas y con el plan tal como esté (después de «Cambiar»). Un trayecto sin plan (`sinPlan`) no lleva botón; uno sin paradas lleva uno de origen a destino.
- **Qué lleva el enlace.** `https://www.google.com/maps/dir/?api=1&origin=LAT,LON&destination=LAT,LON&waypoints=LAT,LON%7CLAT,LON&travelmode=driving`: el origen del trayecto, las paradas en el orden real del viaje y el destino. Las paradas son las cargas del plan (la carga en el destino, primera de la vuelta, va la primera) **intercaladas con los «Pasando por»** del usuario por su posición en la ruta (km del vértice de la ruta más cercano). Coordenadas con 5 decimales; la barra de `waypoints` va codificada, `%7C`. Se usan las coordenadas del cargador (ni `cargadores.json` ni el censo traen la posición de cada poste).
- **Más de 3 paradas.** Google documenta «hasta 3 paradas en los navegadores móviles y 9 en el resto» (https://developers.google.com/maps/documentation/urls/get-started): con más de 3 paradas intermedias el recorrido se parte en tramos de 3 paradas más su fin: «Google Maps: tramo 1 (hasta <nombre corto>)», «tramo 2 (hasta …)», y el último acaba en el destino; cada tramo sale donde acaba el anterior. Con 3 o menos, un solo botón «Abrir en Google Maps».
- **Privacidad.** El enlace **no se construye ni se envía antes de pulsar**: la página guarda solo datos (`tramosGoogleMaps`) y `urlGoogleMaps` se llama dentro del clic, que hace `window.open(url, "_blank", "noopener")` (ningún `<a href>` precargado). En el pie: «Si pulsas «Abrir en Google Maps», el recorrido (origen, paradas y destino) se envía a Google.» (`FRASE_PRIVACIDAD_NAVEGACION`).
- **Pruebas.** `tests/navegacion.test.mjs`: URL (orden, `%7C`, 5 decimales), partición en tramos, sin paradas, «Pasando por» intercalados, plan real y tras «Cambiar», vuelta, y que app.js construye la URL en el clic.

## Mi coche

Decisión del usuario, 28-nov-2026: cada coche necesita su configuración, y lo primero que hace la página es decir qué coche se tiene. `js/coche.js` (puro, sin DOM ni red) y, en la página, una ficha antes del formulario.

**Dato guardado.** Clave de localStorage `CLAVE_COCHE` = `calcConsumo:coche:v1` (prefijo de la app); valor `{ v: 3, marca, modelo, version, anio?, id?, acabado?, bateriaKwh, consumoRef, consumoRefPropio?, cargaMaxKw }` (`anio`, `id`, `acabado` y `consumoRefPropio` solo si hay; `consumoRefPropio: true` = el consumo de referencia lo puso el usuario y no es el que sugiere la lista; la clave no cambia: la `v` de dentro sí, y `leerCoche` lee también la v 2, que guardaba `factor` y `ajuste`, y las de antes; `id` es el del grupo del listado, p. ej. `toyota-c-hr-167-605-134`; el nombre que se muestra, `nombre` = «Marca Modelo Versión Año», se deriva y no se guarda). Solo vale una ficha con el `id` de un grupo que sigue en el listado: las de antes (texto libre, sin `id`) y las de un grupo que ya no existe no valen y hay que volver a elegir el coche:

| Dato | Por defecto (rellena la ficha la primera vez) | Validación (`LIMITES`, `TEXTO_MAX`) |
|------|-----------------------------------------------|-------------------------------------|
| `marca` | «Toyota» | **obligatoria**; recortada, de 1 a `TEXTO_MAX` = 40 caracteres (la versión comercial más larga mide 33) |
| `modelo` | «C-HR+» | **obligatorio**; ídem |
| `version` | «Electric 250 · 77 kWh · 4x2» | **obligatoria**; ídem. Es la versión técnica: **el acabado comercial (Advance, Spirit…) no entra en ella** (no cambia el consumo) |
| `acabado` | «Advance» | **opcional**; solo si la versión tiene acabados en `datos/coches_propios.json` (lista cerrada, nunca texto libre); «Sin indicar» = no hay campo en la ficha guardada. Solo sirve para que el usuario reconozca su coche: **no entra en ningún cálculo ni en `nombre`** (que viaja a los cálculos y al correo «Contar cómo funciona este cargador») |
| `anio` | 2026 | opcional; 2000 a 2100; en la lista, uno de los años de matriculación del grupo |
| `bateriaKwh`, batería disponible (lo que se toma como el 100 %) | `P.bateria_util` (72 kWh) | 15 a 200 |
| `consumoRef`, **consumo de referencia** (Wh/km a 110 km/h constantes, en llano, a 23 °C y sin viento; no es la media del ordenador del coche) | `consumoRefMotor(P)` = 180 | 90 a 360, entero (solo caza erratas). Lo habitual es 130 a 280 (`RANGO_HABITUAL_CONSUMO`, usuario, 11-dic: el 99,2 % de las matriculaciones): fuera, la ficha avisa «Poco habitual…» pero lo acepta. El `factorConsumo` del motor es `consumoRef ÷ consumoRefMotor(P)` (90 → 0,5; 180 → 1; 360 → 2: los límites que acepta `calculo.js`); se divide por el valor **redondeado** del motor para que el C-HR+ por defecto dé exactamente 1 |
| `cargaMaxKw`, potencia máxima de carga rápida | 150 (`CARGA_MAX_CURVA_KW`, el máximo de `curva_carga.json`) | 20 a 400 |

- `cocheDefecto(P)` es el Toyota C-HR+ Electric 250 · 77 kWh · 4x2 de 2026 (`ID_DEFECTO`, `ANIO_DEFECTO`); `leerCoche(g, P)` es **tolerante** (un dato que falta o no vale se sustituye por el de por defecto, dato a dato; siempre devuelve una ficha con todos sus campos); `validarCoche({ marca, modelo, version, bateriaKwh, consumoRef, consumoRefPropio, cargaMaxKw })` es **estricto** para lo que teclea el usuario en la ficha: Marca, Modelo y Versión obligatorios («Marca: obligatoria.», «Modelo: obligatorio.», «Versión: obligatoria.»; «… como mucho 40 caracteres.»; Año: «Año: pon un año entre 2000 y 2100, o déjalo vacío.») y los tres números vacíos o fuera de rango dan error de formulario (`{ campo: "marca" | "modelo" | "version" | "bateria" | "consumo" | "carga", texto }`), no un valor sustituido. `validarNumeros` y `errorIdentidad` son sus dos mitades (las usa la CLI).
- **`hayFicha(g)`:** solo cuenta como ficha guardada un objeto con **Marca, Modelo y Versión válidos**. Una ficha de antes (que solo traía `nombre`) o rota **no cuenta**: la página vuelve a pedir el coche, con la ficha abierta y lo que valga de lo guardado (`leerCoche`: batería, consumo de referencia y carga si son válidos; marca, modelo y versión los que haya, o los del C-HR+ Electric 250 con su año y su id; con parte de la identidad, un coche a mano, sin id).
- **«Continuar» sin elegir coche (decisión del usuario, 28-nov).** En la ficha vacía de la primera vez, abajo a la derecha y en la misma fila que «Guardar mi coche» (a la izquierda), el botón «Continuar» (`#coche-continuar`) deja calcular sin elegir coche: se usa la ficha por defecto (`cocheDefecto`, el C-HR+ Electric 250 de 2026) y la línea compacta dice «Coche similar al Toyota C-HR+ Advance» (`LINEA_SIN_COCHE` de `vista.js`) con «Cambiar», que abre la ficha vacía (con «Cancelar»). Se recuerda en este navegador (`calcConsumo:cocheSinIndicar:v1` = true): al volver, la ficha no se abre sola. Guardar un coche lo anula (la clave pasa a false) y quita el resultado en pantalla. Sin coche elegido, el correo «Contar cómo funciona este cargador» va sin coche (la plantilla de siempre) y el resultado no lleva nombre de coche. El aviso de la ficha dice «Elige tu coche (Marca, Modelo, Año y Versión) y guárdalo, o pulsa «Continuar» para calcular sin indicarlo.». Con el listado sin cargar no hay «Continuar» (la app sigue sin poder usarse).
- **La ficha es obligatoria (decisión del usuario, 28-nov).** Sin ficha guardada (y sin «Continuar»), `#formulario` queda oculto y sale el aviso `#coche-obligatorio` con la ficha abierta (sin «Cancelar»), **vacía** (usuario, 28-nov: nada preseleccionado; también cuando lo guardado no vale: ficha vieja de texto libre o un grupo que ya no está): Marca con «Elige la marca»; Modelo, Versión y Año **desactivados** (con «Elige el modelo», «Elige la versión», «Elige el año») hasta elegir el anterior; Batería, Carga y Consumo de referencia vacíos hasta elegir la versión (si se cambia la marca o el modelo, se vacían otra vez). El aviso dice «Elige tu coche (Marca, Modelo, Año y Versión) y guárdalo, o pulsa «Continuar» para calcular sin indicarlo.» (ver «Continuar», arriba). «Guardar mi coche» exige marca, modelo, versión, año, batería, carga y consumo de referencia, con un error por campo («Marca: elige la marca.», «Modelo: elige el modelo.», «Versión: elige la versión.», «Año: elige el año de matriculación.», «Batería disponible: pon un número entre 15 y 200.»…); los errores se quitan al elegir o escribir. Con una ficha guardada válida, la página abre con la línea de abajo. Mientras carga el listado solo se ve «Cargando la lista de coches…». **Después:** una línea («Mi coche: Toyota C-HR+ Electric 250 · 77 kWh · 4x2 (Advance) 2026 · 72 kWh · consumo 180 Wh/km · carga hasta 150 kW», `lineaCoche` de `vista.js`; el acabado, si lo hay, va entre paréntesis detrás de la versión y antes del año, para que no se lea como parte de la versión) con «Cambiar», que abre la misma ficha (con «Cancelar»). El **consumo de referencia** (usuario, 11-dic-2026; sustituye al factor de consumo de solo lectura y al ajuste por la experiencia) es un campo numérico editable (`#coche-consumo`, «Consumo de referencia (Wh/km)») con su ayuda («A 110 km/h constantes, en llano, a 23 °C y sin viento. No es la media que marca el ordenador del coche…»; y una frase: «Si copias el consumo de referencia de otra app, copia también su batería: cada app cuenta la batería a su manera.»). Debajo, una línea en vivo (`#coche-consumo-estado`: «Son 21,1 kWh/100 km. Sugerido para tu coche: 211 Wh/km, calculado con su consumo WLTP (aproximado).»; para el C-HR+ por defecto, «Sugerido: 180 Wh/km, contrastado con viajes reales.»; `textoEstadoConsumo`) y el botón «Volver al sugerido» (`#coche-consumo-sugerido`), visible solo si el valor difiere de lo que sugiere la lista para esa versión. Otra línea (`#coche-autonomia`, `textoAutonomiaReferencia`) dice «Autonomía a 110 km/h: 400 km (72 kWh ÷ 180 Wh/km).» = batería × 1000 ÷ consumo de referencia, y se oculta si falta alguno o no vale. Al elegir **otra versión** (otro coche) o vaciar la cadena, el consumo vuelve a lo que sugiere la lista para esa versión; al cambiar solo el acabado o el año dentro de la misma versión, se conserva. Lo que se escribe es «propio» (`consumoRefPropio: true` al guardar) si es distinto de la sugerencia de la lista para esa versión; la lista no pisa nunca un valor propio, y uno que no lo es sigue a la lista cuando esta cambia. **Conversión al cargar** (`leerCoche` y `conReferenciaDeLista` de `coches.js`): v 3 con `consumoRefPropio` → el valor guardado; v 3 sin él y con grupo → la sugerencia actual; v 2 con ajuste distinto de ×1 → `round(180 × factor guardado × ajuste)`, propio (el factor tal como estaba guardado, que es lo que el usuario calibró); v 2 con ajuste ×1 o sin él, y con grupo → la sugerencia, no propio; ficha de antes (sin `v`, factor escrito a mano) → `round(180 × factor)`, propio salvo que coincida con lo que daba la lista entonces (`round(180 × (WLTP ÷ 134 a 2 decimales))`); ficha manual (sin grupo) → lo guardado, sin sugerencia. La línea de órdenes tiene `--referencia N`; `--factor` y `--ajuste` siguen valiendo, como la manera de antes. Cambiar de coche (si algún dato cambia; el acabado no cuenta) quita el resultado y el plan en pantalla: se calcularon con otro coche; no se cambia con un cálculo en marcha. La ficha tiene arriba los selectores encadenados Marca → Modelo → **Año → Versión** → **Acabado (opcional)** (lista cerrada: no hay modo manual; el año ofrece la unión de los años de las versiones del modelo (`anios` del índice) y la versión solo las que tienen matriculaciones ese año (`versiones(marca, modelo, anio)`), con sus años de venta detrás en el texto del selector («· 2021–2023», «· desde 2026» si el último año es el de `datosHasta`; `textoAnios`; la `version` que se guarda en la ficha no los lleva); cambiar el año con la misma versión vigente no vacía nada; el Acabado es un `<select>` con «Sin indicar» y los acabados de esa versión, `acabadosDeGrupo` de `coches.js`, y el campo **no aparece** si la versión no tiene acabados; al cambiar de versión vuelve a «Sin indicar»; una ficha guardada con un acabado que ya no está en la lista de su versión se lee como «Sin indicar», `acabadoVigente`), y debajo, con el subtítulo «Batería y consumo», Batería disponible, Carga rápida máxima y Consumo de referencia, cada uno con su ayuda. **Aviso de la batería (no impide guardar):** si la versión elegida tiene autonomía y consumo WLTP y la batería escrita no cumple la regla de abajo, sale bajo el campo «Con esta batería no cuadra la autonomía WLTP de tu coche (435 km): compruébala.» (`avisoBateria`).
- **El factor ya no está en el formulario del viaje.** Antes vivía en `valores.factor` de `calcConsumo:formulario:v1`; `leerGuardado` lo ignora y, al guardar la ficha, se borra del formulario guardado. No se migra: el consumo sale de la ficha (la migración y `factorAMigrar` se retiraron el 28-nov).

**Efecto en el cálculo.**
- **Motor, veredicto y porcentajes:** `aplicarCoche(P, coche)` devuelve `P` con `bateria_util` = la batería de la ficha (el mismo objeto si coincide con la de por defecto); `entrada.factorConsumo` = `factorDeCoche(coche, P)` = consumo de referencia ÷ `consumoRefMotor(P)` (= `Math.round(consumoLlano(P, 110, 23) × 10)`, 180 hoy; `entrada.consumoRef` lleva el valor solo para el texto del resultado). El resto de la física (masa, CdA…) sigue con los parámetros del C-HR+: el consumo de referencia es lo que adapta el consumo de otro coche. Con batería 50 el mismo trayecto gasta 72/50 veces más % (la energía en kWh es la misma).
- **Parte 2:** `bat` = la batería de la ficha (por `P`). `escalarCurva(curva, cargaMaxKw)` escala los kW de la curva: kW(%) = curva(%) × potenciaFicha / 150; con 150 (o sin dato) es la misma curva. Se escala **al usarla** (`argumentosPlan` de `calculo.js`, con `datos.cargaMaxKw`), no en la caché de datos; después `potenciaCarga` aplica el tope de cada cargador como siempre. El margen del 10 % y el mínimo siguen en %. Con 300 kW, de 10 a 80 % sin tope son la mitad de minutos que con 150; con 100 kW, ×1,5.
- **Paridad:** con los valores por defecto nada cambia: `aplicarCoche` y `escalarCurva` son la identidad y el factor es 1 (consumo de referencia 180; `tests/coche.test.mjs`: el plan es `deepEqual` con y sin ficha; las pruebas de paridad con el Python y las de la parte 2 no cambiaron).
- **Texto del resultado:** si el factor no es 1, una línea discreta antes de las tarjetas: «Coche: Toyota C-HR+ Electric 350 AWD-i · 77 kWh · 4x4 2026, consumo de referencia 211 Wh/km.» (`textoCoche`; `entrada.coche` lleva el nombre «Marca Modelo Versión Año» solo para esto; sin nombre, «Coche: consumo de referencia 211 Wh/km.»). `lineaPeso` no cambia.
- **Correo «Contar cómo funciona este cargador».** `correoCargador({ ..., coche })` rellena la línea de la plantilla: «Potencia máxima que recibió tu coche (kW) y modelo de coche: Toyota C-HR+ Electric 250 · 77 kWh · 4x2 2026 (carga hasta 150 kW)». De la ficha solo salen el nombre («Marca Modelo Versión Año») y la potencia máxima (ni la batería ni el consumo de referencia); sin `coche`, la plantilla de siempre. Es lo único de la ficha que puede salir de la página, y solo por el `mailto:` que envía el usuario. La prueba de privacidad (nada del viaje) sigue en verde.

**Elección de coche (decisión del usuario, 28-nov: listado cerrado de lo matriculado en España desde 2020, con al menos 250 km WLTP).** La identificación del coche es cerrada contra `datos/vehiculos_es.json`: selectores encadenados Marca → Modelo → Año → Versión, sin texto libre; **quien no está en el listado no puede usar la app**: «Mi coche no está» solo dice «Tu coche no está en la lista. Mientras no se incluya, la calculadora no está disponible para él.» y ofrece «Proponer un coche que falta».
- **Fuente.** Microdatos mensuales de matriculaciones de la DGT (`https://www.dgt.es/microdatos/salida/AAAA/M/vehiculos/matriculaciones/export_mensual_mat_AAAAMM.zip`; fichero de ancho fijo, ISO-8859-1, campos del diseño de registro de la DGT). **Condiciones de reutilización en que se apoya:** el aviso legal de datos.gob.es (https://datos.gob.es/avisolegal): uso libre, comercial y no comercial, **citando la fuente**, sin alterar el sentido de los datos, **mencionando la fecha de la última actualización** y sin sugerir respaldo del organismo. Por eso el pie dice «Vehículos matriculados: DGT (microdatos de matriculaciones), datos hasta AAAA-MM» con el enlace al aviso, y el propio JSON lleva `atribucion`, `licencia` y `datosHasta`. **Al regenerar, actualizar la fecha del pie** (lo comprueba `tests/vehiculos.test.mjs`).
- **`tools/matriculaciones.mjs`** (`node tools/matriculaciones.mjs`; `--cache <dir>` (por defecto `%LOCALAPPDATA%\ZClaude\calculadora-consumo\dgt-matriculaciones`, fuera del repo), `--datos`, `--desde AAAA-MM` (2020-01), `--hasta`, `--sin-red`, `--refrescar`, `--tipos`, `--forzar`, `--ayuda`). Sin dependencias: baja cada mes a la caché (`.tmp` + renombrado, validando que es un zip), lee el zip con `zlib` (directorio central + `inflateRaw` por streaming; sin `tar`) y procesa línea a línea. **Filtro:** categoría eléctrica `BEV` (no basta `COD_PROPULSION=2`: incluye REEV), `COD_TIPO=40` (turismo), `IND_NUEVO_USADO=N`; potencias de 0 o menores de 15 kW se descartan y se cuentan. **Meses que la DGT no publica (404: 2022-05, 2025-10)** van al informe y no paran la corrida. **Grupo** = marca + modelo limpio + versión técnica (kW redondeado, autonomía WLTP a 5 km, consumo WLTP en Wh/km); las revisiones «(1A)», «(1B)» se juntan; mínimo **10 matriculaciones** desde 2020; **WLTP completa y corte de 250 km** (abajo); cada grupo lleva sus años de matriculación y sus unidades. Limpieza del modelo: quita la marca repetida, normaliza espacios y mayúsculas («MODEL Y» → «Model Y»; BZ4X, EV3, ID.4 tal cual). Se niega a escribir (sin `--forzar`) si salen menos de 300 grupos, se leyó menos del 90 % de los meses, una entrada propia no tiene grupo o hay ids repetidos. Escribe `vehiculos_es.json` (una fila por línea, menos de 300 KB) y `vehiculos_es_informe.txt`. **Se regenera a mano; no hay tarea mensual.** Tarda ~30 s con la caché llena (la primera vez, unos 0,8 GB de bajada). Ojo: la tarea mensual `CalculadoraConsumo-Censo` confirma el repo, así que puede incluir estos ficheros.
- **WLTP completa y corte de autonomía (decisión del usuario, 28-nov-2026).** Todos los coches de la lista tienen publicadas la autonomía y el consumo WLTP, y ninguno baja de **`AUTONOMIA_MIN_WLTP_KM` = 250 km** (constante en `js/contrato.js`; sobre la autonomía del grupo, redondeada a 5 km, así que 248 km entra como 250). Sin corte por kW (KW_ITV no es comparable entre marcas: el Kia EV3 de 603 km figura con 50 kW). Orden en `filtrarWltp`: (1) un grupo sin km o sin Wh/km cuyo modelo (marca + modelo limpio) tiene otros grupos con WLTP completa **se descarta** (el usuario elige entre los que tienen datos); (2) un grupo sin WLTP de un modelo sin ningún grupo con WLTP se completa con una entrada de `coches_propios.json` con `sinWltpDgt: true` (autonomía y consumo del **fabricante**, de su web oficial en España, ficha técnica o configurador, leída con Firecrawl; `fuente` URL y `fecha`; nunca EV Database ni Open EV Data), con el extremo más desfavorable si el fabricante da un intervalo (menos autonomía, más consumo; el intervalo va en la `nota` de la entrada) y con otra web oficial europea de la marca si la de España no trae cifras; si la versión no se identifica con seguridad o ninguna web oficial da cifra, **se descarta** y va al informe; (3) corte de 250 km sobre la autonomía ya completada. El grupo completado lleva `fuenteWltp` (URL) en el JSON y la ficha dice «consumo WLTP del fabricante». La herramienta se niega a escribir si queda algún grupo sin km o sin wh. Hoy (2026-10): de 2.589 grupos, regla 1 descarta 27 (2.903 matriculaciones), regla 2 completa 9 con la web oficial del fabricante (1.461 matriculaciones: ID. Buzz Pro LR, GTX LR y 4MOTION LR, Cayenne, Cayenne S y Cayenne Turbo, Eclipse Cross EV, EQS 500 4MATIC, Denza Z9GT) y no descarta ninguno por falta de dato y el corte quita 121 (18.854 matriculaciones, el 5,0 %; 30 modelos: Dacia Spring, Mini Cooper SE, Smart, Twingo, Dolphin Surf, Fiat 500, MX-30…); quedan 2.441 grupos (359.051 matriculaciones) y, tras juntar las versiones casi iguales, **1.038** (225 KB).
- **KW_ITV no es comparable entre marcas** (cada fabricante declara la potencia de forma distinta: máxima, nominal o continua), así que el kW sirve para distinguir versiones de un mismo modelo, no para comparar coches de marcas distintas. Open EV Data no trae potencia del motor, así que el cruce no puede usarla.
- **Versiones casi iguales, juntadas (decisión del usuario, 28-nov).** La DGT parte un mismo coche en varios grupos por llantas o equipamiento. `fusionarGrupos` de `tools/matriculaciones.mjs` junta, dentro de un mismo modelo, los grupos con la misma tracción (o las dos sin tracción conocida), consumo WLTP y autonomía WLTP a menos del **3 %** entre sí (sobre el menor; enlace completo, sin encadenar). La potencia de la DGT ni junta ni separa. No se juntan los de nombre propio ni los completados a mano con la cifra del fabricante. El grupo resultante lleva la autonomía **menor** (`km`, y `kmMax` si hay otra mayor) y el consumo **mayor** (`wh`), los años en unión, las unidades en suma, la potencia del miembro con más matriculaciones (`kw`, y `kwRango` si hay varias; la etiqueta de la página no enseña los kW de un grupo con rango) y batería y carga, cada una por separado, la **menor** si coinciden (±0,5) todos los miembros que tienen el dato y al menos uno lo tiene; si discrepan, sin dato (decisión del usuario, 28-nov: antes hacía falta el dato en todos; con la regla nueva, 198 grupos con batería y 75 con carga, frente a 190 y 73). Medida del umbral (informe): 0 % 2.379 grupos, 2 % 1.188, **3 % 1.038**, 5 % 864, sin salto brusco. El id del grupo juntado cambia: el JSON lleva `idsFusionados` (id viejo → id nuevo, 1.443 hoy) y `indexarVehiculos(vehiculos, { idsFusionados })` hace que una ficha guardada con un id viejo siga siendo de su grupo (manda el id vivo); la herramienta no escribe si una clave coincide con un id vivo, un valor no es un id vivo o hay ids repetidos (`comprobarIdsFusionados`). Los ids pueden volver a cambiar si al regenerar cambia el miembro principal o los extremos del grupo juntado: entonces la ficha guardada no se reconoce y sale la ficha vacía.
- **Nombres propios.** `datos/coches_propios.json` (a mano, manda sobre todo): cada entrada se pega a un grupo de la DGT por marca, `modeloDgt`, `kw` y `autonomiaKm`, y le pone modelo comercial, versión, batería, carga y tracción, con `fuente` y `fecha`. Hoy el C-HR+ (la DGT lo matricula como «C-HR»): **XEKM10** → «Electric 250 · 77 kWh · 4x2» (batería 72, carga 150, consumo de referencia 180) y **XEKM15** → «Electric 350 AWD-i · 77 kWh · 4x4» (batería 72, carga 150, consumo de referencia 211 = 180 × 157/134); nombres, WLTP y consumo del configurador de Toyota España (28-nov-2026), batería útil y carga de EV Database. **Acabados** (campo `acabados` de la entrada, con `acabadosFuente` y `acabadosFecha`; `tools/matriculaciones.mjs` lo pasa a la fila `acabados` del grupo): la lista de Toyota España (https://prensa.toyota.es/precios-toyota-c-hr-electric/: «250 Electric Batería 77 KWh - Advance» y «350 Electric AWD-i Batería 77 kWh - Spirit») y su página de acabados (https://www.toyota.es/world-of-toyota/articles-news-events/toyota-c-hr-active-y-advance: «sus dos acabados: Advance y Spirit», Advance 4x2 y Spirit AWD-i 4x4) dicen que cada motor sale con uno solo: Electric 250 → [«Advance»], Electric 350 AWD-i → [«Spirit»] (28-nov-2026). El resto de los coches no tiene acabados en la lista propia y la ficha no muestra el campo. El acabado no cambia el consumo y no entra en ningún cálculo.
- **Tracción.** La DGT no tiene campo de tracción (comprobado en el diseño de registro). Se muestra «4x4» (AWD, doble motor, xDrive, 4MATIC, quattro…) o «4x2» (delantera, trasera, sDrive, eDrive) cuando se sabe: primero lo que dice el texto del modelo de la DGT, luego la lista propia, luego el `variant` de Open EV Data (solo si todos los candidatos la dicen y coinciden); si no, **sin tracción: nunca se adivina**. Hoy 252 de 2.589 grupos (9,7 %: 4x4 137, 4x2 115).
- **Cruce con Open EV Data (batería y carga de los que no tienen nombre propio).** Misma marca (con alias), modelo aproximado (todas las palabras del más corto están en el más largo), año de Open EV Data no posterior al último de matriculación y consumo coherente: Open EV Data × 10 ÷ WLTP de la DGT entre 0,9 y 1,4 (banda medida, no ajustada). Una sola batería entre los candidatos (±0,5 kWh) rellena y se marca **aproximada**; si hay varias, o ninguna, queda `null` y el usuario la escribe. **La herramienta no estima la batería con autonomía × consumo** (la página sí sugiere una, abajo, y la marca como aproximada). Hoy: de 2.587 grupos sin nombre propio, 569 con una coincidencia, 1.466 ambiguos y 552 sin candidato; 571 grupos con batería y 200 con carga. Los `null` no se rellenan relajando el cruce.
- **Baterías que no cuadran (usuario, 11-dic-2026).** Regla de `js/coches.js`, compartida por la herramienta y la página: `COCIENTE_BATERIA = [0,98, 1,30]` y `bateriaCuadra(g, bateriaKwh)` → `true` / `false` / `null` (sin autonomía, consumo o batería): autonomía WLTP × consumo WLTP ÷ 1000 ÷ batería tiene que caer en ese rango. Va **por versión** (cada grupo con su `km` y su `wh`), nunca por modelo: no se copia ni se propaga una batería de una versión a otra del mismo modelo. `quitarBateriasQueNoCuadran` de `tools/matriculaciones.mjs` la aplica a los grupos **finales** (ya juntados; en un grupo con `kmMax` se usa `km`, la menor) y solo a los de `origen: "openev"`: los de nombre propio y los de `fuenteWltp` no se tocan. El que no cuadra pierde `bateriaKwh`, `cargaMaxKw` (venía de la misma fila equivocada de Open EV Data) y `origen`; el informe dice cuántos y cuáles (11-dic-2026: 45 grupos, 15.289 matriculaciones; con batería quedan 153 de 1.038; p. ej. Kia EV3 de 435 km y 150 Wh/km, que traía 78 kWh, mientras las de 595 y 575 km la conservan).
- **Batería sugerida.** Si un grupo no trae batería (Open EV Data ambigua o sin candidato, o quitada por la regla) pero sí autonomía y consumo WLTP, `datosDeGrupo` sugiere `Math.round(km × wh ÷ 1000 ÷ 1,20)` (`DIVISOR_BATERIA_SUGERIDA`; se divide por 1,20 a propósito: queda por debajo de la batería verdadera, el lado seguro) con el texto «Batería aproximada de esta versión, calculada con su autonomía y su consumo WLTP: compruébala.» y la carga sin dato («escríbela tú»). Es de esa versión: nunca la de otra.
- **Consumo de referencia sugerido.** `referenciaDeGrupo(g, P)` (`datosDeGrupo` la devuelve como `consumoRef`): sin consumo WLTP, `null` y el usuario lo escribe; Toyota, Lexus y Subaru, `round(consumoRefMotor(P) × wh ÷ 134)` (`CONSUMO_REF_WH_KM` = 134 Wh/km, DGT, C-HR+ Electric 250, 2026-09: el C-HR+ de 134 da 180 y el AWD de 157, 211; el WLTP del grupo Toyota queda bajo frente al uso real en autopista); el resto, `round(1,20 × wh)` (`FACTOR_REFERENCIA_WLTP`: el cociente con el C-HR+ sobrestimaba a los demás; Tesla Model 3 de 132 → 158, Kia EV3 de 153 → 184); acotado a 90-360. Sobre la lista real, por matriculaciones: ninguna referencia por debajo de 150 Wh/km salvo un 0,4 % y el 88,6 % entre 150 y 220. Se marca «(aproximado)», salvo el grupo C-HR+ de por defecto («contrastado con viajes reales»).
- **Versión que se ofrece.** La propia si existe («Electric 250 · 77 kWh · 4x2»); si no, la etiqueta técnica («4x4 · 250 kW · 510 km», sin tracción si no se sabe). Si dos del mismo modelo coinciden, se añade « · N Wh/km» y, si aún coinciden, « · N matric.». El año se elige de los años de matriculación del grupo.
- **Ficha, línea de origen y «Mi coche no está».** Al elegir una versión se rellenan batería, carga y consumo de referencia (siguen siendo editables) y `#coche-origen` dice de dónde sale la batería y la carga: «Datos propios revisados (2026-11-28): …», «Batería … aproximadas, de Open EV Data: compruébalas.», «Batería aproximada de esta versión, calculada con su autonomía y su consumo WLTP: compruébala.» o «… escríbela tú.»; el consumo tiene su propia línea (arriba). Con batería o carga sin dato, los campos quedan vacíos y «Guardar» exige batería y carga válidas. **«Mi coche no está»** (`#coche-no-esta`, `aria-expanded`) abre `#coche-falta`: «Tu coche no está en la lista. Mientras no se incluya, la calculadora no está disponible para él.» y el enlace «Proponer un coche que falta» (`correoCoche()`: `mailto:` a `CORREO_DESARROLLO`, asunto «Coche que falta», plantilla con marca, modelo, versión, año, autonomía WLTP y, si se sabe, batería, carga y consumo, y la línea «Solo se incluyen coches con al menos 250 km de autonomía WLTP.»; nada del viaje ni de la ficha). No hay modo manual ni se puede guardar un coche que no sea de un grupo del listado.
- **Carga del listado.** El listado se pide (`fetch`) al abrir la página y el formulario del viaje no aparece hasta que la ficha guardada se comprueba contra él (`grupoDeFicha`). **Si no carga, la app no se puede usar:** sale «No se pudo cargar la lista de coches. Recarga la página.» y no aparece el formulario (antes pasaba a modo manual).
- **Open EV Data** (`tools/coches.mjs` → `datos/coches.json`, licencia MIT, https://github.com/KilowattApp/open-ev-data) ya no se ofrece en la ficha: es solo la fuente del cruce. Atribución en el pie («Batería y carga aproximadas de los coches: Open EV Data …, MIT.»). `tools/coches.mjs` no cambia (se regenera a mano).

**CLI.** `--soc-vuelta N` (% de 0 a 100, solo con `--vuelta`): «Salgo de vuelta con N %» (ver § Veredicto). `--bateria N` (kWh), `--carga-max N` (kW), `--referencia N` (Wh/km, de 90 a 360: `factorConsumo` = N ÷ `consumoRefMotor(P)`) y, solo para el texto del resultado, la identidad: `--marca`, `--modelo` y `--version` (cada una de 1 a 40 caracteres; el nombre sale «Marca Modelo Versión» y, desde la CLI, sin año ni id; si falta la marca o el modelo, el del C-HR+, y sin `--version` no hay versión) o `--coche "nombre"` (texto libre, manda sobre las tres). Números y textos se validan como en la ficha (fuera de rango = error con el flag: `--marca: Marca: obligatoria.`); sin flags, el Toyota C-HR+ Electric 250 de 2026. `cocheDeArgumentos(a, P)` los lee; `--ayuda` los explica. La manera de antes sigue valiendo para los guiones viejos: `--factor N` (0,5 a 2) y `--ajuste N` (×0,75 … ×1,25, lista `AJUSTES`) multiplican el consumo del C-HR+ (`factorUsado`); con `--referencia` es un error mezclarlos.
