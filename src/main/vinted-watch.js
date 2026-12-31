// Mouchard rate-limit Vinted : scanne chaque page vinted.fr et logge dans le Journal GB
// quand Vinted affiche un message de type « trop rapide / patientez / too many requests / 429… ».
// AUCUNE ACTION — juste détecter et logger, le temps qu'on voie le vrai texte pour faire un vrai fix
// (pause DotB + backoff) ensuite.
const { CDP } = require('./cdp');

// Texte visible sur la page Vinted : on affinera après avoir vu les vrais messages
const PATTERN_SRC = `trop rapide|patientez|patience|trop de tentatives|trop de requ[êe]tes|too many requests|too many attempts|slow down|rate.?limit|429|try again later|r[ée]essaye[rz]?.{0,30}(plus tard|dans quelques)|please wait|a moment|momentan[eé]ment indisponible`;

const WATCH_SCRIPT = `(() => {
  if (window.__gbVintedWatch) return;
  window.__gbVintedWatch = true;
  const RE = /${PATTERN_SRC}/i;
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const scan = () => {
    try {
      const txt = ((document.body && document.body.innerText) || '').slice(0, 20000);
      if (!RE.test(txt)) return;
      // Plus petit bloc visible qui contient le match, pour un extrait propre
      const node = [...document.querySelectorAll('div, section, main, aside, p, span, h1, h2, h3, li')]
        .filter((e) => vis(e) && RE.test(e.innerText || '') && (e.innerText || '').length < 600)
        .sort((a, b) => (a.innerText.length) - (b.innerText.length))[0];
      const extrait = ((node && node.innerText) || (txt.match(RE) || [''])[0]).replace(/\\s+/g, ' ').trim().slice(0, 240);
      console.warn('[GB_VINTED_RATE_LIMIT]' + JSON.stringify({ e: extrait, u: location.href }));
    } catch (e) {}
  };
  let t = null;
  const trigger = () => { clearTimeout(t); t = setTimeout(scan, 800); };
  if (document.readyState !== 'loading') scan(); else document.addEventListener('DOMContentLoaded', scan);
  window.addEventListener('load', scan);
  new MutationObserver(trigger).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();`;

const INJECT_IF_VINTED = `if (/(^|\\.)vinted\\.fr$/.test(location.hostname)) { ${WATCH_SCRIPT} }`;

// Page Vinted officielle de rate-limit (vue le 31/12 par Raphaël) :
// « You are rate limited — We are sorry, but access to this site is blocked for this computer, due to too many requests. »
// Quand on voit ce texte précis, on déclenche une action (pas juste un log).
const RATE_LIMIT_PAGE_RE = /you are rate limited|blocked for this computer|too many requests/i;

class VintedWatch {
  constructor(port, { log, onRateLimit }) {
    this.port = port;
    this.log = log || (() => {});
    this.onRateLimit = onRateLimit || (() => {}); // appelé 1x par incident (anti-spam 5 min)
    this.cdp = null;
    this.closed = false;
    this.seen = new Map(); // anti-spam : clé (url+extrait) -> dernier timestamp
    this.lastAction = 0;    // anti-spam action auto : 1x / 5 min max
  }

  async start() {
    this.cdp = await CDP.forPort(this.port);
    this.cdp.on((m) => {
      if (m.method === 'Target.attachedToTarget') this.onAttached(m.params).catch(() => {});
      else if (m.method === 'Runtime.consoleAPICalled') this.onConsole(m).catch(() => {});
      else if (m.method === 'Network.responseReceived') this.onResponse(m).catch(() => {});
    });
    this.cdp.socket.on('close', () => { this.closed = true; });
    await this.cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    return this;
  }

  async onAttached({ sessionId, targetInfo }) {
    if (targetInfo.type !== 'page' && targetInfo.type !== 'iframe') return;
    const c = this.cdp;
    await c.send('Page.enable', {}, sessionId).catch(() => {});
    await c.send('Runtime.enable', {}, sessionId).catch(() => {});
    await c.send('Network.enable', {}, sessionId).catch(() => {});
    // Injection sur chaque nouveau document (y compris après navigation)
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECT_IF_VINTED, runImmediately: true }, sessionId).catch(() => {});
    // Si la page est déjà chargée, on injecte aussi tout de suite
    await c.send('Runtime.evaluate', { expression: INJECT_IF_VINTED, returnByValue: false }, sessionId).catch(() => {});
    // Sous-cibles (iframes, workers)
    await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId).catch(() => {});
  }

  logRate(info, extra = '') {
    const key = (info.u || '') + '|' + (info.e || '').slice(0, 60);
    const now = Date.now();
    if ((this.seen.get(key) || 0) > now - 60000) return; // 1 fois par minute max
    this.seen.set(key, now);
    const host = (() => { try { return new URL(info.u).hostname; } catch { return ''; } })();
    this.log(`⚠ Vinted rate-limit${extra ? ' ' + extra : ''} · ${host} · ${(info.u || '').slice(0, 120)} — « ${info.e || ''} »`, 'warn');
    // Action auto UNIQUEMENT pour la page officielle « You are rate limited »
    // (les autres matches peuvent être du texte dans un article et ne doivent pas tout arrêter)
    if (RATE_LIMIT_PAGE_RE.test(info.e || '') || extra === '[réseau]') {
      if (now - this.lastAction < 5 * 60_000) return;
      this.lastAction = now;
      try { this.onRateLimit({ url: info.u || '', extrait: info.e || '', reseau: extra === '[réseau]' }); } catch (e) { this.log(`action rate-limit échouée — ${e.message}`, 'warn'); }
    }
  }

  async onConsole(m) {
    const args = m.params && m.params.args;
    if (!args || !args.length) return;
    const first = args[0];
    if (!first || first.type !== 'string' || !first.value || first.value.indexOf('[GB_VINTED_RATE_LIMIT]') !== 0) return;
    let info; try { info = JSON.parse(first.value.slice('[GB_VINTED_RATE_LIMIT]'.length)); } catch { return; }
    this.logRate(info);
  }

  async onResponse(m) {
    const r = m.params && m.params.response;
    if (!r) return;
    if (r.status !== 429) return;
    try {
      const h = new URL(r.url).hostname;
      if (!/(^|\.)vinted\.(fr|com|[a-z.]+)$/i.test(h)) return;
    } catch { return; }
    this.logRate({ u: r.url, e: `HTTP 429 (${r.statusText || 'Too Many Requests'})` }, '[réseau]');
  }

  stop() {
    this.closed = true;
    if (this.cdp) this.cdp.close();
  }
}

module.exports = { VintedWatch };
