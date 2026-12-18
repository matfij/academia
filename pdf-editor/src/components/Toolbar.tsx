import {
  Code2,
  Columns2,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { useRef } from 'react';

export type ViewMode = 'code' | 'split' | 'preview';

interface ToolbarProps {
  hasDocument: boolean;
  fileName: string | null;
  isDirty: boolean;
  isLoading: boolean;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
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
  viewMode,
  onChangeViewMode,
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

      {hasDocument && (
        <div className="toolbar-center">
          <div className="view-mode-switch" role="tablist" aria-label="View mode">
            <button
              role="tab"
              aria-selected={viewMode === 'code'}
              className={`seg-btn ${viewMode === 'code' ? 'seg-btn-active' : ''}`}
              onClick={() => onChangeViewMode('code')}
              title="Code editor only"
            >
              <Code2 size={13} />
              <span>Code</span>
            </button>
            <button
              role="tab"
              aria-selected={viewMode === 'split'}
              className={`seg-btn ${viewMode === 'split' ? 'seg-btn-active' : ''}`}
              onClick={() => onChangeViewMode('split')}
              title="Code editor + Live PDF preview"
            >
              <Columns2 size={13} />
              <span>Split</span>
            </button>
            <button
              role="tab"
              aria-selected={viewMode === 'preview'}
              className={`seg-btn ${viewMode === 'preview' ? 'seg-btn-active' : ''}`}
              onClick={() => onChangeViewMode('preview')}
              title="Live PDF preview only"
            >
              <Eye size={13} />
              <span>Preview</span>
            </button>
          </div>

          {fileName && (
            <span className="file-pill" title={fileName}>
              {fileName}
              {isDirty && <span className="dirty-dot" title="Unsaved edits" />}
            </span>
          )}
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
