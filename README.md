# Urgencia: quién sigue y a quién se le pasó el tiempo

Servicio en TypeScript y Postgres para un servicio de urgencia ficticio. Recibe los eventos de cada persona, ordena la cola de espera, alerta cuando alguien excede su tiempo objetivo y pide boxes a un sistema de camas que responde lento y falla. Todos los datos son ficticios.

Este archivo basta para ejecutar y evaluar el proyecto. Como respaldo, [`DECISIONES.md`](DECISIONES.md) es la bitácora por etapa y [`PLAN.md`](PLAN.md), el plan de trabajo.

## Ejecutar el servicio

Requiere Docker.

```bash
docker compose up --build
```

Responde en `http://localhost:3000/salud`. En los registros aparecen mensajes como `Camas /estado: falló el intento 1 de 3`, incluso antes de cargar datos. Es lo esperado: el simulador tarda y falla a propósito.

Con el servicio en marcha, en otra terminal, carga los 311 eventos del desafío. Resultado: 298 aceptados, 9 duplicados y 4 rechazados. La respuesta detalla cada línea; `head` deja solo el resumen.

```bash
curl -s --data-binary @datos/eventos.jsonl http://localhost:3000/eventos/lote | head -c 76
```

Los datos son del 16-12-2026 y el servicio usa la hora actual si no se indica otra. Por eso hay dos recorridos: uno mira ese día y el otro pide boxes ahora.

Los datos se conservan entre reinicios. Para empezar con la base vacía: `docker compose down -v`.

### Recorrido 1: el 16-12-2026 al mediodía

Cola de las 12:00. Resultado: 25 personas, la primera es `PAC-204`.

```bash
curl "http://localhost:3000/cola?hora=2026-12-16T12:00"
```

Boxes ocupados a esa hora: 7, con 14 advertencias de choques.

```bash
curl "http://localhost:3000/boxes?hora=2026-12-16T12:00"
```

Tiempos excedidos por categoría. En esta consulta `camas` aparece en 0, porque ese día no se pidió ningún box. Las métricas agrupan por la categoría original y la cola ordena por la efectiva: en C2 esperan 3 personas según las métricas y 7 según la cola, porque 4 subieron desde C3.

```bash
curl "http://localhost:3000/metricas?hora=2026-12-16T12:00"
```

Alertas del día e historial de una persona:

```bash
curl http://localhost:3000/alertas
```

```bash
curl http://localhost:3000/personas/PAC-104
```

Total de alertas por tipo:

```bash
curl -s http://localhost:3000/alertas | grep -o '"tipo":"[a-z_]*"' | sort | uniq -c
```

Al cargar los datos hay 42 alertas: 11 de saturación y 31 de tiempo excedido. Unos 30 segundos después, la revisión periódica agrega 46 de tiempo excedido y varios escalamientos con fecha de hoy, por quienes siguen en la cola con días de espera. Para ver solo lo del 16-12, empieza con la base vacía y sin revisión periódica:

```bash
INTERVALO_REVISION_MS=0 docker compose up --build
```

### Recorrido 2: pedir boxes en vivo

Con la revisión periódica activa, como en el primer comando de esta sección, repite esto tres veces. Cada uno puede tardar hasta 9 segundos:

```bash
curl -i -X POST http://localhost:3000/asignaciones
```

Con la base vacía y los datos recién cargados, el resultado esperado es:

| Solicitud | Persona | Respuesta | Por qué |
|---|---|---|---|
| 1 | `PAC-290` | 201, `BOX-1` | Es la única en C1 |
| 2 | `PAC-204` | 202, pendiente por `box_ocupado` | Camas ofrece `BOX-2`, que sigue ocupado por `PAC-277`. El servicio lo detecta y no lo asigna (D11) |
| 3 | `PAC-221` | 201, `BOX-3` | |

Como camas falla al azar, una solicitud puede agotar sus 3 intentos y quedar pendiente por `camas_no_responde`. Suele pasar con la primera si se pide apenas se cargan los datos. Cuando camas responde en una revisión posterior, recibe su box sin pedirlo de nuevo.

Después, ver los boxes y los reintentos, esta vez sin `hora`:

```bash
curl http://localhost:3000/boxes
```

```bash
curl http://localhost:3000/metricas
```

El simulador entrega cada uno de sus 8 boxes una sola vez (S1). Desde ahí, toda solicitud queda pendiente por `sin_boxes`.

### Recorrido 3: camas caído

Va después del recorrido 2. Pausa camas y pide un box. Tras 9 segundos responde 202: `PAC-223` queda pendiente por `camas_no_responde`.

```bash
docker compose pause camas
```

```bash
curl -i -X POST http://localhost:3000/asignaciones
```

Mientras tanto, `GET /cola` sigue respondiendo. Reanuda camas:

```bash
docker compose unpause camas
```

En una de las revisiones siguientes, cada 30 segundos, `PAC-223` recibe su box, `BOX-4`, sin pedirlo de nuevo. Se ve en `GET /boxes`.

Con `docker compose stop camas` y `docker compose start camas` el resultado es distinto: el simulador olvida lo que asignó y vuelve a ofrecer boxes desde `BOX-1`. El servicio detecta que están en uso y no los asigna, así que la persona queda pendiente por `box_ocupado` (D11).

### Opciones

Son variables que van antes del comando. Por ejemplo, `MODO_RAPIDO=1 docker compose up --build`.

| Variable | Efecto | Valor inicial |
|---|---|---|
| `PUERTO_LOCAL` | Puerto del servicio en el equipo | `3000` |
| `INTERVALO_REVISION_MS` | Cada cuánto se registran atrasos y se reintentan los pendientes; con `0` no se hace | `30000` |
| `MODO_RAPIDO` | Con `1`, camas divide sus esperas por 10 | `0` |
| `BOXES` | Boxes que tiene camas | `8` |
| `SEMILLA` | Secuencia de esperas y fallas de camas | `1` |

## Ejecutar las pruebas

La batería completa, con Postgres: 182 pruebas en unos 12 segundos, más la construcción de las imágenes. Requiere Docker. Incluye siempre `--build`, para no probar una versión anterior del código:

```bash
docker compose run --build --rm pruebas
```

Usan un Postgres propio, en memoria, que queda encendido al terminar. Se apaga con `docker compose stop base_pruebas`.

Con `npm test` se ejecutan solo las 61 que no usan Postgres; las otras 121 aparecen como omitidas. Requiere Node.js 22.18 o posterior:

```bash
npm ci
npm test
```

## Arquitectura

```mermaid
flowchart LR
  T[Triage] -- eventos --> S[Servicio de urgencia]
  J[Jefe de turno] -- cola, alertas y asignaciones --> S
  S <--> P[(Postgres)]
  S -- "3 s de espera, 2 reintentos, clave por persona" --> C[Camas simulado]
```

| Ruta | Contenido |
|---|---|
| `src/reglas/` | Reglas R1 a R4 y R7, y ocupación de boxes. Funciones sin base ni reloj |
| `src/urgencia.ts` | Recepción, consultas y revisión periódica: une las reglas con la base |
| `src/asignacion.ts` | Solicitudes de box, pendientes y conciliación con camas |
| `src/camas.ts` | Conector con camas (R5) |
| `src/servidor.ts`, `src/rutas.ts` | API HTTP, con módulos de Node.js |
| `src/esquema.sql` | Tablas: `eventos`, `alertas`, `cambios` y `solicitudes_camas` |
| `simulador/` | Sistema de camas ficticio, según `datos/sistema_camas_simulado.md` |
| `pruebas/` | Pruebas de las reglas, y de la API con Postgres en `pruebas/base/` |

- **Los eventos son la fuente de verdad.** Los estados, la cola y los rechazos se calculan desde ellos en cada consulta. En las otras tablas queda lo que no se deduce de los eventos: alertas emitidas, escalamientos, situación de box e intentos con camas.
- **Las reglas son funciones puras.** Reciben eventos y una hora, y no conocen la base ni el reloj.
- **Las escrituras van de a una,** con un bloqueo de Postgres (`pg_advisory_xact_lock`). Dos solicitudes simultáneas no deciden con datos a medias.
- **La llamada a camas va fuera de la transacción.** Puede durar 9 segundos y no detiene la recepción de eventos. Al volver, se revisa de nuevo a la persona y al box antes de guardar.

## Modelo de estados

Cada persona tiene un **estado**, que solo cambia con eventos:

```mermaid
stateDiagram-v2
  [*] --> esperando_triage: llegada
  esperando_triage --> en_espera: triage
  en_espera --> en_atencion: inicio_atencion
  en_atencion --> egresada: alta u hospitalizacion
```

Un evento en otro orden se rechaza, pero se guarda y se ve en `GET /rechazos`. Si después llega el evento que faltaba, el rechazado pasa a ser válido (D1).

Mientras está `en_espera`, tiene además una **situación de box**, que cambia con las respuestas de camas y la ocupación de los boxes:

| Situación | Significado |
|---|---|
| `sin_solicitar` | Nadie ha pedido box para ella |
| `solicitando` | Hay una solicitud a camas en curso |
| `asignado` | Tiene box y espera que la atiendan |
| `pendiente` | No se pudo asignar, o su box lo ocupó otra persona. El motivo es `camas_no_responde`, `sin_boxes` o `box_ocupado` |

En las cuatro situaciones sigue en la cola, hasta su `inicio_atencion` (D6).

## API

| Endpoint | Qué hace |
|---|---|
| `POST /eventos` | Recibe un evento: 201 aceptado, 200 duplicado, 409 fuera de orden, 400 formato inválido |
| `POST /eventos/lote` | Recibe un evento por línea e informa el resultado de cada una |
| `GET /cola?hora=` | Cola ordenada, con espera, escalamiento, exceso y situación de box |
| `POST /asignaciones` | Pide box para la siguiente persona sin solicitud: 201 asignado, 202 pendiente, 404 si no hay a quién asignar |
| `GET /boxes?hora=` | Boxes ocupados y advertencias de choques |
| `GET /alertas` | Saturación, tiempo excedido, pendiente de box y reserva sin uso |
| `GET /rechazos` | Eventos fuera de orden, con su motivo |
| `GET /personas/{id}` | Estado e historial de cambios, con sus motivos |
| `GET /metricas?hora=` | Tiempos excedidos por categoría y reintentos con camas |
| `GET /salud` | 200 si la base responde y 503 si no |

Otros códigos: 404 si la ruta o la persona no existen, 413 si el cuerpo supera 10 MB y 500 ante un error interno, por ejemplo si la base no responde.

`hora` es opcional, con formato `2026-12-16T12:00`. Sin ella se usa la hora actual de Chile.

## Decisiones

**Guardar los eventos y no el estado actual.** Al guardar los eventos podemos reconstruir el estado correcto a partir de ellos. Esto es preferible a guardar solo el estado actual, porque así somos compatibles con la recepción de eventos fuera de orden. Por ejemplo, el alta de Ana llega antes que su inicio de atención: se rechaza, pero queda guardada. Cuando recibimos el evento que faltaba, su estado actual pasa a ser `egresada`. Si solo hubiéramos guardado el estado actual, sería `en_atencion`.

**Llamar a camas fuera de la transacción.** La llamada a camas va fuera de la transacción porque es un servicio de terceros: dentro, bloquearíamos las demás escrituras por el tiempo que demore en contestar cada llamado, y fallarían conexiones a la base por llegar al máximo. Con la llamada fuera, una transacción inicial marca a la persona como `solicitando` y termina. Luego llamamos a camas sin bloquear. Al volver, otra transacción verifica a la persona y el box antes de guardar, por si ya le iniciaron la atención o el box se ocupó.

**Una clave por persona al pedir box.** Utilizamos una clave distinta para cada paciente, y la misma en todos sus intentos. Así camas puede identificar si ya le asignó un box. Por ejemplo, si le asigna `BOX-3` a Luis pero falla antes de contestar, al reintentar responde otra vez `BOX-3`. Si cada intento usara una clave distinta, camas interpretaría cada llamado como una solicitud nueva y podría asignarle un segundo box.

**Quien queda pendiente de box sigue en la cola.** Si Eva, al quedar pendiente, saliera de la cola, el sistema no tendría manera de asignarle un box cuando camas vuelva. Al volver, los boxes se reparten entre los pendientes por categoría efectiva y, a igual categoría, por mayor tiempo de espera, con desempate por hora de llegada.

Las 13 decisiones del plan, en breve:

**Eventos y tiempo**

| | Decisión | Qué resuelve |
|---|---|---|
| D1 | Todo evento con formato válido se guarda y el estado se recalcula por `fecha_hora` | Un evento rechazado pasa a ser válido si llega el que faltaba |
| D2 | La cola se calcula a la hora que indique la consulta | Se puede revisar cualquier momento del día |
| D3 | Cada 30 segundos se registran atrasos y escalamientos, y se reintentan los pendientes | Los atrasos quedan registrados aunque no llegue ningún evento |
| D4 | La saturación cuenta la categoría ya escalada y solo avanza | Un evento tardío no emite alertas de horas ya revisadas |

**Asignación de box**

| | Decisión | Qué resuelve |
|---|---|---|
| D5 | El jefe de turno pide «asignar al siguiente»: la primera persona sin solicitud | La persona correcta sale de la cola, no de una elección manual |
| D6 | Con box asignado o pendiente se sigue en la cola hasta el `inicio_atencion` | Nadie se pierde |
| D7 | Una clave por persona, igual en todos los intentos | Reintentar no entrega un segundo box |
| D8 | Los pendientes se reintentan por orden de la cola, hasta la primera falla | Con camas caído no se insiste por cada persona |
| D9 | Hay tres motivos de pendiente, y se alerta solo si el motivo es nuevo | Una espera larga no llena la lista de alertas |

**Ocupación de box**

| | Decisión | Qué resuelve |
|---|---|---|
| D10 | Un box está ocupado si lo asignó el servicio o lo informó un `inicio_atencion` | El servicio sabe lo que camas no puede saber |
| D11 | Si camas ofrece un box ocupado, no se asigna | No hay dos personas asignadas al mismo box |
| D12 | Si un evento contradice la ocupación, vale el más reciente y se advierte en `GET /boxes` | Los datos reales mandan y el choque queda visible |
| D13 | Al volver camas, se leen sus reservas antes de pedir más | Se recupera un box asignado que nadie alcanzó a oír |

## Si camas queda caído dos horas en un turno de noche

- **El servicio sigue funcionando.** Recibe eventos, ordena la cola, escala y alerta. La llamada a camas ocurre fuera de la transacción, así que no detiene lo demás.
- **Nadie se pierde.** Cada solicitud agota sus 3 intentos en 9 segundos como máximo. La persona queda `pendiente`, con una sola alerta, y sigue en la cola.
- **La atención puede continuar.** Si alguien entra a un box, su `inicio_atencion` se registra igual.
- **Al volver, se recupera solo.** Cada 30 segundos se leen las reservas de camas (`GET /estado`). Si camas había asignado un box sin que el servicio alcanzara a oírlo, se usa ese. Los demás pendientes se reintentan en el orden que tenga la cola en ese momento.
- **También si el servicio se reinicia durante la caída.** Las solicitudes que quedaron a medias se retoman con la misma clave, que hace que camas devuelva el mismo box y no otro.

Está probado con 20 semillas en `pruebas/base/caida.test.ts` y, con reinicio, en `pruebas/base/casos.test.ts`.

## Supuestos

El contrato de camas deja tres vacíos:

- **S1. No se le puede avisar que un box se ocupó o se liberó.** No se extendió el contrato. El servicio lleva su propia ocupación desde los eventos y no asigna un box ocupado, aunque camas lo ofrezca.
- **S2. No define qué responde sin boxes libres.** El simulador responde HTTP 409, y el conector no lo reintenta.
- **S3. No aclara si el error 503 ocurre antes o después de asignar.** Se simulan ambos casos. Reintentar es seguro porque la clave es la misma.

Además se asume una sola visita por persona (D7) y que las horas de los eventos son de Chile.

## Límites conocidos

**Eventos y alertas**
- **Un evento tardío no borra lo ya registrado.** Si contradice un escalamiento o una alerta de tiempo excedido, ambos se conservan como constancia de lo que se sabía. `GET /cola` y `GET /metricas` sí se corrigen, porque se calculan desde los eventos.
- **La saturación solo se evalúa al recibir un evento.** La revisión periódica no la emite: si alguien sube a C3 por el paso del tiempo, la alerta sale con el evento siguiente.
- **La saturación solo avanza.** Un evento con una hora futura errónea puede emitir una alerta y bloquear las siguientes hasta una hora después de esa hora.
- **Una visita por `paciente_id`** (D7). Una segunda llegada de la misma persona se rechaza.

**Boxes**
- **Los datos traen choques de box.** Al final del archivo hay 18 personas `en_atencion`, pero solo `BOX-2` figura ocupado, por `PAC-277`. En los demás boxes entró después otra persona que ya egresó, y vale el inicio más reciente (D12). Los 33 choques se ven en las advertencias de `GET /boxes`.
- **Pendiente sin plazo.** Camas siempre devuelve el mismo box a la misma persona. Si está ocupado, sigue pendiente hasta que se libere o la atiendan en otro.
- **Una solicitud nueva puede adelantarse a un pendiente.** `POST /asignaciones` solo elige entre personas `sin_solicitar`. Si se libera un box entre dos revisiones, puede recibirlo alguien que está más atrás en la cola.

**Operación**
- **Una sola instancia del servicio.** Las solicitudes en curso se anotan en memoria, y todas las escrituras pasan por un mismo bloqueo.
- **Reintentos a intervalo fijo.** Los pendientes se revisan cada 30 segundos, sin alargar la espera si camas sigue caído.
- **Volumen.** Las consultas leen los eventos guardados. Sirve para miles; con años de datos habría que archivar los antiguos.

Los demás están en `DECISIONES.md`, por etapa.

## Cómo se probó

- **Criterios de aceptación:** CA1 a CA6, y los resultados de `datos/ejemplos_aceptacion.json`: la cola de las 12:00, los duplicados, los rechazos y las 11 alertas de saturación del día.
- **Casos difíciles, cada uno con 20 semillas:** eventos mezclados al azar, dos solicitudes simultáneas, camas caído dos horas y reinicio del servicio durante la caída.
- **Errores introducidos a propósito** en el código, para comprobar que las pruebas los detectan. Los resultados están en `DECISIONES.md`.
- **Servicio real en Docker,** con esperas reales, reinicios y camas detenido.

## Uso de IA

**Qué hizo la IA.** Claude Code propuso diseños, escribió el código, el simulador y las pruebas, ejecutó las validaciones y redactó la documentación. Las cuatro decisiones explicadas arriba y esta sección parten de mis respuestas; la IA ajustó su redacción. Además usé otros agentes, con criterio de análisis, para evaluar en cada etapa el plan, el progreso y los desvíos, e identificar puntos en los que mejorar cada entregable y su coherencia.

**Qué hice yo.** Aprobé los diseños y el cierre de cada etapa. Destaco cuatro aportes:
- Propuse la regla de saturación ante eventos tardíos.
- Elegí calcular el historial desde los eventos, después de pedir evidencia.
- Cuestioné un cambio de esquema, que se simplificó.
- Planteé los tres casos difíciles del paso 4.5. Uno mostró un defecto, ya corregido.

**Cómo comprobé el resultado.** Me basé en la evidencia de las pruebas y de ejecuciones con los datos de prueba, que simulan los escenarios.

El detalle por etapa está en `DECISIONES.md`.

## Licencias

| Componente | Uso | Licencia |
|---|---|---|
| `pg` 8.23.1 | Cliente de Postgres. Es la única dependencia directa en ejecución | MIT |
| `typescript` 7.1.2 | Revisión de tipos | Apache-2.0 |
| `@types/node` 22.20.8 y `@types/pg` 8.23.1 | Tipos | MIT |
| Imagen `node:22-alpine` | Ejecución | Node.js: MIT. Incluye Alpine Linux, con licencias propias |
| Imagen `postgres:16` | Base de datos | PostgreSQL License. Incluye Debian, con licencias propias |

Las dependencias indirectas tienen licencia MIT, ISC o Apache-2.0, según `package-lock.json`.

Los archivos de `datos/` pertenecen a UC CHRISTUS y sus datos son 100 % ficticios. Se incluyen solo para resolver y evaluar el desafío; no se deben reproducir ni distribuir con otros fines sin su autorización.

El código propio se publica para la evaluación del desafío, sin licencia abierta.
