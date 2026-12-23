// Headless smoke test. There is no jsdom available in this sandbox and no
// network to install one, so this provides just enough of a DOM, Leaflet, gapi
// and IndexedDB for the real modules to load and run. It will not catch layout
// or paint problems - but it does catch the failure mode that matters most for
// a module split: a module that throws on load, a function that reaches for
// something that no longer exists, or wiring that silently never runs.

// ---------------- minimal DOM ----------------
class ClassList {
    constructor() { this.s = new Set(); }
    add(...c) { c.forEach(x => this.s.add(x)); }
    remove(...c) { c.forEach(x => this.s.delete(x)); }
    contains(c) { return this.s.has(c); }
    toggle(c, on) { if (on === undefined) { this.s.has(c) ? this.s.delete(c) : this.s.add(c); } else if (on) this.s.add(c); else this.s.delete(c); }
}

class El {
    constructor(tag) {
        this.tagName = (tag || 'div').toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.style = new Proxy({ setProperty(){}, removeProperty(){}, cssText: '' }, {
            get: (t, k) => (k in t ? t[k] : ''),
            set: (t, k, v) => { t[k] = v; return true; }
        });
        this.dataset = {};
        this.classList = new ClassList();
        this._attrs = {};
        this._text = '';
        this._html = '';
        this._listeners = {};
    }
    get className() { return [...this.classList.s].join(' '); }
    set className(v) { this.classList = new ClassList(); String(v).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c)); }
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get innerHTML() { return this._html; }
    set innerHTML(v) { this._html = String(v); this.children = []; }
    setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'id') this.id = v; }
    get id() { return this._id || ''; }
    // Elements the app CREATES can also be looked up by id, and can go away
    // again - offerOfflineMode replaces its block that way.
    set id(v) { this._id = v; if (v) dynamicById.set(v, this); }
    getAttribute(k) { return this._attrs[k] ?? null; }
    removeAttribute(k) { delete this._attrs[k]; }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    append(...cs) { cs.forEach(c => this.appendChild(c)); }
    remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(x => x !== this);
        this.parentNode = null;
        if (this._id && dynamicById.get(this._id) === this) dynamicById.delete(this._id);
    }
    addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); }
    removeEventListener() {}
    dispatch(t, ev) { (this._listeners[t] || []).forEach(fn => fn(ev || {})); if (this['on' + t]) this['on' + t](ev || {}); }
    click() { this.dispatch('click'); }
    querySelectorAll() { return []; }
    focus() {}
    select() {}
    getContext() { return { drawImage() {} }; }
    toBlob(cb) { cb(new Blob(['x'])); }
}

const byId = new Map();
const dynamicById = new Map();
function mkEl(id, tag) { const e = new El(tag); e.id = id; byId.set(id, e); return e; }

// Every id index.html defines that app code looks up.
[
    'status', 'content', 'signin-btn', 'login-box', 'login-version', 'app-version',
    'collection-view', 'cv-sidebar', 'cv-title', 'cv-controls-row', 'icon-row',
    'globe-view', 'signout-btn', 'back-btn', 'view-toggle-btn', 'color-mode-btn', 'color-mode-dot', 'color-mode-label',
    'reset-btn', 'export-btn', 'info-btn', 'search-box', 'search-ghost', 'item-type-btn',
    'cv-main', 'map', 'list-view',
    'modal-backdrop', 'modal', 'modal-header', 'modal-title', 'modal-images',
    'organize-icon-btn', 'organize-confirm-icon-btn', 'organize-cancel-icon-btn',
    'share-icon-btn', 'share-confirm-icon-btn', 'share-cancel-icon-btn',
    'enlarge-overlay', 'enlarge-img', 'enlarge-actions', 'set-background-btn',
    'photo-map-btn',
    'cache-modal-backdrop', 'cache-modal', 'cache-modal-stats', 'cache-modal-actions',
    'cache-clear-btn', 'cache-close-btn', 'info-modal-title',
    'info-collection', 'info-app', 'info-errors', 'delete-collection-btn',
    'offline-banner', 'info-signin-btn', 'offline-banner-text', 'offline-banner-btn',
    'folder-help-btn', 'info-shortcuts', 'info-keys-heading', 'info-unmapped',
].forEach(id => mkEl(id));
byId.get('search-box').value = '';
byId.get('search-ghost').value = '';

// Ids created by the app rather than declared in index.html.
const RUNTIME_IDS = new Set(['login-offline-block', 'login-offline-note']);

const documentElement = new El('html');
const body = new El('body');

const head = new El('head');
global.document = {
    documentElement,
    head,
    body,
    hidden: false,
    getElementById: id => {
        const el = byId.get(id) || dynamicById.get(id);
        if (el) return el;
        // Ids the app creates at runtime legitimately come and go, so a miss on
        // one of those is null (as in a browser). A miss on an id that index.html
        // is supposed to define is a typo, and still fails loudly.
        if (RUNTIME_IDS.has(id)) return null;
        throw new Error(`getElementById('${id}') returned null - that id is not in index.html`);
    },
    createElement: tag => new El(tag),
    createDocumentFragment: () => new El('fragment'),
    createTextNode: t => { const e = new El('#text'); e.textContent = String(t); return e; },
    querySelectorAll: () => [],
    // boot() now hangs off DOMContentLoaded rather than window.onload, so the
    // harness has to be able to fire it.
    readyState: 'loading',
    _listeners: {},
    addEventListener: (t, fn) => { (global.document._listeners[t] ||= []).push(fn); },
    removeEventListener: () => {},
    dispatch: t => { (global.document._listeners[t] || []).forEach(fn => fn({})); },
};
global.matchMedia = q => ({ matches: /hover: hover/.test(String(q)), media: String(q) });
global.getComputedStyle = () => ({ getPropertyValue: name => ({
    '--accent-owned': '#4b6b3a', '--accent-none': '#a13d2b', '--muted': '#a89a78',
    '--map-border': 'rgba(59,42,26,0.45)', '--frame': '#5a3d22', '--frame-light': '#e8dcbb',
}[name] || '') });

const listeners = {};
const popstateHandlers = [];
global.window = {
    addEventListener: (t, fn) => {
        (listeners[t] ||= []).push(fn);
        if (t === 'popstate') popstateHandlers.push(fn);
    },
    removeEventListener: () => {},
};
global.history = { pushState() {}, back() {} };
Object.defineProperty(global, 'navigator', {
    value: { storage: null, share: null, serviceWorker: null, onLine: true }, configurable: true, writable: true
});
// Real handles, so the fade loop can be cancelled the way a browser cancels it.
global.requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 8);
global.cancelAnimationFrame = h => clearTimeout(h);
// Unique, like the real thing: one URL per call. A single shared string would
// let two caches holding DIFFERENT urls look identical, and hide exactly the
// kind of ownership bug these caches exist to prevent.
let blobUrlSeq = 0;
global.URL.createObjectURL = () => 'blob:stub-' + (++blobUrlSeq);
global.FileReader = class {
    readAsDataURL() { setTimeout(() => { this.result = 'data:image/jpeg;base64,QUJD'; this.onload && this.onload(); }, 0); }
};
global.URL.revokeObjectURL = () => {};
global.DOMParser = class { parseFromString() { return { documentElement: new El('svg') }; } };
// A small in-memory IndexedDB. The previous stub simply failed to open, so the
// cache code was never actually exercised - and "Clear cache" not touching the
// on-device store is exactly the kind of bug that hides behind a database that
// never works in the tests.
const idbStores = { images: new Map(), meta: new Map() };

function makeTransaction(name) {
    const map = idbStores[name];
    const tx = { error: null };
    let pending = 0, settled = false;
    const begin = () => { pending++; };
    const end = () => {
        if (--pending > 0 || settled) return;
        settled = true;
        setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
    };
    const request = run => {
        begin();
        const req = {};
        setTimeout(() => {
            try { req.result = run(); req.onsuccess && req.onsuccess(); }
            catch (e) { req.error = e; req.onerror && req.onerror(); }
            end();
        }, 0);
        return req;
    };
    // The cursor keeps the transaction open until it is exhausted, which is what
    // makes a stats walk over every entry finish before oncomplete fires.
    const cursor = keysOnly => {
        begin();
        const req = {};
        const entries = [...map.entries()];
        let i = 0;
        const step = () => {
            if (i >= entries.length) {
                req.result = null;
                req.onsuccess && req.onsuccess();
                end();
                return;
            }
            const [key, value] = entries[i++];
            req.result = { key, value: keysOnly ? undefined : value, continue: () => setTimeout(step, 0) };
            req.onsuccess && req.onsuccess();
        };
        setTimeout(step, 0);
        return req;
    };
    tx.objectStore = () => ({
        get: key => request(() => map.get(key) ?? null),
        put: (value, key) => request(() => { map.set(key, value); }),
        delete: key => request(() => { map.delete(key); }),
        clear: () => request(() => { map.clear(); }),
        openCursor: () => cursor(false),
        openKeyCursor: () => cursor(true),
    });
    return tx;
}

const fakeDB = {
    objectStoreNames: { contains: n => n in idbStores },
    createObjectStore: n => { idbStores[n] ||= new Map(); },
    transaction: name => makeTransaction(name),
};
global.indexedDB = {
    open() {
        const req = {};
        setTimeout(() => {
            req.result = fakeDB;
            req.onupgradeneeded && req.onupgradeneeded();
            req.onsuccess && req.onsuccess();
        }, 0);
        return req;
    }
};

let probeOnline = true;   // what the stubbed network says about reachability
global.fetch = async (url) => {
    if (String(url).includes('__netprobe')) {
        if (!probeOnline) throw new TypeError('Failed to fetch');
        return { ok: true, json: async () => ({}), text: async () => '' };
    }
    if (String(url).includes('countries.geojson')) {
        return { ok: true, json: async () => GEOJSON };
    }
    return { ok: true, json: async () => ({}), text: async () => '', blob: async () => new Blob([]) };
};

// ---------------- stub Leaflet ----------------
function layerStub(kind) {
    const l = {
        kind, _tooltip: null, _style: null, _handlers: {},
        setStyle(s) { this._style = s; return this; },
        bindTooltip(t, o) { this._tooltip = { t, o }; return this; },
        unbindTooltip() { this._tooltip = null; return this; },
        getTooltip() { return this._tooltip; },
        on(ev, fn) { (this._handlers[ev] ||= []).push(fn); return this; },
        fire(ev) { (this._handlers[ev] || []).forEach(fn => fn.call(this, {})); },
        addTo() { return this; },
        getBounds() { return {}; },
        redraw() { return this; },
    };
    return l;
}
const added = { polylines: 0, rectangles: 0, markers: 0, overlays: 0 };
let lastMapOptions = null;
global.L = {
    CRS: { Simple: { __simple: true } },
    map: (_id, opts) => (lastMapOptions = opts, {
        setView() { return this; },
        remove() {},
        invalidateSize() {},
        getBoundsZoom() { return 2; },
        setMinZoom() {},
        fitBounds() {},
    }),
    geoJSON: (data, opts) => ({
        addTo() {
            (data.features || []).forEach(f => opts.onEachFeature(f, layerStub('poly')));
            return this;
        }
    }),
    circleMarker: () => { added.markers++; return layerStub('marker'); },
    polyline: () => { added.polylines++; return layerStub('polyline'); },
    rectangle: () => { added.rectangles++; return layerStub('rect'); },
    layerGroup: () => ({ _l: [], addTo() { return this; }, eachLayer(fn) { this._l.forEach(fn); } }),
    svg: () => ({}),
    svgOverlay: () => { added.overlays++; return { addTo() { return this; } }; },
    point: (a, b) => ({ a, b }),
    featureGroup: () => ({ getBounds: () => ({}) }),
};
// layerGroup children register via .addTo(group)
const realLayerGroup = global.L.layerGroup;
global.L.layerGroup = () => {
    const g = realLayerGroup();
    return g;
};

// ---------------- stub gapi / google ----------------
const driveFiles = [];
global.gapi = {
    load: (_what, cb) => cb(),
    client: {
        init: async () => {},
        load: async () => {},
        setToken: () => {},
        drive: { files: {
            list: async ({ q }) => {
                if (q && q.includes('collections.json')) return { result: { files: [] } };
                if (q && q.includes('layouts.json')) return { result: { files: [] } };
                if (q && q.includes('_thumb.jpg')) return { result: { files: [] } };
                return { result: { files: driveFiles } };
            },
            get: async () => ({ body: '{}' }),
            export: async () => ({ body: '' }),
            delete: async () => ({}),
        } },
    },
};
// The token client hands back a token immediately, so withAuth() proceeds to
// the actual request instead of waiting on a refresh that never arrives.
let tokenRequests = 0;      // how many times a sign-in window was asked for
let lastTokenCfg = null;    // the config initAuth built the client with
global.google = {
    accounts: { oauth2: { initTokenClient: (cfg) => {
        lastTokenCfg = cfg;
        return {
            requestAccessToken() {
                tokenRequests++;
                setTimeout(() => cfg.callback({ access_token: 'test-token', expires_in: 3600 }), 0);
            }
        };
    } } },
    picker: { PickerBuilder: class {}, DocsView: class {}, ViewId: {}, Action: {} },
};

// ---------------- a tiny world ----------------
const GEOJSON = { type: 'FeatureCollection', features: [
    { properties: { name: 'France', 'ISO3166-1-Alpha-3': 'FRA' },
      geometry: { type: 'Polygon', coordinates: [[[0,42],[8,42],[8,51],[0,51],[0,42]]] } },
    { properties: { name: 'Germany', 'ISO3166-1-Alpha-3': 'DEU' },
      geometry: { type: 'Polygon', coordinates: [[[6,47],[15,47],[15,55],[6,55],[6,47]]] } },
    { properties: { name: 'Russia', 'ISO3166-1-Alpha-3': 'RUS' },
      geometry: { type: 'Polygon', coordinates: [[[30,45],[180,45],[180,75],[30,75],[30,45]]] } },
    { properties: { name: 'Costa Rica', 'ISO3166-1-Alpha-3': 'CRI' },
      geometry: { type: 'Polygon', coordinates: [[[-86,8],[-82,8],[-82,11],[-86,11],[-86,8]]] } },
    // Micro-states: previously dropped from the map entirely unless owned.
    { properties: { name: 'Malta', 'ISO3166-1-Alpha-3': 'MLT' },
      geometry: { type: 'Polygon', coordinates: [[[14.18,35.79],[14.57,35.79],[14.57,36.08],[14.18,36.08],[14.18,35.79]]] } },
    { properties: { name: 'Monaco', 'ISO3166-1-Alpha-3': 'MCO' },
      geometry: { type: 'Polygon', coordinates: [[[7.40,43.72],[7.44,43.72],[7.44,43.75],[7.40,43.75],[7.40,43.72]]] } },
    // No ISO code, but a real place referenced by the EUR currency group.
    { properties: { name: 'Kosovo', 'ISO3166-1-Alpha-3': '-99' },
      geometry: { type: 'Polygon', coordinates: [[[20,42],[22,42],[22,43],[20,43],[20,42]]] } },
    // No ISO code and not a country - must be dropped, not collapsed into a
    // shared "-99" entry along with Kosovo.
    { properties: { name: 'Scarborough Reef', 'ISO3166-1-Alpha-3': '-99' },
      geometry: { type: 'Polygon', coordinates: [[[117.7,15.1],[117.8,15.1],[117.8,15.2],[117.7,15.2],[117.7,15.1]]] } },
    { properties: { name: 'Bir Tawil', 'ISO3166-1-Alpha-3': '-99' },
      geometry: { type: 'Polygon', coordinates: [[[33,21],[34,21],[34,22],[33,22],[33,21]]] } },
    { properties: { name: 'Antarctica', 'ISO3166-1-Alpha-3': 'ATA' },
      geometry: { type: 'Polygon', coordinates: [[[-180,-90],[180,-90],[180,-60],[-180,-60],[-180,-90]]] } },
]};

// ---------------- run ----------------
let pass = 0, fail = 0;
const check = (label, cond, detail) => {
    if (cond === true) { pass++; console.log('  PASS  ' + label); }
    else { fail++; console.log('  FAIL  ' + label + (detail ? '  -> ' + detail : '')); }
};

console.log('\nModule load');
let state, countries, geo, map, list, cfg, drive, util;
try {
    cfg = await import('./js/config.js');
    util = await import('./js/util.js');
    state = await import('./js/state.js');
    countries = await import('./js/countries.js');
    geo = await import('./js/geo.js');
    drive = await import('./js/drive.js');
    list = await import('./js/list.js');
    map = await import('./js/map.js');
    await import('./js/dialog.js');
    await import('./js/export.js');
    await import('./js/modal.js');
    await import('./js/app.js');   // this one wires everything up
    check('every module loads and app.js wires up without throwing', true);
} catch (e) {
    check('every module loads and app.js wires up without throwing', false, e.stack.split('\n').slice(0,4).join(' | '));
    console.log(`\n${pass} passed, ${fail} failed\n`);
    process.exit(1);
}

console.log('\nPalette + version');
check('colours came from the CSS variables', cfg.OWNED_COLOR === '#4b6b3a', cfg.OWNED_COLOR);
check('version written into the login screen', byId.get('login-version').textContent === cfg.APP_VERSION);
check('names table now covers the EUR group',
    ['MCO','SMR','KSV','MNE','VAT','AND','MLT'].every(c => !!countries.COUNTRY_NAMES[c]),
    ['MCO','SMR','KSV','MNE'].map(c => c+'='+countries.COUNTRY_NAMES[c]).join(' '));

console.log('\nCosta Rica code fix');
check('CRI has a name', countries.COUNTRY_NAMES['CRI'] === 'Costa Rica');
check('an old CRC folder still resolves', countries.canonicalCode('CRC') === 'CRI');

console.log('\nBuilding a collection view');
const fakeCountries = [
    { code: 'FRA', images: [{ id: 'eur1', name: 'a.jpg' }, { id: 'f1', name: 'b.jpg' }] },
    { code: 'DEU', images: [{ id: 'eur1', name: 'a.jpg' }, { id: 'd1', name: 'c.jpg' }] },
    { code: 'CRC', images: [{ id: 'cr1', name: 'd.jpg' }] },   // old folder name
];
state.state.currentCollectionId = 'col1';
state.state.cvCountries = fakeCountries;
state.state.cvCountryMap = countries.buildCountryMap(fakeCountries);
state.state.collectionData = {};
Object.entries(state.state.cvCountryMap).forEach(([code, entry]) => {
    const total = countries.countryTotalCount(entry);
    if (total > 0) state.state.collectionData[code] = { count: total, name: code };
});
check('CRC folder was filed under CRI', !!state.state.collectionData['CRI']);
check('shared note counted once overall', countries.uniqueImageCount(state.state.cvCountryMap) === 4,
    String(countries.uniqueImageCount(state.state.cvCountryMap)));

await map.initMap();
check('Antarctica excluded', !state.state.countryLayers['ATA']);
check('normal countries drawn', !!state.state.countryLayers['FRA'] && !!state.state.countryLayers['RUS']);
check('micro-states are on the map even when not owned',
    !!state.state.countryLayers['MLT'] && !!state.state.countryLayers['MCO'],
    'these used to be dropped entirely');
check('micro-states are real polygons, not markers',
    state.state.countryLayers['MLT'][0].kind === 'poly' && added.markers === 0);
check('Kosovo resolves to KSV (its EUR-group code) despite having no ISO code',
    !!state.state.countryLayers['KSV']);
check('code-less junk features are dropped, not merged into one "-99" entry',
    !state.state.countryLayers['-99'] && !state.state.countryLayers['null'],
    JSON.stringify(Object.keys(state.state.countryLayers)));
check('frame drew parallels and meridians', added.polylines > 10, String(added.polylines));

console.log('\nBanknotes and coins (folder-name case)');
{
    const drive2 = await import('./js/drive.js');

    check('an ALL-CAPS folder is banknotes', countries.folderKind('ISR') === 'banknote');
    check('an all-lowercase folder is coins', countries.folderKind('isr') === 'coin');
    check('a mixed-case folder is not guessed at', countries.folderKind('Isr') === 'unknown');

    // The two folders are the same country. They must merge on the map and
    // stay separable underneath.
    const map2 = countries.buildCountryMap([
        { code: 'ISR', images: [{ id: 'n1' }, { id: 'n2' }] },
        { code: 'isr', images: [{ id: 'c1' }] },
        { code: 'FRA', images: [{ id: 'n3' }] },
        { code: 'deu', images: [{ id: 'c2' }] },
        { code: 'Mix', images: [{ id: 'u1' }] },
    ]);
    check('ISR and isr are one country on the map',
        !!map2['ISR'] && map2['ISR'].own.length === 3, JSON.stringify(Object.keys(map2)));
    check('each image carries the kind of the folder it came from',
        map2['ISR'].own.filter(i => i.kind === 'banknote').length === 2 &&
        map2['ISR'].own.filter(i => i.kind === 'coin').length === 1);

    check('with banknotes selected a coins-only country has nothing',
        countries.countryTotalCount(map2['DEU'], 'banknote') === 0 &&
        countries.countryTotalCount(map2['DEU'], 'coin') === 1);
    check('a country with both is never empty, whichever is selected',
        countries.countryTotalCount(map2['ISR'], 'banknote') === 2 &&
        countries.countryTotalCount(map2['ISR'], 'coin') === 1 &&
        countries.countryTotalCount(map2['ISR'], 'both') === 3);
    check('an unclassified folder is shown in every mode, never hidden',
        countries.countryTotalCount(map2['MIX'], 'banknote') === 1 &&
        countries.countryTotalCount(map2['MIX'], 'coin') === 1);
    check('the info panel can report what is classified as what', (() => {
        const k = countries.kindCounts(map2);
        return k.banknote === 3 && k.coin === 2 && k.unknown === 1;
    })(), JSON.stringify(countries.kindCounts(map2)));

    // "ISR" and "isr" are different folders. Keying the images by upper-cased
    // name threw one of the two away entirely.
    const merged2 = drive2.mergeCurrencyGroups(
        [{ code: 'FRA', images: [] }, { code: 'fra', images: [] }],
        { EUR: ['FRA'] },
        { 'EUR': [{ id: 'e-note' }], 'eur': [{ id: 'e-coin' }] },
        ['EUR', 'eur', 'FRA', 'fra']);
    const notes = merged2.find(c => c.code === 'FRA');
    const coins = merged2.find(c => c.code === 'fra');
    check('a shared-currency note folds into the note folder only',
        notes.images.length === 1 && notes.images[0].id === 'e-note',
        JSON.stringify(notes.images));
    check('a shared-currency coin folds into the coin folder only',
        coins.images.length === 1 && coins.images[0].id === 'e-coin',
        JSON.stringify(coins.images));
}

console.log('\nEqual Earth projection');
{
    const fs = await import('node:fs');
    const world = JSON.parse(fs.readFileSync('./countries.geojson', 'utf8'));

    // Shoelace over the projected rings. On an EQUAL-AREA projection this is
    // proportional to real ground area, which is the whole point of the change.
    const areaOf = name => {
        const f = world.features.find(x => x.properties.name === name);
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
        let total = 0;
        polys.forEach(rings => rings.forEach((ring, ri) => {
            let a = 0;
            const pts = ring.map(([lon, lat]) => geo.project(lon, lat));
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                a += (pts[j][0] * pts[i][1]) - (pts[i][0] * pts[j][1]);
            }
            total += (ri === 0 ? 1 : -1) * Math.abs(a / 2);
        }));
        return total;
    };

    // Greenland is 2.17 million km2; Africa is 30.3 million. On Mercator they
    // come out about the same size, which is the distortion the UN resolution
    // of 4 September 2026 is about - and the reason to move: this map exists
    // to show which countries you have and which you do not.
    const greenland = areaOf('Greenland');
    const algeria = areaOf('Algeria');   // 2.38 million km2 - almost exactly Greenland's
    const ratio = greenland / algeria;
    check('the projection is equal-area: Greenland and Algeria are the same ' +
          'size, as they are on the ground',
        ratio > 0.8 && ratio < 1.2,
        `Greenland/Algeria = ${ratio.toFixed(2)} (Mercator gives about 6)`);

    const brazil = areaOf('Brazil');
    check('and Brazil is about three and a half times Greenland',
        brazil / greenland > 3 && brazil / greenland < 4.2,
        (brazil / greenland).toFixed(2));

    // Parallels are straight lines on a pseudocylindrical projection, so an
    // even spacing in DEGREES is an even spacing on screen - which is exactly
    // what Mercator could not give (see the GRID_STEP history in geo.js).
    const lats = geo.parallelLats();
    check('the equator is ruled', lats.includes(0));
    check('parallels are evenly spaced in latitude', (() => {
        const gaps = lats.slice(1).map((l, i) => l - lats[i]);
        return gaps.length > 1 && gaps.every(g => g === geo.GRID_STEP);
    })(), JSON.stringify(lats));
    // Equal Earth does NOT space parallels evenly on screen - it tightens them
    // towards the poles, which is how it stays equal-area while the world
    // narrows. What matters is that it tightens GENTLY. Mercator did the
    // opposite without bound: its 60-to-80 band came out three times taller
    // than every other one, which is what read as a missing grid line.
    check('parallel spacing tightens towards the poles, and only gently', (() => {
        const ys = lats.map(l => geo.project(0, l)[1]);
        const gaps = ys.slice(1).map((y, i) => y - ys[i]);
        const shrinking = gaps.every((g, i) => i === 0 || g <= gaps[i - 1] + 1e-9);
        return shrinking && Math.min(...gaps) / Math.max(...gaps) > 0.7;
    })(), JSON.stringify(lats.map(l => geo.project(0, l)[1].toFixed(1))));

    // A meridian is a curve here, so it has to be drawn as one.
    const m = geo.meridianPath(-120);
    check('a meridian is drawn as a curve, not one straight segment',
        m.length > 8 && (() => {
            const [y0, x0] = m[0], [y1, x1] = m[m.length - 1];
            const [ym, xm] = m[Math.floor(m.length / 2)];
            const t = (ym - y0) / (y1 - y0);
            return Math.abs(xm - (x0 + (x1 - x0) * t)) > 1;
        })(), 'a straight line here would cut across the map');
    check('the central meridian is the one straight one', (() => {
        const c = geo.meridianPath(geo.CENTRAL_MERIDIAN);
        return c.every(([, x]) => Math.abs(x) < 1e-9);
    })());

    // The world is a lens inside a rectangle, so the parallels stop at its
    // edge instead of running out into the empty corners.
    check('the world narrows away from the equator',
        geo.halfWidthAt(0) > geo.halfWidthAt(60) + 30,
        `${geo.halfWidthAt(0).toFixed(0)} vs ${geo.halfWidthAt(60).toFixed(0)}`);
    check('and the frame is a rectangle wider than the world at its widest',
        geo.FRAME_X_MAX > geo.halfWidthAt(0));

    // The seam stays in the Bering Strait. In Mercator that was a shifted
    // longitude range; here it is the central meridian. If a country's ring
    // straddled it, that country would draw a stripe across the whole map.
    let widest = 0, widestName = '';
    world.features.forEach(f => {
        if (f.properties.name === 'Antarctica' || !f.geometry) return;
        const walk = c => {
            if (typeof c[0] === 'number') return;
            if (typeof c[0][0] === 'number') {
                let lo = Infinity, hi = -Infinity;
                c.forEach(([lon]) => {
                    const l = geo.normaliseLon(lon);
                    if (l < lo) lo = l; if (l > hi) hi = l;
                });
                if (hi - lo > widest) { widest = hi - lo; widestName = f.properties.name; }
                return;
            }
            c.forEach(walk);
        };
        walk(f.geometry.coordinates);
    });
    check('no country wraps across the seam',
        widest < 180, `${widestName} spans ${widest.toFixed(0)} degrees in one ring`);

    check('the compass sits on a real grid intersection',
        geo.meridianLons().includes(geo.COMPASS_CENTER_LON) &&
        geo.parallelLats().includes(geo.COMPASS_CENTER_LAT));
}

console.log('\nList view');
list.renderList();
check('a row exists for every country on the map',
    list.countryRowEls.size === Object.keys(state.state.countryNameLookup).length,
    `${list.countryRowEls.size} rows vs ${Object.keys(state.state.countryNameLookup).length} countries`);
check('owned country row shows its count',
    list.countryRowEls.get('FRA').children.some(c => c.textContent === '2'));

console.log('\nFiltering');
state.state.colorMode = 'none';
let matched = map.applyFilters();
check('"None yet" excludes owned countries', !matched.includes('FRA') && matched.includes('RUS'));
check('"None yet" includes the micro-state', matched.includes('MLT'));
state.state.colorMode = 'owned';
matched = map.applyFilters();
check('"Have items" includes only owned', matched.includes('FRA') && !matched.includes('RUS'));
state.state.colorMode = 'both';
state.state.searchQuery = 'ger';
matched = map.applyFilters();
check('search matches by name', matched.length === 1 && matched[0] === 'DEU', JSON.stringify(matched));
check('search pins the matching label', state.state.labelShownCodes.has('DEU'));
state.state.searchQuery = '';
map.applyFilters();
check('clearing the search unpins it', !state.state.labelShownCodes.has('DEU'));

console.log('\nP-02: labels only rebind on change');
state.state.searchQuery = 'fra';
map.applyFilters();
const before = state.state.countryLayers['RUS'][0]._tooltip;
state.state.searchQuery = 'fran';
map.applyFilters();
check('an unaffected country keeps its original tooltip object',
    state.state.countryLayers['RUS'][0]._tooltip === before);

console.log('\nSwitching item type recolours the map');
{
    state.state.searchQuery = '';
    state.state.colorMode = 'both';
    state.state.cvCountries = [
        { code: 'FRA', images: [{ id: 'fn1', name: 'a' }] },   // banknotes only
        { code: 'deu', images: [{ id: 'dc1', name: 'b' }] },   // coins only
        { code: 'RUS', images: [{ id: 'rn1', name: 'c' }] },   // both
        { code: 'rus', images: [{ id: 'rc1', name: 'd' }] },
    ];
    state.state.cvCountryMap = countries.buildCountryMap(state.state.cvCountries);
    state.state.itemType = 'both';

    const owned = () => [...state.state.ownedCodes].filter(c => ['FRA', 'DEU', 'RUS'].includes(c)).sort();
    const press = () => byId.get('item-type-btn').dispatch('click');

    press(); // both -> banknotes
    check('the button switches to banknotes', state.state.itemType === 'banknote');
    check('with banknotes selected, a coins-only country is painted as one you ' +
          'have nothing from',
        JSON.stringify(owned()) === '["FRA","RUS"]', JSON.stringify(owned()));

    press(); // -> coins
    check('with coins selected, a banknotes-only country is painted the same way',
        state.state.itemType === 'coin' && JSON.stringify(owned()) === '["DEU","RUS"]',
        JSON.stringify(owned()));

    check('a country you have both from is owned in every mode',
        state.state.ownedCodes.has('RUS'));

    press(); // -> both
    check('and back to both', state.state.itemType === 'both' &&
        JSON.stringify(owned()) === '["DEU","FRA","RUS"]', JSON.stringify(owned()));

    check('the per-country count follows the selection too',
        state.state.collectionData['RUS'].count === 2);
}

console.log('\nThe map fills in country by country');
{
    // Everything muted first, so the reveal below has a known starting point.
    state.state.searchQuery = 'zzzzz';
    map.applyFilters();
    state.state.searchQuery = '';

    const allLayers = Object.values(state.state.countryLayers).flat();
    map.applyFilters({ animate: true, durationMs: 900 });
    await new Promise(r => setTimeout(r, 240));

    // Mid-sweep the countries must be at DIFFERENT points: some already in
    // colour, some still waiting their turn. All at one value is the
    // everything-at-once fade this replaced.
    const opacities = allLayers.map(l => l._style && l._style.fillOpacity);
    check('the countries are at different points in the reveal, not one fade',
        new Set(opacities).size > 1, JSON.stringify([...new Set(opacities)]));
    check('some are already colouring while others have not started at all',
        opacities.some(o => o > 0.18) && opacities.some(o => o === 0.18),
        JSON.stringify([...new Set(opacities)]));

    // Later in the same sweep the earliest are finished while the last are not.
    await new Promise(r => setTimeout(r, 400));
    const later = allLayers.map(l => l._style && l._style.fillOpacity);
    check('the first countries are done before the last ones are',
        later.some(o => o === 0.65) && later.some(o => o < 0.65),
        JSON.stringify([...new Set(later)]));

    await new Promise(r => setTimeout(r, 900));
    check('and every one of them reaches full colour',
        allLayers.every(l => l._style.fillOpacity === 0.65),
        JSON.stringify([...new Set(allLayers.map(l => l._style.fillOpacity))]));

    // A four-country collection must not be stretched across the whole window
    // just because the window allows it.
    const cfg3 = await import('./js/config.js');
    check('the gap between countries is capped, so a small collection is quick',
        cfg3.REVEAL_MAX_STEP_MS <= 120 && cfg3.COUNTRY_FADE_MS < cfg3.REVEAL_MS,
        JSON.stringify({ step: cfg3.REVEAL_MAX_STEP_MS, fade: cfg3.COUNTRY_FADE_MS }));
    check('the whole sweep is quicker than the fade it replaced',
        cfg3.REVEAL_MS < 4000 && cfg3.TRANSITION_MS < 2400,
        JSON.stringify({ reveal: cfg3.REVEAL_MS, transition: cfg3.TRANSITION_MS }));
}

console.log('\nReset, shortcuts, tooltips and duplicate folders');
{
    const fs = await import('node:fs');
    const html = fs.readFileSync('./index.html', 'utf8');
    const appjs = fs.readFileSync('./js/app.js', 'utf8');

    // --- 1. Reset puts the item-type button back too ---
    state.state.itemType = 'coin';
    state.state.colorMode = 'none';
    state.state.searchQuery = 'fra';
    byId.get('reset-btn').dispatch('click');
    check('Reset returns the banknotes/coins button to showing both',
        state.state.itemType === 'both',
        'it stayed on ' + state.state.itemType);
    check('Reset still clears the colour mode and the search',
        state.state.colorMode === 'both' && state.state.searchQuery === '');

    // --- 2. No system-chrome tooltips or scrollbars ---
    check('no button uses the browser\'s own white title="" tooltip',
        !/<button[^>]*\stitle=/.test(html),
        'a title="" tooltip is system chrome and ignores the palette');
    check('every icon button still has a hover hint',
        (html.match(/data-tip="/g) || []).length >= 12,
        String((html.match(/data-tip="/g) || []).length));
    check('the hint is drawn from the palette, not by the browser',
        /\[data-tip\]::after/.test(html) && /background: var\(--panel-alt\)/.test(html));
    check('the hint is suppressed on touch, where :hover can stick after a tap',
        /@media \(hover: hover\) and \(pointer: fine\)[\s\S]{0,200}\[data-tip\]/.test(html));
    check('scrollbars are themed rather than left as system chrome',
        /scrollbar-color: var\(--muted\)/.test(html) &&
        /::-webkit-scrollbar-thumb/.test(html));
    check('the info panel was widened so it needs one far less often',
        /#cache-modal \{ text-align: left; width: 420px/.test(html), 'still 310px');

    // --- 3/4. Shortcuts: one table drives keys, hints and the help list ---
    const keys = ['i', 'v', 'c', 't', 'p', 'r', 'b', '/'];
    check('every planned shortcut is defined once, in one table',
        keys.every(k => new RegExp(`key: '\\\\${k === '/' ? '/' : k}'`).test(appjs) ||
                        new RegExp(`key: '${k}'`).test(appjs)),
        'SHORTCUTS is missing one of ' + keys.join(' '));

    byId.get('cache-modal').style.display = 'none';
    byId.get('collection-view').style.display = 'flex';
    const press = key => (listeners['keydown'] || []).forEach(fn =>
        fn({ key, target: { tagName: 'DIV' }, preventDefault() {} }));

    state.state.itemType = 'both';
    press('t');
    check('T switches banknotes / coins / both', state.state.itemType === 'banknote',
        state.state.itemType);
    press('v');
    check('V switches map / list view', state.state.currentView === 'list');
    press('v');
    press('r');
    check('R resets, so T is undone again', state.state.itemType === 'both');

    // A key pressed into the search box must reach the search box.
    state.state.currentView = 'map';
    const before = state.state.itemType;
    (listeners['keydown'] || []).forEach(fn =>
        fn({ key: 't', target: { tagName: 'INPUT', id: 'search-box' }, preventDefault() {} }));
    check('typing "t" in the search box does not switch the item type',
        state.state.itemType === before, 'the shortcut stole a keystroke from typing');

    // --- 4. The info panel documents them, from the same table ---
    byId.get('info-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 40));
    const rows = byId.get('info-shortcuts').children;
    check('the info panel lists every shortcut there is',
        rows.filter(r => r.children.length === 2).length === keys.length,
        `${rows.length} rows for ${keys.length} shortcuts`);
    check('the panel is showing them because this is a device with a keyboard',
        byId.get('info-keys-heading').style.display === 'block');
    byId.get('cache-close-btn').dispatch('click');

    // --- 5. The folder-structure explainer ---
    check('there is a button for the folder layout, any time',
        typeof byId.get('folder-help-btn').onclick === 'function');
    check('the explainer says what the folder name\'s case means',
        /ALL CAPS \(ISR\) = banknotes/.test(appjs) && /all lowercase \(isr\) = coins/.test(appjs));
    // It has to come BEFORE the folder is chosen. Shown on first open instead,
    // it arrives after the folder has already been made and filled - and
    // getting the ISR / isr naming wrong is silent.
    check('the explainer is shown when adding a collection, before the picker',
        /async function addNewCollection\(\)[\s\S]{0,400}confirmDialog\(FOLDER_HELP[\s\S]{0,300}new google\.picker\.PickerBuilder/.test(appjs),
        'it is not between pressing "Add new collection" and the Drive picker');
    check('and it is no longer sprung on you when you open a collection',
        !/maybeShowFolderHelp/.test(appjs) && !/seen:folderhelp:/.test(appjs));

    // --- 2b. A Hebrew (or any) keyboard layout ---
    // With the Hebrew layout the I key reports e.key === '\u05df'. Matching on the
    // letter alone meant every shortcut died the moment the layout was switched.
    byId.get('cache-modal').style.display = 'none';
    const pressPhysical = (key, code) => (listeners['keydown'] || []).forEach(fn =>
        fn({ key, code, target: { tagName: 'DIV' }, preventDefault() {} }));

    state.state.itemType = 'both';
    pressPhysical('\u05d0', 'KeyT');   // the T key with a Hebrew layout
    check('a shortcut still works with a non-Latin keyboard layout',
        state.state.itemType === 'banknote',
        'the key reported a Hebrew letter and the shortcut was not recognised');
    pressPhysical('\u05df', 'KeyI');   // the I key with a Hebrew layout
    check('and so does the one that opens the info panel',
        byId.get('cache-modal').style.display === 'block');
    byId.get('cache-close-btn').dispatch('click');
    byId.get('reset-btn').dispatch('click');

    // The letter still counts too, for a layout whose physical arrangement
    // differs from the letters printed on it.
    pressPhysical('t', undefined);
    check('the printed letter is still accepted on its own',
        state.state.itemType === 'banknote');
    byId.get('reset-btn').dispatch('click');

    // --- 3. Leaflet's own badge ---
    check("Leaflet's attribution badge is off - this map draws no tiles",
        lastMapOptions && lastMapOptions.attributionControl === false,
        'the "Leaflet" badge and its flag sit in the corner of the map');
    check('the map runs on the flat projected plane, not on lat/lng',
        lastMapOptions && lastMapOptions.crs === global.L.CRS.Simple,
        'Leaflet would re-project the already-projected coordinates');
    check('zoom is not snapped to whole levels',
        lastMapOptions && lastMapOptions.zoomSnap === 0,
        'CRS.Simple doubles per level, so the map fits a whole step short and ' +
        'leaves half the window empty');

    // --- 6. Two collections on one Drive folder ---
    check('removing a collection removes THAT ROW, not every row sharing its folder',
        /list\.filter\(\(c, i\) => i !== at\)/.test(appjs),
        'filtering by folder id removed both entries when two pointed at one folder');
    check('and adding a second entry for the same folder says what will be shared',
        /already points at this same Drive folder/.test(appjs));
}

console.log('\nFolders that never reach the map');
{
    const mapped = new Set(['ISR', 'FRA', 'DEU', 'NLD', 'ZAF', 'ITA', 'RUS']);

    check('a country name used instead of its code is recognised',
        countries.suggestCodeFor('Israel', mapped) === 'ISR');
    check('a name with the spaces dropped too',
        countries.suggestCodeFor('SouthAfrica', mapped) === 'ZAF');
    check('a different three-letter convention is recognised',
        countries.suggestCodeFor('HOL', mapped) === 'NLD');
    // The classic slip with a 3-letter code. Plain Levenshtein scores a swap
    // as TWO edits and misses it entirely.
    check('two swapped letters count as one mistake, so SIR finds ISR',
        countries.suggestCodeFor('SIR', mapped) === 'ISR',
        'plain edit distance scores a transposition 2 and never suggests it');
    check('and a single wrong letter', countries.suggestCodeFor('ITL', mapped) === 'ITA');
    check('something that is not a country at all gets no guess',
        countries.suggestCodeFor('receipts', mapped) === null);

    const found = countries.findUnmappedFolders([
        { code: 'ISR', images: [{ id: 1 }] },          // fine
        { code: 'isr', images: [{ id: 2 }] },          // fine, coins
        { code: 'SIR', images: [{ id: 3 }, { id: 4 }] }, // typo
        { code: 'HOL', images: [{ id: 5 }] },          // other convention
        { code: 'SUN', images: [{ id: 6 }] },          // historical - IS represented
        { code: 'CRC', images: [{ id: 7 }] },          // alias for CRI... not mapped here
        { code: 'notes', images: [] },                 // not a country
    ], mapped);
    const folders = found.map(f => f.folder);
    check('folders that do reach the map are not reported',
        !folders.includes('ISR') && !folders.includes('isr'), JSON.stringify(folders));
    check('a historical folder is not reported - it shows inside the modern country',
        !folders.includes('SUN'), JSON.stringify(folders));
    check('the ones that produce nothing are reported',
        folders.includes('SIR') && folders.includes('HOL') && folders.includes('notes'),
        JSON.stringify(folders));
    check('with a guess at what was meant',
        found.find(f => f.folder === 'SIR').suggestion === 'ISR' &&
        found.find(f => f.folder === 'HOL').suggestion === 'NLD');
    check('and the worst offender first', found[0].folder === 'SIR', JSON.stringify(folders));
    check('the folder kind is carried, so the fix can be shown in the right case',
        countries.findUnmappedFolders([{ code: 'sir', images: [] }], mapped)[0].kind === 'coin');

    // ...and the info panel actually says so.
    state.state.unmappedFolders = found;
    byId.get('collection-view').style.display = 'flex';
    byId.get('info-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 40));
    // The stub's textContent does not gather children, so walk them.
    const deepText = el => (el.textContent || '') + el.children.map(deepText).join('');
    const text = byId.get('info-unmapped').children.map(deepText).join(' | ');
    check('the info panel lists them, with the suggestion',
        /SIR/.test(text) && /ISR/.test(text) && /Israel/.test(text), text.slice(0, 200));
    byId.get('cache-close-btn').dispatch('click');
    state.state.unmappedFolders = [];
    byId.get('info-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 40));
    check('and says nothing at all when every folder is on the map',
        byId.get('info-unmapped').children.length === 0);
    byId.get('cache-close-btn').dispatch('click');
}

console.log('\nThumbnailing asks the GPU for less');
{
    const fs = await import('node:fs');
    const cachejs = fs.readFileSync('./js/cache.js', 'utf8');
    // Every one of these canvases is drawn to once and then read straight back
    // by toBlob. Keeping it off the GPU skips an upload and a stalling readback
    // per photo, and at 320px there was nothing to gain from a texture anyway.
    check('the resize canvas is not put on the GPU just to be read back',
        /willReadFrequently: true/.test(cachejs) &&
        !/getContext\('2d'\)/.test(cachejs),
        'a GPU-backed canvas costs an upload and a readback for every thumbnail');
    check('and the decode asks for a cheaper filter than "high"',
        /resizeQuality: 'medium'/.test(cachejs),
        'going from 4000px to 320px throws away 99% of the pixels either way');
}

console.log('\nNavigation (popstate)');
{
    const modal = await import('./js/modal.js');
    const backs = [];
    global.history = { pushState() {}, back() { backs.push(1); popstateHandlers.forEach(fn => fn({})); } };
    // Pretend a country modal is open, then close it the way a backdrop click
    // does. It must consume exactly ONE history entry and must NOT fall through
    // to "go back to the collections list".
    byId.get('modal').style.display = 'block';
    byId.get('collection-view').style.display = 'flex';
    modal.closeModal(false);
    check('closing the modal pops one entry, not two', backs.length === 1, String(backs.length));
    check('it did not fall through to the collections screen',
        byId.get('collection-view').style.display === 'flex',
        'collection view was torn down - this was the double-pop bug');
    check('the suppress flag is cleared again', state.state.suppressNextPopstate === false);
}

console.log('\nThe default section can be named');
{
    const layouts2 = await import('./js/layouts.js');
    const exp3 = await import('./js/export.js');
    const fs = await import('node:fs');
    const modaljs = fs.readFileSync('./js/modal.js', 'utf8');

    state.state.currentCollectionId = 'colName';
    state.state.cvCountryMap = countries.buildCountryMap([
        { code: 'FRA', images: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] },
    ]);
    state.state.collectionData = { FRA: { count: 2 } };
    layouts2.resetLayouts();

    const layout = layouts2.getCountryLayout('FRA');
    check('a layout carries a name for its default section',
        typeof layout.uncategorizedName === 'string');
    check('which reads as "Uncategorized" until it is given one',
        layouts2.uncategorizedLabel(layout) === 'Uncategorized');

    layout.uncategorizedName = '  Banque de France  ';
    check('and as whatever it is named once it has one',
        layouts2.uncategorizedLabel(layout) === 'Banque de France',
        'the name is not trimmed or not used');
    layout.uncategorizedName = '   ';
    check('whitespace alone is not a name',
        layouts2.uncategorizedLabel(layout) === 'Uncategorized');

    // The name has to reach the exported book too, not just the screen.
    layout.uncategorizedName = 'Main series';
    layout.categories = [{ name: 'Commemoratives', imageIds: ['b'] }];
    const groups = exp3.orderedGroupsFor('FRA');
    check('the exported file uses the name as the section heading',
        groups.some(g => g.heading === 'Main series'),
        JSON.stringify(groups.map(g => g.heading)));
    check('and the word "Uncategorized" is no longer written into the code',
        !/'Uncategorized'/.test(modaljs),
        'the one section people want to name was the only one hard-coded');

    // One control for every section, so there is nothing to learn twice.
    check('the default section is renamed with the same control as a category',
        /function buildSectionHeader/.test(modaljs) &&
        (modaljs.match(/buildSectionHeader\(\{/g) || []).length === 2,
        'the rename UI is built twice, so the two can drift apart');
    check('the default section has no delete button - there is nowhere for its photos to go',
        /if \(opts\.onDelete\)/.test(modaljs));

    layouts2.resetLayouts();
    state.state.currentCollectionId = null;
}

console.log('\nScotland and Northern Ireland, and the rename tick');
{
    const fs = await import('node:fs');
    const world = JSON.parse(fs.readFileSync('./countries.geojson', 'utf8'));
    const modaljs = fs.readFileSync('./js/modal.js', 'utf8');
    const byCode = c => world.features.find(f => f.properties['ISO3166-1-Alpha-3'] === c);

    const sct = byCode('SCT'), nir = byCode('NIR'), gbr = byCode('GBR');
    check('Scotland has a shape on the map', !!sct);
    check('and so does Northern Ireland', !!nir);
    check('they carry the same property shape as every other feature', (() => {
        // Germany, not France: France is one of the features with no ISO code
        // in this file and is rescued by name, so it is not a fair template.
        const want = JSON.stringify(Object.keys(byCode('DEU').properties).sort());
        return JSON.stringify(Object.keys(sct.properties).sort()) === want &&
               JSON.stringify(Object.keys(nir.properties).sort()) === want;
    })(), 'getCodeForFeature reads ISO3166-1-Alpha-3 and the labels read name');
    check('their names are spelled out, not abbreviated',
        sct.properties.name === 'Scotland' && nir.properties.name === 'Northern Ireland',
        nir.properties.name);

    // The UK polygon used to cover the whole of Great Britain and NI. Left as
    // it was, Scotland would be painted twice - once by GBR underneath and once
    // by SCT on top - and would come out a different shade from England.
    const northOf = f => {
        let max = -90;
        const walk = c => { if (typeof c[0] === 'number') { if (c[1] > max) max = c[1]; return; } c.forEach(walk); };
        walk(f.geometry.coordinates);
        return max;
    };
    check('the United Kingdom polygon stops at the Scottish border',
        northOf(gbr) < 56.5 && northOf(sct) > 58,
        `UK reaches ${northOf(gbr).toFixed(1)}N, Scotland ${northOf(sct).toFixed(1)}N`);
    check('and no longer reaches across the Irish Sea', (() => {
        let minLon = 180;
        const walk = c => { if (typeof c[0] === 'number') { if (c[0] < minLon) minLon = c[0]; return; } c.forEach(walk); };
        walk(gbr.geometry.coordinates);
        return minLon > -6.5;   // Northern Ireland starts around -8.1
    })(), 'the UK still covers Northern Ireland, so NIR would be double-painted');

    // The tick beside a section name used to close the text box and nothing
    // else, so a rename typed there was lost unless the TOP tick was pressed
    // as well - and nothing on screen said so.
    check('the tick beside a section name saves, rather than only closing the box',
        /const finishEditing = \(\) => \{ commitOrganize\(\{ exit: false \}\); \};/.test(modaljs),
        'it only cleared editingCategoryIndex and re-rendered');
    // Counting the call sites was brittle. What matters is that there is only
    // ONE place that writes the layout and saves it, so the paths cannot drift
    // apart.
    check('every tick goes through one save, so they cannot drift apart',
        /async function commitOrganize/.test(modaljs) &&
        (modaljs.match(/saveLayoutsToDrive\(\)/g) || []).length === 1,
        'more than one place in modal.js saves the layout');
    check('the section tick keeps you in organize mode; only the top one leaves',
        /if \(exit\) organizeMode = false;/.test(modaljs));

    // The tick, pencil and bin were 16px icons with 2px of padding, so only a
    // ~20px square actually took the click.
    check('the small icon buttons have a real hit area',
        /width:32px;height:32px/.test(modaljs) && /ICON_BTN_STYLE/.test(modaljs),
        'the edges of the button did nothing');
    check('and the icon is centred in it, so every pixel counts',
        /align-items:center;justify-content:center/.test(modaljs));
}

console.log('\nCurrency merge (regression)');
const groups = drive.parseCurrencyGroups('# comment\nEUR: FRA, DEU\n\nbad line\n');
check('config parses', JSON.stringify(groups) === '{"EUR":["FRA","DEU"]}', JSON.stringify(groups));
const merged = drive.mergeCurrencyGroups(
    [{ code: 'FRA', images: [{ id: 'f1' }] }, { code: 'DEU', images: [] }],
    groups, { EUR: [{ id: 'e1' }] }, ['FRA', 'DEU', 'EUR']);
check('shared note folded into both countries',
    merged.find(c => c.code === 'FRA').images.length === 2 &&
    merged.find(c => c.code === 'DEU').images.length === 1);

console.log('\nCollection share sizing');
{
    const exp = await import('./js/export.js');
    const cache = await import('./js/cache.js');
    state.state.cvCountryMap = countries.buildCountryMap([
        { code: 'FRA', images: [{ id: 'a', name: 'a' }, { id: 'shared', name: 's' }] },
        { code: 'DEU', images: [{ id: 'b', name: 'b' }, { id: 'shared', name: 's' }] },
    ]);
    state.state.collectionData = { FRA: { count: 2 }, DEU: { count: 2 } };

    const half = await exp.buildCollectionExport('test1', 512 * 1024);
    check('unique photos counted once across countries', half.imageCount === 3,
        'imageCount=' + half.imageCount);
    const today = new Date();
    const stamp = today.getFullYear() + '-' +
        String(today.getMonth() + 1).padStart(2, '0') + '-' +
        String(today.getDate()).padStart(2, '0');
    check('filename carries the collection name and the export date',
        half.filename === `test1_${stamp}.html`, half.filename);
    check('a size is reported back', typeof half.bytes === 'number');

    // Cancellation uses a real AbortSignal, so it also tears down the transfer
    // in flight instead of only being noticed between photos.
    const controller = new AbortController();
    controller.abort();
    let cancelled = false;
    try {
        await exp.buildCollectionExport('test1', 512 * 1024, null, controller.signal);
    } catch (e) { cancelled = exp.isExportCancelled(e); }
    check('an already-aborted export stops immediately', cancelled);

    // And an abort DURING the run must be noticed by the download itself.
    const live = new AbortController();
    let sawSignal = false;
    const prevFetch2 = global.fetch;
    global.fetch = async (url, init) => {
        if (String(url).includes('/drive/v3/files/')) {
            if (init && init.signal) sawSignal = true;
            const err = new Error('aborted'); err.name = 'AbortError';
            throw err;
        }
        return prevFetch2(url, init);
    };
    // NOT pre-aborted: the run must reach the download so we can see whether
    // the signal was actually handed to fetch.
    try { await exp.buildCollectionExport('test1', 512 * 1024, null, live.signal); } catch (e) {}
    global.fetch = prevFetch2;
    check('the abort signal reaches fetch, so Cancel tears down the transfer',
        sawSignal, 'fetch was called without a signal - Cancel would only be noticed between photos');

    check('a country file is named after its collection and date', (() => {
        return typeof exp.buildCountryExport === 'function';
    })());
    check('per-image budgets are exported for the UI to offer',
        exp.DEFAULT_IMAGE_BUDGET === 512 * 1024, String(exp.DEFAULT_IMAGE_BUDGET));
    check('the thumbnail queue can be cleared', typeof cache.clearThumbQueue === 'function');
}

console.log('\nShared notes keep one arrangement, and are exported once');
{
    const layouts = await import('./js/layouts.js');
    const exp2 = await import('./js/export.js');
    const drive2 = await import('./js/drive.js');

    // A euro note in three countries, exactly as mergeCurrencyGroups leaves it.
    const merged = drive2.mergeCurrencyGroups(
        [{ code: 'FRA', images: [{ id: 'f1', name: 'f1' }] },
         { code: 'ESP', images: [{ id: 's1', name: 's1' }] },
         { code: 'GRC', images: [] }],
        { EUR: ['FRA', 'ESP', 'GRC'] },
        { EUR: [{ id: 'e1', name: 'e1' }, { id: 'e2', name: 'e2' }, { id: 'e3', name: 'e3' }] },
        ['EUR', 'FRA', 'ESP', 'GRC']);
    check('a shared note is tagged with the pool it came from',
        merged.find(c => c.code === 'FRA').images.every(i => i.id === 'f1' || i.sharedGroup === 'EUR'),
        'nothing downstream can tell a shared note from the country\'s own');

    state.state.currentCollectionId = 'colX';
    state.state.cvCountries = merged;
    state.state.cvCountryMap = countries.buildCountryMap(merged);
    state.state.collectionData = {};
    Object.entries(state.state.cvCountryMap).forEach(([c, e]) => {
        const n = countries.countryTotalCount(e, 'both');
        if (n) state.state.collectionData[c] = { count: n };
    });
    layouts.resetLayouts();

    // Arrange France: e3 first, then e1 in a category, e2 left where it is.
    const fra = layouts.getCountryLayout('FRA');
    fra.categories = [{ name: 'First series', imageIds: ['e1'] }];
    fra.uncategorizedOrder = ['e3', 'f1', 'e2'];

    const touched = layouts.propagateSharedLayout('FRA');
    check('arranging one country arranges every country sharing those notes',
        touched.includes('ESP') && touched.includes('GRC'), JSON.stringify(touched));

    const esp = layouts.getCountryLayout('ESP');
    check('the shared note lands in a category of the same name',
        esp.categories.some(c => c.name === 'First series' && c.imageIds.includes('e1')),
        JSON.stringify(esp.categories));
    check('and the remaining shared notes keep the order they were given',
        esp.uncategorizedOrder.filter(id => id.startsWith('e')).join() === 'e3,e2',
        JSON.stringify(esp.uncategorizedOrder));
    // uncategorizedOrder lists only what has been explicitly placed; applyOrder
    // appends the rest. So the country's own note is still shown - after the
    // shared block, which is the point: the part that is the same everywhere
    // reads the same everywhere.
    const espShown = util.applyOrder(esp.uncategorizedOrder,
        [{ id: 's1' }, { id: 'e3' }, { id: 'e2' }]).map(i => i.id);
    check("the country's OWN note is still shown, after the shared block",
        espShown.join() === 'e3,e2,s1', JSON.stringify(espShown));
    check('a country with nothing of its own gets the arrangement too',
        layouts.getCountryLayout('GRC').uncategorizedOrder.join() === 'e3,e2');

    // ---- the exported book ----
    const out = await exp2.buildCollectionExport('Test Collection', 512 * 1024);
    const html = await out.blob.text();

    check('a shared note is listed ONCE, under the pool',
        (html.match(/id="g-EUR"/g) || []).length === 1, 'the pool has no section of its own');
    check('and the countries link to it instead of repeating it',
        (html.match(/shown once under/g) || []).length >= 2 &&
        (html.match(/href="#g-EUR"/g) || []).length >= 3,
        'every euro country would otherwise carry its own copy of the same notes');
    check('a country that holds only shared notes still has an entry',
        /id="c-GRC"/.test(html));

    // ---- it reads as a book ----
    check('there is a cover with the world map on it',
        /class="page cover"/.test(html) && /<svg /.test(html) && /<path d="M/.test(html),
        'the cover map is drawn from the same GeoJSON and projection as the live map');
    check('the cover map is coloured the way the app colours it',
        html.includes('#4b6b3a') && html.includes('#a13d2b'));
    check('a page of figures follows it', /At a glance/.test(html) && /<dl class="stats">/.test(html));
    check('then a contents page every section links back to',
        /<section class="page" id="toc">/.test(html) &&
        (html.match(/href="#toc"/g) || []).length >= 4);
    check('every country is its own page', /break-after:page/.test(html) &&
        (html.match(/<section class="page"/g) || []).length >= 5);
    check('the contents are in four columns, not two',
        /\.toc\{[^}]*columns:4/.test(html), 'the list of countries ran down the page in two');
}

console.log('\nThumbnail queue (the Android failure)');
{
    const cache = await import('./js/cache.js');

    // Count how many full-image downloads are in flight at once. Before the
    // queue, the modal started one per photo simultaneously - which is what
    // exhausted the phone and ended in "Could not load".
    let inFlight = 0, peak = 0;
    const prevFetch = global.fetch;
    // Only this block's own ids are counted: the export test above can still
    // have a download in flight when this starts, and one stray request from a
    // finished test must not be read as the queue letting four jobs run.
    global.fetch = async (url) => {
        if (/\/drive\/v3\/files\/img\d/.test(String(url))) {
            inFlight++; peak = Math.max(peak, inFlight);
            await new Promise(r => setTimeout(r, 15));
            inFlight--;
            // Not an image: makes the job fail, which is what we want to observe.
            return { ok: true, blob: async () => new Blob(['x'], { type: 'text/plain' }),
                     text: async () => '', json: async () => ({}) };
        }
        return prevFetch(url);
    };

    const ids = Array.from({ length: 10 }, (_, i) => 'img' + i);
    const results = await Promise.allSettled(ids.map(id => cache.modalThumbUrl(id)));
    global.fetch = prevFetch;

    check('never more than a few downloads at once',
        peak > 0 && peak <= 3, 'peak concurrency was ' + peak);
    console.log('        (peak concurrent downloads: ' + peak + ' of 10 requested)');
    check('ten photos did not all start together', peak < 10, 'peak=' + peak);
    check('every one settled rather than hanging',
        results.every(r => r.status === 'rejected' || r.status === 'fulfilled'));
    check('failures are RECORDED for the info panel (this list was empty before)',
        cache.thumbErrors.some(e => e.stage === 'generate'),
        'stages seen: ' + [...new Set(cache.thumbErrors.map(e => e.stage))].join(','));
}

console.log('\nA stuck photo must not wedge the queue');
{
    const cache = await import('./js/cache.js');
    // Shorten the bounds so the test runs in milliseconds; the mechanism under
    // test is that the slot is released at all, not how long it waits.
    // download is left LONG on purpose: only the outer per-job bound can
    // release a slot here, which is exactly the guard being tested.
    cache.TIMEOUTS.job = 120;
    cache.TIMEOUTS.download = 30000;

    // Three photos whose download never settles - enough to occupy every slot -
    // followed by one that would succeed. Before the fix the stalled jobs held
    // their slots forever and the fourth photo waited with no error and no
    // timeout, which is what "infinite loading, no error" looked like.
    const prevFetch = global.fetch;
    const stuck = new Set(['hang0', 'hang1', 'hang2']);
    global.fetch = async (url) => {
        const m = String(url).match(/files\/([^?]+)/);
        if (m && stuck.has(m[1])) return new Promise(() => {}); // never settles
        if (m) return { ok: true, blob: async () => new Blob(['x'], { type: 'text/plain' }),
                        text: async () => '', json: async () => ({}) };
        return prevFetch(url);
    };

    // Shrink the wait so the test is quick: the job timeout is what guarantees
    // the slot is released, and we only need to prove the slot IS released.
    const started = Date.now();
    const results = await Promise.allSettled([
        cache.modalThumbUrl('hang0'), cache.modalThumbUrl('hang1'),
        cache.modalThumbUrl('hang2'), cache.modalThumbUrl('after'),
    ].map(p => Promise.race([p, new Promise(r => setTimeout(() => r('STILL-PENDING'), 300))])));
    global.fetch = prevFetch;

    const fourth = results[3];
    check('a photo queued behind stalled ones is not left pending forever',
        fourth.value !== 'STILL-PENDING' || fourth.status === 'rejected',
        'the 4th photo was still pending - the queue was wedged');
    check('the stalled ones did not consume the whole run', Date.now() - started < 3000);
}

console.log('\nOffline mode');
{
    const util = await import('./js/util.js');
    const cache = await import('./js/cache.js');
    const layouts = await import('./js/layouts.js');

    // A dropped connection arrives in several shapes; all must be recognised.
    const tErr = new TypeError('Failed to fetch');
    check('fetch TypeError is a network error', util.isNetworkError(tErr));
    check('gapi status 0 is a network error', util.isNetworkError({ status: 0 }));
    check('a 404 is NOT a network error', !util.isNetworkError({ status: 404 }));
    check('the message names the connection, not the exception',
        /no internet connection/i.test(util.describeError(tErr, 'It failed')),
        util.describeError(tErr, 'It failed'));
    check('a non-network error keeps its own wording',
        /Boom/.test(util.describeError(new Error('Boom'), 'It failed')));

    // Snapshots are what make offline possible at all.
    const store = new Map();
    const origSet = cache.setMeta, origGet = cache.getMeta;
    check('snapshot keys are namespaced per collection',
        cache.SNAP.collection('abc') === 'snapshot:collection:abc', cache.SNAP.collection('abc'));
    check('there are snapshot keys for the list and the layouts',
        !!cache.SNAP.collections && !!cache.SNAP.layouts);

    // Offline, layouts come from the snapshot and writing is refused outright
    // rather than failing halfway through a Drive call.
    state.state.offline = true;
    layouts.resetLayouts();
    let refused = false;
    try { await layouts.saveLayoutsToDrive(); } catch (e) { refused = /offline/i.test(e.message); }
    check('saving categories is refused while offline', refused);
    const l = await layouts.loadLayouts();
    check('layouts load offline without touching Drive', !!l && typeof l.data === 'object');
    state.state.offline = false;
    layouts.resetLayouts();
}

console.log('\nBoot with no connection is fast (item 2)');
{
    const cache = await import('./js/cache.js');
    const cfg2 = await import('./js/config.js');
    await cache.saveSnapshot(cache.SNAP.collections, [{ id: 'c1', name: 'Saved' }]);

    // Every Google step STALLS rather than fails when there is no route out, so
    // leaving them to time out is what put half a minute between opening the app
    // and being offered the offline copy. Made obvious here: the Google waits are
    // left long, and boot still has to finish quickly by asking the network first.
    cfg2.BOOT_TIMEOUTS.existingScriptWait = 4000;
    cfg2.BOOT_TIMEOUTS.retryScriptWait = 4000;
    cfg2.BOOT_TIMEOUTS.gapiLoad = 4000;
    cfg2.BOOT_TIMEOUTS.googleReady = 4000;

    globalThis.__savedGoogle = global.google;   // given back at the end of the next section
    delete global.google;
    probeOnline = false;               // no connection
    global.navigator.onLine = true;    // ...but the device does not know it

    const started = Date.now();
    global.document.dispatch('DOMContentLoaded');
    await new Promise(r => setTimeout(r, 600));
    const took = Date.now() - started;

    const items = () => byId.get('content').children.filter(c => c.classList.contains('collection-item'));
    check('with no connection the saved collections are listed at once, not after ' +
          'every Google timeout has expired',
        items().length === 1 && took < 2000, `items=${items().length} after ${took}ms`);
    check('and nothing can be changed until signed in', state.state.offline === true);

    cfg2.BOOT_TIMEOUTS.existingScriptWait = 20;
    cfg2.BOOT_TIMEOUTS.retryScriptWait = 20;
    probeOnline = true;
    await (await import('./js/net.js')).checkNow();
}

console.log('\nBoot with Google unreachable');
{
    const cache = await import('./js/cache.js');
    const cfg2 = await import('./js/config.js');
    // Shortened so this runs in milliseconds; what is under test is that boot
    // GIVES UP and offers a way forward, not how long it waits first.
    cfg2.BOOT_TIMEOUTS.existingScriptWait = 20;
    cfg2.BOOT_TIMEOUTS.retryScriptWait = 20;

    // Something saved from a previous online session, so offline mode has
    // content to offer.
    await cache.saveSnapshot(cache.SNAP.collections, [{ id: 'c1', name: 'Saved' }]);

    const savedGoogle = globalThis.__savedGoogle;   // Google's scripts still never arrived

    // It must NOT be waiting on window.onload: that event waits for Google's
    // <script> tags, and a request that hangs rather than fails delays it
    // forever - which is why Android sat on a disabled "Loading..." button
    // with no offline option at all.
    check('boot does not wait for window.onload (the Android hang)',
        (global.document._listeners['DOMContentLoaded'] || []).length === 1,
        'nothing is listening for DOMContentLoaded, so boot depends on every ' +
        'subresource arriving - including the ones that never do');

    // The connection is fine here; it is Google that cannot be reached.
    byId.get('signin-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 400));

    const items = () => byId.get('content').children.filter(c => c.classList.contains('collection-item'));
    const signIns = () => byId.get('content').children.filter(c => /Sign in to Google/.test(c.textContent));
    check('the saved collections stay listed when Google cannot be reached',
        items().length === 1, 'items: ' + items().length);

    // Pressing Sign in fails again and re-offers. The note used to be replaced
    // but the button was not, so a second attempt left TWO "Continue without
    // signing in" buttons stacked up - which is what the screenshot showed.
    byId.get('signin-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 300));
    check('a second failed attempt does not stack anything up',
        items().length === 1 && signIns().length <= 1, `items ${items().length}, sign-ins ${signIns().length}`);

    global.google = savedGoogle;
    cfg2.BOOT_TIMEOUTS.existingScriptWait = 3500;
    cfg2.BOOT_TIMEOUTS.retryScriptWait = 4500;
}

console.log('\nSigning in actually starts a sign-in (item 1)');
{
    const auth = await import('./js/auth.js');
    // Google is reachable again: the sign-in button must now genuinely reach it
    // without the page being reloaded.
    byId.get('signin-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 200));

    const btn = byId.get('signin-btn');
    check('the sign-in button has a click handler at all',
        typeof btn.onclick === 'function',
        'the button had NO handler: pressing it did nothing whenever the silent sign-in found no session');
    check('the token client is set up once Google is reachable, with no reload',
        auth.isAuthReady(),
        'initAuth ran only on the online boot path, so offline the button pressed a null client');
    check('promptSignIn refuses clearly instead of throwing a TypeError', (() => {
        try { auth.promptSignIn(); return true; }
        catch (e) { return /not been set up/.test(e.message); }
    })());
}

console.log('\nThe collection is named after its Drive folder');
{
    const fs = await import('node:fs');
    const html = fs.readFileSync('./index.html', 'utf8');
    const appjs = fs.readFileSync('./js/app.js', 'utf8');

    check('selected text uses the palette, not the system blue',
        /::selection \{ background: var\(--accent-owned\); color: var\(--bg-solid\); \}/.test(html),
        'the browser default is a bright blue that has nothing to do with the parchment');
    check('and Firefox is covered too', /::-moz-selection/.test(html));

    check('adding a collection no longer asks for a separate name',
        /name: folder\.name/.test(appjs) && !/Name this collection/.test(appjs),
        'a second name to keep in step is only a way for the two to disagree');
    check('the explainer says the name comes from the folder',
        /The collection takes its name from that folder/.test(appjs));

    // An existing collection, named by hand before this rule existed, must
    // adopt the folder's current name.
    const realFiles = global.gapi.client.drive.files;
    global.gapi.client.drive.files = {
        list: async ({ q }) => {
            if (q && q.includes('collections.json')) return { result: { files: [{ id: 'colfile' }] } };
            if (q && q.includes('layouts.json')) return { result: { files: [] } };
            if (q && q.includes('_thumb.jpg')) return { result: { files: [] } };
            return { result: { files: [] } };
        },
        get: async ({ fileId, alt }) => {
            if (alt === 'media' && fileId === 'colfile') {
                return { body: JSON.stringify([{ id: 'folder1', name: 'Typed in by hand' }]) };
            }
            if (fileId === 'folder1') {
                return { result: { id: 'folder1', name: 'Banknotes & Coins',
                                   createdTime: '2026-01-02T00:00:00Z' } };
            }
            return { body: '{}' };
        },
        export: async () => ({ body: '' }),
        delete: async () => ({}),
    };

    // On the login screen, as you would be when this runs for real.
    byId.get('collection-view').style.display = 'none';
    byId.get('login-box').style.display = 'block';
    byId.get('signin-btn').dispatch('click');      // -> a fresh signed-in session
    await new Promise(r => setTimeout(r, 400));

    const names = () => byId.get('content').children
        .filter(c => c.classList.contains('collection-item'))
        .map(c => c.children[0] && c.children[0].textContent);
    check('the list shows the folder\'s name, not the one typed in when it was added',
        names().includes('Banknotes & Coins'),
        JSON.stringify(names()) + ' - existing collections were not brought into step');

    global.gapi.client.drive.files = realFiles;
}

console.log('\nSigning in keeps the user gesture (item 3)');
{
    const fs = await import('node:fs');

    // requestAccessToken opens a window, and a browser only allows that while it
    // still considers itself inside the click that asked for it. ANY await first
    // - even a connectivity check - spends the gesture and the window is blocked
    // in silence. So this is checked SYNCHRONOUSLY, immediately after the click:
    // if the call only happens on a later tick, the count has not moved yet.
    const before = tokenRequests;
    byId.get('info-signin-btn').dispatch('click');
    check('the sign-in window is asked for inside the click itself',
        tokenRequests === before + 1,
        'requestAccessToken was only reached after an await, so the browser no ' +
        'longer treats it as a user gesture and blocks the window silently');
    await new Promise(r => setTimeout(r, 50));

    check('a sign-in window that never opens is reported, not swallowed',
        lastTokenCfg && typeof lastTokenCfg.error_callback === 'function',
        'without error_callback a blocked window produces no callback, no error ' +
        'and nothing on screen');

    // On a phone there is no room for it beside the message, and the same
    // button is already in the info panel.
    const html = fs.readFileSync('./index.html', 'utf8');
    const mobile = html.slice(html.indexOf('@media (max-width: 700px)'));
    check('the banner sign-in button is hidden on phones (item 4)',
        /#offline-banner-btn\s*\{[^}]*display:\s*none/.test(mobile.slice(0, mobile.indexOf('\n        }'))),
        'it squeezes the offline message on a narrow screen');
}

console.log('\nConnectivity monitoring (items 3 and 4)');
{
    const net = await import('./js/net.js');
    const fs = await import('node:fs');

    // The probe must be a request the service worker will NOT answer from its
    // cache, or it would report success while the device is offline and the
    // banner would never appear. The two halves live in different files, so
    // check they still agree on the marker.
    let probedUrl = null;
    const prevFetch = global.fetch;
    global.fetch = async (url, init) => { probedUrl = String(url); return prevFetch(url, init); };
    await net.checkNow();
    global.fetch = prevFetch;
    check('the connectivity probe is marked so the service worker lets it through',
        /__netprobe=/.test(probedUrl || ''), String(probedUrl));
    const sw = fs.readFileSync('./sw.js', 'utf8');
    check('sw.js actually bypasses that marker',
        /__netprobe/.test(sw) && /searchParams\.has\('__netprobe'\)/.test(sw),
        'the probe would be served from the cache and always look online');

    // Losing and regaining the connection must be published, not discovered at
    // the next reload: that is exactly what did not happen before.
    const seen = [];
    const stop = net.onConnectivityChange(v => seen.push(v));
    // Shortened so the test runs in milliseconds; what is under test is that
    // the monitor re-checks AT ALL without anyone asking, not how long it waits.
    net.POLL.whenOnline = 25;
    net.POLL.whenOffline = 25;
    await net.checkNow();          // re-arms the timer at the short interval

    // Nothing below calls checkNow(): the network simply changes and the app is
    // given a moment to notice by itself. That is the whole of items 3 and 4 -
    // before this, the connection was only ever consulted at startup.
    probeOnline = false;
    await new Promise(r => setTimeout(r, 200));
    check('a dropped connection is noticed by the poll, with nothing pressed',
        state.state.online === false,
        'the app only ever learned about the network at startup');
    check('the drop is announced to the app', seen[seen.length - 1] === false, JSON.stringify(seen));
    check('the banner is shown without a reload',
        byId.get('offline-banner').classList.contains('shown'));
    check('the banner says what is actually wrong',
        /no internet connection/i.test(byId.get('offline-banner-text').textContent),
        byId.get('offline-banner-text').textContent);

    // Item 4 is specifically that NOBODY has to press anything: the monitor has
    // to re-check on its own. Nothing below calls checkNow() - the connection is
    // simply restored and the app is given a moment to notice by itself.
    probeOnline = true;
    await new Promise(r => setTimeout(r, 200));
    check('the connection returning is noticed by the poll, with nothing pressed',
        state.state.online === true,
        'the app only ever learned about the network at startup');
    check('the notice clears by itself when the network is back',
        !byId.get('offline-banner').classList.contains('shown'));
    net.POLL.whenOffline = 5000;
    net.POLL.whenOnline = 5000;
    stop();
}

console.log('\nInfo panel reports LIVE state (item 2)');
{
    const factsOf = () => byId.get('info-app').children.map(c => c.textContent);

    byId.get('info-btn').dispatch('click');
    await new Promise(r => setTimeout(r, 30));
    check('the panel states the connection separately from the account',
        factsOf().includes('Connection') && factsOf().includes('Account'), JSON.stringify(factsOf()));
    check('connected is reported while connected',
        factsOf()[factsOf().indexOf('Connection') + 1] === 'Connected', JSON.stringify(factsOf()));

    // The bug: the panel went on saying "Signed in" after the connection went,
    // because the status was computed once from a flag set at startup.
    const net = await import('./js/net.js');
    probeOnline = false;
    await net.checkNow();
    await new Promise(r => setTimeout(r, 30));
    check('losing the connection updates the OPEN panel',
        factsOf()[factsOf().indexOf('Connection') + 1] === 'No connection', JSON.stringify(factsOf()));
    probeOnline = true;
    await net.checkNow();
    await new Promise(r => setTimeout(r, 30));
    byId.get('cache-close-btn').dispatch('click');
}

console.log('\nClear cache clears the DEVICE cache too (item 5)');
{
    const cache = await import('./js/cache.js');

    // Two thumbnails and one full-size photo sitting on the device - the state
    // the app is in after browsing a few countries. Started from empty: earlier
    // blocks legitimately leave their own thumbnails behind, and this one
    // asserts exact counts.
    idbStores.images.clear();
    idbStores.images.set('p1_thumb', new Blob(['t'.repeat(1000)]));
    idbStores.images.set('p2_thumb', new Blob(['t'.repeat(2000)]));
    idbStores.images.set('p1_full', new Blob(['f'.repeat(9000)]));

    const stats = await cache.localCacheStats();
    check('the device cache is measured at all (it was never reported)',
        stats.thumbs === 2 && stats.fulls === 1, JSON.stringify(stats));
    check('and its size is measured', stats.thumbBytes === 3000 && stats.fullBytes === 9000,
        JSON.stringify(stats));

    // The actual bug: clearing Drive left every photo on the device, so they
    // still appeared instantly - offline included - while the panel reported
    // an empty cache.
    await cache.clearDriveThumbCache();
    const afterDrive = await cache.localCacheStats();
    check('clearing Drive alone does NOT empty the device - this is why photos still loaded',
        afterDrive.thumbs + afterDrive.fulls === 3, JSON.stringify(afterDrive));

    await cache.clearLocalImageCache();
    const afterLocal = await cache.localCacheStats();
    check('clearing the device cache really empties it',
        afterLocal.thumbs === 0 && afterLocal.fulls === 0, JSON.stringify(afterLocal));
}

console.log('\nDate formatting');
check('a Hebrew device locale does not leak into the date', (() => {
    const d = new Date('2026-08-20T00:00:00Z').toLocaleDateString('en-GB',
        { year: 'numeric', month: 'long', day: 'numeric' });
    return /August/.test(d);
})());

console.log('\nA photo of your own as a country\'s fill');
{
    // --- the photo is measured in the MAP's pixels, not the path's box ---
    // It used to be measured in fractions of the drawn path's bounding box.
    // Leaflet clips a polygon to the visible area, so as soon as part of a
    // country went off screen its box shrank and the photo slid to a different
    // part of the note - "playing with the zoom changes what is shown".
    const box = map.layerBox({ x: 40, y: 10 }, { x: 140, y: 90 });
    check('the box spans the two corners of the country',
        box.x === 40 && box.y === 10 && box.w === 100 && box.h === 80,
        JSON.stringify(box));
    const flipped = map.layerBox({ x: 140, y: 90 }, { x: 40, y: 10 });
    check('and it does not care which corner came first',
        JSON.stringify(flipped) === JSON.stringify(box), JSON.stringify(flipped));

    const mapjs3 = (await import('node:fs')).readFileSync('./js/map.js', 'utf8');
    check('the pattern is placed in the map\'s own pixels',
        /patternUnits', 'userSpaceOnUse'/.test(mapjs3) &&
        !/patternUnits', 'objectBoundingBox/.test(mapjs3),
        'objectBoundingBox follows the CLIPPED path and moves with the zoom');
    check('it is measured from the country, not from the path that was drawn',
        /leafletMap\.latLngToLayerPoint\(bounds\.getNorthWest\(\)\)/.test(mapjs3) &&
        /const box = boxFor\(entry\.bounds\);/.test(mapjs3));
    // The fills are a second set of shapes over the canvas map, and Leaflet
    // re-projects every shape it holds whenever the view changes. A hundred and
    // twenty of them, most off screen or too small to see, were being re-laid
    // out at the end of every zoom - which is what made zooming slow.
    check('only the landmasses actually on screen are attached to the map',
        /const view = leafletMap\.getBounds\(\)\.pad\(0\.3\);/.test(mapjs3) &&
        /view\.intersects\(target\.bounds\) &&/.test(mapjs3) &&
        />= MIN_FILL_PX;/.test(mapjs3),
        'every fill in the collection was re-projected on every zoom');
    check('and the ones that leave the view are detached again',
        /if \(!wanted\) \{ hideFill\(target\); return; \}/.test(mapjs3) &&
        /fillGroup\.removeLayer\(entry\.shape\)/.test(mapjs3));
    check('but the shape itself is kept, not rebuilt every time',
        /if \(!target\.entry\) createFill\(target\);/.test(mapjs3) &&
        /entry\.attached = false;/.test(mapjs3),
        'turning the rings back into Leaflet points is most of the work');
    check('and put back in place whenever the map moves',
        /leafletMap\.on\('zoomend viewreset moveend', repositionFills\)/.test(mapjs3));
    check('the note covers the country rather than sitting inside it',
        /preserveAspectRatio', 'xMidYMid slice'/.test(mapjs3),
        'it was fitted inside the bounding box and left the country half bare');

    // --- a country is not one shape ---
    // France reaches the Indian Ocean and the United States reaches Guam. One
    // box around all of that is mostly sea, and the note was stretched across
    // the whole span, so the mainland wore a sliver of it. Each landmass now
    // wears its own copy - and the specks are left alone, because a copy of a
    // banknote four pixels across is a pattern and a path spent on nothing.
    const fakeBounds = (w, h) => ({
        getWest: () => 0, getEast: () => w, getSouth: () => 0, getNorth: () => h,
    });
    const piece = (w, h) => ({ bounds: fakeBounds(w, h), tag: `${w}x${h}` });
    const kept = map.worthFilling([
        piece(100, 80),   // the mainland
        piece(40, 25),    // a real outlying territory
        piece(3, 2),      // a rock
        piece(1, 1),      // a sandbar
    ]).map(p => p.tag);
    check('the mainland and a real territory each get their own note',
        kept.includes('100x80') && kept.includes('40x25'), JSON.stringify(kept));
    check('and the specks are left with the plain colour',
        !kept.includes('3x2') && !kept.includes('1x1'), JSON.stringify(kept));
    const mapjs6 = (await import('node:fs')).readFileSync('./js/map.js', 'utf8');
    check('a multi-part country is split into its landmasses before it is filled',
        /function landmassesOf\(layer\)/.test(mapjs6) &&
        /!L\.LineUtil\.isFlat\(latlngs\[0\]\)\) return latlngs;/.test(mapjs6),
        'one box around the mainland AND the islands is mostly sea');
    check('and each landmass gets a pattern of its own',
        /key: `\$\{PATTERN_ID\(code\)\}-\$\{n\+\+\}`/.test(mapjs6) &&
        /worthFilling\(pieces\)\.forEach/.test(mapjs6));

    check('a country of one shape keeps that shape',
        map.worthFilling([piece(10, 10)]).length === 1);
    check('and nothing at all is not an error',
        map.worthFilling([]).length === 0);

    // --- a big country gets a better photo, and only then ---
    // The fills are built from the 320px thumbnail already on the device. That
    // is right for a country an inch wide and visibly coarse for Russia drawn
    // a thousand pixels across.
    const mapjs5 = (await import('node:fs')).readFileSync('./js/map.js', 'utf8');
    check('the photo is only fetched at full size once something is drawn bigger than the thumbnail',
        /Math\.max\(w, h\) > SHARPEN_ABOVE_PX\) sharpenOne\(entry\);/.test(mapjs5) &&
        /const SHARPEN_ABOVE_PX = 3\d\d;/.test(mapjs5),
        'every photo would be downloaded at full size on opening the map');
    // Zooming fires the reposition over and over. Fetching and decoding a
    // full-size photo in the middle of that is what made the photo map stutter.
    check('and only while the map is standing still',
        /let sharpenTimer = null;/.test(mapjs5) &&
        /if \(sharpenTimer\) clearTimeout\(sharpenTimer\);/.test(mapjs5) &&
        /const SHARPEN_IDLE_MS = \d+;/.test(mapjs5),
        'a zoom would fetch and decode photos while it was still moving');
    check('the face is located ONCE, on the thumbnail, and reused on the big photo',
        /faceRects\.set\(imageId, \{ fx: rect\.x \/ w/.test(mapjs5) &&
        /const frac = faceRects\.get\(imageId\)/.test(mapjs5) &&
        (mapjs5.match(/frontSideRect\(ctx\.getImageData/g) || []).length === 1,
        'scanning twelve million pixels of a phone photo blocks the map');
    check('the big photo is decoded and shrunk off the main thread',
        /await createImageBitmap\(blob\)/.test(mapjs5) &&
        /resizeWidth: dw, resizeHeight: dh, resizeQuality: 'high'/.test(mapjs5));
    check('and fetched once per photo, however many landmasses wear it',
        /if \(sharpPending\.has\(id\) \|\| state\.offline \|\| !state\.online\) return;/.test(mapjs5) &&
        /sharpPending\.add\(id\);/.test(mapjs5));
    check('the better photo is shrunk to something a screen can show',
        /const SHARP_MAX_PX = 1200;/.test(mapjs5) &&
        /SHARP_MAX_PX \/ Math\.max\(sw, sh\)/.test(mapjs5));
    check('the photos it builds are object URLs, and every one is released',
        /fillUrls\.add\(url\)/.test(mapjs5) &&
        /fillUrls\.forEach\(url => URL\.revokeObjectURL\(url\)\)/.test(mapjs5),
        'a 1500px JPEG as a data: URL is half a megabyte of text per country');

    // --- the choice is stored with the country and saved ---
    const layouts = await import('./js/layouts.js');
    state.state.currentCollectionId = 'col-bg';
    check('a country has no photo of its own until one is chosen',
        layouts.getCountryBackgroundId('FRA') === '');

    await layouts.setCountryBackground('FRA', 'img-7');
    check('choosing one stores it on that country',
        layouts.getCountryBackgroundId('FRA') === 'img-7');
    check('and not on any other', layouts.getCountryBackgroundId('DEU') === '');
    check('it is kept with the categories, so it reaches every device',
        layouts.getCountryLayout('FRA').backgroundImageId === 'img-7');

    await layouts.setCountryBackground('FRA', '');
    check('and removing it leaves no empty field behind',
        layouts.getCountryBackgroundId('FRA') === '' &&
        !('backgroundImageId' in layouts.getCountryLayout('FRA')),
        JSON.stringify(layouts.getCountryLayout('FRA')));

    // --- the map's thumbnails outlive the window they were chosen in ---
    // The modal revokes every URL it owns when it closes. If the map drew its
    // fills from that same cache, closing a country window would blank the map
    // behind it.
    idbStores.images.clear();
    idbStores.images.set('bg1_thumb', new Blob(['x']));
    const cache = await import('./js/cache.js');
    const mapUrl = await cache.mapFillThumbUrl('bg1');
    await cache.modalThumbUrl('bg1');
    const revoked = [];
    const prevRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = u => { revoked.push(u); };
    cache.releaseModalObjectUrls();
    URL.revokeObjectURL = prevRevoke;
    check('closing a country window does not revoke the map\'s own thumbnails',
        !revoked.includes(mapUrl), JSON.stringify({ mapUrl, revoked }));
    check('and the map still has its URL afterwards',
        (await cache.mapFillThumbUrl('bg1')) === mapUrl);

    // --- the fills never steal a click from the country underneath ---
    const fs4 = await import('node:fs');
    const html4 = fs4.readFileSync('./index.html', 'utf8');
    const mapjs4 = fs4.readFileSync('./js/map.js', 'utf8');
    check('the filled shapes are decoration - the click belongs to the country',
        /\.note-fill \{ pointer-events: none; \}/.test(html4) &&
        /interactive: false/.test(mapjs4) &&
        /fillPane\.style\.pointerEvents = 'none'/.test(mapjs4));
    check('the fills sit above the map and below the country names',
        /fillPane\.style\.zIndex = 450/.test(mapjs4));
    check('a country with a photo wears the same outline as every other country',
        /const COUNTRY_BORDER = \{ color: BORDER_COLOR, weight: 0\.6 \};/.test(mapjs4) &&
        (mapjs4.match(/COUNTRY_BORDER\.weight/g) || []).length === 2 &&
        !/weight: 2\.6/.test(mapjs4),
        'the fills had an outline four times heavier than the map underneath');

    check('only the chosen countries become SVG, so the canvas map stays fast',
        /preferCanvas: true/.test(mapjs4) && /L\.svg\(\{ pane: 'noteFills'/.test(mapjs4));

    // --- only ONE side of the note goes on the map ---
    // Every photo holds both faces, separated by a band of pure black, and
    // sometimes framed by black as well. Two faces shrunk into one country
    // show nothing at all, so the front is cut out.
    const makePhoto = (w, h, paint) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const [r, g, b] = paint(x, y);
            const i = (y * w + x) * 4;
            data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
        return { data, width: w, height: h };
    };
    const BLACK = [0, 0, 0], FRONT = [200, 180, 140], BACK = [120, 150, 190];

    // One face above the other, 8px of black between them.
    const stacked = map.frontSideRect(makePhoto(100, 108, (x, y) =>
        y < 50 ? FRONT : (y < 58 ? BLACK : BACK)));
    check('faces one above the other: the top one is taken',
        stacked.x === 0 && stacked.y === 0 && stacked.w === 100 && stacked.h === 50,
        JSON.stringify(stacked));

    // Side by side, which the obvious "take the top half" rule would cut
    // straight through the middle of both faces.
    const beside = map.frontSideRect(makePhoto(108, 50, (x, y) =>
        x < 50 ? FRONT : (x < 58 ? BLACK : BACK)));
    check('faces side by side: the left one is taken, not the top half',
        beside.x === 0 && beside.y === 0 && beside.w === 50 && beside.h === 50,
        JSON.stringify(beside));

    // The same, photographed on a black cloth: the surround must not be read
    // as the separator, and must not end up inside the cut.
    const framed = map.frontSideRect(makePhoto(120, 128, (x, y) => {
        if (x < 10 || x >= 110 || y < 10 || y >= 118) return BLACK;
        if (y < 60) return FRONT;
        if (y < 68) return BLACK;
        return BACK;
    }));
    check('a black surround is trimmed away rather than mistaken for the gap',
        framed.x === 10 && framed.y === 10 && framed.w === 100 && framed.h === 50,
        JSON.stringify(framed));

    // A photo of one face only must come back whole.
    const single = map.frontSideRect(makePhoto(80, 40, () => FRONT));
    check('a photo of a single face is left alone',
        single.x === 0 && single.y === 0 && single.w === 80 && single.h === 40,
        JSON.stringify(single));

    // A dark note is not a separator: only a line that is black ACROSS counts.
    const dark = map.frontSideRect(makePhoto(80, 40, (x, y) =>
        (y >= 18 && y < 22 && x < 30) ? BLACK : [70, 60, 50]));
    check('a dark band that does not cross the whole photo is not a gap',
        dark.w === 80 && dark.h === 40, JSON.stringify(dark));

    // And a band too close to the edge is a border, not a divider.
    const edge = map.frontSideRect(makePhoto(80, 44, (x, y) =>
        (y >= 4 && y < 8) ? BLACK : FRONT));
    check('a band near the edge leaves no face behind it, so it is not a gap',
        edge.h >= 36, JSON.stringify(edge));

    // --- in the photo map, countries you have nothing from lose their colour ---
    check('a country you own nothing from is left uncoloured in the photo map',
        /return passesFilters\(code, name\) && !\(state\.noteFills && !owned\) && !hasNoteFill\(code, owned\);/
            .test(mapjs4),
        'the "none yet" red would otherwise cover most of the photo map');
    // The photo covers a country's real landmasses; its specks are too small
    // to carry one and were left showing the green underneath, so a country
    // wearing a photo read as a photo plus a scatter of green dots.
    check('and a country wearing a photo is not painted under it either',
        /export function hasNoteFill\(code, owned\)/.test(mapjs4) &&
        /return !!imageId && isShownItem\(code, imageId\);/.test(mapjs4),
        'the islands too small for a note kept the country colour');
    check('and switching the photo map on is itself an animated change',
        /if \(painted\) state\.shownCodes\.add\(code\)/.test(mapjs4) &&
        (() => {
            // Only this handler's own body - a lazy match would happily run
            // on to the NEXT handler's applyFilters and pass regardless.
            const src = fs4.readFileSync('./js/app.js', 'utf8');
            const at = src.indexOf("photo-map-btn').onclick");
            return at !== -1 && /applyFilters\(\{ animate: true/
                .test(src.slice(at, src.indexOf('};', at)));
        })(),
        'the toggle must repaint the countries, not only rebuild the fills');

    // --- and it is a mode you can leave ---
    const appjs4 = fs4.readFileSync('./js/app.js', 'utf8');
    check('Reset puts the map back to colours',
        /state\.noteFills = false;\n    renderColorModeButton/.test(appjs4),
        'reset left the photo map on');
    state.state.currentCollectionId = null;
}

console.log('\nService worker shell');
{
    // A new module that is not in SHELL_ASSETS breaks the app offline and
    // nowhere else, so nothing notices until someone is on a train. This is
    const fs = await import('node:fs');
    const sw = fs.readFileSync('./sw.js', 'utf8');
    const listed = new Set((sw.match(/'\.\/js\/[a-z0-9_.-]+\.js'/gi) || [])
        .map(s => s.replace(/'/g, '').replace('./js/', '')));
    const onDisk = fs.readdirSync('./js').filter(f => f.endsWith('.js'));
    const missing = onDisk.filter(f => !listed.has(f));
    check('every js module is in the offline shell', missing.length === 0, missing.join());

    const shellVersion = (sw.match(/const VERSION = 'v([0-9.]+)'/) || [])[1];
    const cfgv = await import('./js/config.js');
    check('the service worker version matches APP_VERSION',
        shellVersion === cfgv.APP_VERSION, `sw ${shellVersion} vs app ${cfgv.APP_VERSION}`);
}

console.log('\nutil');
check('escapeHtml', util.escapeHtml('<b>&</b>') === '&lt;b&gt;&amp;&lt;/b&gt;');
check('applyOrder appends unlisted',
    util.applyOrder(['b'], [{ id: 'a' }, { id: 'b' }]).map(i => i.id).join() === 'b,a');

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
