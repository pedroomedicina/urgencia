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
