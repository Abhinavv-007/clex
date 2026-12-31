/* ==========================================================================
   Clex — theme

   Light (bone) and dark (charcoal). Until the visitor picks one, the site
   follows the OS. Switching sets something loose: it climbs out of the toggle,
   tears whatever is on screen off the page and drags it home, and the new
   theme is what it leaves behind (js/symbiote/). On a machine that can't run
   it the theme spills outward from the toggle in a view transition, and under
   reduced motion it simply changes.
   ========================================================================== */

const THEME_KEY = 'clex-theme-v3';
const REVEAL_MS = 650;

/** @returns {'light' | 'dark'} */
export function readTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    return 'light';
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function initTheme() {
  applyTheme(readTheme());

  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  mq?.addEventListener?.('change', (event) => {
    if (hasStoredPreference()) return;
    applyTheme(event.matches ? 'dark' : 'light');
  });

  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    button.addEventListener('pointerenter', warm, { once: true });
    // The finger is down: have the picture of the page ready before it lifts.
    button.addEventListener('pointerdown', () => { void symbiote()?.then((s) => s?.brace()); });
    button.addEventListener('click', (event) => { void toggleTheme(/** @type {MouseEvent} */ (event)); });
  });

  const idle = window.requestIdleCallback || ((/** @type {() => void} */ run) => setTimeout(run, 1000));
  const later = () => setTimeout(() => idle(warm), 1800);
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
}

function hasStoredPreference() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark' || saved === 'light';
  } catch {
    return false;
  }
}

/** @param {'light' | 'dark'} theme */
function applyTheme(theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;

  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    button.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
  });

  // Keep the browser chrome (mobile address bar) in step with the page.
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', bg || (theme === 'dark' ? '#121210' : '#f2eee7'));
  });

  window.dispatchEvent(new CustomEvent('clex:theme', { detail: { theme } }));
}

/* ---- The symbiote ---- */

// Black going dark, wheat coming back. The sheens are the site's own jade and
// gold, caught in something wet.
const LOOKS = {
  dark: { light: false, base: [0.02, 0.022, 0.021], sheenA: [0.34, 0.62, 0.48], sheenB: [0.72, 0.56, 0.32], fibre: [0.97, 0.955, 0.92], rough: 17, screen: 0 },
  light: { light: true, base: [0.95, 0.895, 0.785], sheenA: [1, 0.978, 0.915], sheenB: [0.55, 0.435, 0.27], fibre: [0.3, 0.295, 0.28], rough: 17, screen: 0 },
};

/** @type {Promise<ReturnType<typeof import('./symbiote/index.js').createSymbiote> | null> | null} */
let loaded = null;

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Loaded once the page is idle. Null where it would only stutter. */
function symbiote() {
  const nav = /** @type {Navigator & { deviceMemory?: number, connection?: { saveData?: boolean } }} */ (navigator);
  if (reduced() || (nav.deviceMemory || 8) <= 2 || (nav.hardwareConcurrency || 8) <= 2 || nav.connection?.saveData) return null;
  loaded ||= Promise.all([import('./symbiote/index.js'), import('./symbiote/takes.json')])
    .then(([m, takes]) => m.createSymbiote({
      sprite: { src: '/sound/symbiote.mp3', takes: takes.default, level: 0.8 },
      looks: LOOKS,
    }))
    .catch(() => { loaded = null; return null; });
  return loaded;
}

function warm() {
  void symbiote()?.then((s) => s?.warm());
}

/** @param {MouseEvent} [event] */
export async function toggleTheme(event) {
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  const from = originOf(event);
  const commit = () => {
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
  };

  if (reduced()) {
    commit();
    return;
  }

  const s = await symbiote();
  if (!s || s.broken) {
    reveal(from, commit);
    return;
  }
  if (s.busy) return;
  await s.run({
    ...from,
    to: next,
    commit: () => {
      // Under the goo the colours change at once. Left to ease, they would
      // still be easing in the holes it opens.
      root.classList.add('theme-turning');
      commit();
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-turning')));
    },
  });
}

/**
 * The plain way: the new theme opens as a circle from the toggle.
 * @param {{ x: number, y: number }} from
 * @param {() => void} commit
 */
function reveal({ x, y }, commit) {
  const root = document.documentElement;
  if (typeof document.startViewTransition !== 'function') {
    commit();
    return;
  }
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

  root.classList.add('theme-switching');
  const transition = document.startViewTransition(commit);
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: REVEAL_MS, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    })
    .catch(() => { /* aborted — the theme is committed either way */ });
  transition.finished.finally(() => root.classList.remove('theme-switching'));
}

/** @param {MouseEvent | undefined} event */
function originOf(event) {
  const pressed = event?.currentTarget;
  const button = pressed instanceof Element ? pressed : document.querySelector('[data-theme-toggle]');
  if (button) {
    const rect = button.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return { x: innerWidth - 40, y: 40 };
}
