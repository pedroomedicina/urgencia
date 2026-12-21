import { abrirBase, prepararBase } from './base.ts';
import { conectarCamas } from './camas.ts';
import { horaDeChile } from './reloj.ts';
import { repetir } from './revision.ts';
import { crearRutas } from './rutas.ts';
import { crearServidor } from './servidor.ts';
import { crearUrgencia } from './urgencia.ts';

const urlBase = process.env['DATABASE_URL'];
if (!urlBase) throw new Error('Falta la variable DATABASE_URL');
const urlCamas = process.env['URL_CAMAS'];
if (!urlCamas) throw new Error('Falta la variable URL_CAMAS');
const puerto = Number(process.env['PUERTO'] ?? 3000);
const intervalo = Number(process.env['INTERVALO_REVISION_MS'] ?? 30_000);
if (!Number.isInteger(intervalo) || intervalo < 0) {
  throw new Error('INTERVALO_REVISION_MS debe ser un número entero de milisegundos, o 0');
}

const base = abrirBase(urlBase);
await prepararBase(base);
const urgencia = crearUrgencia(base, conectarCamas(urlCamas));

const servidor = crearServidor({
  comprobarBase: async () => {
    await base.query('SELECT 1');
  },
  rutas: crearRutas(urgencia),
});

const revision = repetir(() => urgencia.revisar(horaDeChile()), intervalo);

servidor.listen(puerto, () => console.log(`Servicio de urgencia en el puerto ${puerto}`));

function cerrar(): void {
  revision.detener();
  servidor.close(() => {
    void base.end();
  });
  servidor.closeIdleConnections();
}
process.once('SIGTERM', cerrar);
process.once('SIGINT', cerrar);
