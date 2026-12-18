import pako from 'pako';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { exportSourceToPdf } from '../exporter';
import { createSamplePdf } from '../samplePdf';
import { parsePdfToSource, scanObjectLocations } from '../serializer';

describe('PDF Source Editor Engine', () => {
  it('parses a sample PDF, decompresses content streams, and builds logical & physical trees', async () => {
    const bytes = await createSamplePdf();
    const parsed = await parsePdfToSource(bytes, 'sample.pdf');

    expect(parsed.pdfVersion).toMatch(/^\d+\.\d+$/);
    expect(parsed.objectCount).toBeGreaterThan(4);
    expect(parsed.sourceText).toContain('%PDF-');
    expect(parsed.sourceText).toContain('Hello from Page 1!');
    expect(parsed.sourceText).toContain('trailer');

    // Logical tree should include Catalog and Document Info
    expect(parsed.logicalTree.length).toBeGreaterThanOrEqual(2);
    expect(parsed.logicalTree[0].label).toBe('Catalog (/Root)');
    expect(parsed.logicalTree[0].objKey).toBeTruthy();

    // Physical tree should list all indirect objects
    expect(parsed.physicalTree.length).toBe(parsed.objectCount);
    for (const node of parsed.physicalTree) {
      expect(node.objKey).toBeTruthy();
      expect(parsed.objectLocations.has(node.objKey!)).toBe(true);
    }

    // Page mappings for Preview -> Code jump should cover both pages
    expect(parsed.pageMappings).toHaveLength(2);
    expect(parsed.pageMappings[0].pageNumber).toBe(1);
    expect(parsed.pageMappings[0].contentObjKeys.length).toBeGreaterThanOrEqual(1);
    expect(parsed.pageMappings[1].pageNumber).toBe(2);
  });

  it('exports edited source with rebuilt xref & stream lengths into a valid PDF', async () => {
    const bytes = await createSamplePdf();
    const parsed = await parsePdfToSource(bytes, 'sample.pdf');

    // Edit text in the decompressed content stream (changing its byte length!)
    const originalText = 'Hello from Page 1!';
    const replacementText = 'Edited in PDF Source Editor - much longer text string!';
    expect(parsed.sourceText).toContain(originalText);

    const editedSource = parsed.sourceText.replace(originalText, replacementText);
    const exported = exportSourceToPdf(editedSource, parsed.binaryStreams);

    expect(exported.warnings).toHaveLength(0);
    expect(exported.objectCount).toBe(parsed.objectCount);

    // Verify pdf-lib can reload the exported PDF cleanly
    const reloadedDoc = await PDFDocument.load(exported.bytes);
    expect(reloadedDoc.getPageCount()).toBe(2);

    // Re-parse our exported PDF and confirm the edited text survived round-trip
    const reparsed = await parsePdfToSource(exported.bytes, 'edited.pdf');
    expect(reparsed.sourceText).toContain(replacementText);
    expect(reparsed.sourceText).not.toContain(originalText);
  });

  it('preserves binary streams losslessly via placeholders during round-trip export', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);

    // Create a synthetic binary image stream with non-ASCII bytes including NULs
    const fakeBinary = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const imgDict = doc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      Filter: 'DCTDecode',
      Length: fakeBinary.length,
    });
    const imgStream = PDFRawStream.of(imgDict, fakeBinary);
    const imgRef = doc.context.register(imgStream);

    const bytes = await doc.save({ useObjectStreams: false });
    const parsed = await parsePdfToSource(bytes, 'binary.pdf');

    // Should have captured the binary stream as a placeholder
    expect(parsed.binaryStreams.size).toBe(1);
    expect(parsed.sourceText).toContain('<<BINARY_STREAM:');

    // Export and verify exact binary bytes are restored
    const exported = exportSourceToPdf(parsed.sourceText, parsed.binaryStreams);
    const reloaded = await PDFDocument.load(exported.bytes);

    const reloadedStream = reloaded.context.lookup(imgRef);
    expect(reloadedStream).toBeInstanceOf(PDFRawStream);
    const raw = reloadedStream as PDFRawStream;
    expect(raw.dict.get(PDFName.of('Subtype'))?.toString()).toBe('/Image');
    expect(Array.from(raw.contents)).toEqual(Array.from(fakeBinary));
  });

  it('scans live object line numbers accurately after edits', () => {
    const sample = [
      '%PDF-1.7',
      '',
      '1 0 obj',
      '<< /Type /Catalog >>',
      'endobj',
      '',
      '2 0 obj',
      '<< /Type /Pages >>',
      'endobj',
    ].join('\n');

    const locs = scanObjectLocations(sample);
    expect(locs.get('1 0')).toEqual({
      objKey: '1 0',
      objNum: 1,
      genNum: 0,
      startLine: 3,
      endLine: 5,
    });
    expect(locs.get('2 0')).toEqual({
      objKey: '2 0',
      objNum: 2,
      genNum: 0,
      startLine: 7,
      endLine: 9,
    });
  });

  it('decompresses CIDFont content streams with NUL bytes and annotates Unicode text via ToUnicode CMap', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);

    // Build a /ToUnicode CMap mapping 2-byte CIDs to "Super☆Affection" and SMuFL note glyph U+E0A4 ()
    const cmapSource = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange',
      '<0000> <FFFF>',
      'endcodespacerange',
      '6 beginbfchar',
      '<0001> <0053>', // S
      '<0002> <0075>', // u
      '<0003> <0070>', // p
      '<0004> <0065>', // e
      '<0005> <0072>', // r
      '<0006> <2606>', // ☆
      'endbfchar',
      '1 beginbfrange',
      '<0010> <0010> <E0A4>', // SMuFL noteheadBlack ()
      'endbfrange',
      'endcmap',
      'end',
    ].join('\n');

    const cmapCompressed = pako.deflate(new TextEncoder().encode(cmapSource));
    const cmapStream = PDFRawStream.of(
      doc.context.obj({
        Filter: PDFName.of('FlateDecode'),
        Length: cmapCompressed.length,
      }),
      cmapCompressed
    );
    const cmapRef = doc.context.register(cmapStream);

    const fontDict = doc.context.obj({
      Type: PDFName.of('Font'),
      Subtype: PDFName.of('Type0'),
      BaseFont: PDFName.of('CIDFont+F1'),
      Encoding: PDFName.of('Identity-H'),
      ToUnicode: cmapRef,
    });
    const fontRef = doc.context.register(fontDict);
    page.node.setFontDictionary(PDFName.of('F1'), fontRef);

    // Content stream containing raw 0x00 NUL bytes inside a PDF literal string (...) Tj (like TCPDF/MuseScore!)
    // plus a hex string <0010> Tj for a musical note
    const rawContentBytes = new Uint8Array([
      ...Array.from('BT\n/F1 24 Tf\n100 720 Td\n(').map((c) => c.charCodeAt(0)),
      0x00, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x04, 0x00, 0x05, 0x00, 0x06,
      ...Array.from(') Tj\n<0010> Tj\nET\n').map((c) => c.charCodeAt(0)),
    ]);
    const contentCompressed = pako.deflate(rawContentBytes);
    const contentStream = PDFRawStream.of(
      doc.context.obj({
        Filter: PDFName.of('FlateDecode'),
        Length: contentCompressed.length,
      }),
      contentCompressed
    );
    page.node.set(PDFName.of('Contents'), doc.context.register(contentStream));

    const bytes = await doc.save({ useObjectStreams: false });
    const parsed = await parsePdfToSource(bytes, 'sheet-music.pdf');

    // Content stream MUST NOT be hidden as a binary stream
    expect(parsed.binaryStreams.size).toBe(0);
    expect(parsed.sourceText).not.toContain('<<BINARY_STREAM:');
    // NUL bytes inside literal string must be escaped as \000 (no raw NULs in editor text)
    expect(parsed.sourceText).not.toContain('\x00');
    expect(parsed.sourceText).toContain('(\\000\\001\\000\\002\\000\\003\\000\\004\\000\\005\\000\\006) Tj');
    // Decoded Unicode title & note glyph must be visible and searchable!
    expect(parsed.sourceText).toContain('% [text: Super☆]');
    expect(parsed.sourceText).toContain('% [text: \uE0A4]');

    // Exporting must still produce a 100% valid PDF
    const exported = exportSourceToPdf(parsed.sourceText, parsed.binaryStreams);
    const reloaded = await PDFDocument.load(exported.bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });
});
