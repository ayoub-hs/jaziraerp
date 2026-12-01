/**
 * Small RFC-4180-style CSV parser for import files. It handles quoted fields,
 * escaped quotes, CRLF and a UTF-8 BOM. It throws on an unclosed quote so a
 * malformed upload cannot be partially interpreted.
 */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < source.length; index++) {
    const char = source[index];

    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char === '\r') {
      // Ignore CR; the following LF terminates the row.
    } else {
      cell += char;
    }
  }

  if (quoted) {
    throw new Error('CSV invalide : guillemet non fermé.');
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export function parseCsvRecords(text: string): Array<Record<string, string>> {
  const rows = parseCsv(text);
  const nonEmpty = rows.filter(row => row.some(cell => String(cell).trim() !== ''));
  if (nonEmpty.length === 0) return [];
  const header = nonEmpty[0].map(cell => String(cell).trim());
  if (new Set(header).size !== header.length) {
    throw new Error('CSV invalide : en-têtes en double.');
  }
  return nonEmpty.slice(1).map(row => {
    const record: Record<string, string> = {};
    for (let index = 0; index < header.length; index++) {
      record[header[index]] = String(row[index] ?? '').trim();
    }
    return record;
  });
}
