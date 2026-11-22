import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../services/shopInfo.js';

export interface ShopSettingsStatus {
  type: 'success' | 'error';
  text: string;
}

type FormValues = Record<string, string>;

interface UseShopSettingsFormOptions<T extends FormValues> {
  /** Maps the shop endpoint response to this section's fields. */
  selectShop: (info: ShopInfo) => T;
  /** Optional general-settings fields loaded from GET /api/settings. */
  selectGeneral?: (general: Record<string, string>) => Partial<T>;
  successText?: string;
}

/**
 * One section-scoped shop settings form. Each panel sends only its own keys;
 * the server supports partial writes, so two panels cannot clobber each other.
 */
export function useShopSettingsForm<T extends FormValues>(
  options: UseShopSettingsFormOptions<T>
) {
  const { selectShop, selectGeneral, successText = 'Paramètres enregistrés avec succès' } = options;
  const [form, setForm] = useState<T>(() => selectShop(getShopInfo()));
  const [savedForm, setSavedForm] = useState<T>(() => selectShop(getShopInfo()));
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<ShopSettingsStatus | null>(null);
  const isSavingRef = useRef(false);

  const reload = useCallback(async () => {
    setIsLoading(true);
    try {
      const [shopRes, generalRes] = await Promise.all([
        fetch('/api/settings/shop'),
        selectGeneral ? fetch('/api/settings') : Promise.resolve(null)
      ]);
      if (shopRes.ok) {
        const shop: ShopInfo = await shopRes.json();
        setCachedShopInfo(shop);
        const next: T = {
          ...selectShop(shop),
          ...(selectGeneral && generalRes?.ok ? selectGeneral(await generalRes.json()) : {})
        };
        setForm(next);
        setSavedForm(next);
      }
    } catch {
      // Keep the cached values; each save reports its own failure.
    } finally {
      setIsLoading(false);
    }
  }, [selectShop, selectGeneral]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
    setStatus(null);
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(savedForm),
    [form, savedForm]
  );

  const save = useCallback(async (
    shopPayload: Record<string, unknown>,
    generalPayload?: Record<string, string>
  ): Promise<boolean> => {
    if (isSavingRef.current) return false;
    isSavingRef.current = true;
    setIsSaving(true);
    setStatus(null);
    try {
      const shopRes = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(shopPayload)
      });
      if (!shopRes.ok) {
        const data = await shopRes.json().catch(() => ({}));
        throw new Error(data.error || 'Erreur lors de la sauvegarde des paramètres');
      }

      let general: Record<string, string> | null = null;
      if (generalPayload) {
        const generalRes = await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(generalPayload)
        });
        if (!generalRes.ok) {
          const data = await generalRes.json().catch(() => ({}));
          throw new Error(data.error || 'Erreur lors de la sauvegarde des tarifs');
        }
        general = await generalRes.json().catch(() => null);
      }

      const saved: ShopInfo = await shopRes.json();
      setCachedShopInfo(saved);
      const next: T = {
        ...selectShop(saved),
        ...(general && selectGeneral ? selectGeneral(general) : {})
      };
      setForm(next);
      setSavedForm(next);
      setStatus({ type: 'success', text: successText });
      return true;
    } catch (err: any) {
      setStatus({ type: 'error', text: err.message || 'Erreur inconnue lors de la sauvegarde' });
      return false;
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [selectShop, selectGeneral, successText]);

  return {
    form,
    update,
    isLoading,
    isSaving,
    status,
    isDirty,
    save,
    reload
  };
}
