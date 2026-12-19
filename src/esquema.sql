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
