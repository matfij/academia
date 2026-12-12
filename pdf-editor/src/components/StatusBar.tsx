interface StatusBarProps {
  pdfVersion: string | null;
  objectCount: number;
  binaryCount: number;
  cursorLine: number;
  cursorCol: number;
  isDirty: boolean;
  statusMessage: string | null;
}

export function StatusBar({
  pdfVersion,
  objectCount,
  binaryCount,
  cursorLine,
  cursorCol,
  isDirty,
  statusMessage,
}: StatusBarProps) {
  return (
    <footer className="status-bar">
      <div className="status-left">
        {pdfVersion ? (
          <>
            <span className="status-item">PDF {pdfVersion}</span>
            <span className="status-sep">·</span>
            <span className="status-item">{objectCount} objects</span>
            {binaryCount > 0 && (
              <>
                <span className="status-sep">·</span>
                <span className="status-item">
                  {binaryCount} binary stream{binaryCount === 1 ? '' : 's'}
                </span>
              </>
            )}
            {isDirty && (
              <>
                <span className="status-sep">·</span>
                <span className="status-item status-modified">Modified</span>
              </>
            )}
          </>
        ) : (
          <span className="status-item">Ready — open a PDF to inspect and edit its source</span>
        )}
      </div>

      <div className="status-right">
        {statusMessage && (
          <span className="status-toast">{statusMessage}</span>
        )}
        {pdfVersion && (
          <span className="status-item">
            Ln {cursorLine}, Col {cursorCol}
          </span>
        )}
      </div>
    </footer>
  );
}
