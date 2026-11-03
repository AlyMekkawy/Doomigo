import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

export interface CsvRow {
  row: number;
  values: Record<string, string>;
}

export interface CsvTable {
  file: string;
  headers: string[];
  rows: CsvRow[];
}

// RFC 4180: quoted fields may contain commas, quotes ("") and line breaks.
export const parseCsv = (text: string): string[][] => {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') {
        i++;
      }
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (inQuotes) {
    throw new Error('unterminated quoted field');
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
};

// Reads a UTF-8 CSV, strips the BOM, trims every value and skips blank lines.
export const readCsv = (file: string): CsvTable => {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  const records = parseCsv(text).filter((record) =>
    record.some((value) => value.trim() !== ''),
  );
  if (records.length === 0) {
    throw new Error(`${file}: file is empty`);
  }

  const headers = records[0].map((header) => header.trim());
  const rows = records.slice(1).map((record, index) => {
    if (record.length !== headers.length) {
      throw new Error(
        `${file}: data row ${index + 1} has ${record.length} values, expected ${headers.length}`,
      );
    }
    const values: Record<string, string> = {};
    headers.forEach((header, column) => {
      values[header] = record[column].trim();
    });
    return { row: index + 1, values };
  });

  return { file: basename(file), headers, rows };
};
