import QRCode from 'qrcode';
import type { EventReport } from './reports.js';
import { notoPath } from './fonts.js';

function document(): Promise<{ doc: PDFKit.PDFDocument; done: Promise<Buffer> }> {
  return import('pdfkit').then((mod) => {
    const PDFDocument = mod.default;
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    doc.font(notoPath());
    return { doc, done };
  });
}

export async function renderReportPdf(report: EventReport): Promise<Buffer> {
  const { doc, done } = await document();
  doc.fontSize(18).text(report.venue || 'Hrvatko Jukebox');
  doc.moveDown(0.4);
  doc.fontSize(14).text(report.event.name || 'Event');
  doc.fontSize(11).text(`${report.event.mode}  ${report.event.id}`);
  doc.moveDown();
  doc.text(`Charges ${report.invariant.charges}`);
  doc.text(`Payments ${report.invariant.payments}`);
  doc.text(`Owed ${report.invariant.owed}`);
  doc.text(`Written off ${report.money.writtenOff}`);
  doc.moveDown();
  doc.fontSize(12).text('People');
  for (const person of report.people) {
    doc.fontSize(10).text(`${person.nickname}  charges ${person.charges}  paid ${person.payments}  balance ${person.balance}`);
  }
  doc.moveDown();
  doc.fontSize(12).text('Tables');
  for (const table of report.tables) {
    doc.fontSize(10).text(`${table.label}  ${table.balance}`);
  }
  doc.moveDown(2);
  doc.fontSize(9).text('Not a fiscal document — Ovo nije fiskalni dokument');
  doc.end();
  return done;
}

export async function renderTableQrPdf(
  tables: { label: string; url: string }[],
  venue: string,
): Promise<Buffer> {
  const { doc, done } = await document();
  doc.fontSize(16).text(venue || 'Hrvatko Jukebox');
  doc.fontSize(9).text('Not a fiscal document — Ovo nije fiskalni dokument');
  doc.moveDown();
  for (const table of tables) {
    const png = await QRCode.toBuffer(table.url, { margin: 1, width: 180 });
    doc.fontSize(14).text(table.label);
    doc.image(png, { width: 120 });
    doc.fontSize(8).text(table.url);
    doc.moveDown();
  }
  doc.end();
  return done;
}
