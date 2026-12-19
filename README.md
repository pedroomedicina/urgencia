# Urgencia: quién sigue y a quién se le pasó el tiempo

En construcción. El avance está en `PLAN.md` y las decisiones en `DECISIONES.md`.

## Ejecutar el servicio

Requiere Docker.

```bash
docker compose up --build
```

Responde en `http://localhost:3000/salud`. Para usar otro puerto: `PUERTO_LOCAL=3001 docker compose up --build`.

## Ejecutar las pruebas

Requiere Node.js 22.18 o posterior. No requiere Docker.

```bash
npm ci
npm test
```
