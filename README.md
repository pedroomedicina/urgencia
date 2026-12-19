# Urgencia: quién sigue y a quién se le pasó el tiempo

En construcción. El avance está en `PLAN.md` y las decisiones en `DECISIONES.md`.

## Ejecutar el servicio

Requiere Docker.

```bash
docker compose up --build
```

Responde en `http://localhost:3000/salud`. Para usar otro puerto: `PUERTO_LOCAL=3001 docker compose up --build`.

Para cargar los eventos del desafío y ver la cola de las 12:00:

```bash
curl --data-binary @datos/eventos.jsonl http://localhost:3000/eventos/lote
```

```bash
curl "http://localhost:3000/cola?hora=2026-12-16T12:00"
```

Sin `hora` se usa la actual, así que los datos del 16-12-2026 aparecen con días de espera. Por lo mismo, la revisión periódica (cada 30 segundos) registra como atrasadas a todas las personas que siguen en la cola. Para desactivarla: `INTERVALO_REVISION_MS=0 docker compose up --build`.

## Ejecutar las pruebas

Todas, con Postgres. Requiere Docker:

```bash
docker compose run --build --rm pruebas
```

Solo las que no usan la base. Requiere Node.js 22.18 o posterior:

```bash
npm ci
npm test
```
