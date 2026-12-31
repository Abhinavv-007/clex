// A picture of what is on screen right now, as a canvas the GPU can tear up.
//
// The page is cloned into an SVG <foreignObject> together with its own
// stylesheets, fonts and pictures, and the browser draws that as an image.
// Three things do not survive the trip by themselves and are put back by
// hand: units and media queries that depend on the window, positions that
// depend on the scroll (sticky, inner scrollers), and pixels that live
// outside the markup (canvas, video, form values).
//
// Safari has a long history of drawing foreignObject wrongly, so two marker
// squares are drawn below the picture and read back. If either is not where
// it should be, take() resolves to null and the ink runs without a picture.

const XHTML = 'http://www.w3.org/1999/xhtml';
const SVGNS = 'http://www.w3.org/2000/svg';
const DROP = new Set(['SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'STYLE', 'LINK', 'IFRAME', 'OBJECT', 'EMBED', 'AUDIO', 'SOURCE']);
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const MARK = 8;              // px of proof strip under the picture

const assets = new Map();    // url -> Promise<data url | ''>
let sheet = null;            // { key, css }

const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = reject;
  r.readAsDataURL(blob);
});

function asset(url, max = 700000) {
  if (!assets.has(url)) {
    assets.set(url, fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b && b.size <= max ? toDataUrl(b) : ''))
      .catch(() => ''));
  }
  return assets.get(url);
}

/* ---- Stylesheets ---- */

const strip = (s) => String(s || '').replace(/["']/g, '').trim().toLowerCase();

// Where a face's first run of characters begins and ends. The browser and the
// file spell the same range differently: U+0-FF, U+0000-00FF.
function start(range) {
  const [a, b] = (strip(range).split(',')[0].replace('u+', '') || '0-10ffff').split('-');
  return `${parseInt(a, 16)}-${parseInt(b || a, 16)}`;
}

// Every rule that applies at this window size, flattened to text.
function collect(rules, base, out, faces) {
  for (const rule of rules) {
    const kind = rule.constructor.name;
    if (kind === 'CSSMediaRule') {
      if (matchMedia(rule.conditionText || rule.media.mediaText).matches) collect(rule.cssRules, base, out, faces);
    } else if (kind === 'CSSImportRule') {
      try { if (rule.styleSheet) collect(rule.styleSheet.cssRules, rule.styleSheet.href || base, out, faces); } catch { /* another origin */ }
    } else if (kind === 'CSSFontFaceRule') {
      faces.push({
        family: strip(rule.style.getPropertyValue('font-family')),
        style: rule.style.getPropertyValue('font-style') || 'normal',
        weight: rule.style.getPropertyValue('font-weight') || '400',
        range: rule.style.getPropertyValue('unicode-range') || '',
        css: rule.cssText,
        base
      });
    } else if (/Keyframe|ViewTransition|CSSPageRule|CounterStyle/.test(kind)) {
      continue;
    } else {
      out.push(absolute(rule.cssText, base));
    }
  }
}

// Data URLs are stepped over whole: an inline SVG has url(%23id)s of its own.
const absolute = (css, base) => css.replace(/url\("data:[^"]*"\)|url\('data:[^']*'\)|url\((["']?)(?!data:|#|["'])([^"')]+)\1\)/g, (m, q, u) => {
  if (!u) return m;
  try { return `url("${new URL(u, base).href}")`; } catch { return m; }
});

// Font sheets from another origin cannot be read through the CSSOM, but the
// host serves them to a fetch. Only @font-face matters in them.
async function foreignFaces(href, faces) {
  try {
    const text = await (await fetch(href)).text();
    for (const [, body] of text.matchAll(/@font-face\s*{([^}]*)}/g)) {
      const get = (p) => (body.match(new RegExp(`${p}\\s*:\\s*([^;]+)`)) || [])[1] || '';
      faces.push({ family: strip(get('font-family')), style: get('font-style').trim() || 'normal', weight: get('font-weight').trim() || '400', range: get('unicode-range').trim(), css: `@font-face{${body}}`, base: href });
    }
  } catch { /* offline, or not allowed: the fallback face is used */ }
}

// 1vh in an image is a hundredth of the image, not of the phone's window.
function units() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;width:0;top:0;left:0';
  document.body.appendChild(probe);
  const px = {};
  for (const u of ['vh', 'svh', 'lvh', 'dvh', 'vw', 'svw', 'lvw', 'dvw', 'vmin', 'vmax', 'svmin', 'svmax', 'lvmin', 'lvmax', 'dvmin', 'dvmax']) {
    probe.style.height = `100${u}`;
    px[u] = probe.getBoundingClientRect().height / 100;
  }
  probe.remove();
  return (css) => css.replace(/(^|[^\w#.-])(-?(?:\d+\.?\d*|\.\d+))([sld]?v(?:h|w|min|max))\b/g, (m, a, n, u) => (px[u] ? `${a}${+(n * px[u]).toFixed(4)}px` : m));
}

async function styles() {
  const loaded = [];
  document.fonts.forEach((f) => { if (f.status === 'loaded') loaded.push(f); });
  const key = `${innerWidth}x${innerHeight}|${loaded.length}|${document.styleSheets.length}`;
  if (sheet && sheet.key === key) return sheet.css;

  const out = [], faces = [], wait = [];
  for (const s of document.styleSheets) {
    if (s.disabled || (s.media.mediaText && !matchMedia(s.media.mediaText).matches)) continue;
    try { collect(s.cssRules, s.href || document.baseURI, out, faces); }
    catch { if (s.href) wait.push(foreignFaces(s.href, faces)); }
  }
  await Promise.all(wait);
  // The root of an image is its <svg>. Rules for the page's root have to meet
  // on the copied <html> instead, or :root and html[data-theme] would set the
  // same names on two different elements. Same specificity, other element.
  let css = units()(out.join('\n')).replace(/:root\b/g, '[data-root]');

  // Pictures used by the stylesheet.
  const urls = [...new Set([...css.matchAll(/url\("((?!data:|#)[^"]+)"\)/g)].map((m) => m[1]))];
  const found = await Promise.all(urls.map((u) => asset(u, 260000)));
  const map = new Map(urls.map((u, i) => [u, found[i]]));
  css = css.replace(/url\("((?!data:|#)[^"]+)"\)/g, (m, u) => `url("${map.get(u) || BLANK}")`);

  // Only the faces the page is actually set in.
  const fonts = await Promise.all(loaded.map(async (f) => {
    const face = faces.find((c) => c.family === strip(f.family) && c.style === f.style && c.weight.replace(/\s+/g, ' ') === f.weight && start(c.range) === start(f.unicodeRange));
    const src = face && face.css.match(/url\((["']?)([^"')]+)\1\)/);
    if (!src) return '';
    const data = src[2].startsWith('data:') ? src[2] : await asset(new URL(src[2], face.base).href);
    return data ? `@font-face{font-family:"${f.family.replace(/["']/g, '')}";font-style:${f.style};font-weight:${f.weight};font-stretch:${f.stretch || 'normal'};src:url("${data}")${face.range ? `;unicode-range:${face.range}` : ''}}` : '';
  }));

  css = `${fonts.join('')}\n${css}\n*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`;
  sheet = { key, css };
  return css;
}

/* ---- Markup ---- */

// Chromium drops a CSS picture whose data URL is longer than about 2 MB, and
// says nothing. A halftone on a sharp screen is well past that as a PNG.
const LONGEST = 1.5e6;

function opaque(c) {
  const t = document.createElement('canvas');
  t.width = t.height = 48;
  const x = t.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return false;
  return true;
}

function encode(c) {
  if (c.width * c.height > 4e5 && opaque(c)) {
    const jpeg = c.toDataURL('image/jpeg', 0.92);
    if (jpeg.length < LONGEST) return jpeg;
  }
  const png = c.toDataURL('image/png');
  if (png.length < LONGEST || c.width < 64) return png;
  // Still too long: a little softer is better than not there.
  const less = document.createElement('canvas');
  less.width = Math.round(c.width * 0.7);
  less.height = Math.max(1, Math.round(c.height * 0.7));
  less.getContext('2d').drawImage(c, 0, 0, less.width, less.height);
  return encode(less);
}

// The still a picture element is showing, no larger than it is on screen.
function still(el, w, h, dpr) {
  const nw = el.naturalWidth || el.videoWidth || el.width, nh = el.naturalHeight || el.videoHeight || el.height;
  if (!nw || !nh || (el.tagName === 'VIDEO' && el.readyState < 2)) return '';
  const k = Math.min(1, Math.max(w * dpr / nw, h * dpr / nh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(nw * k));
  c.height = Math.max(1, Math.round(nh * k));
  try {
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return el.tagName === 'VIDEO' ? c.toDataURL('image/jpeg', 0.86) : encode(c);
  } catch { return ''; }
}

function clonePage(ignore, dpr) {
  const vw = innerWidth, vh = innerHeight;
  const root = document.documentElement;

  // Where script-free animations have taken things.
  const moved = new Map();
  for (const a of document.getAnimations ? document.getAnimations() : []) {
    const fx = a.effect;
    if (!fx || !fx.target || fx.pseudoElement) continue;
    const props = moved.get(fx.target) || new Set();
    for (const k of fx.getKeyframes()) for (const p in k) if (!/^(offset|computedOffset|easing|composite)$/.test(p)) props.add(p);
    moved.set(fx.target, props);
  }

  // Sticky things sit where the scroll has pushed them. Read both places in
  // one go: as they are, then for an instant as if they did not stick.
  const all = document.body.getElementsByTagName('*');
  const sticky = [];
  for (const el of all) if (getComputedStyle(el).position === 'sticky') sticky.push(el);
  const push = new Map();
  if (sticky.length) {
    const at = sticky.map((el) => el.getBoundingClientRect());
    const was = sticky.map((el) => el.getAttribute('style'));
    sticky.forEach((el) => { el.style.setProperty('position', 'relative', 'important'); el.style.setProperty('inset', 'auto', 'important'); });
    const rest = sticky.map((el) => el.getBoundingClientRect());
    sticky.forEach((el, i) => { if (was[i] === null) el.removeAttribute('style'); else el.setAttribute('style', was[i]); });
    sticky.forEach((el, i) => {
      let x = at[i].left - rest[i].left, y = at[i].top - rest[i].top;
      for (let up = el.parentElement; up; up = up.parentElement) {
        const j = sticky.indexOf(up);
        if (j >= 0) { x -= at[j].left - rest[j].left; y -= at[j].top - rest[j].top; break; }
      }
      push.set(el, [x, y]);
    });
  }

  const seen = (r) => r.bottom > -40 && r.top < vh + 40 && r.right > -40 && r.left < vw + 40;

  function copy(el) {
    if (el.nodeType === 3) return document.createTextNode(el.nodeValue.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));
    if (el.nodeType !== 1 || DROP.has(el.tagName) || (ignore && el.matches(ignore))) return null;
    const c = el.tagName === 'VIDEO' || el.tagName === 'CANVAS' ? document.createElement('img') : el.cloneNode(false);
    if (el.namespaceURI === SVGNS) {
      const props = moved.get(el);
      if (props) { const cs = getComputedStyle(el); for (const p of props) c.style[p] = cs[p]; }
      for (const kid of el.childNodes) { const k = copy(kid); if (k) c.appendChild(k); }
      return c;
    }
    const tag = el.tagName;

    if (tag === 'IMG' || tag === 'CANVAS' || tag === 'VIDEO') {
      const cs = getComputedStyle(el);
      if (cs.display !== 'none') {
        const r = el.getBoundingClientRect();
        const data = seen(r) && r.width > 0 && cs.visibility !== 'hidden' ? still(el, r.width, r.height, dpr) : '';
        c.style.width = cs.width;
        c.style.height = cs.height;
        // A player inside an image draws its controls, so a still stands in.
        // For a canvas too: the picture waits for an img, but may be drawn
        // before a CSS background has arrived.
        if (tag !== 'IMG') {
          c.className = el.className;
          for (const p of ['display', 'position', 'top', 'right', 'bottom', 'left', 'zIndex', 'objectFit', 'objectPosition', 'opacity', 'transform', 'translate', 'rotate', 'scale', 'transformOrigin', 'margin', 'maxWidth', 'maxHeight', 'background', 'maskImage', 'filter', 'clipPath', 'borderRadius', 'visibility', 'mixBlendMode']) c.style[p] = cs[p];
        }
        c.removeAttribute('srcset'); c.removeAttribute('sizes'); c.removeAttribute('loading');
        c.setAttribute('src', data || BLANK);
      } else if (tag === 'IMG') { c.removeAttribute('srcset'); c.setAttribute('src', BLANK); }
    } else if (tag === 'INPUT') {
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) c.setAttribute('checked', ''); else c.removeAttribute('checked'); }
      else if (el.type !== 'file' && el.type !== 'password') c.setAttribute('value', el.value);
    } else if (tag === 'TEXTAREA') {
      c.textContent = el.value;
      return c;
    }

    const props = moved.get(el);
    if (props) { const cs = getComputedStyle(el); for (const p of props) if (p.startsWith('--')) c.style.setProperty(p, cs.getPropertyValue(p)); else c.style[p] = cs[p]; }
    const off = push.get(el);
    if (off) {
      c.style.setProperty('position', 'relative', 'important');
      c.style.setProperty('inset', 'auto', 'important');
      c.style.setProperty('left', `${off[0]}px`, 'important');
      c.style.setProperty('top', `${off[1]}px`, 'important');
    }
    for (const kid of el.childNodes) { const k = copy(kid); if (k) c.appendChild(k); }
    const sx = el.scrollLeft, sy = el.scrollTop;
    if ((sx || sy) && el !== document.body) for (const k of c.children) k.style.translate = `${-sx}px ${-sy}px`;
    return c;
  }

  const html = root.cloneNode(false);
  const body = copy(document.body);
  body.style.setProperty('position', 'relative', 'important');
  body.style.setProperty('top', `${-window.scrollY}px`, 'important');
  html.appendChild(body);
  return { html, root };
}

/* ---- Picture ---- */

function load(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.decode ? img.decode().then(() => resolve(img), () => resolve(img)) : resolve(img));
    img.onerror = reject;
    img.src = src;
  });
}

export const warm = () => styles().catch(() => {});

/**
 * @param {{ ignore?: string, scale?: number }} [options]
 * @returns {Promise<{ canvas: HTMLCanvasElement, scale: number } | null>}
 */
export async function take({ ignore = '', scale = Math.min(devicePixelRatio || 1, 2) } = {}) {
  try {
    const css = await styles();
    const w = document.documentElement.clientWidth, h = innerHeight;
    const swap = units();
    const { html, root } = clonePage(ignore, scale);
    const size = getComputedStyle(root).fontSize;

    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h + MARK));
    svg.style.cssText = `font-size:${size};display:block;width:${w}px;height:${h + MARK}px;max-width:none;overflow:hidden`;
    const style = document.createElementNS(SVGNS, 'style');
    style.textContent = css;
    const view = document.createElementNS(SVGNS, 'foreignObject');
    view.setAttribute('width', String(w));
    view.setAttribute('height', String(h));
    view.style.overflow = 'hidden';
    html.setAttribute('data-root', '');
    html.style.cssText += `;display:flow-root;width:${w}px;min-height:${h}px;font-size:${size}`;
    view.appendChild(html);
    const proof = document.createElementNS(SVGNS, 'foreignObject');
    proof.setAttribute('y', String(h));
    proof.setAttribute('width', String(w));
    proof.setAttribute('height', String(MARK));
    const strip = document.createElementNS(XHTML, 'div');
    strip.setAttribute('style', `all:initial;display:block;position:relative;width:${w}px;height:${MARK}px;background:#00f`);
    strip.innerHTML = `<i style="all:initial;position:absolute;left:${w - 40}px;top:0;width:40px;height:${MARK}px;background:#0f0;transform:translateX(-40px)"></i>`;
    proof.appendChild(strip);
    svg.append(style, view, proof);

    const text = swap(new XMLSerializer().serializeToString(svg));
    const url = await toDataUrl(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
    let img = await load(url);

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    const ua = navigator.userAgent;
    const safari = /iP(hone|ad|od)/.test(ua) || (/safari/i.test(ua) && !/chrom(e|ium)|android/i.test(ua));
    // WebKit reports the image ready before the fonts and pictures inside it
    // are, and only a first draw sets them loading.
    for (let i = 0; i < (safari ? 3 : 1); i++) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, Math.round((h + MARK) * scale));
      if (safari && i < 2) await new Promise((r) => setTimeout(r, 40));
    }
    const small = document.createElement('canvas');
    small.width = w;
    small.height = MARK;
    const test = small.getContext('2d', { willReadFrequently: true });
    test.drawImage(img, 0, -h, w, h + MARK);
    img = null;
    const px = (x) => test.getImageData(x, MARK / 2, 1, 1).data;
    const a = px(20), b = px(w - 60);
    if (!(a[2] > 200 && a[1] < 60 && b[1] > 200 && b[2] < 60)) return null;
    return { canvas, scale };
  } catch {
    return null;
  }
}
