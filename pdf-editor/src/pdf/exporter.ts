import type { BinaryStreamEntry, ExportResult } from './types';

function stripAnnotationComments(text: string): string {
  return text.replace(/ % \[text: [^\n]*\]$/gm, '');
}

function latin1ToBytes(str: string): Uint8Array {
  const cleaned = stripAnnotationComments(str);
  const out = new Uint8Array(cleaned.length);
  for (let i = 0; i < cleaned.length; i++) {
    out[i] = cleaned.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

function updateDictLength(dictText: string, byteLength: number): string {
  // Replace existing /Length <number>
  const lengthRegex = /(\/Length\s+)\d+/;
  if (lengthRegex.test(dictText)) {
    return dictText.replace(lengthRegex, `$1${byteLength}`);
  }
  // Insert /Length before the closing >>
  const lastClose = dictText.lastIndexOf('>>');
  if (lastClose !== -1) {
    return (
      dictText.slice(0, lastClose) +
      `  /Length ${byteLength}\n` +
      dictText.slice(lastClose)
    );
  }
  return dictText;
}

function extractTrailerDict(sourceText: string): string | null {
  const trailerMatch = sourceText.match(/\btrailer\s*<</);
  if (!trailerMatch || trailerMatch.index === undefined) return null;

  const start = sourceText.indexOf('<<', trailerMatch.index);
  let depth = 0;
  for (let i = start; i < sourceText.length - 1; i++) {
    if (sourceText[i] === '<' && sourceText[i + 1] === '<') {
      depth++;
      i++;
    } else if (sourceText[i] === '>' && sourceText[i + 1] === '>') {
      depth--;
      i++;
      if (depth === 0) {
        return sourceText.slice(start, i + 1);
      }
    }
  }
  return null;
}

function updateTrailerSize(trailerDict: string, size: number): string {
  if (/\/Size\s+\d+/.test(trailerDict)) {
    return trailerDict.replace(/(\/Size\s+)\d+/, `$1${size}`);
  }
  const openIdx = trailerDict.indexOf('<<');
  if (openIdx !== -1) {
    return (
      trailerDict.slice(0, openIdx + 2) +
      `\n  /Size ${size}` +
      trailerDict.slice(openIdx + 2)
    );
  }
  return trailerDict;
}

interface ParsedObjectBlock {
  objNum: number;
  genNum: number;
  body: string;
}

function parseObjectBlocks(sourceText: string): ParsedObjectBlock[] {
  const normalized = sourceText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const objects: ParsedObjectBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const headerMatch = lines[i].trim().match(/^(\d+)\s+(\d+)\s+obj\b(.*)$/);
    if (!headerMatch) {
      i++;
      continue;
    }

    const objNum = Number(headerMatch[1]);
    const genNum = Number(headerMatch[2]);
    const restOfFirstLine = headerMatch[3].trim();
    const bodyLines: string[] = [];
    if (restOfFirstLine) {
      bodyLines.push(restOfFirstLine);
    }

    let inStream = false;
    i++;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!inStream && trimmed === 'stream') {
        inStream = true;
        bodyLines.push(line);
        i++;
        continue;
      }

      if (inStream && trimmed === 'endstream') {
        inStream = false;
        bodyLines.push(line);
        i++;
        continue;
      }

      if (!inStream && (trimmed === 'endobj' || trimmed.endsWith(' endobj'))) {
        const beforeEndObj = trimmed === 'endobj'
          ? ''
          : line.slice(0, line.lastIndexOf('endobj')).trimEnd();
        if (beforeEndObj) {
          bodyLines.push(beforeEndObj);
        }
        i++;
        break;
      }

      bodyLines.push(line);
      i++;
    }

    objects.push({
      objNum,
      genNum,
      body: bodyLines.join('\n'),
    });
  }

  return objects;
}

export function exportSourceToPdf(
  sourceText: string,
  binaryStreams: Map<string, BinaryStreamEntry>
): ExportResult {
  const warnings: string[] = [];
  const chunks: Uint8Array[] = [];
  let currentOffset = 0;

  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    currentOffset += b.length;
  };
  const pushText = (s: string) => {
    pushBytes(latin1ToBytes(s));
  };

  // 1. Header + binary marker comment
  const versionMatch = sourceText.match(/%PDF-(\d+\.\d+)/);
  const version = versionMatch ? versionMatch[1] : '1.7';
  pushText(`%PDF-${version}\n`);
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // 2. Indirect objects
  const parsedObjects = parseObjectBlocks(sourceText);
  if (parsedObjects.length === 0) {
    throw new Error('No PDF indirect objects (N G obj ... endobj) found in source.');
  }

  const xrefMap = new Map<number, { offset: number; genNum: number }>();
  let maxObjNum = 0;

  for (const obj of parsedObjects) {
    if (obj.objNum > maxObjNum) {
      maxObjNum = obj.objNum;
    }

    xrefMap.set(obj.objNum, {
      offset: currentOffset,
      genNum: obj.genNum,
    });

    const streamStartMatch = obj.body.match(/(^|\n)stream\n/);
    const streamEndIdx = obj.body.lastIndexOf('\nendstream');

    if (
      streamStartMatch &&
      streamStartMatch.index !== undefined &&
      streamEndIdx !== -1 &&
      streamEndIdx >= streamStartMatch.index
    ) {
      const dictPart = obj.body.slice(0, streamStartMatch.index).trimEnd();
      const contentStart =
        streamStartMatch.index + streamStartMatch[0].length;
      const rawStreamText = obj.body.slice(contentStart, streamEndIdx);

      let streamBytes: Uint8Array;
      const placeholderMatch = rawStreamText
        .trim()
        .match(/^<<BINARY_STREAM:([^|>]+)(?:\|[^>]*)?>>$/);

      if (placeholderMatch) {
        const id = placeholderMatch[1];
        const entry = binaryStreams.get(id);
        if (entry) {
          streamBytes = entry.bytes;
        } else {
          warnings.push(
            `Binary stream placeholder "${id}" in object ${obj.objNum} ${obj.genNum} was not found in memory; writing empty stream.`
          );
          streamBytes = new Uint8Array(0);
        }
      } else {
        streamBytes = latin1ToBytes(rawStreamText);
      }

      const updatedDict = updateDictLength(dictPart, streamBytes.length);
      pushText(`${obj.objNum} ${obj.genNum} obj\n`);
      pushText(`${updatedDict}\nstream\n`);
      pushBytes(streamBytes);
      pushText(`\nendstream\nendobj\n`);
    } else {
      pushText(`${obj.objNum} ${obj.genNum} obj\n${obj.body}\nendobj\n`);
    }
  }

  // 3. Classic xref table (strict 20-byte entries: 10 + 1 + 5 + 1 + 1 + 2 = 20)
  const xrefOffset = currentOffset;
  const size = maxObjNum + 1;
  pushText(`xref\n0 ${size}\n`);
  pushText('0000000000 65535 f\r\n');

  for (let n = 1; n <= maxObjNum; n++) {
    const entry = xrefMap.get(n);
    if (entry) {
      const offStr = String(entry.offset).padStart(10, '0');
      const genStr = String(entry.genNum).padStart(5, '0');
      pushText(`${offStr} ${genStr} n\r\n`);
    } else {
      pushText('0000000000 65535 f\r\n');
    }
  }

  // 4. Trailer + startxref + EOF
  let trailerDict = extractTrailerDict(sourceText);
  if (!trailerDict) {
    warnings.push('No trailer dictionary found in source; generating a minimal trailer.');
    trailerDict = `<<\n  /Size ${size}\n  /Root 1 0 R\n>>`;
  } else {
    trailerDict = updateTrailerSize(trailerDict, size);
  }

  pushText(`trailer\n${trailerDict}\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return {
    bytes: concatUint8Arrays(chunks),
    objectCount: parsedObjects.length,
    warnings,
  };
}
