import { round3 } from '../utils/money.js';
import { expectedTejOperationRate, isTejOperationCode } from '../../shared/tejOperations.js';

export interface TejShopProfile {
  shop_name: string;
  shop_address: string;
  shop_phone: string;
  tax_id: string;
  taxpayer_category: string;
  email?: string;
}

export interface TejCertificate {
  id: string;
  certificate_number: string;
  direction: string;
  party_type: string;
  party_name: string;
  party_tax_id: string | null;
  party_address: string | null;
  party_email: string | null;
  invoice_reference: string | null;
  operation_date: string;
  gross_amount: number;
  rate_percent: number;
  withheld_amount: number;
  net_amount: number;
  tej_operation_code: string | null;
  beneficiary_id_type: string | null;
  beneficiary_category: string | null;
  beneficiary_resident: number;
  beneficiary_birth_date: string | null;
  beneficiary_country: string | null;
  beneficiary_activity: string | null;
  beneficiary_phone: string | null;
  fiscal_year: string | null;
  cnpc: number;
  p_charge: number;
  ht_amount: number | null;
  vat_rate: number | null;
  vat_amount: number | null;
  ttc_amount: number | null;
  tej_taxes_json: string | null;
  tej_action?: 'ADD' | 'MODIFY' | 'CANCEL' | null;
}

export class TejDeclarationError extends Error {
  status = 422;
  details: string[];

  constructor(message: string, details: string[]) {
    super(message);
    this.name = 'TejDeclarationError';
    this.details = details;
  }
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toMillimes(amount: unknown): number {
  return Math.round((Number(amount) || 0) * 1000);
}

function formatTejDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Platform examples use `1`, `1.5`, `19`, not `1.00`/`19.00`. */
function formatRate(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : '0';
}

function validDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

function validFiscalYear(value: string): boolean {
  return /^[2][0][0-9]{2}$/.test(value);
}

function parseTaxes(raw: string | null): Array<{ code: string; taux?: number; amount: number }> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(item => item && typeof item.code === 'string' && Number.isFinite(Number(item.amount)))
      .map(item => ({
        code: String(item.code).trim(),
        taux: item.taux === undefined || item.taux === null ? undefined : Number(item.taux),
        amount: round3(Number(item.amount))
      }));
  } catch {
    return [];
  }
}

/** Returns every missing/invalid field instead of failing on the first one. */
export function validateCertificateForTej(cert: TejCertificate): string[] {
  const errors: string[] = [];

  if (cert.direction !== 'ISSUED') {
    errors.push('Seuls les certificats émis (ISSUED — nous retenons sur le fournisseur) sont déclarés via TEJ.');
  }
  if (cert.party_type !== 'SUPPLIER') {
    errors.push('Le bénéficiaire d’un certificat émis doit être un fournisseur.');
  }
  if (!cert.party_name || !String(cert.party_name).trim()) {
    errors.push('Nom du bénéficiaire manquant.');
  }
  if (!cert.party_address || !String(cert.party_address).trim()) {
    errors.push('Adresse du bénéficiaire manquante.');
  }
  if (!cert.party_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(cert.party_email))) {
    errors.push('Email du bénéficiaire manquant ou invalide (obligatoire dans TEJ).');
  }
  if (!cert.beneficiary_phone || !String(cert.beneficiary_phone).trim()) {
    errors.push('Téléphone du bénéficiaire manquant (obligatoire dans TEJ).');
  }
  if (!cert.tej_operation_code || !isTejOperationCode(cert.tej_operation_code)) {
    errors.push('Code d’opération TEJ manquant ou inconnu.');
  }
  if (cert.beneficiary_category !== 'PP' && cert.beneficiary_category !== 'PM') {
    errors.push('Catégorie du bénéficiaire (PP/PM) manquante.');
  }
  if (cert.beneficiary_resident !== 0 && cert.beneficiary_resident !== 1) {
    errors.push('Résidence du bénéficiaire invalide.');
  }

  const idType = cert.beneficiary_id_type || 'MF';
  const identifier = String(cert.party_tax_id || '').trim();
  if (idType === 'MF') {
    if (!/^\d{7}[A-Z]$/.test(identifier)) {
      errors.push('Matricule fiscal du bénéficiaire invalide (7 chiffres + lettre majuscule).');
    }
  } else if (idType === 'CIN') {
    if (!/^\d{8}$/.test(identifier)) {
      errors.push('CIN du bénéficiaire invalide (8 chiffres).');
    }
    if (!cert.beneficiary_birth_date || !validDay(cert.beneficiary_birth_date)) {
      errors.push('Date de naissance requise pour un bénéficiaire CIN.');
    }
  } else if (idType === 'PASSPORT' || idType === 'RESIDENCE') {
    if (!identifier) errors.push('Identifiant du bénéficiaire manquant.');
    if (!cert.beneficiary_birth_date || !validDay(cert.beneficiary_birth_date)) {
      errors.push('Date de naissance requise pour ce type d’identifiant.');
    }
    if (!cert.beneficiary_country || !/^[A-Z]{2,3}$/.test(cert.beneficiary_country)) {
      errors.push('Pays du bénéficiaire requis (code ISO).');
    }
  } else if (idType === 'OTHER') {
    if (!identifier) errors.push('Identifiant fiscal du bénéficiaire manquant.');
    if (!cert.beneficiary_country || !/^[A-Z]{2,3}$/.test(cert.beneficiary_country)) {
      errors.push('Pays du bénéficiaire requis (code ISO).');
    }
  } else {
    errors.push('Type d’identifiant du bénéficiaire invalide.');
  }

  if (!validDay(String(cert.operation_date))) {
    errors.push('Date de paiement invalide.');
  }
  const fiscalYear = cert.fiscal_year || String(cert.operation_date).slice(0, 4);
  if (!validFiscalYear(fiscalYear)) {
    errors.push('Année de facturation invalide (AAAA).');
  }
  if (!Number.isFinite(Number(cert.rate_percent)) || Number(cert.rate_percent) < 0 || Number(cert.rate_percent) > 100) {
    errors.push('Taux de retenue invalide.');
  } else {
    const expectedRate = expectedTejOperationRate(cert.tej_operation_code);
    if (expectedRate !== null && Math.abs(Number(cert.rate_percent) - expectedRate) > 0.001) {
      errors.push(
        `Le taux ${cert.rate_percent}% ne correspond pas au code ${cert.tej_operation_code} (taux attendu : ${expectedRate}%).`
      );
    }
  }
  if (!Number.isFinite(Number(cert.ht_amount)) || Number(cert.ht_amount) < 0) {
    errors.push('Montant HT manquant ou invalide.');
  }
  if (!Number.isFinite(Number(cert.vat_amount)) || Number(cert.vat_amount) < 0) {
    errors.push('Montant TVA manquant ou invalide.');
  }
  if (!Number.isFinite(Number(cert.ttc_amount)) || Number(cert.ttc_amount) < 0) {
    errors.push('Montant TTC manquant ou invalide.');
  }
  if (
    Number.isFinite(Number(cert.ht_amount)) &&
    Number.isFinite(Number(cert.vat_amount)) &&
    Number.isFinite(Number(cert.ttc_amount)) &&
    Math.abs(Number(cert.ht_amount) + Number(cert.vat_amount) - Number(cert.ttc_amount)) > 0.001
  ) {
    errors.push('HT + TVA ne correspond pas au TTC (écart supérieur au millime).');
  }
  if (!Number.isFinite(Number(cert.withheld_amount)) || Number(cert.withheld_amount) < 0) {
    errors.push('Montant de retenue invalide.');
  }
  if (!Number.isFinite(Number(cert.net_amount)) || Number(cert.net_amount) < 0) {
    errors.push('Montant net servi invalide.');
  }
  if (cert.cnpc !== 0 && cert.cnpc !== 1) errors.push('Indicateur CNPC invalide.');
  if (cert.p_charge !== 0 && cert.p_charge !== 1) errors.push('Indicateur P_Charge invalide.');

  return errors;
}

function buildTaxpayer(cert: TejCertificate): string {
  const idType = cert.beneficiary_id_type || 'MF';
  const identifier = String(cert.party_tax_id || '').trim();
  const category = cert.beneficiary_category || 'PM';
  const birthDate = cert.beneficiary_birth_date ? formatTejDate(cert.beneficiary_birth_date) : '';
  const country = cert.beneficiary_country || 'TN';

  let idXml: string;
  if (idType === 'MF') {
    idXml = `<MatriculeFiscal>
          <TypeIdentifiant>1</TypeIdentifiant>
          <Identifiant>${escapeXml(identifier)}</Identifiant>
          <CategorieContribuable>${escapeXml(category)}</CategorieContribuable>
        </MatriculeFiscal>`;
  } else if (idType === 'CIN') {
    idXml = `<CIN>
          <TypeIdentifiant>2</TypeIdentifiant>
          <Identifiant>${escapeXml(identifier)}</Identifiant>
          <DateNaissance>${escapeXml(birthDate)}</DateNaissance>
          <CategorieContribuable>PP</CategorieContribuable>
        </CIN>`;
  } else if (idType === 'PASSPORT' || idType === 'RESIDENCE') {
    idXml = `<${idType === 'PASSPORT' ? 'Passeport' : 'CarteSejour'}>
          <TypeIdentifiant>${idType === 'PASSPORT' ? '3' : '4'}</TypeIdentifiant>
          <Identifiant>${escapeXml(identifier)}</Identifiant>
          <DateNaissance>${escapeXml(birthDate)}</DateNaissance>
          <Pays>${escapeXml(country)}</Pays>
          <CategorieContribuable>PP</CategorieContribuable>
        </${idType === 'PASSPORT' ? 'Passeport' : 'CarteSejour'}>`;
  } else {
    idXml = `<AutreIdentifiantFiscal>
          <TypeIdentifiant>5</TypeIdentifiant>
          <Identifiant>${escapeXml(identifier)}</Identifiant>
          <Pays>${escapeXml(country)}</Pays>
          <CategorieContribuable>${escapeXml(category)}</CategorieContribuable>
        </AutreIdentifiantFiscal>`;
  }

  return `    <Beneficiaire>
      <IdTaxpayer>
        ${idXml}
      </IdTaxpayer>
      <Resident>${cert.beneficiary_resident === 0 ? 0 : 1}</Resident>
      <NometprenonOuRaisonsociale>${escapeXml(cert.party_name)}</NometprenonOuRaisonsociale>
      <Adresse>${escapeXml(cert.party_address)}</Adresse>
${cert.beneficiary_activity ? `      <Activite>${escapeXml(cert.beneficiary_activity)}</Activite>\n` : ''}      <InfosContact>
        <AdresseMail>${escapeXml(cert.party_email)}</AdresseMail>
        <NumTel>${escapeXml(cert.beneficiary_phone)}</NumTel>
      </InfosContact>
    </Beneficiaire>`;
}

function buildOperation(cert: TejCertificate): string {
  const fiscalYear = cert.fiscal_year || String(cert.operation_date).slice(0, 4);
  const taxes = parseTaxes(cert.tej_taxes_json);
  const taxXml = taxes
    .map(tax => `        <TaxeAdditionnelle${tax.taux !== undefined ? ` Taux="${formatRate(tax.taux)}"` : ''} Code="${escapeXml(tax.code)}">${tax.amount.toFixed(3)}</TaxeAdditionnelle>`)
    .join('\n');

  return `      <Operation IdTypeOperation="${escapeXml(cert.tej_operation_code)}">
        <AnneeFacturation>${escapeXml(fiscalYear)}</AnneeFacturation>
        <CNPC>${cert.cnpc === 1 ? 1 : 0}</CNPC>
        <P_Charge>${cert.p_charge === 1 ? 1 : 0}</P_Charge>
        <MontantHT>${toMillimes(cert.ht_amount)}</MontantHT>
        <TauxRS>${formatRate(cert.rate_percent)}</TauxRS>
${cert.vat_rate !== null && cert.vat_rate !== undefined ? `        <TauxTVA>${formatRate(cert.vat_rate)}</TauxTVA>\n` : ''}${toMillimes(cert.vat_amount) > 0 ? `        <MontantTVA>${toMillimes(cert.vat_amount)}</MontantTVA>\n` : ''}        <MontantTTC>${toMillimes(cert.ttc_amount)}</MontantTTC>
        <MontantRS>${toMillimes(cert.withheld_amount)}</MontantRS>
${taxXml ? `${taxXml}\n` : ''}        <MontantNetServi>${toMillimes(cert.net_amount)}</MontantNetServi>
      </Operation>`;
}

function buildCertificate(cert: TejCertificate): string {
  return `    <Certificat>
${buildTaxpayer(cert)}
      <DatePayement>${formatTejDate(cert.operation_date)}</DatePayement>
      <Ref_certif_chez_declarant>${escapeXml(cert.certificate_number)}</Ref_certif_chez_declarant>
      <ListeOperations>
${buildOperation(cert)}
      </ListeOperations>
      <TotalPayement>
        <TotalMontantHT>${toMillimes(cert.ht_amount)}</TotalMontantHT>
        <TotalMontantTVA>${toMillimes(cert.vat_amount)}</TotalMontantTVA>
        <TotalMontantTTC>${toMillimes(cert.ttc_amount)}</TotalMontantTTC>
        <TotalMontantRS>${toMillimes(cert.withheld_amount)}</TotalMontantRS>
${parseTaxes(cert.tej_taxes_json).length > 0 ? `        <TotalTaxes>
${parseTaxes(cert.tej_taxes_json).map(tax => `          <TotalTaxeAdditionnelle Code="${escapeXml(tax.code)}" Montant="${tax.amount.toFixed(3)}"/>`).join('\n')}
        </TotalTaxes>
` : ''}        <TotalMontantNetServi>${toMillimes(cert.net_amount)}</TotalMontantNetServi>
      </TotalPayement>
    </Certificat>`;
}

export interface TejDeclarationBatch {
  add: TejCertificate[];
  modify: TejCertificate[];
  cancel: Array<{ certificate_number: string }>;
}

export interface TejBuildOptions {
  /** Match the platform example: <?xml ... standalone="yes"?> (default true). */
  standalone?: boolean;
  /** Keep the "BROUILLON" comment (default true; disable for a real filing). */
  includeDraftComment?: boolean;
}

/**
 * Builds one official TEJ declaration batch for a period.
 * All monetary values are integer millimes; dates are DD/MM/YYYY.
 *
 * The XSD allows AjouterCertificats, ModifierCertificats and
 * AnnulerCertificats in that order. Additions/modifications carry the full
 * certificate; cancellations only carry the declarant reference.
 */
export function buildTejDeclarationBatch(
  batch: TejDeclarationBatch,
  shop: TejShopProfile,
  year: number,
  month: number,
  acteDepot: 0 | 1 = 0,
  options: TejBuildOptions = {}
): string {
  if (!/^\d{7}[A-Z]$/.test(String(shop.tax_id || '').trim())) {
    throw new TejDeclarationError('Matricule fiscal du déclarant invalide.', [
      'Renseignez un matricule fiscal au format 7 chiffres + lettre majuscule dans les paramètres.'
    ]);
  }
  if (shop.taxpayer_category !== 'PM' && shop.taxpayer_category !== 'PP') {
    throw new TejDeclarationError('Catégorie du déclarant manquante.', [
      'Renseignez PM ou PP dans Paramètres → Fiscalité.'
    ]);
  }
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new TejDeclarationError('Période de déclaration invalide.', ['Année ou mois invalide.']);
  }
  if (acteDepot !== 0 && acteDepot !== 1) {
    throw new TejDeclarationError('Acte de dépôt invalide.', ['ActeDepot doit être 0 (initiale) ou 1 (rectificative).']);
  }

  const toAdd = batch.add || [];
  const toModify = batch.modify || [];
  const toCancel = batch.cancel || [];
  if (toAdd.length + toModify.length + toCancel.length === 0) {
    throw new TejDeclarationError('Aucun certificat à déclarer.', [
      'La période ne contient aucun certificat en attente.'
    ]);
  }

  const fullCertificates = [...toAdd, ...toModify];
  const errors = fullCertificates.flatMap(cert =>
    validateCertificateForTej(cert).map(error => `${cert.certificate_number}: ${error}`)
  );
  const seen = new Set<string>();
  for (const ref of [...fullCertificates, ...toCancel]) {
    const number = String(ref.certificate_number || '').trim();
    if (!number) {
      errors.push('Référence de certificat manquante.');
      continue;
    }
    if (seen.has(number)) {
      errors.push(`${number}: certificat présent plusieurs fois dans la déclaration.`);
    }
    seen.add(number);
  }
  if (errors.length > 0) {
    throw new TejDeclarationError('Certificats incomplets pour TEJ.', errors);
  }

  const sections: string[] = [];
  if (toAdd.length > 0) {
    sections.push(`  <AjouterCertificats>
${toAdd
  .slice()
  .sort((a, b) => String(a.certificate_number).localeCompare(String(b.certificate_number)))
  .map(buildCertificate)
  .join('\n')}
  </AjouterCertificats>`);
  }
  if (toModify.length > 0) {
    sections.push(`  <ModifierCertificats>
${toModify
  .slice()
  .sort((a, b) => String(a.certificate_number).localeCompare(String(b.certificate_number)))
  .map(buildCertificate)
  .join('\n')}
  </ModifierCertificats>`);
  }
  if (toCancel.length > 0) {
    sections.push(`  <AnnulerCertificats>
${toCancel
  .slice()
  .sort((a, b) => String(a.certificate_number).localeCompare(String(b.certificate_number)))
  .map(cert => `    <Certificat>
      <Ref_certif_chez_declarant>${escapeXml(cert.certificate_number)}</Ref_certif_chez_declarant>
    </Certificat>`)
  .join('\n')}
  </AnnulerCertificats>`);
  }

  return `${options.standalone === false
    ? '<?xml version="1.0" encoding="UTF-8"?>'
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'}
${options.includeDraftComment === false ? '' : '<!-- BROUILLON — généré par Al Jazira ERP ; à valider avant dépôt TEJ. -->\n'}<DeclarationsRS VersionSchema="1.0">
  <Declarant>
    <TypeIdentifiant>1</TypeIdentifiant>
    <Identifiant>${escapeXml(String(shop.tax_id).trim())}</Identifiant>
    <CategorieContribuable>${escapeXml(shop.taxpayer_category)}</CategorieContribuable>
  </Declarant>
  <ReferenceDeclaration>
    <ActeDepot>${acteDepot}</ActeDepot>
    <AnneeDepot>${year}</AnneeDepot>
    <MoisDepot>${String(month).padStart(2, '0')}</MoisDepot>
  </ReferenceDeclaration>
${sections.join('\n')}
</DeclarationsRS>`;
}

/** Convenience wrapper for a declaration that only adds certificates. */
export function buildTejDeclaration(
  certificates: TejCertificate[],
  shop: TejShopProfile,
  year: number,
  month: number,
  acteDepot: 0 | 1 = 0,
  options: TejBuildOptions = {}
): string {
  return buildTejDeclarationBatch(
    { add: certificates, modify: [], cancel: [] },
    shop,
    year,
    month,
    acteDepot,
    options
  );
}
