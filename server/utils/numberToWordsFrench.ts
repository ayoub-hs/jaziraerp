/**
 * Pure French number-to-words conversion for Tunisian Dinars (TND) with 3 decimals (Millimes).
 * Handles standard French accounting rules (invariable mille, pluralized cents/vingts when terminal).
 */

const UNITS = [
  '', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
  'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'
];

const TENS = [
  '', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'
];

function convertBelowThousand(n: number): string {
  if (n === 0) return '';
  if (n < 20) return UNITS[n];

  const hundred = Math.floor(n / 100);
  const remainder = n % 100;
  let result = '';

  if (hundred > 0) {
    if (hundred === 1) {
      result += 'cent';
    } else {
      result += UNITS[hundred] + ' cent';
      if (remainder === 0) {
        result += 's';
      }
    }
    if (remainder > 0) {
      result += ' ';
    }
  }

  if (remainder === 0) {
    return result;
  }

  if (remainder < 20) {
    result += UNITS[remainder];
    return result;
  }

  const tens = Math.floor(remainder / 10);
  const units = remainder % 10;

  if (tens === 7) {
    // 70-79: soixante-dix, soixante et onze, soixante-douze...
    if (units === 1) {
      result += 'soixante et onze';
    } else {
      result += 'soixante-' + UNITS[10 + units];
    }
  } else if (tens === 9) {
    // 90-99: quatre-vingt-dix, quatre-vingt-onze...
    result += 'quatre-vingt-' + UNITS[10 + units];
  } else if (tens === 8) {
    if (units === 0) {
      result += 'quatre-vingts';
    } else {
      result += 'quatre-vingt-' + UNITS[units];
    }
  } else {
    const tensWord = TENS[tens];
    if (units === 0) {
      result += tensWord;
    } else if (units === 1) {
      result += `${tensWord} et un`;
    } else {
      result += `${tensWord}-${UNITS[units]}`;
    }
  }

  return result;
}

export function integerToFrenchWords(n: number): string {
  if (n === 0) return 'zéro';
  if (n < 0) return 'moins ' + integerToFrenchWords(Math.abs(n));

  const parts: string[] = [];

  const billions = Math.floor(n / 1_000_000_000);
  let rem = n % 1_000_000_000;
  const millions = Math.floor(rem / 1_000_000);
  rem = rem % 1_000_000;
  const thousands = Math.floor(rem / 1_000);
  const units = rem % 1_000;

  if (billions > 0) {
    const bWord = billions === 1 ? 'un milliard' : `${integerToFrenchWords(billions)} milliards`;
    parts.push(bWord);
  }

  if (millions > 0) {
    const mWord = millions === 1 ? 'un million' : `${convertBelowThousand(millions)} millions`;
    parts.push(mWord);
  }

  if (thousands > 0) {
    if (thousands === 1) {
      parts.push('mille');
    } else {
      parts.push(`${convertBelowThousand(thousands)} mille`);
    }
  }

  if (units > 0) {
    parts.push(convertBelowThousand(units));
  }

  return parts.join(' ').trim();
}

export interface AmountToWordsOptions {
  capitalize?: boolean;
  checkFormatting?: boolean; // wraps in *** ... ***
}

/**
 * Converts a TND numeric amount (up to 3 decimal places) to French words.
 * E.g.:
 * 1450.000 -> "mille quatre cent cinquante dinars et zéro millime"
 * 25.750   -> "vingt-cinq dinars et sept cent cinquante millimes"
 * 1.000    -> "un dinar et zéro millime"
 * 0.500    -> "zéro dinar et cinq cents millimes"
 */
export function amountToFrenchWordsTND(amount: number, options: AmountToWordsOptions = {}): string {
  const safeAmount = Math.max(0, Math.round((Number(amount) || 0) * 1000) / 1000);
  const dinars = Math.floor(safeAmount);
  const millimes = Math.round((safeAmount - dinars) * 1000);

  const dinarWords = integerToFrenchWords(dinars);
  const dinarLabel = dinars <= 1 ? 'dinar' : 'dinars';

  let millimePart = '';
  if (millimes === 0) {
    millimePart = 'et zéro millime';
  } else if (millimes === 1) {
    millimePart = 'et un millime';
  } else {
    millimePart = `et ${integerToFrenchWords(millimes)} millimes`;
  }

  let text = `${dinarWords} ${dinarLabel} ${millimePart}`.trim();

  if (options.capitalize) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  if (options.checkFormatting) {
    if (!options.capitalize) {
      text = text.charAt(0).toUpperCase() + text.slice(1);
    }
    return `*** ${text} ***`;
  }

  return text;
}
