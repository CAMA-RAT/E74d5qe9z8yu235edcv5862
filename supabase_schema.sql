-- =============================================================================
-- Esquema completo e idempotente de Ecotermic (Supabase / PostgreSQL)
-- Incluye: tablas, índices, función privada de rol, GRANTs explícitos, RLS y Storage
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Tabla de roles de usuario
CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'editor', 'reportero'))
);

-- 2. Tabla de cotizaciones
CREATE TABLE IF NOT EXISTS public.cotizaciones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  folio TEXT NOT NULL UNIQUE,
  fecha DATE NOT NULL,
  cliente_nombre TEXT,
  cliente_telefono TEXT,
  cliente_correo TEXT,
  cliente_direccion TEXT,
  tasa_iva NUMERIC DEFAULT 16,
  subtotal NUMERIC NOT NULL DEFAULT 0,
  iva NUMERIC NOT NULL DEFAULT 0,
  total NUMERIC NOT NULL DEFAULT 0,
  estado TEXT DEFAULT 'borrador',
  partidas JSONB NOT NULL DEFAULT '[]',
  notas JSONB NOT NULL DEFAULT '[]',
  creado_por UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS cotizaciones_creado_por_idx ON public.cotizaciones (creado_por);
CREATE INDEX IF NOT EXISTS cotizaciones_fecha_idx ON public.cotizaciones (fecha);

-- 3. Tabla de reportes técnicos
CREATE TABLE IF NOT EXISTS public.reportes (
  id UUID PRIMARY KEY,
  folio TEXT NOT NULL,
  fecha DATE NOT NULL,
  cliente_nombre TEXT,
  cliente_direccion TEXT,
  cliente_contacto TEXT,
  cliente_telefono TEXT,
  personnel_elaboro TEXT,
  personnel_superviso TEXT,
  personnel_tecnico TEXT,
  activities JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. Esquema privado y función auxiliar para consultar el rol sin recursión RLS
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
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

-- 5. Privilegios SQL explícitos (Principio de mínimo privilegio)
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE ALL ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_roles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_roles TO service_role;

REVOKE ALL ON TABLE public.cotizaciones FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotizaciones TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotizaciones TO service_role;

REVOKE ALL ON TABLE public.reportes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reportes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reportes TO service_role;

-- 6. Habilitar Row Level Security (RLS)
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cotizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reportes ENABLE ROW LEVEL SECURITY;

-- 7. Políticas RLS para user_roles
DROP POLICY IF EXISTS "Lectura publica de roles" ON public.user_roles;
DROP POLICY IF EXISTS "Admins pueden gestionar roles" ON public.user_roles;
DROP POLICY IF EXISTS "user_roles_select_own_or_admin" ON public.user_roles;

CREATE POLICY "user_roles_select_own_or_admin"
  ON public.user_roles
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = id
    OR (SELECT private.current_user_role()) IN ('super_admin', 'admin')
  );

-- 8. Políticas RLS para cotizaciones
DROP POLICY IF EXISTS "Acceso completo a usuarios autorizados" ON public.cotizaciones;
DROP POLICY IF EXISTS "Lectura de cotizaciones para todos los roles" ON public.cotizaciones;
DROP POLICY IF EXISTS "Creación de cotizaciones (Editor/Admin)" ON public.cotizaciones;
DROP POLICY IF EXISTS "Edición de cotizaciones (Editor/Admin)" ON public.cotizaciones;
DROP POLICY IF EXISTS "Eliminación de cotizaciones (Admin)" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_select_authorized" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_insert_authorized" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_update_authorized" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_delete_admin" ON public.cotizaciones;

CREATE POLICY "cotizaciones_select_authorized"
  ON public.cotizaciones
  FOR SELECT
  TO authenticated
  USING (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor')
  );

CREATE POLICY "cotizaciones_insert_authorized"
  ON public.cotizaciones
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor')
  );

CREATE POLICY "cotizaciones_update_authorized"
  ON public.cotizaciones
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor')
  )
  WITH CHECK (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor')
  );

CREATE POLICY "cotizaciones_delete_admin"
  ON public.cotizaciones
  FOR DELETE
  TO authenticated
  USING (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin')
  );

-- 9. Políticas RLS para reportes
DROP POLICY IF EXISTS "Acceso total para tecnicos autenticados" ON public.reportes;
DROP POLICY IF EXISTS "reportes_all_staff" ON public.reportes;

CREATE POLICY "reportes_all_staff"
  ON public.reportes
  FOR ALL
  TO authenticated
  USING (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  )
  WITH CHECK (
    (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  );

-- 10. Storage: bucket 'reportes-fotos' y políticas completas (SELECT, INSERT, UPDATE, DELETE)
INSERT INTO storage.buckets (id, name, public)
VALUES ('reportes-fotos', 'reportes-fotos', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "Permitir lectura publica" ON storage.objects;
DROP POLICY IF EXISTS "Permitir subida autenticada" ON storage.objects;
DROP POLICY IF EXISTS "Permitir actualizacion autenticada" ON storage.objects;
DROP POLICY IF EXISTS "Permitir eliminacion autenticada" ON storage.objects;

CREATE POLICY "Permitir lectura publica"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'reportes-fotos'
    AND (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  );

CREATE POLICY "Permitir subida autenticada"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'reportes-fotos'
    AND (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  );

CREATE POLICY "Permitir actualizacion autenticada"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'reportes-fotos'
    AND (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  )
  WITH CHECK (
    bucket_id = 'reportes-fotos'
    AND (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  );

CREATE POLICY "Permitir eliminacion autenticada"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'reportes-fotos'
    AND (SELECT private.current_user_role()) IN ('super_admin', 'admin', 'editor', 'reportero')
  );

NOTIFY pgrst, 'reload schema';
