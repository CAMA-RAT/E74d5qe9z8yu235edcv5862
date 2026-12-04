import React from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { getCotizacionesWithStatus, getUserRole } from '../actions';
import CotizacionesTable from '@/components/CotizacionesTable';

export default async function CotizacionesListPage() {
  const [{ data: cotizaciones, error, code }, role] = await Promise.all([
    getCotizacionesWithStatus(),
    getUserRole(),
  ]);

  return (
    <div className="p-4 md:p-8 min-h-screen bg-gray-100 text-slate-800 font-sans">
      <main className="max-w-6xl mx-auto space-y-6">
        <div className="flex justify-between items-center bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex-wrap gap-4">
          <div>
            <h1 className="text-2xl font-black text-[#175ca8]">Base de Datos de Cotizaciones</h1>
            <p className="text-sm text-slate-500 mt-1">
              Tu rol actual es: <span className="font-bold text-slate-700 uppercase">{role || 'No autenticado'}</span>
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap justify-end">
            {role !== 'reportero' && (
              <Link
                href="/cotizaciones"
                className="px-6 py-2 bg-[#2bb6b1] text-white font-bold rounded shadow hover:-translate-y-0.5 transition-all text-sm whitespace-nowrap"
              >
                Nueva Cotización
              </Link>
            )}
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
                <p className="font-bold text-sm">No se pudieron cargar las cotizaciones desde Supabase</p>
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

        <CotizacionesTable cotizaciones={cotizaciones} />
      </main>
    </div>
  );
}
