import { csvCell, toCsv } from './passenger-list-csv';

describe('passenger list CSV (FLT-29)', () => {
  it('leaves a plain cell as it is', () => {
    expect(csvCell('Layla Hassan')).toBe('Layla Hassan');
    expect(csvCell('12C')).toBe('12C');
    expect(csvCell('')).toBe('');
  });

  it('quotes a cell with a comma, a quote or a line break, doubling its quotes (RFC 4180)', () => {
    expect(csvCell('Hassan, Layla')).toBe('"Hassan, Layla"');
    expect(csvCell('Omar "Jr" Hassan')).toBe('"Omar ""Jr"" Hassan"');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
  });

  it.each(['=HYPERLINK("x")', '+1', '-2+3', '@SUM(A1)', '\tx', '\rx'])(
    'never lets a spreadsheet run %j as a formula (CSV injection)',
    (value) => {
      const cell = csvCell(value);
      // Unquoted, the cell starts with the apostrophe; quoted, right after the opening quote.
      expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('writes a BOM, the header, then one CRLF-ended line per row', () => {
    expect(
      toCsv(
        ['Name', 'Seat'],
        [
          ['Layla', '1A'],
          ['Omar, Jr', ''],
        ],
      ),
    ).toBe('﻿Name,Seat\r\nLayla,1A\r\n"Omar, Jr",\r\n');
  });

  it('keeps non-Latin names as they are', () => {
    expect(toCsv(['Name'], [['ليلى حسن']])).toBe('﻿Name\r\nليلى حسن\r\n');
  });
});
