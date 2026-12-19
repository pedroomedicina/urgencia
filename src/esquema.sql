-- Los eventos son la fuente de todo: los estados, la cola y los rechazos se
-- calculan desde aquí. Las horas sin zona son de Chile, como vienen en los datos.
CREATE TABLE IF NOT EXISTS eventos (
  event_id    text PRIMARY KEY,
  paciente_id text NOT NULL,
  tipo        text NOT NULL
              CHECK (tipo IN ('llegada', 'triage', 'inicio_atencion', 'alta', 'hospitalizacion')),
  fecha_hora  timestamp(0) NOT NULL,
  categoria   smallint CHECK (categoria BETWEEN 1 AND 5),
  box         text,
  -- Orden de recepción: permite reconstruir qué sabía el servicio en cada momento.
  recepcion   bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  recibido_en timestamptz NOT NULL DEFAULT now(),
  CHECK ((tipo = 'triage') = (categoria IS NOT NULL)),
  CHECK ((tipo = 'inicio_atencion') = (box IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS eventos_por_persona ON eventos (paciente_id);

CREATE TABLE IF NOT EXISTS alertas (
  id            bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  tipo          text NOT NULL CHECK (tipo IN ('saturacion', 'tiempo_excedido')),
  paciente_id   text,
  -- Hora a la que corresponde la alerta; puede ser anterior a su registro.
  hora          timestamp(0) NOT NULL,
  detalle       text NOT NULL,
  registrada_en timestamptz NOT NULL DEFAULT now(),
  CHECK ((tipo = 'saturacion') = (paciente_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS un_tiempo_excedido_por_persona
  ON alertas (paciente_id) WHERE tipo = 'tiempo_excedido';

-- Solo lo que no se deduce de los eventos. Nunca se modifica ni se borra.
CREATE TABLE IF NOT EXISTS cambios (
  id            bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  tipo          text NOT NULL CHECK (tipo IN ('escalamiento')),
  paciente_id   text NOT NULL,
  hora          timestamp(0) NOT NULL,
  anterior      text NOT NULL,
  nuevo         text NOT NULL,
  motivo        text NOT NULL,
  registrado_en timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS un_escalamiento_por_persona
  ON cambios (paciente_id) WHERE tipo = 'escalamiento';
