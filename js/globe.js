// The world as a globe, in plain WebGL2 with no library.
//
// There is no 3D model here at all. The map is painted ONCE onto a flat
// canvas, and a very small shader works out, for each pixel of the screen,
// which latitude and longitude is showing there. Turning the globe therefore
// costs the same whatever is painted on it: no country is a 3D shape, so none
// of them can sink into the sphere, bleed into a neighbour, or come out
// inside-out and paint the ocean - which is how the first globe failed.
//
// Two images are used. The BASE one covers the whole world and is always
// there. When the globe comes to rest, a DETAIL one is painted for just the
// part being looked at, at the screen's own resolution, so borders stay sharp
// however far in you are.
//
// Nothing runs while nothing moves: a frame is drawn only when it is asked
// for, so a hidden or resting globe costs nothing.

const RAD = Math.PI / 180;
const BASE_WIDTH = 4096;
const DETAIL_MAX = 4096;
const DETAIL_IDLE_MS = 160;
const MAX_LAT = 88;
const MAX_ZOOM = 40;
const TAP_SLOP_PX = 8;
const MIN_LANDMASS_SHARE = 0.004; // smaller than this of a country: no picture on it
const MIN_IMAGE_PX = 12;
const LARGE_IMAGE_PX = 330;   // the thumbnails' own size
const FINGER_PX = 16;         // how near a tiny island a tap has to land
const FADE_MS = 380;          // one colouring into the next

const HOME = { lon: 24, lat: 28, zoom: 1 };

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uMid; uniform float uR; uniform vec2 uLat; uniform float uLon;
uniform sampler2D uBase; uniform sampler2D uDetail; uniform sampler2D uBefore;
uniform float uWest;      // longitude of the base image's left edge
uniform vec4 uBox;        // detail image: west, south, width, height (radians)
uniform float uHasDetail; uniform vec3 uRim;
uniform float uFade;      // how far the new colours have replaced the old picture
out vec4 outColor;
const float PI = 3.14159265358979;

vec3 world(float lat, float lon) {
    float u = (lon - uWest) / (2. * PI);
    // The image wraps, so its coordinate jumps by one along a line. Measured
    // across that jump the picture looks infinitely squashed and a smear is
    // drawn down it; measuring from whichever copy does not jump avoids it.
    float a = fract(u), b = fract(u + .5) - .5;
    float uu = fwidth(a) <= fwidth(b) + 1e-6 ? a : b;
    vec3 c = texture(uBase, vec2(uu, .5 - lat / PI)).rgb;
    vec2 d = vec2(mod(lon - uBox.x, 2. * PI) / uBox.z, 1. - (lat - uBox.y) / uBox.w);
    vec3 fine = texture(uDetail, clamp(d, 0., 1.)).rgb;
    vec2 e = smoothstep(vec2(0.), vec2(.02), min(d, 1. - d));
    return mix(c, fine, uHasDetail * e.x * e.y);
}

vec4 globe() {
    vec2 q = (gl_FragCoord.xy - uMid) / uR;
    float r = length(q);
    float px = 1. / uR;
    vec2 s = r > .99999 ? q * (.99999 / r) : q;
    float z = sqrt(1. - dot(s, s));
    float lat = asin(clamp(z * uLat.x + s.y * uLat.y, -1., 1.));
    vec3 c = world(lat, uLon + atan(s.x, z * uLat.y - s.y * uLat.x));
    // Light from the upper left, and the edge falling into shade.
    float light = dot(vec3(s, z), normalize(vec3(-.35, .45, .82)));
    c *= mix(.62, 1.04, smoothstep(-.25, .8, light));
    c = mix(c, uRim, smoothstep(1. - 2.5 * px, 1. - 1. * px, r) * .8);
    float cover = clamp((1. - r) * uR + .5, 0., 1.);
    return vec4(c * cover, cover);
}

void main() {
    outColor = globe();
    if (uFade < 1.) outColor = mix(texelFetch(uBefore, ivec2(gl_FragCoord.xy), 0), outColor, uFade);
}`;

function compile(gl) {
    const program = gl.createProgram();
    [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(([type, src]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        gl.attachShader(program, s);
    });
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        throw new Error('globe shader: ' + gl.getProgramInfoLog(program));
    }
    return program;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrapLon = d => ((d + 180) % 360 + 360) % 360 - 180;

// ---------- the countries as flat shapes ----------
// One Path2D per country, in plain degrees with north down the canvas, so the
// same shape serves both images under a different transform.
function prepareCountries(features, codeOf) {
    return features.map(f => {
        const g = f.geometry;
        const polys = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
        const path = new Path2D();
        const pieces = polys.map(rings => {
            const box = [Infinity, Infinity, -Infinity, -Infinity];
            rings.forEach((ring, n) => {
                ring.forEach(([lon, lat], i) => {
                    if (i) path.lineTo(lon, -lat); else path.moveTo(lon, -lat);
                    if (n) return;
                    if (lon < box[0]) box[0] = lon;
                    if (lat < box[1]) box[1] = lat;
                    if (lon > box[2]) box[2] = lon;
                    if (lat > box[3]) box[3] = lat;
                });
                path.closePath();
            });
            const midLat = (box[1] + box[3]) / 2;
            return {
                rings, box, path: null, lon: (box[0] + box[2]) / 2, lat: midLat,
                area: (box[2] - box[0]) * (box[3] - box[1]) * Math.cos(midLat * RAD),
            };
        }).sort((a, b) => b.area - a.area);
        const box = pieces.reduce((b, p) => [
            Math.min(b[0], p.box[0]), Math.min(b[1], p.box[1]),
            Math.max(b[2], p.box[2]), Math.max(b[3], p.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
        return { code: codeOf(f), feature: f, path, pieces, box };
    });
}

function inRings(rings, lon, lat) {
    let inside = false;
    rings.forEach(ring => {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
        }
    });
    return inside;
}

// options:
//   features    GeoJSON features, longitudes running from `west` to west + 360
//   codeOf(f)   country code, or null for land that is drawn but not tappable
//   styleOf(code) -> { fillColor, fillOpacity, image? }; the image is laid
//               over each of the country's landmasses, cropped by its coast
//   onLargeImages(codes)   countries now showing their image drawn big
//   onHover(code | null)   mouse only
//   colors      { ocean, border, grid }
//   onPick(code | null), onMove(), onFrame(ms between frames while moving)
export function createGlobe(container, options) {
    const { features, codeOf, styleOf, colors } = options;
    const west = options.west;
    const countries = prepareCountries(features, codeOf);
    const byCode = new Map();
    countries.forEach(c => { if (c.code && !byCode.has(c.code)) byCode.set(c.code, c); });

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab;outline-offset:-3px';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Globe. Arrow keys turn it, plus and minus zoom.');
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true });
    if (!gl) throw new Error('This device cannot draw the globe (no WebGL2).');
    container.appendChild(canvas);

    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const view = { ...HOME };
    let w = 0, h = 0, dpr = 1, fitR = 1;
    let program, loc, baseTex, detailTex, beforeTex, detailBox = null, fadeFrom = 0;
    let frame = 0, moving = null, detailTimer = 0, lastFrameAt = 0, dead = false;
    const radius = () => fitR * view.zoom;       // CSS px

    // ---------- painting the two images ----------
    function piecePath(p) {
        if (p.path) return p.path;
        p.path = new Path2D();
        p.rings.forEach(ring => {
            ring.forEach(([lon, lat], i) => i ? p.path.lineTo(lon, -lat) : p.path.moveTo(lon, -lat));
            p.path.closePath();
        });
        return p.path;
    }

    // Each landmass wears its own copy of the picture, sized to itself. The canvas is in degrees, where everything far north is
    // stretched sideways, so the picture is stretched by the same amount and
    // comes out in its true shape once it is on the globe.
    function paintImage(ctx, c, image, place, sx, sy, seen) {
        const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
        if (!iw || !ih) return 0;
        let largest = 0;
        c.pieces.forEach(p => {
            const dw = p.box[2] - p.box[0], dh = p.box[3] - p.box[1];
            if (p.area < c.pieces[0].area * MIN_LANDMASS_SHARE) return;
            if (Math.max(dw * sx, dh * sy) < MIN_IMAGE_PX || !seen(p.box)) return;
            const squash = Math.max(0.15, Math.cos(p.lat * RAD));
            const scale = Math.max(dw * squash / iw, dh / ih);
            const w = iw * scale / squash, h = ih * scale;
            ctx.save();
            place();
            ctx.clip(piecePath(p));
            ctx.clip(c.path, 'evenodd');     // not over the countries inside it
            ctx.globalAlpha = 1;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(image, p.lon - w / 2, -p.lat - h / 2, w, h);
            ctx.restore();
            largest = Math.max(largest, h * sy);
        });
        return largest;
    }

    function paint(ctx, box, sx, sy, linePx) {
        // Rows of degrees to rows of pixels; the box is [west, south, east, north].
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.ocean;
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.lineJoin = 'round';

        const large = [];
        const shifts = [-360, 0, 360].filter(s => west + s < box[2] && west + 360 + s > box[0]);
        shifts.forEach(shift => {
            const place = () => ctx.setTransform(sx, 0, 0, sy, (shift - box[0]) * sx, box[3] * sy);
            const stroke = path => {
                // Back to pixel units for the pen, so a line is as thick east-
                // west as it is north-south.
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                const scaled = new Path2D();
                scaled.addPath(path, new DOMMatrix([sx, 0, 0, sy, (shift - box[0]) * sx, box[3] * sy]));
                ctx.stroke(scaled);
            };
            countries.forEach(c => {
                if (c.box[2] + shift < box[0] || c.box[0] + shift > box[2] ||
                    c.box[3] < box[1] || c.box[1] > box[3]) return;
                const style = styleOf(c.code);
                place();
                ctx.globalAlpha = style.fillOpacity;
                ctx.fillStyle = style.fillColor;
                ctx.fill(c.path, 'evenodd');
                if (style.image) {
                    const px = paintImage(ctx, c, style.image, place, sx, sy, b =>
                        b[2] + shift > box[0] && b[0] + shift < box[2] && b[3] > box[1] && b[1] < box[3]);
                    if (px > LARGE_IMAGE_PX) large.push(c.code);
                }
                // Antarctica's outline runs along the edge of the data, which
                // is not a coast; everything tappable has a real border.
                if (!c.code) return;
                ctx.globalAlpha = 1;
                ctx.strokeStyle = colors.border;
                ctx.lineWidth = linePx;
                stroke(c.path);
            });
        });

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = colors.grid;
        ctx.lineWidth = linePx * 0.8;
        ctx.beginPath();
        for (let lon = Math.ceil(box[0] / 30) * 30; lon <= box[2]; lon += 30) {
            const x = (lon - box[0]) * sx;
            ctx.moveTo(x, (box[3] - 75) * sy);
            ctx.lineTo(x, (box[3] + 75) * sy);
        }
        for (let lat = -60; lat <= 60; lat += 30) {
            const y = (box[3] - lat) * sy;
            ctx.moveTo(0, y); ctx.lineTo(ctx.canvas.width, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
        return large;
    }

    function makeCanvas(cw, ch) {
        const c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        return c;
    }

    function upload(tex, image, mips) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, mips ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    }

    function paintBase() {
        const width = Math.min(BASE_WIDTH, gl.getParameter(gl.MAX_TEXTURE_SIZE));
        const c = makeCanvas(width, width / 2);
        const s = width / 360;
        paint(c.getContext('2d'), [west, -90, west + 360, 90], s, s, 1.3);
        upload(baseTex, c, true);
        c.width = 0; // hand the memory back now, not whenever it is collected
    }

    // The patch being looked at, at the resolution it is being looked at.
    function paintDetail() {
        detailBox = null;
        if (dead || gl.isContextLost() || !w) return;
        const reach = Math.min(90, Math.asin(Math.min(1, Math.hypot(w, h) / 2 / radius())) / RAD);
        // Out at the edge of the disc the land is seen side on and needs no
        // extra sharpness, so a far-out view stops short of it.
        const latReach = Math.min(reach * 1.08, 72);
        const south = Math.max(-90, view.lat - latReach), north = Math.min(90, view.lat + latReach);
        const farLat = Math.min(80, Math.abs(view.lat) + latReach);
        const lonReach = Math.min(110, latReach / Math.cos(farLat * RAD));
        const perDeg = radius() * dpr * RAD;
        const cos = Math.max(0.2, Math.cos(Math.max(0, Math.abs(view.lat) - latReach / 2) * RAD));
        const limit = Math.min(DETAIL_MAX, gl.getParameter(gl.MAX_TEXTURE_SIZE));
        const cw = Math.round(clamp(2 * lonReach * perDeg * cos, 64, limit));
        const ch = Math.round(clamp((north - south) * perDeg, 64, limit));
        const sx = cw / (2 * lonReach), sy = ch / (north - south);
        if (sx <= BASE_WIDTH / 360 && sy <= BASE_WIDTH / 360) { requestDraw(); return; }
        const box = [view.lon - lonReach, south, view.lon + lonReach, north];
        const c = makeCanvas(cw, ch);
        const large = paint(c.getContext('2d'), box, sx, sy, Math.max(1, dpr * 0.8));
        upload(detailTex, c, false);
        c.width = 0;
        detailBox = box;
        requestDraw();
        if (large.length && options.onLargeImages) options.onLargeImages(large);
    }

    function scheduleDetail() {
        clearTimeout(detailTimer);
        detailTimer = setTimeout(paintDetail, DETAIL_IDLE_MS);
    }

    // ---------- drawing ----------
    function setup() {
        program = compile(gl);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const at = gl.getAttribLocation(program, 'p');
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
        loc = {};
        ['uMid', 'uR', 'uLat', 'uLon', 'uBase', 'uDetail', 'uBefore', 'uWest', 'uBox', 'uHasDetail',
            'uRim', 'uFade']
            .forEach(n => { loc[n] = gl.getUniformLocation(program, n); });
        const probe = makeCanvas(1, 1).getContext('2d');
        probe.fillStyle = colors.grid;
        probe.fillRect(0, 0, 1, 1);
        const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
        gl.uniform3f(loc.uRim, r / 255, g / 255, b / 255);
        gl.uniform1f(loc.uWest, west * RAD);
        gl.uniform1i(loc.uBase, 0);
        gl.uniform1i(loc.uDetail, 1);
        gl.uniform1i(loc.uBefore, 2);
        baseTex = gl.createTexture();
        detailTex = gl.createTexture();
        beforeTex = gl.createTexture();
        fadeFrom = 0;
        upload(beforeTex, makeCanvas(1, 1), false);
        upload(detailTex, makeCanvas(1, 1), false);
        paintBase();
    }

    function draw() {
        frame = 0;
        if (dead || gl.isContextLost() || !w) return;
        const now = performance.now();
        if (options.onFrame && now - lastFrameAt < 200) options.onFrame(now - lastFrameAt);
        lastFrameAt = now;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, baseTex);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, detailTex);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, beforeTex);
        gl.activeTexture(gl.TEXTURE0);
        const fade = fadeFrom ? clamp((now - fadeFrom) / FADE_MS, 0, 1) : 1;
        if (fade === 1) fadeFrom = 0; else requestDraw();
        gl.uniform1f(loc.uFade, fade);
        gl.uniform2f(loc.uMid, canvas.width / 2, canvas.height / 2);
        gl.uniform1f(loc.uR, radius() * dpr);
        gl.uniform2f(loc.uLat, Math.sin(view.lat * RAD), Math.cos(view.lat * RAD));
        gl.uniform1f(loc.uLon, view.lon * RAD);
        gl.uniform1f(loc.uHasDetail, detailBox ? 1 : 0);
        const b = detailBox || [0, 0, 1, 1];
        gl.uniform4f(loc.uBox, b[0] * RAD, b[1] * RAD, (b[2] - b[0]) * RAD, (b[3] - b[1]) * RAD);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (options.onMove) options.onMove();
    }
    function requestDraw() { if (!frame && !dead) frame = requestAnimationFrame(draw); }

    function moved() {
        view.lat = clamp(view.lat, -MAX_LAT, MAX_LAT);
        view.lon = wrapLon(view.lon);
        view.zoom = clamp(view.zoom, 0.7, MAX_ZOOM);
        fadeFrom = 0;       // the old picture is of a place no longer in view
        requestDraw();
        scheduleDetail();
    }

    function resize() {
        const cw = container.clientWidth, ch = container.clientHeight;
        if (!cw || !ch) return;     // hidden: keep what we have
        w = cw; h = ch;
        dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        fitR = Math.min(w, h) / 2 * 0.92;
        fadeFrom = 0;
        cancelAnimationFrame(frame);
        draw();                     // now, or the cleared canvas flashes
        scheduleDetail();
    }

    // ---------- where things are ----------
    function screenToWorld(x, y) {
        const sx = (x - w / 2) / radius(), sy = (h / 2 - y) / radius();
        const r2 = sx * sx + sy * sy;
        if (r2 >= 1) return null;
        const z = Math.sqrt(1 - r2), s = Math.sin(view.lat * RAD), c = Math.cos(view.lat * RAD);
        return {
            lat: Math.asin(z * s + sy * c) / RAD,
            lon: wrapLon(view.lon + Math.atan2(sx, z * c - sy * s) / RAD),
        };
    }
    function worldToScreen(lon, lat) {
        const d = (lon - view.lon) * RAD, p = lat * RAD, p0 = view.lat * RAD;
        const z = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(d);
        return {
            x: w / 2 + radius() * Math.cos(p) * Math.sin(d),
            y: h / 2 - radius() * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(d)),
            visible: z > 0.05,
        };
    }

    function countryAt(x, y) {
        const at = screenToWorld(x, y);
        if (!at) return null;
        const lon = at.lon < west ? at.lon + 360 : at.lon;
        let best = null;
        // A country's own outline can appear twice: this file records the hole
        // Lesotho makes in South Africa as a second South African shape. So a
        // point belongs to a country when it is inside an odd number of its
        // shapes - the same rule the fill is painted by.
        countries.forEach(c => {
            if (!c.code) return;
            let inside = false, area = 0, shape = null;
            c.pieces.forEach(p => {
                if (lon < p.box[0] || lon > p.box[2] || at.lat < p.box[1] || at.lat > p.box[3]) return;
                if (inRings(p.rings, lon, at.lat)) { inside = !inside; area = p.area; shape = p; }
            });
            if (inside && (!best || area < best.area)) best = { code: c.code, area, shape };
        });
        // Beside a speck of an island a fingertip covers more sea than island,
        // so the nearest one within reach is meant. On land that applies only
        // to a country too small to hit (Vatican, Monaco), and only close in.
        if (best && view.zoom < 10) return best.code;
        const halfPx = p => Math.max(p.box[2] - p.box[0], p.box[3] - p.box[1]) / 2 * RAD * radius();
        if (best && halfPx(best.shape) <= FINGER_PX) return best.code;   // hit the small one itself
        let near = FINGER_PX, code = best ? best.code : null;
        countries.forEach(c => {
            if (!c.code || (best && (c.code === best.code || halfPx(c.pieces[0]) > 5))) return;
            c.pieces.forEach(p => {
                if (halfPx(p) > FINGER_PX) return;
                const s = worldToScreen(p.lon, p.lat);
                const d = Math.hypot(s.x - x, s.y - y);
                if (s.visible && d < near) { near = d; code = c.code; }
            });
        });
        return code;
    }

    // ---------- moving ----------
    function stopMotion() { if (moving) cancelAnimationFrame(moving); moving = null; }

    function flyTo(target, ms = 900) {
        stopMotion();
        const from = { ...view };
        const to = { lon: from.lon + wrapLon(target.lon - from.lon), lat: target.lat, zoom: target.zoom || from.zoom };
        if (calm.matches) { Object.assign(view, to); moved(); return; }
        const start = performance.now();
        const step = now => {
            const t = Math.min(1, (now - start) / ms), e = t * t * (3 - 2 * t);
            view.lon = from.lon + (to.lon - from.lon) * e;
            view.lat = from.lat + (to.lat - from.lat) * e;
            view.zoom = from.zoom * Math.pow(to.zoom / from.zoom, e);
            moving = t < 1 ? requestAnimationFrame(step) : null;
            moved();
        };
        moving = requestAnimationFrame(step);
    }

    // Zooms about a point on the screen, which stays where it is.
    function zoomBy(factor, at) {
        const before = screenToWorld(at.x, at.y);
        view.zoom = clamp(view.zoom * factor, 0.7, MAX_ZOOM);
        const after = before && screenToWorld(at.x, at.y);
        if (after && view.zoom > 1) {
            view.lon += clamp(wrapLon(before.lon - after.lon), -8, 8);
            view.lat += clamp(before.lat - after.lat, -8, 8);
        }
    }

    function turn(dx, dy) {
        const k = 1 / radius() / RAD;
        // Near a pole a degree of longitude is short, so it takes more of them
        // to follow the finger - up to a point, or it would spin like a top.
        view.lon -= dx * k / Math.max(0.35, Math.cos(view.lat * RAD));
        view.lat += dy * k;
        moved();
    }

    function glide(vx, vy) {
        if (calm.matches || Math.hypot(vx, vy) < 0.08) return;
        let last = performance.now();
        const step = now => {
            const dt = Math.min(50, now - last);
            last = now;
            turn(vx * dt, vy * dt);
            const f = Math.exp(-dt / 280);
            vx *= f; vy *= f;
            moving = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : null;
        };
        moving = requestAnimationFrame(step);
    }

    const pointers = new Map();
    let travelled = 0, pinch = 0, trail = [], multi = false, tapped = null;
    const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const spread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

    canvas.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
        stopMotion();
        if (!pointers.size) { travelled = 0; multi = false; trail = []; tapped = null; }
        pointers.set(e.pointerId, local(e));
        if (pointers.size === 2) { pinch = spread(); multi = true; }
        canvas.style.cursor = 'grabbing';
    });
    // At most once a frame: a mouse reports far more often than that.
    let hoverAt = null, hovered = null;
    const setHover = code => {
        if (code === hovered) return;
        hovered = code;
        options.onHover(code);
    };
    const hover = at => {
        if (!options.onHover) return;
        if (!at) { hoverAt = null; setHover(null); return; }
        if (!hoverAt) requestAnimationFrame(() => {
            if (hoverAt && !dead && !pointers.size) setHover(countryAt(hoverAt.x, hoverAt.y));
            hoverAt = null;
        });
        hoverAt = at;
    };
    canvas.addEventListener('pointerleave', () => hover(null));

    canvas.addEventListener('pointermove', e => {
        const was = pointers.get(e.pointerId);
        if (!was) { if (e.pointerType === 'mouse') hover(local(e)); return; }
        const now = local(e), dx = now.x - was.x, dy = now.y - was.y;
        pointers.set(e.pointerId, now);
        travelled += Math.hypot(dx, dy);
        if (pointers.size === 2) {
            const s = spread();
            const [a, b] = [...pointers.values()];
            if (pinch > 0 && s > 0) zoomBy(s / pinch, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            pinch = s;
            turn(dx / 2, dy / 2);
        } else if (pointers.size === 1 && (travelled > TAP_SLOP_PX || multi)) {
            turn(dx, dy);
            trail.push({ x: now.x, y: now.y, t: e.timeStamp });
            if (trail.length > 8) trail.shift();
        }
    });
    const release = (e, cancelled) => {
        if (!pointers.has(e.pointerId)) return;
        const at = local(e);
        pointers.delete(e.pointerId);
        if (pointers.size) { trail = []; return; }
        canvas.style.cursor = 'grab';
        if (cancelled) return;
        if (!multi && travelled <= TAP_SLOP_PX) { tapped = at; return; }
        // Speed over the last stretch of the drag, from the events' own times:
        // a slow phone delivers fewer of them, but their times are still right.
        const last = trail[trail.length - 1];
        if (!last || e.timeStamp - last.t > 90) return;   // held still, then let go
        const first = trail.find(p => last.t - p.t < 160 && p !== last);
        if (!first) return;
        const dt = Math.max(8, last.t - first.t);
        glide(clamp((last.x - first.x) / dt, -4, 4), clamp((last.y - first.y) / dt, -4, 4));
    };
    canvas.addEventListener('pointerup', e => release(e, false));
    canvas.addEventListener('pointercancel', e => release(e, true));
    // Answered on the click that follows, not as the finger lifts: a window
    // opened any earlier would receive that same click itself, and a tap on a
    // country would also press whatever appeared under the finger.
    canvas.addEventListener('click', () => {
        const at = tapped;
        tapped = null;
        if (at && options.onPick) options.onPick(countryAt(at.x, at.y));
    });

    canvas.addEventListener('wheel', e => {
        e.preventDefault();
        stopMotion();
        const px = e.deltaY * (e.deltaMode === 1 ? 32 : 1);
        zoomBy(Math.exp(-clamp(px, -240, 240) * 0.0018), local(e));
        moved();
    }, { passive: false });

    canvas.addEventListener('keydown', e => {
        const step = 60;
        const closer = f => { zoomBy(f, { x: w / 2, y: h / 2 }); moved(); };
        const act = {
            ArrowLeft: () => turn(step, 0), ArrowRight: () => turn(-step, 0),
            ArrowUp: () => turn(0, step), ArrowDown: () => turn(0, -step),
            '+': () => closer(1.25), '=': () => closer(1.25),
            '-': () => closer(0.8),
        }[e.key];
        if (!act || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        stopMotion();
        act();
    });

    // A phone may take the GPU away while the app is in the background.
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); stopMotion(); });
    canvas.addEventListener('webglcontextrestored', () => { detailBox = null; setup(); moved(); });

    const watcher = new ResizeObserver(resize);
    setup();
    watcher.observe(container);
    resize();

    return {
        // Colours changed: repaint both images. The globe does not move.
        // The new colours fade in over a picture of the old ones.
        repaint(fade) {
            if (gl.isContextLost()) return;
            const soft = fade && w && !calm.matches;
            if (soft) {
                cancelAnimationFrame(frame);
                draw();
                gl.activeTexture(gl.TEXTURE2);
                gl.bindTexture(gl.TEXTURE_2D, beforeTex);
                gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, canvas.width, canvas.height, 0);
                gl.activeTexture(gl.TEXTURE0);
            }
            paintBase();
            paintDetail();
            if (soft) fadeFrom = performance.now();
            requestDraw();
        },
        // Only the sharp patch, for when a better picture arrived.
        repaintDetail() { scheduleDetail(); },
        // Fits several countries at once, as far as a globe can show them.
        flyToCountries(codes) {
            const at = codes.map(c => byCode.get(c)).filter(Boolean).map(c => {
                const { lon, lat } = c.pieces[0], k = Math.cos(lat * RAD);
                return [k * Math.cos(lon * RAD), k * Math.sin(lon * RAD), Math.sin(lat * RAD)];
            });
            const sum = at.reduce((a, b) => a.map((v, i) => v + b[i]), [0, 0, 0]);
            const len = Math.hypot(...sum);
            if (len < 1e-6) return;
            const mid = sum.map(v => v / len);
            const widest = Math.max(...at.map(v => Math.acos(clamp(v[0] * mid[0] + v[1] * mid[1] + v[2] * mid[2], -1, 1))));
            const zoom = widest > 1.2 ? 1 : clamp(0.75 / Math.sin(Math.max(widest, 0.01)), 1, 6);
            flyTo({ lon: Math.atan2(mid[1], mid[0]) / RAD, lat: clamp(Math.asin(mid[2]) / RAD, -MAX_LAT, MAX_LAT), zoom });
        },
        flyToCountry(code) {
            const c = byCode.get(code);
            if (!c) return;
            const p = c.pieces[0];
            const span = Math.max((p.box[2] - p.box[0]) * Math.cos(p.lat * RAD), p.box[3] - p.box[1], 0.6);
            flyTo({ lon: p.lon, lat: p.lat, zoom: clamp(55 / span, 1, 14) });
        },
        reset() { flyTo(HOME); },
        // Where a country's label belongs, or null when it is round the back.
        anchor(code) {
            const c = byCode.get(code);
            if (!c) return null;
            const s = worldToScreen(c.pieces[0].lon, c.pieces[0].lat);
            return s.visible ? s : null;
        },
        countryAt,
        view,
        destroy() {
            dead = true;
            stopMotion();
            clearTimeout(detailTimer);
            cancelAnimationFrame(frame);
            watcher.disconnect();
            const lose = gl.getExtension('WEBGL_lose_context');
            if (lose) lose.loseContext();
            canvas.remove();
        },
    };
}
