import type JSZip from 'jszip';
import type { HiddenAreaReport } from './types';

/** OLE / Compound File Binary magic header (legacy .doc/.xls or password-encrypted .docx/.xlsx) */
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export function isOleCompoundBinary(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < OLE_MAGIC.length) return false;
  const view = new Uint8Array(buffer, 0, OLE_MAGIC.length);
  for (let i = 0; i < OLE_MAGIC.length; i++) {
    if (view[i] !== OLE_MAGIC[i]) return false;
  }
  return true;
}

export function isZipArchive(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const view = new Uint8Array(buffer, 0, 4);
  return view[0] === 0x50 && view[1] === 0x4b;
}

export function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName || el.nodeName === localName || el.nodeName.endsWith(`:${localName}`)) {
      out.push(el);
    }
  }
  return out;
}

const CORE_SENSITIVE_TAGS = new Set([
  'creator',
  'lastModifiedBy',
  'title',
  'subject',
  'description',
  'keywords',
  'category',
  'contentStatus',
]);

const APP_SENSITIVE_TAGS = new Set(['Company', 'Manager', 'Template', 'HyperlinkBase']);

export const DM_SNAPSHOT_PROP_NAME = 'dm_snapshot_id';
const CUSTOM_PROPS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const VTYPES_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const CUSTOM_FMTID = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';

/**
 * Inspect docProps/*.xml to count non-empty metadata fields without mutating the zip.
 */
export async function inspectDocPropsMetadata(zip: JSZip): Promise<number> {
  const parser = new DOMParser();
  let count = 0;

  const coreFile = zip.file('docProps/core.xml');
  if (coreFile) {
    const doc = parser.parseFromString(await coreFile.async('string'), 'application/xml');
    const all = doc.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const local = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (CORE_SENSITIVE_TAGS.has(local) && (el.textContent ?? '').trim().length > 0) {
        count += 1;
      }
    }
  }

  const appFile = zip.file('docProps/app.xml');
  if (appFile) {
    const doc = parser.parseFromString(await appFile.async('string'), 'application/xml');
    const all = doc.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const local = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (APP_SENSITIVE_TAGS.has(local) && (el.textContent ?? '').trim().length > 0) {
        count += 1;
      }
    }
  }

  const customFile = zip.file('docProps/custom.xml');
  if (customFile) {
    const doc = parser.parseFromString(await customFile.async('string'), 'application/xml');
    const props = getElementsByLocalName(doc, 'property');
    for (const p of props) {
      const name = p.getAttribute('name') || '';
      if (name === DM_SNAPSHOT_PROP_NAME) continue;
      if ((p.textContent ?? '').trim().length > 0) {
        count += 1;
      }
    }
  }

  return count;
}

function getFirstElementChild(el: Element): Element | null {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child && child.nodeType === 1) return child as Element;
  }
  return null;
}

/**
 * Preserve XML structure of docProps/core.xml, app.xml, custom.xml while clearing sensitive text values.
 * Never deletes XML files from the archive so Office never raises repair warnings.
 */
export async function cleanDocPropsMetadata(
  zip: JSZip,
  options: { preserveCustomKeys?: Set<string> } = {}
): Promise<number> {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let cleaned = 0;

  const coreFile = zip.file('docProps/core.xml');
  if (coreFile) {
    const doc = parser.parseFromString(await coreFile.async('string'), 'application/xml');
    const all = doc.getElementsByTagName('*');
    let changed = false;
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const local = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (CORE_SENSITIVE_TAGS.has(local) && (el.textContent ?? '').trim().length > 0) {
        el.textContent = '';
        cleaned += 1;
        changed = true;
      }
    }
    if (changed) {
      zip.file('docProps/core.xml', serializer.serializeToString(doc));
    }
  }

  const appFile = zip.file('docProps/app.xml');
  if (appFile) {
    const doc = parser.parseFromString(await appFile.async('string'), 'application/xml');
    const all = doc.getElementsByTagName('*');
    let changed = false;
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const local = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (APP_SENSITIVE_TAGS.has(local) && (el.textContent ?? '').trim().length > 0) {
        el.textContent = '';
        cleaned += 1;
        changed = true;
      }
    }
    if (changed) {
      zip.file('docProps/app.xml', serializer.serializeToString(doc));
    }
  }

  const customFile = zip.file('docProps/custom.xml');
  if (customFile) {
    const doc = parser.parseFromString(await customFile.async('string'), 'application/xml');
    const props = getElementsByLocalName(doc, 'property');
    let changed = false;
    for (const p of props) {
      const name = p.getAttribute('name') || '';
      if (options.preserveCustomKeys?.has(name)) continue;
      const firstChild = getFirstElementChild(p);
      if (firstChild) {
        if ((firstChild.textContent ?? '').trim().length > 0) {
          firstChild.textContent = '';
          cleaned += 1;
          changed = true;
        }
      } else if ((p.textContent ?? '').trim().length > 0) {
        p.textContent = '';
        cleaned += 1;
        changed = true;
      }
    }
    if (changed) {
      zip.file('docProps/custom.xml', serializer.serializeToString(doc));
    }
  }

  return cleaned;
}

/**
 * Write a non-sensitive snapshot UUID (`dm_snapshot_id`) into `docProps/custom.xml`,
 * ensuring `[Content_Types].xml` and `_rels/.rels` remain valid OOXML when custom.xml is newly created.
 */
export async function writeSnapshotIdToZip(zip: JSZip, snapshotId: string): Promise<void> {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const existing = zip.file('docProps/custom.xml');

  if (existing) {
    const doc = parser.parseFromString(await existing.async('string'), 'application/xml');
    const root = doc.documentElement;
    const props = getElementsByLocalName(doc, 'property');
    let maxPid = 1;
    let targetProp: Element | null = null;
    for (const p of props) {
      const pidNum = Number(p.getAttribute('pid') || '1');
      if (Number.isFinite(pidNum) && pidNum > maxPid) maxPid = pidNum;
      if (p.getAttribute('name') === DM_SNAPSHOT_PROP_NAME) {
        targetProp = p;
      }
    }
    if (targetProp) {
      const valNode = getFirstElementChild(targetProp);
      if (valNode) {
        valNode.textContent = snapshotId;
      } else {
        const lpwstr = doc.createElementNS(VTYPES_NS, 'vt:lpwstr');
        lpwstr.textContent = snapshotId;
        targetProp.appendChild(lpwstr);
      }
    } else if (root) {
      const prop = doc.createElementNS(CUSTOM_PROPS_NS, 'property');
      prop.setAttribute('fmtid', CUSTOM_FMTID);
      prop.setAttribute('pid', String(maxPid + 1));
      prop.setAttribute('name', DM_SNAPSHOT_PROP_NAME);
      const lpwstr = doc.createElementNS(VTYPES_NS, 'vt:lpwstr');
      lpwstr.textContent = snapshotId;
      prop.appendChild(lpwstr);
      root.appendChild(prop);
    }
    zip.file('docProps/custom.xml', serializer.serializeToString(doc));
    return;
  }

  // Create new docProps/custom.xml and register in [Content_Types].xml and _rels/.rels
  const customXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Properties xmlns="${CUSTOM_PROPS_NS}" xmlns:vt="${VTYPES_NS}">` +
    `<property fmtid="${CUSTOM_FMTID}" pid="2" name="${DM_SNAPSHOT_PROP_NAME}">` +
    `<vt:lpwstr>${snapshotId}</vt:lpwstr>` +
    `</property></Properties>`;
  zip.file('docProps/custom.xml', customXml);

  const ctFile = zip.file('[Content_Types].xml');
  if (ctFile) {
    const ctDoc = parser.parseFromString(await ctFile.async('string'), 'application/xml');
    const overrides = getElementsByLocalName(ctDoc, 'Override');
    const hasCustom = overrides.some((o) => o.getAttribute('PartName') === '/docProps/custom.xml');
    if (!hasCustom && ctDoc.documentElement) {
      const ns = ctDoc.documentElement.namespaceURI || 'http://schemas.openxmlformats.org/package/2006/content-types';
      const ov = ctDoc.createElementNS(ns, 'Override');
      ov.setAttribute('PartName', '/docProps/custom.xml');
      ov.setAttribute(
        'ContentType',
        'application/vnd.openxmlformats-officedocument.custom-properties+xml'
      );
      ctDoc.documentElement.appendChild(ov);
      zip.file('[Content_Types].xml', serializer.serializeToString(ctDoc));
    }
  }

  const relsFile = zip.file('_rels/.rels');
  if (relsFile) {
    const relsDoc = parser.parseFromString(await relsFile.async('string'), 'application/xml');
    const rels = getElementsByLocalName(relsDoc, 'Relationship');
    const hasCustomRel = rels.some((r) => (r.getAttribute('Target') || '').replace(/^\//, '') === 'docProps/custom.xml');
    if (!hasCustomRel && relsDoc.documentElement) {
      const usedIds = new Set(rels.map((r) => r.getAttribute('Id') || ''));
      let rId = 'rIdDmCustom';
      let n = 1;
      while (usedIds.has(rId)) {
        rId = `rIdDmCustom${n++}`;
      }
      const ns = relsDoc.documentElement.namespaceURI || 'http://schemas.openxmlformats.org/package/2006/relationships';
      const rel = relsDoc.createElementNS(ns, 'Relationship');
      rel.setAttribute('Id', rId);
      rel.setAttribute(
        'Type',
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties'
      );
      rel.setAttribute('Target', 'docProps/custom.xml');
      relsDoc.documentElement.appendChild(rel);
      zip.file('_rels/.rels', serializer.serializeToString(relsDoc));
    }
  }
}

/** Read non-sensitive `dm_snapshot_id` from `docProps/custom.xml` if present */
export async function readSnapshotIdFromZip(zip: JSZip): Promise<string | null> {
  const customFile = zip.file('docProps/custom.xml');
  if (!customFile) return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(await customFile.async('string'), 'application/xml');
  const props = getElementsByLocalName(doc, 'property');
  for (const p of props) {
    if (p.getAttribute('name') === DM_SNAPSHOT_PROP_NAME) {
      const val = (p.textContent ?? '').trim();
      return val || null;
    }
  }
  return null;
}

/** Detect uneditable embedded images, charts, and floating drawings inside a Word or Excel archive */
export function inspectUneditableMedia(
  zip: JSZip,
  prefix: 'word' | 'xl'
): Pick<HiddenAreaReport, 'mediaCount' | 'chartCount' | 'drawingCount'> {
  const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
  let mediaCount = 0;
  let chartCount = 0;
  let drawingCount = 0;

  const mediaRe = new RegExp(`^${prefix}/media/[^/]+$`, 'i');
  const chartRe = new RegExp(`^${prefix}/charts/chart\\d*\\.xml$`, 'i');
  const drawingRe = new RegExp(`^${prefix}/drawings/drawing\\d*\\.xml$`, 'i');

  for (const p of paths) {
    if (mediaRe.test(p)) mediaCount += 1;
    else if (chartRe.test(p)) chartCount += 1;
    else if (drawingRe.test(p)) drawingCount += 1;
  }

  return { mediaCount, chartCount, drawingCount };
}
