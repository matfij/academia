import pako from 'pako';
import { PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts } from 'pdf-lib';

function makeFlateContentStream(doc: PDFDocument, operators: string) {
  const rawBytes = new TextEncoder().encode(operators);
  const compressed = pako.deflate(rawBytes);
  const dict = doc.context.obj({
    Filter: PDFName.of('FlateDecode'),
    Length: compressed.length,
  });
  const stream = PDFRawStream.of(dict, compressed);
  return doc.context.register(stream);
}

export async function createSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();

  // Readable ASCII metadata in /Info
  const infoDict = doc.context.obj({
    Title: PDFString.of('Sample PDF for Source Editing'),
    Author: PDFString.of('PDF Source Editor'),
    Subject: PDFString.of('MVP Demonstration Document'),
  });
  doc.context.trailerInfo.Info = doc.context.register(infoDict);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  // Page 1 with FlateDecode-compressed readable content stream
  const page1 = doc.addPage([612, 792]);
  page1.node.setFontDictionary(PDFName.of('F1'), font.ref);
  page1.node.setFontDictionary(PDFName.of('F2'), boldFont.ref);

  const page1Ops = [
    'BT',
    '0.12 0.25 0.45 rg',
    '/F2 20 Tf',
    '50 720 Td',
    '(PDF Source Editor - Sample Document) Tj',
    'ET',
    'BT',
    '0.2 0.2 0.2 rg',
    '/F1 12 Tf',
    '50 685 Td',
    '(Try searching for "Hello" or editing this text directly in the source!) Tj',
    'ET',
    'BT',
    '0.1 0.45 0.25 rg',
    '/F1 12 Tf',
    '50 655 Td',
    '(Hello from Page 1! FlateDecode content streams are decompressed automatically.) Tj',
    'ET',
    'q',
    '0.93 0.96 1 rg',
    '0.25 0.45 0.8 RG',
    '1.5 w',
    '50 590 512 40 re',
    'B',
    'Q',
    'BT',
    '0.15 0.25 0.4 rg',
    '/F1 11 Tf',
    '65 606 Td',
    '(Exporting rebuilds xref offsets and stream /Length values automatically.) Tj',
    'ET',
  ].join('\n');

  page1.node.set(
    PDFName.of('Contents'),
    makeFlateContentStream(doc, page1Ops)
  );

  // Page 2
  const page2 = doc.addPage([612, 792]);
  page2.node.setFontDictionary(PDFName.of('F1'), font.ref);
  page2.node.setFontDictionary(PDFName.of('F2'), boldFont.ref);

  const page2Ops = [
    'BT',
    '0.12 0.25 0.45 rg',
    '/F2 18 Tf',
    '50 720 Td',
    '(Page 2 - Structure & Tree View) Tj',
    'ET',
    'BT',
    '0.2 0.2 0.2 rg',
    '/F1 12 Tf',
    '50 685 Td',
    '(Click any node in the Logical or Objects tree to jump to its raw PDF object.) Tj',
    'ET',
  ].join('\n');

  page2.node.set(
    PDFName.of('Contents'),
    makeFlateContentStream(doc, page2Ops)
  );

  return doc.save({ useObjectStreams: false });
}
