import { useEffect, useRef, useState, useCallback } from 'react';
import { UseFormWatch, UseFormGetValues, FieldValues } from 'react-hook-form';
import { db } from '../lib/db';

interface UseAutoSaveProps<T extends FieldValues> {
  watch: UseFormWatch<T>;
  getValues: UseFormGetValues<T>;
  tableName: 'reportes_drafts' | 'cotizaciones_drafts';
  debounceMs?: number;
  shouldSave?: (data: T) => boolean;
}

export function useAutoSave<T extends FieldValues & { id: string }>({
  watch,
  getValues,
  tableName,
  debounceMs = 1000,
  shouldSave,
}: UseAutoSaveProps<T>) {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  const saveNow = useCallback(
    async (dataToForce?: T, options?: { forceEvenIfEmpty?: boolean }) => {
      try {
        const currentData = dataToForce || (getValues() as T);
        if (!currentData?.id) {
          setIsSaving(false);
          return;
        }

        // Evita contaminar IndexedDB con formularios recién abiertos completamente vacíos,
        // salvo que ya exista ese borrador o el usuario haya pulsado "Guardar Borrador".
        if (shouldSave && !options?.forceEvenIfEmpty) {
          const alreadyExists = await db[tableName].get(currentData.id);
          if (!alreadyExists && !shouldSave(currentData)) {
            setIsSaving(false);
            return;
          }
        }

        setIsSaving(true);
        const dataToSave = {
          ...currentData,
          updatedAt: Date.now(),
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (db[tableName] as any).put(dataToSave);
        setLastSavedAt(new Date());
      } catch (error) {
        console.error(`[AutoSave] Error guardando en ${tableName}:`, error);
      } finally {
        setIsSaving(false);
      }
    },
    [getValues, shouldSave, tableName]
  );

  useEffect(() => {
    const subscription = watch((value) => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);

      timeoutRef.current = setTimeout(() => {
        saveNow(value as T);
      }, debounceMs);
    });

    return () => {
      subscription.unsubscribe();
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [watch, debounceMs, saveNow]);

  return { isSaving, lastSavedAt, saveNow };
}
