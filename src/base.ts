import { readFileSync } from 'node:fs';
import pg from 'pg';

const ESQUEMA = readFileSync(new URL('./esquema.sql', import.meta.url), 'utf8');

/** Identifica el bloqueo que usan todas las escrituras. El número es arbitrario. */
const BLOQUEO_ESCRITURA = 5;

export function abrirBase(url: string): pg.Pool {
  const base = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  // Sin este aviso, una conexión inactiva que se corta detendría el proceso.
  base.on('error', avisarCorte);
  return base;
}

function avisarCorte(error: Error): void {
  console.error('Conexión a la base perdida:', error.message);
}

/** Crea las tablas que falten. Se puede ejecutar en cada inicio. */
export async function prepararBase(base: pg.Pool): Promise<void> {
  await base.query(ESQUEMA);
}

/**
 * Ejecuta una escritura completa o nada. Las escrituras van de a una: así dos
 * eventos simultáneos no deciden con datos a medias.
 */
export async function enTransaccion<T>(
  base: pg.Pool,
  tarea: (conexion: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const conexion = await base.connect();
  conexion.on('error', avisarCorte);
  let falla = true;
  try {
    await conexion.query('BEGIN');
    await conexion.query('SELECT pg_advisory_xact_lock($1)', [BLOQUEO_ESCRITURA]);
    const resultado = await tarea(conexion);
    await conexion.query('COMMIT');
    falla = false;
    return resultado;
  } finally {
    conexion.off('error', avisarCorte);
    // Si falló, se cierra la conexión y Postgres deshace lo que quedó a medias.
    conexion.release(falla);
  }
}
