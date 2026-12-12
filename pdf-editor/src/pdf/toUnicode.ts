import pako from 'pako';
import {
  PDFContext,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib';

export interface ToUnicodeMap {
  /** Maps byte length (1 or 2) -> Map<codeInt, decodedUnicodeString> */
  byByteLen: Map<number, Map<number, string>>;
}

function hexToUtf16String(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length === 0) return '';
  const codeUnits: number[] = [];
  for (let i = 0; i + 3 < clean.length; i += 4) {
    codeUnits.push(parseInt(clean.slice(i, i + 4), 16));
  }
  if (codeUnits.length === 0 && clean.length >= 2) {
    codeUnits.push(parseInt(clean.slice(0, 2), 16));
  }
  return String.fromCharCode(...codeUnits);
}

/**
 * Parses a PDF /ToUnicode CMap stream (beginbfchar / beginbfrange) into a lookup map.
 */
export function parseToUnicodeCMap(cmapText: string): ToUnicodeMap {
  const byByteLen = new Map<number, Map<number, string>>();

  const setMapping = (codeHex: string, unicodeStr: string) => {
    const clean = codeHex.replace(/\s+/g, '');
    const byteLen = Math.max(1, Math.ceil(clean.length / 2));
    const code = parseInt(clean, 16);
    if (Number.isNaN(code)) return;
    let map = byByteLen.get(byteLen);
    if (!map) {
      map = new Map<number, string>();
      byByteLen.set(byteLen, map);
    }
    map.set(code, unicodeStr);
  };

  // Parse beginbfchar ... endbfchar sections
  const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let match: RegExpExecArray | null;
  while ((match = bfcharRegex.exec(cmapText)) !== null) {
    const block = match[1];
    const pairRegex = /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>/g;
    let pair: RegExpExecArray | null;
    while ((pair = pairRegex.exec(block)) !== null) {
      setMapping(pair[1], hexToUtf16String(pair[2]));
    }
  }

  // Parse beginbfrange ... endbfrange sections
  const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((match = bfrangeRegex.exec(cmapText)) !== null) {
    const block = match[1];
    const entryRegex =
      /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>\s*(?:<([0-9a-fA-F\s]+)>|\[([\s\S]*?)\])/g;
    let entry: RegExpExecArray | null;
    while ((entry = entryRegex.exec(block)) !== null) {
      const startHex = entry[1].replace(/\s+/g, '');
      const endHex = entry[2].replace(/\s+/g, '');
      const startCode = parseInt(startHex, 16);
      const endCode = parseInt(endHex, 16);
      const byteLen = Math.max(1, Math.ceil(startHex.length / 2));
      if (Number.isNaN(startCode) || Number.isNaN(endCode) || endCode < startCode) {
        continue;
      }
      // Guard against malformed gigantic ranges
      const maxSpan = Math.min(endCode - startCode, 4096);

      if (entry[3]) {
        const destHex = entry[3].replace(/\s+/g, '');
        let destVal = parseInt(destHex, 16);
        const padLen = Math.max(4, destHex.length);
        for (let offset = 0; offset <= maxSpan; offset++) {
          const codeHex = (startCode + offset).toString(16).padStart(byteLen * 2, '0');
          const curDestHex = (destVal + offset).toString(16).padStart(padLen, '0');
          setMapping(codeHex, hexToUtf16String(curDestHex));
        }
      } else if (entry[4]) {
        const arrItems = [...entry[4].matchAll(/<([0-9a-fA-F\s]+)>/g)];
        for (let offset = 0; offset <= maxSpan && offset < arrItems.length; offset++) {
          const codeHex = (startCode + offset).toString(16).padStart(byteLen * 2, '0');
          setMapping(codeHex, hexToUtf16String(arrItems[offset][1]));
        }
      }
    }
  }

  return { byByteLen };
}

function decodeCMapBytes(bytes: number[], cmap: ToUnicodeMap): string {
  const map2 = cmap.byByteLen.get(2);
  const map1 = cmap.byByteLen.get(1);
  let out = '';
  let i = 0;

  while (i < bytes.length) {
    if (map2 && i + 1 < bytes.length) {
      const code2 = (bytes[i] << 8) | bytes[i + 1];
      const hit2 = map2.get(code2);
      if (hit2 !== undefined) {
        out += hit2;
        i += 2;
        continue;
      }
    }
    if (map1) {
      const hit1 = map1.get(bytes[i]);
      if (hit1 !== undefined) {
        out += hit1;
        i += 1;
        continue;
      }
    }
    // If 2-byte map exists and byte pair wasn't found, advance by 2 if pair looks CID-like
    if (map2 && !map1 && i + 1 < bytes.length) {
      i += 2;
    } else {
      i += 1;
    }
  }

  return out;
}

/** Decode a PDF literal string's inner text (handling \ddd octal & standard escapes) into raw bytes */
function decodePdfLiteralStringBytes(inner: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next >= '0' && next <= '7') {
        let oct = next;
        i++;
        if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') {
          oct += inner[++i];
          if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') {
            oct += inner[++i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else if (next === 'n') {
        bytes.push(10);
        i++;
      } else if (next === 'r') {
        bytes.push(13);
        i++;
      } else if (next === 't') {
        bytes.push(9);
        i++;
      } else if (next === 'b') {
        bytes.push(8);
        i++;
      } else if (next === 'f') {
        bytes.push(12);
        i++;
      } else if (next === '\n' || next === '\r') {
        // Line continuation
        i++;
      } else {
        bytes.push(next.charCodeAt(0) & 0xff);
        i++;
      }
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  return bytes;
}

function decodePdfHexStringBytes(hexInner: string): number[] {
  let clean = hexInner.replace(/\s+/g, '');
  if (clean.length % 2 === 1) clean += '0';
  const bytes: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const val = parseInt(clean.slice(i, i + 2), 16);
    if (!Number.isNaN(val)) bytes.push(val);
  }
  return bytes;
}

/**
 * Extracts all font -> ToUnicodeMap entries from a PDF /Resources dictionary.
 */
export function extractFontMapsFromResources(
  context: PDFContext,
  resourcesObj: unknown
): Map<string, ToUnicodeMap> {
  const result = new Map<string, ToUnicodeMap>();
  const resources =
    resourcesObj instanceof PDFRef
      ? context.lookup(resourcesObj)
      : resourcesObj;
  if (!(resources instanceof PDFDict)) return result;

  const fontDictObj = resources.get(PDFName.of('Font'));
  const fontDict =
    fontDictObj instanceof PDFRef
      ? context.lookup(fontDictObj)
      : fontDictObj;
  if (!(fontDict instanceof PDFDict)) return result;

  for (const [fontName, fontRefOrDict] of fontDict.entries()) {
    const fontObj =
      fontRefOrDict instanceof PDFRef
        ? context.lookup(fontRefOrDict)
        : fontRefOrDict;
    if (!(fontObj instanceof PDFDict)) continue;

    const toUnicodeRef = fontObj.get(PDFName.of('ToUnicode'));
    if (!toUnicodeRef) continue;
    const toUnicodeStream =
      toUnicodeRef instanceof PDFRef
        ? context.lookup(toUnicodeRef)
        : toUnicodeRef;
    if (!(toUnicodeStream instanceof PDFStream)) continue;

    try {
      const raw =
        toUnicodeStream instanceof PDFRawStream
          ? toUnicodeStream.contents
          : toUnicodeStream.getContents();
      const filter = toUnicodeStream.dict.get(PDFName.of('Filter'));
      const bytes =
        filter instanceof PDFName && filter.asString() === '/FlateDecode'
          ? pako.inflate(raw)
          : raw;
      let text = '';
      for (let i = 0; i < bytes.length; i++) {
        text += String.fromCharCode(bytes[i]);
      }
      const map = parseToUnicodeCMap(text);
      if (map.byByteLen.size > 0) {
        result.set(fontName.asString(), map);
      }
    } catch {
      // Ignore malformed ToUnicode streams
    }
  }

  return result;
}

/**
 * Extracts decoded text operands from a single PDF content-stream line containing Tj / TJ / ' / ".
 */
function decodeLineTextOperands(line: string, cmap: ToUnicodeMap): string {
  const parts: string[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (ch === '%') break; // Rest is already a comment

    if (ch === '<' && line[i + 1] !== '<') {
      const end = line.indexOf('>', i + 1);
      if (end === -1) break;
      const bytes = decodePdfHexStringBytes(line.slice(i + 1, end));
      const decoded = decodeCMapBytes(bytes, cmap);
      if (decoded) parts.push(decoded);
      i = end + 1;
      continue;
    }

    if (ch === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < line.length && depth > 0) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === '(') depth++;
        else if (line[j] === ')') depth--;
        j++;
      }
      const inner = line.slice(i + 1, j - 1);
      const bytes = decodePdfLiteralStringBytes(inner);
      const decoded = decodeCMapBytes(bytes, cmap);
      if (decoded) parts.push(decoded);
      i = j;
      continue;
    }

    i++;
  }

  return parts.join('').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Annotates a decompressed PDF content stream with `% [text: ...]` comments
 * on lines that draw CID-encoded text using a font with a /ToUnicode CMap.
 */
export function annotateContentStreamWithUnicode(
  streamText: string,
  fontMaps: Map<string, ToUnicodeMap>
): string {
  if (fontMaps.size === 0) return streamText;

  const lines = streamText.split('\n');
  let activeFont: string | null = null;

  const annotated = lines.map((line) => {
    // Track font changes: e.g. `/F1 12 Tf` or `/C2_0 14.5 Tf`
    const tfMatches = [...line.matchAll(/(\/[^\s/<>[\]()]+)\s+[-+]?\d*\.?\d+\s+Tf\b/g)];
    if (tfMatches.length > 0) {
      activeFont = tfMatches[tfMatches.length - 1][1];
    }

    if (!activeFont) return line;
    const cmap = fontMaps.get(activeFont);
    if (!cmap) return line;

    // Check if line contains a text-showing operator (Tj, TJ, ', ")
    if (!/(?:\bTj|\bTJ|['"])(?:\s|$)/.test(line)) {
      return line;
    }

    const decoded = decodeLineTextOperands(line, cmap);
    if (!decoded) return line;

    // Avoid redundant comment if the exact decoded ASCII text is already literally visible
    if (line.includes(`(${decoded})`)) {
      return line;
    }

    return `${line} % [text: ${decoded}]`;
  });

  return annotated.join('\n');
}
