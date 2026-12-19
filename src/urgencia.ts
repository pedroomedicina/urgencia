import type pg from 'pg';
import { enTransaccion } from './base.ts';
import { calcularCola, type EnCola } from './reglas/cola.ts';
import { procesar, type Persona, type Rechazo } from './reglas/estados.ts';
import { compararTexto, type Evento } from './reglas/eventos.ts';
import { evaluarSaturacion } from './reglas/saturacion.ts';

export type Recepcion = {
  event_id: string;
  resultado: 'aceptado' | 'duplicado' | 'rechazado';
  motivo?: string;
};

export type Alerta = {
  id: number;
  tipo: 'saturacion' | 'tiempo_excedido';
  paciente_id: string | null;
  hora: string;
  detalle: string;
  registrada_en: Date;
};

export type Cambio = {
  hora: string;
  tipo: 'estado' | 'escalamiento';
  anterior: string | null;
  nuevo: string;
  motivo: string;
  /** Evento que produjo el cambio; `null` si lo produjo el paso del tiempo. */
  event_id: string | null;
};

export type Urgencia = ReturnType<typeof crearUrgencia>;

const HORA = `'YYYY-MM-DD"T"HH24:MI'`;

type Filtro = { persona?: string; hasta?: string };

async function leerEventos(
  base: pg.Pool | pg.PoolClient,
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

/** Emite la alerta de saturación si corresponde a la hora del evento recibido (D4). */
async function revisarSaturacion(conexion: pg.PoolClient, hora: string): Promise<void> {
  const { rows } = await conexion.query<{ ultima: string | null }>(
    `SELECT to_char(max(hora), ${HORA}) AS ultima FROM alertas WHERE tipo = 'saturacion'`,
  );
  const { personas } = procesar(await leerEventos(conexion, { hasta: hora }));
  const alerta = evaluarSaturacion(personas.values(), hora, rows[0]?.ultima ?? null);
  if (!alerta) return;
  await conexion.query(`INSERT INTO alertas (tipo, hora, detalle) VALUES ('saturacion', $1, $2)`, [
    hora,
    `${alerta.personas_en_c3} personas esperando en C3`,
  ]);
}

/** Registra quién excedió su tiempo o escaló, una sola vez por persona (D3). */
async function registrarAtrasos(
  conexion: pg.PoolClient,
  cola: readonly EnCola[],
  hora: string,
): Promise<void> {
  for (const p of cola) {
    if (p.exceso_min > 0) {
      const detalle = `espera ${p.espera_min} min > ${p.objetivo_min} min (C${p.categoria_original})`;
      await conexion.query(
        `INSERT INTO alertas (tipo, paciente_id, hora, detalle)
         VALUES ('tiempo_excedido', $1, $2, $3) ON CONFLICT DO NOTHING`,
        [p.paciente_id, hora, detalle],
      );
    }
    if (p.escalada) {
      await conexion.query(
        `INSERT INTO cambios (tipo, paciente_id, hora, anterior, nuevo, motivo)
         VALUES ('escalamiento', $1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [p.paciente_id, hora, `C${p.categoria_original}`, `C${p.categoria_efectiva}`, p.motivo],
      );
    }
  }
}

/**
 * Registra el atraso de quien ya inició atención, medido a esa hora. La revisión
 * periódica no lo vería, porque ya no está en la cola.
 */
async function registrarAtrasoAlIniciar(conexion: pg.PoolClient, persona: Persona): Promise<void> {
  if (!('inicio' in persona)) return;
  const { paciente_id, llegada, triage, inicio } = persona;
  const cola = calcularCola([{ estado: 'en_espera', paciente_id, llegada, triage }], inicio);
  await registrarAtrasos(conexion, cola, inicio);
}

export function crearUrgencia(base: pg.Pool) {
  return {
    /** Guarda un evento. Uno repetido no tiene efecto; uno fuera de orden queda guardado (D1). */
    recibir(evento: Evento): Promise<Recepcion> {
      const { event_id, paciente_id } = evento;
      return enTransaccion(base, async (conexion) => {
        const { rowCount } = await conexion.query(
          `INSERT INTO eventos (event_id, paciente_id, tipo, fecha_hora, categoria, box)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (event_id) DO NOTHING`,
          [
            event_id,
            paciente_id,
            evento.tipo,
            evento.fecha_hora,
            evento.tipo === 'triage' ? evento.categoria : null,
            evento.tipo === 'inicio_atencion' ? evento.box : null,
          ],
        );
        if (rowCount === 0) return { event_id, resultado: 'duplicado' };
        await revisarSaturacion(conexion, evento.fecha_hora);

        const eventos = await leerEventos(conexion, { persona: paciente_id });
        const { personas, rechazos } = procesar(eventos);
        const persona = personas.get(paciente_id);
        if (persona) await registrarAtrasoAlIniciar(conexion, persona);

        const rechazo = rechazos.find((r) => r.event_id === event_id);
        return rechazo
          ? { event_id, resultado: 'rechazado', motivo: rechazo.motivo }
          : { event_id, resultado: 'aceptado' };
      });
    },

    /** Registra los atrasos y escalamientos nuevos de quienes siguen en la cola (D3). */
    revisar(hora: string): Promise<void> {
      return enTransaccion(base, async (conexion) => {
        const { personas } = procesar(await leerEventos(conexion, { hasta: hora }));
        await registrarAtrasos(conexion, calcularCola(personas.values(), hora), hora);
      });
    },

    /** Cola a una hora (D2), con lo ocurrido hasta entonces. */
    async cola(hora: string): Promise<EnCola[]> {
      const { personas } = procesar(await leerEventos(base, { hasta: hora }));
      return calcularCola(personas.values(), hora);
    },

    async alertas(): Promise<Alerta[]> {
      const { rows } = await base.query<Alerta>(
        `SELECT id::int, tipo, paciente_id, to_char(hora, ${HORA}) AS hora, detalle, registrada_en
           FROM alertas ORDER BY alertas.hora, id`,
      );
      return rows;
    },

    /** Eventos fuera de orden según lo recibido hasta ahora (D1). */
    async rechazos(): Promise<Rechazo[]> {
      return procesar(await leerEventos(base)).rechazos;
    },

    /** Estado actual e historial: lo que se deduce de los eventos más lo guardado en `cambios`. */
    async persona(id: string): Promise<{ persona: Persona; historial: Cambio[] } | null> {
      const { personas, transiciones } = procesar(await leerEventos(base, { persona: id }));
      const persona = personas.get(id);
      if (!persona) return null;
      const { rows: guardados } = await base.query<Cambio>(
        `SELECT to_char(hora, ${HORA}) AS hora, tipo, anterior, nuevo, motivo, NULL AS event_id
           FROM cambios WHERE paciente_id = $1 ORDER BY cambios.hora, id`,
        [id],
      );
      const deEventos = transiciones.map(
        ({ hora, anterior, nuevo, motivo, event_id }): Cambio => ({
          hora,
          tipo: 'estado',
          anterior,
          nuevo,
          motivo,
          event_id,
        }),
      );
      // El orden es estable: en un mismo minuto, el escalamiento queda antes del inicio de atención.
      const historial = [...guardados, ...deEventos].sort((a, b) => compararTexto(a.hora, b.hora));
      return { persona, historial };
    },
  };
}
