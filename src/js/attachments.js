// js/attachments.js
// Client-side Canvas image resampler, zero-dependency ZIP/OOXML parser (DOCX/PPTX/XLSX),
// multimodal PDF text + visual page extractor, binary guard, and attachment tray rendering.

import { uid, formatSize } from './state.js';
import { t } from './i18n.js';

const MAX_ZIP_ENTRIES = 500;
const MAX_XML_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_MEDIA_BYTES = 15 * 1024 * 1024;
const MAX_DOC_IMAGES = 12;
const DOC_IMAGE_MAX_DIM = 1024;
const DOC_IMAGE_JPEG_QUALITY = 0.74;
const MIN_OOXML_MEDIA_BYTES = 4096;
const MIN_OOXML_IMAGE_PX = 96;
const PDF_SCANNED_TEXT_THRESHOLD = 80;

export function isDecorativeImageDims(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 || h <= 0) return true;
  if (w < MIN_OOXML_IMAGE_PX && h < MIN_OOXML_IMAGE_PX) return true;
  const minSide = Math.min(w, h);
  const maxSide = Math.max(w, h);
  if (minSide < 48 && maxSide / Math.max(1, minSide) > 8) return true;
  return false;
}

const SUPPORTED_MEDIA_EXT = /\.(png|jpe?g|webp|gif)$/i;
const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function decodeXmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseXmlDom(xml) {
  if (typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return null;
    return doc;
  } catch (_) {
    return null;
  }
}

function extractInlineRunsRegex(fragment, textTagPattern, brTagPattern, tabTagPattern) {
  let out = '';
  const combined = new RegExp(`(<(?:\\w+:)?${textTagPattern}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${textTagPattern}>)|(<(?:\\w+:)?${brTagPattern}\\b[^>]*\\/?>)|(<(?:\\w+:)?${tabTagPattern}\\b[^>]*\\/?>)`, 'g');
  let m;
  while ((m = combined.exec(fragment)) !== null) {
    if (m[2] !== undefined) out += decodeXmlEntities(m[2]);
    else if (m[3]) out += '\n';
    else if (m[4]) out += '\t';
  }
  return out;
}

function extractDocxParagraphDom(pEl) {
  let out = '';
  const walk = (node) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 1) continue;
      const ln = child.localName;
      if (ln === 't') out += child.textContent || '';
      else if (ln === 'tab') out += '\t';
      else if (ln === 'br' || ln === 'cr') out += '\n';
      else walk(child);
    }
  };
  walk(pEl);
  return out.trim();
}

export function extractDocxXmlText(xml) {
  const doc = parseXmlDom(xml);
  const blocks = [];

  if (doc) {
    const body = doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement;
    for (const child of body.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (child.localName === 'p') {
        const line = extractDocxParagraphDom(child);
        if (line) blocks.push(line);
      } else if (child.localName === 'tbl') {
        const rows = child.getElementsByTagNameNS('*', 'tr');
        for (const tr of rows) {
          const cells = [];
          for (const cellNode of tr.childNodes || []) {
            if (cellNode.nodeType !== 1 || cellNode.localName !== 'tc') continue;
            const ps = cellNode.getElementsByTagNameNS('*', 'p');
            const cellParts = [];
            for (const p of ps) {
              const txt = extractDocxParagraphDom(p);
              if (txt) cellParts.push(txt);
            }
            cells.push(cellParts.join(' '));
          }
          if (cells.some(Boolean)) blocks.push(`| ${cells.join(' | ')} |`);
        }
      }
    }
    return blocks.join('\n\n');
  }

  // Pure-JS XML fallback (for non-DOM test runtimes)
  const blockRe = /<(?:\w+:)?(tbl|p)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/g;
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    if (m[1] === 'p') {
      const text = extractInlineRunsRegex(m[2], 't', '(?:br|cr)', 'tab').trim();
      if (text) blocks.push(text);
    } else if (m[1] === 'tbl') {
      const rowRe = /<(?:\w+:)?tr\b[^>]*>([\s\S]*?)<\/(?:\w+:)?tr>/g;
      let rm;
      while ((rm = rowRe.exec(m[2])) !== null) {
        const cells = [];
        const cellRe = /<(?:\w+:)?tc\b[^>]*>([\s\S]*?)<\/(?:\w+:)?tc>/g;
        let cm;
        while ((cm = cellRe.exec(rm[1])) !== null) {
          const parts = [];
          const pRe = /<(?:\w+:)?p\b[^>]*>([\s\S]*?)<\/(?:\w+:)?p>/g;
          let pm;
          while ((pm = pRe.exec(cm[1])) !== null) {
            const txt = extractInlineRunsRegex(pm[1], 't', '(?:br|cr)', 'tab').trim();
            if (txt) parts.push(txt);
          }
          cells.push(parts.join(' '));
        }
        if (cells.some(Boolean)) blocks.push(`| ${cells.join(' | ')} |`);
      }
    }
  }
  return blocks.join('\n\n');
}

export function extractPptxSlideText(xml) {
  const doc = parseXmlDom(xml);
  const lines = [];

  if (doc) {
    const paragraphs = doc.getElementsByTagNameNS('*', 'p');
    for (const p of paragraphs) {
      let line = '';
      const walk = (node) => {
        for (const child of node.childNodes || []) {
          if (child.nodeType !== 1) continue;
          const ln = child.localName;
          if (ln === 't') line += child.textContent || '';
          else if (ln === 'br') line += '\n';
          else walk(child);
        }
      };
      walk(p);
      const trimmed = line.trim();
      if (trimmed) lines.push(trimmed);
    }
    return lines.join('\n');
  }

  const pRe = /<(?:\w+:)?p\b[^>]*>([\s\S]*?)<\/(?:\w+:)?p>/g;
  let m;
  while ((m = pRe.exec(xml)) !== null) {
    const trimmed = extractInlineRunsRegex(m[1], 't', 'br', 'tab').trim();
    if (trimmed) lines.push(trimmed);
  }
  return lines.join('\n');
}

function extractXlsxSharedStrings(xml) {
  if (!xml) return [];
  const doc = parseXmlDom(xml);
  const strings = [];

  if (doc) {
    const sis = doc.getElementsByTagNameNS('*', 'si');
    for (const si of sis) {
      let txt = '';
      const ts = si.getElementsByTagNameNS('*', 't');
      for (const tNode of ts) txt += tNode.textContent || '';
      strings.push(txt);
    }
    return strings;
  }

  const siRe = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    strings.push(extractInlineRunsRegex(m[1], 't', 'br', 'tab'));
  }
  return strings;
}

function extractXlsxWorkbookSheets(xml) {
  if (!xml) return [];
  const doc = parseXmlDom(xml);
  const names = [];

  if (doc) {
    const sheets = doc.getElementsByTagNameNS('*', 'sheet');
    for (const s of sheets) {
      names.push(s.getAttribute('name') || '');
    }
    return names;
  }

  const sheetRe = /<(?:\w+:)?sheet\b[^>]*\bname="([^"]*)"[^>]*\/?>/g;
  let m;
  while ((m = sheetRe.exec(xml)) !== null) {
    names.push(decodeXmlEntities(m[1]));
  }
  return names;
}

function extractXlsxSheetRows(xml, sharedStrings = []) {
  const doc = parseXmlDom(xml);
  const rowsOut = [];

  if (doc) {
    const rows = doc.getElementsByTagNameNS('*', 'row');
    for (const r of rows) {
      const cells = [];
      for (const c of r.getElementsByTagNameNS('*', 'c')) {
        const type = c.getAttribute('t') || '';
        let val = '';
        if (type === 'inlineStr') {
          const ts = c.getElementsByTagNameNS('*', 't');
          for (const tNode of ts) val += tNode.textContent || '';
        } else {
          const vNode = c.getElementsByTagNameNS('*', 'v')[0];
          const raw = vNode ? (vNode.textContent || '') : '';
          if (type === 's') {
            const idx = parseInt(raw, 10);
            val = (!isNaN(idx) && sharedStrings[idx] !== undefined) ? sharedStrings[idx] : '';
          } else {
            val = raw;
          }
        }
        cells.push(String(val).replace(/\r?\n/g, ' ').trim());
      }
      if (cells.some(Boolean)) rowsOut.push(`| ${cells.join(' | ')} |`);
    }
    return rowsOut.join('\n');
  }

  const rowRe = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rm;
  while ((rm = rowRe.exec(xml)) !== null) {
    const cells = [];
    const cellRe = /<(?:\w+:)?c\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?c>/g;
    let cm;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      const tMatch = attrs.match(/\bt="([^"]*)"/);
      const type = tMatch ? tMatch[1] : '';
      let val = '';
      if (type === 'inlineStr') {
        val = extractInlineRunsRegex(inner, 't', 'br', 'tab');
      } else {
        const vMatch = inner.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/);
        const raw = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (type === 's') {
          const idx = parseInt(raw, 10);
          val = (!isNaN(idx) && sharedStrings[idx] !== undefined) ? sharedStrings[idx] : '';
        } else {
          val = raw;
        }
      }
      cells.push(String(val).replace(/\r?\n/g, ' ').trim());
    }
    if (cells.some(Boolean)) rowsOut.push(`| ${cells.join(' | ')} |`);
  }
  return rowsOut.join('\n');
}

function compareNaturalPaths(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function isLikelyBinary(uint8) {
  if (!uint8 || uint8.byteLength === 0) return false;
  const sampleLen = Math.min(uint8.byteLength, 4096);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = uint8[i];
    if (b === 0x00) return true;
    if (b < 0x09 || (b >= 0x0e && b <= 0x1f)) controlCount++;
  }
  return controlCount / sampleLen > 0.2;
}

export function parseZipCentralDirectory(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('utf-8');

  if (bytes.byteLength < 22) {
    throw new Error('Invalid ZIP archive: file too small');
  }

  // Scan backwards for End of Central Directory (0x06054b50)
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: missing central directory signature');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`);
  }

  const entries = [];
  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupted central directory header');
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) {
      throw new Error('Invalid ZIP archive: truncated entry name');
    }
    const name = dec.decode(bytes.subarray(nameStart, nameEnd));
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    offset = nameEnd + extraLen + commentLen;
  }
  return { bytes, entries };
}

export async function readZipEntryBytes(bytes, entry, maxUncompressed = MAX_XML_ENTRY_BYTES) {
  if (!entry) throw new Error('ZIP entry missing');
  if (entry.uncompressedSize > maxUncompressed) {
    throw new Error(`ZIP entry "${entry.name}" exceeds size limit`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lh = entry.localHeaderOffset;
  if (lh + 30 > bytes.byteLength || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error(`Invalid ZIP local header for "${entry.name}"`);
  }
  const localNameLen = view.getUint16(lh + 26, true);
  const localExtraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new Error(`Truncated ZIP entry data for "${entry.name}"`);
  }

  const rawSlice = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    if (rawSlice.byteLength > maxUncompressed) {
      throw new Error(`ZIP entry "${entry.name}" exceeds size limit`);
    }
    return rawSlice;
  }

  if (entry.method !== 8) {
    throw new Error(`Unsupported ZIP compression method (${entry.method}) for "${entry.name}"`);
  }

  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser does not support DecompressionStream deflate-raw');
  }

  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = writer.write(rawSlice).then(() => writer.close());
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxUncompressed) {
      try { await reader.cancel(); } catch (_) {}
      throw new Error(`Decompressed ZIP entry "${entry.name}" exceeds safety limit`);
    }
    chunks.push(value);
  }
  await writePromise;

  const out = new Uint8Array(total);
  let pos = 0;
  for (const ch of chunks) {
    out.set(ch, pos);
    pos += ch.byteLength;
  }
  return out;
}

async function readZipEntryText(bytes, entry) {
  const out = await readZipEntryBytes(bytes, entry, MAX_XML_ENTRY_BYTES);
  return new TextDecoder('utf-8').decode(out);
}

async function extractMediaImagesFromZip(bytes, entries, mediaPrefix, docName, canVision) {
  if (!canVision) return [];
  const mediaEntries = entries
    .filter((e) => e.name.startsWith(mediaPrefix) && SUPPORTED_MEDIA_EXT.test(e.name))
    .toSorted((a, b) => compareNaturalPaths(a.name, b.name));

  const extracted = [];
  let totalMediaBytes = 0;
  for (const entry of mediaEntries) {
    if (extracted.length >= MAX_DOC_IMAGES) break;
    if (entry.uncompressedSize < MIN_OOXML_MEDIA_BYTES) continue;
    if (totalMediaBytes + entry.uncompressedSize > MAX_TOTAL_MEDIA_BYTES) continue;

    try {
      const imgBytes = await readZipEntryBytes(bytes, entry, MAX_TOTAL_MEDIA_BYTES);
      totalMediaBytes += imgBytes.byteLength;
      const extMatch = entry.name.match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
      const mime = MIME_BY_EXT[ext] || 'image/png';
      const baseName = entry.name.split('/').pop() || `image.${ext}`;
      const blob = new Blob([imgBytes], { type: mime });
      const processed = await ImageProcessor.processBlob(blob, `${docName} · ${baseName}`, {
        maxDimension: DOC_IMAGE_MAX_DIM,
        quality: DOC_IMAGE_JPEG_QUALITY,
      });
      if (isDecorativeImageDims(processed.originalWidth || processed.width, processed.originalHeight || processed.height)) {
        continue;
      }
      extracted.push(processed);
    } catch (_) {
      // Skip unreadable/unsupported embedded media gracefully
    }
  }
  return extracted;
}

export const ImageProcessor = {
  MAX_DIMENSION: 1600,
  JPEG_QUALITY: 0.82,
  MAX_FILE_SIZE_MB: 15,

  processBlob(blob, name = 'image.jpg', opts = {}) {
    const maxDim = opts.maxDimension || this.MAX_DIMENSION;
    const quality = opts.quality !== undefined ? opts.quality : this.JPEG_QUALITY;
    return new Promise((resolve, reject) => {
      if (!blob || !blob.type || blob.type.indexOf('image/') !== 0) {
        return reject(new Error(t('attachments.invalidImageFormat')));
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const originalWidth = img.naturalWidth || img.width;
          const originalHeight = img.naturalHeight || img.height;
          let w = originalWidth;
          let h = originalHeight;

          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, w, h);
          }

          const isSmallPng = blob.type === 'image/png' && blob.size < 250 * 1024;
          const mime = isSmallPng ? 'image/png' : 'image/jpeg';
          const dataUrl = canvas.toDataURL(mime, quality);
          canvas.width = 0;
          canvas.height = 0;

          const head = dataUrl.indexOf(',');
          const b64Len = dataUrl.length - (head >= 0 ? head + 1 : 0);
          const compSize = Math.round((b64Len * 3) / 4);

          resolve({
            id: uid(),
            type: 'image',
            name: name || 'image.jpg',
            ext: (name || '').split('.').pop().toLowerCase() || (mime === 'image/png' ? 'png' : 'jpg'),
            mimeType: mime,
            dataUrl: dataUrl,
            width: w,
            height: h,
            originalWidth,
            originalHeight,
            originalSize: blob.size,
            size: compSize,
          });
        };
        img.onerror = () => reject(new Error(t('attachments.imageDecodeError')));
        img.src = e.target.result;
      };
      reader.onerror = () => reject(new Error(t('attachments.imageReadError')));
      reader.readAsDataURL(blob);
    });
  },

  processFile(file) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) {
      return Promise.reject(new Error(t('attachments.invalidImageFormat')));
    }
    if (file.size > this.MAX_FILE_SIZE_MB * 1024 * 1024) {
      return Promise.reject(new Error(t('attachments.imageTooLarge', { max: this.MAX_FILE_SIZE_MB })));
    }
    return this.processBlob(file, file.name || 'image.jpg', {
      maxDimension: this.MAX_DIMENSION,
      quality: this.JPEG_QUALITY,
    });
  },
};

export const FileTextExtractor = {
  MAX_CHARS: 100000,
  MAX_FILE_SIZE_MB: 10,
  MAX_DOC_SIZE_MB: 20,

  isImageFile(file) {
    if (file.type && file.type.indexOf('image/') === 0) return true;
    const ext = (file.name || '').split('.').pop().toLowerCase();
    return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].indexOf(ext) !== -1;
  },

  finalizeExtractedText(raw) {
    let text = raw || '';
    let truncated = false;
    if (text.length > this.MAX_CHARS) {
      text = text.slice(0, this.MAX_CHARS) + '\n\n' + t('attachments.truncatedText', { max: this.MAX_CHARS.toLocaleString() });
      truncated = true;
    }
    return { text, truncated, lines: text ? text.split('\n').length : 0 };
  },

  processFile(file, opts = {}) {
    const ext = (file.name || '').split('.').pop().toLowerCase();
    const isRichDoc = ['pdf', 'docx', 'pptx', 'xlsx'].includes(ext);
    const sizeCapMb = isRichDoc ? this.MAX_DOC_SIZE_MB : this.MAX_FILE_SIZE_MB;

    if (file.size > sizeCapMb * 1024 * 1024) {
      return Promise.reject(new Error(t('attachments.fileTooLarge', { max: sizeCapMb })));
    }
    if (['doc', 'ppt', 'xls'].includes(ext)) {
      return Promise.reject(new Error(t('attachments.unsupportedLegacyOffice', { ext })));
    }
    if (ext === 'pdf') return this.extractPdf(file, opts);
    if (ext === 'docx') return this.extractDocx(file, opts);
    if (ext === 'pptx') return this.extractPptx(file, opts);
    if (ext === 'xlsx') return this.extractXlsx(file, opts);
    return this.extractPlainText(file, ext);
  },

  async extractPlainText(file, ext) {
    const headerBuf = await file.slice(0, 4096).arrayBuffer();
    if (isLikelyBinary(new Uint8Array(headerBuf))) {
      throw new Error(t('attachments.unsupportedBinary', { ext: ext || 'bin' }));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const { text, truncated, lines } = this.finalizeExtractedText(e.target.result || '');
        resolve({
          id: uid(),
          type: 'file',
          name: file.name,
          ext: ext || 'txt',
          text,
          lines,
          chars: text.length,
          size: file.size,
          truncated,
        });
      };
      reader.onerror = () => reject(new Error(t('attachments.fileReadError')));
      reader.readAsText(file, 'utf-8');
    });
  },

  async extractDocx(file, { canVision = false } = {}) {
    try {
      const buf = await file.arrayBuffer();
      const { bytes, entries } = parseZipCentralDirectory(buf);
      const docEntry = entries.find((e) => e.name === 'word/document.xml');
      if (!docEntry) {
        throw new Error(t('attachments.docParseError'));
      }
      const docXml = await readZipEntryText(bytes, docEntry);
      const rawText = extractDocxXmlText(docXml);
      const { text, truncated, lines } = this.finalizeExtractedText(rawText);
      const extractedImages = await extractMediaImagesFromZip(bytes, entries, 'word/media/', file.name, canVision);
      return {
        id: uid(),
        type: 'file',
        name: file.name,
        ext: 'docx',
        text,
        lines,
        chars: text.length,
        size: file.size,
        truncated,
        ...(extractedImages.length ? { extractedImages } : {}),
      };
    } catch (err) {
      throw new Error(err && err.message ? err.message : t('attachments.docParseError'));
    }
  },

  async extractPptx(file, { canVision = false } = {}) {
    try {
      const buf = await file.arrayBuffer();
      const { bytes, entries } = parseZipCentralDirectory(buf);
      const slideEntries = entries
        .map((entry) => {
          const m = entry.name.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
          return m ? { entry, num: parseInt(m[1], 10) } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.num - b.num);

      if (!slideEntries.length) {
        throw new Error(t('attachments.docParseError'));
      }

      const notesByNum = new Map();
      for (const entry of entries) {
        const m = entry.name.match(/^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i);
        if (m) notesByNum.set(parseInt(m[1], 10), entry);
      }

      const slideBlocks = [];
      for (const { entry, num } of slideEntries) {
        const slideXml = await readZipEntryText(bytes, entry);
        const slideText = extractPptxSlideText(slideXml);
        let block = `${t('attachments.pptxSlideHeader', { slide: num })}\n${slideText}`;
        const notesEntry = notesByNum.get(num);
        if (notesEntry) {
          const notesXml = await readZipEntryText(bytes, notesEntry);
          const notesText = extractPptxSlideText(notesXml);
          if (notesText) block += `\n[Notes]: ${notesText}`;
        }
        slideBlocks.push(block);
      }

      const { text, truncated, lines } = this.finalizeExtractedText(slideBlocks.join('\n\n'));
      const extractedImages = await extractMediaImagesFromZip(bytes, entries, 'ppt/media/', file.name, canVision);
      return {
        id: uid(),
        type: 'file',
        name: file.name,
        ext: 'pptx',
        text,
        lines,
        chars: text.length,
        size: file.size,
        pages: slideEntries.length,
        truncated,
        ...(extractedImages.length ? { extractedImages } : {}),
      };
    } catch (err) {
      throw new Error(err && err.message ? err.message : t('attachments.docParseError'));
    }
  },

  async extractXlsx(file, { canVision = false } = {}) {
    try {
      const buf = await file.arrayBuffer();
      const { bytes, entries } = parseZipCentralDirectory(buf);
      const sharedEntry = entries.find((e) => e.name === 'xl/sharedStrings.xml');
      const sharedStrings = sharedEntry ? extractXlsxSharedStrings(await readZipEntryText(bytes, sharedEntry)) : [];

      const wbEntry = entries.find((e) => e.name === 'xl/workbook.xml');
      const sheetNames = wbEntry ? extractXlsxWorkbookSheets(await readZipEntryText(bytes, wbEntry)) : [];

      const sheetEntries = entries
        .map((entry) => {
          const m = entry.name.match(/^xl\/worksheets\/sheet(\d+)\.xml$/i);
          return m ? { entry, num: parseInt(m[1], 10) } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.num - b.num);

      if (!sheetEntries.length) {
        throw new Error(t('attachments.docParseError'));
      }

      const sheetBlocks = [];
      for (let i = 0; i < sheetEntries.length; i++) {
        const { entry, num } = sheetEntries[i];
        const sheetXml = await readZipEntryText(bytes, entry);
        const rowsText = extractXlsxSheetRows(sheetXml, sharedStrings);
        if (!rowsText) continue;
        const displayName = sheetNames[i] || `Sheet${num}`;
        sheetBlocks.push(`${t('attachments.xlsxSheetHeader', { name: displayName })}\n${rowsText}`);
      }

      const { text, truncated, lines } = this.finalizeExtractedText(sheetBlocks.join('\n\n'));
      const extractedImages = await extractMediaImagesFromZip(bytes, entries, 'xl/media/', file.name, canVision);
      return {
        id: uid(),
        type: 'file',
        name: file.name,
        ext: 'xlsx',
        text,
        lines,
        chars: text.length,
        size: file.size,
        truncated,
        ...(extractedImages.length ? { extractedImages } : {}),
      };
    } catch (err) {
      throw new Error(err && err.message ? err.message : t('attachments.docParseError'));
    }
  },

  extractPdf(file, { canVision = false } = {}) {
    return new Promise((resolve, reject) => {
      const doParse = async (pdfjs) => {
        let pdf = null;
        try {
          const arrayBuf = await file.arrayBuffer();
          const typedarray = new Uint8Array(arrayBuf);
          pdf = await pdfjs.getDocument(typedarray).promise;
          const maxPages = Math.min(pdf.numPages, 60);
          const ops = pdfjs.OPS || {};
          const imageOps = new Set(
            [
              ops.paintImageXObject,
              ops.paintInlineImageXObject,
              ops.paintJpegXObject,
              ops.paintImageMaskXObject,
            ].filter((v) => v !== undefined)
          );

          const pagesText = [];
          const extractedImages = [];
          const canRenderCanvas = canVision && typeof document !== 'undefined' && typeof document.createElement === 'function';

          for (let i = 1; i <= maxPages; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            let pageText = '';
            for (const item of (content && content.items) || []) {
              pageText += item.str || '';
              pageText += item.hasEOL ? '\n' : ' ';
            }
            const trimmedText = pageText.trim();
            pagesText.push(`${t('attachments.pdfPageHeader', { page: i })}\n${trimmedText}`);

            if (canRenderCanvas && extractedImages.length < MAX_DOC_IMAGES && typeof page.render === 'function') {
              let hasImageOp = false;
              if (imageOps.size > 0 && typeof page.getOperatorList === 'function') {
                try {
                  const opList = await page.getOperatorList();
                  const fnArray = (opList && opList.fnArray) || [];
                  hasImageOp = fnArray.some((fn) => imageOps.has(fn));
                } catch (_) {}
              }
              const isVisualPage = hasImageOp || trimmedText.length < PDF_SCANNED_TEXT_THRESHOLD;
              if (isVisualPage) {
                try {
                  const baseVp = page.getViewport({ scale: 1 });
                  const longest = Math.max(baseVp.width || 1, baseVp.height || 1);
                  const scale = Math.min(2, DOC_IMAGE_MAX_DIM / longest);
                  const viewport = page.getViewport({ scale });
                  const canvas = document.createElement('canvas');
                  canvas.width = Math.max(1, Math.round(viewport.width));
                  canvas.height = Math.max(1, Math.round(viewport.height));
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    await page.render({ canvasContext: ctx, viewport }).promise;
                    const dataUrl = canvas.toDataURL('image/jpeg', DOC_IMAGE_JPEG_QUALITY);
                    const imgW = canvas.width;
                    const imgH = canvas.height;
                    canvas.width = 0;
                    canvas.height = 0;
                    const head = dataUrl.indexOf(',');
                    const b64Len = dataUrl.length - (head >= 0 ? head + 1 : 0);
                    extractedImages.push({
                      id: uid(),
                      type: 'image',
                      name: `${file.name} (p.${i})`,
                      ext: 'jpg',
                      mimeType: 'image/jpeg',
                      dataUrl,
                      width: imgW,
                      height: imgH,
                      size: Math.round((b64Len * 3) / 4),
                    });
                  }
                } catch (_) {
                  // Continue extracting remaining pages even if a single page fails to render
                }
              }
            }
          }

          let rawText = pagesText.join('\n\n');
          const hasMeaningfulText = pagesText.some((p) => p.split('\n').slice(1).join('').trim().length > 0);
          if (!hasMeaningfulText && extractedImages.length > 0) {
            rawText = t('attachments.scannedPdfPlaceholder', { count: extractedImages.length });
          }

          let truncated = false;
          if (rawText.length > this.MAX_CHARS) {
            rawText = rawText.slice(0, this.MAX_CHARS) + '\n\n' + t('attachments.truncatedPdf', { max: this.MAX_CHARS.toLocaleString() });
            truncated = true;
          }

          resolve({
            id: uid(),
            type: 'file',
            name: file.name,
            ext: 'pdf',
            text: rawText,
            lines: rawText.split('\n').length,
            chars: rawText.length,
            size: file.size,
            pages: pdf.numPages,
            truncated,
            ...(extractedImages.length ? { extractedImages } : {}),
          });
        } catch (err) {
          reject(err);
        } finally {
          if (pdf && typeof pdf.destroy === 'function') {
            pdf.destroy().catch(() => {});
          }
        }
      };

      if (window.pdfjsLib) {
        doParse(window.pdfjsLib);
      } else {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
        s.integrity = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';
        s.crossOrigin = 'anonymous';
        s.onload = () => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          doParse(window.pdfjsLib);
        };
        s.onerror = () => reject(new Error(t('attachments.pdfJsError')));
        document.head.appendChild(s);
      }
    });
  },
};

export function renderAttachmentsTray(pendingAttachments, trayEl, onRemove, onOpenLightbox) {
  trayEl.replaceChildren();
  if (!pendingAttachments.length) return;

  pendingAttachments.forEach((att, idx) => {
    let card;
    if (att.type === 'image') {
      card = document.createElement('div');
      card.className = 'attachment-card';
      const picBtn = document.createElement('button');
      picBtn.type = 'button';
      picBtn.className = 'attachment-thumb-btn';
      picBtn.setAttribute('aria-label', `${att.name} (${formatSize(att.size)})`);
      const pic = document.createElement('img');
      pic.src = att.dataUrl;
      pic.alt = att.name;
      pic.title = `${att.name} (${formatSize(att.size)})`;
      picBtn.appendChild(pic);
      picBtn.addEventListener('click', () => {
        if (typeof onOpenLightbox === 'function') onOpenLightbox(att.dataUrl);
      });
      card.appendChild(picBtn);
    } else {
      card = document.createElement('div');
      card.className = 'attachment-file-card';
      const badge = document.createElement('div');
      badge.className = 'file-icon-badge';
      badge.textContent = (att.ext || 'FILE').slice(0, 4).toUpperCase();

      const metaCol = document.createElement('div');
      metaCol.className = 'file-meta-col';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-name-text';
      nameSpan.textContent = att.name;
      nameSpan.title = att.name;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'file-size-text';
      const imgCount = Array.isArray(att.extractedImages) ? att.extractedImages.length : 0;
      sizeSpan.textContent = formatSize(att.size)
        + (att.lines ? ` · ${t('chat.linesCount', { count: att.lines })}` : '')
        + (imgCount > 0 ? ` · ${t('attachments.extractedImagesCount', { count: imgCount })}` : '');

      metaCol.appendChild(nameSpan);
      metaCol.appendChild(sizeSpan);
      card.appendChild(badge);
      card.appendChild(metaCol);
    }

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'attachment-del';
    del.textContent = '×';
    del.title = t('attachments.removeTooltip');
    del.setAttribute('aria-label', t('attachments.removeTooltip'));
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onRemove === 'function') onRemove(idx);
    });

    card.appendChild(del);
    trayEl.appendChild(card);
  });
}

export function processIncomingFiles(fileList, currentAttachments, canVision, onToast) {
  if (!fileList || !fileList.length) return Promise.resolve([]);
  let files = Array.from(fileList);

  if (currentAttachments.length + files.length > 8) {
    if (onToast) onToast(t('attachments.maxFiles'), 'info');
    files = files.slice(0, 8 - currentAttachments.length);
  }

  const MAX_SANDBOX_RAW_FILE_BYTES = 4 * 1024 * 1024;
  const attachRawRef = (item, file) => {
    if (item && file && typeof file.size === 'number' && file.size <= MAX_SANDBOX_RAW_FILE_BYTES) {
      item._rawFile = file;
    }
    return item;
  };

  const tasks = files.map((file) => {
    if (FileTextExtractor.isImageFile(file)) {
      if (!canVision) {
        if (onToast) onToast(t('attachments.unsupportedImage', { name: file.name }), 'info');
        return Promise.resolve(null);
      }
      return ImageProcessor.processFile(file)
        .then((item) => attachRawRef(item, file))
        .catch((err) => {
          if (onToast) onToast(t('attachments.imageFail', { name: file.name, error: err.message }), 'error');
          return null;
        });
    } else {
      return FileTextExtractor.processFile(file, { canVision })
        .then((item) => attachRawRef(item, file))
        .catch((err) => {
          if (onToast) onToast(t('attachments.fileFail', { name: file.name, error: err.message }), 'error');
          return null;
        });
    }
  });

  return Promise.all(tasks).then((results) => results.filter(Boolean));
}
