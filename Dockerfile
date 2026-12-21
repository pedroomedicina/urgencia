FROM node:22-alpine AS comun
WORKDIR /app
COPY package.json package-lock.json ./

FROM comun AS pruebas
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY simulador ./simulador
COPY datos ./datos
COPY pruebas ./pruebas
USER node
CMD ["npm", "test"]

FROM comun AS servicio
RUN npm ci --omit=dev
COPY src ./src
USER node
CMD ["node", "src/principal.ts"]

FROM comun AS camas
COPY simulador ./simulador
USER node
CMD ["node", "simulador/principal.ts"]
