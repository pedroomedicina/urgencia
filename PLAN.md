# Plan: Urgencia, quién sigue y a quién se le pasó el tiempo

## 1. Objetivo

Construir un servicio en TypeScript con Postgres que recibe eventos de urgencia, calcula la cola de espera, emite alertas y asigna box mediante un sistema de camas que falla.

- **Plazo:** martes 22-12-2026, 23:59 (hora de Chile).
- **Entrega:** URL de un repositorio de GitHub con código, simulador de camas, pruebas, `README.md`, `DECISIONES.md` e historial completo.
- **Fuera de alcance:** interfaz gráfica, autenticación y sistema de camas real.

## 2. Sistemas

| Sistema | Qué hace | Qué construimos |
|---|---|---|
| Triage | Envía eventos con la categoría de cada persona | Nada: lo reemplaza `eventos.jsonl` |
| Servicio de urgencia | Mantiene estados, cola, alertas y ocupación de boxes | Todo |
| Camas | Elige y entrega un box | Un simulador según su contrato |
| Jefe de turno | Consulta la cola y pide asignar al siguiente | Los endpoints que usa |

**Estados de una persona:** `esperando_triage` → `en_espera` → `en_atencion` → `egresada`.
**Situación de box mientras está `en_espera`:** `sin_solicitar`, `solicitando`, `asignado` o `pendiente`.

## 3. Reglas del enunciado

El texto completo está en el portal del desafío y prevalece sobre este resumen. Hay una copia local en `datos/ENUNCIADO.md`, que Git ignora y no se publica (Términos de uso, sección 6).

| Regla | Resumen | Paso | Criterio |
|---|---|---|---|
| R1 | Cinco tipos de evento; el repetido no tiene efecto y el fuera de orden se rechaza | 1.1, 2.2 | CA3, CA4 |
| R2 | Espera máxima desde el triage: C1 0, C2 10, C3 60, C4 120 y C5 240 min | 1.3 | Prueba propia |
| R3 | Cola por categoría y luego por mayor espera | 1.2 | CA1 |
| R4 | C3 a C5 suben una categoría, una vez, al superar el doble del objetivo | 1.2 | CA2 |
| R5 | Conector: 3 s de espera, 2 reintentos y clave de idempotencia | 3.2 | CA5 |
| R6 | Sin respuesta de camas: pendiente, con alerta y en la cola | 3.3 | CA6 |
| R7 | Alerta con 5 o más personas en C3, máximo una por hora | 1.4 | Día completo |

## 4. Decisiones

**Eventos y tiempo**
- **D1. Evento tardío:** todo evento recibido se guarda. El estado de la persona se recalcula por `fecha_hora`, por lo que un evento rechazado pasa a válido si llega el que faltaba.
- **D2. Hora de corte:** la cola se calcula a la hora que indique la consulta; si no se indica, a la hora actual.
- **D3. Revisión periódica:** cada 30 segundos (configurable; con 0 se desactiva) se registran los escalamientos y los tiempos excedidos nuevos, una vez por persona, y luego se reintentan los pendientes. Al recibir un `inicio_atencion` también se registra si la persona ya había excedido su tiempo o escalado.
- **D4. Saturación:** cuenta la categoría ya escalada, se evalúa al llegar cada evento, a la hora de ese evento, y se repite desde los 60 minutos de la última alerta. Solo avanza: una alerta emitida no se retira y un evento anterior a ella no emite otra.

**Asignación de box**
- **D5. Inicio:** el jefe de turno pide «asignar al siguiente»: la primera persona de la cola en `sin_solicitar`.
- **D6. Permanencia:** con box asignado o pendiente, la persona sigue en la cola hasta su `inicio_atencion`.
- **D7. Clave:** una por persona, igual en todos los intentos. Se asume una sola visita por persona.
- **D8. Reintento de pendientes:** por orden de la cola. Las revisiones no se superponen y el reintento se detiene ante el primer `camas_no_responde`.
- **D9. Motivos de pendiente:** `camas_no_responde`, `sin_boxes` o `box_ocupado`. Se alerta al quedar pendiente y si cambia el motivo. Una falla de camas no reemplaza un motivo que ya había confirmado.

**Ocupación de box**
- **D10. Box ocupado:** lo está si lo asignó el servicio o lo informó un `inicio_atencion`, y se libera con el alta o la hospitalización.
- **D11. Entrega de un box ocupado:** no se asigna y la persona queda pendiente por `box_ocupado`.
- **D12. Evento con box distinto u ocupado:** vale el evento más reciente y se muestra una advertencia en `GET /boxes`. Si la persona tenía otro box asignado, ese se libera.
- **D13. Conciliación:** cuando camas vuelve a responder, se lee `GET /estado`. Un box reservado para un pendiente se le asigna según D11; uno reservado para quien ya fue atendido en otro genera una alerta.

## 5. Supuestos sobre camas

- **S1.** El contrato no permite informar a camas que un box se ocupó o se liberó. No se extiende: el vacío se documenta en el README. Para las pruebas, el simulador tiene un control interno ajeno a su API.
- **S2.** El contrato no define la respuesta sin boxes libres. El simulador responde HTTP 409.
- **S3.** El contrato no aclara si el error 503 ocurre antes o después de asignar. Se simulan ambos casos.

## 6. Ejecución

**[A]** lo hace el agente. **[R]** lo hace la persona responsable. No se inicia una etapa sin cerrar la anterior.

### Etapa 0. Base (25 min)
- [x] 0.1 [R] Abrir Docker Desktop.
- [x] 0.2 [A] Crear el proyecto TypeScript con pruebas, Postgres en Docker y `.gitignore`.
- [x] 0.3 [A] Guardar en `datos/` los cinco archivos del paquete y la copia local del enunciado.
- [x] 0.4 [R] Crear en GitHub un repositorio privado y vacío. [A] Conectarlo y subir `main`.

**Cierre:** un comando levanta el servicio con Postgres, otro ejecuta una prueba que pasa y `main` está en GitHub.

### Etapa 1. Reglas, sin base de datos (60 min)
- [x] 1.1 [A] Estados, duplicados y rechazos (D1).
- [x] 1.2 [A] Cola y escalamiento con motivo (D2).
- [x] 1.3 [A] Tiempo objetivo excedido.
- [x] 1.4 [A] Saturación (D4).
- [x] 1.5 [R] Leer el código y explicar el orden de la cola de CA1.

**Cierre:** pasan CA1 a CA4. A las 12:00 hay 161 eventos, 5 duplicados, 4 rechazos y la cola esperada de 25 personas. En el día completo coinciden las 11 alertas de saturación.

### Etapa 2. Persistencia y API (75 min)
- [x] 2.1 [A] Proponer tablas y endpoints. [R] Aprobarlos.
- [x] 2.2 [A] Recepción de eventos, con `event_id` único.
- [x] 2.3 [A] Consulta de cola, alertas y rechazos.
- [x] 2.4 [A] Registro de cada cambio de estado con su motivo.
- [x] 2.5 [A] Revisión periódica, sin reintentos todavía (D3).

**Cierre:** la API reproduce los resultados de la etapa 1. Reenviar el archivo completo y reiniciar el servicio no cambia el resultado.

### Etapa 3. Camas (75 min)
- [x] 3.1 [A] Simulador con semilla, modo rápido y casos S1 a S3.
- [x] 3.2 [A] «Asignar al siguiente» y conector (D5 a D7).
- [x] 3.3 [A] Pendientes y reintentos (D8, D9).
- [x] 3.4 [A] Ocupación, choques y conciliación (D10 a D13).
- [x] 3.5 [R] Revisar el conector línea por línea.

**Cierre:** pasan CA5 y CA6. Si camas asigna después de los 3 segundos, la persona termina con un solo box.

### Etapa 4. Casos difíciles (45 min)
- [ ] 4.1 [A] Eventos mezclados al azar: mismo estado final y misma cola que en orden.
- [ ] 4.2 [A] Dos solicitudes simultáneas: personas distintas y boxes distintos.
- [ ] 4.3 [A] Camas caído dos horas: cola y alertas activas, y pendientes resueltos al volver.
- [ ] 4.4 [A] Métricas de reintentos y de tiempos excedidos.
- [ ] 4.5 [R] Proponer un caso no cubierto. [A] Probarlo.

**Cierre:** todas las pruebas pasan con 20 semillas distintas.

### Etapa 5. Entrega (40 min)
- [ ] 5.1 [A] Borrador del README: ejecución, estados, decisiones, supuestos, uso de IA y licencias.
- [ ] 5.2 [R] Reescribir con sus palabras las decisiones y el uso de IA.
- [ ] 5.3 [A] Buscar nombre, usuario, correo, rutas personales y claves en los archivos y en todo el historial: cero resultados.
- [ ] 5.4 [A] Etiquetar la versión final como `entrega` y subirla.
- [ ] 5.5 [R] Hacer público el repositorio.
- [ ] 5.6 [A] Clonarlo sin credenciales en una carpeta limpia, seguir el README y ejecutar las pruebas.
- [ ] 5.7 [R] Enviar el formulario con la URL del repositorio.

**Cierre:** el portal muestra el comprobante. Después no se sube nada más, salvo que se reemplace la entrega antes del plazo.

## 7. Calendario

| Día | Etapas |
|---|---|
| Sábado 19 | 0, 1 y 2 |
| Domingo 20 | 3 y 4 |
| Lunes 21 | 5 |
| Martes 22 | Margen |

Si hay atraso, se omite el paso 4.4. Ningún otro paso es opcional.

## 8. Normas de trabajo

1. Al cerrar cada etapa: pruebas en verde, `DECISIONES.md` al día (qué hizo la IA, qué se corrigió y cómo se validó), etiqueta `etapa-N` y pausa hasta la aprobación de [R]. Con ella, [A] sube `main` y la etiqueta a GitHub.
2. Cada commit contiene un solo cambio con sus pruebas.
3. El historial publicado no se reescribe: un error se corrige en un commit nuevo.
4. Ante una contradicción o algo no decidido, [A] pregunta antes de seguir.
5. Una prueba no se modifica para que pase sin acuerdo de [R].
6. Ningún archivo ni commit contiene datos que identifiquen al autor (Términos de uso, sección 4). El usuario de GitHub solo aparece en la URL que pide el formulario.
