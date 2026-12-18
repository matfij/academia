import pako from 'pako';
import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import {
  annotateContentStreamWithUnicode,
  extractFontMapsFromResources,
  type ToUnicodeMap,
} from './toUnicode';
import { buildLogicalTree, buildPhysicalTree } from './treeBuilder';
import type {
  BinaryStreamEntry,
  ObjectLocation,
  PageSourceMapping,
  ParsedPdfDocument,
} from './types';

const BINARY_SUBTYPES = new Set([
  '/Image',
  '/Type1C',
  '/CIDFontType0C',
  '/OpenType',
]);

const BINARY_FILTERS = new Set([
  '/DCTDecode',
  '/JPXDecode',
  '/JBIG2Decode',
  '/CCITTFaxDecode',
  '/LZWDecode',
  '/RunLengthDecode',
]);

export function makeObjKey(ref: PDFRef): string {
  return `${ref.objectNumber} ${ref.generationNumber}`;
}

function detectPdfVersion(bytes: Uint8Array): string {
  const headLen = Math.min(bytes.length, 32);
  let head = '';
  for (let i = 0; i < headLen; i++) {
    head += String.fromCharCode(bytes[i]);
  }
  const match = head.match(/%PDF-(\d+\.\d+)/);
  return match ? match[1] : '1.7';
}

function getFilterNames(dict: PDFDict): string[] {
  const filterObj = dict.get(PDFName.of('Filter'));
  if (!filterObj) return [];
  if (filterObj instanceof PDFName) {
    return [filterObj.asString()];
  }
  if (filterObj instanceof PDFArray) {
    const names: string[] = [];
    for (let i = 0; i < filterObj.size(); i++) {
      const item = filterObj.get(i);
      if (item instanceof PDFName) {
        names.push(item.asString());
      }
    }
    return names;
  }
  return [];
}

function isLikelyBinaryDict(dict: PDFDict, filters: string[]): boolean {
  const subtype = dict.get(PDFName.of('Subtype'));
  if (subtype instanceof PDFName && BINARY_SUBTYPES.has(subtype.asString())) {
    return true;
  }
  // TrueType / Type1 embedded font streams usually carry /Length1
  if (dict.has(PDFName.of('Length1')) || dict.has(PDFName.of('Length2'))) {
    return true;
  }
  // Any non-FlateDecode filter is treated as binary
  for (const f of filters) {
    if (BINARY_FILTERS.has(f) || f !== '/FlateDecode') {
      return true;
    }
  }
  // Predictors / DecodeParms (e.g. PNG predictors on image/xref streams)
  if (dict.has(PDFName.of('DecodeParms'))) {
    return true;
  }
  return false;
}

function isMostlyPrintableText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  let printable = 0;
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) {
      printable++;
    } else if (b === 0) {
      return false;
    }
  }
  return printable / sampleLen >= 0.92;
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return chunks.join('');
}

/**
 * Converts a PDF content stream's bytes into clean printable ASCII text by
 * escaping control / non-ASCII bytes (like 0x00 in 2-byte CID strings) inside
 * PDF literal strings `(...)` using standard 3-digit PDF octal escapes `\ddd`.
 * Outside literal strings, CRLF/CR line endings are normalized to LF.
 */
function contentStreamBytesToEditableText(bytes: Uint8Array): string {
  const out: string[] = [];
  let inString = false;
  let parenDepth = 0;
  let inComment = false;

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];

    if (inComment) {
      if (b === 10) {
        inComment = false;
        out.push('\n');
      } else if (b === 13) {
        inComment = false;
        if (i + 1 < bytes.length && bytes[i + 1] === 10) i++;
        out.push('\n');
      } else if (b >= 32 && b <= 126) {
        out.push(String.fromCharCode(b));
      }
      continue;
    }

    if (!inString) {
      if (b === 37) {
        // '%' starts a PDF comment
        inComment = true;
        out.push('%');
      } else if (b === 40) {
        // '(' starts a PDF literal string
        inString = true;
        parenDepth = 1;
        out.push('(');
      } else if (b === 13) {
        if (i + 1 < bytes.length && bytes[i + 1] === 10) i++;
        out.push('\n');
      } else {
        out.push(String.fromCharCode(b));
      }
    } else {
      // Inside a PDF literal string (...)
      if (b === 92 && i + 1 < bytes.length) {
        // Preserve existing backslash escape sequence
        const next = bytes[i + 1];
        if (next >= 32 && next <= 126) {
          out.push('\\', String.fromCharCode(next));
          i++;
          continue;
        }
        // Backslash followed by non-printable byte (e.g. escaped raw LF/CR)
        out.push('\\', '\\');
        continue;
      }

      if (b === 40) {
        parenDepth++;
        out.push('(');
      } else if (b === 41) {
        parenDepth--;
        out.push(')');
        if (parenDepth === 0) {
          inString = false;
        }
      } else if (b < 32 || b >= 127) {
        // Escape control/binary bytes (including 0x00, 0x0A, 0x0D) as 3-digit octal
        out.push('\\' + b.toString(8).padStart(3, '0'));
      } else {
        out.push(String.fromCharCode(b));
      }
    }
  }

  return out.join('');
}

interface StreamContextInfo {
  knownTextStreams: Set<string>;
  streamFontMaps: Map<string, Map<string, ToUnicodeMap>>;
  pageMappings: PageSourceMapping[];
}

/**
 * Walks the PDF's /Pages tree and /Resources to discover:
 * - Page /Contents streams, Form XObjects, /ToUnicode CMaps, and /Metadata streams
 *   (so they are NEVER hidden as opaque binary placeholders even if they contain NUL bytes in CID strings)
 * - Font /ToUnicode CMaps per content stream for annotating CID-encoded text.
 */
function collectStreamContext(context: PDFContext): StreamContextInfo {
  const knownTextStreams = new Set<string>();
  const streamFontMaps = new Map<string, Map<string, ToUnicodeMap>>();
  const pageMappings: PageSourceMapping[] = [];
  const visitedRefs = new Set<string>();

  const registerResources = (
    resourcesObj: unknown,
    inheritedFonts?: Map<string, ToUnicodeMap>
  ): Map<string, ToUnicodeMap> => {
    const merged = new Map<string, ToUnicodeMap>(inheritedFonts);
    const localFonts = extractFontMapsFromResources(context, resourcesObj);
    for (const [k, v] of localFonts) {
      merged.set(k, v);
    }

    const resources =
      resourcesObj instanceof PDFRef
        ? context.lookup(resourcesObj)
        : resourcesObj;
    if (!(resources instanceof PDFDict)) return merged;

    // Mark /ToUnicode CMap streams as text streams
    const fontDictObj = resources.get(PDFName.of('Font'));
    const fontDict =
      fontDictObj instanceof PDFRef
        ? context.lookup(fontDictObj)
        : fontDictObj;
    if (fontDict instanceof PDFDict) {
      for (const [, fontRefOrDict] of fontDict.entries()) {
        const fontObj =
          fontRefOrDict instanceof PDFRef
            ? context.lookup(fontRefOrDict)
            : fontRefOrDict;
        if (fontObj instanceof PDFDict) {
          const tu = fontObj.get(PDFName.of('ToUnicode'));
          if (tu instanceof PDFRef) {
            knownTextStreams.add(makeObjKey(tu));
          }
        }
      }
    }

    // Mark Form XObjects as text streams and recurse into their /Resources
    const xobjDictObj = resources.get(PDFName.of('XObject'));
    const xobjDict =
      xobjDictObj instanceof PDFRef
        ? context.lookup(xobjDictObj)
        : xobjDictObj;
    if (xobjDict instanceof PDFDict) {
      for (const [, xRef] of xobjDict.entries()) {
        if (!(xRef instanceof PDFRef)) continue;
        const xKey = makeObjKey(xRef);
        if (visitedRefs.has(`xobj:${xKey}`)) continue;
        visitedRefs.add(`xobj:${xKey}`);

        const xStream = context.lookup(xRef);
        if (xStream instanceof PDFStream) {
          const subtype = xStream.dict.get(PDFName.of('Subtype'));
          if (subtype instanceof PDFName && subtype.asString() === '/Form') {
            knownTextStreams.add(xKey);
            const formFonts = registerResources(
              xStream.dict.get(PDFName.of('Resources')),
              merged
            );
            if (formFonts.size > 0) {
              streamFontMaps.set(xKey, formFonts);
            }
          }
        }
      }
    }

    return merged;
  };

  const walkPageNode = (
    nodeRefOrObj: unknown,
    inheritedFonts: Map<string, ToUnicodeMap>
  ) => {
    let nodeObj = nodeRefOrObj;
    if (nodeRefOrObj instanceof PDFRef) {
      const key = makeObjKey(nodeRefOrObj);
      if (visitedRefs.has(`page:${key}`)) return;
      visitedRefs.add(`page:${key}`);
      nodeObj = context.lookup(nodeRefOrObj);
    }
    if (!(nodeObj instanceof PDFDict)) return;

    const mergedFonts = registerResources(
      nodeObj.get(PDFName.of('Resources')),
      inheritedFonts
    );

    const type = nodeObj.get(PDFName.of('Type'));
    if (type instanceof PDFName && type.asString() === '/Pages') {
      const kidsObj = nodeObj.get(PDFName.of('Kids'));
      const kids =
        kidsObj instanceof PDFRef ? context.lookup(kidsObj) : kidsObj;
      if (kids instanceof PDFArray) {
        for (const kid of kids.asArray()) {
          walkPageNode(kid, mergedFonts);
        }
      }
      return;
    }

    // Page node: register all /Contents streams
    const contentObjKeys: string[] = [];
    const contentsObj = nodeObj.get(PDFName.of('Contents'));
    if (contentsObj instanceof PDFRef) {
      const cKey = makeObjKey(contentsObj);
      knownTextStreams.add(cKey);
      contentObjKeys.push(cKey);
      if (mergedFonts.size > 0) {
        streamFontMaps.set(cKey, mergedFonts);
      }
    } else if (contentsObj instanceof PDFArray) {
      for (const item of contentsObj.asArray()) {
        if (item instanceof PDFRef) {
          const cKey = makeObjKey(item);
          knownTextStreams.add(cKey);
          contentObjKeys.push(cKey);
          if (mergedFonts.size > 0) {
            streamFontMaps.set(cKey, mergedFonts);
          }
        }
      }
    }

    if (nodeRefOrObj instanceof PDFRef) {
      pageMappings.push({
        pageNumber: pageMappings.length + 1,
        pageObjKey: makeObjKey(nodeRefOrObj),
        contentObjKeys,
      });
    }
  };

  const rootRef = context.trailerInfo.Root;
  const rootObj =
    rootRef instanceof PDFRef ? context.lookup(rootRef) : rootRef;
  if (rootObj instanceof PDFDict) {
    const pagesRef = rootObj.get(PDFName.of('Pages'));
    if (pagesRef) {
      walkPageNode(pagesRef, new Map());
    }
    const metadataRef = rootObj.get(PDFName.of('Metadata'));
    if (metadataRef instanceof PDFRef) {
      knownTextStreams.add(makeObjKey(metadataRef));
    }
  }

  return { knownTextStreams, streamFontMaps, pageMappings };
}

export function formatPdfObject(
  obj: PDFObject,
  indent = 0,
  options?: { omitKeys?: Set<string>; overrideLength?: number }
): string {
  const pad = '  '.repeat(indent);

  if (obj instanceof PDFRef) {
    return `${obj.objectNumber} ${obj.generationNumber} R`;
  }
  if (obj instanceof PDFName) {
    return obj.asString();
  }
  if (obj instanceof PDFNumber) {
    return obj.toString();
  }
  if (obj instanceof PDFBool) {
    return obj.toString();
  }
  if (obj === PDFNull) {
    return 'null';
  }
  if (obj instanceof PDFString) {
    return obj.toString();
  }
  if (obj instanceof PDFHexString) {
    const raw = obj.toString();
    // Annotate UTF-16BE metadata strings (e.g. /Title <FEFF...>) with readable comment
    if (raw.startsWith('<FEFF') || raw.startsWith('<feff')) {
      try {
        const decoded = obj.decodeText().replace(/[\r\n]+/g, ' ').trim();
        if (decoded) {
          return `${raw} % [text: ${decoded}]`;
        }
      } catch {
        // Ignore decode errors
      }
    }
    return raw;
  }
  if (obj instanceof PDFArray) {
    const items = obj.asArray();
    if (items.length === 0) return '[]';
    const hasNestedContainer = items.some(
      (item) => item instanceof PDFDict || item instanceof PDFArray
    );
    if (!hasNestedContainer && items.length <= 8) {
      return `[${items.map((item) => formatPdfObject(item, 0)).join(' ')}]`;
    }
    const innerPad = '  '.repeat(indent + 1);
    const lines = items.map(
      (item) => `${innerPad}${formatPdfObject(item, indent + 1)}`
    );
    return `[\n${lines.join('\n')}\n${pad}]`;
  }
  if (obj instanceof PDFDict) {
    const entries = obj.entries();
    const filtered: Array<[string, string]> = [];
    let hasLength = false;

    for (const [key, value] of entries) {
      const keyStr = key.asString();
      if (options?.omitKeys?.has(keyStr)) continue;
      if (keyStr === '/Length' && options?.overrideLength !== undefined) {
        filtered.push([keyStr, String(options.overrideLength)]);
        hasLength = true;
      } else {
        filtered.push([keyStr, formatPdfObject(value, indent + 1)]);
      }
    }
    if (options?.overrideLength !== undefined && !hasLength) {
      filtered.push(['/Length', String(options.overrideLength)]);
    }

    if (filtered.length === 0) return '<< >>';
    const innerPad = '  '.repeat(indent + 1);
    const lines = filtered.map(([k, v]) => `${innerPad}${k} ${v}`);
    return `<<\n${lines.join('\n')}\n${pad}>>`;
  }

  return obj.toString();
}

function shouldSkipStructuralObject(obj: PDFObject): boolean {
  if (obj instanceof PDFStream) {
    const typeObj = obj.dict.get(PDFName.of('Type'));
    if (typeObj instanceof PDFName) {
      const name = typeObj.asString();
      if (name === '/ObjStm' || name === '/XRef') {
        return true;
      }
    }
  }
  return false;
}

export function scanObjectLocations(sourceText: string): Map<string, ObjectLocation> {
  const locations = new Map<string, ObjectLocation>();
  const lines = sourceText.split('\n');
  let current: ObjectLocation | null = null;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();

    if (!current) {
      const match = trimmed.match(/^(\d+)\s+(\d+)\s+obj\b/);
      if (match) {
        const objNum = Number(match[1]);
        const genNum = Number(match[2]);
        current = {
          objKey: `${objNum} ${genNum}`,
          objNum,
          genNum,
          startLine: lineNum,
          endLine: lineNum,
        };
      }
    } else if (trimmed === 'endobj' || trimmed.endsWith(' endobj')) {
      current.endLine = lineNum;
      locations.set(current.objKey, current);
      current = null;
    }
  }

  if (current) {
    current.endLine = lines.length;
    locations.set(current.objKey, current);
  }

  return locations;
}

export async function parsePdfToSource(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedPdfDocument> {
  const warnings: string[] = [];
  const pdfVersion = detectPdfVersion(bytes);

  const pdfDoc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  if (pdfDoc.isEncrypted) {
    warnings.push(
      'This PDF is encrypted. Some streams or strings may appear garbled or unreadable.'
    );
  }

  const context = pdfDoc.context;
  const { knownTextStreams, streamFontMaps, pageMappings } =
    collectStreamContext(context);

  const allObjects = context
    .enumerateIndirectObjects()
    .filter(([, obj]) => !shouldSkipStructuralObject(obj))
    .sort(([refA], [refB]) => refA.objectNumber - refB.objectNumber);

  const binaryStreams = new Map<string, BinaryStreamEntry>();
  const blocks: string[] = [];

  blocks.push(`%PDF-${pdfVersion}`);
  blocks.push(
    '% Editable PDF Source - FlateDecode text/content streams are decompressed; binary streams use placeholders.'
  );
  blocks.push(
    '% xref table and stream /Length values are recalculated automatically when you export.'
  );
  blocks.push('');

  for (const [ref, obj] of allObjects) {
    const objKey = makeObjKey(ref);

    if (obj instanceof PDFStream) {
      const rawBytes =
        obj instanceof PDFRawStream ? obj.contents : obj.getContents();
      const filters = getFilterNames(obj.dict);
      const isFlate =
        filters.length === 1 && filters[0] === '/FlateDecode';
      const isUncompressed = filters.length === 0;

      const subtype = obj.dict.get(PDFName.of('Subtype'));
      const type = obj.dict.get(PDFName.of('Type'));
      const isKnownContentOrText =
        knownTextStreams.has(objKey) ||
        (subtype instanceof PDFName &&
          (subtype.asString() === '/Form' || subtype.asString() === '/XML')) ||
        (type instanceof PDFName && type.asString() === '/Metadata');

      let decompressedText: string | null = null;
      let decompressedLen = 0;

      if (isKnownContentOrText && (isFlate || isUncompressed)) {
        try {
          const decodedBytes = isFlate ? pako.inflate(rawBytes) : rawBytes;
          let editable = contentStreamBytesToEditableText(decodedBytes);
          const fontMaps = streamFontMaps.get(objKey);
          if (fontMaps) {
            editable = annotateContentStreamWithUnicode(editable, fontMaps);
          }
          decompressedText = editable;
          decompressedLen = editable.length;
        } catch {
          // Fall back to binary placeholder if inflate fails
        }
      } else if (!isLikelyBinaryDict(obj.dict, filters)) {
        if (isFlate) {
          try {
            const inflated = pako.inflate(rawBytes);
            if (isMostlyPrintableText(inflated)) {
              decompressedText = bytesToLatin1(inflated).replace(/\r\n/g, '\n');
              decompressedLen = decompressedText.length;
            }
          } catch {
            // Fall back to binary placeholder if inflate fails
          }
        } else if (isUncompressed && isMostlyPrintableText(rawBytes)) {
          decompressedText = bytesToLatin1(rawBytes).replace(/\r\n/g, '\n');
          decompressedLen = decompressedText.length;
        }
      }

      if (decompressedText !== null) {
        const omitKeys = isFlate ? new Set(['/Filter']) : undefined;
        const dictStr = formatPdfObject(obj.dict, 0, {
          omitKeys,
          overrideLength: decompressedLen,
        });
        blocks.push(
          `${ref.objectNumber} ${ref.generationNumber} obj\n${dictStr}\nstream\n${decompressedText}\nendstream\nendobj\n`
        );
      } else {
        const id = `${ref.objectNumber}-${ref.generationNumber}`;
        const filterLabel = filters.length > 0 ? filters.join(', ') : 'raw';
        binaryStreams.set(id, {
          id,
          objKey,
          bytes: rawBytes.slice(),
          filter: filterLabel,
          byteLength: rawBytes.length,
        });
        const dictStr = formatPdfObject(obj.dict, 0, {
          overrideLength: rawBytes.length,
        });
        blocks.push(
          `${ref.objectNumber} ${ref.generationNumber} obj\n${dictStr}\nstream\n<<BINARY_STREAM:${id}|${rawBytes.length} bytes|${filterLabel}>>\nendstream\nendobj\n`
        );
      }
    } else {
      const formatted = formatPdfObject(obj, 0);
      blocks.push(
        `${ref.objectNumber} ${ref.generationNumber} obj\n${formatted}\nendobj\n`
      );
    }
  }

  // Build trailer section
  const trailerEntries: string[] = [];
  const { Root, Info, ID } = context.trailerInfo;
  if (Root) {
    trailerEntries.push(`  /Root ${formatPdfObject(Root, 1)}`);
  }
  if (Info) {
    trailerEntries.push(`  /Info ${formatPdfObject(Info, 1)}`);
  }
  if (ID) {
    trailerEntries.push(`  /ID ${formatPdfObject(ID, 1)}`);
  }

  blocks.push(
    `trailer\n<<\n${trailerEntries.join('\n')}\n>>\n%%EOF\n`
  );

  const sourceText = blocks.join('\n');
  const objectLocations = scanObjectLocations(sourceText);
  const logicalTree = buildLogicalTree(context);
  const physicalTree = buildPhysicalTree(allObjects, binaryStreams);

  return {
    fileName,
    pdfVersion,
    sourceText,
    objectCount: allObjects.length,
    objectLocations,
    binaryStreams,
    pageMappings,
    logicalTree,
    physicalTree,
    warnings,
  };
}
