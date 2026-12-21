# Decisiones y uso de IA

Registro por etapa: qué se decidió, qué hizo la IA, qué se corrigió y cómo se validó. Las decisiones sobre las reglas (D1 a D13) están en `PLAN.md`.

## Etapa 0. Base

**Decisiones**
- **TypeScript sin compilación previa.** Node.js 22 ejecuta los archivos `.ts` directamente. TypeScript solo revisa los tipos, antes de cada ejecución de las pruebas.
- **Pocas dependencias.** La única en ejecución es `pg`, el cliente de Postgres. El servidor HTTP y las pruebas usan módulos de Node.js.
- **Base sin contraseña.** Postgres solo es accesible desde la red interna de Docker, así que el repositorio no contiene claves.
- **`/salud` consulta la base.** Responde 503 si la base no responde, y el servicio sigue funcionando.

**Qué hizo la IA:** escribió el código, la configuración y las pruebas de esta etapa, y ejecutó las validaciones.

**Qué se corrigió:** se sacó del repositorio la copia del enunciado, que pertenece a UC CHRISTUS, y la entrega cambió de un ZIP a un repositorio.

**Cómo se validó**
- `npm test`: revisión de tipos y 3 pruebas correctas.
- `docker compose up --build`: el servicio y Postgres quedan funcionando.
- Base detenida: `/salud` responde 503. Base iniciada de nuevo: responde 200 sin reiniciar el servicio.
- Un error de tipos introducido a propósito hace fallar la revisión.

## Etapa 1. Reglas

La persona responsable confirmó D1, D2 y D4 antes de empezar.

**Decisiones de detalle** (no estaban en el plan; las propuso la IA)
- **Reglas sin base ni reloj.** Son funciones que reciben eventos y una hora de corte. Están en `src/reglas/`.
- **Mismo minuto, misma persona:** los eventos se ordenan según el proceso (llegada, triage, inicio de atención, egreso). Los datos no traen este caso.
- **Empate en la cola:** a igual categoría y espera, va primero quien llegó antes; si persiste, decide el código de la persona.
- **Saturación con varios eventos en un minuto:** se evalúa una vez, con todos ya aplicados. Así no influye el orden en que se reciben.
- **Tiempo excedido:** se mide sobre el objetivo de la categoría original, también si la persona escaló.
- **`event_id` repetido con otro contenido:** vale el primero recibido. En los datos, las 9 repeticiones son idénticas.

**Límites conocidos**
- La saturación solo se evalúa cuando hay un evento (D4). Si alguien sube a C3 por el paso del tiempo, la alerta sale con el evento siguiente.
- El enunciado no tiene un evento para quien se va sin ser atendido. Un alta sin inicio de atención se rechaza y la persona sigue en la cola.

**Qué hizo la IA:** escribió las reglas y las pruebas, y ejecutó las validaciones.

**Qué se corrigió:** la IA introdujo 13 errores a propósito en una copia del código y las pruebas detectaron 11. Reforzó las pruebas para detectar los otros dos, ambos sobre eventos en el mismo minuto.

**Cómo se validó**
- `npm test`: revisión de tipos y 27 pruebas correctas, con CA1 a CA4.
- A las 12:00: 161 eventos, 5 duplicados, los 4 rechazos y la cola de 25 personas, iguales a lo esperado.
- Día completo: coinciden las 11 alertas de saturación.
- 200 mezclas al azar del archivo: mismos estados, rechazos, cola y alertas que en orden. Fue una comprobación puntual; la prueba permanente corresponde al paso 4.1.

**Revisión de la persona responsable (paso 1.5):** repasó las funciones principales con la guía de la IA y explicó con sus palabras el orden de CA1, el escalamiento, el evento tardío y la repetición de la alerta de saturación. Aprobó la etapa y estos detalles: el desempate en la cola, el orden dentro de un mismo minuto, la medida del tiempo excedido y la regla del `event_id` repetido.

## Etapa 2. Persistencia y API

La IA propuso este diseño y la persona responsable lo aprobó antes de escribir código, con los ajustes a D3 y D4 en `PLAN.md`.

**Idea central.** Se guardan los eventos, no el estado actual. La cola y los estados se calculan desde ellos con las reglas de la etapa 1. Un reinicio no pierde nada y un evento tardío se resuelve al recalcular (D1).

**Tablas**

| Tabla | Qué guarda | Evita repetidos con |
|---|---|---|
| `eventos` | Todo evento con formato válido, aunque esté fuera de orden, con su hora y número de recepción | `event_id` único |
| `cambios` | Lo que no se deduce de los eventos: por ahora, los escalamientos con su motivo; solo se agregan filas | Un escalamiento por persona |
| `alertas` | Saturación y tiempo excedido | Un tiempo excedido por persona; saturación cada 60 minutos |

**Endpoints**

| Endpoint | Qué hace |
|---|---|
| `POST /eventos` | Recibe un evento y responde `aceptado`, `duplicado` o `rechazado`, con el motivo |
| `POST /eventos/lote` | Recibe un archivo con un evento por línea y responde línea por línea |
| `GET /cola?hora=` | Cola ordenada, con espera, escalamiento y minutos excedidos |
| `GET /alertas` | Alertas emitidas |
| `GET /rechazos` | Eventos fuera de orden en este momento, con su motivo |
| `GET /personas/{id}` | Estado actual e historial de una persona |

**Decisiones**
- **Sin framework web.** Son seis rutas. El esfuerzo está en las reglas y en el conector, y hay menos dependencias que explicar. Cambiarlo después solo afectaría a la capa HTTP.
- **Códigos HTTP:** 201 aceptado, 200 duplicado, 409 fuera de orden (queda guardado) y 400 con formato inválido (no se guarda).
- **Hora actual:** la de Chile, porque los eventos vienen sin zona horaria.
- **Saturación en vivo:** se evalúa al recibir cada evento, porque no se puede saber si llegará otro del mismo minuto. El cálculo de la etapa 1 espera a que termine el minuto y puede diferir si en uno mismo entra una persona a C3 y sale otra.
- **Saturación, solo hacia adelante:** los 60 minutos se cuentan desde la última alerta. Un evento tardío actualiza estados y cola, pero no emite alertas anteriores a la última. La persona responsable notó que el diseño de la IA no definía este caso y propuso esta regla, junto con usar una sola función para contar C3 en las etapas 1 y 2.
- **Atrasos entre revisiones:** se registran también al recibir un `inicio_atencion`. Al cargar el archivo de una vez, la revisión periódica no vería a 31 personas que excedieron su tiempo y ya fueron atendidas.
- **Historial derivado:** los cambios de estado se calculan desde `eventos` y no se copian en `cambios`. La persona responsable planteó tres opciones (derivar, recalcular filas guardadas o una bitácora que no se corrige) y eligió esta después de pedir evidencia.
- **Reloj de la revisión periódica:** la hora actual se puede reemplazar en las pruebas y el intervalo se configura con `INTERVALO_REVISION_MS`; con 0 se desactiva. La persona responsable notó que, con el reloj real, los datos del 16-12 generarían unas 40 alertas al cargarlos. No hay un endpoint para revisar a una hora elegida, porque dejaría registradas alertas que no ocurrieron.
- **Pruebas:** `npm test` sigue sin Docker. `docker compose run --rm pruebas` ejecuta todas, incluidas las que usan Postgres.

**Comprobado antes de programar,** con un prototipo: evaluar en vivo el archivo en su orden da las mismas 11 alertas. Con los eventos desordenados hasta unos 10 lugares da entre 9 y 11. Con 20 mezclas totales da entre 1 y 3, porque una alerta tardía bloquea las anteriores; los estados y la cola no se ven afectados.

El historial derivado se probó con el archivo en orden, 200 desórdenes leves y 200 mezclas totales. Nunca contradijo al estado ni a los rechazos, y fue siempre idéntico. La bitácora sin correcciones mostró una llegada luego rechazada (`EV-0111`) en 89 de las 200 mezclas totales; en los demás casos no hubo diferencia.

**Límites conocidos**
- Un escalamiento registrado se conserva aunque un evento tardío lo contradiga.
- Cada consulta lee todos los eventos guardados. Para cientos o miles es rápido; con años de datos habría que archivar los antiguos.
- Un evento tardío puede emitir una alerta de saturación atrasada si la última es aún más antigua. Se distingue porque se guardan la hora del evento y la de registro.
- Un evento con una hora futura errónea puede emitir una alerta y bloquear las siguientes hasta una hora después de esa hora.

**Qué hizo la IA:** escribió el código, las tablas y las pruebas, y ejecutó las validaciones.

**Qué se corrigió**
- Las pruebas con Postgres quedaban colgadas: la base temporal se intentaba borrar con el servicio aún conectado. Ahora primero se detiene el servicio, y cada prueba tiene un tiempo máximo.
- La IA introdujo 10 errores a propósito en el código nuevo y las pruebas detectaron 7. Agregó dos pruebas, para eventos tardíos y para ingresos simultáneos, que detectan otros dos. El décimo no cambia ningún resultado; la prueba escrita para él no comprobaba nada y se quitó.

**Cómo se validó**
- `docker compose run --build --rm pruebas`: revisión de tipos y 56 pruebas correctas.
- Servicio real en Docker, con el archivo completo: 298 eventos aceptados, 9 duplicados y 4 rechazados. La cola de las 12:00 y las 11 alertas de saturación son las esperadas.
- Reenviar el archivo, reiniciar el servicio y reiniciar la base no cambió ninguna respuesta de las consultas probadas.
- Con la base detenida, las consultas responden 500; al volver la base, funcionan sin reiniciar el servicio.

**Revisión de la persona responsable:** repasó el código con la guía de la IA y respondió un cuestionario de cinco preguntas sobre el diseño: estado calculado desde los eventos, escrituras simultáneas, rechazo con guardado, caída de la base a mitad de una escritura y revisión periódica con el servicio apagado. Después aprobó la etapa.
