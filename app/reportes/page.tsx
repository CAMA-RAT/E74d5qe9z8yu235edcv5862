"use client";

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { v4 as uuidv4 } from 'uuid';
import { Printer, CloudUpload, FilePlus2, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { ReportSchema, ReportFormData } from '../../schema/reportSchema';
import { useAutoSave } from '../../hooks/useAutoSave';
import { BRAND } from './constants';
import {
  hasMeaningfulReportData,
  syncSingleReportDraft,
  type UploadProgress,
} from '../../lib/storage-upload';

// Componentes modulares
import { ReportHeader } from './components/ReportHeader';
import { GeneralInfo } from './components/GeneralInfo';
import { Personnel } from './components/Personnel';
import { Activities } from './components/Activities';
import { PrintView } from './components/PrintView';

function createBlankReport(): ReportFormData {
  return {
    id: uuidv4(),
    fecha: new Date().toISOString().split('T')[0],
    clienteData: { nombre: '', direccion: '', contacto: '', telefono: '' },
    personnel: { elaboro: '', superviso: '', tecnico: '' },
    syncStatus: 'draft',
    updatedAt: Date.now(),
    activities: [{ id: uuidv4(), description: '', images: [] }],
  };
}

function ReportesPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedDraftId = searchParams.get('draftId');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    sessionExpired?: boolean;
  } | null>(null);

  const methods = useForm<ReportFormData>({
    resolver: zodResolver(ReportSchema),
    defaultValues: {
      id: '',
      fecha: '',
      clienteData: { nombre: '', direccion: '', contacto: '', telefono: '' },
      personnel: { elaboro: '', superviso: '', tecnico: '' },
      activities: [],
      syncStatus: 'draft',
      updatedAt: 0,
    },
  });

  // 2. Hidratación inicial del borrador (respeta ?draftId= y busca tanto draft como pending_sync)
  useEffect(() => {
    let active = true;

    const hydrateDraft = async () => {
      try {
        const { db } = await import('../../lib/db');

        if (requestedDraftId) {
          const targetDraft = await db.reportes_drafts.get(requestedDraftId);
          if (active && targetDraft) {
            methods.reset(targetDraft);
            return;
          }
        }

        const allDrafts = await db.reportes_drafts.orderBy('updatedAt').reverse().toArray();
        const latestPending = allDrafts.find(
          (d) => d.syncStatus === 'draft' || d.syncStatus === 'pending_sync'
        );

        if (!active) return;

        if (latestPending) {
          methods.reset(latestPending);
        } else {
          methods.reset(createBlankReport());
        }
      } catch (err) {
        console.error('[Dexie] Error cargando borrador:', err);
        if (active) {
          methods.reset(createBlankReport());
        }
      }
    };

    hydrateDraft();
    return () => {
      active = false;
    };
  }, [methods, requestedDraftId]);

  // Si el borrador abierto se sincroniza o elimina desde el Centro de Sincronización, limpiamos el editor
  useEffect(() => {
    const onDraftRemoved = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: string; id: string }>).detail;
      if (detail?.kind === 'reporte' && detail.id && detail.id === methods.getValues('id')) {
        methods.reset(createBlankReport());
        if (requestedDraftId) {
          router.replace('/reportes');
        }
      }
    };
    window.addEventListener('ecotermic:draft-removed', onDraftRemoved);
    return () => window.removeEventListener('ecotermic:draft-removed', onDraftRemoved);
  }, [methods, requestedDraftId, router]);

  const shouldAutoSave = useCallback((data: ReportFormData) => hasMeaningfulReportData(data), []);

  // 3. Autoguardado seguro en IndexedDB
  const { isSaving, lastSavedAt, saveNow } = useAutoSave<ReportFormData>({
    watch: methods.watch,
    getValues: methods.getValues,
    tableName: 'reportes_drafts',
    debounceMs: 1000,
    shouldSave: shouldAutoSave,
  });

  // Inicia un nuevo reporte SIN borrar los demás borradores guardados en el dispositivo
  const handleNuevoReporte = async () => {
    const currentData = methods.getValues();
    if (hasMeaningfulReportData(currentData)) {
      await saveNow(currentData, { forceEvenIfEmpty: true });
    }
    setFeedback(null);
    methods.reset(createBlankReport());
    if (requestedDraftId) {
      router.replace('/reportes');
    }
  };

  // Descarta ÚNICAMENTE el borrador actual (jamás borra otros borradores locales)
  const handleDescartarActual = async () => {
    const currentData = methods.getValues();
    if (
      !confirm(
        '¿Seguro que deseas descartar SOLO este borrador actual de tu dispositivo? Los demás borradores pendientes y reportes en la nube no se verán afectados.'
      )
    ) {
      return;
    }

    try {
      const { db } = await import('../../lib/db');
      if (currentData.id) {
        await db.reportes_drafts.delete(currentData.id);
      }
      setFeedback(null);
      methods.reset(createBlankReport());
      if (requestedDraftId) {
        router.replace('/reportes');
      }
    } catch (err) {
      console.error('Error descartando borrador actual:', err);
    }
  };

  const handleSubirNube = async () => {
    setIsSubmitting(true);
    setFeedback(null);
    setUploadProgress(null);

    try {
      const currentData = methods.getValues();
      if (!currentData.id) throw new Error('No hay un reporte válido para subir.');

      // Guardamos el estado más reciente antes de subir
      await saveNow(currentData, { forceEvenIfEmpty: true });

      const result = await syncSingleReportDraft(currentData, {
        onProgress: (p) => setUploadProgress(p),
        deleteFromIndexedDbOnSuccess: true,
      });

      if (result.success) {
        setFeedback({
          type: 'success',
          message: `¡Reporte ${result.folio || ''} subido exitosamente a Supabase! Las fotos y datos ya están en la nube. Listo para capturar un nuevo reporte.`,
        });
        if (methods.getValues('id') === currentData.id) {
          methods.reset(createBlankReport());
        }
        if (requestedDraftId) {
          router.replace('/reportes');
        }
      } else {
        setFeedback({
          type: 'error',
          message: result.error || 'No se pudo subir el reporte. Quedó guardado en tu dispositivo como pendiente.',
          sessionExpired: result.code === 'SESSION_EXPIRED',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error inesperado al subir.';
      setFeedback({
        type: 'error',
        message: `Error al subir a la nube: ${message}. Tu borrador sigue guardado localmente.`,
      });
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  return (
    <FormProvider {...methods}>
      <form onSubmit={(e) => e.preventDefault()}>
        <div className="min-h-screen bg-slate-50 font-sans text-slate-800 selection:bg-[#2bb6b1] selection:text-white print:min-h-0 print:bg-white">
          <ReportHeader />

          <main className="max-w-4xl mx-auto px-4 py-8 print:hidden">
            <div className="space-y-8">
              {feedback && (
                <div
                  role={feedback.type === 'error' ? 'alert' : 'status'}
                  aria-live={feedback.type === 'error' ? 'assertive' : 'polite'}
                  className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm ${
                    feedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {feedback.type === 'success' ? (
                      <CheckCircle2 size={20} className="shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={20} className="shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
                    )}
                    <p className="text-sm font-medium">{feedback.message}</p>
                  </div>
                  {feedback.sessionExpired && (
                    <Link
                      href="/login"
                      className="shrink-0 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition-colors text-center"
                    >
                      Iniciar Sesión
                    </Link>
                  )}
                </div>
              )}

              <GeneralInfo />

              <Activities />

              <Personnel />

              {/* Acciones */}
              <div className="pt-8 pb-16 space-y-4 flex flex-col items-center">
                {/* Indicador de Autoguardado */}
                <div className="text-sm font-medium min-h-6 flex items-center justify-center print:hidden">
                  {isSaving ? (
                    <span className="text-amber-600 animate-pulse">Guardando localmente...</span>
                  ) : lastSavedAt ? (
                    <span className="text-emerald-600">
                      Borrador guardado en este dispositivo ({lastSavedAt.toLocaleTimeString()})
                    </span>
                  ) : null}
                </div>

                {/* Progreso de subida */}
                {isSubmitting && uploadProgress && (
                  <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
                    <div className="flex justify-between text-xs font-bold text-slate-600">
                      <span>{uploadProgress.message}</span>
                      {uploadProgress.totalImages > 0 && (
                        <span>
                          {Math.round((uploadProgress.uploadedImages / uploadProgress.totalImages) * 100)}%
                        </span>
                      )}
                    </div>
                    <progress
                      className="w-full h-2.5 rounded-full overflow-hidden accent-[#2bb6b1]"
                      value={uploadProgress.totalImages > 0 ? uploadProgress.uploadedImages : undefined}
                      max={uploadProgress.totalImages > 0 ? uploadProgress.totalImages : undefined}
                      aria-label="Progreso de subida de reporte"
                    />
                  </div>
                )}

                <div className="flex flex-wrap gap-3 justify-center w-full max-w-3xl print:hidden">
                  <button
                    type="button"
                    onClick={handleNuevoReporte}
                    disabled={isSubmitting}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold bg-white text-[#175ca8] border-2 border-[#175ca8]/20 hover:bg-blue-50 transition-all shadow-sm disabled:opacity-50"
                    title="Guarda el borrador actual en el dispositivo y abre un reporte en blanco"
                  >
                    <FilePlus2 size={18} aria-hidden="true" />
                    Nuevo Reporte
                  </button>

                  <button
                    type="button"
                    onClick={() => saveNow(undefined, { forceEvenIfEmpty: true })}
                    disabled={isSubmitting}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold bg-white text-slate-700 border-2 border-slate-200 hover:bg-slate-50 transition-all shadow-sm disabled:opacity-50"
                  >
                    Guardar Borrador
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    disabled={isSubmitting}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-white shadow-md hover:-translate-y-0.5 transition-all disabled:opacity-50"
                    style={{ backgroundColor: BRAND.blue }}
                  >
                    <Printer size={18} aria-hidden="true" />
                    PDF
                  </button>

                  <button
                    type="button"
                    onClick={handleSubirNube}
                    disabled={isSubmitting}
                    className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white shadow-md hover:-translate-y-0.5 transition-all w-full sm:w-auto justify-center ${
                      isSubmitting ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                    style={{ backgroundColor: BRAND.green }}
                  >
                    <CloudUpload size={18} aria-hidden="true" />
                    {isSubmitting ? uploadProgress?.message || 'Subiendo...' : 'Subir a la Nube (Supabase)'}
                  </button>

                  <button
                    type="button"
                    onClick={handleDescartarActual}
                    disabled={isSubmitting}
                    className="flex items-center gap-1.5 px-4 py-3 rounded-xl font-bold text-xs bg-white text-rose-600 border border-rose-200 hover:bg-rose-50 transition-all disabled:opacity-50"
                    title="Borra únicamente el borrador abierto actualmente"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Descartar borrador
                  </button>
                </div>
              </div>
            </div>
          </main>

          <PrintView />
        </div>
      </form>
    </FormProvider>
  );
}

export default function ReportesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#2bb6b1]" />
        </div>
      }
    >
      <ReportesPageContent />
    </Suspense>
  );
}
