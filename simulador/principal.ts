import { crearCamas } from './camas.ts';

const puerto = Number(process.env['PUERTO'] ?? 4000);
const semilla = Number(process.env['SEMILLA'] ?? 1);
const cantidad = Number(process.env['BOXES'] ?? 8);
if (!Number.isInteger(semilla)) throw new Error('SEMILLA debe ser un número entero');
if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error('BOXES debe ser un entero desde 1');

const { servidor } = crearCamas({
  boxes: Array.from({ length: cantidad }, (_, i) => `BOX-${i + 1}`),
  semilla,
  rapido: process.env['MODO_RAPIDO'] === '1',
});
servidor.listen(puerto, () => console.log(`Camas simulado en el puerto ${puerto}, semilla ${semilla}`));

function cerrar(): void {
  servidor.close();
  servidor.closeAllConnections();
}
process.once('SIGTERM', cerrar);
process.once('SIGINT', cerrar);
