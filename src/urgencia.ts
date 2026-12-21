import type pg from 'pg';
import { crearAsignacion, retirarBoxesOcupados } from './asignacion.ts';
import { enTransaccion } from './base.ts';
import type { Camas } from './camas.ts';
import { HORA, leerEventos, leerMetricasCamas, leerPanorama, type MetricasCamas } from './lectura.ts';
import { calcularBoxes, type Advertencia, type Ocupacion } from './reglas/boxes.ts';
import { calcularCola, type EnCola } from './reglas/cola.ts';
import { procesar, type Persona, type Rechazo } from './reglas/estados.ts';
import { compararTexto, type Evento } from './reglas/eventos.ts';
import { medirTiempos, type TiemposPorCategoria } from './reglas/metricas.ts';
import { evaluarSaturacion } from './reglas/saturacion.ts';
import { horaDeChile } from './reloj.ts';

export type Recepcion = {
  event_id: string;
  resultado: 'aceptado' | 'duplicado' | 'rechazado';
  motivo?: string;
};

export type Alerta = {
  id: number;
  tipo: 'saturacion' | 'tiempo_excedido' | 'pendiente_de_box' | 'reserva_sin_uso';
  paciente_id: string | null;
  hora: string;
  detalle: string;
  registrada_en: Date;
};

export type Cambio = {
  hora: string;
  tipo: 'estado' | 'escalamiento' | 'box';
  anterior: string | null;
  nuevo: string;
  motivo: string;
  /** Evento que produjo el cambio; `null` si fue el paso del tiempo o la solicitud de un box. */
  event_id: string | null;
};

export type Urgencia = ReturnType<typeof crearUrgencia>;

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

export function crearUrgencia(base: pg.Pool, camas: Camas, ahora: () => string = horaDeChile) {
  const { asignarSiguiente, atenderPendientes } = crearAsignacion(base, camas, ahora);
  return {
    asignarSiguiente,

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
        await retirarBoxesOcupados(conexion, ahora());

        const rechazo = rechazos.find((r) => r.event_id === event_id);
        return rechazo
          ? { event_id, resultado: 'rechazado', motivo: rechazo.motivo }
          : { event_id, resultado: 'aceptado' };
      });
    },

    /**
     * Registra los atrasos y escalamientos nuevos de quienes siguen en la cola, y
     * después atiende a los pendientes de box (D3). La hora solo se indica en las pruebas.
     */
    async revisar(hora: string = ahora()): Promise<void> {
      await enTransaccion(base, async (conexion) => {
        const { cola } = await leerPanorama(conexion, hora);
        await registrarAtrasos(conexion, cola, hora);
        await retirarBoxesOcupados(conexion, hora);
      });
      await atenderPendientes();
    },

    /** Cola a una hora (D2), con lo ocurrido hasta entonces. */
    async cola(hora: string): Promise<EnCola[]> {
      return (await leerPanorama(base, hora)).cola;
    },

    /** Boxes ocupados a una hora (D10) y choques que muestran los eventos hasta entonces (D12). */
    async boxes(hora: string): Promise<{ ocupados: Ocupacion[]; advertencias: Advertencia[] }> {
      const { personas, situaciones } = await leerPanorama(base, hora);
      const { ocupados, advertencias } = calcularBoxes(personas, situaciones);
      const porBox = [...ocupados.values()].sort((a, b) => compararTexto(a.box, b.box));
      return { ocupados: porBox, advertencias };
    },

    /** Tiempos excedidos por categoría y reintentos con camas hasta una hora. */
    async metricas(hora: string): Promise<{ tiempos: TiemposPorCategoria; camas: MetricasCamas }> {
      const { personas } = procesar(await leerEventos(base, { hasta: hora }));
      const camas = await leerMetricasCamas(base, hora);
      return { tiempos: medirTiempos(personas.values(), hora), camas };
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
      // El orden es estable: en un mismo minuto, los cambios guardados quedan antes del inicio de atención.
      const historial = [...guardados, ...deEventos].sort((a, b) => compararTexto(a.hora, b.hora));
      return { persona, historial };
    },
  };
}
