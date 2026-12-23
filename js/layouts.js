// Manual categories and sort order, per collection per country, stored in
// Drive appData so they follow you to every device you sign in from.

import { LAYOUTS_FILENAME } from './config.js';
import { readJsonFromAppData, saveJsonToAppData } from './drive.js';
import { SNAP, saveSnapshot, readSnapshot } from './cache.js';
import { state } from './state.js';
import { applyOrder } from './util.js';

let layoutsCache = null; // {fileId, data: {collectionId: {countryCode: {...}}}}

// Countries edited in THIS session, as "collectionId|countryCode". Only these
// are written over the remote copy on save.
const dirtyLayoutKeys = new Set();

export function markLayoutDirty(code) {
    dirtyLayoutKeys.add(state.currentCollectionId + '|' + code);
}

async function readLayoutsFile(known) {
    const { fileId, md5, data, unchanged } = await readJsonFromAppData(LAYOUTS_FILENAME, {}, known);
    return { fileId, md5, data, unchanged };
}

// The copy saved on this device when there is one, so a collection opens
// without waiting for Drive; syncLayouts() then brings it up to date.
export async function loadLayouts() {
    if (layoutsCache) return layoutsCache;
    const snap = await readSnapshot(SNAP.layouts);
    if (snap || state.offline) {
        layoutsCache = { fileId: (snap && snap.fileId) || null, md5: (snap && snap.md5) || null,
                         data: (snap && snap.value) || {} };
        return layoutsCache;
    }
    layoutsCache = await readLayoutsFile();
    rememberLayouts(); // for the next visit
    return layoutsCache;
}

function rememberLayouts() {
    saveSnapshot(SNAP.layouts, layoutsCache.data, { fileId: layoutsCache.fileId, md5: layoutsCache.md5 });
}

// One small request when nothing changed. True when something did.
export async function syncLayouts() {
    const held = layoutsCache || await loadLayouts();
    const fresh = await readLayoutsFile(held);
    // An edit that has not been saved yet stays: saving merges it with whatever
    // is in Drive by then.
    if (fresh.unchanged || dirtyLayoutKeys.size) return false;
    layoutsCache = { fileId: fresh.fileId, md5: fresh.md5, data: fresh.data };
    rememberLayouts();
    return true;
}

export function resetLayouts() {
    layoutsCache = null;
    dirtyLayoutKeys.clear();
}

export function getCountryLayout(code) {
    // In normal use loadLayouts() has already run (showCollectionView awaits
    // it), but this must not be the thing that throws if it hasn't: an empty
    // layout is a perfectly valid answer and callers can carry on.
    if (!layoutsCache) layoutsCache = { fileId: null, data: {} };
    const data = layoutsCache.data;
    if (!data[state.currentCollectionId]) data[state.currentCollectionId] = {};
    const perCollection = data[state.currentCollectionId];
    if (!perCollection[code]) perCollection[code] = { categories: [], uncategorizedOrder: [] };
    if (!perCollection[code].uncategorizedOrder) perCollection[code].uncategorizedOrder = [];
    // Older layouts have no name for the default section; an empty string means
    // "not named yet" and reads as the fallback below.
    if (typeof perCollection[code].uncategorizedName !== 'string') {
        perCollection[code].uncategorizedName = '';
    }
    return perCollection[code];
}

// The section holding everything that has not been put in a category. It was
// always labelled "Uncategorized", which describes the app's data model rather
// than the contents - and it is usually the main run of a country's notes, not
// the leftovers. It can now be named like any other section; the label below is
// only what it falls back to.
export const DEFAULT_SECTION_NAME = 'Uncategorized';

// ---------- the photo that fills a country on the map ----------
// One image id per country, kept in the same per-country layout entry as the
// categories, so it travels with the collection to every device and needs no
// second file. Countries with no choice are simply coloured as before.
export function getCountryBackgroundId(code) {
    const id = getCountryLayout(code).backgroundImageId;
    return typeof id === 'string' ? id : '';
}

// Its own save rather than the organise editor's: choosing a background is one
// field and one click, with no draft to commit and nothing to cancel, so making
// it wait for the organise tick would be a worse deal than saving at once.
export async function setCountryBackground(code, imageId) {
    const layout = getCountryLayout(code);
    const next = imageId || '';
    if ((layout.backgroundImageId || '') === next) return;
    if (next) layout.backgroundImageId = next;
    else delete layout.backgroundImageId;
    markLayoutDirty(code);
    await saveLayoutsToDrive();
}

export function uncategorizedLabel(layout) {
    const name = layout && layout.uncategorizedName;
    return (name && name.trim()) ? name.trim() : DEFAULT_SECTION_NAME;
}

// layouts.json used to be read once per page load and written back WHOLE, so a
// desktop tab opened in the morning would silently erase every category created
// on the phone since. The remote file is now re-read immediately before each
// write and only the countries actually edited in this session are laid over
// it, so two devices editing different countries no longer destroy each
// other's work.
export async function saveLayoutsToDrive() {
    if (state.offline) throw new Error('Categories cannot be saved while offline.');
    const localData = layoutsCache.data;

    // If this read fails the save fails, and the caller says so with the edit
    // still on screen. It used to fall back to writing the local copy whole,
    // which could put an old copy over newer work from another device.
    const remote = await readLayoutsFile();

    const merged = remote.data || {};
    dirtyLayoutKeys.forEach(key => {
        const sep = key.indexOf('|');
        const colId = key.slice(0, sep);
        const code = key.slice(sep + 1);
        const localEntry = localData[colId] && localData[colId][code];
        if (!localEntry) return;
        if (!merged[colId]) merged[colId] = {};
        merged[colId][code] = localEntry;
    });

    const newId = await saveJsonToAppData(LAYOUTS_FILENAME, remote.fileId, merged);
    // No checksum for what was just written, so the next sync reads it once.
    layoutsCache = { fileId: remote.fileId || newId, md5: null, data: merged };
    rememberLayouts();
    dirtyLayoutKeys.clear();
}

// ---------- shared notes keep ONE arrangement ----------
// A note shared by a currency group sits in every country of that group. Each
// country had its own layout, so arranging the euro notes in France left Spain,
// Greece and two dozen others still in their original order - the same work, 27
// times over. Arranging one country now arranges the shared notes in all of
// them: same category, same order.
//
// Only the SHARED images are copied across. Each country's own notes keep their
// own places, and they are left after the shared ones so the block that is the
// same everywhere reads the same everywhere.

// Every image id in one country, as the modal sees it.
function ownIdsFor(code) {
    const entry = state.cvCountryMap[code];
    return new Set(entry ? entry.own.map(i => i.id) : []);
}

// The order the source country ACTUALLY shows, which is not the same as its
// stored uncategorizedOrder: that lists only the images explicitly moved, and
// applyOrder appends the rest.
function displayedUncategorized(code, layout) {
    const entry = state.cvCountryMap[code];
    if (!entry) return [];
    const categorized = new Set(layout.categories.flatMap(c => c.imageIds));
    const raw = entry.own.filter(i => !categorized.has(i.id));
    return applyOrder(layout.uncategorizedOrder, raw).map(i => i.id);
}

export function propagateSharedLayout(sourceCode) {
    const src = getCountryLayout(sourceCode);
    const srcIds = ownIdsFor(sourceCode);
    if (!srcIds.size) return [];

    const srcUncategorized = displayedUncategorized(sourceCode, src);
    const touched = [];

    Object.keys(state.cvCountryMap).forEach(code => {
        if (code === sourceCode) return;
        const shared = new Set([...ownIdsFor(code)].filter(id => srcIds.has(id)));
        if (!shared.size) return;

        const target = getCountryLayout(code);
        // Lift the shared images out of wherever they are in this country...
        target.categories.forEach(cat => {
            cat.imageIds = cat.imageIds.filter(id => !shared.has(id));
        });
        target.uncategorizedOrder = target.uncategorizedOrder.filter(id => !shared.has(id));

        // ...and put them back where the source has them, in the source's order.
        src.categories.forEach(srcCat => {
            const ids = srcCat.imageIds.filter(id => shared.has(id));
            if (!ids.length) return;
            let cat = target.categories.find(c => c.name === srcCat.name);
            if (!cat) { cat = { name: srcCat.name, imageIds: [] }; target.categories.push(cat); }
            cat.imageIds = ids.concat(cat.imageIds);
        });
        target.uncategorizedOrder =
            srcUncategorized.filter(id => shared.has(id)).concat(target.uncategorizedOrder);

        markLayoutDirty(code);
        touched.push(code);
    });
    return touched;
}
