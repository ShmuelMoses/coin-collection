// The globe and the flat map as views of the open collection: the filters, the
// colours, the photos, the names, and what a tap does. globe.js knows only how
// to draw the world; everything about the collection is here.

import { MAP_BG_COLOR, BORDER_COLOR, FRAME_COLOR, FRAME_LIGHT_COLOR, styleFor } from './config.js';
import { state, matchesQuery, isOwned, passesFilters } from './state.js';
import { getCodeForFeature, getGlobeFeatures, LON_MIN, COMPASS_BOUNDS } from './geo.js';
import { canonicalCode } from './countries.js';
import { openModal } from './modal.js';
import { getCountryBackgroundId } from './layouts.js';
import {
    hasNoteFill, isPainted, setFilterListener, COMPASS_ROSE_SVG,
    loadImage, noteFaceUrl, sharpNoteFaceUrl
} from './map.js';
import { createGlobe } from './globe.js';

const boxEl = () => document.getElementById('globe-view');
const nameOf = code => state.countryNameLookup[code] || code;

let globe = null;
let labelLayer = null;
let compass = null;
let lastPaint = '';      // what the globe is painted with, to skip a repaint of nothing
let generation = 0;      // a photo that arrives after the globe is gone is dropped
let hovered = null;

export function globeSupported() {
    return typeof WebGL2RenderingContext !== 'undefined';
}

const onScreen = () => state.currentView !== 'list';

// ---------- photos ----------
// imageId -> { image, sharp, busy }. Kept while the photo map is on and dropped
// with it.
const photos = new Map();
let repaintTimer = 0;

function repaintSoon() {
    // Sixty photos arrive one by one; painting the world for each would take
    // longer than loading them.
    clearTimeout(repaintTimer);
    repaintTimer = setTimeout(refresh, 120);
}

function wearing(code) {
    if (!passesFilters(code, nameOf(code)) || !hasNoteFill(code, isOwned(code))) return '';
    return getCountryBackgroundId(code);
}

function loadPhoto(imageId) {
    const entry = { image: null, sharp: false, busy: false };
    photos.set(imageId, entry);
    const mine = generation;
    noteFaceUrl(imageId).then(loadImage).then(image => {
        if (mine !== generation || photos.get(imageId) !== entry) return;
        entry.image = image;
        repaintSoon();
    }).catch(err => console.warn('Could not put a photo on the globe', imageId, err));
}

function sharpen(codes) {
    codes.forEach(code => {
        const imageId = wearing(code), entry = photos.get(imageId);
        if (!entry || entry.sharp || entry.busy) return;
        entry.busy = true;
        const mine = generation;
        sharpNoteFaceUrl(imageId).then(url => url && loadImage(url)).then(image => {
            entry.busy = false;
            if (!image || mine !== generation || photos.get(imageId) !== entry) return;
            entry.image = image;
            entry.sharp = true;
            if (globe) globe.repaintDetail();
        }).catch(err => {
            // Left busy, so a photo that fails is not asked for again at every
            // move; it goes on showing the small one.
            console.warn('Could not sharpen a photo on the globe', imageId, err);
        });
    });
}

// ---------- colours ----------
function styleOf(code) {
    if (!code) return styleFor(false, false);
    const style = styleFor(isPainted(code, nameOf(code)), isOwned(code));
    const photo = photos.get(wearing(code));
    if (photo && photo.image) style.image = photo.image;
    return style;
}

function refresh() {
    if (!globe) return;
    if (!onScreen()) return;     // caught up when it is shown again

    if (!state.noteFills) photos.clear();
    const paint = Object.keys(state.countryNameLookup).map(code => {
        const id = wearing(code);
        if (id && !photos.has(id)) loadPhoto(id);
        const photo = id && photos.get(id);
        return isPainted(code, nameOf(code)) ? (isOwned(code) ? 'o' : 'n') : (photo && photo.image ? id : '-');
    }).join();
    if (paint !== lastPaint) {
        lastPaint = paint;
        globe.repaint(true);
    }
    refreshLabels();
}

// ---------- names ----------
const labels = new Map(); // code -> element

function refreshLabels() {
    const query = state.searchQuery.trim().toLowerCase();
    const wanted = new Set(state.clickedLabelCodes);
    if (hovered) wanted.add(hovered);
    if (query) {
        Object.entries(state.countryNameLookup).forEach(([code, name]) => {
            if (matchesQuery(code, name, query)) wanted.add(code);
        });
    }
    labels.forEach((el, code) => { if (!wanted.has(code)) { el.remove(); labels.delete(code); } });
    wanted.forEach(code => {
        if (labels.has(code)) return;
        const el = document.createElement('div');
        el.className = 'country-label globe-label';
        el.textContent = nameOf(code);
        labelLayer.appendChild(el);
        labels.set(code, el);
    });
    placeLabels();
}

// Printed on the flat map, so it moves and grows with it.
const COMPASS_PX = 220;
function placeCompass() {
    const [[y0, x0], [y1, x1]] = COMPASS_BOUNDS;
    const at = globe.onPlane((x0 + x1) / 2, (y0 + y1) / 2);
    compass.style.display = at.opacity ? '' : 'none';
    if (!at.opacity) return;
    compass.style.opacity = 0.6 * at.opacity;
    compass.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%) scale(${(at.scale * (x1 - x0) / COMPASS_PX).toFixed(4)})`;
}

function placeLabels() {
    if (!globe) return;
    if (compass) placeCompass();
    labels.forEach((el, code) => {
        const at = globe.anchor(code);
        el.style.visibility = at ? '' : 'hidden';
        if (at) el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%)`;
    });
}

// ---------- the view ----------
// Same as a click on the flat map: a country with something in it opens, any
// other shows its name until it is pressed again.
function pick(code) {
    if (!code) return;
    if (isOwned(code)) { openModal(code); return; }
    if (state.clickedLabelCodes.has(code)) state.clickedLabelCodes.delete(code);
    else state.clickedLabelCodes.add(code);
    refreshLabels();
}

// Built the first time it is wanted, so someone who never opens it pays nothing.
// Throws when the device cannot draw it. Draws whichever of the two
// state.currentView names; `instant` when it is not on screen to be watched.
export async function showGlobe(instant) {
    // Before the flat map is built there are no names or owners to draw.
    if (!Object.keys(state.countryNameLookup).length) return;
    if (globe) { globe.setFlat(state.currentView === 'map', instant); refresh(); return; }

    const mine = generation;
    const features = await getGlobeFeatures();
    if (mine !== generation || globe || !onScreen()) return;

    labelLayer = document.createElement('div');
    labelLayer.className = 'globe-labels';
    lastPaint = '';
    globe = createGlobe(boxEl(), {
        features, west: LON_MIN, styleOf,
        codeOf: f => f.properties['name'] === 'Antarctica' ? null : canonicalCode(getCodeForFeature(f)),
        colors: { ocean: MAP_BG_COLOR, border: BORDER_COLOR, grid: FRAME_COLOR, light: FRAME_LIGHT_COLOR },
        onPick: pick,
        onHover: code => { hovered = code; refreshLabels(); },
        onMove: placeLabels,
        onLargeImages: sharpen,
    });
    globe.setFlat(state.currentView === 'map', true);
    compass = document.createElement('div');
    compass.className = 'globe-compass';
    compass.innerHTML = COMPASS_ROSE_SVG;
    labelLayer.appendChild(compass);
    boxEl().appendChild(labelLayer);
    setFilterListener(refresh);
    refresh();
}

export function refreshGlobe() { refresh(); }

export function resetGlobe() { if (globe) globe.reset(); }

export function focusGlobeOn(codes) {
    if (!globe || !codes.length) return;
    if (codes.length === 1) globe.flyToCountry(codes[0]); else globe.flyToCountries(codes);
}

export function destroyGlobe() {
    generation++;
    clearTimeout(repaintTimer);
    setFilterListener(null);
    photos.clear();
    labels.clear();
    hovered = null;
    if (labelLayer) { labelLayer.remove(); labelLayer = null; compass = null; }
    if (globe) { globe.destroy(); globe = null; }
}
