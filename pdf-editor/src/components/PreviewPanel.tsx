import {
  AlertTriangle,
  Code2,
  FileText,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';
import { exportSourceToPdf } from '../pdf/exporter';
import type { BinaryStreamEntry, PageSourceMapping } from '../pdf/types';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PreviewPanelProps {
  sourceText: string;
  binaryStreams: Map<string, BinaryStreamEntry>;
  pageMappings: PageSourceMapping[];
  onJumpToObject: (objKey: string) => void;
}

interface PageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  mapping?: PageSourceMapping;
  onJumpToObject: (objKey: string) => void;
}

function PageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  mapping,
  onJumpToObject,
}: PageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const render = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        });
        await renderTask.promise;
      } catch (err) {
        // Ignore expected render cancellation when zoom/doc updates rapidly
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          err.name === 'RenderingCancelledException'
        ) {
          return;
        }
      }
    };

    render();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div className="preview-page-card">
      <div className="preview-page-header">
        <span className="preview-page-label">Page {pageNumber}</span>
        {mapping && (
          <div className="preview-page-jumps">
            <button
              className="preview-jump-btn"
              onClick={() => onJumpToObject(mapping.pageObjKey)}
              title={`Jump to Page dictionary (${mapping.pageObjKey} obj)`}
            >
              <FileText size={11} />
              <span>Page ({mapping.pageObjKey})</span>
            </button>
            {mapping.contentObjKeys[0] && (
              <button
                className="preview-jump-btn"
                onClick={() => onJumpToObject(mapping.contentObjKeys[0])}
                title={`Jump to Page content stream (${mapping.contentObjKeys[0]} obj)`}
              >
                <Code2 size={11} />
                <span>Stream ({mapping.contentObjKeys[0]})</span>
              </button>
            )}
          </div>
        )}
      </div>
      <canvas ref={canvasRef} className="preview-canvas" />
    </div>
  );
}

export function PreviewPanel({
  sourceText,
  binaryStreams,
  pageMappings,
  onJumpToObject,
}: PreviewPanelProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const activeTaskRef = useRef<PDFDocumentLoadingTask | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsCompiling(true);

    const timer = window.setTimeout(async () => {
      try {
        const exported = exportSourceToPdf(sourceText, binaryStreams);
        if (cancelled) return;

        // Pass a fresh copy because PDF.js transfers the underlying buffer to the worker
        const loadingTask = getDocument({ data: exported.bytes.slice() });
        const loaded = await loadingTask.promise;

        if (cancelled) {
          void loadingTask.destroy();
          return;
        }

        const prevTask = activeTaskRef.current;
        activeTaskRef.current = loadingTask;
        setPdfDoc(loaded);
        setNumPages(loaded.numPages);
        setRenderError(null);
        if (prevTask) {
          void prevTask.destroy();
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Could not render PDF from current source.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsCompiling(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sourceText, binaryStreams, refreshTick]);

  useEffect(() => {
    return () => {
      void activeTaskRef.current?.destroy();
      activeTaskRef.current = null;
    };
  }, []);

  const zoomOut = () => setScale((s) => Math.max(0.5, +(s - 0.15).toFixed(2)));
  const zoomIn = () => setScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)));
  const resetZoom = () => setScale(1.0);

  return (
    <section className="preview-panel">
      <div className="preview-toolbar">
        <div className="preview-toolbar-left">
          <span className="preview-title">
            Live Preview{numPages > 0 ? ` (${numPages} ${numPages === 1 ? 'page' : 'pages'})` : ''}
          </span>
          {isCompiling && <span className="preview-badge">Updating…</span>}
        </div>

        <div className="preview-toolbar-right">
          <button
            className="icon-btn"
            onClick={zoomOut}
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <button
            className="preview-zoom-label"
            onClick={resetZoom}
            title="Reset zoom to 100%"
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            className="icon-btn"
            onClick={zoomIn}
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={() => setRefreshTick((t) => t + 1)}
            title="Force refresh preview"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {renderError && (
        <div className="preview-error">
          <AlertTriangle size={14} />
          <span>Preview paused (syntax error in source): {renderError}</span>
        </div>
      )}

      <div className="preview-scroll">
        {!pdfDoc ? (
          <div className="preview-loading">Rendering PDF preview…</div>
        ) : (
          Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
            <PageCanvas
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              scale={scale}
              mapping={pageMappings[pageNum - 1]}
              onJumpToObject={onJumpToObject}
            />
          ))
        )}
      </div>
    </section>
  );
}
