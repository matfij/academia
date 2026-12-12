import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import type { BinaryStreamEntry, TreeNode } from './types';

const MAX_DEPTH = 10;

function refKey(ref: PDFRef): string {
  return `${ref.objectNumber} ${ref.generationNumber}`;
}

function summarizePrimitive(obj: PDFObject): string {
  if (obj instanceof PDFName) return obj.asString();
  if (obj instanceof PDFNumber) return obj.toString();
  if (obj instanceof PDFBool) return obj.toString();
  if (obj === PDFNull) return 'null';
  if (obj instanceof PDFString) {
    const text = obj.decodeText();
    return text.length > 40 ? `"${text.slice(0, 37)}..."` : `"${text}"`;
  }
  if (obj instanceof PDFHexString) {
    const text = obj.decodeText();
    return text.length > 40 ? `"${text.slice(0, 37)}..."` : `"${text}"`;
  }
  if (obj instanceof PDFRef) return `${obj.objectNumber} ${obj.generationNumber} R`;
  return obj.toString();
}

function inferBadge(obj: PDFObject): string | undefined {
  if (obj instanceof PDFStream) {
    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (subtype instanceof PDFName) {
      return subtype.decodeText();
    }
    const type = obj.dict.get(PDFName.of('Type'));
    if (type instanceof PDFName) {
      return type.decodeText();
    }
    return 'Stream';
  }
  if (obj instanceof PDFDict) {
    const type = obj.get(PDFName.of('Type'));
    if (type instanceof PDFName) {
      return type.decodeText();
    }
    const subtype = obj.get(PDFName.of('Subtype'));
    if (subtype instanceof PDFName) {
      return subtype.decodeText();
    }
    return 'Dict';
  }
  if (obj instanceof PDFArray) return `Array[${obj.size()}]`;
  return undefined;
}

function buildNodeFromObject(
  context: PDFContext,
  idPrefix: string,
  label: string,
  obj: PDFObject,
  ancestors: Set<string>,
  depth: number,
  currentObjKey?: string
): TreeNode {
  if (obj instanceof PDFRef) {
    const key = refKey(obj);
    const refLabel = `${obj.objectNumber} ${obj.generationNumber} R`;

    // Prevent infinite recursion on cyclic refs like /Parent
    if (ancestors.has(key) || depth >= MAX_DEPTH) {
      return {
        id: idPrefix,
        label,
        badge: 'Ref',
        detail: `${refLabel} (ref)`,
        objKey: key,
      };
    }

    const resolved = context.lookup(obj);
    if (!resolved) {
      return {
        id: idPrefix,
        label,
        badge: 'Ref',
        detail: `${refLabel} (unresolved)`,
        objKey: key,
      };
    }

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(key);

    const node = buildNodeFromObject(
      context,
      idPrefix,
      label,
      resolved,
      nextAncestors,
      depth + 1,
      key
    );
    node.objKey = key;
    if (!node.detail) {
      node.detail = refLabel;
    } else if (!node.detail.includes(refLabel)) {
      node.detail = `${refLabel} · ${node.detail}`;
    }
    return node;
  }

  if (obj instanceof PDFStream) {
    const rawLen =
      obj instanceof PDFRawStream
        ? obj.contents.length
        : obj.getContents().length;
    const dictChildren = buildDictChildren(
      context,
      idPrefix,
      obj.dict,
      ancestors,
      depth + 1,
      currentObjKey
    );
    return {
      id: idPrefix,
      label,
      badge: inferBadge(obj),
      detail: `${rawLen.toLocaleString()} B`,
      objKey: currentObjKey,
      children: dictChildren,
    };
  }

  if (obj instanceof PDFDict) {
    const children = buildDictChildren(
      context,
      idPrefix,
      obj,
      ancestors,
      depth + 1,
      currentObjKey
    );
    return {
      id: idPrefix,
      label,
      badge: inferBadge(obj),
      objKey: currentObjKey,
      children,
    };
  }

  if (obj instanceof PDFArray) {
    const items = obj.asArray();
    const isPrimitiveArray = items.every(
      (item) =>
        !(item instanceof PDFDict) &&
        !(item instanceof PDFArray) &&
        !(item instanceof PDFRef) &&
        !(item instanceof PDFStream)
    );
    if (isPrimitiveArray && items.length <= 6) {
      return {
        id: idPrefix,
        label,
        detail: `[${items.map(summarizePrimitive).join(' ')}]`,
        objKey: currentObjKey,
      };
    }

    const children = items.map((item, idx) => {
      const childLabel =
        label === '/Kids' ? `Page ${idx + 1}` : `[${idx}]`;
      return buildNodeFromObject(
        context,
        `${idPrefix}/${idx}`,
        childLabel,
        item,
        ancestors,
        depth + 1,
        currentObjKey
      );
    });

    return {
      id: idPrefix,
      label,
      badge: `Array[${items.length}]`,
      objKey: currentObjKey,
      children,
    };
  }

  return {
    id: idPrefix,
    label,
    detail: summarizePrimitive(obj),
    objKey: currentObjKey,
  };
}

function buildDictChildren(
  context: PDFContext,
  idPrefix: string,
  dict: PDFDict,
  ancestors: Set<string>,
  depth: number,
  currentObjKey?: string
): TreeNode[] {
  const entries = dict.entries();
  return entries.map(([key, value], idx) => {
    const keyStr = key.asString();
    return buildNodeFromObject(
      context,
      `${idPrefix}/${keyStr}-${idx}`,
      keyStr,
      value,
      ancestors,
      depth,
      currentObjKey
    );
  });
}

export function buildLogicalTree(context: PDFContext): TreeNode[] {
  const roots: TreeNode[] = [];
  const { Root, Info } = context.trailerInfo;

  if (Root) {
    roots.push(
      buildNodeFromObject(
        context,
        'logical-root',
        'Catalog (/Root)',
        Root,
        new Set<string>(),
        0
      )
    );
  }

  if (Info) {
    roots.push(
      buildNodeFromObject(
        context,
        'logical-info',
        'Document Info (/Info)',
        Info,
        new Set<string>(),
        0
      )
    );
  }

  return roots;
}

export function buildPhysicalTree(
  objects: Array<[PDFRef, PDFObject]>,
  binaryStreams: Map<string, BinaryStreamEntry>
): TreeNode[] {
  return objects.map(([ref, obj]) => {
    const key = refKey(ref);
    const id = `${ref.objectNumber}-${ref.generationNumber}`;
    const isBinary = binaryStreams.has(id);

    let detail = '';
    if (obj instanceof PDFStream) {
      const rawLen =
        obj instanceof PDFRawStream
          ? obj.contents.length
          : obj.getContents().length;
      detail = isBinary
        ? `binary · ${rawLen.toLocaleString()} B`
        : `text stream · ${rawLen.toLocaleString()} B`;
    } else if (obj instanceof PDFDict) {
      detail = `${obj.entries().length} entries`;
    } else if (obj instanceof PDFArray) {
      detail = `${obj.size()} items`;
    } else {
      detail = summarizePrimitive(obj);
    }

    return {
      id: `phys-${key}`,
      label: `${ref.objectNumber} ${ref.generationNumber} obj`,
      badge: inferBadge(obj),
      detail,
      objKey: key,
    };
  });
}
