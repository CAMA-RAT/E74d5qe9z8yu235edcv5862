'use client';

import { createClient } from '@/utils/supabase/client';
import { db } from './db';
import type { ReportFormData } from '../schema/reportSchema';
import type { CotizacionFormData } from '../schema/cotizacionSchema';
import { saveReporte } from '../app/reportes/actions';
import { saveCotizacion } from '../app/cotizaciones/actions';

export interface UploadProgress {
  stage: 'auth' | 'images' | 'database';
  uploadedImages: number;
  totalImages: number;
  message: string;
}

export interface SyncItemResult {
  success: boolean;
  code?: string;
  error?: string;
  folio?: string;
  reassignedFolio?: string;
  previousFolio?: string;
}

export function hasMeaningfulReportData(report: Partial<ReportFormData> | undefined | null): boolean {
  if (!report) return false;
  const c = report.clienteData;
  const p = report.personnel;
  const hasClient = Boolean(
    c?.nombre?.trim() || c?.direccion?.trim() || c?.contacto?.trim() || c?.telefono?.trim()
  );
  const hasPersonnel = Boolean(
    p?.elaboro?.trim() || p?.superviso?.trim() || p?.tecnico?.trim()
  );
  const hasActivities = Boolean(
    report.activities?.some(
      (a) => Boolean(a.description?.trim()) || (a.images && a.images.length > 0)
    )
  );
  return hasClient || hasPersonnel || hasActivities;
}

export function hasMeaningfulCotizacionData(cot: Partial<CotizacionFormData> | undefined | null): boolean {
  if (!cot) return false;
  const c = cot.clienteData;
  const hasClient = Boolean(
    c?.nombre?.trim() || c?.direccion?.trim() || c?.correo?.trim() || c?.telefono?.trim()
  );
  const hasPartidas = Boolean(
    cot.partidas?.some(
      (p) => Boolean(p.desc?.trim()) || (typeof p.unit === 'number' && p.unit > 0)
    )
  );
  const hasNotas = Boolean(cot.notas?.some((n) => Boolean(n.text?.trim())));
  return hasClient || hasPartidas || hasNotas;
}

export function countReportImages(report: ReportFormData): { total: number; pendingBase64: number } {
  let total = 0;
  let pendingBase64 = 0;
  for (const act of report.activities || []) {
    for (const img of act.images || []) {
      total += 1;
      if (img.dataUrl && !img.dataUrl.startsWith('http://') && !img.dataUrl.startsWith('https://')) {
        pendingBase64 += 1;
      }
    }
  }
  return { total, pendingBase64 };
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; contentType: string; ext: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  const contentType = match?.[1] || 'image/jpeg';
  const base64 = (match ? match[2] : dataUrl.replace(/^data:image\/\w+;base64,/, '')).replace(/\s/g, '');

  const byteCharacters = atob(base64);
  const byteNumbers = new Uint8Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }

  let ext = 'jpg';
  if (contentType.includes('png')) ext = 'png';
  else if (contentType.includes('webp')) ext = 'webp';

  return {
    blob: new Blob([byteNumbers], { type: contentType }),
    contentType,
    ext,
  };
}

export async function ensureBrowserSession(): Promise<{ ok: true; userId: string } | { ok: false; code: 'SESSION_EXPIRED' | 'OFFLINE'; error: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: 'OFFLINE',
      error: 'Sin conexión a internet. Tus borradores permanecen guardados en este dispositivo.',
    };
  }

  const supabase = createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (!userError && userData?.user) {
    return { ok: true, userId: userData.user.id };
  }

  // Intentamos refrescar el token una vez antes de marcar sesión expirada
  const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
  if (!refreshError && refreshed?.user) {
    return { ok: true, userId: refreshed.user.id };
  }

  return {
    ok: false,
    code: 'SESSION_EXPIRED',
    error: 'Tu sesión expiró. Vuelve a iniciar sesión para subir tus reportes (no se borrará ningún borrador local).',
  };
}

export async function uploadReportImagesToStorage(
  report: ReportFormData,
  options?: {
    onProgress?: (progress: UploadProgress) => void;
    persistIncrementalDraft?: boolean;
  }
): Promise<ReportFormData> {
  const persistIncrementalDraft = options?.persistIncrementalDraft ?? true;
  const onProgress = options?.onProgress;

  onProgress?.({
    stage: 'auth',
    uploadedImages: 0,
    totalImages: 0,
    message: 'Verificando sesión...',
  });

  const sessionCheck = await ensureBrowserSession();
  if (!sessionCheck.ok) {
    const err = new Error(sessionCheck.error) as Error & { code?: string };
    err.code = sessionCheck.code;
    throw err;
  }

  const { pendingBase64 } = countReportImages(report);
  if (pendingBase64 === 0) {
    return report;
  }

  const supabase = createClient();
  let uploadedCount = 0;

  // Copia profunda mutable para ir reemplazando dataUrl por URL pública sin mutar el objeto recibido
  const workingReport: ReportFormData = {
    ...report,
    activities: (report.activities || []).map((act) => ({
      ...act,
      images: (act.images || []).map((img) => ({ ...img })),
    })),
  };

  onProgress?.({
    stage: 'images',
    uploadedImages: 0,
    totalImages: pendingBase64,
    message: `Subiendo fotos (0/${pendingBase64})...`,
  });

  for (let aIdx = 0; aIdx < workingReport.activities.length; aIdx++) {
    const activity = workingReport.activities[aIdx];
    for (let iIdx = 0; iIdx < activity.images.length; iIdx++) {
      const image = activity.images[iIdx];
      if (!image.dataUrl || image.dataUrl.startsWith('http://') || image.dataUrl.startsWith('https://')) {
        continue;
      }

      const { blob, contentType, ext } = dataUrlToBlob(image.dataUrl);
      const filePath = `reportes/${workingReport.id}/${image.localId}.${ext}`;

      let lastError: string | null = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { error: uploadError } = await supabase.storage
          .from('reportes-fotos')
          .upload(filePath, blob, {
            contentType,
            upsert: true,
          });

        if (!uploadError) {
          lastError = null;
          break;
        }

        lastError = uploadError.message;
        // Si es error de auth/permisos, no reintentar
        if (/jwt|token|unauth|row-level security|permission|403|401/i.test(uploadError.message)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }

      if (lastError) {
        const err = new Error(`Error subiendo foto ${uploadedCount + 1}/${pendingBase64}: ${lastError}`) as Error & { code?: string };
        if (/jwt|token|unauth|401/i.test(lastError)) {
          err.code = 'SESSION_EXPIRED';
        }
        throw err;
      }

      const { data: publicUrlData } = supabase.storage
        .from('reportes-fotos')
        .getPublicUrl(filePath);

      workingReport.activities[aIdx].images[iIdx] = {
        ...image,
        dataUrl: publicUrlData.publicUrl,
      };

      uploadedCount += 1;

      // Guardado incremental en IndexedDB: si se corta internet, las fotos ya subidas no se re-suben
      if (persistIncrementalDraft) {
        try {
          await db.reportes_drafts.put({
            ...workingReport,
            updatedAt: Date.now(),
          });
        } catch (dbErr) {
          console.warn('[Sync] No se pudo actualizar URL incremental en IndexedDB:', dbErr);
        }
      }

      onProgress?.({
        stage: 'images',
        uploadedImages: uploadedCount,
        totalImages: pendingBase64,
        message: `Subiendo fotos (${uploadedCount}/${pendingBase64})...`,
      });
    }
  }

  return workingReport;
}

export async function syncSingleReportDraft(
  report: ReportFormData,
  options?: {
    onProgress?: (progress: UploadProgress) => void;
    deleteFromIndexedDbOnSuccess?: boolean;
  }
): Promise<SyncItemResult> {
  const deleteFromDb = options?.deleteFromIndexedDbOnSuccess ?? true;
  let latestReport = report;

  try {
    latestReport = await uploadReportImagesToStorage(report, {
      onProgress: options?.onProgress,
      persistIncrementalDraft: deleteFromDb,
    });

    options?.onProgress?.({
      stage: 'database',
      uploadedImages: countReportImages(report).pendingBase64,
      totalImages: countReportImages(report).pendingBase64,
      message: 'Guardando reporte en Supabase...',
    });

    const response = await saveReporte(latestReport);

    if (!response.success) {
      if (deleteFromDb) {
        await db.reportes_drafts.put({
          ...latestReport,
          syncStatus: 'pending_sync',
          updatedAt: Date.now(),
        });
      }
      return {
        success: false,
        code: response.code,
        error: response.error || 'Error guardando el reporte en Supabase.',
      };
    }

    if (deleteFromDb) {
      await db.reportes_drafts.delete(report.id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('ecotermic:draft-removed', {
            detail: { kind: 'reporte', id: report.id },
          })
        );
      }
    }

    return {
      success: true,
      folio: response.folio,
    };
  } catch (err: unknown) {
    const errorObj = err as Error & { code?: string };
    const message = errorObj?.message || 'Error inesperado al sincronizar el reporte.';
    if (deleteFromDb) {
      try {
        await db.reportes_drafts.put({
          ...latestReport,
          syncStatus: 'pending_sync',
          updatedAt: Date.now(),
        });
      } catch {
        // Ignorar fallo secundario de IndexedDB
      }
    }
    return {
      success: false,
      code: errorObj?.code,
      error: message,
    };
  }
}

export async function syncSingleCotizacionDraft(
  cotizacion: CotizacionFormData,
  options?: {
    deleteFromIndexedDbOnSuccess?: boolean;
  }
): Promise<SyncItemResult> {
  const deleteFromDb = options?.deleteFromIndexedDbOnSuccess ?? true;

  try {
    const sessionCheck = await ensureBrowserSession();
    if (!sessionCheck.ok) {
      if (deleteFromDb) {
        await db.cotizaciones_drafts.put({
          ...cotizacion,
          syncStatus: 'pending_sync',
          updatedAt: Date.now(),
        });
      }
      return {
        success: false,
        code: sessionCheck.code,
        error: sessionCheck.error,
      };
    }

    const response = await saveCotizacion(cotizacion);

    if (!response.success) {
      if (deleteFromDb) {
        await db.cotizaciones_drafts.put({
          ...cotizacion,
          syncStatus: 'pending_sync',
          updatedAt: Date.now(),
        });
      }
      return {
        success: false,
        code: response.code,
        error: response.error || 'Error guardando la cotización en Supabase.',
      };
    }

    if (deleteFromDb) {
      await db.cotizaciones_drafts.delete(cotizacion.id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('ecotermic:draft-removed', {
            detail: { kind: 'cotizacion', id: cotizacion.id },
          })
        );
      }
    }

    return {
      success: true,
      folio: response.folio,
      reassignedFolio: response.reassignedFolio,
      previousFolio: response.previousFolio,
    };
  } catch (err: unknown) {
    const errorObj = err as Error & { code?: string };
    if (deleteFromDb) {
      try {
        await db.cotizaciones_drafts.put({
          ...cotizacion,
          syncStatus: 'pending_sync',
          updatedAt: Date.now(),
        });
      } catch {
        // Ignorar fallo secundario
      }
    }
    return {
      success: false,
      code: errorObj?.code,
      error: errorObj?.message || 'Error inesperado al sincronizar la cotización.',
    };
  }
}

