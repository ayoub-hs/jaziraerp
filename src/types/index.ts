import type { StockPolicy } from '../../shared/stock.js';

export type { NegativeStockItem } from '../../shared/stock.js';

export type CustomerType = 'RETAIL' | 'WHOLESALE' | 'RESELLER';

export interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  matricule_fiscal?: string | null;
  email?: string | null;
  type: CustomerType;
  reseller_discount_percent: number;
  wallet_balance: number;
  total_debt?: number;
  open_ticket_count?: number;
  has_overdue_tickets?: boolean;
  credit_limit?: number | null;
}

export interface PackSize {
  id: string;
  product_id: string;
  pack_label: string;
  multiplier: number;
  price_override?: number | null;
  barcode?: string | null;
}

export interface ProductPackagingItem {
  id: string;
  product_id: string;
  material_id: string;
  quantity_per_unit: number;
  material_name?: string;
  material_category?: string;
  material_unit?: string;
  latest_purchase_cost?: number;
}

export type TaxKind =
  | 'VAT'
  | 'FODEC'
  | 'EXCISE'
  | 'TIMBRE'
  | 'WITHHOLDING'
  | 'VAT_RETENTION';

export type TaxCalcType = 'PERCENT' | 'FIXED';
export type TaxBase = 'LINE_NET' | 'LINE_GROSS' | 'DOCUMENT_NET';
export type TaxAppliesTo = 'SALE' | 'PURCHASE' | 'BOTH';
export type TaxVerificationStatus = 'DRAFT' | 'VERIFIED';

export interface TaxComponent {
  id: string;
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: number | null;
  fixed_amount: number | null;
  base: TaxBase;
  price_includes: number;
  in_vat_base: number;
  recoverable: number;
  applies_to: TaxAppliesTo;
  legal_reference?: string | null;
  verification_status: TaxVerificationStatus;
  verified_by?: string | null;
  verified_at?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  profile_count?: number;
}

export interface TaxProfileComponent extends TaxComponent {
  sort_order: number;
}

export interface TaxProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  components: TaxProfileComponent[];
  product_count?: number;
  is_default_sale?: boolean;
  is_default_purchase?: boolean;
}

export interface TaxCatalogComponent {
  id: string;
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: number | null;
  fixed_amount: number | null;
  base: TaxBase;
  price_includes: number;
  in_vat_base: number;
  active: number;
  effective_from?: string | null;
  effective_to?: string | null;
}

export interface TaxCatalogProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  components: TaxCatalogComponent[];
}

export interface TaxCatalog {
  default_sale_tax_profile_id: string | null;
  profiles: TaxCatalogProfile[];
}

export interface TaxProductRow {
  id: string;
  name: string;
  product_name?: string | null;
  variant_label?: string | null;
  code?: string | null;
  size_label?: string | null;
  barcode?: string | null;
  active: number;
  tax_profile_id?: string | null;
  tax_profile_code?: string | null;
  tax_profile_label?: string | null;
  purchase_tax_profile_id?: string | null;
  purchase_tax_profile_code?: string | null;
  purchase_tax_profile_label?: string | null;
  family_name?: string;
}


export interface SkuCatalogItem {
  id: string;
  product_id: string;
  product_name: string;
  code: string;
  variant_label?: string | null;
  base_uom: string;
  barcode?: string | null;
  retail_price: number;
  wholesale_price: number;
  cost_reference: number;
  stock_quantity: number;
  min_stock: number;
  stock_policy?: string | null;
  is_sellable: number;
  track_stock: number;
  tax_profile_id?: string | null;
  purchase_tax_profile_id?: string | null;
  container_type_id?: string | null;
  item_type: string;
  stock_role?: string | null;
  packaging_role?: string | null;
  active: number;
  is_low_stock?: number;
}

export interface Product {
  id: string;
  family_id?: string | null;
  family_name?: string;
  category: string;
  product_type?: 'MANUFACTURED' | 'RESALE';
  type?: 'MANUFACTURED' | 'RESALE';
  name: string;
  size_label?: string | null;
  size_volume?: number | null;
  tax_profile_id?: string | null;
  purchase_tax_profile_id?: string | null;
  barcode?: string | null;
  isbn?: string | null;
  author?: string | null;
  publisher?: string | null;
  is_service?: number;
  stock_quantity: number;
  low_stock_threshold: number;
  stock_policy?: StockPolicy;
  cost_reference: number;
  retail_price: number;
  wholesale_price: number;
  container_type_id?: string | null;
  image_url?: string | null;
  active: number;
  is_low_stock?: number;
  pack_sizes?: PackSize[];
  packaging_items?: ProductPackagingItem[];
}

export interface ProductBundleItem {
  id: string;
  bundle_id: string;
  product_id: string;
  quantity: number;
  product_name?: string;
  size_label?: string | null;
  barcode?: string | null;
  isbn?: string | null;
  retail_price?: number;
  stock_quantity?: number;
  is_service?: number;
}

export interface ProductBundle {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  calculated_total?: number;
  active: number;
  created_at: string;
  items: ProductBundleItem[];
}

export interface ProductFamily {
  id: string;
  name: string;
  category: string;
  type: 'MANUFACTURED' | 'RESALE';
  formulation_id?: string | null;
  image_url?: string | null;
  active: number;
  products?: Product[];
}

export interface CartItem {
  cart_item_id: string;
  product_id?: string;
  tax_profile_id?: string | null;
  name: string;
  size_label?: string | null;
  barcode?: string | null;
  unit_price: number;
  quantity: number;
  pack_multiplier: number;
  pack_label?: string;
  is_quick_add?: boolean;
  selected_pack_size_id?: string;
  discount_amount?: number;
  container_type_id?: string | null;
  container_capacity_liters?: number | null;
  loan_container?: boolean;
  price_overridden?: boolean;
}

export interface RegisterSession {
  id: string;
  session_number: string;
  counter_name: string;
  cashier_name?: string | null;
  opened_at: string;
  closed_at?: string | null;
  opening_cash: number;
  closing_cash_counted?: number | null;
  closing_cash_expected?: number | null;
  variance?: number | null;
  notes?: string | null;
  status: 'OPEN' | 'CLOSED';
}

export interface DebtTicket {
  id: string;
  ticket_number: string;
  customer_id: string;
  customer_name?: string;
  sale_id?: string | null;
  date: string;
  total_amount: number;
  remaining_amount: number;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  is_overdue?: boolean;
  days_open?: number;
}

export interface SupplierDebtTicket {
  id: string;
  ticket_number: string;
  supplier_id: string;
  supplier_name?: string;
  purchase_id?: string | null;
  date: string;
  total_amount: number;
  remaining_amount: number;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
}

export interface ContainerType {
  id: string;
  name: string;
  capacity_liters?: number | null;
  stock_quantity: number;
  total_loaned_out?: number;
}

export interface CustomerContainerLoan {
  id: string;
  customer_id: string;
  customer_name?: string;
  container_type_id: string;
  container_name?: string;
  container_type_name?: string;
  capacity_liters?: number | null;
  quantity_owed: number;
}

export interface ContainerTransaction {
  id: string;
  date: string;
  customer_id: string;
  customer_name?: string;
  container_type_id: string;
  container_type_name?: string;
  action: 'GIVE' | 'RETURN';
  quantity: number;
  notes?: string | null;
  created_at?: string;
}

export interface RawMaterial {
  id: string;
  name: string;
  type?: 'CHEMICAL' | 'PACKAGING' | string;
  category?: string;
  packaging_role?: 'BOTTLE' | 'CAP' | 'LABEL' | 'PACKAGING' | null;
  unit: string;
  stock_quantity: number;
  low_stock_threshold: number;
  current_cost_per_unit?: number;
  latest_purchase_cost?: number;
  latest_supplier_id?: string | null;
  latest_supplier_name?: string | null;
  purchase_tax_profile_id?: string | null;
  updated_at?: string;
}

export interface Formulation {
  id: string;
  name: string;
  base_volume: number;
  notes?: string | null;
  items?: Array<{
    id: string;
    material_id: string;
    material_name: string;
    unit: string;
    percentage: number;
    amount_per_100l: number;
    cost_per_unit: number;
  }>;
  total_batch_cost?: number;
  cost_per_liter?: number;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  tax_id?: string | null;
  matricule_fiscal?: string | null;
  email?: string | null;
  total_debt?: number;
  credit_balance?: number;
  default_purchase_tax_profile_id?: string | null;
  beneficiary_category?: 'PP' | 'PM' | null;
  beneficiary_id_type?: 'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER' | null;
  beneficiary_resident?: number | null;
  beneficiary_country?: string | null;
  beneficiary_activity?: string | null;
  beneficiary_phone?: string | null;
  beneficiary_birth_date?: string | null;
  default_tej_operation_code?: string | null;
}

export interface SaleSummary {
  id: string;
  receipt_number: string;
  invoice_number?: string | null;
  invoice_status?: 'NONE' | 'ISSUED' | 'CANCELLED';
  invoice_cancelled_at?: string | null;
  invoice_cancelled_by?: string | null;
  invoice_cancellation_reason?: string | null;
  session_id?: string | null;
  date: string;
  customer_id?: string | null;
  customer_name?: string | null;
  subtotal_ht: number;
  tva_rate: number;
  tva_amount: number;
  total_ttc: number;
  tax_breakdown?: Array<{
    component_id?: string;
    code?: string;
    label?: string;
    kind: 'VAT' | 'FODEC' | 'EXCISE' | 'TIMBRE' | 'WITHHOLDING' | 'VAT_RETENTION' | string;
    rate: number | null;
    amount: number;
    base?: number;
  }>;
  total_discount?: number;
  cash_paid: number;
  check_paid?: number;
  traite_paid?: number;
  transfer_paid?: number;
  card_paid?: number;
  wallet_paid: number;
  credit_amount: number;
  change_given?: number;
  check_number?: string | null;
  check_bank?: string | null;
  traite_number?: string | null;
  traite_bank?: string | null;
  traite_due_date?: string | null;
  transfer_reference?: string | null;
  transfer_bank?: string | null;
  transfer_status?: 'EN_ATTENTE' | 'CONFIRME' | 'REJETE' | null;
  card_reference?: string | null;
  cashier_id?: string | null;
  cashier_name?: string | null;
  status: 'COMPLETED' | 'PARTIALLY_REFUNDED' | 'FULLY_REFUNDED';
  items?: Array<{
    id: string;
    product_id?: string | null;
    description: string;
    name?: string;
    quantity: number;
    unit_price: number;
    pack_multiplier: number;
    total_line: number;
    line_total?: number;
    discount_amount?: number;
    refunded_quantity?: number;
    quantity_refunded?: number;
  }>;
  delivery_note?: DeliveryNote | null;
}

export interface DeliveryNote {
  id: string;
  sale_id: string;
  number: string;
  status?: 'ISSUED' | 'CANCELLED';
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
}

export interface DeliveryZone {
  id: string;
  name: string;
  fee: number;
  min_order_amount: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export type ClientOrderStatus =
  | 'NEW'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface ClientOrderItem {
  id: string;
  order_id: string;
  sku_id?: string;
  uom_id?: string | null;
  product_id?: string;
  product_name?: string;
  size_label?: string | null;
  ordered_quantity: number;
  delivered_quantity?: number | null;
  unit_price_ttc: number;
  total_line_ttc: number;
}

export interface ClientOrderRequestedContainer {
  container_type_id: string;
  container_name?: string;
  quantity: number;
}

export interface ClientOrder {
  id: string;
  order_number: string;
  customer_id: string | null;
  customer_name?: string;
  guest_name?: string | null;
  phone: string;
  delivery_zone_id: string;
  delivery_zone_name?: string;
  delivery_address: string;
  expected_delivery_date?: string | null;
  payment_preference: string;
  notes?: string | null;
  status: ClientOrderStatus;
  delivery_fee: number;
  subtotal_ttc: number;
  total_ttc: number;
  sale_id?: string | null;
  delivered_by?: string | null;
  partially_delivered?: number;
  delivery_refused?: number;
  delivery_count?: number;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
  items?: ClientOrderItem[];
  containers_requested?: ClientOrderRequestedContainer[] | string;
}

export const DELIVERY_FEE_LINE_NAME = 'Frais de livraison';

export interface Cashier {
  id: string;
  name: string;
  pin?: string;
  role: 'CASHIER' | 'ADMIN';
  shift_start_time?: string | null;
  shift_end_time?: string | null;
  auto_shift?: number | boolean;
  active: number;
  has_pin?: number | boolean;
  created_at: string;
}

export type CommercialPaperType = 'CHEQUE' | 'TRAITE';
export type CommercialPaperDirection = 'RECEIVED' | 'ISSUED';
export type CommercialPaperStatus = 'EN_PORTEFEUILLE' | 'DEPOSE' | 'ENCAISSE' | 'IMPAYE' | 'ANNULE';

export interface CommercialPaper {
  id: string;
  paper_number: string;
  type: CommercialPaperType;
  direction: CommercialPaperDirection;
  bank_name: string;
  agency?: string | null;
  amount: number;
  amount_words: string;
  drawer_name: string;
  payee_name: string;
  issue_date: string;
  due_date?: string | null;
  status: CommercialPaperStatus;
  deposit_date?: string | null;
  deposit_bank?: string | null;
  clearance_date?: string | null;
  sale_id?: string | null;
  purchase_id?: string | null;
  customer_id?: string | null;
  supplier_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type WithholdingDirection = 'RECEIVED' | 'ISSUED';
export type WithholdingPartyType = 'CUSTOMER' | 'SUPPLIER';
export type WithholdingStatus = 'DRAFT' | 'VALIDATED' | 'DECLARED' | 'CANCELLED';

export interface CreditNoteItem {
  id: string;
  sale_item_id: string;
  description: string;
  quantity_refunded: number;
  amount_refunded: number;
  unit_price?: number;
}

export interface CreditNote {
  id: string;
  credit_note_number: string;
  refund_id: string;
  refund_number?: string | null;
  sale_id: string;
  date: string;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_tax_id?: string | null;
  customer_address?: string | null;
  original_document_ref: string;
  subtotal_ht: number;
  tva_amount: number;
  total_ttc: number;
  tax_breakdown?: Array<{
    code?: string;
    label?: string;
    kind?: string;
    rate?: number | null;
    amount: number;
    base?: number;
  }>;
  reason?: string | null;
  shop_name: string;
  shop_address?: string | null;
  shop_phone?: string | null;
  shop_tax_id?: string | null;
  status: 'ISSUED' | 'CANCELLED';
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  items?: CreditNoteItem[];
}

export interface WithholdingCertificate {
  id: string;
  certificate_number: string;
  direction: WithholdingDirection;
  party_type: WithholdingPartyType;
  party_id?: string | null;
  purchase_id?: string | null;
  party_name: string;
  party_tax_id?: string | null;
  party_address?: string | null;
  party_email?: string | null;
  invoice_reference?: string | null;
  operation_date: string;
  gross_amount: number;
  rate_percent: number;
  withheld_amount: number;
  net_amount: number;
  amount_words: string;
  tej_operation_code?: string | null;
  beneficiary_id_type?: 'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER';
  beneficiary_category?: 'PP' | 'PM' | null;
  beneficiary_resident?: number;
  beneficiary_birth_date?: string | null;
  beneficiary_country?: string | null;
  beneficiary_activity?: string | null;
  beneficiary_phone?: string | null;
  fiscal_year?: string | null;
  cnpc?: number;
  p_charge?: number;
  ht_amount?: number | null;
  vat_rate?: number | null;
  vat_amount?: number | null;
  ttc_amount?: number | null;
  tej_taxes_json?: string | null;
  tej_status?: 'DRAFT' | 'GENERATED' | 'FILED' | 'ACCEPTED' | 'REJECTED';
  tej_action?: 'ADD' | 'MODIFY' | 'CANCEL' | null;
  tej_declaration_id?: string | null;
  tej_accepted_at?: string | null;
  status: WithholdingStatus;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type TejDeclarationStatus = 'GENERATED' | 'FILED' | 'ACCEPTED' | 'REJECTED' | 'SUPERSEDED';

export interface TejDeclaration {
  id: string;
  year: number;
  month: number;
  acte_depot: 0 | 1;
  status: TejDeclarationStatus;
  file_hash: string;
  add_count: number;
  modify_count: number;
  cancel_count: number;
  portal_reference?: string | null;
  rejection_reason?: string | null;
  generated_at: string;
  filed_at?: string | null;
  accepted_at?: string | null;
  rejected_at?: string | null;
  created_by?: string | null;
  updated_at: string;
}

export interface PurchaseReturnItem {
  id: string;
  return_id: string;
  purchase_item_id: string;
  item_type: 'RAW_MATERIAL' | 'RESALE_PRODUCT';
  material_id?: string | null;
  product_id?: string | null;
  item_name: string;
  quantity_returned: number;
  unit_cost: number;
  subtotal_ht: number;
  tva_amount: number;
  other_tax_amount: number;
  tax_total: number;
  non_recoverable_tax_total: number;
  line_total_ttc: number;
  tax_breakdown?: Array<{
    code?: string;
    label?: string;
    kind?: string;
    rate?: number | null;
    amount: number;
    base?: number;
  }>;
}

export interface PurchaseReturn {
  id: string;
  return_number: string;
  purchase_id: string;
  supplier_id: string;
  date: string;
  reason: string;
  supplier_name: string;
  supplier_tax_id?: string | null;
  supplier_address?: string | null;
  shop_name: string;
  shop_address?: string | null;
  shop_phone?: string | null;
  shop_tax_id?: string | null;
  purchase_number: string;
  purchase_date: string;
  subtotal_ht: number;
  tva_amount: number;
  other_tax_amount: number;
  tax_amount: number;
  recoverable_tax_amount: number;
  non_recoverable_tax_amount: number;
  total_ttc: number;
  tax_profile_id?: string | null;
  tax_breakdown?: Array<{
    code?: string;
    label?: string;
    kind?: string;
    rate?: number | null;
    amount: number;
    base?: number;
  }>;
  debt_reduced: number;
  credit_added: number;
  notes?: string | null;
  created_at: string;
  items?: PurchaseReturnItem[];
}


