import { abrirBase, prepararBase } from './base.ts';
import { crearRutas } from './rutas.ts';
import { crearServidor } from './servidor.ts';
import { crearUrgencia } from './urgencia.ts';

const urlBase = process.env['DATABASE_URL'];
if (!urlBase) throw new Error('Falta la variable DATABASE_URL');
const puerto = Number(process.env['PUERTO'] ?? 3000);

const base = abrirBase(urlBase);
await prepararBase(base);

const servidor = crearServidor({
  comprobarBase: async () => {
    await base.query('SELECT 1');
  },
  rutas: crearRutas(crearUrgencia(base)),
});

servidor.listen(puerto, () => console.log(`Servicio de urgencia en el puerto ${puerto}`));

function cerrar(): void {
  servidor.close(() => {
    void base.end();
  });
  servidor.closeIdleConnections();
}
process.once('SIGTERM', cerrar);
process.once('SIGINT', cerrar);
