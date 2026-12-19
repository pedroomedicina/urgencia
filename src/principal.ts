import pg from 'pg';
import { crearServidor } from './servidor.ts';

const urlBase = process.env['DATABASE_URL'];
if (!urlBase) throw new Error('Falta la variable DATABASE_URL');
const puerto = Number(process.env['PUERTO'] ?? 3000);

const base = new pg.Pool({ connectionString: urlBase, connectionTimeoutMillis: 2000 });
// Sin este aviso, una conexión inactiva que se corta detendría el proceso.
base.on('error', (error) => console.error('Conexión a la base perdida:', error.message));

const servidor = crearServidor({
  comprobarBase: async () => {
    await base.query('SELECT 1');
  },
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
