/**
 * QR codes as inline SVG (src/utils/qrSvg.ts): the SVG drawn, then rasterised from its own path and decoded back with
 * `jsqr` (a decoder independent of the encoder).
 *
 *   QRS-1 a known text: a well-formed SVG of the expected module count (21 for version 1, plus the quiet zone), the
 *         title escaped
 *   QRS-2 the SVG decodes back to its text: the remote control's URLs, the authority's install URL, a long URL, a
 *         non-ASCII text (UTF-8)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';

import { qrMatrix, qrSvg } from '../qrSvg.js';

/** Decode an SVG of qrSvg: its path's unit squares painted into an RGBA image, read by jsQR. */
function decode(svg: string): string | undefined {
    const size = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)![1]);
    const px = 6;
    const w = size * px;
    const data = new Uint8ClampedArray(w * w * 4).fill(255);
    const path = /<path d="([^"]*)"/.exec(svg)![1];
    for (const m of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
        const x0 = Number(m[1]) * px;
        const y0 = Number(m[2]) * px;
        for (let y = y0; y < y0 + px; y++) {
            for (let x = x0; x < x0 + px; x++) {
                const i = (y * w + x) * 4;
                data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
            }
        }
    }
    return jsQR(data, w, w)?.data;
}

describe('QR codes as SVG', () => {
    test('QRS-1: the SVG', () => {
        assert.equal(qrMatrix('hello').length, 21, 'version 1');
        const svg = qrSvg('hello', { cell: 3, title: 'a <b> & "c"', className: 'qr' });
        assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 29 29" width="87" height="87" role="img" aria-label="a &lt;b&gt; &amp; &quot;c&quot;" shape-rendering="crispEdges" class="qr">/);
        assert.match(svg, /<title>a &lt;b&gt; &amp; &quot;c&quot;<\/title><rect width="29" height="29" fill="#ffffff"\/><path d="(M\d+ \d+h1v1h-1z)+" fill="#000000"\/><\/svg>$/);
        assert.equal(qrSvg('x', { margin: 0 }).includes('viewBox="0 0 21 21"'), true);
        assert.notDeepEqual(qrMatrix('https://192.168.68.52:19400/'), qrMatrix('https://192.168.68.52:19401/'));
    });

    test('QRS-2: decoded back to its text', () => {
        for (const text of [
            'http://localhost:19400/',
            'https://192.168.68.52:19400/',
            'http://10.8.0.7:19401/ca.crt',
            `https://192.168.68.52:19400/w/abcdef12_34567890/qaPanel?ask=${'x'.repeat(120)}`,
            'Grüße aus Köln — ✓',
        ]) {
            assert.equal(decode(qrSvg(text)), text, text);
        }
    });
});
