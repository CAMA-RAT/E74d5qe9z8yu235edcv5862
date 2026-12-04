import React from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { getReportesWithStatus } from '../actions';
import ReportesTable from '@/components/ReportesTable';
import { getUserRole } from '../../cotizaciones/actions';

export default async function ReportesListPage() {
  const [{ data: reportes, error, code }, role] = await Promise.all([
    getReportesWithStatus(),
    getUserRole(),
  ]);

  return (
    <div className="p-4 md:p-8 min-h-screen bg-gray-100 text-slate-800 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex justify-between items-center bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex-wrap gap-4">
          <div>
            <h1 className="text-2xl font-black text-[#2bb6b1]">Base de Datos de Reportes</h1>
            <p className="text-sm text-slate-500 mt-1">
              Tu rol actual es: <span className="font-bold text-slate-700 uppercase">{role || 'No autenticado'}</span>
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/reportes"
              className="px-6 py-2 bg-[#2bb6b1] text-white font-bold rounded shadow hover:-translate-y-0.5 transition-all text-sm"
            >
              Nuevo Reporte
            </Link>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
              <div>
                <p className="font-bold text-sm">No se pudieron cargar los reportes desde Supabase</p>
                <p className="text-xs text-rose-700 mt-0.5">{error}</p>
              </div>
            </div>
            {code === 'SESSION_EXPIRED' && (
              <Link
                href="/login"
                className="shrink-0 px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 text-center"
              >
                Iniciar Sesión
              </Link>
            )}
          </div>
        )}

        <ReportesTable reportes={reportes} />
      </div>
    </div>
  );
}
