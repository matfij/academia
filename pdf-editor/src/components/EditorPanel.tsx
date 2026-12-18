import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap } from '@codemirror/language';
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { pdfSyntaxExtensions } from '../editor/pdfLanguage';

export interface EditorHandle {
  scrollToLine: (lineNumber: number) => void;
  openSearch: () => void;
  getValue: () => string;
}

interface EditorPanelProps {
  docKey: string;
  initialContent: string;
  onChange: (value: string) => void;
  onCursorChange: (line: number, col: number) => void;
}

const darkEditorTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: '#11141a',
      color: '#e2e8f0',
      fontSize: '13px',
      fontFamily:
        "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
    },
    '.cm-scroller': {
      overflow: 'auto',
      lineHeight: '1.55',
    },
    '.cm-content': {
      caretColor: '#60a5fa',
      padding: '8px 0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#60a5fa',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      {
        backgroundColor: '#264f78',
      },
    '.cm-activeLine': {
      backgroundColor: '#1a202c',
    },
    '.cm-gutters': {
      backgroundColor: '#0d1015',
      color: '#5a6577',
      borderRight: '1px solid #1f2633',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#1a202c',
      color: '#94a3b8',
    },
    '.cm-selectionMatch': {
      backgroundColor: '#3b4d6b',
    },
    '.cm-searchMatch': {
      backgroundColor: '#854d0e',
      outline: '1px solid #eab308',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: '#ca8a04',
      color: '#0f172a',
    },
    '.cm-panels': {
      backgroundColor: '#161b22',
      color: '#e2e8f0',
      borderBottom: '1px solid #262e3d',
    },
    '.cm-panels.cm-panels-top': {
      borderBottom: '1px solid #262e3d',
    },
    '.cm-search': {
      padding: '6px 10px',
      display: 'flex',
      flexWrap: 'wrap',
      gap: '6px',
      alignItems: 'center',
      fontSize: '12px',
    },
    '.cm-textfield': {
      backgroundColor: '#0d1015',
      color: '#e2e8f0',
      border: '1px solid #2d3748',
      borderRadius: '4px',
      padding: '3px 7px',
      outline: 'none',
    },
    '.cm-textfield:focus': {
      borderColor: '#3b82f6',
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: '#1f2937',
      color: '#e2e8f0',
      border: '1px solid #374151',
      borderRadius: '4px',
      padding: '3px 8px',
      cursor: 'pointer',
    },
    '.cm-button:hover': {
      backgroundColor: '#2d3748',
    },
    '.cm-search label': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      color: '#94a3b8',
    },
  },
  { dark: true }
);

export const EditorPanel = forwardRef<EditorHandle, EditorPanelProps>(
  function EditorPanel({ docKey, initialContent, onChange, onCursorChange }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onCursorChangeRef = useRef(onCursorChange);

    onChangeRef.current = onChange;
    onCursorChangeRef.current = onCursorChange;

    useEffect(() => {
      if (!containerRef.current) return;

      const state = EditorState.create({
        doc: initialContent,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          foldGutter(),
          drawSelection(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...searchKeymap,
          ]),
          ...pdfSyntaxExtensions,
          darkEditorTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
            if (update.selectionSet || update.docChanged) {
              const pos = update.state.selection.main.head;
              const line = update.state.doc.lineAt(pos);
              onCursorChangeRef.current(line.number, pos - line.from + 1);
            }
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: containerRef.current,
      });

      viewRef.current = view;
      onCursorChangeRef.current(1, 1);

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Recreate editor state cleanly when a new document is loaded
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    useImperativeHandle(ref, () => ({
      scrollToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const safeLine = Math.max(
          1,
          Math.min(lineNumber, view.state.doc.lines)
        );
        const line = view.state.doc.line(safeLine);
        view.dispatch({
          selection: { anchor: line.from, head: line.to },
          effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        });
        view.focus();
      },
      openSearch() {
        const view = viewRef.current;
        if (!view) return;
        openSearchPanel(view);
        view.focus();
      },
      getValue() {
        return viewRef.current?.state.doc.toString() ?? '';
      },
    }));

    return <div className="editor-container" ref={containerRef} />;
  }
);
