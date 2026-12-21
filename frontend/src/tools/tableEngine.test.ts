import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { tableDataToCsvBlob, tableDataToXlsxBlob } from './index';
import type { TableData } from '../types/tools';

describe('tableEngine', () => {
  const sampleTable: TableData = {
    title: 'Rekap Belanja Kantor',
    headers: ['Item', 'Jumlah', 'Harga Satuan'],
    rows: [
      ['Kertas A4, 80gsm', '5', '52000'],
      ['Tinta Hitam & Warna', '2', '95000']
    ],
    notes: 'Total transaksi bulan Desember'
  };

  it('builds a UTF-8 BOM RFC 4180 CSV blob', async () => {
    const csvBlob = tableDataToCsvBlob(sampleTable);
    const bytes = new Uint8Array(await csvBlob.arrayBuffer());
    // UTF-8 BOM: EF BB BF
    expect(bytes[0]).toBe(0xef);
    expect(bytes[1]).toBe(0xbb);
    expect(bytes[2]).toBe(0xbf);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('Item,Jumlah,Harga Satuan');
    expect(text).toContain('"Kertas A4, 80gsm",5,52000');
  });

  it('builds a valid OpenXML .xlsx spreadsheet with bold headers and numeric cells', async () => {
    const xlsxBlob = await tableDataToXlsxBlob(sampleTable);
    const zip = await JSZip.loadAsync(await xlsxBlob.arrayBuffer());

    expect(zip.file('[Content_Types].xml')).not.toBeNull();
    expect(zip.file('xl/workbook.xml')).not.toBeNull();
    expect(zip.file('xl/styles.xml')).not.toBeNull();
    expect(zip.file('xl/worksheets/sheet1.xml')).not.toBeNull();

    const wbXml = await zip.file('xl/workbook.xml')!.async('string');
    expect(wbXml).toContain('Rekap Belanja Kantor');

    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheetXml).toContain('<c r="A1" s="1" t="inlineStr">');
    expect(sheetXml).toContain('Kertas A4, 80gsm');
    expect(sheetXml).toContain('Tinta Hitam &amp; Warna');
    expect(sheetXml).toContain('<v>52000</v>');
  });
});
