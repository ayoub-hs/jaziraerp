import React, { useState, useEffect } from 'react';
import { X, Layers, Plus, Edit2, Check, Trash2, AlertCircle } from 'lucide-react';
import { useBackButton } from '../../utils/backButton.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CategoryItem {
  id: string;
  name: string;
  type: 'PRODUCT' | 'MATERIAL' | 'BOTH';
  product_count: number;
  material_count: number;
  total_count: number;
  created_at?: string;
}

interface ManageCategoriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const ManageCategoriesModal: React.FC<ManageCategoriesModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Add new category
  const [newCatName, setNewCatName] = useState('');
  const [newCatType, setNewCatType] = useState<'PRODUCT' | 'MATERIAL'>('PRODUCT');

  // Inline rename state
  const [editingCatName, setEditingCatName] = useState<string | null>(null);
  const [renamedValue, setRenamedValue] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const loadCategories = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/categories');
      if (res.ok) {
        setCategories(await res.json());
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Échec du chargement des catégories');
      }
    } catch (err: any) {
      setError(err.message || 'Erreur réseau lors du chargement des catégories');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSuccessNotice(null);
      setEditingCatName(null);
      setNewCatName('');
      loadCategories();
    }
  }, [isOpen]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCatName.trim();
    if (!clean) return;
    setError(null);
    setSuccessNotice(null);

    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean, type: newCatType })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Échec de la création de la catégorie');
      }
      setNewCatName('');
      setSuccessNotice(`Catégorie « ${clean} » créée avec succès.`);
      await loadCategories();
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la création de la catégorie');
    }
  };

  const handleStartRename = (cat: CategoryItem) => {
    setEditingCatName(cat.name);
    setRenamedValue(cat.name);
    setError(null);
    setSuccessNotice(null);
  };

  const handleSaveRename = async (oldName: string) => {
    const cleanNew = renamedValue.trim();
    if (!cleanNew || cleanNew.toLowerCase() === oldName.toLowerCase()) {
      setEditingCatName(null);
      return;
    }

    setIsRenaming(true);
    setError(null);
    setSuccessNotice(null);

    try {
      const res = await fetch('/api/categories/rename', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_name: oldName, new_name: cleanNew })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Échec du renommage de la catégorie');
      }

      const result = await res.json();
      setSuccessNotice(`Renommée de « ${oldName} » en « ${cleanNew} » (${result.updated_products ?? 0} produits, ${result.updated_materials ?? 0} matières mises à jour).`);
      setEditingCatName(null);
      await loadCategories();
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Erreur lors du renommage de la catégorie');
    } finally {
      setIsRenaming(false);
    }
  };

  const handleDeleteCategory = async (cat: CategoryItem) => {
    if (cat.total_count > 0) {
      setError(`Impossible de supprimer « ${cat.name} » car elle est utilisée par ${cat.total_count} éléments. Veuillez renommer ou réassigner les éléments d'abord.`);
      return;
    }

    setError(null);
    setSuccessNotice(null);

    try {
      const res = await fetch(`/api/categories/${encodeURIComponent(cat.name)}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Échec de la suppression de la catégorie');
      }
      setSuccessNotice(`Catégorie « ${cat.name} » supprimée.`);
      await loadCategories();
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la suppression de la catégorie');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-xl max-w-xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">Gestion Centrale des Catégories</h3>
              <p className="text-pos-badge text-on-surface-variant">Gérer les catégories avec renommage en cascade sur les produits et matières</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="p-3 bg-error/10 border border-error/20 text-error rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successNotice && (
            <div className="p-3 bg-success/10 border border-success/20 text-success rounded-xl text-xs flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{successNotice}</span>
            </div>
          )}

          {/* Add Category Form */}
          <form onSubmit={handleCreateCategory} className="p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 space-y-2">
            <label className="block text-pos-badge font-bold uppercase text-on-surface-variant tracking-wider">
              Ajouter une Nouvelle Catégorie
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                placeholder="ex: Soin du linge, Désinfectants, Fragrances..."
                value={newCatName}
                onChange={e => setNewCatName(e.target.value)}
                className="flex-1 text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface placeholder:text-outline-variant/60"
              />
              <select
                value={newCatType}
                onChange={e => setNewCatType(e.target.value as any)}
                className="text-xs font-semibold px-2.5 py-2 border border-surface-container-highest/60 rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface"
              >
                <option value="PRODUCT" className="bg-surface-container text-on-surface">Produits</option>
                <option value="MATERIAL" className="bg-surface-container text-on-surface">Matières</option>
              </select>
              <button
                type="submit"
                className="px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary font-bold rounded-lg text-xs flex items-center gap-1 shadow-sm transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter</span>
              </button>
            </div>
          </form>

          {/* Categories List */}
          <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2 bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-pos-caption text-on-surface-variant uppercase flex justify-between items-center">
              <span>Toutes les Catégories ({categories.length})</span>
              <span className="text-pos-badge text-on-surface-variant font-normal">Renommage en cascade automatique</span>
            </div>

            <div className="divide-y divide-surface-container-highest/60">
              {loading ? (
                <div className="p-8 text-center text-on-surface-variant text-xs">Chargement des catégories...</div>
              ) : categories.length === 0 ? (
                <div className="p-8 text-center text-on-surface-variant text-xs">Aucune catégorie trouvée.</div>
              ) : (
                categories.map(cat => (
                  <div key={cat.id || cat.name} className="p-3 hover:bg-surface-container-high/50 flex items-center justify-between gap-3 text-xs">
                    {editingCatName === cat.name ? (
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={renamedValue}
                          onChange={e => setRenamedValue(e.target.value)}
                          className="flex-1 text-xs font-bold px-2.5 py-1.5 border border-primary rounded-lg focus:ring-2 focus:ring-primary outline-none bg-surface-container text-on-surface"
                          autoFocus
                        />
                        <button
                          type="button"
                          disabled={isRenaming}
                          onClick={() => handleSaveRename(cat.name)}
                          className="px-3 py-1.5 bg-primary hover:bg-primary-hover text-on-primary rounded-lg font-bold text-xs flex items-center gap-1 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isRenaming ? 'Enregistrement...' : 'Appliquer'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatName(null)}
                          className="px-2.5 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface rounded-lg font-semibold text-xs border border-surface-container-highest/60 transition-colors"
                        >
                          Annuler
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex-1 flex items-center gap-2 min-w-0">
                          <span className="font-bold text-on-surface truncate">{cat.name}</span>
                          <span className={`px-2 py-0.5 rounded text-pos-badge font-bold shrink-0 ${
                            cat.type === 'PRODUCT'
                              ? 'bg-primary/20 text-primary'
                              : cat.type === 'MATERIAL'
                              ? 'bg-warning/20 text-warning'
                              : 'bg-purple-500/20 text-purple-300'
                          }`}>
                            {cat.type === 'PRODUCT' ? 'PRODUIT' : cat.type === 'MATERIAL' ? 'MATIÈRE' : 'TOUT'}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 text-on-surface-variant text-pos-badge shrink-0">
                          <span>
                            {cat.product_count > 0 && `${cat.product_count} produit${cat.product_count > 1 ? 's' : ''}`}
                            {cat.product_count > 0 && cat.material_count > 0 && ' • '}
                            {cat.material_count > 0 && `${cat.material_count} matière${cat.material_count > 1 ? 's' : ''}`}
                            {cat.total_count === 0 && <span className="italic text-on-surface-variant">Inutilisée</span>}
                          </span>

                          <button
                            type="button"
                            onClick={() => handleStartRename(cat)}
                            className="p-1 hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface rounded-lg transition-colors"
                            title="Renommer en cascade"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>

                          {cat.total_count === 0 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(cat)}
                              className="p-1 hover:bg-error/20 text-on-surface-variant hover:text-error rounded-lg transition-colors"
                              title="Supprimer la catégorie inutilisée"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-surface-container-low border-t border-surface-container-highest/60 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface font-bold rounded-xl text-xs hover:bg-surface-container-highest transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
