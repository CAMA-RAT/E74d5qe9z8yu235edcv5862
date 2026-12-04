"use client";

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { v4 as uuidv4 } from 'uuid';
import { AlertTriangle, CheckCircle2, CloudUpload, FilePlus2, Printer, Trash2 } from 'lucide-react';
import { getUserRole, getNextFolio } from './actions';
import { CotizacionSchema, CotizacionFormData } from '../../schema/cotizacionSchema';
import { useAutoSave } from '../../hooks/useAutoSave';
import {
  hasMeaningfulCotizacionData,
  syncSingleCotizacionDraft,
} from '../../lib/storage-upload';
import { CotizacionHeader } from './components/CotizacionHeader';
import { CotizacionGeneralInfo } from './components/CotizacionGeneralInfo';
import { Partidas } from './components/Partidas';
import { CotizacionPrintView } from './components/CotizacionPrintView';

async function createBlankCotizacion(): Promise<CotizacionFormData> {
  const newId = uuidv4();
  const today = new Date().toISOString().split('T')[0];
  let newFolio = `${today}-#1`;
  try {
    newFolio = await getNextFolio(today);
  } catch {
    // Fallback offline seguro
  }
  return {
    id: newId,
    folio: newFolio,
    fecha: today,
    clienteData: { nombre: '', direccion: '', correo: '', telefono: '' },
    partidas: [{ id: uuidv4(), cant: 1, desc: '', unit: 0 }],
    notas: [],
    tasaIva: 16,
    syncStatus: 'draft',
    updatedAt: Date.now(),
  };
}

function CotizacionesPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedDraftId = searchParams.get('draftId');

  const [userRole, setUserRole] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    sessionExpired?: boolean;
  } | null>(null);

  const methods = useForm<CotizacionFormData>({
    resolver: zodResolver(CotizacionSchema),
    defaultValues: {
      id: '',
      folio: 'Cargando...',
      fecha: '',
      clienteData: { nombre: '', direccion: '', correo: '', telefono: '' },
      partidas: [],
      notas: [],
      tasaIva: 16,
      syncStatus: 'draft',
      updatedAt: 0,
    },
  });

  // 1. Cargar rol
  useEffect(() => {
    getUserRole()
      .then((role) => setUserRole(role || 'desconocido'))
      .catch(() => setUserRole('desconocido'));
  }, []);

  // 2. Hidratación inicial del borrador (respeta ?draftId= y busca draft + pending_sync)
  useEffect(() => {
    let active = true;

    const hydrateDraft = async () => {
      try {
        const { db } = await import('../../lib/db');

        if (requestedDraftId) {
          const targetDraft = await db.cotizaciones_drafts.get(requestedDraftId);
          if (active && targetDraft) {
            methods.reset(targetDraft);
            return;
          }
        }

        const allDrafts = await db.cotizaciones_drafts.orderBy('updatedAt').reverse().toArray();
        const latestPending = allDrafts.find(
          (d) => d.syncStatus === 'draft' || d.syncStatus === 'pending_sync'
        );

        if (!active) return;

        if (latestPending) {
          methods.reset(latestPending);
        } else {
          const blank = await createBlankCotizacion();
          if (active) methods.reset(blank);
        }
      } catch (err) {
        console.error('[Dexie] Error cargando cotización:', err);
        const blank = await createBlankCotizacion();
        if (active) methods.reset(blank);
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
      if (detail?.kind === 'cotizacion' && detail.id && detail.id === methods.getValues('id')) {
        createBlankCotizacion().then((blank) => {
          methods.reset(blank);
          if (requestedDraftId) {
            router.replace('/cotizaciones');
          }
        });
      }
    };
    window.addEventListener('ecotermic:draft-removed', onDraftRemoved);
    return () => window.removeEventListener('ecotermic:draft-removed', onDraftRemoved);
  }, [methods, requestedDraftId, router]);

  const handleFechaChange = async (newFecha: string) => {
    methods.setValue('fecha', newFecha);
    try {
      const newFolio = await getNextFolio(newFecha);
      methods.setValue('folio', newFolio);
    } catch {
      // Sin conexión, mantenemos el folio local y se ajusta al sincronizar si hubiera colisión
    }
  };

  const shouldAutoSave = useCallback((data: CotizacionFormData) => hasMeaningfulCotizacionData(data), []);

  // 3. Autoguardado seguro
  const { isSaving, lastSavedAt, saveNow } = useAutoSave<CotizacionFormData>({
    watch: methods.watch,
    getValues: methods.getValues,
    tableName: 'cotizaciones_drafts',
    debounceMs: 1000,
    shouldSave: shouldAutoSave,
  });

  // Crea una nueva cotización guardando el borrador actual si tiene contenido (sin borrar otros)
  const handleNuevaCotizacion = async () => {
    const currentData = methods.getValues();
    if (hasMeaningfulCotizacionData(currentData)) {
      await saveNow(currentData, { forceEvenIfEmpty: true });
    }
    setFeedback(null);
    const blank = await createBlankCotizacion();
    methods.reset(blank);
    if (requestedDraftId) {
      router.replace('/cotizaciones');
    }
  };

  // Descarta ÚNICAMENTE el borrador actual
  const handleDescartarActual = async () => {
    const currentData = methods.getValues();
    if (
      !confirm(
        '¿Seguro que deseas descartar SOLO esta cotización borrador de tu dispositivo? Los demás borradores y cotizaciones en la nube no se borrarán.'
      )
    ) {
      return;
    }

    try {
      const { db } = await import('../../lib/db');
      if (currentData.id) {
        await db.cotizaciones_drafts.delete(currentData.id);
      }
      setFeedback(null);
      const blank = await createBlankCotizacion();
      methods.reset(blank);
      if (requestedDraftId) {
        router.replace('/cotizaciones');
      }
    } catch (err) {
      console.error('Error descartando cotización borrador:', err);
    }
  };

  const handleSubirNube = async () => {
    setIsSubmitting(true);
    setFeedback(null);

    try {
      const currentData = methods.getValues();
      if (!currentData.id) throw new Error('No hay una cotización válida para subir.');

      await saveNow(currentData, { forceEvenIfEmpty: true });

      const result = await syncSingleCotizacionDraft(currentData, {
        deleteFromIndexedDbOnSuccess: true,
      });

      if (result.success) {
        const folioNotice = result.reassignedFolio
          ? ` (El folio ${result.previousFolio} ya estaba ocupado y se reasignó automáticamente a ${result.reassignedFolio}).`
          : '';
        setFeedback({
          type: 'success',
          message: `¡Cotización ${result.folio || ''} subida exitosamente a Supabase!${folioNotice} Lista para capturar una nueva.`,
        });
        if (methods.getValues('id') === currentData.id) {
          const blank = await createBlankCotizacion();
          methods.reset(blank);
        }
        if (requestedDraftId) {
          router.replace('/cotizaciones');
        }
      } else {
        setFeedback({
          type: 'error',
          message: result.error || 'No se pudo subir la cotización. Permanecerá guardada en este dispositivo.',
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
    }
  };

  return (
    <FormProvider {...methods}>
      <form onSubmit={(e) => e.preventDefault()}>
        <main className="min-h-screen bg-slate-100 p-4 font-sans print:min-h-0 print:p-0 print:m-0 print:bg-white text-slate-800">
          <div className="max-w-4xl mx-auto space-y-6 print:space-y-0 print:p-0 print:m-0 print:max-w-none print:w-full">
            <div className="print:hidden">
              <CotizacionHeader userRole={userRole} />
              <div className="bg-white p-6 shadow-2xl rounded-b-xl border border-gray-200">
                {feedback && (
                  <div
                    role={feedback.type === 'error' ? 'alert' : 'status'}
                    aria-live={feedback.type === 'error' ? 'assertive' : 'polite'}
                    className={`mb-6 p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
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
                        className="shrink-0 px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 text-center"
                      >
                        Iniciar Sesión
                      </Link>
                    )}
                  </div>
                )}

                <CotizacionGeneralInfo
                  folio={methods.watch('folio')}
                  fecha={methods.watch('fecha')}
                  onFechaChange={handleFechaChange}
                />
                <Partidas />

                {/* Indicador de Guardado */}
                <div className="mt-4 text-center text-sm font-medium min-h-6 print:hidden">
                  {isSaving ? (
                    <span className="text-amber-600 animate-pulse">Guardando localmente...</span>
                  ) : lastSavedAt ? (
                    <span className="text-emerald-600">
                      Borrador guardado en este dispositivo ({lastSavedAt.toLocaleTimeString()})
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap justify-center gap-3 mt-4 pt-6 border-t border-gray-200 print:hidden">
                  <button
                    type="button"
                    onClick={handleNuevaCotizacion}
                    disabled={isSubmitting}
                    className="flex items-center gap-2 px-5 py-3 rounded-lg font-bold text-[#175ca8] border border-[#175ca8]/30 hover:bg-blue-50 transition-colors shadow-sm disabled:opacity-50"
                    title="Guarda el borrador actual localmente y crea una nueva cotización en blanco"
                  >
                    <FilePlus2 size={18} aria-hidden="true" />
                    Nueva Cotización
                  </button>

                  <button
                    type="button"
                    onClick={() => saveNow(undefined, { forceEvenIfEmpty: true })}
                    disabled={isSubmitting}
                    className="px-5 py-3 rounded-lg font-bold text-slate-700 border border-slate-300 hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                  >
                    Guardar Borrador
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    disabled={isSubmitting}
                    className="flex items-center gap-2 bg-slate-800 text-white px-5 py-3 rounded-lg font-bold hover:bg-slate-700 transition-colors shadow disabled:opacity-50"
                  >
                    <Printer size={18} aria-hidden="true" />
                    PDF
                  </button>

                  <button
                    type="button"
                    onClick={handleSubirNube}
                    disabled={isSubmitting}
                    className={`flex items-center gap-2 bg-emerald-600 text-white px-6 py-3 rounded-lg font-bold hover:bg-emerald-700 transition-colors shadow w-full sm:w-auto justify-center ${
                      isSubmitting ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                  >
                    <CloudUpload size={18} aria-hidden="true" />
                    {isSubmitting ? 'Subiendo...' : 'Subir'}
                  </button>

                  <button
                    type="button"
                    onClick={handleDescartarActual}
                    disabled={isSubmitting}
                    className="flex items-center gap-1.5 px-4 py-3 rounded-lg font-bold text-xs text-rose-600 border border-rose-200 hover:bg-rose-50 transition-colors disabled:opacity-50"
                    title="Descarta únicamente este borrador actual"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Descartar
                  </button>
                </div>
              </div>
            </div>
            <CotizacionPrintView />
          </div>
        </main>
      </form>
    </FormProvider>
  );
}

export default function CotizacionesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-100">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#8cc63f]" />
        </div>
      }
    >
      <CotizacionesPageContent />
    </Suspense>
  );
}
