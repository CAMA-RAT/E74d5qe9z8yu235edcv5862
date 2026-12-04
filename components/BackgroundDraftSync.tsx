"use client";

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { db } from '../lib/db';
import {
  ensureBrowserSession,
  hasMeaningfulCotizacionData,
  hasMeaningfulReportData,
  syncSingleCotizacionDraft,
  syncSingleReportDraft,
} from '../lib/storage-upload';

// Tiempo mínimo de inactividad de un borrador local antes de recuperarlo silenciosamente
// para no interferir con un reporte/cotización que el usuario acaba de empezar a escribir.
const IDLE_THRESHOLD_MS = 2 * 60 * 1000;

export function BackgroundDraftSync() {
  const pathname = usePathname();
  const router = useRouter();

  const isRunningRef = useRef(false);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let cancelled = false;

    const runSilentRecovery = async (resetFailed = false) => {
      if (cancelled || isRunningRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      if (resetFailed) {
        failedIdsRef.current.clear();
      }

      isRunningRef.current = true;
      let syncedAny = false;

      try {
        const [allReportes, allCotizaciones] = await Promise.all([
          db.reportes_drafts.orderBy('updatedAt').toArray(),
          db.cotizaciones_drafts.orderBy('updatedAt').toArray(),
        ]);

        const now = Date.now();
        const currentPath = pathnameRef.current || '';
        const isEditingReporte = currentPath === '/reportes';
        const isEditingCotizacion = currentPath === '/cotizaciones';

        // Si el usuario está actualmente en /reportes, respetamos el borrador más reciente
        // que está abierto en el formulario y solo recuperamos los demás pendientes/antiguos.
        const latestActiveReporteId = isEditingReporte
          ? [...allReportes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]?.id
          : null;

        const latestActiveCotizacionId = isEditingCotizacion
          ? [...allCotizaciones].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]?.id
          : null;

        const reportesToSync = allReportes.filter((r) => {
          if (!r?.id || r.syncStatus === 'synced') return false;
          if (failedIdsRef.current.has(r.id)) return false;
          if (latestActiveReporteId && r.id === latestActiveReporteId) return false;
          if (!hasMeaningfulReportData(r)) return false;
          const isQueued = r.syncStatus === 'pending_sync';
          const isIdle = !r.updatedAt || now - r.updatedAt >= IDLE_THRESHOLD_MS;
          return isQueued || isIdle;
        });

        const cotizacionesToSync = allCotizaciones.filter((c) => {
          if (!c?.id || c.syncStatus === 'synced') return false;
          if (failedIdsRef.current.has(c.id)) return false;
          if (latestActiveCotizacionId && c.id === latestActiveCotizacionId) return false;
          if (!hasMeaningfulCotizacionData(c)) return false;
          const isQueued = c.syncStatus === 'pending_sync';
          const isIdle = !c.updatedAt || now - c.updatedAt >= IDLE_THRESHOLD_MS;
          return isQueued || isIdle;
        });

        if (reportesToSync.length === 0 && cotizacionesToSync.length === 0) {
          return;
        }

        const sessionCheck = await ensureBrowserSession();
        if (!sessionCheck.ok || cancelled) {
          return;
        }

        for (const reporte of reportesToSync) {
          if (cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) break;
          const res = await syncSingleReportDraft(reporte, {
            deleteFromIndexedDbOnSuccess: true,
          });
          if (res.success) {
            syncedAny = true;
          } else {
            failedIdsRef.current.add(reporte.id);
            if (res.code === 'SESSION_EXPIRED' || res.code === 'OFFLINE') break;
          }
        }

        for (const cot of cotizacionesToSync) {
          if (cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) break;
          const res = await syncSingleCotizacionDraft(cot, {
            deleteFromIndexedDbOnSuccess: true,
          });
          if (res.success) {
            syncedAny = true;
          } else {
            failedIdsRef.current.add(cot.id);
            if (res.code === 'SESSION_EXPIRED' || res.code === 'OFFLINE') break;
          }
        }

        if (syncedAny && !cancelled) {
          router.refresh();
        }
      } catch (err) {
        // Completamente silencioso para el usuario; solo log interno para depuración
        console.warn('[BackgroundSync] Error silencioso:', err);
      } finally {
        isRunningRef.current = false;
      }
    };

    // Ejecutamos al cargar/navegar tras un breve margen para no competir con la carga inicial
    const initialTimer = setTimeout(() => {
      void runSilentRecovery(false);
    }, 1500);

    const onOnline = () => {
      void runSilentRecovery(true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runSilentRecovery(false);
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [pathname, router]);

  return null;
}
