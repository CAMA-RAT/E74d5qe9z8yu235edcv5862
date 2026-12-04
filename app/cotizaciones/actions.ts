'use server';

import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { CotizacionFormData, NotaData, PartidaData } from '../../schema/cotizacionSchema';

export interface CotizacionRow {
  id: string;
  folio: string;
  fecha: string;
  cliente_nombre: string | null;
  cliente_telefono: string | null;
  cliente_correo: string | null;
  cliente_direccion: string | null;
  tasa_iva: number | null;
  subtotal: number;
  iva: number;
  total: number;
  estado: string | null;
  partidas: PartidaData[];
  notas: NotaData[];
  creado_por: string | null;
  created_at: string | null;
  updated_at: string | null;
}

function getTodayIsoDate() {
  return new Date().toISOString().split('T')[0];
}

function normalizeDate(fecha: string | undefined | null): string {
  if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha.trim())) {
    return fecha.trim();
  }
  return getTodayIsoDate();
}

function toSafeNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function getUserRole() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError) {
    console.error('Auth Error:', authError);
  }

  if (!user) {
    return 'No autenticado';
  }

  const { data: roleData, error: dbError } = await supabase
    .from('user_roles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (dbError) {
    console.error('Error al obtener rol de BD:', dbError.message, dbError.code, dbError.details);
    return 'Sin Rol';
  }

  if (!roleData) {
    return 'UUID no encontrado';
  }

  return roleData.role;
}

export async function getCotizacionesWithStatus(): Promise<{
  data: CotizacionRow[];
  error: string | null;
  code?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      data: [],
      code: 'SESSION_EXPIRED',
      error: 'Tu sesión expiró o no has iniciado sesión. Vuelve a iniciar sesión para ver las cotizaciones.',
    };
  }

  const { data, error } = await supabase
    .from('cotizaciones')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error cargando cotizaciones desde Supabase:', error);
    return {
      data: [],
      code: error.code,
      error: `Error al consultar cotizaciones en Supabase: ${error.message}`,
    };
  }

  return { data: data || [], error: null };
}

export async function getCotizaciones() {
  const { data } = await getCotizacionesWithStatus();
  return data;
}

export async function getNextFolio(fecha: string) {
  const safeFecha = normalizeDate(fecha);
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return `${safeFecha}-#1`;
  }

  const { data, error } = await supabase
    .from('cotizaciones')
    .select('folio')
    .eq('fecha', safeFecha);

  if (error || !data || data.length === 0) {
    return `${safeFecha}-#1`;
  }

  let maxNum = 0;
  for (const cot of data) {
    const parts = (cot.folio || '').split('-#');
    if (parts.length === 2) {
      const num = parseInt(parts[1], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }

  return `${safeFecha}-#${maxNum + 1}`;
}

export async function saveCotizacion(payload: CotizacionFormData): Promise<{
  success: boolean;
  data?: CotizacionRow;
  folio?: string;
  reassignedFolio?: string;
  previousFolio?: string;
  code?: string;
  error?: string;
}> {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      success: false,
      code: 'SESSION_EXPIRED',
      error: 'Tu sesión expiró o no has iniciado sesión. Vuelve a iniciar sesión para subir la cotización (tus borradores locales están a salvo).',
    };
  }

  if (!payload?.id) {
    return {
      success: false,
      code: 'INVALID_PAYLOAD',
      error: 'La cotización no tiene un identificador válido.',
    };
  }

  const safeFecha = normalizeDate(payload.fecha);

  // Sanitizamos partidas y tasaIva (respetando tasaIva === 0 y evitando NaN)
  const sanitizedPartidas = (payload.partidas || []).map((p) => ({
    id: p.id,
    desc: p.desc || '',
    cant: Math.max(0, toSafeNumber(p.cant, 0)),
    unit: Math.max(0, toSafeNumber(p.unit, 0)),
  }));

  const safeTasaIva = Math.max(0, toSafeNumber(payload.tasaIva, 16));
  const subtotal = sanitizedPartidas.reduce((acc, p) => acc + p.cant * p.unit, 0);
  const iva = subtotal * (safeTasaIva / 100);
  const total = subtotal + iva;

  // Asegurar que no suba con el texto placeholder "Cargando..." o vacío
  const initialFolio =
    payload.folio && payload.folio.trim() && payload.folio.trim() !== 'Cargando...'
      ? payload.folio.trim()
      : await getNextFolio(safeFecha);

  // Verificar si ya existe para preservar creado_por original si se está editando
  const { data: existingRow } = await supabase
    .from('cotizaciones')
    .select('id, creado_por')
    .eq('id', payload.id)
    .maybeSingle();

  let candidateFolio = initialFolio;
  let reassignedFrom: string | undefined;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const dataToInsert = {
      id: payload.id,
      folio: candidateFolio,
      fecha: safeFecha,
      cliente_nombre: payload.clienteData?.nombre || '',
      cliente_telefono: payload.clienteData?.telefono || '',
      cliente_correo: payload.clienteData?.correo || '',
      cliente_direccion: payload.clienteData?.direccion || '',
      tasa_iva: safeTasaIva,
      subtotal,
      iva,
      total,
      partidas: sanitizedPartidas,
      notas: payload.notas || [],
      creado_por: existingRow?.creado_por || user.id,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('cotizaciones')
      .upsert([dataToInsert], { onConflict: 'id' })
      .select()
      .single();

    if (!error) {
      revalidatePath('/cotizaciones');
      revalidatePath('/cotizaciones/list');
      return {
        success: true,
        data,
        folio: candidateFolio,
        reassignedFolio: reassignedFrom ? candidateFolio : undefined,
        previousFolio: reassignedFrom,
      };
    }

    // Colisión por restricción UNIQUE en folio (ej. borrador guardado offline en otro día/dispositivo)
    if (error.code === '23505' && /folio/i.test(`${error.message} ${error.details || ''}`) && attempt < 3) {
      reassignedFrom = reassignedFrom || candidateFolio;
      candidateFolio = await getNextFolio(safeFecha);
      continue;
    }

    console.error('Error saving cotizacion:', error);
    return {
      success: false,
      code: error.code,
      error: error.message,
    };
  }

  return {
    success: false,
    code: 'FOLIO_CONFLICT',
    error: 'No se pudo asignar un folio único después de varios intentos. Intenta nuevamente.',
  };
}

export async function getCotizacionById(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return null;
  }

  const { data, error } = await supabase
    .from('cotizaciones')
    .select('*')
    .eq('id', id)
    .single();

  if (error) {
    console.error('Error fetching cotizacion:', error);
    return null;
  }

  if (data) {
    return {
      id: data.id,
      folio: data.folio,
      fecha: data.fecha,
      clienteData: {
        nombre: data.cliente_nombre || '',
        telefono: data.cliente_telefono || '',
        correo: data.cliente_correo || '',
        direccion: data.cliente_direccion || '',
      },
      tasaIva: data.tasa_iva !== null && data.tasa_iva !== undefined ? Number(data.tasa_iva) : 16,
      partidas: data.partidas || [],
      notas: data.notas || [],
      syncStatus: 'synced' as const,
      updatedAt: Date.now(),
    };
  }
  return null;
}

export async function deleteCotizacion(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      success: false,
      code: 'SESSION_EXPIRED',
      error: 'Tu sesión expiró. Inicia sesión de nuevo para eliminar cotizaciones.',
    };
  }

  const { error: dbError } = await supabase
    .from('cotizaciones')
    .delete()
    .eq('id', id);

  if (dbError) {
    return { success: false, error: dbError.message };
  }

  revalidatePath('/cotizaciones/list');
  return { success: true };
}
