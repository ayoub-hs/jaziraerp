export interface FiscalInvoiceItem {
  id: string;
  sale_id: string;
  sale_item_id: string;
  sku_id?: string | null;
  description: string;
  quantity: number;
  qty_base: number;
  unit_price: number;
  discount_allocated: number;
  line_ht: number;
  fodec_amount: number;
  tva_amount: number;
  line_ttc: number;
  tax_rate: number | null;
  tax_breakdown?: Array<{ kind: string; rate: number | null; base: number; amount: number }>;
}

export interface FiscalInvoice {
  id: string;
  invoice_number: string;
  date: string;
  customer_id?: string | null;
  customer_name: string;
  customer_tax_id?: string | null;
  customer_address?: string | null;
  customer_city?: string | null;
  customer_postal_code?: string | null;
  customer_country?: string | null;
  customer_public_entity: number;
  source_sale_id?: string | null;
  source_receipt_number?: string | null;
  is_global: number;
  subtotal_ht: number;
  fodec_amount: number;
  tva_amount: number;
  timbre_amount: number;
  vat_retention_paid: number;
  total_ttc: number;
  net_to_collect: number;
  status: 'ISSUED' | 'CANCELLED';
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  shop_name: string;
  shop_address?: string | null;
  shop_city?: string | null;
  shop_postal_code?: string | null;
  shop_country?: string | null;
  shop_rib?: string | null;
  shop_phone?: string | null;
  shop_tax_id?: string | null;
  invoice_legal_mentions?: string | null;
  items: FiscalInvoiceItem[];
  sources?: Array<{ sale_item_id: string; quantity: number; qty_base: number }>;
  credit_notes?: Array<{ id: string; credit_note_number: string; total_ttc: number }>;
  created_at: string;
}
