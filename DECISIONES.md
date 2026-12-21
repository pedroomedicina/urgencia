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

## Etapa 3. Camas

Antes de programar, la IA planteó cuatro puntos que el plan no definía, con mediciones de tres de ellos en un prototipo desechable. La persona responsable pidió ejemplos de qué resolvía cada uno y aprobó tres. En el cuarto, el cambio de esquema, cuestionó la propuesta y el diseño se simplificó.

**Decisiones**
- **La llamada a camas va fuera de la transacción.** Con camas caído, una llamada dura 9 segundos. Dentro de la transacción, 11 de 20 eventos enviados en ese lapso terminaron en error; fuera, ninguno, y el más lento tardó 0,07 s. Una transacción corta marca a la persona como `solicitando`, se llama a camas y otra guarda el resultado.
- **Al volver de camas se revisa todo de nuevo.** Durante la llamada la persona pudo iniciar atención, o el box pudo ocuparse.
- **Situación `solicitando`.** Evita que dos solicitudes simultáneas elijan a la misma persona. Si el servicio se detiene a mitad de una llamada, la revisión periódica la retoma con la misma clave.
- **Una falla no reemplaza un motivo confirmado** (ajusta D9). En una simulación, una persona pendiente por `sin_boxes` producía unas 41 alertas por hora, porque camas falla a menudo. Con esta regla produce cerca de 1.
- **Las advertencias de D12 se calculan** y se ven en `GET /boxes`. Una advertencia desaparece si llega el alta que faltaba. En `/alertas` queda lo que exige actuar.
- **Esquema sin migraciones.** La IA propuso ejecutar `ALTER` en cada inicio. La persona responsable preguntó si no convenía una migración, ya que el servicio no está en producción y solo tendría datos de prueba. Se comprobó que su base no tenía ni tablas, así que se modificó `esquema.sql` directamente. Una base creada con la etapa 2 se debe recrear con `docker compose down -v`.

**Endpoints nuevos**

| Endpoint | Qué hace |
|---|---|
| `POST /asignaciones` | Pide box para la siguiente persona. Responde 201 si queda asignado, 202 si queda pendiente y 404 si no hay a quién asignar |
| `GET /boxes?hora=` | Boxes ocupados y advertencias de choques |

`GET /cola` agrega la situación de box de cada persona, y `GET /personas/{id}` la incluye en el historial.

**Decisiones de detalle** (las propuso la IA)
- **`GET /estado` usa el mismo límite y los mismos reintentos** que la asignación. El contrato no dice si también tarda y falla; el simulador supone que sí.
- **Conciliar en cada revisión.** Se leen las reservas de camas antes de reintentar. Así no hace falta detectar cuándo volvió, y una asignación que nadie alcanzó a oír se recupera sin pedir otra.
- **Una respuesta inesperada cuenta como falla:** contenido ilegible, un box vacío o un box para otra persona.
- **Los 3 intentos son seguidos,** sin pausa entre ellos. Los pendientes se vuelven a intentar en la revisión siguiente.
- **Choque en un box:** si dos personas coinciden, el box queda libre cuando egresa la que entró último, aunque falte el egreso de la otra.

**Límites conocidos**
- **Pendiente sin plazo:** la clave es una por persona, así que camas siempre le devuelve el mismo box. Si está ocupado y nadie registra el alta, la persona sigue pendiente hasta que se libere o la atiendan en otro.
- **Orden al liberarse un box:** D5 elige entre las personas sin solicitud. Si se libera un box justo antes de una solicitud nueva, puede recibirlo alguien que está detrás de un pendiente.
- **Camas no sabe qué boxes se liberan** (S1). El simulador entrega cada box una vez y después responde que no quedan. Al reiniciarlo olvida sus asignaciones y puede ofrecer un box en uso; el servicio lo detecta y no lo asigna (D11).
- **Una sola instancia del servicio.** Las solicitudes en curso se anotan en memoria. Con dos instancias, una podría dejar pendiente una solicitud que la otra aún espera; la clave evita un segundo box.

**Qué hizo la IA:** escribió el prototipo, el simulador, el conector, el código y las pruebas, y ejecutó las validaciones.

**Qué se corrigió**
- Los reintentos usaban la hora en que empezó la revisión. Como pueden tardar minutos, no veían los eventos posteriores y podían asignar un box recién ocupado. Lo detectó la IA al releer su código; ahora cada paso usa la hora de ese momento.
- La IA introdujo 22 errores a propósito y las pruebas detectaron 19. Agregó tres pruebas para los otros: la clave repetida entre solicitudes distintas, un inicio de atención con hora futura y dos reintentos simultáneos.

**Cómo se validó**
- `docker compose run --build --rm pruebas`: revisión de tipos y 93 pruebas correctas, con CA5 y CA6.
- Asignación tardía: camas asigna después del límite en los tres intentos, la persona queda pendiente y termina con ese mismo box.
- La ocupación calculada muestra los 33 choques de box que traen los datos, 14 de ellos hasta las 12:00.
- Servicio real en Docker, con esperas reales: una solicitud agotó sus intentos en 9 segundos y después obtuvo box. Con camas detenido, el servicio siguió respondiendo y la persona quedó pendiente. Al reiniciar camas, ofreció un box ya asignado y el servicio lo rechazó.

**Revisión de la persona responsable (paso 3.5):** recorrió el conector y la asignación con la guía de la IA y respondió cuatro preguntas con sus palabras: por qué una asignación tardía no entrega dos boxes, por qué se reintenta un 503 y no un 409, qué pasa si el box se ocupa durante la llamada y qué pasa si camas queda caído dos horas. En la segunda, la IA precisó que un 503 no asegura que camas no haya asignado; reintentar es seguro por la clave. Después aprobó la etapa.

## Etapa 4. Casos difíciles

La persona responsable pidió incluir las métricas (4.4), que eran omitibles, y ver su diseño antes de programarlas. También planteó tres puntos heredados de la etapa 3: la doble fuente de hora en `revisar`, el control `liberar` del simulador y el tiempo de las pruebas con 20 semillas. La IA propuso una respuesta para cada uno y la persona responsable las aprobó.

**Decisiones**
- **Una sola fuente de hora en la revisión.** La hora de `revisar` es opcional y en el servicio siempre es la del reloj. Se mantuvo el parámetro para no cambiar 19 llamadas en pruebas ya aprobadas.
- **`liberar` conserva la clave.** El contrato dice que una clave ya vista devuelve el mismo box, así que el simulador no la olvida. Regla para las pruebas: liberar un box solo después del egreso de quien lo ocupó. Si no, puede salir una alerta de reserva que ya no es cierta.
- **Tiempos excedidos calculados desde los eventos,** igual que la cola. Un evento tardío los corrige.
- **Reintentos guardados** en la tabla `solicitudes_camas`, porque no se deducen de los eventos. Cada solicitud de box guarda su número de intentos en la misma transacción que el resultado. Las consultas a `/estado` no se cuentan: son hasta 120 por hora y taparían a las demás.
- **Base solo para pruebas,** en memoria y sin asegurar la escritura a disco. Las pruebas ya no usan el Postgres del servicio.

**Endpoint nuevo:** `GET /metricas?hora=` entrega, por categoría, personas atendidas y en espera, cuántas excedieron su tiempo y el mayor exceso. De camas entrega solicitudes, respuestas al primer intento, reintentos y solicitudes sin respuesta.

**Pruebas con 20 semillas**
- **4.1:** el archivo mezclado al azar da los mismos estados, rechazos, cola y boxes que en orden, en las reglas y por la API. No se comparan las alertas de saturación, que sí dependen del orden de recepción (etapa 2).
- **4.2:** dos solicitudes simultáneas eligen a personas distintas y terminan con boxes distintos.
- **4.3:** camas cae de 03:00 a 05:00. Siguen entrando eventos, escalamientos y alertas, y cada pendiente alerta una sola vez. Al volver, los boxes se entregan en el orden de la cola de ese momento, no en el de las solicitudes. La prueba revisa cada 5 minutos simulados, no cada 30 segundos.
- **4.5:** el servicio se reinicia mientras camas está caído (ver abajo).
- La semilla fija la secuencia de respuestas de camas, y estas son inmediatas o claramente tardías. Así el resultado no depende de la velocidad del equipo.

**Casos de la persona responsable (paso 4.5).** Propuso tres, como ideas sin validar, y la IA los comprobó antes de escribir pruebas permanentes. Los tres se cumplían.
- **Caída y reinicio encadenados.** El servicio se detiene con solicitudes en curso, camas asigna un box que nadie oye y al volver no debe entregarse otro. La IA lo amplió a tres personas: una con reserva, una cuya solicitud nunca llegó y una que ya fue atendida en otro box. Se prueba con 20 semillas.
- **Inicio de atención tardío en otro box.** El box asignado queda libre, hay una advertencia y se alerta una sola vez por la reserva sin uso.
- **Box perdido y recuperado.** Si otra persona ocupa el box asignado y luego egresa, quien lo perdió lo recupera en la revisión siguiente, sin otra alerta ni otra solicitud.

El primer caso mostró un defecto: tras un reinicio, la revisión alertaba por las solicitudes interrumpidas antes de leer las reservas de camas, y avisaba por alguien que ya tenía box. La persona responsable aprobó la corrección: primero se leen las reservas y se reintenta, y solo se alerta por quien sigue sin box.

**Límites conocidos**
- La advertencia de box distinto dice «tenía asignado» aunque el inicio de atención, recibido tarde, sea anterior a la asignación.
- Una solicitud interrumpida por un reinicio no se cuenta en las métricas.
- Las métricas de camas son totales hasta una hora. Para ver un período hay que restar dos consultas.

**Qué hizo la IA:** escribió las pruebas, las métricas y los cambios, y ejecutó las validaciones y mediciones.

**Qué se corrigió**
- La prueba de la caída esperaba un orden equivocado: Luis también escalaba y quedaba delante de Ana. La regla estaba bien; se corrigió la prueba, que era nueva.
- Las pruebas nuevas llegaron a usar 81 de las 100 conexiones de Postgres. Se limitó cuántas corren a la vez y ahora usan unas 36.
- El límite de 60 segundos también se aplica a cada archivo de pruebas, no solo a cada prueba. Por eso las de 20 semillas están en archivos separados.

**Cómo se validó**
- `docker compose run --build --rm pruebas`: revisión de tipos y 182 pruebas correctas, en unos 11 segundos.
- Seis errores introducidos a propósito en las métricas: las pruebas detectaron los seis. De siete en el resto del código, las pruebas con semillas detectaron cinco; los otros dos ya los cubren las pruebas de D8 y D9.
- Las 31 personas atendidas fuera de plazo que cuentan las métricas en el día completo coinciden con las 31 alertas de la etapa 2.
- Siete errores introducidos a propósito en los reintentos: las pruebas detectaron los siete.
- Servicio real en Docker: se mató el proceso con tres solicitudes en curso y se pausó camas. Al volver, recuperó las tres reservas sin pedir otro box; una quedó pendiente porque su box estaba ocupado.
- Una base creada con la etapa 3 siguió funcionando con esta versión, sin recrearla.

**Revisión de la persona responsable:** propuso los tres casos de 4.5, revisó los resultados de su verificación y aprobó la corrección. Después aprobó la etapa.

## Etapa 5. Entrega

**Paso 5.1, borrador del README.** La IA lo redactó y contrastó con el código y el servicio real. Después, la persona responsable entregó una lista de observaciones y la IA comprobó cada una antes de aplicarla.

**Decisiones**
- **El README se entiende solo.** Incluye decisiones, supuestos, límites y uso de IA. Este archivo queda como respaldo.
- **Dos recorridos separados.** Uno consulta el 16-12-2026 con `?hora=` y el otro pide boxes a la hora actual. Mezclados, `GET /metricas?hora=2026-12-16T12:00` mostraba camas en 0 después de pedir un box.
- **Sin licencia abierta para el código propio,** porque se publica para la evaluación.

**Límites conocidos** (no estaban descritos)
- **Alerta de tiempo excedido y evento tardío.** Igual que un escalamiento, una alerta ya guardada se conserva aunque un evento tardío la contradiga. `GET /metricas` sí muestra el valor corregido. Se comprobó con una persona cuyo inicio de atención se recibió primero a las 11:00 y después, corregido, a las 08:20.
- **Boxes al final del archivo.** Hay 18 personas `en_atencion` y un solo box ocupado, `BOX-2`. En los demás hubo un inicio de atención posterior de alguien que ya egresó (D12).

**Qué se corrigió**
- Las observaciones decían que la primera solicitud asigna `BOX-1` a `PAC-290`. Ocurrió en tres de seis ejecuciones. En las otras tres, a velocidad normal y pidiendo el box apenas se cargaron los datos, camas agotó los tres intentos. El README describe ambos resultados.

**Paso 5.2, decisiones y uso de IA.** La persona responsable explicó con sus palabras cuatro decisiones: guardar los eventos, llamar a camas fuera de la transacción, usar una clave por persona y mantener en la cola a los pendientes. La IA hizo las preguntas, ajustó la redacción y precisó tres puntos: con el alta de Ana ya guardada, el estado final es `egresada`; `solicitando` es una situación de box y no un estado; y camas no sabe cuándo egresa alguien (S1). La tabla de D1 a D13 la redactó la IA. También redactó la sección de uso de IA, a partir de las respuestas de la persona responsable.

La persona responsable informó que además usó otros agentes para evaluar el plan, el progreso y los desvíos en cada etapa.

**Paso 5.3, datos personales y claves.** La IA revisó todos los archivos actuales y todo el historial: contenidos, nombres de archivo, mensajes, autores y etiquetas. Buscó nombre, usuario, correo, equipo, rutas personales, URL del repositorio y formatos comunes de claves.
- **Datos personales y claves:** cero resultados.
- **Únicos correos:** `postulante@example.invalid`, que es ficticio, y el de la coautoría de la IA.
- **Copia del enunciado:** nunca estuvo en el historial.

**Cómo se validó la entrega**
- `docker compose run --build --rm pruebas`: revisión de tipos y 182 pruebas correctas. La etapa 5 no cambió código.
- Los comandos `curl` del README se ejecutaron en una copia limpia del servicio y respondieron lo descrito.

**Prueba manual del README.** La persona responsable ejecutó los comandos en un clon con la base vacía, guiada por la IA. Las cifras coincidieron. Aparecieron seis puntos poco claros y aprobó aclararlos, sin cambiar código. El principal: el README proponía detener y volver a iniciar camas para ver la recuperación, pero al reiniciarse el simulador olvida sus asignaciones y la persona queda en `box_ocupado`. Ahora propone pausarlo y reanudarlo, que sí muestra cómo recibe su box.

**Datos del desafío.** La sección 6 de los Términos de uso permite usarlos solo para resolver el desafío y no menciona repositorios públicos. La persona responsable decidió mantener `datos/`, porque las pruebas los necesitan, con un aviso de propiedad en el README.

**Revisión de la persona responsable:** probó el README a mano, pidió las aclaraciones, decidió sobre los datos del desafío y aprobó etiquetar y subir la entrega.
