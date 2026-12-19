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
