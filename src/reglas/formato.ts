import type { Categoria, Evento } from './eventos.ts';

/** Los datos recibidos no cumplen el formato. El mensaje se muestra a quien los envió. */
export class FormatoInvalido extends Error {}

const CODIGO = /^[A-Za-z0-9_-]{1,50}$/;
const HORA = /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export function esHora(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !HORA.test(valor)) return false;
  // Volver a escribir la fecha descarta las que no existen, como el 30 de febrero.
  const fecha = new Date(`${valor}Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(valor);
}

function codigo(datos: Record<string, unknown>, campo: string): string {
  const valor = datos[campo];
  if (typeof valor === 'string' && CODIGO.test(valor)) return valor;
  throw new FormatoInvalido(`${campo}: se esperan de 1 a 50 letras, números, guiones o guiones bajos`);
}

/** Convierte datos externos en un evento válido (R1) o falla con el motivo. */
export function leerEvento(dato: unknown): Evento {
  if (typeof dato !== 'object' || dato === null || Array.isArray(dato)) {
    throw new FormatoInvalido('se espera un objeto JSON');
  }
  const datos = dato as Record<string, unknown>;
  const event_id = codigo(datos, 'event_id');
  const paciente_id = codigo(datos, 'paciente_id');
  const { tipo, fecha_hora, categoria } = datos;
  if (!esHora(fecha_hora)) {
    throw new FormatoInvalido('fecha_hora: se espera una hora real con formato AAAA-MM-DDTHH:MM');
  }
  const comun = { event_id, paciente_id, fecha_hora };
  switch (tipo) {
    case 'llegada':
    case 'alta':
    case 'hospitalizacion':
      return { ...comun, tipo };
    case 'triage':
      if (![1, 2, 3, 4, 5].includes(categoria as number)) {
        throw new FormatoInvalido('categoria: se espera un número de 1 a 5');
      }
      return { ...comun, tipo, categoria: categoria as Categoria };
    case 'inicio_atencion':
      return { ...comun, tipo, box: codigo(datos, 'box') };
    default:
      throw new FormatoInvalido(
        'tipo: se espera llegada, triage, inicio_atencion, alta u hospitalizacion',
      );
  }
}
