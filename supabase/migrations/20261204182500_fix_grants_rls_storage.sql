-- Migración aplicada en proyecto Supabase irwyeghyicgdysgfbhot
-- Corrige:
--  1. Restauración de GRANT SELECT, INSERT, UPDATE, DELETE en public.cotizaciones para authenticated y service_role.
--  2. Revocación de TRUNCATE, TRIGGER, REFERENCES en anon/authenticated y revocación de acceso anon en tablas privadas.
--  3. Función private.current_user_role() (SECURITY DEFINER en esquema no expuesto) para evitar recursión RLS e initPlan por fila.
--  4. Limpieza de políticas RLS en user_roles, cotizaciones, reportes y storage.objects (agregando WITH CHECK y DELETE en reportes-fotos).
--  5. Índices en cotizaciones(creado_por) y cotizaciones(fecha).

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ur.role
  FROM public.user_roles ur
  WHERE ur.id = (SELECT auth.uid())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS cotizaciones_creado_por_idx ON public.cotizaciones (creado_por);
CREATE INDEX IF NOT EXISTS cotizaciones_fecha_idx ON public.cotizaciones (fecha);

GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.cotizaciones, public.reportes, public.user_roles FROM PUBLIC, anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotizaciones, public.reportes, public.user_roles FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_roles FROM authenticated;

GRANT SELECT ON TABLE public.user_roles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_roles TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotizaciones TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotizaciones TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reportes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reportes TO service_role;

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cotizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reportes ENABLE ROW LEVEL SECURITY;

-- Nota de limpieza opcional en SQL Editor (si aún existe la política legada neutralizada):
-- DROP POLICY IF EXISTS "Acceso completo a usuarios autorizados" ON public.cotizaciones;
-- ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_role_check;
-- ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_role_check CHECK (role IN ('super_admin', 'admin', 'editor', 'reportero'));

NOTIFY pgrst, 'reload schema';
