import { DOMParser as XmlDomParser, XMLSerializer as XmlDomSerializer } from '@xmldom/xmldom';

let installed = false;

/**
 * Install pure-JS XML DOMParser & XMLSerializer on globalThis when running in Node.js,
 * enabling docxProcessor / xlsxProcessor / ooxmlUtils to run identically outside browsers.
 */
export function ensureNodeDomGlobals(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    DOMParser?: unknown;
    XMLSerializer?: unknown;
  };
  if (typeof g.DOMParser === 'undefined') {
    g.DOMParser = XmlDomParser;
  }
  if (typeof g.XMLSerializer === 'undefined') {
    g.XMLSerializer = XmlDomSerializer;
  }
}
