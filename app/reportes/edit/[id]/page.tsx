"use client";

import React, { useEffect, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Printer, AlertTriangle } from 'lucide-react';
import { ReportSchema, ReportFormData } from '../../../../schema/reportSchema';
import { BRAND } from '../../constants';
import {
  uploadReportImagesToStorage,
  type UploadProgress,
} from '../../../../lib/storage-upload';

import { ReportHeader } from '../../components/ReportHeader';
import { GeneralInfo } from '../../components/GeneralInfo';
import { Personnel } from '../../components/Personnel';
import { Activities } from '../../components/Activities';
import { PrintView } from '../../components/PrintView';
import { saveReporte, getReporteById } from '../../actions';

export default function EditReportPage() {
  const params = useParams();
  const router = useRouter();
  const reportId = params?.id as string;

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [errorState, setErrorState] = useState<{ message: string; sessionExpired?: boolean } | null>(null);

  const methods = useForm<ReportFormData>({
    resolver: zodResolver(ReportSchema),
    defaultValues: {
      id: '',
      fecha: '',
      clienteData: { nombre: '', direccion: '', contacto: '', telefono: '' },
      personnel: { elaboro: '', superviso: '', tecnico: '' },
      activities: [],
      syncStatus: 'synced',
      updatedAt: 0,
    },
  });

  // Hidratación desde Supabase
  useEffect(() => {
    const fetchReport = async () => {
      if (!reportId) return;
      try {
        const data = await getReporteById(reportId);
        if (data) {
          methods.reset(data as ReportFormData);
        } else {
          alert('No se encontró el reporte o tu sesión expiró.');
          router.push('/reportes/list');
        }
      } catch (err) {
        console.error('Error fetching report:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchReport();
  }, [reportId, methods, router]);

  const handleActualizarNube = async () => {
    setIsSubmitting(true);
    setErrorState(null);
    setUploadProgress(null);

    try {
      const currentData = methods.getValues();

      // Subir cualquier foto nueva directamente a Supabase Storage desde el navegador
      const reportWithUrls = await uploadReportImagesToStorage(currentData, {
        onProgress: (p) => setUploadProgress(p),
        persistIncrementalDraft: false,
      });

      setUploadProgress({
        stage: 'database',
        uploadedImages: 0,
        totalImages: 0,
        message: 'Guardando cambios en Supabase...',
      });

      const response = await saveReporte(reportWithUrls);

      if (response.success) {
        alert('¡Reporte actualizado exitosamente en Supabase!');
        router.push('/reportes/list');
      } else {
        setErrorState({
          message: response.error || 'Error al actualizar el reporte.',
          sessionExpired: response.code === 'SESSION_EXPIRED',
        });
      }
    } catch (err: unknown) {
      const errorObj = err as Error & { code?: string };
      console.error(err);
      setErrorState({
        message: errorObj?.message || 'Error inesperado al actualizar el reporte.',
        sessionExpired: errorObj?.code === 'SESSION_EXPIRED',
      });
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#2bb6b1]"></div>
      </div>
    );
  }

  return (
    <FormProvider {...methods}>
      <form onSubmit={(e) => e.preventDefault()}>
        <div className="min-h-screen bg-slate-50 font-sans text-slate-800 selection:bg-[#2bb6b1] selection:text-white print:min-h-0 print:bg-white">
          <ReportHeader />

          <main className="max-w-4xl mx-auto px-4 py-8 print:hidden">
            <div className="space-y-8">
              <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm font-medium text-center">
                Estás editando el reporte <b>{methods.watch('folio') || reportId}</b>
              </div>

              {errorState && (
                <div
                  role="alert"
                  className="p-4 rounded-2xl border bg-rose-50 border-rose-200 text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={20} className="shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
                    <p className="text-sm font-medium">{errorState.message}</p>
                  </div>
                  {errorState.sessionExpired && (
                    <Link
                      href="/login"
                      className="shrink-0 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700"
                    >
                      Iniciar Sesión
                    </Link>
                  )}
                </div>
              )}

              <GeneralInfo />

              <Activities />

              <Personnel />

              <div className="pt-8 pb-16 space-y-4 flex flex-col items-center">
                {isSubmitting && uploadProgress && (
                  <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
                    <p className="text-xs font-bold text-slate-600">{uploadProgress.message}</p>
                    <progress
                      className="w-full h-2.5 rounded-full overflow-hidden accent-[#2bb6b1]"
                      value={uploadProgress.totalImages > 0 ? uploadProgress.uploadedImages : undefined}
                      max={uploadProgress.totalImages > 0 ? uploadProgress.totalImages : undefined}
                      aria-label="Progreso de actualización de reporte"
                    />
                  </div>
                )}

                <div className="flex flex-wrap gap-4 justify-center w-full max-w-2xl print:hidden">
                  <button
                    type="button"
                    onClick={() => router.push('/reportes/list')}
                    className="flex items-center gap-2 px-6 py-3 rounded-xl font-bold bg-white text-slate-700 border-2 border-slate-200 hover:bg-slate-50 transition-all shadow-sm"
                  >
                    Cancelar Edición
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white shadow-md hover:-translate-y-1 transition-all"
                    style={{ backgroundColor: BRAND.blue }}
                  >
                    <Printer size={18} aria-hidden="true" />
                    Generar PDF
                  </button>

                  <button
                    type="button"
                    onClick={handleActualizarNube}
                    disabled={isSubmitting}
                    className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white shadow-md hover:-translate-y-1 transition-all w-full sm:w-auto justify-center ${
                      isSubmitting ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                    style={{ backgroundColor: BRAND.green }}
                  >
                    {isSubmitting ? uploadProgress?.message || 'Actualizando...' : 'Guardar Cambios (Nube)'}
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
