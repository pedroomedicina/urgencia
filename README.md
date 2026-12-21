# Urgencia: quién sigue y a quién se le pasó el tiempo

Servicio en TypeScript y Postgres para un servicio de urgencia ficticio. Recibe los eventos de cada persona, ordena la cola de espera, alerta cuando alguien excede su tiempo objetivo y pide boxes a un sistema de camas que responde lento y falla. Todos los datos son ficticios.

Las decisiones numeradas (D1 a D13) y los supuestos (S1 a S3) están en [`PLAN.md`](PLAN.md). El registro por etapa, con lo que hizo la IA y lo que se corrigió, está en [`DECISIONES.md`](DECISIONES.md).

## Ejecutar el servicio

Requiere Docker.

```bash
docker compose up --build
```

Responde en `http://localhost:3000/salud`. Con el servicio en marcha, en otra terminal:

1. Cargar los 311 eventos del desafío. Resultado: 298 aceptados, 9 duplicados y 4 rechazados.

   ```bash
   curl --data-binary @datos/eventos.jsonl http://localhost:3000/eventos/lote
   ```

2. Ver la cola de las 12:00. Resultado: 25 personas, la primera es `PAC-204`.

   ```bash
   curl "http://localhost:3000/cola?hora=2026-12-16T12:00"
   ```

3. Pedir un box para la siguiente persona de la cola y ver quién ocupa cada uno.

   ```bash
   curl -X POST http://localhost:3000/asignaciones
   ```

   ```bash
   curl http://localhost:3000/boxes
   ```

4. Ver las alertas y las métricas.

   ```bash
   curl http://localhost:3000/alertas
   ```

   ```bash
   curl "http://localhost:3000/metricas?hora=2026-12-16T12:00"
   ```

Para detenerlo y borrar sus datos: `docker compose down -v`.

**Qué puede llamar la atención**
- **Días de espera.** Sin `hora` se usa la actual, y los datos son del 16-12-2026. Por eso la revisión periódica alerta por todas las personas que siguen en la cola.
- **Personas pendientes.** El simulador entrega cada uno de sus 8 boxes una sola vez, porque su contrato no permite avisarle que uno se liberó (S1). Después, toda solicitud queda pendiente por `sin_boxes`. También puede ofrecer un box que los datos muestran ocupado: el servicio no lo asigna y la persona queda pendiente por `box_ocupado`.

**Opciones**, como variables antes del comando. Por ejemplo, `MODO_RAPIDO=1 docker compose up --build`.

| Variable | Efecto | Valor inicial |
|---|---|---|
| `PUERTO_LOCAL` | Puerto del servicio en el equipo | `3000` |
| `INTERVALO_REVISION_MS` | Cada cuánto se registran atrasos y se reintentan los pendientes; con `0` no se hace | `30000` |
| `MODO_RAPIDO` | Con `1`, camas divide sus esperas por 10 | `0` |
| `BOXES` | Boxes que tiene camas | `8` |
| `SEMILLA` | Secuencia de esperas y fallas de camas | `1` |

Para ver qué pasa si camas se cae: `docker compose stop camas`. Para que vuelva: `docker compose start camas`.

## Ejecutar las pruebas

Todas, con Postgres. Requiere Docker. Son 182 y tardan unos 12 segundos, sin contar la descarga y construcción de las imágenes:

```bash
docker compose run --build --rm pruebas
```

Usan un Postgres propio, en memoria, que queda encendido al terminar. Se apaga con `docker compose stop base_pruebas`.

Solo las que no usan la base (61; las demás se omiten). Requiere Node.js 22.18 o posterior:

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

Se guardan los eventos, no el estado actual. Los estados, la cola y los rechazos se calculan desde ellos en cada consulta. En las otras tablas queda lo que no se deduce de los eventos: alertas emitidas, escalamientos, situación de box e intentos con camas.

## Modelo de estados

Cada persona tiene un **estado**, que solo cambia con eventos:

```mermaid
stateDiagram-v2
  [*] --> esperando_triage: llegada
  esperando_triage --> en_espera: triage
  en_espera --> en_atencion: inicio_atencion
  en_atencion --> egresada: alta u hospitalizacion
```

Cualquier otro orden se rechaza, se guarda y se ve en `GET /rechazos`. Si después llega el evento que faltaba, el rechazado pasa a ser válido (D1).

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

`hora` es opcional, con formato `2026-12-16T12:00`. Sin ella se usa la hora actual de Chile.

## Decisiones

<!-- PENDIENTE 5.2: lo escribe la persona responsable. -->

## Si camas queda caído dos horas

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

- **Pendiente sin plazo.** Camas siempre devuelve el mismo box a la misma persona. Si está ocupado, sigue pendiente hasta que se libere o la atiendan en otro.
- **Orden al liberarse un box.** Una solicitud nueva puede recibirlo antes que un pendiente que está más adelante en la cola, si llega antes de la revisión periódica.
- **Una sola instancia del servicio.** Las solicitudes en curso se anotan en memoria.
- **Volumen.** Cada consulta lee los eventos guardados. Sirve para miles; con años de datos habría que archivar los antiguos.
- **Saturación.** Se evalúa al llegar un evento. Si alguien sube a C3 por el paso del tiempo, la alerta sale con el evento siguiente.

Los demás están en `DECISIONES.md`, por etapa.

## Cómo se probó

- **Criterios de aceptación:** CA1 a CA6, y los resultados de `datos/ejemplos_aceptacion.json`: la cola de las 12:00, los duplicados, los rechazos y las 11 alertas de saturación del día.
- **Casos difíciles, cada uno con 20 semillas:** eventos mezclados al azar, dos solicitudes simultáneas, camas caído dos horas y reinicio del servicio durante la caída.
- **Errores introducidos a propósito** en el código, para comprobar que las pruebas los detectan. Los resultados están en `DECISIONES.md`.
- **Servicio real en Docker,** con esperas reales, reinicios y camas detenido.

## Uso de IA

<!-- PENDIENTE 5.2: lo escribe la persona responsable. -->

## Licencias

| Componente | Uso | Licencia |
|---|---|---|
| `pg` 8.23.1 | Cliente de Postgres, única dependencia directa en ejecución | MIT |
| `typescript` 7.1.2 | Revisión de tipos | Apache-2.0 |
| `@types/node` 22.20.8 y `@types/pg` 8.23.1 | Tipos | MIT |
| Imagen `node:22-alpine` | Ejecución | Node.js: MIT. Incluye Alpine Linux, con licencias propias |
| Imagen `postgres:16` | Base de datos | PostgreSQL License. Incluye Debian, con licencias propias |

Las dependencias indirectas tienen licencia MIT, ISC o Apache-2.0, según `package-lock.json`. Los archivos de `datos/` son material del desafío.

El código propio se publica para la evaluación del desafío, sin licencia abierta.
