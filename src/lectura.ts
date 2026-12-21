import type pg from 'pg';
import type { SituacionBox } from './reglas/boxes.ts';
import { calcularCola, type EnCola } from './reglas/cola.ts';
import { procesar, type Persona } from './reglas/estados.ts';
import type { Evento } from './reglas/eventos.ts';

export type Conexion = pg.Pool | pg.PoolClient;

/** Formato en que se leen las horas, igual al de los eventos. */
export const HORA = `'YYYY-MM-DD"T"HH24:MI'`;

type Filtro = { persona?: string; hasta?: string };

export async function leerEventos(
  base: Conexion,
  { persona, hasta }: Filtro = {},
): Promise<Evento[]> {
  // Se omiten categoria y box cuando no corresponden, igual que en los eventos recibidos.
  const { rows } = await base.query<{ evento: Evento }>(
    `SELECT jsonb_strip_nulls(jsonb_build_object(
              'event_id', event_id, 'paciente_id', paciente_id, 'tipo', tipo,
              'fecha_hora', to_char(fecha_hora, ${HORA}),
              'categoria', categoria, 'box', box)) AS evento
       FROM eventos
      WHERE ($1::text IS NULL OR paciente_id = $1)
        AND ($2::timestamp IS NULL OR fecha_hora <= $2)
      ORDER BY recepcion`,
    [persona ?? null, hasta ?? null],
  );
  return rows.map((fila) => fila.evento);
}

/** Situación de box de cada persona a una hora: su último cambio guardado hasta entonces. */
async function leerSituaciones(base: Conexion, hasta: string): Promise<Map<string, SituacionBox>> {
  const { rows } = await base.query<SituacionBox & { paciente_id: string }>(
    `SELECT DISTINCT ON (paciente_id) paciente_id, nuevo AS situacion_box, box,
            CASE WHEN nuevo = 'pendiente' THEN motivo END AS motivo_pendiente
       FROM cambios
      WHERE tipo = 'box' AND hora <= $1
      ORDER BY paciente_id, id DESC`,
    [hasta],
  );
  return new Map(rows.map(({ paciente_id, ...situacion }) => [paciente_id, situacion]));
}

export type MetricasCamas = {
  solicitudes: number;
  /** Solicitudes que recibieron respuesta sin reintentar. */
  al_primer_intento: number;
  reintentos: number;
  /** Solicitudes que agotaron los tres intentos. */
  sin_respuesta: number;
};

/** Solicitudes de box a camas hasta una hora. No incluye las consultas a `/estado`. */
export async function leerMetricasCamas(base: Conexion, hasta: string): Promise<MetricasCamas> {
  const { rows } = await base.query<MetricasCamas>(
    `SELECT count(*)::int AS solicitudes,
            count(*) FILTER (WHERE intentos = 1 AND resultado <> 'no_responde')::int AS al_primer_intento,
            coalesce(sum(intentos - 1), 0)::int AS reintentos,
            count(*) FILTER (WHERE resultado = 'no_responde')::int AS sin_respuesta
       FROM solicitudes_camas
      WHERE hora <= $1`,
    [hasta],
  );
  return rows[0] as MetricasCamas;
}

export type Panorama = {
  personas: Map<string, Persona>;
  situaciones: Map<string, SituacionBox>;
  cola: EnCola[];
};

/** Todo lo que se sabe a una hora: personas, solicitudes de box y cola. */
export async function leerPanorama(base: Conexion, hora: string): Promise<Panorama> {
  const { personas } = procesar(await leerEventos(base, { hasta: hora }));
  const situaciones = await leerSituaciones(base, hora);
  return { personas, situaciones, cola: calcularCola(personas.values(), hora, situaciones) };
}
