// What the globe shows: which countries the filters let through, which of them
// are coloured, and the photos they wear. The drawing is in globe.js.

import { state, passesFilters, isOwned } from './state.js';
import { getGeoFeatures, getCodeForFeature } from './geo.js';
import { canonicalCode, filterEntry } from './countries.js';
import { countryRowEls } from './list.js';
import { getCountryBackgroundId } from './layouts.js';
import { mapFillThumbUrl, releaseMapFillUrls, fetchFullImageBlob } from './cache.js';

// ---------- the countries ----------
// Every country in the world, owned or not: the globe, the list, the search and
// the info panel are all written against this.
export async function loadCountryNames() {
    state.countryNameLookup = {};
    (await getGeoFeatures()).forEach(f => {
        state.countryNameLookup[canonicalCode(getCodeForFeature(f))] = f.properties['name'];
    });
}

// ---------- filters ----------
// Told after every change of the filters, so the globe can follow them without
// this module having to know about it.
let afterFilters = () => {};
export function setFilterListener(fn) { afterFilters = fn || (() => {}); }

// Whether a country is coloured at all. With the photos on that is not the same
// as passing the filters: a country you have nothing from is left uncoloured
// there, because a globe of red countries competes with the photos, and one
// wearing a photo is not painted underneath it - the specks too small to carry
// a note should read as empty, not as green dots around the photo.
export function isPainted(code, name) {
    const owned = isOwned(code);
    return passesFilters(code, name) && !(state.noteFills && !owned) && !hasNoteFill(code, owned);
}

// Applies the current filters everywhere and returns the countries that passed.
export function applyFilters() {
    countryRowEls.forEach((item, code) => {
        item.style.display = passesFilters(code, item.dataset.name) ? 'flex' : 'none';
    });
    if (!state.noteFills) releaseFaces();
    afterFilters();
    return Object.keys(state.countryNameLookup)
        .filter(code => passesFilters(code, state.countryNameLookup[code]));
}

// True when this country's photo is (or is about to be) on the globe.
export function hasNoteFill(code, owned) {
    if (!state.noteFills || !owned) return false;
    const imageId = getCountryBackgroundId(code);
    return !!imageId && isShownItem(code, imageId);
}

// The chosen photo must be one the view is actually showing: a banknote picked
// for a country must not go on filling it while only coins are shown.
function isShownItem(code, imageId) {
    const entry = state.cvCountryMap[code];
    if (!entry) return false;
    const shown = filterEntry(entry, state.itemType);
    if (!shown) return false;
    if (shown.own.some(i => i.id === imageId)) return true;
    return Object.values(shown.historical || {}).some(list => list.some(i => i.id === imageId));
}

export function loadImage(url) {
    return new Promise((resolve, reject) => {
        const probe = new Image();
        probe.onload = () => resolve(probe);
        probe.onerror = () => reject(new Error('image could not be decoded'));
        probe.src = url;
    });
}

// ---------- one side of the note ----------
// A photo in this collection holds BOTH faces of a note, sometimes one above
// the other and sometimes side by side, with a band of pure black between them
// (and often around them). Two faces shrunk into one country show nothing
// legible, so the front is cut out and that is what the country wears.
//
// The band is found rather than assumed: nothing about the photo says which
// way round it was taken, and a rule like "the top half" would cut the
// side-by-side photos down the middle of a face.
const BLACK_MAX = 42;        // a channel value at or under this counts as black
const BLACK_LINE = 0.93;     // how much of a line must be black for it to count
const MIN_SIDE = 0.25;       // a face smaller than this of the photo is not a face

function isBlackAt(data, i) {
    return data[i] <= BLACK_MAX && data[i + 1] <= BLACK_MAX && data[i + 2] <= BLACK_MAX;
}

// Runs of fully black lines inside [lo, hi], as [start, end] pairs.
function blackRuns(fraction, lo, hi) {
    const runs = [];
    let start = -1;
    for (let i = lo; i <= hi; i++) {
        const black = fraction[i] >= BLACK_LINE;
        if (black && start === -1) start = i;
        if ((!black || i === hi) && start !== -1) {
            runs.push([start, black ? i : i - 1]);
            start = -1;
        }
    }
    return runs;
}

// The rectangle holding the FIRST face - the top one, or the left one.
// `img` is ImageData: { data (RGBA), width, height }.
export function frontSideRect(img) {
    const { data, width, height } = img;
    const whole = { x: 0, y: 0, w: width, h: height };
    if (!width || !height) return whole;

    const rowBlack = new Float64Array(height);
    const colBlack = new Float64Array(width);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (isBlackAt(data, (y * width + x) * 4)) { rowBlack[y]++; colBlack[x]++; }
        }
    }
    for (let y = 0; y < height; y++) rowBlack[y] /= width;
    for (let x = 0; x < width; x++) colBlack[x] /= height;

    // 1. Drop a black surround, so a photo taken on a black cloth is measured
    //    by its contents and not by its background.
    let y0 = 0, y1 = height - 1, x0 = 0, x1 = width - 1;
    while (y0 < y1 && rowBlack[y0] >= BLACK_LINE) y0++;
    while (y1 > y0 && rowBlack[y1] >= BLACK_LINE) y1--;
    while (x0 < x1 && colBlack[x0] >= BLACK_LINE) x0++;
    while (x1 > x0 && colBlack[x1] >= BLACK_LINE) x1--;
    const inner = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    if (inner.w < 2 || inner.h < 2) return whole;

    // 2. Re-measure inside that box: a row is only "black" if it is black
    //    across the CONTENT, not across margins already discounted.
    const rowIn = new Float64Array(height);
    const colIn = new Float64Array(width);
    for (let y = y0; y <= y1; y++) {
        let n = 0;
        for (let x = x0; x <= x1; x++) if (isBlackAt(data, (y * width + x) * 4)) n++;
        rowIn[y] = n / inner.w;
    }
    for (let x = x0; x <= x1; x++) {
        let n = 0;
        for (let y = y0; y <= y1; y++) if (isBlackAt(data, (y * width + x) * 4)) n++;
        colIn[x] = n / inner.h;
    }

    // 3. The separator is the longest black run that leaves a real face on
    //    each side of it.
    const pick = (fraction, lo, hi, size) => {
        let best = null;
        blackRuns(fraction, lo, hi).forEach(([a, b]) => {
            const before = a - lo, after = hi - b;
            if (before < size * MIN_SIDE || after < size * MIN_SIDE) return;
            if (!best || (b - a) > (best[1] - best[0])) best = [a, b];
        });
        return best;
    };
    const hSplit = pick(rowIn, y0, y1, inner.h);   // faces stacked
    const vSplit = pick(colIn, x0, x1, inner.w);   // faces side by side

    // 4. If both look possible, the longer band is the real one.
    const hLen = hSplit ? (hSplit[1] - hSplit[0] + 1) / inner.h : 0;
    const vLen = vSplit ? (vSplit[1] - vSplit[0] + 1) / inner.w : 0;
    if (hSplit && hLen >= vLen) return { x: inner.x, y: y0, w: inner.w, h: hSplit[0] - y0 };
    if (vSplit) return { x: x0, y: inner.y, w: vSplit[0] - x0, h: inner.h };
    return inner;   // one face, or a photo with no separator - keep it whole
}

// Cut once per photo and remembered: the same note can fill a country through
// many repaints, and reading a canvas back is the one expensive step here.
const sideCache = new Map();     // imageId -> href of the front face, thumbnail-sized
const sharpCache = new Map();    // imageId -> href of the same face at full quality
// Where the front face sits in the photo, as FRACTIONS of it. Found once on
// the 320px thumbnail and reused on the full-size photo: the faces are in the
// same place in both, and scanning twelve million pixels of a phone photo to
// rediscover that is what made zooming stutter.
const faceRects = new Map();     // imageId -> { fx, fy, fw, fh }
// Every URL this module has minted, so none is leaked when the fills are torn
// down. Object URLs, not data: URLs - a 1200px JPEG as base64 would sit in the
// DOM as half a megabyte of text per country.
const fillUrls = new Set();

function canvasUrl(canvas) {
    return new Promise(resolve => {
        canvas.toBlob(blob => {
            if (!blob) { resolve(null); return; }
            const url = URL.createObjectURL(blob);
            fillUrls.add(url);
            resolve(url);
        }, 'image/jpeg', 0.9);
    });
}

// ---------- the thumbnail: found by looking at the pixels ----------
async function frontSideOf(imageId, url) {
    if (sideCache.has(imageId)) return sideCache.get(imageId);
    let href = url;
    try {
        const img = await loadImage(url);
        const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        let rect = frontSideRect(ctx.getImageData(0, 0, w, h));
        if (!(rect.w >= 2 && rect.h >= 2)) rect = { x: 0, y: 0, w, h };
        faceRects.set(imageId, { fx: rect.x / w, fy: rect.y / h, fw: rect.w / w, fh: rect.h / h });
        if (rect.w !== w || rect.h !== h) {
            const out = document.createElement('canvas');
            out.width = rect.w; out.height = rect.h;
            out.getContext('2d').drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
            const cut = await canvasUrl(out);
            if (cut) href = cut;
        }
    } catch (err) {
        // A photo that cannot be read back is shown whole rather than not at
        // all - both faces in a country beats an empty country.
        console.warn('Could not cut one side out of', imageId, err);
    }
    sideCache.set(imageId, href);
    return href;
}

// ---------- a sharper photo once a country is drawn big ----------
// The thumbnail is all any country needs from afar and is already on the
// device; Russia drawn a thousand pixels wide is a different matter. The better
// photo is fetched only then, once. Nothing here scans pixels - the face was
// already located on the thumbnail - and createImageBitmap decodes and shrinks
// off the main thread, so the globe keeps moving while it happens.
const SHARP_MAX_PX = 1200;

async function sharpImage(imageId) {
    const frac = faceRects.get(imageId) || { fx: 0, fy: 0, fw: 1, fh: 1 };
    const blob = await fetchFullImageBlob(imageId);
    const full = await createImageBitmap(blob);
    try {
        const sx = Math.max(0, Math.round(frac.fx * full.width));
        const sy = Math.max(0, Math.round(frac.fy * full.height));
        const sw = Math.max(1, Math.min(full.width - sx, Math.round(frac.fw * full.width)));
        const sh = Math.max(1, Math.min(full.height - sy, Math.round(frac.fh * full.height)));
        const scale = Math.min(1, SHARP_MAX_PX / Math.max(sw, sh));
        const dw = Math.max(1, Math.round(sw * scale));
        const dh = Math.max(1, Math.round(sh * scale));
        // Crop and shrink in one step, off the main thread.
        const piece = await createImageBitmap(full, sx, sy, sw, sh,
            { resizeWidth: dw, resizeHeight: dh, resizeQuality: 'high' });
        try {
            const canvas = document.createElement('canvas');
            canvas.width = dw; canvas.height = dh;
            canvas.getContext('2d').drawImage(piece, 0, 0);
            return await canvasUrl(canvas);
        } finally {
            if (piece.close) piece.close();
        }
    } finally {
        if (full.close) full.close();
    }
}

// The two pictures, as the globe asks for them. The sharp one resolves
// to null when it cannot be had right now.
export async function noteFaceUrl(imageId) {
    return sharpCache.get(imageId) || frontSideOf(imageId, await mapFillThumbUrl(imageId));
}
export async function sharpNoteFaceUrl(imageId) {
    if (sharpCache.has(imageId)) return sharpCache.get(imageId);
    if (state.offline || !state.online || typeof createImageBitmap !== 'function') return null;
    const href = await sharpImage(imageId);
    if (href) sharpCache.set(imageId, href);
    return href;
}

// Dropped when the photos are switched off or the collection is closed, so a
// later photo globe is built from whatever is on the device then.
export function releaseFaces() {
    fillUrls.forEach(url => URL.revokeObjectURL(url));
    fillUrls.clear();
    sideCache.clear();
    sharpCache.clear();
    faceRects.clear();
    releaseMapFillUrls();
}
