import { AlertTriangle, FileUp, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorPanel, type EditorHandle } from './components/EditorPanel';
import { PreviewPanel } from './components/PreviewPanel';
import { StatusBar } from './components/StatusBar';
import { Toolbar, type ViewMode } from './components/Toolbar';
import { TreePanel } from './components/TreePanel';
import { exportSourceToPdf } from './pdf/exporter';
import { createSamplePdf } from './pdf/samplePdf';
import { parsePdfToSource, scanObjectLocations } from './pdf/serializer';
import type { ParsedPdfDocument } from './pdf/types';

export function App() {
  const [doc, setDoc] = useState<ParsedPdfDocument | null>(null);
  const [docKey, setDocKey] = useState(0);
  const [currentSource, setCurrentSource] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [selectedObjKey, setSelectedObjKey] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [sidebarWidth, setSidebarWidth] = useState(290);
  const [previewWidth, setPreviewWidth] = useState(480);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const editorRef = useRef<EditorHandle>(null);
  const statusTimerRef = useRef<number | null>(null);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
    }, 4500);
  }, []);

  const loadPdfBytes = useCallback(
    async (bytes: Uint8Array, fileName: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const parsed = await parsePdfToSource(bytes, fileName);
        setDoc(parsed);
        setCurrentSource(parsed.sourceText);
        setDocKey((k) => k + 1);
        setIsDirty(false);
        setSelectedObjKey(null);
        flashStatus(`Loaded ${fileName} (${parsed.objectCount} objects)`);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to parse PDF file.';
        setError(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [flashStatus]
  );

  const handleOpenFile = useCallback(
    async (file: File) => {
      const buffer = await file.arrayBuffer();
      await loadPdfBytes(new Uint8Array(buffer), file.name);
    },
    [loadPdfBytes]
  );

  const handleLoadSample = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const bytes = await createSamplePdf();
      await loadPdfBytes(bytes, 'sample-document.pdf');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create sample PDF.'
      );
      setIsLoading(false);
    }
  }, [loadPdfBytes]);

  const handleSourceChange = useCallback((nextText: string) => {
    setCurrentSource(nextText);
    setIsDirty(true);
  }, []);

  const handleSelectObject = useCallback(
    (objKey: string) => {
      setSelectedObjKey(objKey);
      if (viewMode === 'preview') {
        setViewMode('split');
      }
      const liveLocations = scanObjectLocations(currentSource);
      const loc = liveLocations.get(objKey) ?? doc?.objectLocations.get(objKey);
      if (loc) {
        // Defer one frame if editor was just unhidden from preview-only mode
        requestAnimationFrame(() => {
          editorRef.current?.scrollToLine(loc.startLine);
        });
      }
    },
    [currentSource, doc, viewMode]
  );

  const handleOpenSearch = useCallback(() => {
    if (viewMode === 'preview') {
      setViewMode('split');
    }
    requestAnimationFrame(() => {
      editorRef.current?.openSearch();
    });
  }, [viewMode]);

  const handleRefreshTree = useCallback(async () => {
    if (!doc) return;
    setIsLoading(true);
    setError(null);
    try {
      const exported = exportSourceToPdf(currentSource, doc.binaryStreams);
      const reparsed = await parsePdfToSource(exported.bytes, doc.fileName);
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              objectCount: reparsed.objectCount,
              objectLocations: scanObjectLocations(currentSource),
              pageMappings: reparsed.pageMappings,
              logicalTree: reparsed.logicalTree,
              physicalTree: reparsed.physicalTree,
              warnings: [...exported.warnings, ...reparsed.warnings],
            }
          : reparsed
      );
      flashStatus('Tree synced with edited source');
    } catch (err) {
      setError(
        `Could not sync tree from edited source: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setIsLoading(false);
    }
  }, [currentSource, doc, flashStatus]);

  const handleExportPdf = useCallback(() => {
    if (!doc) return;
    setError(null);
    try {
      const result = exportSourceToPdf(currentSource, doc.binaryStreams);
      const blob = new Blob([result.bytes.buffer as ArrayBuffer], {
        type: 'application/pdf',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const baseName = doc.fileName.replace(/\.pdf$/i, '');
      a.href = url;
      a.download = `${baseName}-edited.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setIsDirty(false);
      flashStatus(
        `Exported ${baseName}-edited.pdf (${result.bytes.length.toLocaleString()} bytes, ${result.objectCount} objects)`
      );
    } catch (err) {
      setError(
        `Export failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [currentSource, doc, flashStatus]);

  // Global Ctrl+S shortcut to export
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (doc) {
          e.preventDefault();
          handleExportPdf();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, handleExportPdf]);

  // Drag-and-drop PDF anywhere on window
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFile(false);
    }
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleOpenFile(file);
    }
  };

  // Resizable sidebar divider
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(
        200,
        Math.min(560, startWidth + moveEvent.clientX - startX)
      );
      setSidebarWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Resizable preview divider (dragging left makes preview wider)
  const startPreviewResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = previewWidth;

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(
        280,
        Math.min(window.innerWidth - 360, startWidth - (moveEvent.clientX - startX))
      );
      setPreviewWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const showEditor = viewMode === 'code' || viewMode === 'split';
  const showPreview = viewMode === 'split' || viewMode === 'preview';

  return (
    <div
      className="app-shell"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <Toolbar
        hasDocument={Boolean(doc)}
        fileName={doc?.fileName ?? null}
        isDirty={isDirty}
        isLoading={isLoading}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        onOpenFile={handleOpenFile}
        onLoadSample={handleLoadSample}
        onExportPdf={handleExportPdf}
        onOpenSearch={handleOpenSearch}
        onRefreshTree={handleRefreshTree}
      />

      {error && (
        <div className="banner banner-error">
          <AlertTriangle size={15} />
          <span>{error}</span>
          <button className="banner-close" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {doc && doc.warnings.length > 0 && (
        <div className="banner banner-warn">
          <AlertTriangle size={15} />
          <span>{doc.warnings.join(' ')}</span>
        </div>
      )}

      <main className="workspace">
        {!doc ? (
          <div className="empty-state">
            <div className="empty-card">
              <FileUp size={36} className="empty-icon" />
              <h1>Open a PDF to inspect &amp; edit its source</h1>
              <p>
                Drop any <code>.pdf</code> file here, or try the built-in sample
                document. FlateDecode text streams are decompressed for easy
                editing and search, and exporting automatically rebuilds{' '}
                <code>xref</code> offsets and stream <code>/Length</code> values.
              </p>
              <div className="empty-actions">
                <label className="btn btn-primary">
                  <FileUp size={15} />
                  <span>Choose PDF File</span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleOpenFile(f);
                    }}
                  />
                </label>
                <button className="btn" onClick={handleLoadSample}>
                  <Sparkles size={15} />
                  <span>Load Sample PDF</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              className="sidebar-wrapper"
              style={{ width: `${sidebarWidth}px` }}
            >
              <TreePanel
                logicalTree={doc.logicalTree}
                physicalTree={doc.physicalTree}
                selectedObjKey={selectedObjKey}
                onSelectObject={handleSelectObject}
              />
            </div>

            <div
              className="split-handle"
              onMouseDown={startSidebarResize}
              title="Drag to resize sidebar"
            />

            <section
              className="editor-pane"
              style={{ display: showEditor ? 'block' : 'none' }}
            >
              <EditorPanel
                ref={editorRef}
                docKey={String(docKey)}
                initialContent={doc.sourceText}
                onChange={handleSourceChange}
                onCursorChange={(line, col) => setCursor({ line, col })}
              />
            </section>

            {viewMode === 'split' && (
              <div
                className="split-handle"
                onMouseDown={startPreviewResize}
                title="Drag to resize preview"
              />
            )}

            {showPreview && (
              <div
                className="preview-wrapper"
                style={
                  viewMode === 'split'
                    ? { width: `${previewWidth}px`, flexShrink: 0 }
                    : { flex: 1, minWidth: 0 }
                }
              >
                <PreviewPanel
                  sourceText={currentSource}
                  binaryStreams={doc.binaryStreams}
                  pageMappings={doc.pageMappings}
                  onJumpToObject={handleSelectObject}
                />
              </div>
            )}
          </>
        )}
      </main>

      <StatusBar
        pdfVersion={doc?.pdfVersion ?? null}
        objectCount={doc?.objectCount ?? 0}
        binaryCount={doc?.binaryStreams.size ?? 0}
        cursorLine={cursor.line}
        cursorCol={cursor.col}
        isDirty={isDirty}
        statusMessage={statusMessage}
      />

      {isDraggingFile && (
        <div className="drop-overlay">
          <div className="drop-box">
            <FileUp size={40} />
            <span>Drop PDF file to open</span>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
