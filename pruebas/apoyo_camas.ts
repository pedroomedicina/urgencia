import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { crearCamas, type Opciones } from '../simulador/camas.ts';
import { conectarCamas } from '../src/camas.ts';

/** Espera máxima del conector en las pruebas: 3 segundos divididos por 10. */
export const ESPERA_MS = 300;

/** Más que la espera máxima: el conector no alcanza a oír la respuesta. */
export const TARDE = { latencia_ms: 400, falla: null };
export const BIEN = { latencia_ms: 0, falla: null };
export const FALLA_ANTES = { latencia_ms: 0, falla: 'antes' } as const;
export const FALLA_DESPUES = { latencia_ms: 0, falla: 'despues' } as const;

/** Inicia el simulador en modo rápido y un conector que apunta a él. */
export async function iniciarCamas(t: TestContext, opciones: Partial<Opciones> = {}) {
  const boxes = ['BOX-1', 'BOX-2', 'BOX-3'];
  const { servidor, control } = crearCamas({ boxes, semilla: 1, rapido: true, ...opciones });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  t.after(() => {
    servidor.close();
    servidor.closeAllConnections();
  });
  // Los intentos fallidos se informan en la consola; aquí son esperados.
  t.mock.method(console, 'warn', () => {});
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  return { url, control, camas: conectarCamas(url, ESPERA_MS) };
}
