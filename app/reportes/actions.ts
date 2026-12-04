'use server';

import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { ActivityData, ActivityImageData, ReportFormData } from '../../schema/reportSchema';

export interface ReporteRow {
  id: string;
  folio: string;
  fecha: string;
  cliente_nombre: string | null;
  cliente_direccion: string | null;
  cliente_contacto: string | null;
  cliente_telefono: string | null;
  personnel_elaboro: string | null;
  personnel_superviso: string | null;
  personnel_tecnico: string | null;
  activities: ActivityData[] | null;
  created_at: string;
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

export async function saveReporte(payload: ReportFormData): Promise<{
  success: boolean;
  folio?: string;
  code?: string;
  error?: string;
}> {
  const supabase = await createClient();

  try {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return {
        success: false,
        code: 'SESSION_EXPIRED',
        error: 'Tu sesión expiró o no has iniciado sesión. Vuelve a iniciar sesión para sincronizar (tus borradores locales están a salvo).',
      };
    }

    if (!payload?.id) {
      return {
        success: false,
        code: 'INVALID_PAYLOAD',
        error: 'El reporte no tiene un identificador válido.',
      };
    }

    // 1. Respaldo por si algún cliente antiguo aún manda imágenes en base64;
    // el flujo normal ya sube las fotos directamente desde el navegador a Storage.
    const activitiesWithUrls = await Promise.all(
      (payload.activities || []).map(async (activity) => {
        const imagesWithUrls = await Promise.all(
          (activity.images || []).map(async (image) => {
            if (!image.dataUrl || image.dataUrl.startsWith('http://') || image.dataUrl.startsWith('https://')) {
              return image;
            }

            const match = image.dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
            const contentType = match?.[1] || 'image/jpeg';
            const base64Data = (match ? match[2] : image.dataUrl.replace(/^data:image\/\w+;base64,/, '')).replace(/\s/g, '');
            const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
            const buffer = Buffer.from(base64Data, 'base64');
            const fileName = `reportes/${payload.id}/${image.localId}.${ext}`;

            const { error: uploadError } = await supabase.storage
              .from('reportes-fotos')
              .upload(fileName, buffer, {
                contentType,
                upsert: true,
              });

            if (uploadError) {
              console.error('Error subiendo imagen en servidor:', uploadError);
              throw new Error(`Error subiendo imagen a Supabase Storage: ${uploadError.message}`);
            }

            const { data: publicUrlData } = supabase.storage
              .from('reportes-fotos')
              .getPublicUrl(fileName);

            return {
              ...image,
              dataUrl: publicUrlData.publicUrl,
            };
          })
        );

        return {
          ...activity,
          images: imagesWithUrls,
        };
      })
    );

    // 2. Preparar el payload final para la BD preservando folio si ya existe
    const folio =
      payload.folio && payload.folio.trim().length > 0
        ? payload.folio.trim()
        : `REP-${payload.id.substring(0, 8).toUpperCase()}`;

    const dataToInsert = {
      id: payload.id,
      folio,
      fecha: normalizeDate(payload.fecha),
      cliente_nombre: payload.clienteData?.nombre || '',
      cliente_direccion: payload.clienteData?.direccion || '',
      cliente_contacto: payload.clienteData?.contacto || '',
      cliente_telefono: payload.clienteData?.telefono || '',
      personnel_elaboro: payload.personnel?.elaboro || '',
      personnel_superviso: payload.personnel?.superviso || '',
      personnel_tecnico: payload.personnel?.tecnico || '',
      activities: activitiesWithUrls,
    };

    // 3. Upsert en la tabla 'reportes'
    const { error: dbError } = await supabase
      .from('reportes')
      .upsert([dataToInsert], { onConflict: 'id' });

    if (dbError) {
      console.error('Error guardando reporte en BD:', dbError);
      return {
        success: false,
        code: dbError.code,
        error: dbError.message,
      };
    }

    revalidatePath('/reportes');
    revalidatePath('/reportes/list');
    return { success: true, folio };
  } catch (error: unknown) {
    console.error('Error general saveReporte:', error);
    const message = error instanceof Error ? error.message : 'Error desconocido al guardar el reporte';
    return { success: false, error: message };
  }
}

export async function getReportesWithStatus(): Promise<{
  data: ReporteRow[];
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
      error: 'Tu sesión expiró o no has iniciado sesión. Vuelve a iniciar sesión para ver los reportes en la nube.',
    };
  }

  const { data, error } = await supabase
    .from('reportes')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error cargando reportes desde Supabase:', error);
    return {
      data: [],
      code: error.code,
      error: `Error al consultar reportes en Supabase: ${error.message}`,
    };
  }

  return { data: data || [], error: null };
}

export async function getReportes() {
  const { data } = await getReportesWithStatus();
  return data;
}

export async function getReporteById(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return null;
  }

  const { data, error } = await supabase
    .from('reportes')
    .select('*')
    .eq('id', id)
    .single();

  if (error) {
    console.error('Error fetching reporte:', error);
    return null;
  }

  if (data) {
    return {
      id: data.id,
      folio: data.folio,
      fecha: data.fecha,
      clienteData: {
        nombre: data.cliente_nombre || '',
        direccion: data.cliente_direccion || '',
        contacto: data.cliente_contacto || '',
        telefono: data.cliente_telefono || '',
      },
      personnel: {
        elaboro: data.personnel_elaboro || '',
        superviso: data.personnel_superviso || '',
        tecnico: data.personnel_tecnico || '',
      },
      activities: data.activities || [],
      syncStatus: 'synced' as const,
      updatedAt: Date.now(),
    };
  }

  return null;
}

export async function deleteReporte(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      success: false,
      code: 'SESSION_EXPIRED',
      error: 'Tu sesión expiró. Inicia sesión de nuevo para eliminar reportes.',
    };
  }

  // 1. Obtener el reporte para saber qué imágenes borrar
  const { data: reporte, error: fetchError } = await supabase
    .from('reportes')
    .select('activities')
    .eq('id', id)
    .single();

  if (fetchError) {
    return { success: false, error: `No se pudo encontrar el reporte para eliminar: ${fetchError.message}` };
  }

  // 2. Extraer las rutas de las imágenes en el Storage
  const pathsToDelete: string[] = [];
  if (Array.isArray(reporte?.activities)) {
    (reporte.activities as ActivityData[]).forEach((act) => {
      act.images?.forEach((img: ActivityImageData) => {
        if (img.dataUrl && img.dataUrl.includes('reportes-fotos/')) {
          const urlParts = img.dataUrl.split('reportes-fotos/');
          if (urlParts.length > 1) {
            const cleanPath = decodeURIComponent(urlParts[1].split('?')[0]);
            if (cleanPath) pathsToDelete.push(cleanPath);
          }
        }
      });
    });
  }

  // 3. Borrar imágenes del Bucket si existen
  if (pathsToDelete.length > 0) {
    const { error: storageError } = await supabase.storage
      .from('reportes-fotos')
      .remove(pathsToDelete);

    if (storageError) {
      console.error('Error borrando fotos del bucket:', storageError);
    }
  }

  // 4. Borrar el registro de la Base de Datos
  const { error: dbError } = await supabase
    .from('reportes')
    .delete()
    .eq('id', id);

  if (dbError) {
    return { success: false, error: dbError.message };
  }

  revalidatePath('/reportes/list');
  return { success: true };
}
