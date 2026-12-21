import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { crearCamas, type Opciones } from '../simulador/camas.ts';

export const BIEN = { latencia_ms: 0, falla: null };
export const FALLA_ANTES = { latencia_ms: 0, falla: 'antes' } as const;
export const FALLA_DESPUES = { latencia_ms: 0, falla: 'despues' } as const;

/** Inicia el simulador en modo rápido. */
export async function iniciarCamas(t: TestContext, opciones: Partial<Opciones> = {}) {
  const boxes = ['BOX-1', 'BOX-2', 'BOX-3'];
  const { servidor, control } = crearCamas({ boxes, semilla: 1, rapido: true, ...opciones });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  t.after(() => {
    servidor.close();
    servidor.closeAllConnections();
  });
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  return { url, control };
}
