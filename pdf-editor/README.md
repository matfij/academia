# PDF Source Editor

A frontend-only TypeScript web application for inspecting, searching, and editing the raw source structure of PDF files directly in the browser.

## Features (MVP)

- **100% Client-Side**: PDFs are parsed and edited locally in the browser using `pdf-lib` and `pako` — files never leave your machine.
- **Readable Stream Decompression**: `FlateDecode` text/content streams are automatically decompressed so page operators and text are readable, editable, and searchable.
- **Lossless Binary Stream Placeholders**: Binary streams (images, embedded fonts, unknown filters) are represented as `<<BINARY_STREAM:...>>` placeholders and spliced back byte-for-byte on export.
- **Dual Tree View**:
  - **Logical Tree**: Follows indirect references (`Catalog (/Root)` → `/Pages` → `Page 1` → `/Resources`, `/Contents`, `/Info`) with cycle protection.
  - **Physical Objects List**: Flat list of all indirect objects (`1 0 obj`, `2 0 obj`, ...) with inferred type badges.
  - Clicking any node jumps straight to its `N G obj` definition in the editor.
- **CodeMirror 6 Editor & Search**: Built-in Find & Replace (`Ctrl+F`), regex/case-sensitive search, line numbers, code folding, undo/redo, and ready for custom PDF syntax highlighting.
- **Valid PDF Export (`Ctrl+S`)**: Automatically recalculates stream `/Length` values and rebuilds a spec-compliant `xref` table and `trailer`.

## Getting Started

```bash
pnpm install
pnpm dev
```

## Scripts

- `pnpm dev` — Start local Vite dev server
- `pnpm build` — Type-check (`tsc -b`) and build for production
- `pnpm test` — Run unit tests with Vitest

## Roadmap

- Custom PDF syntax highlighting (CodeMirror 6 `StreamLanguage` / Lezer grammar)
- Live side-by-side PDF page preview using `pdfjs-dist` (PDF.js)
