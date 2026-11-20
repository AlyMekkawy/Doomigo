// FLT-29: "export the passenger list as CSV". RFC 4180: comma-separated, CRLF line ends, a cell
// with a comma, quote or line break is quoted and its quotes doubled. Starts with a UTF-8 BOM so
// spreadsheet apps read non-Latin names (Arabic, accents) correctly.

// Names are typed by travelers, so a cell a spreadsheet would run as a formula (=, +, -, @, or a
// leading tab or carriage return) is prefixed with an apostrophe and shown as plain text
// (OWASP "CSV injection").
const FORMULA_START = /^[=+\-@\t\r]/;

export const csvCell = (value: string): string => {
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (header: string[], rows: string[][]): string =>
  `﻿${[header, ...rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n')}\r\n`;
