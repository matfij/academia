import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
} from '@codemirror/language';
import { tags } from '@lezer/highlight';

interface PdfParserState {
  inStream: boolean;
  parenDepth: number;
}

const PDF_STRUCTURAL_KEYWORDS = new Set([
  'obj',
  'endobj',
  'stream',
  'endstream',
  'xref',
  'trailer',
  'startxref',
]);

const PDF_CONTENT_OPERATORS = new Set([
  'BT', 'ET', 'Tf', 'Td', 'TD', 'Tm', 'T*', 'Tj', 'TJ', 'TL',
  'Tc', 'Tw', 'Tz', 'Tr', 'Ts',
  'q', 'Q', 'cm',
  'rg', 'RG', 'g', 'G', 'k', 'K', 'sc', 'SC', 'scn', 'SCN', 'cs', 'CS',
  'm', 'l', 'c', 'v', 'y', 'h', 're',
  'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n', 'W', 'W*',
  'w', 'J', 'j', 'M', 'd', 'ri', 'i', 'gs',
  'Do', 'sh',
  'BMC', 'BDC', 'EMC', 'MP', 'DP',
  'BI', 'ID', 'EI',
]);

const pdfStreamParser: StreamParser<PdfParserState> = {
  startState: () => ({
    inStream: false,
    parenDepth: 0,
  }),

  token(stream, state) {
    // Continue a multi-line PDF literal string (...)
    if (state.parenDepth > 0) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') {
          stream.next(); // consume escaped char
        } else if (ch === '(') {
          state.parenDepth++;
        } else if (ch === ')') {
          state.parenDepth--;
          if (state.parenDepth === 0) break;
        }
      }
      return 'string';
    }

    if (stream.eatSpace()) return null;

    // Comments (including decoded % [text: ...] annotations)
    if (stream.peek() === '%') {
      if (stream.match(/^%\s*\[text:[^\n]*\]/)) {
        return 'docComment';
      }
      stream.skipToEnd();
      return 'comment';
    }

    // Binary stream placeholder
    if (stream.match(/^<<BINARY_STREAM:[^>]+>>/)) {
      return 'meta';
    }

    // Dictionary delimiters
    if (stream.match('<<') || stream.match('>>')) {
      return 'brace';
    }

    // Hex string <...>
    if (stream.match(/^<[0-9a-fA-F\s]*>/)) {
      return 'string.special';
    }

    // Literal string (...)
    if (stream.peek() === '(') {
      stream.next();
      state.parenDepth = 1;
      while (!stream.eol() && state.parenDepth > 0) {
        const ch = stream.next();
        if (ch === '\\') {
          stream.next();
        } else if (ch === '(') {
          state.parenDepth++;
        } else if (ch === ')') {
          state.parenDepth--;
        }
      }
      return 'string';
    }

    // Array brackets
    if (stream.peek() === '[' || stream.peek() === ']') {
      stream.next();
      return 'squareBracket';
    }

    // PDF Name (/Type, /Catalog, /F1, etc.)
    if (stream.match(/^\/[^\s/<>[\]()%]+/)) {
      return 'propertyName';
    }

    // Numbers (integers & floats)
    if (stream.match(/^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?=[\s/<>[\]()%]|$)/)) {
      return 'number';
    }

    // Words / keywords / operators
    if (stream.match(/^[^\s/<>[\]()%]+/)) {
      const word = stream.current();

      if (word === 'stream') {
        state.inStream = true;
        return 'keyword';
      }
      if (word === 'endstream') {
        state.inStream = false;
        return 'keyword';
      }
      if (PDF_STRUCTURAL_KEYWORDS.has(word)) {
        return 'keyword';
      }
      if (word === 'true' || word === 'false') {
        return 'bool';
      }
      if (word === 'null') {
        return 'null';
      }
      if (word === 'R' && !state.inStream) {
        return 'atom';
      }
      if (state.inStream && PDF_CONTENT_OPERATORS.has(word)) {
        return 'operatorKeyword';
      }
      return null;
    }

    stream.next();
    return null;
  },
};

export const pdfLanguage = StreamLanguage.define(pdfStreamParser);

export const pdfDarkHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#c084fc', fontWeight: '600' },
  { tag: tags.operatorKeyword, color: '#38bdf8', fontWeight: '500' },
  { tag: tags.propertyName, color: '#7dd3fc' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.special(tags.string), color: '#6ee7b7' },
  { tag: tags.number, color: '#fbbf24' },
  { tag: tags.bool, color: '#f472b6' },
  { tag: tags.null, color: '#f472b6' },
  { tag: tags.atom, color: '#f59e0b', fontWeight: '600' },
  { tag: tags.brace, color: '#94a3b8', fontWeight: '600' },
  { tag: tags.squareBracket, color: '#94a3b8' },
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.docComment, color: '#a3e635', fontStyle: 'italic' },
  { tag: tags.meta, color: '#fb923c', fontWeight: '600' },
]);

export const pdfSyntaxExtensions = [
  pdfLanguage,
  syntaxHighlighting(pdfDarkHighlightStyle),
];
