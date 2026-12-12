import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Filter,
  GitBranch,
  List,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TreeNode } from '../pdf/types';

export type TreeMode = 'logical' | 'physical';

interface TreePanelProps {
  logicalTree: TreeNode[];
  physicalTree: TreeNode[];
  selectedObjKey: string | null;
  onSelectObject: (objKey: string) => void;
}

function collectExpandableIds(nodes: TreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: TreeNode[]) => {
    for (const node of list) {
      if (node.children && node.children.length > 0) {
        ids.push(node.id);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function collectInitialExpandedIds(nodes: TreeNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      if (node.children && node.children.length > 0 && depth < 2) {
        ids.add(node.id);
        walk(node.children, depth + 1);
      }
    }
  };
  walk(nodes, 0);
  return ids;
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const result: TreeNode[] = [];
  for (const node of nodes) {
    const matchesSelf =
      node.label.toLowerCase().includes(q) ||
      (node.badge?.toLowerCase().includes(q) ?? false) ||
      (node.detail?.toLowerCase().includes(q) ?? false) ||
      (node.objKey?.toLowerCase().includes(q) ?? false);

    const filteredChildren = node.children
      ? filterTree(node.children, q)
      : undefined;

    if (matchesSelf || (filteredChildren && filteredChildren.length > 0)) {
      result.push({
        ...node,
        children:
          filteredChildren && filteredChildren.length > 0
            ? filteredChildren
            : node.children,
      });
    }
  }
  return result;
}

function badgeVariant(badge?: string): string {
  if (!badge) return 'default';
  const b = badge.toLowerCase();
  if (b === 'catalog') return 'catalog';
  if (b === 'pages' || b === 'page') return 'page';
  if (b === 'font' || b.includes('font')) return 'font';
  if (b === 'stream' || b === 'image' || b === 'form') return 'stream';
  if (b === 'ref') return 'ref';
  return 'default';
}

export function TreePanel({
  logicalTree,
  physicalTree,
  selectedObjKey,
  onSelectObject,
}: TreePanelProps) {
  const [mode, setMode] = useState<TreeMode>('logical');
  const [filterQuery, setFilterQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    collectInitialExpandedIds(logicalTree)
  );

  // Reset initial expanded set when a new logicalTree arrives
  const treeKey = logicalTree.map((n) => n.id).join(',') + ':' + physicalTree.length;
  const [lastTreeKey, setLastTreeKey] = useState(treeKey);
  if (treeKey !== lastTreeKey) {
    setLastTreeKey(treeKey);
    setExpanded(collectInitialExpandedIds(logicalTree));
  }

  const activeNodes = mode === 'logical' ? logicalTree : physicalTree;
  const visibleNodes = useMemo(
    () => filterTree(activeNodes, filterQuery),
    [activeNodes, filterQuery]
  );

  const isFiltering = filterQuery.trim().length > 0;

  const toggleNode = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    setExpanded(new Set(collectExpandableIds(activeNodes)));
  };

  const collapseAll = () => {
    setExpanded(new Set());
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const isOpen = isFiltering || expanded.has(node.id);
    const isSelected = Boolean(node.objKey && node.objKey === selectedObjKey);

    return (
      <div key={node.id}>
        <div
          className={`tree-row ${isSelected ? 'tree-row-selected' : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => {
            if (node.objKey) {
              onSelectObject(node.objKey);
            } else if (hasChildren) {
              toggleNode(node.id);
            }
          }}
          title={
            node.objKey
              ? `Jump to ${node.objKey} obj`
              : node.detail || node.label
          }
        >
          <span
            className="tree-chevron"
            onClick={(e) => {
              if (hasChildren) {
                e.stopPropagation();
                toggleNode(node.id);
              }
            }}
          >
            {hasChildren ? (
              isOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )
            ) : (
              <span className="tree-leaf-dot" />
            )}
          </span>

          <span className="tree-label">{node.label}</span>

          {node.badge && (
            <span className={`tree-badge tree-badge-${badgeVariant(node.badge)}`}>
              {node.badge}
            </span>
          )}

          {node.detail && <span className="tree-detail">{node.detail}</span>}
        </div>

        {hasChildren && isOpen && (
          <div>
            {node.children!.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="tree-panel">
      <div className="tree-header">
        <div className="segmented-control" role="tablist">
          <button
            role="tab"
            aria-selected={mode === 'logical'}
            className={`seg-btn ${mode === 'logical' ? 'seg-btn-active' : ''}`}
            onClick={() => setMode('logical')}
          >
            <GitBranch size={13} />
            <span>Logical</span>
          </button>
          <button
            role="tab"
            aria-selected={mode === 'physical'}
            className={`seg-btn ${mode === 'physical' ? 'seg-btn-active' : ''}`}
            onClick={() => setMode('physical')}
          >
            <List size={13} />
            <span>Objects ({physicalTree.length})</span>
          </button>
        </div>

        {mode === 'logical' && (
          <div className="tree-actions">
            <button
              className="icon-btn"
              onClick={expandAll}
              title="Expand all"
            >
              <ChevronsUpDown size={14} />
            </button>
            <button
              className="icon-btn"
              onClick={collapseAll}
              title="Collapse all"
            >
              <ChevronsDownUp size={14} />
            </button>
          </div>
        )}
      </div>

      <div className="tree-filter">
        <Filter size={13} className="tree-filter-icon" />
        <input
          type="text"
          className="tree-filter-input"
          placeholder={
            mode === 'logical'
              ? 'Filter tree (/Page, /Font, 3 0)...'
              : 'Filter objects (4 0, Stream)...'
          }
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
        />
        {filterQuery && (
          <button
            className="icon-btn"
            onClick={() => setFilterQuery('')}
            title="Clear filter"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="tree-list">
        {visibleNodes.length === 0 ? (
          <div className="tree-empty">
            {filterQuery ? 'No matching nodes.' : 'No PDF structure loaded.'}
          </div>
        ) : (
          visibleNodes.map((node) => renderNode(node, 0))
        )}
      </div>
    </aside>
  );
}
