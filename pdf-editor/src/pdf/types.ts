export interface ObjectLocation {
  objKey: string;
  objNum: number;
  genNum: number;
  startLine: number;
  endLine: number;
}

export interface BinaryStreamEntry {
  id: string;
  objKey: string;
  bytes: Uint8Array;
  filter: string;
  byteLength: number;
}

export interface TreeNode {
  id: string;
  label: string;
  badge?: string;
  detail?: string;
  objKey?: string;
  children?: TreeNode[];
}

export interface PageSourceMapping {
  pageNumber: number;
  pageObjKey: string;
  contentObjKeys: string[];
}

export interface ParsedPdfDocument {
  fileName: string;
  pdfVersion: string;
  sourceText: string;
  objectCount: number;
  objectLocations: Map<string, ObjectLocation>;
  binaryStreams: Map<string, BinaryStreamEntry>;
  pageMappings: PageSourceMapping[];
  logicalTree: TreeNode[];
  physicalTree: TreeNode[];
  warnings: string[];
}

export interface ExportResult {
  bytes: Uint8Array;
  objectCount: number;
  warnings: string[];
}
