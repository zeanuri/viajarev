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
| `js/veredicto.js`               | escenarios (previsto y exigente), `falta` y `llega`          | T2-T3 |
| `js/desglose.js`                | «¿por qué gasta más que la referencia?»: el consumo central de un trayecto repartido en términos (llama a `simular` 6 veces más; la física no cambia) | desglose |
| `js/ruta.js`                    | Valhalla, límites, altitud, tramos, caché de ruta           | T4    |
| `js/meteo.js`                   | previsión, normales, meteo manual, hora de Madrid           | T5    |
| `js/lugares.js` · `js/mapa.js`  | Photon, Nominatim, favoritos, mapa con chincheta            | T6    |
| `js/coche.js` | la ficha «Mi coche»: lectura, validación, `aplicarCoche`, `escalarCurva` | Mi coche |
| `js/coches.js` · `tools/matriculaciones.mjs` · `datos/vehiculos_es.json` · `datos/vehiculos_es_informe.txt` · `datos/coches_propios.json` · `tools/coches.mjs` · `datos/coches.json` · `datos/coches_informe.txt` | elección de coche de la ficha: listado cerrado de eléctricos matriculados en España desde 2020 con al menos 250 km WLTP (DGT), nombres propios, cruce con Open EV Data | Mi coche |
| `js/carga.js` · `datos/cargadores.json` · `datos/curva_carga.json` | plan de paradas de carga (parte 2) y sus datos | parte 2 |
| `datos/tarjetas.json` · `tests/tarjetas.test.mjs` · `tests/tarjetas_motor.test.mjs` | catálogo de tarjetas y apps de carga (Plan 03): redes donde valen (`redes`, `excluye`), precios por red, por potencia y por hora, y su fuente y fecha (§ «Tarjetas de carga») | Plan 03 |
| `js/precios.js` · `datos/festivos.json` | precios por hora (forma, validación, precio en un instante) y festivos nacionales | parte 2 |
| `js/censo.js` · `tools/censo.mjs` · `datos/censo.json` · `datos/operadores.json` · `datos/censo_informe.txt` | censo oficial de puntos de recarga de toda España (parte 2) | parte 2 |
| `index.html` · `js/app.js` · `js/grafico.js` · `css/app.css` | la página                       | T7    |
| `js/navegacion.js` | «Abrir en Google Maps»: puntos del recorrido en su orden real, tramos de ≤ 3 paradas y URL (puro, sin DOM ni red) | Google Maps |
| `cli/calcular.mjs`              | línea de órdenes en Node                                    | T7    |
| `tests/*.test.mjs`              | pruebas de cada módulo, con su dueño                        | todas |
| `tests/grabadas/`               | respuestas reales grabadas de los servicios (sin red en las pruebas) | T4-T6 |
| `tests/casos/`                  | casos de paridad congelados desde el Python                 | T2    |
| `js/ajustes.js` · `tests/casos/plan02/` · `tools/grabar_plan02.mjs` · `tests/plan02_casos.test.mjs` | Plan 02 (§ «Plan 02», al final): ajustes en tres capas, y las grabaciones de aceptación con su servidor falso (sin red) | Plan 02 |
| `tests/planb.test.mjs` | el plan B de cada parada (§ «Plan B de cada parada»): Barcelona grabada, rectas sintéticas, textos y línea de órdenes | Plan B |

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
- Si `tr.v` existe → `tr.v` (manda sobre el %, la máxima y `despacioPct`; casos de paridad).
- Límite efectivo = `tr.vLimite ?? LIMITE_SIN_DATO[tr.clase]` (120 / 90 / 50).
- **urbana** → `max(15, min(límite efectivo, tr.vEstimada ?? límite efectivo))` (la velocidad típica de la calle con tope en el límite): **el % no la cambia**; si hay máxima, también la limita (`velocidadTramo(tr, maxima)`).
- **autopista y nacional** → `min(maxima, max(15, límite efectivo × relativa / 100))`: el suelo de 15 km/h va antes de la máxima, y la máxima no se supera aunque el límite lo permita.
- `despacioPct` (opcional, 0 por defecto): `velocidadElegida(tr, { ..., despacioPct })` multiplica la velocidad por `1 − despacioPct/100` en autopista y nacional, sin bajar de 30 km/h. Lo usaba la palanca «más despacio» del veredicto, retirada en el Plan 02; hoy ninguna pantalla lo activa (`desglose.js` lo fija a 0).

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

**Formulario:** campo «Velocidad» (`#velocidad-relativa`, %, valor 100) en la franja, sin botones de atajo; su ayuda (`#ayuda-velocidad`) dice «% del límite de cada vía: 100 = al límite». Con más de 100 sale el aviso `#aviso-velocidad`. Una sugerencia «solo este viaje» de velocidad (`solo.velocidadRelativa`) se ve escrita en el campo; teclear en él la quita. En «Más ajustes» queda el campo opcional «Velocidad máxima» (`#velocidad-maxima`, km/h, vacío; ayuda `#ayuda-velocidad-maxima`).
Con más de 100 % sale el aviso `#aviso-velocidad` (superas el límite legal; la calculadora solo estima el consumo, no lo recomienda). Los errores salen como en los demás campos numéricos («Velocidad relativa: pon un número entre 50 y 150.», «Velocidad máxima: pon un número entre 30 y 200.»).
El formulario guardado lleva `valores["velocidad-relativa"]` y `valores["velocidad-maxima"]` (texto; la máxima vacía es `""`) en lugar de `modo` y `crucero`; uno antiguo con `modo` y/o `crucero` se migra al leerlo (`leerGuardado`, con `velocidadDeModoLegado`);
si trae algún campo nuevo, mandan los nuevos.

**Texto** (`textoVelocidad` de `vista.js`, el mismo en la línea de órdenes): «Velocidad: 100 % del límite» y, con máxima, «Velocidad: 90 % del límite, máximo 110 km/h».

**Línea de órdenes:** `--velocidad N` (% del límite, de 50 a 150; por defecto 100) y `--maxima N` (km/h, de 30 a 200; por defecto sin tope). `--modo` y `--crucero` ya no existen: dan un error de una línea que nombra los flags nuevos
(`--crucero 110` equivale a `--velocidad 100 --maxima 110`).

La referencia del 100 % es siempre el **límite legal de cada tramo**. El **rango de tiempo** que se muestra («3 h 40 min – 4 h», límite frente a velocidades habituales de la vía; ver Motor, `tCondLentoH`) es **independiente** de esto: `tCondLentoH` sigue siendo el tiempo a `min(velocidad usada, tr.vEstimada)`, sea cual sea el % o la máxima.

Reparto por tipo de vía (28-nov): `repartoVia(tramos)` de `vista.js` suma los metros de cada `clase` y los escribe como
«312 km de autovía · 41 de carretera · 9 de ciudad» (`autopista` → autovía, `nacional` → carretera, `urbana` → ciudad; km redondeados a entero,
siempre en ese orden, sin las clases que redondean a 0). Sale en la tarjeta de cada trayecto (`textosResultado(r).reparto`; antes `textosTrayecto`, retirado) y en la línea de órdenes.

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
simularEscenarios({ tramos, P, velocidad: { relativa, maxima }, meteo, salidaMs, soc0, soc0Exigente = soc0, masaKg, factorConsumo = 1 })
→ { previsto: Resultado, exigente: Resultado }     // central y adverso de un trayecto SIN paradas
falta({ socMin, socFin }, minimo, margen) → number // lo que falta de batería a la salida para «llegar» (0 si llega)
llega(resultado, minimo, margen) → boolean
```
(La evaluación del viaje entero, con el plan de carga, la hace `evaluarViaje` de `calculo.js`; ver § Plan 02. El veredicto «sin_carga / recomendada / necesaria», el hueco, `salirCon` y las palancas «salir con 100 %» y «un 10 % más despacio» se retiraron en el Plan 02.)

**«Salgo de vuelta con N %» (decisión del usuario, 11-dic-2026).** Campo **opcional** del bloque «Vuelta» (`#soc-vuelta`, % sin valor por defecto) para quien, en el destino, carga por su cuenta (hotel, casa de un familiar). Dos modos:
- **Vacío** (el de siempre): la vuelta sale con lo que deja la ida (`socFin` de cada escenario en el veredicto; `ida.llegadaPct` en el plan) y, si no hay plan así, el plan propone la carga rápida en el destino (§ Carga en el destino). Con el campo vacío **todo** es idéntico a lo anterior (las pruebas lo comparan con `deepEqual`).
- **Con un valor N**: la vuelta sale con **N en los dos escenarios** (central y adverso: `socNodo[0] = N`) y en el plan (`soc0` de la vuelta = N, `salidaPct = N`). El plan **no ofrece la carga rápida en el destino** (no se pasa `cargaDestino`: ni candidatos `enDestino` ni `sinCargaDestino`, así que nunca sale «No hay cargadores rápidos a menos de 10 km del destino»); si N no basta para volver, rige el plan normal de la vuelta con paradas en ruta y, si tampoco hay, los mensajes de siempre. La vuelta **no depende de la ida**: se planifica aunque la ida no tenga plan (no sale «sin plan para la ida») y cambiar una parada de la ida no recalcula la vuelta. El 0 es un valor, no «vacío».
- **No se cuenta** la energía ni el coste de esa carga en el destino (la app no sabe su precio): ni en los totales del plan ni en ninguna cifra.
- **Entrada** (`normalizarEntrada` de `calculo.js`): `socVuelta` (`undefined`, `null` o `""` → `null`); con valor, los límites de «Batería al salir» (número de 0 a 100; «Salgo de vuelta con: pon un número entre 0 y 100.») y solo con ida y vuelta (con «Solo ida» un valor es un error; la página no lo envía y oculta el campo con el bloque). `viaje.entrada.socVuelta` es el número o `null`, y es de donde lo lee `planificarViaje`.
- **Textos** (`vista.js`; los comparten la página y la línea de órdenes): `textosTrayecto(t, { minimo, socVuelta })` (**retirado en el Plan 02**: hoy `textosResultado(r, efectivo)`). Con valor, la tarjeta de la **vuelta** dice «La vuelta sale con el N % que has indicado.» (`textoSalidaIndicada`, en `explicacion`, sustituye a «… que queda de la ida» y a «Esta vuelta cuenta con que cargues en el destino») y añade `nota` = «La energía y el coste de esa carga en el destino no se cuentan: la app no conoce su precio.» (`NOTA_CARGA_PROPIA`; **una sola vez**, en la tarjeta de la vuelta, para que salga aunque no haya panel de plan); lo que hay que subir es el campo: «Sal de X con al menos N % (súbelo en «Salgo de vuelta con»)» y «Con «Salgo de vuelta con» al 100 %, …». El aviso de `calculo.js` de una vuelta que sale antes de que acabe la ida acaba en «La vuelta se calcula igualmente con el N % que has indicado.» en lugar de «… con la batería que queda de la ida.». Vacío, ni `nota` ni ningún texto cambia.
- **Formulario guardado:** `valores["soc-vuelta"]` (texto, como los demás; `CAMPOS_VIAJE` de `formulario.js`); uno guardado antes de existir el campo se lee igual y el campo queda vacío.
- **Línea de órdenes:** `--soc-vuelta N` (0-100), solo con `--vuelta` (sin ella es un error; `socVueltaDeArgumentos`).

«Llegar» (decisión del usuario, 28-nov) = dos condiciones a la vez: al llegar `socFin ≥ minimo` (el del usuario; `MINIMO_DEFECTO` = 20 si lo deja vacío, usuario 16-dic-2026) y en
ningún punto, llegada incluida, `socMin ≥ margen` (10 % de serie; **`MARGEN_RUTA` se retiró en el Plan 02**: es `ajustes.margen`, 10 · 15 · 20 %). Así el mínimo del usuario solo cuenta al llegar y en el
camino basta el margen. La falta de un escenario es `max(0, minimo − socFin, margen − socMin)`: lo que hay que añadir a la salida.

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

**Dónde se calcula y dónde se escribe.** `calcularViaje` pone `trayecto.desglose` en cada trayecto (ida y vuelta; 6 simulaciones más cada uno, ~2 ms en la ruta Bilbao-Burgos). `textosTrayecto` (hoy `textosResultado`) añade dos campos, que comparten la página y la línea de órdenes (`textosDesglose(desglose)` de `vista.js`; `null` los dos si el trayecto no trae `desglose`):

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

> **Retirado (marcado el 17-dic-2026).** Esta sección conserva el texto de las decisiones del 28-nov y del 11-dic, pero ya no existen: `MARGEN_RUTA` (hoy `ajustes.margen`, § «El margen es un parámetro»), `PAGO_DEFECTO`, `PENALIZACION_PARADA_MIN`, `puntuacion(plan, nivel)` con niveles, `NIVELES_PARADAS`, `menosParadas` y `dondeCargas` (hoy la prioridad, las redes y las tarjetas: § «Plan 03»), `textosTrayecto` (hoy `textosResultado`), los selectores `#como-pagas`, `#potencia-min`, `#tomas-min` y `#menos-paradas` (hoy el bloque «Carga»: `#carga-potencia`, `#carga-tomas`, `#opciones-prioridad`) y la excepción de `carga.js:267-272` de la carga en el destino por debajo del 10 % (§ «Ida y vuelta»). Manda el Plan 02 y el Plan 03; las reglas de abajo que no se contradicen con ellos siguen vigentes.

Decisiones del usuario (28-nov-2026). Constantes en `contrato.js`: `RADIO_CARGADOR_KM = 3`, `RADIO_CARGA_DESTINO_KM = 10`, `FACTOR_DESVIO = 1.3`, `V_DESVIO_KMH = 40`,
`MIN_POR_PARADA = 10`, `MARGEN_EMPATE_MIN = 5`, `TOPE_CARGA = 80`, `EFICIENCIA_CARGA = 0.95`, `PAGOS` (con `directo` el primero; **`PAGO_DEFECTO` se retiró en el Plan 02**: el precio de siempre es el directo, fijo en `calculo.js`), `TOMAS_MIN = [1, 2, 4, 8]` y `TOMAS_MIN_DEFECTO = 2` (cargadores en el sitio), (`NIVELES_PARADAS`, `NIVEL_PARADAS_DEFECTO` y `PENALIZACION_NIVEL_MIN` se retiraron en el Plan 03) y, **desde el Plan 03** (usuario, 16-dic-2026, decisiones 10-14: § «Plan 03»), `PRIORIDADES = ["tiempo", "paradas"]` (por defecto `tiempo`), `MODOS_TARJETAS = ["flexible", "solo"]` (por defecto `flexible`), `PENALIZACION_TARJETA_MIN = 10`, `MAX_REDES_PREFERIDAS = 12`, `MAX_REDES_ANADIDAS = 5` y `SEPARADOR_REDES = " | "`; y, sin ser decisión del usuario,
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
no existe. **Elección** (la regla de «tiempo» es la de siempre; **el Plan 03 añade la prioridad «paradas», las redes y las tarjetas: § «Plan 03», que manda sobre lo que sigue de «Paradas», `menosParadas`, `PENALIZACION_PARADA_MIN` y `puntuacion(plan, nivel)`, ya retirados**) (decisión del usuario, 28-nov; sustituye a «menos paradas primero»):** gana el plan de **menor tiempo total** (conducir + desvíos + cargar +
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
- **`tools/matriculaciones.mjs`** (`node tools/matriculaciones.mjs`; `--cache <dir>` (por defecto, una carpeta `dgt-matriculaciones` en la caché local del usuario, fuera del repo), `--datos`, `--desde AAAA-MM` (2020-01), `--hasta`, `--sin-red`, `--refrescar`, `--tipos`, `--forzar`, `--ayuda`). Sin dependencias: baja cada mes a la caché (`.tmp` + renombrado, validando que es un zip), lee el zip con `zlib` (directorio central + `inflateRaw` por streaming; sin `tar`) y procesa línea a línea. **Filtro:** categoría eléctrica `BEV` (no basta `COD_PROPULSION=2`: incluye REEV), `COD_TIPO=40` (turismo), `IND_NUEVO_USADO=N`; potencias de 0 o menores de 15 kW se descartan y se cuentan. **Meses que la DGT no publica (404: 2022-05, 2025-10)** van al informe y no paran la corrida. **Grupo** = marca + modelo limpio + versión técnica (kW redondeado, autonomía WLTP a 5 km, consumo WLTP en Wh/km); las revisiones «(1A)», «(1B)» se juntan; mínimo **10 matriculaciones** desde 2020; **WLTP completa y corte de 250 km** (abajo); cada grupo lleva sus años de matriculación y sus unidades. Limpieza del modelo: quita la marca repetida, normaliza espacios y mayúsculas («MODEL Y» → «Model Y»; BZ4X, EV3, ID.4 tal cual). Se niega a escribir (sin `--forzar`) si salen menos de 300 grupos, se leyó menos del 90 % de los meses, una entrada propia no tiene grupo o hay ids repetidos. Escribe `vehiculos_es.json` (una fila por línea, menos de 300 KB) y `vehiculos_es_informe.txt`. **Se regenera a mano; no hay tarea mensual.** Tarda ~30 s con la caché llena (la primera vez, unos 0,8 GB de bajada). Ojo: la tarea mensual `CalculadoraConsumo-Censo` confirma el repo, así que puede incluir estos ficheros.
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

## Plan 02: obtener, evaluar y el resultado por trayecto

> **Estado (16-dic-2026): el Plan 02 está implementado** (motor, textos, pantalla y línea de órdenes), y la limpieza final de la fase 4 —retirar lo que ya nada usa— está hecha. Probado en `tests/plan02_*.test.mjs` y `tests/cli_plan02.test.mjs`: `obtenerViaje`, `necesitaRed`, `reintentarDatos`, `evaluarViaje`, `alternativasDeParada` (`calculo.js`), los ajustes en tres capas (`ajustes.js`), el margen 10/15/20 en `carga.js`, `veredicto.js` (`simularEscenarios`, `falta`/`llega` con margen), `desglose.js` (`escenario: "exigente"`), `meteo.js` (`sesion()`), `contrato.js` (`MARGENES`, `MARGEN_DEFECTO`, `CLAVE_AJUSTES`) y la línea de órdenes (`--margen`, `--exigente`, `imprimirResultado`). Las funciones de antes (`calcularViaje`, `normalizarEntrada`, `planificarViaje`, `cambiarParadaViaje`, `alternativasViaje`, el veredicto de `veredicto.js` con sus palancas, `textosTrayecto`, `textosPlan`, `MARGEN_RUTA`, `PAGO_DEFECTO`…) se han retirado. **Desviaciones decididas en la implementación:** (1) la decisión A sube la llegada de la ida tanto si la ida ya tiene paradas como si llega sin parar (`sin_parar` / `justo`): cuando la vuelta, saliendo con lo que deja la ida, no tiene plan, la ida se vuelve a planificar con la llegada mínima que la vuelta necesita (la ida hace entonces una parada, y solo se usa si da `con_paradas`); si no se puede, la vuelta queda `sin_plan` con `ida_no_alcanza`. (2) `planificar` ya no tiene la excepción antigua de la carga en el destino: sin `margen` explícito rige el margen por defecto (10) y, siempre, la regla estricta. (3) `cargarDatosCarga` da a las estaciones del censo sin operador reconocido el precio por defecto de `operadores.json` (0,65 €/kWh) en `precios.directo`, para que «Todos los cargadores» las incluya. (4) La búsqueda del mejor plan no se lanza si `hayCadena` dice que no existe ninguna (el diagnóstico sale igual); el tiempo de carga con el que se ELIGE entre planes sale de una tabla (milésimas de minuto de diferencia con `minutosCarga`; lo que se muestra y se cobra sigue saliendo de `minutosCarga`). (5) Una sugerencia combinada lleva además `cambios: [etiquetas]`. **Las cifras de esta sección salen de ejecutar el motor de hoy** sobre las grabaciones de `tests/casos/plan02/` (§ «Grabaciones y casos de aceptación»).

**Quién hace qué.** *Motor y textos* (fases 1-2): `calculo.js`, `carga.js`, `veredicto.js`, `desglose.js`, `meteo.js`, `contrato.js`, el nuevo `ajustes.js` y `vista.js`. *Pantalla* (fase 3): `app.js`, `index.html`, `app.css`, `grafico.js`, `mapa.js`, `formulario.js`. Lo único que cruzan es lo de esta sección: `obtenido`, `ajustes`, `Evaluacion`/`Resultado` y las funciones de texto de § «Textos». La pantalla no calcula nada (ni porcentajes ni estados ni «cuánto falta»): lo lee del `Resultado`; el motor no sabe del DOM.

### Piezas y qué pasa con lo que ya existe

| Módulo | Nuevo | Cambia | Se mantiene | Se retira |
|---|---|---|---|---|
| `calculo.js` | `obtenerViaje`, `necesitaRed`, `reintentarDatos`, `evaluarViaje`, `alternativasDeParada` | `normalizarEntrada` (se parte: lo que pide red y lo que no) | `ErrorCalculo`, `cargarDatosCarga` (misma forma) | `calcularViaje`, `normalizarEntrada`, `socVueltaDe`, `socVueltaFijo`, `planificarViaje`, `cambiarParadaViaje`, `alternativasViaje` (retirados) |
| `ajustes.js` (puro) | `ajustesEfectivos`, `validarAjustes`, `ajustesGuardadosDe`, `guardadoDeAjustes`, `redesEfectivas`, `aplicarSugerencia`, `fijarParada`, `soltarParada` | | | `ajustesGeneralesDe`, `pagoDeDonde`, `dondeDePago` (Plan 03) |
| `contrato.js` | `MARGENES`, `MARGEN_DEFECTO`, `CLAVE_AJUSTES`, y del Plan 03 `PRIORIDADES`, `MODOS_TARJETAS`… (§ «Plan 03») | `PAGO_DEFECTO` (retirado) | `PAGOS` (interno de `carga.js`), `ADVERSO` (= el «exigente») | `MARGEN_RUTA` (retirado: `MARGEN_DEFECTO`) |
| `veredicto.js` | `simularEscenarios` | `falta` y `llega` reciben el margen | `falta`, `llega` | `evaluarTrayecto`, `evaluarViaje` (el de veredicto.js, que no es el nuevo), palancas (`salirCon100`, `masDespacio`), `hueco`, `salirCon`, `veredicto` (`sin_carga` / `recomendada` / `necesaria`) |
| `carga.js` | `margen`, `fijadas` y `objetivoLlegada` en `planificar`; `antesPct` / `despuesPct` y `frontera` en el plan; `indexarCercanos` | `preparar`, `arista` (sin la excepción del destino) | `planificar`, `cambiarParada`, `alternativas`, `puntuacion`, `cercanos`, `candidatos`, `socNodos`, `minutosCarga` | la excepción de `carga.js:267-272` |
| `meteo.js` | `meteo.sesion()` | | `obtenerMeteo`, `meteoManual`, `instanteMadrid`, `partesMadrid`, `meteo.en` y `meteo.avisos` (los usan las pruebas de `meteo.js` y la meteo a mano de `motor.js`; el cálculo nuevo solo usa `sesion()` y `avisosBase`) | |
| `desglose.js` | | `desgloseConsumo` recibe `escenario` | | |
| `vista.js` | `textosResultado`, `notasDelResultado` | `tablaDetalle`, `descripcionGrafico`, `definicionVeredicto` (reciben los `Resultado`s y el margen y escenario elegidos) | `textoParada`, `textoTotales`, `textoAlternativa`, `textosDesglose`, `PAGOS_TEXTO` (solo para el correo del cargador), formateadores | `textosTrayecto`, `textosPlan`, `mensajeSinPlan`, `causaFallo`, `frasePalanca`, `ETIQUETAS`, `etiquetaVeredicto`, `distanciaTiempo`, `notaTiempo`, `pctFalta`, `NOTA_PLAN`, `usaCenso`, `AYUDA_PARADAS` (retirados; las ramas de antes de `tablaDetalle`, `descripcionGrafico` y `definicionVeredicto` también) |

**Retirada ordenada (hecha).** Las fases 1 y 2 añadieron lo nuevo sin romper lo viejo; la pantalla nueva y la línea de órdenes solo importan lo nuevo. Lo de la columna «Se retira» se borró, con las pruebas que solo lo ejercitaban, en el paso de limpieza de la fase 4 (después, `node tools/version.mjs`). `graficoSvg` es ahora el gráfico del plan (antes `graficoPlan`); en `formulario.js` solo queda `CAMPOS_VIAJE` (la lista de antes, con las cuatro preferencias de carga, la leen las pruebas de migración con `leerGuardado`). Se conservan las claves `calcConsumo:*` del almacenamiento y la migración de lo guardado antes. Siguen en `carga.js` el parámetro `preferir` y en `motor.js` la física y la conversión de los modos de velocidad de antes (`velocidadDeModoLegado`).

### Los ajustes: tres capas

```js
ajustes = {
  general: {                    // Configuración general: vale para todos los viajes y se guarda
    coche: { P, factorConsumo, cargaMaxKw, consumoRef?, nombre? },   // lo de «Mi coche»: P = aplicarCoche(P, ficha), factorConsumo = factorDeCoche(ficha, P)
    margen: 10,                 // 10 | 15 | 20 (MARGENES); 10 por defecto
    redesPreferidas: [],        // Plan 03: nombres de red (≤ MAX_REDES_PREFERIDAS = 12); [] = todas las redes
    tarjetas: [],               // Plan 03: ids de tarjeta (de datos/tarjetas.json) que tiene el usuario; [] = ninguna
  },
  viaje: {                      // Valores del viaje: franja a la vista y «Más ajustes»; se guardan con el formulario
    soc0: 95, salidaMs, vueltaMs,                  // batería al salir; instantes de salida y de vuelta (fecha y hora de Madrid, ya como instantes). En «Calcular» valen lo mismo que `entrada.salidaMs` y `vueltaMs`; después, la franja cambia solo estos
    velocidadRelativa: 100, velocidadMaxima: null, // como hasta ahora
    minimo: 0,                  // «llegar con al menos»; el efectivo es max(minimo, margen)
    socVuelta: null,            // «salgo de vuelta con N %» (0-100) o null
    ocupantes: 0, equipajeKg: 50,
    // Plan 03: la carga se elige POR VIAJE (antes eran valores generales)
    potenciaMin: 50,            // uno de POTENCIAS_MIN
    tomasMin: 2,                // uno de TOMAS_MIN
    prioridad: "tiempo",        // "tiempo" | "paradas" (PRIORIDADES)
    redesAnadidas: [],          // ≤ MAX_REDES_ANADIDAS = 5: redes que se suman solo en este viaje
    redesQuitadas: [],          // redes preferidas que se quitan solo en este viaje
    modoTarjetas: "flexible",   // "flexible" | "solo" (MODOS_TARJETAS)
  },
  soloEsteViaje: {},            // Cambios que valen hasta el próximo «Calcular»; ver las claves permitidas abajo
}
```

**Precedencia** (la más específica gana): `soloEsteViaje` > `viaje` > `general`. `soloEsteViaje` solo admite estas claves (`CLAVES_SOLO_ESTE_VIAJE` = las de carga del viaje + `margen`, `minimo`, `velocidadRelativa`, `velocidadMaxima`, `exigente` y `fijadas`; otra es un error de `validarAjustes`): `potenciaMin`, `tomasMin`, `prioridad`, `redesAnadidas`, `redesQuitadas`, `modoTarjetas` (`CLAVES_CARGA_VIAJE`), `margen`, `minimo`, `velocidadRelativa`, `velocidadMaxima`, `exigente` (booleano; `false` si no está) y `fijadas` (`{ ida: [id], vuelta: [id] }`, § «Paradas a mano»). Las claves generales son `CLAVES_GENERALES = ["margen", "redesPreferidas", "tarjetas"]`. **`soloEsteViaje` se vacía en cada «Calcular»** (una obtención nueva; también `exigente` vuelve a `false` y `fijadas` se vacía), y **nunca** se escribe en `general` ni se guarda. Un atajo de la franja o un botón de «sin plan» solo escriben ahí. Cambiar `general` (coche, margen, redes preferidas, tarjetas) no vacía nada y recalcula el viaje en pantalla sin red.

`ajustesEfectivos(ajustes)` → objeto plano con todo resuelto (`P`, `factorConsumo`, `cargaMaxKw`, `margen`, `redesPreferidas`, `tarjetas`, `potenciaMin`, `tomasMin`, `redesAnadidas`, `redesQuitadas`, `redes` = `redesEfectivas(redesPreferidas, redesAnadidas, redesQuitadas)` (el conjunto S del Plan 03; `[]` = todas), `prioridad`, `modoTarjetas`, `soc0`, `salidaMs`, `vueltaMs`, `velocidadRelativa`, `velocidadMaxima`, `minimo`, `llegadaMinPct` = `max(minimo, margen)`, `socVuelta`, `ocupantes`, `equipajeKg`, `exigente`, `fijadas: { ida: [], vuelta: [] }`) y `origenes` (de qué capa viene cada clave, incluida `redes`: `"general" | "viaje" | "soloEsteViaje"`), para que la franja diga «Más ajustes · Solo este viaje: Todas las redes». **Ya no hay `dondeCargas`, `pago` ni `menosParadas`**: «pago» es un detalle interno de `carga.js` (`calculo.js` pasa siempre `directo` como precio de respaldo). Es una función pura; `evaluarViaje` la usa y devuelve el resultado en `Evaluacion.ajustes`. `validarAjustes(ajustes, { ahoraMs })` lanza `ErrorCalculo` (servicio `"entrada"`, mensaje en castellano) con los mismos rangos de hoy (batería 0-100, velocidad relativa 50-150, máxima 30-200, ocupantes 0-8, equipaje 0-1.000, `socVuelta` 0-100 y «solo con ida y vuelta») y los nuevos: margen no es 10 | 15 | 20, `potenciaMin` / `tomasMin` / `prioridad` / `modoTarjetas` fuera de lista, `redesPreferidas`, `redesAnadidas`, `redesQuitadas` o `tarjetas` que no son listas de textos, más de 12 preferidas o más de 5 añadidas («como mucho 5»), clave de `soloEsteViaje` no permitida, `salidaMs` / `vueltaMs` que no son instantes finitos, hora que ya pasó (solo si el trayecto usa previsión o normales, como hoy; `evaluarViaje` la mide contra `obtenido.ahoraMs`, nunca contra el reloj del ordenador: la pantalla comprueba el suyo al editar) y vuelta no posterior a la salida.

**Redes** (decisión 10-11). El conjunto efectivo es **S = (`redesPreferidas` − `redesQuitadas`) ∪ `redesAnadidas`**; vacío = todas. La red de una estación es cada parte de `operador` partido por `" | "` (`redesDeCargador(c)` de `carga.js`; «Iberdrola | bp pulse» es de las dos); la estación vale si alguna de sus redes está en S (`enRedes(c, redes)`). El filtro se aplica a candidatos, a la carga en el destino, a las alternativas y a las paradas a mano. `redesDeDatos(datosCarga)` (`calculo.js`) → `[{ nombre, sitios }]` ordenado por `sitios` descendente (lista revisada + censo; una estación de dos redes suma en las dos): lo que usa el buscador de redes de la pantalla (las 12 primeras como botones). Con los datos de hoy salen unas 90 redes; Iberdrola y Repsol son las mayores.

**Almacenamiento (se conservan las claves `calcConsumo:*`; cambiarles el nombre borraría lo guardado de cada usuario, ver `CLAUDE.md`).**
- `calcConsumo:formulario:v1` (existe): sigue guardando origen, destino, «por», ida / ida y vuelta y `valores` (`bateria`, `soc-vuelta`, `velocidad-relativa`, `velocidad-maxima`, `ocupantes`, `equipaje`, `minimo`, `salida-fecha`, `salida-hora`, `vuelta-fecha`, `vuelta-hora`). `CAMPOS_VIAJE` (`formulario.js`) no trae `pago`, `potencia-min`, `tomas-min` ni `menos-paradas`; `ajustesGuardadosDe` los lee todavía del formulario crudo (una sola vez, para migrar). **No** se guardan `exigente`, `fijadas` ni nada de `soloEsteViaje`.
- `calcConsumo:coche:v1`, `calcConsumo:cocheSinIndicar:v1`, `calcConsumo:favoritos:v1`, `calcConsumo:ruta:*` y `calcConsumo:altitud:v1`: no cambian.
- **`CLAVE_AJUSTES` = `calcConsumo:ajustes:v1`**, ahora en su **versión 2**: `{ v: 2, margen, redesPreferidas, tarjetas, carga: { potenciaMin, tomasMin, prioridad, redesAnadidas, redesQuitadas, modoTarjetas } }` (`guardadoDeAjustes(general, carga)`). La clave `carga` son los valores de carga del viaje: se guardan como los de partida del viaje siguiente, no hay «Calcular» que los vacíe. `preguntaPago` ya no existe (la pregunta única de la decisión B se retiró: nada que preguntar si el pago ya no es un ajuste).

**Migración (decisión 10; pura).** `ajustesGuardadosDe(guardadoAjustes, guardadoFormulario)` → `{ general, carga, escribir, guardado }`:
1. Si `calcConsumo:ajustes:v1` existe y es de la versión 2 y vale, se usa tal cual (`escribir: false`).
2. Si es de la **versión 1** (`{ v: 1, margen, dondeCargas, potenciaMin, tomasMin, menosParadas, preguntaPago }`), se convierte (`escribir: true`): `margen`, `potenciaMin` y `tomasMin` se conservan (los dos últimos pasan al viaje); `menosParadas` → `prioridad` (`rapido` y `equilibrado` → `tiempo`; `minimas` → `paradas`: con «paradas» siempre la que antes se llamaba «las menos posibles»); `dondeCargas` y `preguntaPago` se descartan salvo lo de abajo.
3. Si no hay nada v1 ni v2, se construye de lo que haya en `valores` del formulario guardado, solo si vale: `potencia-min` y `tomas-min` → `potenciaMin`, `tomasMin`; `menos-paradas` → `prioridad` como arriba; `pago` → redes:

| `pago` (formulario) o `dondeCargas` (v1) | Resultado |
|---|---|
| `directo`, `toyota_go`, `toyota_active`, `toyota_activeplus` | todas las redes (`redesAnadidas: []`): esas tarjetas Toyota valían en casi todas y ya no son un ajuste |
| `tesla_app` / `tesla` | `redesAnadidas: ["Tesla"]` (solo en el viaje de partida; `redesPreferidas` queda vacío) |
| `zunder_app` / `zunder` | `redesAnadidas: ["Zunder"]` |
| ausente o desconocido | todas las redes |

4. Primera visita (nada guardado): todas las redes, sin tarjetas, 10 %, 50 kW, 2 cargadores, «tiempo», «flexible».
Un valor corrupto o fuera de lista se descarta campo a campo (los demás se aprovechan). Las claves de lo guardado en `calcConsumo:ajustes:v1` se escriben otra vez, ya en v2, la primera vez que se lee de las viejas (`escribir: true`).

### `obtenerViaje(entrada, deps)`: lo que pide red

```js
async obtenerViaje(entrada, deps) → obtenido
entrada = { origen, destino, por: [], idaYVuelta, salidaMs, vueltaMs | null, meteoManual: { T, v, d, p } | null }   // origen, destino y por: { lat, lon, nombre }, como hoy
deps    = { fetch, cache, ahoraMs, esperar, esperarMeteo, alProgreso, leerJson, previo?, secuencia?, obtenerTrayecto?, obtenerMeteo? }
```

- Valida la entrada (lo que hoy hace `normalizarEntrada` y no depende del coche ni de los ajustes: puntos, «por» ≤ 2, fechas, hora pasada salvo meteo manual). Lanza `ErrorCalculo` con `servicio` `"entrada" | "valhalla" | "altitud" | "meteo"`, como hoy; **un fallo de ruta o de meteo no devuelve un `obtenido` a medias** (la pantalla ofrece «Reintentar» y, si falla la meteo, «Calcular con 10 °C sin viento», como hoy).
- Pide, **una detrás de otra** como hoy (Valhalla público: 1 petición por segundo): ruta de ida → meteo de la ida → ruta de la vuelta → meteo de la vuelta. **Los datos de carga** (`leerJson` → `cargarDatosCarga`) se piden **a la vez que la primera ruta** y no después de la última meteo; **se espera a que acaben, pero su fallo no se propaga** (ver más abajo).
- No necesita el coche (`P`) ni ningún ajuste: la masa, el consumo y todo lo demás es de `evaluarViaje`.

```js
obtenido = {                    // INMUTABLE: ninguna función lo modifica; evaluarViaje es pura sobre él
  secuencia,                    // la de deps.secuencia, tal cual (o null)
  ahoraMs,                      // el instante de esta obtención: de él cuelga el umbral de 15 días y la ventana de la previsión
  entrada,                      // la entrada normalizada
  trayectos: [{                 // 1 o 2: ida y, si hay, vuelta
    id: "ida" | "vuelta", de, a, por,
    clave,                      // `claveRuta` del trayecto (origen>por…>destino, coordenadas redondeadas como para el servicio)
    ruta: { tramos, km, puntos, sinLimiteKm, avisos },     // de obtenerTrayecto, tal cual
    meteo,                      // reutilizable (abajo)
    fuente: "prevision" | "normal" | "manual", orientativo,
    salidaMs,                   // la salida con la que se obtuvo la meteo (en normales, de ella sale el día de las ventanas)
  }],
  datosCarga: { cargadores, curva, censo, festivos, sinCenso? } | null,   // forma de `cargarDatosCarga`
  errorDatos: ErrorCalculo | null,   // si faltan cargadores.json o curva_carga.json (servicio "datos")
}
```

**La meteo guardada se reutiliza sin acumular avisos.** Hoy `meteo.en()` va añadiendo avisos al propio objeto (`meteo.js:224-233`), así que una segunda simulación los heredaría. Desde el Plan 02 la meteo guardada es **inmutable** y se consulta por sesiones:

```js
meteo.fuente, meteo.orientativo        // como hoy
meteo.avisosBase: string[]             // los que ya trae al nacer (en normales: «Más de 15 días: media de los últimos 10 años, orientativa»); nunca crece
meteo.sesion() → { en(kmMitad, instanteMs) → { T, v, d, p }, avisos: string[] }   // `avisos` = avisosBase + los que emite ESTA sesión («hora fuera de la previsión», «datos vacíos»)
```

`evaluarViaje` abre **una sesión por trayecto y por evaluación** y lee `avisos` después de simular; así pasar de una hora con aviso a otra normal no deja el aviso, y dos evaluaciones iguales dan resultados `deepEqual`. `meteoManual` produce una meteo con la misma interfaz (`avisosBase: []`). Lo que `meteo.js` ya expone (`en`, `avisos`) sigue ahí hasta la limpieza, para el código viejo.

**Cuándo hay que volver a pedir (una sola función pura, la usa la pantalla y la usan las pruebas):**

```js
necesitaRed(obtenido, { entrada, salidaMs, vueltaMs }) → { hay, ida: Motivo | null, vuelta: Motivo | null }   // pura: sin Date.now(); el reloj es `obtenido.ahoraMs`
Motivo = { motivo: "origen" | "destino" | "por" | "trayecto_nuevo" | "meteo_manual" | "dia" | "umbral", red: ["ruta"?, "meteo"?] }
```

`entrada` (opcional) trae lo que cambió del formulario (origen, destino, por, idaYVuelta, meteoManual); `salidaMs` y `vueltaMs` son los instantes que el usuario quiere ahora (los de `ajustes.viaje`). **El único reloj es `obtenido.ahoraMs`** (el de la obtención, el mismo con el que `obtenerMeteo` eligió fuente y bajó la serie): la función no mira la hora del ordenador, así que da lo mismo hoy que en una prueba con el reloj fijo. Reglas, por trayecto:
- **Ruta** (y con ella la meteo, porque sus puntos salen de la ruta): cambia la `clave` (origen, destino o «por»: «por» solo mueve la ida) o el trayecto no existía (pasar de «solo ida» a «ida y vuelta» pide solo la vuelta: `trayecto_nuevo`).
- **Meteo**: la fuente que toca ahora = `previsión` si `salidaMs ≤ obtenido.ahoraMs + 15 días` y `normal` si no (`DIAS_PREVISION`; **el mismo criterio que `obtenerMeteo`**, medido con el reloj de la obtención, no con el de ahora). Se vuelve a pedir si (1) esa fuente no es la guardada (`umbral`: cruzar los 15 días en cualquiera de los dos sentidos); (2) la fuente es `normal` y cambia el **día de Madrid** de la salida (`dia`: las normales se bajan en ventanas de 3 días desde el día de salida, `meteo.js:308-316`); (3) se pasa de meteo manual a no manual (`meteo_manual`, con red) o al revés (`meteo_manual`, `red: []`: se construye al momento).
- **No piden red**: batería, hora (con previsión: cualquiera dentro de la serie; con normales: la hora **del mismo día**), velocidades, mínimo, exigente, margen, coche, preferencias, ocupantes, equipaje, paradas a mano. Una hora que ya pasó es un error de entrada de `validarAjustes`, no una petición.

`obtenerViaje(entrada, { previo })` **reaprovecha** de `previo.trayectos` la ruta de cada trayecto cuya `clave` no cambió y la meteo cuyo `necesitaRed` dé `null`; un «Calcular» del botón **no** pasa `previo` (previsión fresca). Con `previo`, `secuencia`, `ahoraMs` y `datosCarga` son los nuevos. El orden de las peticiones es el de siempre y solo se piden los trayectos que lo necesitan.

**Los datos de carga son un argumento aparte de la evaluación** para poder pedirlos solos. `reintentarDatos(obtenido, leerJson) → obtenido'` (async) vuelve a leer los datos (`cargarDatosCarga`), conserva por referencia `ruta` y `meteo` de cada trayecto (**0 peticiones de ruta, altitud, meteo**) y devuelve un `obtenido` nuevo con `datosCarga` / `errorDatos` / `sinCenso` actualizados; la pantalla recalcula con él. Si solo falta el censo, `datosCarga.sinCenso === true` y el resultado sale marcado `parcial` (abajo); si faltan `cargadores.json` o `curva_carga.json`, `datosCarga` es `null` y `errorDatos` lleva el error.

### `evaluarViaje(obtenido, ajustes, datosCarga, opciones)`: sin red

```js
evaluarViaje(obtenido, ajustes, datosCarga = obtenido.datosCarga, { secuencia } = {}) → Evaluacion   // síncrona, sin red, sin reloj, sin estado: mismas entradas, mismo resultado (deepEqual)

Evaluacion = {
  secuencia,                    // la de las opciones, tal cual: para pintar solo la última edición
  ajustes,                      // ajustesEfectivos(...) de esta evaluación
  parcial: boolean,             // datosCarga.sinCenso: el plan se hizo con la lista revisada sola (texto AVISO_SIN_CENSO)
  trayectos: [Resultado],       // ida y, si hay, vuelta
  avisos: string[],             // del viaje entero (p. ej. «La vuelta sale a las 12:00, antes de que termine la ida…»; con la llegada del PLAN de la ida, no la del trayecto sin paradas)
}
```
Lanza `ErrorCalculo` (servicio `"entrada"`) solo por ajustes inválidos o masa por encima de la máxima («Quita equipaje u ocupantes»; desde el 17-dic-2026 la comprueba `validarAjustes` con `mensajeMasa`, y la pantalla la llama antes de pedir la ruta, así que un peso excesivo ya no deja el resultado en blanco); **que no haya plan no lanza nada: es un estado**. `datosCarga` se pasa como argumento (y no se lee de `obtenido` dentro) para poder sustituirlo (`reintentarDatos`, pruebas) sin tocar `obtenido`.

#### `Resultado`: el único objeto que consumen tarjeta, mapa, gráfico, tabla y línea de órdenes

```js
Resultado = {
  id: "ida" | "vuelta", de, a, por, km, salidaMs,
  escenario: "previsto" | "exigente",          // con el que se ha planificado: ajustes.exigente ? "exigente" : "previsto"
  estado: "sin_parar" | "justo" | "con_paradas" | "sin_plan" | "fallo_datos",
  carga: "ninguna" | "recomendada" | "necesaria",
  margen, llegadaMinPct,                        // los efectivos (llegadaMinPct = max(minimo, margen))
  meteo: { fuente, orientativo, manual: { T, v, d, p } | null },
  parcial: boolean,                             // este trayecto se planificó sin el censo
  sinParar: { previsto: SinParar, exigente: SinParar },   // el trayecto SIN paradas en cada escenario, siempre, sea cual sea el estado
  bateria: { salidaPct, minPct, kmMin, finalPct },        // con las paradas del plan (o sin paradas si no las hay)
  paradas: [Parada],                            // [] salvo en `con_paradas`
  tiempos: { conducirMin, conducirLentoMin, cargarMin, desvioMin, gestionMin, totalMin, salidaMs, llegadaMs },
  coste: { euros, aproximado },                 // aproximado: alguna parada lleva precioAprox
  energia: { consumidaKwh, cargadaKwh, facturadaKwh },
  serie: Serie,                                 // para el gráfico
  avisos: string[],                             // ruta + meteo de ESTA evaluación (frescos) + los del motor (p. ej. paradas a mano soltadas)
  fijadas: { vigentes: [id], descartadas: [{ id, nombre, motivo, sustituidaPor? }] },
  objetivoLlegadaPct: number | null,            // solo en la ida: a cuánto ha subido su llegada para que la vuelta pueda cargar en el destino (decisión A); null si no ha subido
  topeUsado: 80 | 100 | null,
  diagnostico: Diagnostico | null,              // solo en `sin_plan`
  error: { servicio: "datos", mensaje } | null, // solo en `fallo_datos`
  sim: { previsto, exigente },                  // `simular` de cada escenario sin paradas (de ahí salen la tabla de detalle y `tCondLentoH`, `kwh100`, `subidaM`…)
  desglose,                                     // `desgloseConsumo` del escenario activo (con su dT y su viento)
  otraPrioridad: OtraPrioridad | null,          // Plan 03: la otra opción de prioridad, si da un plan con otro número de paradas (abajo)
  resumenTarjetas: { conTarjeta, sinTarjeta, ahorroEuros } | null,   // Plan 03: solo si el usuario tiene alguna tarjeta del catálogo y el trayecto tiene paradas
}
OtraPrioridad = { prioridad: "tiempo" | "paradas", paradas, minutosTotal, difMinutos, difParadas, ajustes: { prioridad } }   // difMinutos y difParadas = la otra opción MENOS ésta (con «tiempo» y 3 paradas: { prioridad: "paradas", paradas: 2, difParadas: -1, difMinutos: +8,6 })
SinParar = { llega: boolean, minPct, kmMin, finalPct }   // llega = finalPct ≥ llegadaMinPct y minPct ≥ margen (con la tolerancia de hoy, 1e-9); los porcentajes pueden ser < 0 si no llega
```

**Escenarios.** `previsto` = la meteo tal cual; `exigente` = `ADVERSO` (5 °C menos y 10 km/h más de viento de cara, **también sobre el tiempo manual de 10 °C**). El interruptor es `ajustes.soloEsteViaje.exigente`. Por dentro `simular` sigue llamando `central` / `adverso`; en `Resultado`, pantalla y textos solo existen `previsto` / `exigente`. `simularEscenarios({ tramos, P, velocidad, meteo, salidaMs, soc0, masaKg, factorConsumo })` de `veredicto.js` devuelve `{ previsto, exigente }` (dos simulaciones; ninguna más: sin palancas ni «sal con N %»).

**Estado** (de `e` = el escenario activo; `llega(e)` = `sinParar[e].llega`; `llega` y el plan usan **la misma regla**, así que `sin_parar` / `justo` ⇔ el plan tiene 0 paradas):

| Estado | Cuándo | `carga` |
|---|---|---|
| `sin_parar` | `llega(e)` y (`e` es `exigente` o `llega(exigente)`) | `ninguna` |
| `justo` | `e` es `previsto`, `llega(previsto)` y **no** `llega(exigente)` | `ninguna` |
| `con_paradas` | no `llega(e)` y hay plan con ≥ 1 parada | `necesaria`; con `e = exigente` y `llega(previsto)`: `recomendada` |
| `sin_plan` | no `llega(e)` y se intentó el plan y no existe | `necesaria` |
| `fallo_datos` | no `llega(e)` y `datosCarga` es `null` (no se puede ni intentar el plan) | `necesaria` |

Con `llega(e)` los datos de carga no hacen falta: un trayecto que se hace sin parar sale `sin_parar` / `justo` aunque falle la descarga de cargadores. Las dos cifras que dicen «Llegas sin parar, con 16 %» y «con tiempo exigente te quedarías corto» (o «con 10 %») son `sinParar.previsto.finalPct` y `sinParar.exigente`; el botón «Ver plan con tiempo exigente» escribe `{ exigente: true }` en `soloEsteViaje`. La etiqueta «CARGA RECOMENDADA · 1 parada (tiempo exigente)» sale de `carga: "recomendada"`.

**`bateria`.** `con_paradas`: `salidaPct` = lo que sale; `finalPct` = `plan.llegadaPct`; `minPct` = el mínimo de **toda la serie con paradas** (puntos de ruta, llegada a cada cargador `llegaPct` —ya con la mitad del desvío de ida— y llegada) y `kmMin` su km. `sin_parar` / `justo`: los del `sim` del escenario activo. `sin_plan` / `fallo_datos`: los del `sim` activo sin paradas (el gráfico los dibuja cruzando el margen; **pueden ser negativos**, y ningún texto los imprime). **Ningún `*Pct` de un `Resultado` pasa de 100** (invariante que prueban las pruebas de aceptación 1 y 2); lo que hoy sale como «te faltaría 133 %» ya no existe.

**`tiempos`** (minutos y milisegundos **sin redondear**; solo `vista.js` redondea): `conducirMin` = `sim.tCondH × 60` del escenario activo, `conducirLentoMin` el de `tCondLentoH`; `cargarMin`, `desvioMin`, `gestionMin` (10 por parada), `totalMin` y `llegadaMs` = los del plan (`plan.llegadaMs − plan.salidaMs = totalMin`, ver § Reloj del plan); sin paradas, `totalMin = conducirMin` y `llegadaMs = sim.llegadaMs`; con `sin_plan` / `fallo_datos`, `llegadaMs` es `null`. Los parciales que se leen («cargando 39 min») no tienen que sumar el total que se lee al minuto.

#### `Parada` (la de `carga.js`, más lo nuevo)

```js
{ id,                 // el de siempre: "<id del cargador>" o "destino:<id>" (carga en el destino, primera de la vuelta). Las paradas a mano se identifican por este id
  enDestino, cargador /* el objeto de datos: nombre, operador, potenciaKw, tomasCc, sinRevisar… */, nodo /* índice del nodo de la ruta */, km /* de la ruta */, desvioKm /* de ida y vuelta, 2 × 1,3 × distancia */, distanciaKm,
  llegaPct /* en el cargador, ya con la mitad del desvío de ida */, salePct /* al salir del cargador, antes de la media vuelta de regreso */, sobre80,
  antesPct, despuesPct,   // NUEVOS: el % por la RUTA justo antes de desviarse y justo después de volver a ella (abajo)
  kwhBateria, kwhFacturados, minutosCarga, minutosDesvio, euros,
  precio, precioFranja, precioRango, precioAprox, precioVariable,
  llegadaMs, salidaMs,    // llegada al cargador y salida de él; null sin reloj
  manual: boolean,        // NUEVO: está en `fijadas.vigentes` (la pidió el usuario); false = la propuso la app
  // Plan 03: con qué se paga
  conTarjeta: boolean,    // hay una tarjeta del usuario que vale en esta estación (y se usa su precio)
  precioSinTarjeta,       // el precio de siempre de esa estación (el directo) para comparar; null si no hay
  pago: { tarjeta: id | null, nombre: string | null, precioKwh: número | null, aprox: boolean, precioDeTarjeta: boolean },   // `precio` y `precioAprox` de la parada son `pago.precioKwh` y `pago.aprox`; `precioDeTarjeta` false con una tarjeta que vale pero no publica precio (Electromaps…): `precioKwh` es el directo del operador, aproximado, y la pantalla lo dice («con Electromaps · sin precio de tarjeta: pago directo ≈ 0,61 €/kWh») y mantiene la nota «Pago directo: precio aproximado»
  // Plan B (§ «Plan B»): a dónde ir si este cargador falla al llegar. Ausente en la carga en el destino (`enDestino`) y en los Resultados que no llevan plan
  planB: { id, cargador, km /* de la ruta */, distanciaKm /* km de ruta desde ESTA parada; negativo = atrás */, alcanceKm /* |distanciaKm| + desvioKm / 2: lo que se dice en pantalla */, desvioKm /* de ida y vuelta, como en la parada */, llegaPct /* en ese cargador */ } | null,   // null = ninguno al alcance
  planBFiltros: ["potencia" | "tomas" | "redes" | "tarjetas"],   // solo con planB null y solo si hay alguno: los requisitos del viaje que, quitados, dejan un plan B (§ «Plan B»)
}
```
Todas las demás reglas de la parada (10 min de gestión, cargadores a ≤ 3 km de la ruta, ≤ 10 km en el destino, desvío como recorrido de ida y vuelta, «lo justo» en cada parada, precio de la hora real de llegada) **no cambian** (§ Carga). Con `mitadPct = (desvioKm / 2) × (energía consumida / km del escenario) ÷ batería útil × 100`: `antesPct = llegaPct + mitadPct` y `despuesPct = salePct − mitadPct`; en la carga en el destino (`km` 0, nada recorrido antes), `antesPct = salidaPct`.

#### `Serie` (lo que dibuja el gráfico: una curva por tramo entre paradas, con saltos verticales)

```js
serie = {
  escenario,
  tramos: [{ desdeKm, hastaKm, kmNodo: number[], socNodo: number[] }],   // conduciendo por la ruta: una entrada por tramo entre paradas (1 sin paradas; n + 1 con n paradas)
  saltos: [{ parada: id, km, antesPct, llegaPct, salePct, despuesPct }],  // uno por parada, en orden de ruta
  sinParar: { previsto: { kmNodo, socNodo }, exigente: { kmNodo, socNodo } },  // los de `sim` (mismas listas, sin copiarlas)
}
```
**El eje x es el km de la ruta del trayecto** (la vuelta suma el de la ida al dibujar, como hoy); los km son los de los nodos (cada 250 m), así que `tramos[k].hastaKm` **coincide exactamente** con `km` de la parada `k` y `tramos[k+1].desdeKm` también. Cada `tramos[k]` empieza y acaba **en un nodo** con el % por la ruta: `tramos[0]` empieza en `(0, salidaPct)`; `tramos[k]` acaba en `(parada k).km` con `antesPct`; `tramos[k+1]` empieza ahí mismo con `despuesPct`; el último acaba en `(km total, finalPct)`. En cada parada el gráfico une, **en vertical y en el mismo km**, `antesPct → llegaPct` (el desvío de ida, hacia abajo) `→ salePct` (la carga, hacia arriba) `→ despuesPct` (el desvío de vuelta, hacia abajo); los cuatro valores están en el `salto`. Dentro de cada tramo el % es `socNodos(e, bateria, inicio)` de hoy (la energía neta por tramo `filas[i].e` no depende de la batería; solo el recorte a 100 %). En la carga en el destino, `tramos[0]` es el punto `(0, salidaPct)` (`desdeKm = hastaKm = 0`). **Sin paradas** (`sin_parar`, `justo`, `sin_plan`, `fallo_datos`) hay un solo `tramos[0]` con el `sim` del escenario activo y `saltos: []`. Con `sin_parar` / `justo` el gráfico dibuja las dos curvas de `sinParar` (como hoy); con paradas, solo la del escenario activo; en `sin_plan`, la del escenario activo, que cruza el margen. **Nada de la serie se redondea** (el gráfico redondea al pintar); todos los % de la serie están entre el margen y 100 salvo en `sin_plan` / `fallo_datos`.

### Sin plan: causa comprobable y sugerencias ya probadas

```js
diagnostico = {
  causa: "datos" | "filtro_sin_cargadores" | "sin_itinerario" | "bajo_margen_al_salir",
  detalle: string,         // la variante, para el texto (abajo)
  km?: number,             // solo con sin_itinerario / no_encadenan, y solo si el motor lo justifica (abajo)
  kmSiguiente?: number,    // km del primer cargador candidato que ya no se alcanza desde `km`
  filtros?: ["redes" | "potenciaMin" | "tomasMin" | "modoTarjetas"],   // solo con filtro_sin_cargadores: los filtros que, quitados, dejan candidatos
  dependeDeIda?: true,     // la vuelta no tiene plan porque la ida no lo tiene (y no hay «salgo de vuelta con»)
  socSalidaPct?, margen?,  // solo con bajo_margen_al_salir
  sugerencias: [{ etiqueta, ajustes, resumen: { paradas, totalMin, finalPct } }],   // 0, 1 o 2
}
```

| `causa` | `detalle` | Cuándo (nombre en `carga.js`) |
|---|---|---|
| `bajo_margen_al_salir` | `salida` | `soc0` de ese trayecto ≤ margen (la salida ya no cumple: «Sales con 18 %, por debajo de tu margen del 20 %»); se comprueba **antes** que las demás. En la vuelta, el `soc0` de la vuelta |
| `datos` | `censo` | `datosCarga.sinCenso` y no hay plan con la lista revisada sola: **manda sobre `filtro_sin_cargadores` y `sin_itinerario`** (con el censo podría haberlo; la tarjeta ofrece «Reintentar»), no sobre `bajo_margen_al_salir` |
| `filtro_sin_cargadores` | `redes` · `potencia` · `tomas` · `tarjetas` y las combinaciones unidas con `_` en ese orden (`redes_potencia`, `potencia_tomas`, `redes_tarjetas`…) | `sinPlan` con esas mismas palabras (`carga.js`): hay cargadores en la ruta, pero los filtros no dejan ninguno. `filtros` los nombra con las claves de ajuste (`redes`, `potenciaMin`, `tomasMin`, `modoTarjetas`); `tarjetas` es el modo «solo con mis tarjetas» |
| `sin_itinerario` | `no_encadenan` | `sinPlan: "imposible"`: hay candidatos, pero ninguna cadena de paradas cumple las reglas |
| `sin_itinerario` | `ruta_sin_cargadores` | `sinPlan: "sin_cargadores"`: ningún cargador a ≤ 3 km de la ruta aunque se aflojen potencia y cargadores en el sitio |
| `sin_itinerario` | `destino_sin_cargadores` | `sinCargaDestino`: la vuelta necesita cargar en el destino y no hay cargador a ≤ 10 km |
| `sin_itinerario` | `ida_sin_plan` (con `dependeDeIda: true`) | `sinPlan: "ida"` |
| `sin_itinerario` | `ida_no_alcanza` | la ida no puede llegar con lo que pide la vuelta (decisión A, abajo) |

**`km` solo si está justificado.** Con `no_encadenan`, `km` = el km (de la ruta) del **último cargador alcanzable desde la salida** por una cadena válida de paradas, y `kmSiguiente` = el del primer candidato posterior que no se alcanza desde él; salen de la propia búsqueda (`frontera` en el plan de `carga.js`). Si ningún cargador es alcanzable desde la salida, no hay `km`. Con cualquier otra causa no hay `km`.

**Sugerencias.** Cada una es `{ etiqueta, ajustes, resumen }`: `ajustes` es un **parche plano** (`soloEsteViaje`: `aplicarSugerencia(ajustes, sugerencia)` lo mezcla ahí y nunca toca `general`) y **ya se ha comprobado que da plan** para ese trayecto (estado `sin_parar`, `justo` o `con_paradas`) **sin que ningún otro trayecto pase de tener plan a no tenerlo**. El motor prueba en silencio, de menor a mayor cambio, y muestra **como mucho 2**:

| Paso | Parche | Etiqueta | Se prueba si |
|---|---|---|---|
| 1 | `{ redesAnadidas: [], redesQuitadas: [...redesPreferidas] }` | Todas las redes | hay redes elegidas (`redes` efectivo no vacío) |
| 2 | `{ modoTarjetas: "flexible" }` | Con flexibilidad | `modoTarjetas` es `solo` y hay tarjetas |
| 3 | `{ potenciaMin: 50 }` | Aceptar cargadores de 50 kW o más | `potenciaMin` > 50 |
| 4 | `{ tomasMin: 1 }` | Aceptar sitios con un solo cargador | `tomasMin` > 1 |
| 5 | `{ margen: 10 }` | Bajar el margen de seguridad al 10 % | `margen` > 10 |
| 6 | `{ minimo: 0 }` | Llegar solo con el margen, sin mínimo | `minimo` > `margen` |
| 7 | `{ exigente: false }` | Calcular con el tiempo previsto | `exigente` |
| 8 | `{ velocidadRelativa: 90 }` | Ir al 90 % del límite | `velocidadRelativa` > 90 |
| 9 | la combinación **acumulada** de los pasos que se aplican | Probar con estos cambios a la vez (+ lista breve) | ningún paso suelto da plan |

Se muestran los dos primeros pasos 1-8 que dan plan, en ese orden; si ninguno da plan, el paso 9 («Probar con estos cambios a la vez») (un solo botón, si da plan); si tampoco, `sugerencias: []` y la tarjeta explica la causa sin botones. Las etiquetas son de este contrato (las pinta `vista.js` tal cual). Cada sugerencia lleva `resumen` (`paradas`, `totalMin`, `finalPct` del plan que daría) para mostrarla con su cifra. **No se sugiere subir la batería al salir** (no está en la escalera del plan).

**Qué filtro se nombra (17-dic-2026).** `diagnostico.detalle` / `filtros` de «filtro_sin_cargadores» nombran el menor conjunto de filtros cuya retirada **da plan** (existe una cadena de paradas, `hayCadena`), no solo candidatos; si varios conjuntos del mismo tamaño dan plan, el que deja más cargadores; si ninguno da plan, el criterio de antes (el primero que da candidatos). Caso: redes Iberdrola + Repsol + IONITY, tarjeta Wenea, «Solo con mis tarjetas», Bilbao → Burgos 75 %, mínimo 20: antes «En las redes que has elegido no hay ningún cargador rápido» (quitar las redes dejaba un único cargador, en el origen); ahora «Con «Solo con mis tarjetas» no hay ningún cargador rápido de tus tarjetas en las redes que has elegido». Con «Llegar con al menos» = 100 y el último cargador alcanzable en el destino mismo, `no_encadenan` dice «Con estos ajustes no se puede llegar al destino con el 100 % que pides.» en lugar de «pasado el km 163 no se llega al siguiente cargador».

### El margen es un parámetro

`MARGEN_RUTA` (10) deja de ser una constante: `ajustes.margen` (10 | 15 | 20) llega a **todos** los sitios que hoy lo usan (`contrato.js`, `veredicto.js` —`falta(r, minimo, margen)`, `llega(r, minimo, margen)`—, `carga.js` —`planificar({ margen })`; llegada a cada cargador ≥ margen, al destino ≥ `max(minimo, margen)`—, `vista.js`, `grafico.js`, `calculo.js`, `formulario.js`, `index.html` y la línea de órdenes). No toca la física: la paridad con `calculadora.py` no cambia. **La batería no baja del margen en ningún punto**: salida, cada tramo, el desvío de ida al cargador (media vuelta), la llegada a cada cargador, el tramo tras cargar incluida la media vuelta de regreso (`despuesPct`), la llegada a la carga en el destino y el destino. El margen **también** manda en el estado: con margen 20 un trayecto que llega con 16 % ya no es `sin_parar`.

**Carga junto al destino (decisión A, usuario, 16-dic).** Desaparece la excepción de `carga.js:267-272` (hoy la vuelta puede llegar a su cargador del destino por debajo del 10 %, hasta el 0 %): **la llegada al cargador del destino exige el margen** (`soc0 de la vuelta − mitadPct ≥ margen`). Para que la vuelta siga siendo posible, la ida **sube su objetivo de llegada** a lo que la vuelta necesita:
1. Se planifica la ida con su objetivo de siempre (`llegadaMinPct`) → llegada `A0`.
2. Con `socVuelta` fijado, **no hay nada que subir** (la vuelta es independiente y no ofrece carga en el destino).
3. Si la vuelta, saliendo con `A0`, tiene plan (con o sin carga en el destino, ya con la regla nueva), se queda así: `objetivoLlegadaPct = null`.
4. Si no, `S*` = la **menor llegada de la ida** en `(A0, 100]` con la que la vuelta tiene plan (la vuelta es monótona en su salida: cuanto más sale, más posible; se admite bisección o fórmula cerrada, con tolerancia de 0,1 puntos **redondeando hacia arriba**, y tiene que caber en el presupuesto de 1 s). Se vuelve a planificar la ida con `objetivoLlegada = S*` (la última parada carga lo justo para llegar con S*; con los topes de siempre, 80 y, solo si hace falta, 100 %) y se evalúa la vuelta con **la llegada real** de esa ida. `ida.objetivoLlegadaPct = S*`.
5. Si no existe `S* ≤ 100`, la vuelta queda `sin_plan` con la causa normal vista **desde `A0`** (no hay forma de subir la ida que lo arregle). Si existe pero la ida no puede llegar con `S*` (no hay plan de ida con ese objetivo), la ida **conserva el plan con `A0`** y la vuelta queda `sin_plan`, `sin_itinerario`, detalle `ida_no_alcanza`.
Esto arregla también las vueltas «falsamente imposibles» en destinos rurales (el primer cargador de vuelta a 30 km: la ida llega con la carga que hace falta para alcanzarlo). *Antes (hoy, motor actual, Bilbao → Catedral de Barcelona, 95 %, ida y vuelta con vuelta a las 17:00):* la ida acaba con 10,0 % y la vuelta llega al cargador del destino (Marina Vela Capitania, desvío 5,4 km) con **9,2 %**, por debajo del margen; es lo que la decisión A prohíbe, no un resultado esperado.

### Paradas a mano: un conjunto fijado por trayecto

`soloEsteViaje.fijadas = { ida: [id], vuelta: [id] }` (ids de estación tal cual: `"<id>"` o `"destino:<id>"`). Es un **conjunto** (el orden de entrada no importa; el motor las ordena por su posición en la ruta), no una lista entera de paradas: hoy, si una parte deja de valer se pierde todo (`carga.js:543-550`). Vive solo hasta el próximo «Calcular» (como el resto de `soloEsteViaje`). Helpers puros en `ajustes.js`: `fijarParada(ajustes, trayecto, idNuevo, idReemplazada?)` (añade `idNuevo`; quita `idReemplazada` si era manual) y `soltarParada(ajustes, trayecto, id)` (= el botón «Automática»). «Cambiar» **es** `fijarParada` con la alternativa elegida y recalcular: no hay otra ruta.

Reglas del planificador (`planificar({ fijadas })`: ids de un trayecto; el motor lo llama con las de `ajustes`):
1. Se planifica **por tramos obligados**: salida → fijada 1 → … → fijada n → destino; entre dos obligadas puede haber paradas automáticas (0 o más), con el criterio de siempre (menor puntuación, desempates, tope 80/100 de § Carga). Cada fijada se alcanza con el margen y desde ella se sale con «lo justo» para el siguiente punto obligado o automático.
2. Una fijada vale si es candidata con los filtros efectivos (`redes`, `potenciaMin`, `tomasMin`, y con «solo con mis tarjetas», que una de ellas valga ahí) y existe cadena que la alcance con el margen. **Si deja de valer, se descarta** y la parada se sustituye por la propuesta de la app: sale en `Resultado.fijadas.descartadas` con su `motivo`.
3. **Si el trayecto ya llega sin parar** (en el escenario activo), no hay paradas: las fijadas se sueltan (`motivo: "innecesaria"`) y se avisa en `Resultado.avisos`.
4. **Si dos fijadas chocan** (no caben juntas: misma posición, o no se alcanza la segunda desde la primera), se procesan **en el orden de la ruta** y se conserva la primera que cabe; la otra sale descartada con `motivo: "choque"` y `sustituidaPor` = el id de la conservada, y se avisa cuál se sustituye.
5. `motivo` ∈ `"filtro"` (ya no es candidata con los filtros o no está en los datos), `"inalcanzable"`, `"innecesaria"`, `"choque"`. El motor **no modifica** el conjunto que recibe: devuelve `fijadas.vigentes` y `descartadas`; la pantalla quita las descartadas de su estado después de decirlo (una vez).
6. Cada parada de `Resultado.paradas` lleva `manual: id ∈ vigentes`. Cambiar a mano una parada de la ida cambia la llegada de la ida y, con ella, la vuelta: como `evaluarViaje` evalúa el viaje entero, **la vuelta se recalcula siempre desde la llegada real del plan de la ida** (con sus fijadas propias si aún valen).
7. `alternativasDeParada(obtenido, ajustes, datosCarga, id, indice)` → `[{ id, cargador, km, desvioKm, precio, precioFranja, precioRango, precioAprox, precioVariable, enDestino, resultado }]`: los cargadores que, fijados en lugar de la parada `indice` del trayecto `id`, son el plan que sale al elegirlos. **Desde el 17-dic (decisión del usuario: «todo el viaje debería recalcularse»):** para cada cargador del tramo (entre la parada anterior y la siguiente, o el destino; los 30 más cercanos a la parada) se fija en lugar de esa parada y se recalcula el viaje entero con las reglas de siempre (prioridad; tope del 80 %, y más solo si no hay otro plan, si ahorra más de 5 min frente a otro plan o, con «tiempo», si tiene menos paradas y llega antes: la regla de § «El tope del 80 % y del 100 %»); vale si el plan lleva ese cargador y ya no lleva el de antes, y si es una parada de verdad: se llega con el 50 % o menos y se cargan al menos 20 puntos (usuario, 17-dic: fuera las paradas a poco de salir con la batería alta). Se dan los 8 que llegan antes. Campos añadidos: `replanifica: { paradas, antes, cambian: [cargador], difMinutos, viajeCompleto, otro }` (qué otras paradas del trayecto cambian, cuántas son y cuánto se llega antes o después) y `cargaMas: { cargador, pct } | null` (la parada que obliga a cargar por encima del 80 %; **solo si el plan de partida de ese trayecto no cargaba por encima del 80 % en ninguna parada**: si ya lo hacía, no es una novedad y no sale; 17-dic-2026). **Ida y vuelta (17-dic-2026):** cambiar una parada de un trayecto puede cambiar el OTRO (la llegada de la ida se elige por el menor tiempo total ida + vuelta), así que `difMinutos` es la diferencia de **todo el viaje** (ida + vuelta, `tiempos.totalMin` de los dos trayectos; con un solo trayecto, el propio), `viajeCompleto` es `true` si el viaje tiene vuelta y `otro` describe el otro trayecto cuando cambia (`null` si queda igual): `{ id: "ida" | "vuelta", antes, paradas, quitan: [cargador], ponen: [cargador], llegaAntesPct, llegaAhoraPct }` (cambia si lleva otras paradas, llega con otro % entero o tarda 0,5 min o más de diferencia). `textoAlternativa` lo dice en una frase corta: «cambia también la ida: 3 paradas en vez de 2» (otro número de paradas), «cambia también la ida (Sobradiel en vez de Gallur)» (las mismas en número, otras) o «cambia también la ida (llega con 23 % en vez de 28 %)» (las mismas paradas, otra llegada), y los minutos como «ida y vuelta 3 min menos» (con un solo trayecto, «llegas 3 min antes»). Probado en `tests/plan03_motor.test.mjs` (Barcelona mínimo 20: la ida cambia en 9 de las 24 alternativas de la vuelta; Burgos al 60 %: en las 8; Barcelona margen 15, mínimo 30, salida al 90 %: Zaragoza pasa la ida de 2 a 3 paradas): los minutos, las paradas y el texto de cada alternativa coinciden con lo que sale al elegirla sumando los dos trayectos. **Sin el gemelo (17-dic-2026):** no se ofrece como alternativa el cargador del mismo operador a ≤ 1 km del sustituido (`esGemelo`, la misma regla que el plan B con `PLAN_B_MISMO_OPERADOR_KM`: Gallur M.D ↔ Gallur M.I, Sobradiel, Montblanc). **Coste:** los cargadores se prueban «en ligero» (sin desglose ni plan B, que no entran en la clasificación) y solo los 8 que se ofrecen se vuelven a evaluar enteros (con desglose y plan B): mismo resultado que antes (comprobado con la copia anterior en 24 casos de ida e ida y vuelta) en ≈ 290-370 ms en lugar de ≈ 590-690. **Ida y vuelta (17-dic-2026):** cada candidato recalcula los dos trayectos con la regla de la llegada de la ida (once llegadas, cada una con su plan de ida y de vuelta), así que «Cambiar» costaba 7-11 s por parada de Barcelona IV; ahora ≈ 0,3-0,8 s en Node de escritorio (ida ≈ 0,3-0,45 s, vuelta ≈ 0,65-0,8 s; solo ida ≈ 70-120 ms) con **exactamente el mismo resultado** (comparado con la versión anterior en 500 evaluaciones y en las cinco paradas con varios ajustes). Cómo, sin cambiar ninguna regla: (1) dentro de UNA llamada de `alternativasDeParada` se guarda lo que no cambia de un candidato a otro (los planes de cada trayecto por paradas a mano, batería de salida y llegada pedida; las simulaciones por batería de salida, con sus avisos de meteo; la curva escalada; la sesión de la vuelta de la regla de la llegada), y `preparar` acepta `compartido`: candidatos, tablas del tramo y tramos entre candidatos de un mismo escenario; (2) la tabla del tiempo de carga (`tablaG`) se comparte entre contextos; (3) la búsqueda por capas guarda los costes por tramo en vectores, toma de cada grupo de tramos el mejor por prefijo de batería de llegada (mismo desempate: gana la parada anterior más baja) y separa los tramos al destino, que son lo único que depende de la llegada pedida: las capas hasta cada parada se calculan una vez por (paradas a mano, batería de salida, tope) y sirven a las once llegadas de la ida. Prueba: «Cambiar» en ida y vuelta (las cinco paradas) y su rendimiento (< 2,5 s con holgura, en `tests/plan03_motor.test.mjs`). `resultado` es el `Resultado` de ese trayecto con esa parada elegida: idéntico a lo que da «Cambiar» (prueba en `tests/plan03_motor.test.mjs`). Antes se exigía el mismo número de paradas y el mismo tope, y una parada como Fraga con potencia mínima de 100 kW se quedaba sin alternativas. Se calcula bajo demanda (al abrir «Cambiar»), no en cada evaluación.

### Ida y vuelta

- La vuelta **parte de la llegada del plan de la ida** (`ida.bateria.finalPct`, escenario activo), **nunca** de la simulación sin paradas (hoy `veredicto.js:113-118`). Si la ida no necesita paradas, es el `finalPct` de su `sim`.
- Con `socVuelta` (decisión de 11-dic, sin cambios): la vuelta sale con N, es independiente de la ida (se planifica aunque la ida no tenga plan, y cambiar una parada de la ida no la recalcula), no ofrece carga en el destino y no cuenta la energía ni el coste de esa carga (`NOTA_CARGA_PROPIA`).
- **Llegada de la ida = la de menor tiempo total (decisión del usuario, 17-dic-2026; sustituye a «la MENOR llegada con la que la vuelta tiene plan» de § «Carga junto al destino»).** Sin `socVuelta`, si la ida tiene plan (`con_paradas` o `sin_parar`) y la vuelta no llega sin parar desde donde la deja, `evaluarViaje` prueba las llegadas de la ida `L = A, A + 1, …, A + 10` puntos (`PASO_LLEGADA` = 1 y `SUBIDA_LLEGADA_MAX` = 10, en `calculo.js`; no se pasa de 100), con `A` = la llegada natural del plan de la ida si la vuelta ya tiene plan desde ella y, si no, la MENOR con la que lo tiene (`S*`); cada `L` replanifica la ida con `objetivoLlegada = L` (salvo `L = A` natural) y la vuelta con la llegada real de esa ida, y se queda la de **menor `tiempos.totalMin` de ida + vuelta** (la cuenta del planificador, gestión de cada parada incluida); a igualdad (< 0,000001 min), la `L` más baja. Respeta margen y «Llegar con al menos» como siempre. `ida.objetivoLlegadaPct` = la `L` elegida (null si es la natural). Caso de referencia: Bilbao ↔ Barcelona, margen 10: la ida llega con el 16,3 % (antes 10,3 %), la vuelta tiene 3 paradas, ninguna de menos de 20 puntos de carga, y ida + vuelta pasa de 848,8 a 835,5 min. Probado en `tests/plan02_motor.test.mjs` («ida y vuelta: la vuelta parte del plan de la ida…»). Coste: ≈ 11 planificaciones de ida y de vuelta más (Barcelona ida y vuelta, ≈ 220 ms).
- Sin `socVuelta` y con la ida `sin_plan` o `fallo_datos`: la vuelta es `sin_plan` con `dependeDeIda: true`.
- `sinParar` de la vuelta parte, en cada escenario, de la llegada del plan de la ida **del escenario activo** (la misma para los dos): si la ida es `sin_parar` / `justo`, cada escenario de la vuelta parte del `finalPct` de ese escenario en la ida.
- La hora de salida de la vuelta es `ajustes.viaje.vueltaMs`. **La hora de vuelta** es un ajuste de «Más ajustes» y no pide red mientras sea el mismo día (o la previsión).

### Parada solo para el mínimo, casi en el destino (usuario, 17-dic-2026)

Si, en el escenario del plan, el trayecto sin parar **nunca baja del margen** (`sinParar[e].minPct ≥ margen`) **y tampoco con el tiempo exigente** (`sinParar.exigente.minPct ≥ margen`; 17-dic-2026: si con el exigente sí bajaría, la regla no se aplica y el trayecto sigue como siempre, con su parada y sus avisos: Bilbao → Burgos al 70 %, mínimo 20, llega con el 11 % pero con el exigente con el 5 %) y solo la llegada queda por debajo de «Llegar con al menos» (`sinParar[e].finalPct < minimo`), y el plan que se habría hecho tiene **una sola parada** (no de carga en el destino) a **≤ `PARADA_MINIMO_CERCA_KM` = 15 km de ruta del destino** (`contrato.js`), **no se para**: el `Resultado` es `estado: "sin_parar"` (`carga: "ninguna"`, `paradas: []`) y su `avisos` lleva, exacto, «Llegas con el 17 %, por debajo de tu mínimo del 20 %: carga al llegar; hay un cargador a 4 km del destino.» (cifras redondeadas como el resto: la llegada hacia abajo; los km = los que faltan por la ruta hasta ese cargador + su desvío de ida, `desvioKm / 2`, mínimo 1; el cargador es el que habría elegido el plan). No vale con paradas a mano ni cuando la ida sube su llegada para la vuelta (`objetivoLlegada`). En ida y vuelta, la vuelta sale con lo que llega la ida sin parar. Caso de referencia: Bilbao → Burgos, 75 %, mínimo 20: antes «Burgos, Parque Comercial Arlanzón · km 158,8 de 163 · 17,7 → 20,8 % · 0,9 min»; ahora sin paradas y el aviso. Probado en `tests/plan02_motor.test.mjs` («parada solo para el mínimo…»).

### El tope del 80 % y del 100 %, exactamente como hoy

El plan carga hasta el 80 % (`TOPE_CARGA`); si no hay plan así, hasta el 100 %; y el de 100 % **gana también** si mejora por más de `MARGEN_EMPATE_MIN` (5 min) la puntuación (`puntuacion(plan, penalizar)`; con las prioridades del Plan 03, § «Plan 03»): `elegirPlan` (`carga.js`, interna). **Con la prioridad «tiempo» (usuario, 17-dic-2026) el plan que pasa del 80 % también gana si tiene MENOS paradas y llega antes (aunque sea por menos de 5 min)**; con «paradas» no cambia. **Ayuda de «Menos tiempo» (`TEXTO_PRIORIDAD.tiempo.ayuda`, `vista.js`; 17-dic-2026) = esta regla, `elegirUno` + `elegirPlan` de `carga.js`:** «Entre los planes a 5 min o menos del más rápido, el de menos cargadores sin revisar y, luego, el de menos paradas. Carga hasta el 80 %; más, solo si no hay otro plan, si llegas más de 5 min antes o si lleva menos paradas y llegas antes.» Por eso la línea «Con menos paradas» puede salir con una diferencia de 5 min o menos: el plan de menos paradas pasa del 80 % sin llegar antes (62 de los 480 planes de la rejilla de `tests/plan03_motor.test.mjs`, todos de ese tipo; ninguna línea queda sin explicar). Caso: Bilbao → Barcelona, 100 %, 110 % de velocidad, mínimo 20, «tiempo»: antes 3 paradas (Fontellas, Sobradiel, Vinaixa; 388,3 min) y la línea «Con menos paradas: 2 en vez de 3, llegas 3 min antes»; ahora 2 paradas (Fontellas y Fraga, esta al 84 %; 385,7 min) y esa línea no sale. Probado en `tests/plan02_motor.test.mjs` y `tests/carga.test.mjs`. Con tope 100 las paradas que pasan del 80 % llevan `sobre80` y el resultado `topeUsado: 100`. «Lo justo» en cada parada y el desempate (menos paradas del censo, luego menos paradas, luego tiempo, luego precio) no cambian. **La optimización de la fase 1 «no buscar tope 100 % cuando el de 80 % ya tiene 1 parada» solo se acepta si las pruebas de equivalencia (aceptación 4 y la comparación de planes de `carga.test.mjs`) dan exactamente el mismo plan que sin ella**; si no, no se hace.

### Solo vale la última edición, y rendimiento

- Cada `obtenerViaje` y cada `evaluarViaje` devuelven la `secuencia` que recibieron. **La pantalla lleva un contador**: cada edición (pulsación de botón, o campo de texto 250-300 ms después de teclear / al pulsar Enter o salir del campo) abre un número nuevo; **solo se pinta un resultado cuya `secuencia` es la última abierta**. Mientras tanto, el plan que había se ve atenuado como «recalculando». Si llegan dos cambios seguidos, solo se pinta el del último. Lo mismo para una obtención con red y el «Reintentar» del censo.
- **Recalcular no pide red:** con el mismo `obtenido`, cambiar batería, hora (según `necesitaRed`), velocidad, mínimo, exigente, margen, coche o preferencia, abrir alternativas, fijar o soltar una parada y `reintentarDatos` hacen **0 peticiones** de ruta, altitud y meteo (y de censo, salvo el propio `reintentarDatos`); `evaluarViaje` termina en **menos de 1 s** en ida y en ida y vuelta (medido en Node de escritorio, no en un perfil de móvil), y abrir alternativas en solo ida también; en un móvil, abrir alternativas en ida y vuelta puede tardar unos segundos y la pantalla muestra entonces «Buscando otros cargadores…». Medido el 17-dic-2026 en Node de escritorio, solo y con toda la batería a la vez: ida ≈ 15 ms, ida y vuelta ≈ 220-255 ms, alternativas ≈ 290-370 ms (antes 590-690 ms solo y 1.010-1.050 ms en la batería); la prueba pide < 1.000 ms y queda con holgura de ≈ 2,5×.
- Velocidad (fase 1): los cargadores cercanos de cada ruta se calculan **una vez por obtención** con el filtro más abierto (50 kW, 1 cargador) y luego se filtra: `indexarCercanos(tramos, cargadores) → indice` y `cercanos` / `preparar` leen de él (la forma de salida de `cercanos` no cambia).

### Textos (`vista.js`) que la pantalla puede dar por hechos

La pantalla no compone frases con cifras; llama a estas funciones, que son puras y devuelven texto ya redondeado (únicos que redondean; `NB` entre cifra y unidad como hoy). Fase 2 puede **añadir** campos, no cambiar ni quitar estos:

| Función | Devuelve |
|---|---|
| `textosResultado(resultado, efectivo)` | `{ titulo, etiqueta, resumen, notaEscenario, salida, paradas: [textoParada…], llegada, justo: { aviso, boton: { texto, ajustes } } \| null, sinPlan: { mensaje, botones: [{ texto, ajustes }] } \| null, falloDatos: { mensaje, boton } \| null, aviso: string[], desglose: { meteorologia, porQue } }` |
| `textoPlanB(planB)` · `textosResultado(…).paradas[k].planB` | `{ texto, aviso }`: «Si este falla: Fontellas, IONITY Tudela Sur (IONITY) · a 4 km · llegas con el 18 %» (por detrás, «4 km atrás»; a menos de 1 km, «a menos de 1 km»; `llegas con` redondea hacia abajo), o, con `planB === null`, `{ texto: TEXTO_PLAN_B_NINGUNO = «Si este falla, no hay otro cargador al alcance: conviene llegar con más batería.», aviso: true }` (la pantalla lo pinta con los colores de aviso); con `planB` ausente, `null` (no se dice nada) |
| `notasDelResultado(evaluacion)` | las notas que salen **una sola vez** bajo las tarjetas: precios aproximados, cargadores sin revisar, precio variable, censo parcial, nota de carga propia |
| `tablaDetalle(resultados, efectivo)` | la tabla alineada con el plan: paradas y tiempo cargando, energía cargada y coste, batería al llegar **del plan** (nunca «no llega» en rojo si hay plan) |
| `descripcionGrafico(resultados, efectivo)` · `definicionVeredicto(efectivo)` | texto alternativo del gráfico y definición de estados, con «tiempo exigente» y el margen elegido |

`etiqueta` = «Carga necesaria · 2 paradas» / «Carga recomendada · 1 parada (tiempo exigente)» / «Llegas sin parar» / «Sin plan» / «No se pudieron cargar los cargadores»; `resumen` = «Viaje 6 h 36 min (cargando 39 min) · ≈ 51 € · llegas hacia las 14:35 con 10 %»; `notaEscenario` = «Calculado con el tiempo previsto.» o con el exigente. Los `ajustes` de cada botón son parches de `soloEsteViaje` (los de `sugerencias`, o `{ exigente: true }` en `justo`). `textoParada` y `textoTotales` no cambian de forma. Los botones «Reintentar» de `fallo_datos` y de `parcial` llaman a `reintentarDatos`.

**Arreglos de texto y de pantalla del 17-dic-2026.** `textoPlanB(planB, { filtros, efectivo })`: la distancia es `alcanceKm`, y sin plan B por los requisitos del viaje el texto cambia (§ «Plan B»). `textoAlternativa`: «1 parada en vez de 2» (singular con 1; `numeroParadas`). La parada con una tarjeta sin precio publicado dice «con Electromaps · sin precio de tarjeta: pago directo ≈ 0,61 €/kWh» y `notasDelResultado` conserva `NOTA_DIRECTO` (§ `Parada.pago.precioDeTarjeta`). Con «Llegar con al menos» = 100 y el último cargador alcanzable en el destino, `no_encadenan` dice «Con estos ajustes no se puede llegar al destino con el 100 % que pides.». Los textos de «sin plan» por filtros distinguen «de tus tarjetas» cuando hay redes elegidas y «solo con mis tarjetas» a la vez. En la pantalla, la etiqueta «Elegida por ti» y el pago de cada parada van precedidos de un espacio (un lector de pantalla leía «sin revisarElegida por ti»); el campo «Velocidad máxima» marca su propio campo si está fuera de 30-200 km/h (`enRango`, como la velocidad relativa); y «Calcular» valida los ajustes, la masa máxima incluida, antes de pedir ruta, altitud o meteo (`validarAjustes`), de modo que un error de entrada no vacía el resultado que hay en pantalla.

### Plan 03: la carga se elige por viaje (redes, prioridad, tarjetas)

Decisiones del usuario 10-14 (16-dic-2026). Lo que dice esta sección **manda sobre** «Dónde cargas» / «Cómo pagas», «Paradas» (`menosParadas`) y la pregunta del pago de las secciones de arriba, que ya no existen. Probado en `tests/plan03_motor.test.mjs` (Barcelona grabada, con las tarjetas de PRUEBA de `tests/casos/plan02/tarjetas_prueba.json`, nunca el catálogo real) y en `tests/carga.test.mjs`, `tests/cli_plan02.test.mjs`.

**Prioridad** (`viaje.prioridad`; definiciones exactas). Se elige entre los planes con una **puntuación** y se muestra siempre el tiempo real (10 min de gestión por parada, nada de penalizaciones):
- **`tiempo`** (por defecto): el plan que llega antes. Es exactamente el «rápido» de antes: puntuación = `minutosTotal`; los planes a `MARGEN_EMPATE_MIN` (5 min) o menos del mejor se desempatan con menos paradas del censo, luego menos paradas, luego tiempo, luego euros.
- **`paradas`**: el plan con **menos paradas**; entre los que tienen ese número, el más rápido (desempate: menos paradas del censo, luego euros).
- **Tope 80 / 100 %** (coherente con la prioridad): se calcula el mejor plan con tope 80 y el mejor con 100. Con `tiempo`, el de 100 gana solo si su puntuación es menor que la del de 80 en **más** de 5 min. Con `paradas`, gana el de menos paradas; con las mismas, la misma regla de los 5 min. Si solo existe uno, ese.
- **`Resultado.otraPrioridad`**: el plan que daría la otra prioridad (con las mismas redes, tarjetas, filtros y paradas a mano). Es `null` si el plan es el mismo o **si tiene el mismo número de paradas** (no hay nada que ofrecer: «Es a la vez el más rápido y el de menos paradas»). Si no es `null`: `{ prioridad, paradas, minutosTotal, difMinutos, difParadas, ajustes: { prioridad } }`; `ajustes` es un parche de `soloEsteViaje` (`aplicarSugerencia`) que da exactamente ese plan. `carga.js` lo devuelve como `otra: { prioridad, paradas, minutosTotal, ids }`.

**Tarjetas** (`datos/tarjetas.json`, lo escribe quien mantiene el catálogo; `cargarDatosCarga` lo lee como `datosCarga.tarjetas`). Formato: `{ version, actualizado, nota, tarjetas: [{ id, nombre, tipo, redes: "todas" | [nombre de red], excluye?: [nombre de red], precios: { porDefecto: ENTRADA | null, porRed: { red: ENTRADA }, aprox?: boolean }, cuota, nota?, fuente, fecha }] }`, con ENTRADA = un número €/kWh, un precio por horas (`{ porHora: [...] }`, ver § Precios por hora) o `{ tramos: [{ desdeKw, precio, aprox? }], aprox? }` (un precio que vale solo para una potencia; `precio` es un número o un precio por horas). Un fichero que falta, falla o no es del formato = **no hay tarjetas** (sin error, sin aviso de «censo»); una tarjeta mal formada o con id repetido se tira sola (`tarjetasValidas(fichero)`, que da la lista de las buenas). Los ids que el usuario guarda en `general.tarjetas` y no están en el catálogo se ignoran en silencio.
- **Valida** en una estación si alguna de sus redes está en `redes` (o `redes === "todas"`) y no está en `excluye` (`tarjetaValeEn(tarjeta, c)`; `redesDondeVale` da cuáles). `excluye` lista las redes donde una tarjeta de itinerancia no vale: **Tesla en todas** (los Supercargadores se pagan en la app de Tesla) y, en la tarjeta Toyota, los operadores de `operadores.json` con `aceptaToyota: false` (Tesla, Carrefour, BSM, Galp, Plenoil, Prio Recharge, Bonpreu; una prueba lo cruza). Una estación sin operador conocido solo vale para «todas». **La validez de las tarjetas de itinerancia se da por buena según lo que dice cada emisor** (nota del catálogo). Una red del catálogo que no exista en los datos (p. ej. un operador que un censo nuevo renombró) no casa con ninguna estación y no es un error: `tests/tarjetas.test.mjs` solo avisa si el censo de hoy no la trae.
- **Precio**: `porRed[red] ?? porDefecto` entre las redes de la estación donde vale; con varias, el más barato (`precioTarjetaEn(tarjeta, c)` → `{ tarifa, aprox }`; `tarifaTarjeta` da solo la tarifa; una tarjeta `todas` en una estación sin red usa `porDefecto`). **Por potencia:** en una ENTRADA con `tramos` vale el de mayor `desdeKw` que no pase de la potencia de la estación (`potenciaKw`; sin potencia conocida, el de menor `desdeKw` y aproximado; por debajo del primero, sin precio). **Aproximado** (`aprox: true`): si lo dice el tramo, la ENTRADA o `precios.aprox` (un «desde», o un precio que la fuente no ata a la potencia de la estación); con `aprox` el texto de la parada, el total y la línea de órdenes llevan «≈». Una tarjeta que **vale pero cuyo precio no se conoce** (`null`) se cuenta como válida y usa el precio directo de siempre marcado aproximado.
- **En cada parada**: de las tarjetas del usuario que valen, **gana la de precio más bajo**; `pago = { tarjeta, nombre, precioKwh, aprox }` (`aprox: false` con el precio exacto de una tarjeta, `true` si el de la tarjeta es aproximado). Si no vale ninguna, el precio directo de siempre, aproximado como hasta hoy, y `pago.tarjeta = null`. `Parada.precio` y `precioAprox` son los de `pago`; `precioSinTarjeta` es el directo, para el ahorro. `Resultado.coste.aproximado` solo es `true` si alguna parada lo es.
- **`modoTarjetas: "solo"`** con al menos una tarjeta: filtro duro, solo cuentan las estaciones donde vale alguna tarjeta del usuario (también el destino, las alternativas y las paradas a mano). Si no hay plan, `sin_plan` con `filtro_sin_cargadores` / `detalle: "tarjetas"` (o la combinación con `redes`) y la sugerencia «Con flexibilidad». Sin tarjetas, «solo» no filtra nada.
- **`modoTarjetas: "flexible"`** (por defecto), con tarjetas: **al ELEGIR** entre planes, cada parada sin tarjeta válida cuenta `PENALIZACION_TARJETA_MIN` = 10 min más (en la búsqueda y en `puntuacion(plan, true)`), de modo que una opción con tarjeta algo más lenta gana. **Y el plan elegido nunca tiene más paradas** que el mejor plan que se elegiría ignorando las tarjetas (con la misma prioridad). El tiempo que se muestra es siempre el real.
- **Sin tarjetas** (`general.tarjetas` vacío, o ninguna del catálogo): los planes son **idénticos bit a bit** a los de antes del Plan 03 (la prueba compara el `Resultado` entero).
- **`Resultado.resumenTarjetas`**: `{ conTarjeta, sinTarjeta, ahorroEuros }` con el número de paradas pagadas con tarjeta y sin ella, y `ahorroEuros` = Σ `kwhFacturados × (precioSinTarjeta − precio)` de las paradas con tarjeta, redondeado a céntimos (puede ser ≤ 0 si el precio de la tarjeta no mejora el directo; nunca se inventa). `null` si el usuario no tiene ninguna tarjeta presente en los datos o el trayecto no tiene paradas.

**`carga.js`.** `preparar` y `planificar` reciben `prioridad`, `redes`, `tarjetas` (objetos del catálogo, ya filtrados por los del usuario) y `modoTarjetas`; un valor fuera de lista lanza `Prioridad: «x» no es ninguna de las opciones (…)` / `Tarjetas: …`. `pago` sigue existiendo como parámetro interno del precio directo (`calculo.js` pasa siempre `"directo"`). Exporta además `redesDeCargador`, `enRedes`, `redesDeLista`, `tarjetaValeEn`, `tarifaTarjeta`, `infoPrecio`, `puntuacion(plan, penalizar = false)`, `mismoOperador`, `esGemelo`, `filtrosPlanB` y `planesB`; **`elegirPlan` y `buscarPlan(ctx, preferir)` son internos de `carga.js` y no se exportan** (se llega a ellos por `planificar` / `sesionPlan`). `sinPlan` ∈ `"sin_cargadores"` | `"imposible"` | `"ida"` | `"pago"` | las palabras de los filtros unidas con `_` en el orden `redes`, `potencia`, `tomas`, `tarjetas` (`"redes"`, `"potencia_tomas"`, `"redes_tarjetas"`…). Los planes se calculan una vez por parámetros (`cachePlanes`, que se vacía al fijar parada o batería); con tarjetas en modo «flexible» el motor hace una búsqueda más (la de referencia sin tarjetas): Barcelona se reevalúa en **menos de 200 ms** en todos los casos probados (`tests/plan03_motor.test.mjs` § rendimiento, tope 1 s).

**Línea de órdenes.** `--redes "Iberdrola,Repsol"` (redes preferidas), `--tarjetas "id1,id2"`, `--solo-tarjetas` (solo con `--tarjetas`: error si no), `--prioridad tiempo|paradas`. Los nombres de red y los ids se comparan con los datos sin mirar mayúsculas ni tildes y se escriben con su forma canónica (`canonizarAjustes(ajustes, datosCarga)`); uno que no existe es un error que lista las 12 redes mayores o los ids de tarjeta. `--paradas rapido|equilibrado|minimas` sigue aceptándose y se convierte (`minimas` → `paradas`; las otras → `tiempo`). **`--pago` se retiró**: lanza `--pago ya no existe: elige las redes con --redes "Iberdrola,Repsol" y las tarjetas que tienes con --tarjetas "id1,id2" (y --solo-tarjetas).` `imprimirResultado` añade, por parada, `Pago con <tarjeta>: 0,40 €/kWh` (o `Pago directo: ≈ 0,65 €/kWh`), la línea de la otra prioridad («Con menos paradas: 2 en vez de 3, llegas 9 min más tarde.» / «Con menos tiempo: 3 paradas en vez de 2, llegas 9 min antes.», o «Es a la vez el más rápido y el de menos paradas.») y, con tarjetas, «Con tarjeta: 2 de 2 paradas · ahorras ≈ 21,70 €». La cabecera dice Margen · Redes · Prioridad · Tarjetas. Los botones de «sin plan» salen como la opción que se quita (`(sin --redes)`, `(sin --solo-tarjetas)`).

**Para la pantalla** (nombres exactos): `redesDeDatos(datosCarga)`, `redesEfectivas(preferidas, anadidas, quitadas)`, `ajustesGuardadosDe`, `guardadoDeAjustes`, `PRIORIDADES`, `MODOS_TARJETAS`, `MAX_REDES_PREFERIDAS`, `MAX_REDES_ANADIDAS`, `datosCarga.tarjetas`, `Resultado.otraPrioridad` (con `ajustes` listo para `aplicarSugerencia`), `Resultado.resumenTarjetas`, `Parada.pago` / `conTarjeta` / `precioSinTarjeta`.

### Plan B de cada parada (usuario, 17-dic-2026)

La mayoría de los cargadores propuestos son del censo oficial, «sin revisar»: nadie sabe si funcionan. Para no llegar a ciegas, cada parada trae `planB`: el cargador al que ir **si este falla al llegar**. Lo calcula `planesB(plan, args)` de `carga.js` (con `args` = los de `planificar`) y `evaluarViaje` lo pone en cada `Parada` de un `Resultado` con paradas (menos en la carga en el destino, que no lo lleva).

- **Situación:** se está en el cargador averiado con la batería con la que se llega a él (`llegaPct`, ya con la media vuelta de desvío de ida) y **sin cargar**; se sale a la ruta (la otra media vuelta del desvío de esta parada) y se va al candidato. Se usa el escenario del plan (previsto o exigente) y la energía por tramo del trayecto, desvíos incluidos como en el motor (`mitadKwh`).
- **Candidatos:** exactamente los del planificador (`preparar`: ≤ 3 km de la ruta, con precio, potencia mínima, cargadores en el sitio, redes y «solo con mis tarjetas» del viaje), **menos** el propio cargador, **menos** su sitio (otro cargador a ≤ 150 m, `PLAN_B_MISMO_SITIO_KM`, o del mismo operador a ≤ 1 km, `PLAN_B_MISMO_OPERADOR_KM`: el gemelo del otro sentido de la autovía, que comparte la avería de red y al que no se llega sin dar la vuelta) y menos los de la carga en el destino; desde **10 km de ruta por detrás** de la parada (`PLAN_B_ATRAS_KM`) en adelante.
- **Qué se elige:** el que se alcanza antes = menor (km de ruta desde la parada, en valor absoluto, + su desvío de ida: `desvioKm / 2`), entre los que se alcanzan con **al menos el 3 %** al llegar (`PLAN_B_LLEGADA_MIN_PCT`) sin bajar de él en ningún punto del camino. A igual alcance, gana el de la lista revisada y, si no, el primero por orden de ruta. Hacia delante, la energía es la del trayecto (`simTramo`); hacia atrás la energía de ir en sentido contrario no se modela y se usa el consumo medio del escenario por los km de vuelta (`kwhKm`).
- **Resultado:** `{ id, cargador, km, distanciaKm, alcanceKm, desvioKm, llegaPct }`, con `distanciaKm = km del plan B − km de la parada` (negativo = atrás), `alcanceKm = |distanciaKm| + desvioKm / 2` (es lo que se dice en pantalla: «a 6 km», «4 km atrás»; «a menos de 1 km» solo si `alcanceKm < 1`) y `llegaPct` en el plan B (con su media vuelta de desvío). `null` = ninguno al alcance → la parada es de riesgo.
- **Sin plan B por los requisitos (17-dic-2026):** con `planB` null, `filtrosPlanB(plan, args, planes)` vuelve a calcular el plan B sin cada requisito activo (potencia mínima > 50, cargadores en el sitio > 1, redes elegidas, «solo con mis tarjetas»); `Parada.planBFiltros` lleva los que, quitados solos, dan plan B (si ninguno solo basta pero todos a la vez sí, todos los activos); ausente si ni sin requisitos hay otro. Con él el texto es «Si este falla, no hay otro cargador al alcance con lo que has pedido (<requisito si es uno>).» y **no** aconseja llegar con más batería; sin él, «… conviene llegar con más batería.» Caso: Bilbao → Barcelona con 8 cargadores mínimos en el sitio: Rivabellosa (llega con el 67 %) no tiene plan B, y quitando ese requisito sí (Haro, a 19 km). No se replanifica el viaje después del plan B (no se muestra).
- **Función pura** del plan ya calculado y de los candidatos: sin red ni estado; añade del orden de 1 ms a la evaluación de Bilbao → Barcelona (≈ 24 ms). Las pruebas internas de las sugerencias lo desactivan (`planB: false` en `evaluarInterno`).
- **Textos** (§ «Textos»): una línea bajo cada parada, y, sin plan B, el aviso con los colores de aviso. La pantalla y la línea de órdenes (`imprimirResultado`) usan `textoPlanB`. No lleva el enlace «Contar cómo funciona este cargador»: el plan B no trae precio ni forma de pago.
- Pruebas: `tests/planb.test.mjs`.

### Grabaciones y casos de aceptación (`tests/casos/plan02/`)

Grabadas el 16-dic-2026 por `tools/grabar_plan02.mjs` (una vez; no forma parte de `node --test`) entre **puntos públicos**: Bilbao centro 43,2627 −2,9253 · Catedral de Barcelona 41,3840 2,1762 · Burgos centro 42,3408 −3,6997. Sin nada local ni privado (lo comprueba `tests/plan02_casos.test.mjs`).

| Fichero | Qué es |
|---|---|
| `bilbao_barcelona_ida.json` · `_vuelta.json` | 613 km / 610 km: `/route` (resumen y forma), `/trace_attributes`, alturas de Valhalla `/height` y la previsión de 16 días de Open-Meteo de ese trayecto |
| `bilbao_burgos_ida.json` · `_vuelta.json` | 163 km, igual |
| `bilbao_burgos_ida_normales.json` | las 10 respuestas del archivo de Open-Meteo (normales de 10 años) para salir el viernes 15-ene-2027 a las 08:00: viaje a **30 días** (sin previsión) |
| `datos_carga.json` | datos de carga congelados: cargadores revisados y estaciones del censo a ≤ 12 km de las rutas, `operadores.json`, curva y festivos tal como estaban ese día; se leen con `cargarDatosCarga` (la conversión del censo se ejercita de verdad) |
| `tarjetas_prueba.json` | cuatro tarjetas de PRUEBA (Iberdrola, Zunder, itinerancia «todas», una sin precio) para los tests del Plan 03; no son el catálogo real |
| `servidor.mjs` | el servidor falso y los ayudantes (abajo) |

```js
import { servidorGrabado, depsGrabadas, leerDatosCarga, ENTRADAS, AHORA, SALIDA, VUELTA, SALIDA_30D, CASOS, NORMALES } from "./casos/plan02/servidor.mjs";
const s = servidorGrabado();                           // fetch falso; cada servidor nuevo VACÍA la caché de rutas en memoria de ruta.js (si no, un 2.º cálculo no pediría ruta y no se podría contar)
const deps = depsGrabadas(P, s);                       // { P, fetch, cache: null, esperar, esperarMeteo, ahoraMs: AHORA }: sin red, sin esperas
const datos = { ...(await leerDatosCarga()), P, cargaMaxKw: 150 };
s.llamadas.map((l) => l.servicio)                      // "ruta" | "traza" | "altura" | "prevision" | "normales" | "otro": contar peticiones
ENTRADAS.barcelona() · .burgos() · .burgos30d()        // entradas de calcularViaje / obtenerViaje (Bilbao → Barcelona 95 % · Bilbao → Burgos 75 % · el mismo a 30 días); `extra` las sobrescribe
```
`servidorGrabado({ antes })` deja que una prueba fuerce un fallo (devolviendo una `Response`) antes de servir lo grabado, p. ej. para el censo o el 429 de la meteo. El reloj del cálculo es `AHORA` (el de la grabación); la salida es el jueves 17-dic-2026 a las 08:00 (`SALIDA`; vuelta a las 17:00, `VUELTA`). Una petición sin grabación da 404, nunca un dato inventado. **Cobertura que falta:** no hay normales para la vuelta de Burgos ni para Barcelona, ni un destino rural de verdad (el caso «primer cargador de vuelta a 30 km» de la aceptación 6 se prueba con tramos y cargadores sintéticos, como `carga.test.mjs`), ni el bajón del mínimo a mitad de un tramo de la aceptación 3 (sintético, `tramosSinteticos`).

**Valores de hoy** (motor actual, margen 10 salvo donde se dice, C-HR+ por defecto, «Todos los cargadores», 50 kW, 2 cargadores, «rapido», salida jue 17-dic-2026 08:00). Son la referencia para comparar al implementar; **no** son el resultado esperado de lo nuevo, salvo lo que se marca.

| Caso | Hoy |
|---|---|
| Bilbao → Barcelona, 95 %, previsto | sin paradas, mínimo y final **−93,8 %** (exigente −118,7 %): no llega. Plan con 2 paradas, **esperado igual con el Plan 02**: Gallur (`censo-2XQSM9OR0LVTTBHT8LMN`, Repsol, 180 kW, 2 cargadores) km 258,3, llega 10,4 % → carga 17,6 min hasta 58,9 % (35,0 kWh, 22,44 €); Fraga (`censo-JWTK8JHHUVJSAJE5EXVI`, Iberdrola, 180 kW, 8 cargadores) km 415,5, desvío 5,6 km, llega 10,0 % → 67,1 % en 21,7 min (41,1 kWh, 28,98 €). Total: conducir 328,0 min, cargar 39,3, desvíos 8,7, gestión 20, **6 h 36 min (395,9 min)**, **51,42 €**, llegada 14:35 con 10,0 % (`llegadaMs` 1797514556575); consumo 22,18 kWh/100 km, 112 km/h de media |
| Bilbao → Barcelona, exigente | plan de 2 paradas: Fontellas km 226,5 y Fraga km 415,5, 409,7 min, 63,40 €, llegada 10 % |
| Bilbao → Barcelona, margen 15 / 20 (copia del motor con el margen cambiado) | margen 15: Fontellas (`censo-UVWE8BUEVNUDRKPJBQND`) km 226,5 y Fraga, 401,8 min, 53,74 €, llegada 15 %. Margen 20: Cascante km 223 y Fraga, 409,1 min, 58,93 €, llegada 20 % |
| Bilbao → Burgos, 75 %, margen 10 | sin paradas: previsto llega con **16,8 %** (mínimo 16,8); exigente baja a **10,1 %**, que aún cumple el margen: es `sin_parar`, **no** `justo` |
| Bilbao → Burgos, 75 %, margen 15 (copia) | previsto llega con 16,8 % ≥ 15; exigente 10,1 % < 15: **`justo`** («Llegas sin parar, con 16 %»). Plan exigente: 1 parada, `zunder-pancorbo` (Pancorbo, AP-1 km 57, 340 kW, 4 cargadores) km 94,0, llega 35,9 % → 41,0 % en 1,9 min (2,71 €), llegada 15 %, 105,6 min |
| Bilbao → Burgos, 74,5 %, margen 10 | previsto 16,3 %, exigente 9,6 % (`justo`), pero su plan exigente es una sola parada (`burgos-arlanzon`, km 158,8) que sube de 10,3 a 10,9 %: demasiado frágil para un caso fijo |
| Solo Tesla (`tesla_app`), Barcelona | `sinPlan: "imposible"` (también con 90 % de velocidad y con 1 cargador en sitio) → `sin_itinerario` / `no_encadenan`; con «Todos los cargadores» sí hay plan (el de arriba, 395,9 min): la sugerencia 1 |
| Solo Zunder, Barcelona | `sinPlan: "pago"` → `filtro_sin_cargadores` |
| Barcelona con 300 kW y 4 cargadores | `sinPlan: "imposible"`; con 300 kW y 2 cargadores, 3 paradas (Fontellas, Zaragoza, Pallejà, IONITY) 420,7 min |
| Barcelona, `soc0` 12 % / 10 % o menos | 12 %: 4 paradas; 10 %, 9,5 % y 8 %: `"imposible"` hoy → con el Plan 02, `bajo_margen_al_salir` (`soc0` ≤ margen) |
| Barcelona ida y vuelta (17:00) | ida: las 2 paradas de arriba, llega con 10,0 %. Vuelta: carga en el destino (Marina Vela Capitania, Atlante, 120 kW, desvío 5,4 km) a 9,2 %, **por debajo del margen** (lo que prohíbe la decisión A); luego Fraga km 194,8 y Fontellas (IONITY Tudela Sur) km 383,5: 3 paradas, 447,4 min, 95,46 € |
| Bilbao → Burgos a 30 días | `meteoFuente: "normal"`, 10 peticiones de archivo, aviso «Más de 15 días: media de los últimos 10 años, orientativa» |

Para la aceptación 2 («Bilbao → Burgos, 75 %»): con las grabaciones y margen 10 **no sale `justo`** (el exigente deja un 10,1 %, 0,1 puntos por encima del margen); la forma que pide el plan («Llegas sin parar, con 16 %», con tiempo exigente un corto y una parada) **sí sale con margen 15 %**, y es robusta (el previsto queda 1,8 puntos por encima del margen y el exigente 4,9 por debajo). Ver «Decisiones que fija este contrato».

### Pruebas que fija este contrato

Las pruebas de aceptación del plan (§ 6) se escriben contra `Resultado` y las grabaciones de arriba. Al menos: (1) **`Resultado` es el único consumidor**: tarjeta, mapa, gráfico, tabla y línea de órdenes de un mismo trayecto dan las mismas cifras (paradas, horas, %, coste); (2) **ningún `*Pct` > 100** (y ningún texto con más de 100 %); (3) **la batería simulada no baja del margen en ningún punto** para 10, 15 y 20 % (salida, tramos, desvíos, llegada a cada cargador y destino); (4) `evaluarViaje` dos veces con las mismas entradas → `deepEqual`, avisos incluidos, y pasar de una hora con aviso a otra normal no deja el aviso; (5) 0 peticiones al recalcular y menos de 1 s; (6) `necesitaRed` por cada fila de sus reglas, con el reloj fijo; (7) migración de cada `pago` antiguo y de la primera visita; (8) estados `sin_parar` / `justo` / `con_paradas` / `sin_plan` / `fallo_datos` y cada `causa` con su `km` o sin él; (9) cada sugerencia, aplicada, da plan.

### Decisiones que fija este contrato (a confirmar por el principal)

1. **Aceptación 2.** Con las grabaciones, «Bilbao → Burgos, 75 %» con el margen por defecto (10) es `sin_parar`, no `justo` (con el tiempo exigente llega con 10,1 %). El caso `justo` de las pruebas (`tests/casos/plan02/`, `plan02_motor.test.mjs`) es el mismo viaje con **margen 15 %**, que es robusto y además ejercita el margen; el caso de `sin_parar` es 75 % con margen 10. Descartado por frágil: 74,5 % con margen 10.
2. `ocupantes` y `equipajeKg` van en `ajustes.viaje` (no piden red); el botón «Calcular» **siempre** vuelve a pedir ruta y meteo (previsión fresca) y solo los cambios de la franja usan `necesitaRed` / `previo`.
3. Las paradas a mano viven en `soloEsteViaje` (se vacían en cada «Calcular»), no se guardan, y el motor no modifica el conjunto que recibe.
4. `justo` solo existe con el escenario `previsto`; con el exigente activo, un trayecto que llega es `sin_parar`.
5. Decisión A: la ida sube a la **menor** llegada con la que la vuelta tiene plan (no a la que dé el menor tiempo total del viaje).
6. No se corrige la antigüedad de la previsión guardada: una pantalla abierta horas sigue con la meteo de su obtención (el reloj de la obtención es `obtenido.ahoraMs`).
