import React, { useState, useEffect, useRef } from 'react';
import { X, Package, AlertCircle, Plus, Edit2, Trash2, Camera, Upload, Image as ImageIcon, BookOpen, Utensils, FlaskConical } from 'lucide-react';
import type { Product, ProductFamily, Formulation, ContainerType, PackSize, ProductPackagingItem } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { getOrganizationType, type OrganizationType } from '../../services/shopInfo.js';

interface CreateProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  families: ProductFamily[];
  formulations: Formulation[];
  containerTypes: ContainerType[];
  familyToEdit?: ProductFamily | null;
  productToEdit?: Product | null;
  onSwitchToEdit?: (product: Product) => void;
  organizationType?: OrganizationType | string;
}

const DEFAULT_CATEGORIES = [
  'Alimentation & Épicerie',
  'Boissons',
  'Entretien & Ménage',
  'Hygiène & Beauté',
  'Électronique & Accessoires',
  'Boutique & Revente',
  'Bureautique & Papeterie',
  'Emballage & Conditionnement',
  'Divers'
];

const STANDARD_SIZE_UNITS = [
  // Volumes
  '1L', '5L', '1.5L', '2L', '3L', '4L', '10L', '20L', '250ml', '500ml', '750ml',
  // Poids
  '1kg', '2kg', '3kg', '5kg', '10kg', '25kg', '100g', '250g', '500g',
  // Unités / Conditionnements
  'Piece', 'Paquet', 'Carton', 'Boîte', 'Rouleau', 'Flacon', 'Bidon'
];

export const CreateProductModal: React.FC<CreateProductModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  families,
  formulations,
  containerTypes,
  familyToEdit,
  productToEdit,
  onSwitchToEdit,
  organizationType
}) => {
  useModalScanPause(isOpen);

  const [currentOrgType, setCurrentOrgType] = useState<string>(() => organizationType || getOrganizationType());
  const isDetergentOrg = currentOrgType === 'DETERGENT';
  const isLibraryOrg = currentOrgType === 'LIBRARY';
  const isRestaurantOrg = currentOrgType === 'RESTAURANT';
  const isGeneralOrg = currentOrgType === 'GENERAL';

  useEffect(() => {
    if (organizationType) {
      setCurrentOrgType(organizationType);
    }
  }, [organizationType]);

  // Mode: a simple standalone item (one product, one variant), a new family + first SKU (several formats),
  // or a new SKU added to an existing family. Detergent shops sell mostly multi-format products, so they keep
  // the family tab as default; every other business type starts on the simple item.
  const defaultMode: 'SIMPLE' | 'NEW_FAMILY' = isDetergentOrg ? 'NEW_FAMILY' : 'SIMPLE';
  const [mode, setMode] = useState<'SIMPLE' | 'NEW_FAMILY' | 'EXISTING_FAMILY'>(defaultMode);
  const isSimpleCreate = !familyToEdit && !productToEdit && mode === 'SIMPLE';

  // Family fields
  const [selectedFamilyId, setSelectedFamilyId] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [familyCategory, setFamilyCategory] = useState(() => 
    isLibraryOrg ? 'Bureautique & Papeterie' : isRestaurantOrg ? 'Boissons' : 'Detergents'
  );
  const [availableCategories, setAvailableCategories] = useState<string[]>(DEFAULT_CATEGORIES);
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [familyType, setFamilyType] = useState<'MANUFACTURED' | 'RESALE'>('MANUFACTURED');
  const [formulationId, setFormulationId] = useState('');

  // SKU fields
  const [skuName, setSkuName] = useState('');
  const [sizeLabel, setSizeLabel] = useState('1L');
  const [isCustomSize, setIsCustomSize] = useState(false);
  const [customSizeInput, setCustomSizeInput] = useState('');
  const [barcode, setBarcode] = useState('');
  const [isbn, setIsbn] = useState('');
  const [author, setAuthor] = useState('');
  const [publisher, setPublisher] = useState('');
  const [isService, setIsService] = useState(false);
  const [restaurantStation, setRestaurantStation] = useState('');
  const [allowFractionalQty, setAllowFractionalQty] = useState(false);
  const [retailPrice, setRetailPrice] = useState('3.500');
  const [wholesalePrice, setWholesalePrice] = useState('2.800');
  const [costReference, setCostReference] = useState('0.000');
  const [stockQuantity, setStockQuantity] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [containerTypeId, setContainerTypeId] = useState('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [imageUploading, setImageUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Packaging BOM lines & volume scaling
  const [sizeVolume, setSizeVolume] = useState('');
  const [availableMaterials, setAvailableMaterials] = useState<any[]>([]);
  const [packagingLines, setPackagingLines] = useState<Array<{
    id?: string;
    material_id: string;
    material_name: string;
    quantity_per_unit: number;
    unit_cost: number;
  }>>([]);
  const [selectedPackagingMaterialId, setSelectedPackagingMaterialId] = useState('');
  const [newPackagingQty, setNewPackagingQty] = useState('1');

  // Active toggles for edit mode
  const [familyActive, setFamilyActive] = useState(true);
  const [skuActive, setSkuActive] = useState(true);

  // Pack sizes repeater state
  const [existingPacks, setExistingPacks] = useState<PackSize[]>([]);
  const [pendingPacks, setPendingPacks] = useState<any[]>([]);
  const [newPackLabel, setNewPackLabel] = useState('');
  const [newPackMultiplier, setNewPackMultiplier] = useState('6');
  const [newPackPriceOverride, setNewPackPriceOverride] = useState('');
  const [newPackBarcode, setNewPackBarcode] = useState('');
  const [isAddingPack, setIsAddingPack] = useState(false);
  const isAddingPackRef = useRef(false);
  const [packError, setPackError] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Manufacturing status & active formulation (strictly active only in DETERGENT mode)
  const isManufactured = isDetergentOrg && (productToEdit
    ? (productToEdit.product_type === 'MANUFACTURED' || (productToEdit.family_id ? families.find(f => f.id === productToEdit.family_id)?.type === 'MANUFACTURED' : false))
    : (!familyToEdit && mode === 'EXISTING_FAMILY')
    ? (families.find(f => f.id === selectedFamilyId)?.type === 'MANUFACTURED')
    : (familyType === 'MANUFACTURED'));

  const activeFormulationId = isDetergentOrg ? (productToEdit
    ? (productToEdit.family_id ? families.find(f => f.id === productToEdit.family_id)?.formulation_id || '' : '')
    : (!familyToEdit && mode === 'EXISTING_FAMILY')
    ? (families.find(f => f.id === selectedFamilyId)?.formulation_id || '')
    : (formulationId || (formulations.length > 0 ? formulations[0].id : ''))) : '';

  const activeFormulation = isDetergentOrg ? formulations.find(f => f.id === activeFormulationId) : undefined;

  const bulkCostPerLitre = activeFormulation
    ? ((activeFormulation as any).cost_per_liter ?? (activeFormulation as any).cost_per_unit ?? 0)
    : 0;
  const parsedVol = parseFloat(sizeVolume);
  const hasValidVolume = !isNaN(parsedVol) && parsedVol > 0;
  const bulkPart = hasValidVolume
    ? Math.round((bulkCostPerLitre * parsedVol + Number.EPSILON) * 1000) / 1000
    : null;
  const packagingPart = packagingLines.reduce((sum, line) => {
    const lineTotal = Math.round((line.quantity_per_unit * (line.unit_cost || 0) + Number.EPSILON) * 1000) / 1000;
    return Math.round((sum + lineTotal + Number.EPSILON) * 1000) / 1000;
  }, 0);
  const calculatedLiveUnitCost = isManufactured
    ? (hasValidVolume ? Math.round(((bulkPart || 0) + packagingPart + Number.EPSILON) * 1000) / 1000 : null)
    : (parseFloat(costReference) || 0);

  const effectiveCost = isManufactured
    ? (calculatedLiveUnitCost ?? (parseFloat(costReference) || 0))
    : (parseFloat(costReference) || 0);
  const isCostValid = !isNaN(effectiveCost) && effectiveCost > 0;

  // Price markup suggestions
  const [retailMarkup, setRetailMarkup] = useState('');
  const [wholesaleMarkup, setWholesaleMarkup] = useState('');

  // Prefill default markup percentages from shop settings and load categories
  useEffect(() => {
    if (isOpen) {
      fetch('/api/settings/shop')
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data) {
            if (data.organization_type && !organizationType) {
              setCurrentOrgType(data.organization_type);
            }
            setRetailMarkup(data.default_retail_markup_percent ? String(data.default_retail_markup_percent) : '');
            setWholesaleMarkup(data.default_wholesale_markup_percent ? String(data.default_wholesale_markup_percent) : '');
          }
        })
        .catch(() => {});

      // Fetch dynamic categories from API
      fetch('/api/categories')
        .then(res => res.ok ? res.json() : [])
        .then((data: any[]) => {
          const productCats = data
            .filter((c: any) => c.type !== 'MATERIAL')
            .map((c: any) => c.name);
          const famCats = (families || []).map(f => f.category).filter(Boolean);
          const combined = Array.from(new Set([...DEFAULT_CATEGORIES, ...productCats, ...famCats]));
          setAvailableCategories(combined);
        })
        .catch(() => {
          const famCats = (families || []).map(f => f.category).filter(Boolean);
          const combined = Array.from(new Set([...DEFAULT_CATEGORIES, ...famCats]));
          setAvailableCategories(combined);
        });

      // Fetch materials for packaging selection
      fetch('/api/materials')
        .then(res => res.ok ? res.json() : [])
        .then((mats: any[]) => {
          setAvailableMaterials(mats);
        })
        .catch(() => {});
    }
  }, [isOpen, families]);

  const retailMarkupNum = parseFloat(retailMarkup);
  const isRetailMarkupValid = !isNaN(retailMarkupNum) && retailMarkup.trim() !== '';
  const canSuggestRetail = isCostValid && isRetailMarkupValid;
  const retailHint = !isCostValid
    ? "Renseignez le coût d'abord (> 0)"
    : !isRetailMarkupValid
    ? "Renseignez la marge détail (%)"
    : `Suggérer: ${(Math.round(((effectiveCost * (1 + retailMarkupNum / 100)) + Number.EPSILON) * 1000) / 1000).toFixed(3)} DT`;

  const wholesaleMarkupNum = parseFloat(wholesaleMarkup);
  const isWholesaleMarkupValid = !isNaN(wholesaleMarkupNum) && wholesaleMarkup.trim() !== '';
  const canSuggestWholesale = isCostValid && isWholesaleMarkupValid;
  const wholesaleHint = !isCostValid
    ? "Renseignez le coût d'abord (> 0)"
    : !isWholesaleMarkupValid
    ? "Renseignez la marge gros (%)"
    : `Suggérer: ${(Math.round(((effectiveCost * (1 + wholesaleMarkupNum / 100)) + Number.EPSILON) * 1000) / 1000).toFixed(3)} DT`;

  const handleSuggestRetail = () => {
    if (!canSuggestRetail) return;
    const rounded = Math.round(((effectiveCost * (1 + retailMarkupNum / 100)) + Number.EPSILON) * 1000) / 1000;
    setRetailPrice(rounded.toFixed(3));
  };

  const handleSuggestWholesale = () => {
    if (!canSuggestWholesale) return;
    const rounded = Math.round(((effectiveCost * (1 + wholesaleMarkupNum / 100)) + Number.EPSILON) * 1000) / 1000;
    setWholesalePrice(rounded.toFixed(3));
  };

  // Sync fields when editing
  useEffect(() => {
    if (familyToEdit) {
      setFamilyName(familyToEdit.name);
      const cat = familyToEdit.category || 'General';
      setFamilyCategory(cat);
      setIsCustomCategory(!DEFAULT_CATEGORIES.includes(cat) && !availableCategories.includes(cat));
      setCustomCategoryInput(cat);
      setFamilyType(familyToEdit.type || 'MANUFACTURED');
      setFormulationId(familyToEdit.formulation_id || '');
      setFamilyActive(familyToEdit.active !== 0);
      setExistingPacks([]);
      setPendingPacks([]);
      setPackError(null);
    } else if (productToEdit) {
      setSkuName(productToEdit.name);
      const sz = productToEdit.size_label || '';
      setSizeLabel(sz);
      if (sz && !STANDARD_SIZE_UNITS.includes(sz)) {
        setIsCustomSize(true);
        setCustomSizeInput(sz);
      } else {
        setIsCustomSize(false);
        setCustomSizeInput('');
      }
      setBarcode(productToEdit.barcode || '');
      setIsbn(productToEdit.isbn || '');
      setAuthor(productToEdit.author || '');
      setPublisher(productToEdit.publisher || '');
      setIsService(productToEdit.is_service === 1);
      setRetailPrice(productToEdit.retail_price ? productToEdit.retail_price.toFixed(3) : '0.000');
      setWholesalePrice(productToEdit.wholesale_price ? productToEdit.wholesale_price.toFixed(3) : '0.000');
      setCostReference(productToEdit.cost_reference ? productToEdit.cost_reference.toFixed(3) : '0.000');
      setStockQuantity(String(productToEdit.stock_quantity ?? 0));
      setLowStockThreshold(String(productToEdit.low_stock_threshold ?? 5));
      setContainerTypeId(productToEdit.container_type_id || '');
      setSelectedFamilyId(productToEdit.family_id || '');
      setSkuActive(productToEdit.active !== 0);
      setImageUrl(productToEdit.image_url || '');
      setPendingPacks([]);
      setPackError(null);

      if (productToEdit.size_volume !== null && productToEdit.size_volume !== undefined) {
        setSizeVolume(String(productToEdit.size_volume));
      } else {
        setSizeVolume('');
      }

      fetch(`/api/products/${productToEdit.id}/packaging`)
        .then(res => res.ok ? res.json() : [])
        .then((items: any[]) => {
          setPackagingLines(items.map((it: any) => ({
            id: it.id,
            material_id: it.material_id,
            material_name: it.material_name,
            quantity_per_unit: it.quantity_per_unit,
            unit_cost: it.latest_purchase_cost || 0
          })));
        })
        .catch(() => setPackagingLines([]));

      // Fetch latest pack sizes from server
      fetch(`/api/products/${productToEdit.id}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data?.pack_sizes) setExistingPacks(data.pack_sizes);
          else setExistingPacks(productToEdit.pack_sizes || []);
        })
        .catch(() => setExistingPacks(productToEdit.pack_sizes || []));
    } else {
      setMode(defaultMode);
      setFamilyName('');
      setFamilyCategory('Detergents');
      setIsCustomCategory(false);
      setCustomCategoryInput('');
      setFamilyType('MANUFACTURED');
      setFormulationId('');
      setSkuName('');
      setImageUrl('');
      setSizeLabel('1L');
      setSizeVolume('');
      setPackagingLines([]);
      setSelectedPackagingMaterialId('');
      setNewPackagingQty('1');
      setIsCustomSize(false);
      setCustomSizeInput('');
      setBarcode('');
      setIsbn('');
      setAuthor('');
      setPublisher('');
      setIsService(false);
      setRetailPrice('3.500');
      setWholesalePrice('2.800');
      setCostReference('0.000');
      setStockQuantity('0');
      setLowStockThreshold('5');
      setContainerTypeId('');
      setFamilyActive(true);
      setSkuActive(true);
      setExistingPacks([]);
      setPendingPacks([]);
      setPackError(null);
    }
  }, [familyToEdit, productToEdit, isOpen]);

  const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const MAX_WIDTH = 400;
          const MAX_HEIGHT = 400;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height = Math.round((height * MAX_WIDTH) / width);
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width = Math.round((width * MAX_HEIGHT) / height);
              height = MAX_HEIGHT;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(event.target?.result as string);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.72);
          resolve(compressed);
        };
        img.onerror = (err) => reject(err);
      };
      reader.onerror = (err) => reject(err);
    });
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setImageUploading(true);
      const compressed = await compressImage(file);
      setImageUrl(compressed);
    } catch {
      setError("Erreur lors de la compression de l'image.");
    } finally {
      setImageUploading(false);
    }
  };

  // Pack size actions
  const handleAddPack = async () => {
    if (!newPackLabel.trim()) {
      setPackError('Le libellé du pack est requis (ex: Pack de 6)');
      return;
    }
    const mult = parseInt(newPackMultiplier, 10);
    if (isNaN(mult) || mult < 2) {
      setPackError('Le multiplicateur doit être supérieur ou égal à 2');
      return;
    }
    const override = newPackPriceOverride.trim() ? parseFloat(newPackPriceOverride) : null;
    if (override !== null && (isNaN(override) || override <= 0)) {
      setPackError('Le prix spécifique doit être un montant strictement positif (vide = aucun)');
      return;
    }

    setPackError(null);

    if (productToEdit) {
      if (isAddingPackRef.current) return;
      isAddingPackRef.current = true;
      setIsAddingPack(true);
      try {
        const res = await fetch(`/api/products/${productToEdit.id}/pack-sizes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pack_label: newPackLabel.trim(),
            multiplier: mult,
            price_override: override,
            barcode: newPackBarcode.trim() || null
          })
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Erreur lors de l\'ajout du pack');
        }
        const created = await res.json();
        setExistingPacks(prev => [...prev, created]);
        setNewPackLabel('');
        setNewPackMultiplier('6');
        setNewPackPriceOverride('');
        setNewPackBarcode('');
      } catch (err: any) {
        setPackError(err.message || 'Erreur lors de l\'ajout du pack');
      } finally {
        setIsAddingPack(false);
        isAddingPackRef.current = false;
      }
    } else {
      setPendingPacks(prev => [
        ...prev,
        {
          id: `pending-${Date.now()}-${Math.random()}`,
          pack_label: newPackLabel.trim(),
          multiplier: mult,
          price_override: override,
          barcode: newPackBarcode.trim() || null
        }
      ]);
      setNewPackLabel('');
      setNewPackMultiplier('6');
      setNewPackPriceOverride('');
      setNewPackBarcode('');
    }
  };

  const handleDeletePack = async (packId: string) => {
    setPackError(null);
    if (productToEdit) {
      try {
        const res = await fetch(`/api/products/pack-sizes/${packId}`, {
          method: 'DELETE'
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Erreur lors de la suppression');
        }
        setExistingPacks(prev => prev.filter(p => p.id !== packId));
      } catch (err: any) {
        setPackError(err.message || 'Erreur lors de la suppression du pack');
      }
    } else {
      setPendingPacks(prev => prev.filter(p => p.id !== packId));
    }
  };

  // Auto-generate suggested SKU name based on family name & size
  useEffect(() => {
    if (familyToEdit || productToEdit) return;
    if (mode === 'SIMPLE') return; // a simple item is named once, by the user
    if (mode === 'NEW_FAMILY') {
      if (familyName.trim()) {
        setSkuName(`${familyName.trim()} ${sizeLabel}`.trim());
      }
    } else {
      const fam = families.find(f => f.id === selectedFamilyId);
      if (fam) {
        setSkuName(`${fam.name} ${sizeLabel}`.trim());
      }
    }
  }, [familyName, selectedFamilyId, sizeLabel, mode, families, familyToEdit, productToEdit]);

  const handleSizeSelectChange = (newSize: string) => {
    if (newSize === '__CUSTOM__') {
      setIsCustomSize(true);
      setCustomSizeInput('');
    } else {
      setSizeLabel(newSize);
      const matchL = newSize.match(/^(\d+(?:\.\d+)?)\s*l(?:itre)?s?$/i);
      if (matchL) { setSizeVolume(matchL[1]); return; }
      const matchMl = newSize.match(/^(\d+(?:\.\d+)?)\s*ml$/i);
      if (matchMl) { setSizeVolume((parseFloat(matchMl[1]) / 1000).toString()); return; }
      const matchKg = newSize.match(/^(\d+(?:\.\d+)?)\s*kg$/i);
      if (matchKg) { setSizeVolume(matchKg[1]); return; }
      const matchG = newSize.match(/^(\d+(?:\.\d+)?)\s*g$/i);
      if (matchG) { setSizeVolume((parseFloat(matchG[1]) / 1000).toString()); return; }
    }
  };

  const handleAddPackagingLine = async () => {
    if (!selectedPackagingMaterialId) return;
    const mat = availableMaterials.find(m => m.id === selectedPackagingMaterialId);
    if (!mat) return;
    const qty = parseFloat(newPackagingQty);
    if (isNaN(qty) || qty <= 0) return;

    if (packagingLines.some(l => l.material_id === selectedPackagingMaterialId)) {
      setError("Cet article d'emballage est déjà associé.");
      return;
    }

    if (productToEdit) {
      try {
        const res = await fetch(`/api/products/${productToEdit.id}/packaging`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ material_id: selectedPackagingMaterialId, quantity_per_unit: qty })
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Erreur lors de l'ajout de l'emballage");
        }
        const created = await res.json();
        setPackagingLines(prev => [...prev, {
          id: created.id,
          material_id: created.material_id,
          material_name: created.material_name || mat.name,
          quantity_per_unit: created.quantity_per_unit,
          unit_cost: created.latest_purchase_cost || mat.latest_purchase_cost || 0
        }]);
        setSelectedPackagingMaterialId('');
        setNewPackagingQty('1');
      } catch (err: any) {
        setError(err.message);
      }
    } else {
      setPackagingLines(prev => [...prev, {
        material_id: mat.id,
        material_name: mat.name,
        quantity_per_unit: qty,
        unit_cost: mat.latest_purchase_cost || 0
      }]);
      setSelectedPackagingMaterialId('');
      setNewPackagingQty('1');
    }
  };

  const handleDeletePackagingLine = async (line: any) => {
    if (productToEdit && line.id) {
      try {
        const res = await fetch(`/api/products/${productToEdit.id}/packaging/${line.id}`, {
          method: 'DELETE'
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Erreur lors de la suppression de l'emballage");
        }
        setPackagingLines(prev => prev.filter(l => l.id !== line.id));
      } catch (err: any) {
        setError(err.message);
      }
    } else {
      setPackagingLines(prev => prev.filter(l => l.material_id !== line.material_id));
    }
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      if (familyToEdit) {
        const finalFamilyName = familyName.trim();
        if (!finalFamilyName) throw new Error('Le nom de la famille est requis');
        const res = await fetch(`/api/products/families/${familyToEdit.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: finalFamilyName,
            category: familyCategory.trim() || 'General',
            type: familyType,
            formulation_id: familyType === 'MANUFACTURED' && formulationId ? formulationId : null,
            active: familyActive ? 1 : 0
          })
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la mise à jour de la famille');
        }
        onSuccess();
        onClose();
        return;
      }

      if (productToEdit) {
        if (isManufactured && !hasValidVolume) {
          setError('Veuillez renseigner un volume / taille unitaire strictement positif (size manquante).');
          return;
        }
        const finalSkuName = skuName.trim();
        if (!finalSkuName) throw new Error("Le nom de l'article (SKU) est requis");
        const res = await fetch(`/api/products/${productToEdit.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: finalSkuName,
            size_label: sizeLabel.trim() || null,
            size_volume: isManufactured ? parsedVol : null,
            barcode: barcode.trim() || null,
            isbn: isbn.trim() || null,
            author: author.trim() || null,
            publisher: publisher.trim() || null,
            is_service: isService ? 1 : 0,
            cost_reference: productToEdit.cost_reference,
            retail_price: parseFloat(retailPrice) || 0,
            wholesale_price: parseFloat(wholesalePrice) || 0,
            stock_quantity: parseFloat(stockQuantity) || 0,
            low_stock_threshold: parseFloat(lowStockThreshold) || 5,
            container_type_id: containerTypeId || null,
            image_url: imageUrl || null,
            active: skuActive ? 1 : 0
          })
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Échec de la mise à jour de l'article");
        }
        onSuccess();
        onClose();
        return;
      }

      // The family (when new) and its first SKU are created by ONE request/transaction, so a
      // rejected SKU (duplicate barcode, missing size...) never leaves an empty family behind.
      let familyPayload: { family_id?: string; new_family?: Record<string, unknown>; category?: string; type?: string } = {};
      if (mode === 'EXISTING_FAMILY') {
        if (!selectedFamilyId) {
          throw new Error('La famille de produit cible est requise');
        }
        familyPayload = { family_id: selectedFamilyId };
      } else if (mode === 'NEW_FAMILY') {
        const finalFamilyName = familyName.trim();
        if (!finalFamilyName) {
          throw new Error('Le nom de la famille est requis');
        }
        familyPayload = {
          new_family: {
            name: finalFamilyName,
            category: familyCategory.trim() || 'General',
            type: familyType,
            formulation_id: familyType === 'MANUFACTURED' && formulationId ? formulationId : null
          }
        };
      } else {
        // mode === 'SIMPLE' (Standalone item / article simple)
        // Strictly NO family is created!
        const finalSkuName = skuName.trim();
        if (!finalSkuName) {
          throw new Error("Le nom de l'article est requis");
        }
        const itemType = isDetergentOrg ? familyType : 'RESALE';
        familyPayload = {
          category: familyCategory.trim() || 'General',
          type: itemType
        };
      }

      if (isManufactured && !hasValidVolume) {
        setError('Veuillez renseigner un volume / taille unitaire strictement positif pour cet article fabriqué.');
        return;
      }

      const finalSkuName = skuName.trim() || (mode === 'NEW_FAMILY' ? familyName.trim() : 'Nouvel article');
      const prodRes = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...familyPayload,
          name: finalSkuName,
          size_label: isSimpleCreate && !isManufactured ? null : (sizeLabel.trim() || null),
          size_volume: isManufactured ? parsedVol : null,
          barcode: barcode.trim() || null,
          isbn: isbn.trim() || null,
          author: author.trim() || null,
          publisher: publisher.trim() || null,
          is_service: isService ? 1 : 0,
          cost_reference: isManufactured ? (calculatedLiveUnitCost ?? 0) : (parseFloat(costReference) || 0),
          retail_price: parseFloat(retailPrice) || 0,
          wholesale_price: parseFloat(wholesalePrice) || 0,
          stock_quantity: parseFloat(stockQuantity) || 0,
          low_stock_threshold: parseFloat(lowStockThreshold) || 5,
          container_type_id: containerTypeId || null,
          image_url: imageUrl || null,
          packaging_items: isManufactured && packagingLines.length > 0 ? packagingLines.map(l => ({
            material_id: l.material_id,
            quantity_per_unit: l.quantity_per_unit
          })) : undefined
        })
      });

      if (!prodRes.ok) {
        const data = await prodRes.json().catch(() => ({}));
        throw new Error(data.error || "Échec de la création de l'article (SKU)");
      }

      const createdProd = await prodRes.json();
      // Save pending packs one by one, tracking failures instead of dropping them.
      const failedPacks: { label: string; reason: string }[] = [];
      const savedPacks: PackSize[] = [];
      if (pendingPacks.length > 0) {
        for (const p of pendingPacks) {
          try {
            const packRes = await fetch(`/api/products/${createdProd.id}/pack-sizes`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pack_label: p.pack_label,
                multiplier: p.multiplier,
                price_override: p.price_override,
                barcode: p.barcode
              })
            });
            const data = await packRes.json().catch(() => ({}));
            if (!packRes.ok) {
              failedPacks.push({ label: p.pack_label, reason: data.error || `Erreur ${packRes.status}` });
            } else if (data?.id) {
              savedPacks.push(data);
            }
          } catch (err: any) {
            failedPacks.push({ label: p.pack_label, reason: err.message || 'Erreur réseau' });
          }
        }
      }

      if (failedPacks.length > 0) {
        // Keep the modal open in edit mode for the created product so the
        // user can fix and retry the failed packs.
        setExistingPacks(savedPacks);
        setPendingPacks([]);
        setPackError(
          `Packs non enregistrés : ${failedPacks.map(f => `« ${f.label} » (${f.reason})`).join('; ')}`
        );
        onSuccess();
        onSwitchToEdit?.(createdProd);
        return;
      }

      // Reset form
      setFamilyName('');
      setSkuName('');
      setBarcode('');
      setStockQuantity('0');
      setRetailPrice('3.500');
      setWholesalePrice('2.800');
      setCostReference('0.000');
      setImageUrl('');
      setPendingPacks([]);
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de la création de l'article");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-2xl max-w-xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-high/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center">
              {familyToEdit || productToEdit ? <Edit2 className="w-4 h-4" /> : <Package className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">
                {familyToEdit ? `Modifier la famille : ${familyToEdit.name}` : productToEdit ? `Modifier l'article : ${productToEdit.name}` : 'Ajouter Famille & Article (SKU)'}
              </h3>
              <p className="text-pos-badge text-on-surface-variant">
                {familyToEdit ? 'Modifier la catégorie, le type de fabrication ou la formule liée' : productToEdit ? 'Mettre à jour le code-barres, les prix, le conditionnement et le stock' : 'Configurer la famille de produit, déclinaisons, codes-barres et tarifs'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 dark:text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Toggle Tabs (only in create mode) */}
        {!familyToEdit && !productToEdit && (
          <div className="shrink-0 flex border-b border-surface-container-highest/60 px-5 pt-3 gap-3 bg-surface-container-high/40 text-xs font-bold">
            <button
              type="button"
              onClick={() => setMode('SIMPLE')}
              className={`pb-2.5 border-b-2 transition-colors ${
                mode === 'SIMPLE'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              1. Article simple
            </button>
            <button
              type="button"
              onClick={() => setMode('NEW_FAMILY')}
              className={`pb-2.5 border-b-2 transition-colors ${
                mode === 'NEW_FAMILY'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              2. Nouvelle famille + Premier article
            </button>
            {families.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMode('EXISTING_FAMILY');
                  if (!selectedFamilyId && families[0]) {
                    setSelectedFamilyId(families[0].id);
                  }
                }}
                className={`pb-2.5 border-b-2 transition-colors ${
                  mode === 'EXISTING_FAMILY'
                    ? 'border-primary text-primary'
                    : 'border-transparent text-on-surface-variant hover:text-on-surface'
                }`}
              >
                3. Ajouter format/article à une famille existante
              </button>
            )}
          </div>
        )}

        {/* Modal Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {error && (
            <div className="p-3 bg-error-container/20 border border-error/30 text-error rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Section A: Product Family */}
          {(!productToEdit && (familyToEdit || mode === 'NEW_FAMILY' || isSimpleCreate)) && (
            <div className="p-4 bg-surface-container-high rounded-xl border border-surface-container-highest/60 space-y-3">
              <h4 className="text-xs font-black uppercase text-primary tracking-wider">
                {isSimpleCreate ? 'Catégorie & type' : 'Détails de la famille de produits'}
              </h4>
              <div className="grid grid-cols-2 gap-3">
                {!isSimpleCreate && (
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Nom de la famille *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={
                      isLibraryOrg
                        ? "Rayon / Collection (ex: Littérature, Scolaire, Papeterie)..."
                        : isRestaurantOrg
                        ? "Catégorie (ex: Entrées, Plats chauds, Boissons, Desserts)..."
                        : isGeneralOrg
                        ? "Famille d'articles..."
                        : "ex: Eau de Javel, Liquide Vaisselle, Dégraissant Sol..."
                    }
                    value={familyName}
                    onChange={e => setFamilyName(e.target.value)}
                    className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface placeholder:text-outline-variant/60"
                  />
                </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-on-surface-variant">
                      Catégorie *
                    </label>
                    {!isCustomCategory ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCustomCategory(true);
                          setCustomCategoryInput('');
                        }}
                        className="text-xs text-primary hover:text-primary-hover font-semibold underline"
                      >
                        + Saisir autre
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCustomCategory(false);
                          setFamilyCategory(availableCategories[0] || (isLibraryOrg ? 'Bureautique & Papeterie' : isRestaurantOrg ? 'Boissons' : 'Detergents'));
                        }}
                        className="text-xs text-on-surface-variant hover:text-on-surface font-semibold underline"
                      >
                        Choisir liste
                      </button>
                    )}
                  </div>
                  {!isCustomCategory ? (
                    <select
                      value={familyCategory}
                      onChange={e => {
                        if (e.target.value === '__NEW__') {
                          setIsCustomCategory(true);
                          setCustomCategoryInput('');
                        } else {
                          setFamilyCategory(e.target.value);
                        }
                      }}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface cursor-pointer"
                    >
                      {availableCategories.map(cat => (
                        <option key={cat} value={cat} className="bg-surface-container text-on-surface">{cat}</option>
                      ))}
                      <option value="__NEW__" className="bg-surface-container text-primary font-bold">+ Nouvelle catégorie...</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      placeholder="Nom de la nouvelle catégorie..."
                      value={customCategoryInput}
                      onChange={e => {
                        setCustomCategoryInput(e.target.value);
                        setFamilyCategory(e.target.value);
                      }}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface placeholder:text-outline-variant/60"
                      autoFocus
                    />
                  )}
                </div>

                {isDetergentOrg && (
                  <div>
                    <label className="block text-xs font-bold text-on-surface-variant mb-1">
                      Type de produit *
                    </label>
                    <select
                      value={familyType}
                      onChange={e => setFamilyType(e.target.value as any)}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface"
                    >
                      <option value="MANUFACTURED" className="bg-surface-container text-on-surface">Fabriqué (Production interne)</option>
                      <option value="RESALE" className="bg-surface-container text-on-surface">Revente (Achat fournisseur)</option>
                    </select>
                  </div>
                )}

                {isDetergentOrg && familyType === 'MANUFACTURED' && (
                  <div className="col-span-2">
                    <label className="block text-xs font-bold text-on-surface-variant mb-1">
                      Formulation liée (Optionnel)
                    </label>
                    <select
                      value={formulationId}
                      onChange={e => setFormulationId(e.target.value)}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface"
                    >
                      <option value="" className="bg-surface-container text-on-surface">Aucune / Lier plus tard</option>
                      {formulations.map(f => (
                        <option key={f.id} value={f.id} className="bg-surface-container text-on-surface">{f.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {familyToEdit && (
                  <div className="col-span-2 pt-1">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={familyActive}
                        onChange={e => setFamilyActive(e.target.checked)}
                        className="rounded border-surface-container-highest text-primary focus:ring-primary w-4 h-4"
                      />
                      <span className="text-xs font-bold text-on-surface">Actif (Famille active)</span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Existing Family selector (only in create mode when mode === EXISTING_FAMILY) */}
          {!familyToEdit && !productToEdit && mode === 'EXISTING_FAMILY' && (
            <div className="p-4 bg-surface-container-high rounded-xl border border-surface-container-highest/60 space-y-2">
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Sélectionner une famille existante *
              </label>
              <select
                required
                value={selectedFamilyId}
                onChange={e => setSelectedFamilyId(e.target.value)}
                className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface"
              >
                {families.map(f => (
                  <option key={f.id} value={f.id} className="bg-surface-container text-on-surface">{f.name} ({f.category})</option>
                ))}
              </select>
            </div>
          )}

          {/* Section B: Size Variant / SKU (rendered in create mode OR SKU edit mode) */}
          {!familyToEdit && (
            <div className="p-4 bg-surface-container-high rounded-xl border border-surface-container-highest/60 space-y-3">
              <h4 className="text-xs font-black uppercase text-primary tracking-wider">
                {isSimpleCreate ? 'Article' : 'Article & Format (SKU)'}
              </h4>

              <div className="grid grid-cols-2 gap-3">
                {productToEdit && (
                  <div className="col-span-2 pb-1">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={skuActive}
                        onChange={e => setSkuActive(e.target.checked)}
                        className="rounded border-surface-container-highest text-primary focus:ring-primary w-4 h-4"
                      />
                      <span className="text-xs font-bold text-on-surface">Actif (SKU actif pour la vente et le stock)</span>
                    </label>
                  </div>
                )}

                {/* Photo de l'article */}
                <div className="col-span-2 flex items-center gap-4 p-3 bg-surface-container rounded-xl border border-surface-container-highest/60">
                  <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-surface-container-low border border-surface-container-highest/80 flex items-center justify-center shrink-0">
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        alt="Aperçu"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-on-surface-variant/40">
                        <ImageIcon className="w-8 h-8" />
                        <span className="text-[10px] mt-1 font-medium">Aucune photo</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-on-surface">Photo de l'article</span>
                      {imageUrl && (
                        <button
                          type="button"
                          onClick={() => setImageUrl('')}
                          className="text-xs text-error hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-on-surface-variant leading-tight">
                      Téléchargez une photo. Compression automatique intégrée (max 400x400 ~20 Ko).
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="file"
                        ref={fileInputRef}
                        accept="image/*"
                        onChange={handleImageChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={imageUploading}
                        onClick={() => fileInputRef.current?.click()}
                        className="px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface rounded-lg text-xs font-semibold flex items-center gap-1.5 border border-surface-container-highest/80 cursor-pointer transition-colors min-h-[36px]"
                      >
                        <Camera className="w-3.5 h-3.5 text-primary" />
                        <span>{imageUploading ? 'Compression...' : imageUrl ? 'Changer la photo' : 'Ajouter une photo'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Nom de l'article *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={
                      isLibraryOrg
                        ? "Titre du livre ou article"
                        : isRestaurantOrg
                        ? "Nom du plat, boisson ou menu"
                        : isGeneralOrg
                        ? "Nom de l'article"
                        : "ex: Eau de Javel 1L"
                    }
                    value={skuName}
                    onChange={e => setSkuName(e.target.value)}
                    className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface placeholder:text-outline-variant/60"
                  />
                </div>

                {/* A simple (single-variant) item has no format; manufactured items still need it for the volume/cost calculation */}
                {(!isSimpleCreate || isManufactured) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-on-surface-variant">
                      Unité / Format *
                    </label>
                    {!isCustomSize ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCustomSize(true);
                          setCustomSizeInput('');
                        }}
                        className="text-xs text-primary hover:text-primary-hover font-semibold underline"
                      >
                        + Autre format
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCustomSize(false);
                          setSizeLabel(isLibraryOrg ? 'Piece' : isRestaurantOrg ? 'Portion' : '1L');
                        }}
                        className="text-xs text-on-surface-variant hover:text-on-surface font-semibold underline"
                      >
                        Choisir liste
                      </button>
                    )}
                  </div>
                  {!isCustomSize ? (
                    <select
                      value={sizeLabel}
                      onChange={e => handleSizeSelectChange(e.target.value)}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface cursor-pointer min-h-[44px]"
                    >
                      {isLibraryOrg ? (
                        <optgroup label="Formats & Unités Librairie" className="bg-surface-container text-on-surface">
                          <option value="Piece">Pièce (Unité)</option>
                          <option value="Exemplaire">Exemplaire</option>
                          <option value="Livre">Livre</option>
                          <option value="Cahier">Cahier</option>
                          <option value="Lot">Lot</option>
                          <option value="Paquet">Paquet</option>
                          <option value="Boîte">Boîte</option>
                          <option value="Carton">Carton</option>
                        </optgroup>
                      ) : isRestaurantOrg ? (
                        <optgroup label="Portions Restauration" className="bg-surface-container text-on-surface">
                          <option value="Portion">Portion / Plat</option>
                          <option value="Piece">Pièce</option>
                          <option value="Verre">Verre</option>
                          <option value="Tasse">Tasse</option>
                          <option value="Bouteille">Bouteille</option>
                          <option value="Canette">Canette</option>
                          <option value="Menu">Menu / Formule</option>
                        </optgroup>
                      ) : (
                        <>
                          <optgroup label="Volumes (Liquides)" className="bg-surface-container text-on-surface">
                            <option value="1L">1L</option>
                            <option value="5L">5L</option>
                            <option value="1.5L">1.5L</option>
                            <option value="2L">2L</option>
                            <option value="3L">3L</option>
                            <option value="4L">4L</option>
                            <option value="10L">10L</option>
                            <option value="20L">20L</option>
                            <option value="250ml">250ml</option>
                            <option value="500ml">500ml</option>
                            <option value="750ml">750ml</option>
                          </optgroup>
                          <optgroup label="Poids (Poudre / Solide)" className="bg-surface-container text-on-surface">
                            <option value="1kg">1kg</option>
                            <option value="2kg">2kg</option>
                            <option value="3kg">3kg</option>
                            <option value="5kg">5kg</option>
                            <option value="10kg">10kg</option>
                            <option value="25kg">25kg</option>
                            <option value="100g">100g</option>
                            <option value="250g">250g</option>
                            <option value="500g">500g</option>
                          </optgroup>
                          <optgroup label="Unités / Conditionnements" className="bg-surface-container text-on-surface">
                            <option value="Piece">Pièce (Unité)</option>
                            <option value="Paquet">Paquet</option>
                            <option value="Carton">Carton</option>
                            <option value="Boîte">Boîte</option>
                            <option value="Rouleau">Rouleau</option>
                            <option value="Flacon">Flacon</option>
                            <option value="Bidon">Bidon</option>
                          </optgroup>
                        </>
                      )}
                      <option value="__CUSTOM__" className="bg-surface-container text-primary font-bold">+ Autre / Saisie personnalisée...</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      placeholder="ex: 1.25L, 330ml, Lot de 3..."
                      value={customSizeInput}
                      onChange={e => {
                        setCustomSizeInput(e.target.value);
                        handleSizeSelectChange(e.target.value);
                      }}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface placeholder:text-outline-variant/60 min-h-[44px]"
                      autoFocus
                    />
                  )}
                </div>
                )}

                {isManufactured && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="size-volume-input" className="block text-xs font-bold text-on-surface-variant">
                        Volume / Poids unitaire (L ou kg) *
                      </label>
                      {productToEdit && (productToEdit.size_volume === null || productToEdit.size_volume === undefined) && !hasValidVolume && (
                        <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          ⚠️ Size manquante
                        </span>
                      )}
                    </div>
                    <input
                      id="size-volume-input"
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      placeholder="ex: 1.5 pour 1.5L, 2.0 pour 2L"
                      value={sizeVolume}
                      onChange={e => setSizeVolume(e.target.value)}
                      className={`w-full text-xs font-mono font-semibold px-3 py-2 border rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface min-h-[44px] ${!hasValidVolume ? 'border-amber-500/60 bg-amber-500/10' : 'border-surface-container-highest/60'}`}
                    />
                    <span className="text-pos-badge text-on-surface-variant">
                      Multiplicateur chimique pour la formule vrac.
                    </span>
                  </div>
                )}

                <div className="col-span-2">
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Code-barres (Optionnel — auto-généré si vide)
                  </label>
                  <input
                    type="text"
                    placeholder="Laisser vide pour génération automatique Code-128..."
                    value={barcode}
                    onChange={e => setBarcode(e.target.value)}
                    className="w-full text-xs font-mono font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container text-on-surface placeholder:text-outline-variant/60 min-h-[44px]"
                  />
                </div>

                {/* Spécifications spécifiques selon le secteur */}
                {(isLibraryOrg || isGeneralOrg) && (
                  <div className="col-span-2 p-3 bg-surface-container rounded-xl border border-surface-container-highest/60 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-primary" />
                        Spécifications Librairie & Services (Optionnel)
                      </span>
                      <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-on-surface-variant">
                        <input
                          type="checkbox"
                          checked={isService}
                          onChange={e => setIsService(e.target.checked)}
                          className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary"
                        />
                        <span>Article de service (sans gestion de stock)</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                          Code ISBN (Livres)
                        </label>
                        <input
                          type="text"
                          placeholder="Code ISBN"
                          value={isbn}
                          onChange={e => setIsbn(e.target.value)}
                          className="w-full text-xs font-mono px-2.5 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface placeholder:text-outline-variant/60 min-h-[44px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                          Auteur
                        </label>
                        <input
                          type="text"
                          placeholder="Nom de l'auteur"
                          value={author}
                          onChange={e => setAuthor(e.target.value)}
                          className="w-full text-xs px-2.5 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface placeholder:text-outline-variant/60 min-h-[44px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                          Maison d'édition
                        </label>
                        <input
                          type="text"
                          placeholder="Éditeur"
                          value={publisher}
                          onChange={e => setPublisher(e.target.value)}
                          className="w-full text-xs px-2.5 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface placeholder:text-outline-variant/60 min-h-[44px]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {isRestaurantOrg && (
                  <div className="col-span-2 p-3 bg-surface-container rounded-xl border border-surface-container-highest/60 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                        <Utensils className="w-3.5 h-3.5 text-primary" />
                        Spécifications Restaurant & Cuisine (Optionnel)
                      </span>
                      <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-on-surface-variant">
                        <input
                          type="checkbox"
                          checked={isService}
                          onChange={e => setIsService(e.target.checked)}
                          className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary"
                        />
                        <span>Article de service / Couvert (sans gestion de stock)</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                          Poste de préparation en cuisine
                        </label>
                        <select
                          value={restaurantStation}
                          onChange={e => setRestaurantStation(e.target.value)}
                          className="w-full text-xs font-semibold px-2.5 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary outline-none bg-surface-container-high text-on-surface min-h-[44px]"
                        >
                          <option value="" className="bg-surface-container text-on-surface">Standard (Comptoir / Cuisine)</option>
                          <option value="CUISINE_CHAUDE" className="bg-surface-container text-on-surface">Cuisine Chaude (Four, Grill, Plats)</option>
                          <option value="CUISINE_FROIDE" className="bg-surface-container text-on-surface">Cuisine Froide (Entrées, Salades)</option>
                          <option value="BAR_BOISSON" className="bg-surface-container text-on-surface">Bar & Boissons (Café, Jus, Boissons)</option>
                          <option value="DESSERT" className="bg-surface-container text-on-surface">Desserts & Pâtisseries</option>
                        </select>
                      </div>
                      <div className="flex items-center pt-5">
                        <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-on-surface-variant">
                          <input
                            type="checkbox"
                            checked={allowFractionalQty}
                            onChange={e => setAllowFractionalQty(e.target.checked)}
                            className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary"
                          />
                          <span>Vente au poids / quantité décimale (kg, L)</span>
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {isDetergentOrg && (
                  <div className="col-span-2 flex items-center justify-between p-2.5 bg-surface-container/60 rounded-xl border border-surface-container-highest/60">
                    <span className="text-xs font-bold text-on-surface-variant flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-primary" />
                      Option Service / Prestation
                    </span>
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-on-surface-variant">
                      <input
                        type="checkbox"
                        checked={isService}
                        onChange={e => setIsService(e.target.checked)}
                        className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary"
                      />
                      <span>Article de service (sans gestion de stock)</span>
                    </label>
                  </div>
                )}

                {/* Packaging Lines Editor (BOM) */}
                {isManufactured && (
                  <div className="col-span-2 p-3.5 bg-surface-container rounded-xl border border-surface-container-highest/60 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h5 className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-primary" />
                          Emballage spécifique de l'article (BOM)
                        </h5>
                        <p className="text-pos-badge text-on-surface-variant">
                          Articles d'emballage consommés par unité produite (bouteille, bouchon, étiquette...)
                        </p>
                      </div>
                      <span className="text-pos-badge font-bold px-2 py-0.5 rounded bg-primary/20 text-primary">
                        {packagingLines.length} article{packagingLines.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    {packagingLines.length > 0 ? (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {packagingLines.map((line, idx) => (
                          <div key={line.id || `pkg-${idx}`} className="flex items-center justify-between p-2 bg-surface-container-high rounded-lg border border-surface-container-highest/60 text-xs min-h-[44px]">
                            <div className="flex-1 min-w-0 pr-2">
                              <span className="font-bold text-on-surface truncate block">{line.material_name}</span>
                              <span className="text-pos-badge text-on-surface-variant font-mono">
                                {line.quantity_per_unit} × {(line.unit_cost || 0).toFixed(3)} DT = {(line.quantity_per_unit * (line.unit_cost || 0)).toFixed(3)} DT
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeletePackagingLine(line)}
                              className="p-2 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                              title="Supprimer cet emballage"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-2.5 text-pos-badge text-on-surface-variant italic bg-surface-container-high rounded-lg border border-dashed border-surface-container-highest/60">
                        Aucun emballage spécifique (produit vendu en vrac ou emballage standard).
                      </div>
                    )}

                    {/* Add packaging line form */}
                    <div className="flex flex-col sm:flex-row items-center gap-2 pt-2 border-t border-surface-container-highest/60">
                      <select
                        aria-label="Sélectionner un article d'emballage"
                        value={selectedPackagingMaterialId}
                        onChange={e => setSelectedPackagingMaterialId(e.target.value)}
                        className="w-full sm:flex-1 text-xs font-semibold px-2.5 py-2 border border-surface-container-highest/60 rounded-lg bg-surface-container-high text-on-surface outline-none focus:border-primary min-h-[44px]"
                      >
                        <option value="" className="bg-surface-container text-on-surface">+ Choisir un article d'emballage...</option>
                        {availableMaterials.map(m => (
                          <option key={m.id} value={m.id} className="bg-surface-container text-on-surface">
                            {m.name} ({(m.latest_purchase_cost || 0).toFixed(3)} DT)
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input
                          type="number"
                          step="0.001"
                          min="0.001"
                          aria-label="Quantité d'emballage"
                          value={newPackagingQty}
                          onChange={e => setNewPackagingQty(e.target.value)}
                          placeholder="Qté"
                          className="w-20 text-xs font-bold font-mono px-2 py-2 border border-surface-container-highest/60 rounded-lg bg-surface-container-high text-on-surface text-center outline-none focus:border-primary min-h-[44px]"
                        />
                        <button
                          type="button"
                          onClick={handleAddPackagingLine}
                          disabled={!selectedPackagingMaterialId}
                          aria-label="Ajouter cet emballage"
                          className="px-3 py-2 bg-primary text-slate-950 font-bold text-xs rounded-lg hover:bg-primary-hover disabled:opacity-40 transition-colors flex items-center gap-1 shrink-0 min-h-[44px] cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Ajouter
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Live Unit Cost Calculation Display (Read-Only) */}
                {isManufactured && (
                  <div className="col-span-2 p-3 bg-primary/10 border border-primary/20 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-on-surface uppercase tracking-wide">
                        Coût de revient unitaire calculé (Direct)
                      </span>
                      <span className="text-sm font-black font-mono text-primary" data-testid="live-unit-cost-display">
                        {hasValidVolume && calculatedLiveUnitCost !== null
                          ? `${calculatedLiveUnitCost.toFixed(3)} DT`
                          : '—'}
                      </span>
                    </div>
                    <div className="text-pos-badge text-on-surface-variant grid grid-cols-2 gap-2 pt-1 border-t border-primary/20">
                      <div>
                        Formule vrac : {hasValidVolume && bulkPart !== null ? (
                          <span className="font-mono font-bold text-on-surface">{parsedVol} L × {bulkCostPerLitre.toFixed(3)} = {bulkPart.toFixed(3)} DT</span>
                        ) : (
                          <span className="font-semibold text-amber-300">Taille manquante</span>
                        )}
                      </div>
                      <div>
                        Emballages ({packagingLines.length}) : <span className="font-mono font-bold text-on-surface">{packagingPart.toFixed(3)} DT</span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="col-span-2 p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-bold text-on-surface">
                        Coût de référence (DT)
                      </label>
                      <span className="text-pos-badge text-on-surface-variant">
                        {isManufactured ? 'Calculé automatiquement selon formule et emballages' : "Coût d'achat ou de revient unitaire (DT)"}
                      </span>
                    </div>
                    <div className="w-full sm:w-40">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        value={isManufactured ? (calculatedLiveUnitCost !== null ? calculatedLiveUnitCost.toFixed(3) : '') : costReference}
                        onChange={e => setCostReference(e.target.value)}
                        readOnly={isManufactured}
                        placeholder={isManufactured ? "—" : "0.000"}
                        className={`w-full text-xs font-bold font-mono px-2.5 py-1.5 border border-surface-container-highest/60 rounded-lg outline-none text-right min-h-[44px] ${isManufactured ? 'bg-surface-container text-on-surface-variant cursor-not-allowed' : 'bg-surface-container text-on-surface focus:border-primary'}`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-surface-container-highest/60">
                    {/* Wholesale */}
                    <div className="p-2.5 bg-surface-container rounded-lg border border-surface-container-highest/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-on-surface">Prix de Gros (DT) *</span>
                        <button
                          type="button"
                          onClick={handleSuggestWholesale}
                          disabled={!canSuggestWholesale}
                          title={wholesaleHint}
                          className="px-2.5 py-1 text-xs font-bold rounded-lg bg-primary text-slate-950 hover:bg-primary-hover disabled:opacity-40 transition-colors shadow-sm cursor-pointer disabled:cursor-not-allowed"
                        >
                          Suggérer
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-pos-badge font-semibold text-on-surface-variant mb-0.5">
                            Marge Gros (%)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="1000"
                            value={wholesaleMarkup}
                            onChange={e => setWholesaleMarkup(e.target.value)}
                            placeholder="ex: 20"
                            className="w-full text-xs font-mono font-semibold px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary outline-none bg-surface-container-high text-on-surface"
                          />
                        </div>
                        <div>
                          <label className="block text-pos-badge font-semibold text-on-surface-variant mb-0.5">
                            Prix Gros (DT) *
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="0"
                            required
                            value={wholesalePrice}
                            onChange={e => setWholesalePrice(e.target.value)}
                            className="w-full text-xs font-bold font-mono px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary outline-none bg-surface-container-high text-on-surface"
                          />
                        </div>
                      </div>
                      {!canSuggestWholesale && (
                        <p className="text-pos-badge text-on-surface-variant italic">{wholesaleHint}</p>
                      )}
                    </div>

                    {/* Retail */}
                    <div className="p-2.5 bg-surface-container rounded-lg border border-surface-container-highest/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-on-surface">Prix de Détail (DT) *</span>
                        <button
                          type="button"
                          onClick={handleSuggestRetail}
                          disabled={!canSuggestRetail}
                          title={retailHint}
                          className="px-2.5 py-1 text-xs font-bold rounded-lg bg-primary text-slate-950 hover:bg-primary-hover disabled:opacity-40 transition-colors shadow-sm cursor-pointer disabled:cursor-not-allowed"
                        >
                          Suggérer
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-pos-badge font-semibold text-on-surface-variant mb-0.5">
                            Marge Détail (%)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="1000"
                            value={retailMarkup}
                            onChange={e => setRetailMarkup(e.target.value)}
                            placeholder="ex: 30"
                            className="w-full text-xs font-mono font-semibold px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary outline-none bg-surface-container-high text-on-surface"
                          />
                        </div>
                        <div>
                          <label className="block text-pos-badge font-semibold text-on-surface-variant mb-0.5">
                            Prix Détail (DT) *
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="0"
                            required
                            value={retailPrice}
                            onChange={e => setRetailPrice(e.target.value)}
                            className="w-full text-xs font-bold font-mono px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:border-primary outline-none bg-surface-container-high text-on-surface"
                          />
                        </div>
                      </div>
                      {!canSuggestRetail && (
                        <p className="text-pos-badge text-on-surface-variant italic">{retailHint}</p>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Stock initial
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={stockQuantity}
                    onChange={e => setStockQuantity(e.target.value)}
                    className="w-full text-xs font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary outline-none bg-surface-container text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Seuil d'alerte stock
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={lowStockThreshold}
                    onChange={e => setLowStockThreshold(e.target.value)}
                    className="w-full text-xs font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary outline-none bg-surface-container text-on-surface"
                  />
                </div>

                {isDetergentOrg && (
                  <div className="col-span-2">
                    <label className="block text-xs font-bold text-on-surface-variant mb-1">
                      Type de consigne / emballage (Optionnel)
                    </label>
                    <select
                      value={containerTypeId}
                      onChange={e => setContainerTypeId(e.target.value)}
                      className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:border-primary outline-none bg-surface-container text-on-surface"
                    >
                      <option value="" className="bg-surface-container text-on-surface">Aucune (Emballage perdu / à usage unique)</option>
                      {containerTypes.map(ct => (
                        <option key={ct.id} value={ct.id} className="bg-surface-container text-on-surface">{ct.name} ({ct.capacity_liters ? `${ct.capacity_liters}L` : 'Consigné'})</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Packs & Multipliers Repeater */}
                <div className="col-span-2 pt-3 border-t border-surface-container-highest/60">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <h4 className="text-xs font-bold text-on-surface">Conditionnements / Packs (Multiplicateurs)</h4>
                      <p className="text-pos-badge text-on-surface-variant">Packs de pièces partageant le stock de base (ex: Carton de 12 pcs)</p>
                    </div>
                  </div>

                  {packError && (
                    <div className="p-2 mb-2 bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs rounded-xl flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>{packError}</span>
                    </div>
                  )}

                  {/* List of packs */}
                  {((productToEdit ? existingPacks : pendingPacks).length > 0) && (
                    <div className="mb-3 border border-surface-container-highest/60 rounded-xl overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-surface-container-high text-pos-caption uppercase font-bold text-on-surface-variant border-b border-surface-container-highest/60">
                            <th className="p-2">Libellé</th>
                            <th className="p-2 text-center">Multiplicateur</th>
                            <th className="p-2 text-right">Prix Pack</th>
                            <th className="p-2">Code-barres</th>
                            <th className="p-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/60">
                          {(productToEdit ? existingPacks : pendingPacks).map((p: any) => {
                            const unitP = parseFloat(retailPrice) || 0;
                            const calcPrice = p.price_override !== null && p.price_override !== undefined
                              ? p.price_override
                              : unitP * p.multiplier;
                            return (
                              <tr key={p.id} className="hover:bg-surface-container-high/50">
                                <td className="p-2 font-bold text-on-surface">{p.pack_label}</td>
                                <td className="p-2 text-center font-mono text-on-surface">×{p.multiplier}</td>
                                <td className="p-2 text-right font-mono font-bold text-on-surface">
                                  {formatMoney(calcPrice)}
                                  {p.price_override !== null && p.price_override !== undefined ? (
                                    <span className="text-pos-badge text-primary block">(forfaitaire)</span>
                                  ) : (
                                    <span className="text-pos-badge text-on-surface-variant block">(auto)</span>
                                  )}
                                </td>
                                <td className="p-2 font-mono text-xs text-on-surface-variant">{p.barcode || '—'}</td>
                                <td className="p-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePack(p.id)}
                                    className="p-1 text-on-surface-variant hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors"
                                    title="Supprimer ce pack"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Add pack row */}
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 bg-surface-container-high p-2.5 rounded-xl border border-surface-container-highest/60 text-xs items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-pos-badge font-bold text-on-surface-variant mb-0.5">Libellé Pack *</label>
                      <input
                        type="text"
                        placeholder="ex: Carton de 12"
                        value={newPackLabel}
                        onChange={e => setNewPackLabel(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-lg text-xs outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-pos-badge font-bold text-on-surface-variant mb-0.5">Mult. (≥ 2) *</label>
                      <input
                        type="number"
                        min="2"
                        value={newPackMultiplier}
                        onChange={e => setNewPackMultiplier(e.target.value)}
                        className="w-full px-2 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-lg text-xs font-mono text-center outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-pos-badge font-bold text-on-surface-variant mb-0.5">Prix Spécifique (DT)</label>
                      <input
                        type="number"
                        step="0.001"
                        placeholder="Auto"
                        value={newPackPriceOverride}
                        onChange={e => setNewPackPriceOverride(e.target.value)}
                        className="w-full px-2 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-lg text-xs font-mono text-right outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={handleAddPack}
                        disabled={isAddingPack}
                        className="w-full py-1.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-lg text-xs flex items-center justify-center gap-1 shadow-sm transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          </div>

          {/* Modal Footer */}
          <div className="shrink-0 flex gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting || (isManufactured && !hasValidVolume)}
              className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs shadow-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {familyToEdit || productToEdit ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>
                {isSubmitting
                  ? 'Enregistrement...'
                  : familyToEdit
                  ? 'Mettre à jour la famille'
                  : productToEdit
                  ? "Mettre à jour l'article"
                  : "Créer l'article"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
