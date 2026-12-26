/**
 * QR codes as inline SVG (the idea remote_control, part-settings, The QR codes; Decisions TD-2): a text — a remote
 * control URL, the certificate authority's install URL — as an SVG string the Status Page card shows, on the bundled
 * `qrcode-generator` library (MIT, no dependencies).
 *
 * - {@link qrMatrix}: the code's modules (`true` dark), the smallest version for the text at the error correction
 *   level; texts are encoded as UTF-8 bytes.
 * - {@link qrSvg}: the SVG: a white square with the quiet zone, the dark modules as one path, a title for screen
 *   readers.
 *
 * Pure and vscode-free. Tested in `__tests__/qrSvg.test.ts`, which decodes the output back to its text.
 */

import qrcode = require('qrcode-generator');

/** The error correction level: M (15 %) by default — the codes are shown on a screen, not printed. */
export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

/** UTF-8 bytes of a text, as the library's byte mode takes them (one char code per byte). */
function utf8Bytes(text: string): number[] {
    return [...Buffer.from(text, 'utf8')];
}

/** The modules of the QR code of `text` (row by row, `true` dark). */
export function qrMatrix(text: string, ecc: QrErrorCorrection = 'M'): boolean[][] {
    const previous = qrcode.stringToBytes;
    qrcode.stringToBytes = utf8Bytes;
    try {
        const code = qrcode(0, ecc);
        code.addData(text, 'Byte');
        code.make();
        const n = code.getModuleCount();
        return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => code.isDark(r, c)));
    } finally {
        qrcode.stringToBytes = previous;
    }
}

function escapeXml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Options of {@link qrSvg}. */
export interface QrSvgOptions {
    /** The size of one module in pixels. Default 4. */
    cell?: number;
    /** The quiet zone in modules. Default 4 (the standard's). */
    margin?: number;
    ecc?: QrErrorCorrection;
    /** The accessible name (default: the text). */
    title?: string;
    /** A class on the `<svg>`. */
    className?: string;
}

/** The QR code of `text` as an inline SVG string. */
export function qrSvg(text: string, opts: QrSvgOptions = {}): string {
    const matrix = qrMatrix(text, opts.ecc ?? 'M');
    const margin = opts.margin ?? 4;
    const cell = opts.cell ?? 4;
    const size = matrix.length + margin * 2;
    let path = '';
    matrix.forEach((row, r) => {
        row.forEach((dark, c) => { if (dark) { path += `M${c + margin} ${r + margin}h1v1h-1z`; } });
    });
    const title = escapeXml(opts.title ?? text);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * cell}" height="${size * cell}" role="img" aria-label="${title}" shape-rendering="crispEdges"${opts.className ? ` class="${escapeXml(opts.className)}"` : ''}>`
        + `<title>${title}</title><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
}
