import {
  Download,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { useRef } from 'react';

interface ToolbarProps {
  hasDocument: boolean;
  fileName: string | null;
  isDirty: boolean;
  isLoading: boolean;
  onOpenFile: (file: File) => void;
  onLoadSample: () => void;
  onExportPdf: () => void;
  onOpenSearch: () => void;
  onRefreshTree: () => void;
}

export function Toolbar({
  hasDocument,
  fileName,
  isDirty,
  isLoading,
  onOpenFile,
  onLoadSample,
  onExportPdf,
  onOpenSearch,
  onRefreshTree,
}: ToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onOpenFile(file);
      e.target.value = '';
    }
  };

  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <div className="brand">
          <FileCode2 size={18} className="brand-icon" />
          <span className="brand-name">PDF Source Editor</span>
        </div>

        <div className="toolbar-divider" />

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />

        <button
          className="btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading}
          title="Open a local PDF file"
        >
          <FolderOpen size={15} />
          <span>Open PDF</span>
        </button>

        <button
          className="btn"
          onClick={onLoadSample}
          disabled={isLoading}
          title="Load a generated sample PDF"
        >
          <Sparkles size={15} />
          <span>Sample PDF</span>
        </button>
      </div>

      {fileName && (
        <div className="toolbar-center" title={fileName}>
          <span className="file-pill">
            {fileName}
            {isDirty && <span className="dirty-dot" title="Unsaved edits" />}
          </span>
        </div>
      )}

      <div className="toolbar-right">
        <button
          className="btn"
          onClick={onOpenSearch}
          disabled={!hasDocument}
          title="Find & Replace in source (Ctrl+F)"
        >
          <Search size={15} />
          <span>Search</span>
          <kbd className="kbd">Ctrl+F</kbd>
        </button>

        <button
          className="btn"
          onClick={onRefreshTree}
          disabled={!hasDocument || !isDirty || isLoading}
          title="Re-parse edited source to update the Tree View"
        >
          <RefreshCw size={15} />
          <span>Sync Tree</span>
        </button>

        <button
          className="btn btn-primary"
          onClick={onExportPdf}
          disabled={!hasDocument || isLoading}
          title="Rebuild xref & stream lengths and download valid PDF"
        >
          <Download size={15} />
          <span>Export PDF</span>
        </button>
      </div>
    </header>
  );
}
