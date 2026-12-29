// Lancement automatique des automatisations DotB (page dotb.html de l'extension).
// La page doit rester ouverte : « Si vous fermez cette page, elles s'arrêteront. »
const { Human } = require('./warm');

const DOTB_EXT_ID = 'ancgmmmephcjikpmffmfinnlpamekedn';
const DOTB_PAGE = `chrome-extension://${DOTB_EXT_ID}/dotb.html?site=https%3A%2F%2Fwww.vinted.fr`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CARDS = [
  { key: 'likes', title: /automatisation des messages aux likes|messages aux likes/i, label: 'Messages aux likes' },
  { key: 'agent', title: /smart agent v2/i, label: 'Smart Agent v2' },
  { key: 'orders', title: /flux de commandes?/i, label: 'Flux de commandes' },
  { key: 'bridge', title: /^bridge$/i, label: 'Bridge' },
];
const RANGE_2H = /\b2\s*(h|heures?)\b|2 derni[eè]res heures|deux (derni[eè]res )?heures/i;
// Plage « traiter les messages / notifications de… » choisie dans GB Browser (Paramètres → DotB).
const RANGES = {
  new: /uniquement les nouve|seulement les nouve|only new/i,
  '2h': /\b2\s*(derni[eè]res?\s*)?(h|heures?|hours?)\b|deux (derni[eè]res )?heures/i,
  '24h': /\b24\s*(derni[eè]res?\s*)?(h|heures?|hours?)\b|derni[eè]res 24|\b1\s*(dernier\s*)?(jour|day)\b|dernier jour|last day/i,
  '3d': /\b3\s*(derniers?\s*)?(j|jours?|days?)\b|trois (derniers )?jours/i,
  '7d': /\b7\s*(derniers?\s*)?(j|jours?|days?)\b|semaine|week/i,
};
const RANGE_LABELS = { new: 'nouveaux uniquement', '2h': '2 h', '24h': '24 h', '3d': '3 jours', '7d': '7 jours' };

// Trouve la carte d'une automatisation (renvoie une fonction JS pour Human.clickEl).
// On part des boutons d'action VISIBLES (Démarrer / Arrêter…) hors du menu latéral, et on remonte
// jusqu'au plus petit bloc qui contient le titre — le menu de gauche contient aussi « Smart Agent v2 »,
// « Messages aux likes »… et ne doit jamais être pris pour une carte.
const ACTION_RE = /^(d[ée]marrer|arr[êe]ter|start|stop|connecter|d[ée]connecter|activer|lancer|pause)/i;
const cardJs = (re) => `(() => {
  const re = ${re};
  const act = ${ACTION_RE};
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const isAct = (b) => vis(b) && act.test(norm(b.innerText)) && !b.closest('nav, aside, [role=navigation]');
  let best = null;
  for (const b of [...document.querySelectorAll('button')].filter(isAct)) {
    let n = b;
    for (let i = 0; i < 10 && n.parentElement; i++) {
      n = n.parentElement;
      if ([...n.querySelectorAll('button')].filter(isAct).length > 1) break; // on a dépassé la carte
      const lines = (n.innerText || '').split('\\n').map(norm).filter(Boolean);
      if (lines.some((l) => l.length < 60 && re.test(l))) {
        if (!best || n.innerText.length < best.innerText.length) best = n;
        break;
      }
    }
  }
  return best;
})`;

async function openDotbTab(cdp, pageUrl = DOTB_PAGE) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const base = pageUrl.split('?')[0];
  let t = targetInfos.find((x) => x.type === 'page' && x.url.startsWith(base));
  let targetId = t && t.targetId;
  if (!targetId) ({ targetId } = await cdp.send('Target.createTarget', { url: pageUrl }));
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId).catch(() => {});
  // RAM : l'onglet DotB n'a pas besoin d'images ni de vidéos (on clique sur des textes)
  await cdp.send('Network.enable', {}, sessionId).catch(() => {});
  await cdp.send('Network.setBlockedURLs', { urls: ['*.jpg', '*.jpeg', '*.png', '*.webp', '*.gif', '*.avif', '*.mp4', '*.webm'] }, sessionId).catch(() => {});
  // Les clics souris ne passent pas sur un onglet en arrière-plan : on l'affiche
  await cdp.send('Page.bringToFront', {}, sessionId).catch(() => {});
  return { targetId, sessionId };
}

async function waitFor(h, js, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await h.eval(js)) return true;
    await sleep(500);
  }
  return false;
}

// Démarre les automatisations demandées. Renvoie un résumé par carte.
async function startAutomations(cdp, { keys = ['likes', 'agent', 'orders', 'bridge'], log = () => {}, pageUrl, range = '2h' } = {}) {
  const RANGE_RE = RANGES[range] || RANGE_2H;
  const rangeLabel = RANGE_LABELS[range] || '2 h';
  const { sessionId } = await openDotbTab(cdp, pageUrl);
  const h = new Human(cdp, sessionId);
  // 13/12 (Raphaël : « des fois ça ne lance pas, je retrouve la page sur Dressing ») — DotB rouvre la DERNIÈRE section vue
  // (souvent « Dressing » après une hausse de prix) : le menu peut être replié et le mot « Automatisations » absent.
  // On accepte donc toute page DotB chargée, puis on navigue vers Automatisations plus bas.
  let ready = await waitFor(h, `!!document.body && /automatisations|dressing|smart agent|menu/i.test(document.body.innerText) && document.querySelectorAll('button').length > 3`, 25000);
  if (!ready) {
    await cdp.send('Page.navigate', { url: (pageUrl || DOTB_PAGE) + '#/automations' }, sessionId).catch(() => {});
    ready = await waitFor(h, `!!document.body && document.querySelectorAll('button').length > 3`, 20000);
  }
  if (!ready) throw new Error('la page DotB ne s’affiche pas (es-tu connecté à DotB dans ce profil ?)');
  // DotB peut s'ouvrir sur une autre section (Dressing…) : on va sur « Automatisations » et on vérifie
  // que les cartes (Smart Agent v2, Bridge…) sont bien affichées avant de continuer.
  // On est sur « Automatisations » quand le texte VISIBLE de la page contient « Pause nocturne »
  // (innerText ignore les sections cachées) ou qu'une vraie carte Smart Agent / Bridge est visible.
  const onAuto = `(/pause nocturne/i.test(document.body.innerText) || !!(${cardJs(/smart agent v2/i)})() || !!(${cardJs(/^bridge$/i)})())`;
  const navJs = (re) => `() => {
    const re = ${re};
    const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const txt = (el) => (el.innerText || '').replace(/\\s+/g, ' ').trim();
    const strong = [...document.querySelectorAll('button, a, [role=tab], [role=menuitem], [role=link], [data-sidebar=menu-button]')]
      .filter((el) => vis(el) && re.test(txt(el)));
    if (strong.length) return strong[strong.length - 1];
    const weak = [...document.querySelectorAll('li, div, span, p')]
      .filter((el) => vis(el) && re.test(txt(el)) && getComputedStyle(el).cursor === 'pointer');
    return weak[weak.length - 1] || null;
  }`;
  const jsClick = (finder) => h.eval(`(() => { const el = (${finder})(); if (!el) return false;
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    el.click(); return true; })()`);
  const steps = [
    ['clic souris « Automatisations »', () => h.clickEl(navJs(/^automatisations?$/i))],
    ['clic direct « Automatisations »', () => jsClick(navJs(/^automatisations?$/i))],
    ['ouverture du menu puis « Automatisations »', async () => {
      await jsClick(`() => [...document.querySelectorAll('button')].find((b) => /^menu$/i.test((b.innerText || '').trim()))`);
      await sleep(900);
      return jsClick(navJs(/^automatisations?$/i));
    }],
    ['clic « Smart Agent v2 » du menu', () => jsClick(navJs(/^smart agent v2$/i))],
    ['clic « Messages aux likes » du menu', () => jsClick(navJs(/^messages aux likes$/i))],
    ['adresse #/automations', () => cdp.send('Page.navigate', { url: (pageUrl || DOTB_PAGE) + '#/automations' }, sessionId).then(() => true, () => false)],
  ];
  const tried = [];
  for (const [label, run] of steps) {
    if (await h.eval(onAuto)) break;
    const ok = await run().catch(() => false);
    tried.push(`${label} : ${ok ? 'fait' : 'élément absent'}`);
    await waitFor(h, onAuto, 6000);
  }
  if (!(await h.eval(onAuto))) {
    const seen = await h.eval(`(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300)`).catch(() => '');
    log(`section Automatisations introuvable — essais : ${tried.join(' · ')} — page visible : ${seen}`);
  } else if (tried.length) log(`DotB : section Automatisations ouverte (${tried[tried.length - 1].split(' : ')[0]})`);
  const results = {};
  for (const card of CARDS.filter((c) => keys.includes(c.key))) {
    const find = cardJs(card.title);
    if (!(await h.eval(`!!${find}()`))) { results[card.key] = 'introuvable'; continue; }
    // 1) Plage horaire : « traiter … » selon le réglage (2 h, 24 h, 3 jours…)
    const hasCombo = await h.eval(`(() => { const c = ${find}(); return !!(c && c.querySelector('[role=combobox], select, button[aria-haspopup]')); })()`);
    if (hasCombo) {
      const isNative = await h.eval(`(() => { const c = ${find}(); return !!(c && c.querySelector('select')); })()`);
      if (isNative) {
        await h.eval(`(() => { const s = ${find}().querySelector('select'); const o = [...s.options].find((o) => ${RANGE_RE}.test(o.text)); if (!o) return false;
          const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      } else {
        const current = await h.eval(`(() => { const c = ${find}(); const b = c.querySelector('[role=combobox], button[aria-haspopup]'); return b ? b.innerText.trim() : ''; })()`);
        if (!RANGE_RE.test(current)) {
          await h.clickEl(`() => ${find}().querySelector('[role=combobox], button[aria-haspopup]')`);
          await sleep(700);
          const options = await h.eval(`[...document.querySelectorAll('[role=option], [role=menuitem], [role=menuitemradio]')].map((o) => o.innerText.trim())`) || [];
          const ok = await h.clickEl(`() => [...document.querySelectorAll('[role=option], [role=menuitem], [role=menuitemradio]')].find((o) => ${RANGE_RE}.test(o.innerText))`);
          if (!ok) {
            await h.key('Escape', 'Escape', 27);
            log(`${card.label} : option « ${rangeLabel} » introuvable (choix : ${options.join(' | ') || 'aucun'})`);
          }
          await sleep(600);
        }
      }
    }
    // En pause (DotB affiche « Reprendre » à côté de « Arrêter ») : avant, « Arrêter » suffisait à la croire active
    const REP = `() => [...(${find}() || document.createElement('i')).querySelectorAll('button')].find((b) => /^(reprendre|resume)/i.test(b.innerText.trim()))`;
    if (await h.eval(`!!(${REP})()`)) {
      await h.clickEl(REP).catch(() => {});
      results[card.key] = (await waitFor(h, `!(${REP})()`, 5000)) ? 'démarré' : 'en pause';
      await sleep(800); continue;
    }
    // 2) Bouton Démarrer (ou interrupteur)
    const state = await h.eval(`(() => {
      const c = ${find}(); if (!c) return 'introuvable';
      const btns = [...c.querySelectorAll('button')].map((b) => b.innerText.trim());
      if (btns.some((t) => /arr[êe]ter|stop|pause|d[ée]connecter|en cours/i.test(t))) return 'actif';
      const sw = c.querySelector('[role=switch], input[type=checkbox]');
      if (sw && !btns.some((t) => /^(d[ée]marrer|start|connecter|activer|lancer)/i.test(t))) {
        const on = sw.matches('input') ? sw.checked : sw.getAttribute('aria-checked') === 'true' || sw.dataset.state === 'checked';
        return on ? 'actif' : 'switch';
      }
      return btns.some((t) => /^(d[ée]marrer|start|connecter|activer|lancer)/i.test(t)) ? 'bouton' : 'inconnu';
    })()`);
    if (state === 'actif') { results[card.key] = 'déjà actif'; continue; }
    // Après le choix « 2 h », le menu déroulant peut encore bloquer les clics quelques instants
    // (overlay / pointer-events) : on le ferme et on laisse l'animation finir.
    if (await h.eval(`!!document.querySelector('[role=listbox], [role=menu], [data-radix-popper-content-wrapper]')`)) {
      await h.key('Escape', 'Escape', 27).catch(() => {});
    }
    await h.eval(`document.body.style.pointerEvents === 'none' && (document.body.style.pointerEvents = '')`).catch(() => {});
    await sleep(1200);
    const isOn = `(() => { const c = ${find}(); if (!c) return false;
      if ([...c.querySelectorAll('button')].some((b) => /arr[êe]ter|stop|pause|d[ée]connecter|en cours/i.test(b.innerText))) return true;
      const sw = c.querySelector('[role=switch], input[type=checkbox]');
      return !!sw && (sw.matches('input') ? sw.checked : sw.getAttribute('aria-checked') === 'true' || sw.dataset.state === 'checked'); })()`;
    const target = state === 'switch'
      ? `() => ${find}().querySelector('[role=switch], input[type=checkbox]')`
      : `() => [...${find}().querySelectorAll('button')].find((b) => /^(d[ée]marrer|start|connecter|activer|lancer)/i.test(b.innerText.trim()))`;
    const confirm = () => h.clickEl(`() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find((b) => /^(d[ée]marrer|confirmer|continuer|ok|oui|activer)/i.test(b.innerText.trim()))`).catch(() => {});
    let clicked = false;
    const tries = [
      () => h.clickEl(target),
      () => h.eval(`(() => { const el = (${target})(); if (!el) return false; el.focus(); el.click(); return true; })()`),
      async () => { await h.eval(`(() => { const el = (${target})(); if (el) el.focus(); })()`); await h.key('Enter', 'Enter', 13); return true; },
    ];
    for (const t of tries) {
      if (state !== 'bouton' && state !== 'switch') break;
      await t().catch(() => false);
      await sleep(1500);
      await confirm();
      if (await waitFor(h, isOn, 4000)) { clicked = true; break; }
    }
    if (!clicked && (state === 'bouton' || state === 'switch')) log(`${card.label} : « Démarrer » cliqué mais l'automatisation ne s'est pas lancée`);
    results[card.key] = clicked ? 'démarré' : state;
    await sleep(800);
  }
  await closeBlankTabs(cdp);
  return results;
}

// Arrête les automatisations en cours (prudence) : clique « Arrêter » sur chaque carte active
async function stopAutomations(cdp, { pageUrl } = {}) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const base = (pageUrl || DOTB_PAGE).split('?')[0];
  if (!targetInfos.some((x) => x.type === 'page' && x.url.startsWith(base))) return 0; // page fermée = rien ne tourne
  const { sessionId } = await openDotbTab(cdp, pageUrl);
  const h = new Human(cdp, sessionId);
  let n = 0;
  for (let i = 0; i < 6; i++) {
    const ok = await h.clickEl(`() => [...document.querySelectorAll('button')].find((b) => /^(arr[êe]ter|stop|d[ée]connecter)/i.test(b.innerText.trim()))`);
    if (!ok) break;
    n++;
    await sleep(1200);
    await h.clickEl(`() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find((b) => /^(arr[êe]ter|confirmer|oui|ok)/i.test(b.innerText.trim()))`).catch(() => {});
    await sleep(600);
  }
  return n;
}

// Diagnostic : capture + description des cartes et contrôles de la page
async function diagnose(cdp) {
  const { sessionId } = await openDotbTab(cdp);
  const h = new Human(cdp, sessionId);
  await waitFor(h, `document.querySelectorAll('button').length > 3`, 20000);
  await sleep(1500);
  const info = await h.eval(`(() => ({
    url: location.href,
    buttons: [...document.querySelectorAll('button')].map((b) => ({ text: b.innerText.trim().slice(0, 80), role: b.getAttribute('role'), aria: b.getAttribute('aria-checked') || b.getAttribute('aria-expanded'), haspopup: b.getAttribute('aria-haspopup') })),
    selects: [...document.querySelectorAll('select')].map((s) => [...s.options].map((o) => o.text)),
    switches: [...document.querySelectorAll('[role=switch], input[type=checkbox]')].map((s) => ({ checked: s.checked ?? s.getAttribute('aria-checked'), near: (s.closest('div') || {}).innerText?.slice(0, 120) })),
    headings: [...document.querySelectorAll('h1,h2,h3,h4')].map((x) => x.innerText.trim()),
    text: document.body.innerText.slice(0, 6000),
  }))()`);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId).catch(() => null);
  return { info, png: shot ? Buffer.from(shot.data, 'base64') : null };
}


// ───────────────────────── Hausse de prix en masse (Dressing → Action en masse → Modifier le prix) ─────────────────────────
// Reproduit les clics manuels : Dressing → cocher des articles → « Action en masse » → « Modifier le prix » →
// « Augmenter » + % → « Arrondir à 10 centimes » → valider. dryRun = on s'arrête AVANT de valider.
// Chaque étape est tracée + capture d'écran en cas de blocage (dossier renvoyé dans `shots`).
const TXT = (re) => `(() => { const re = ${re}; const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const els = [...document.querySelectorAll('button, a, [role=button], [role=menuitem], [role=tab], [role=option], label, li, span, div')].filter((e) => vis(e) && norm(e.innerText).length < 60 && re.test(norm(e.innerText)));
  // le plus petit élément (le plus profond) qui porte le texte
  els.sort((a, b) => norm(a.innerText).length - norm(b.innerText).length);
  return els[0] || null; })`;


// Ferme les onglets about:blank inutiles (ouverts « pour rien »)
async function closeBlankTabs(cdp) {
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    for (const t of targetInfos.filter((x) => x.type === 'page' && (x.url === 'about:blank' || x.url === ''))) {
      await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    }
  } catch { /* ignore */ }
}

// Ferme les onglets INUTILES d'un profil (RAM) : pages vides, nouvel onglet, accueil/récompenses Brave, doublons exacts.
// Jamais : la page DotB, les pages d'extensions, Vinted, SHEIN, le site GB, ni le dernier onglet du navigateur.
async function cleanTabs(cdp) {
  let closed = 0;
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pages = targetInfos.filter((x) => x.type === 'page');
    if (pages.length <= 1) return 0;
    const junk = /^(about:blank|chrome:\/\/newtab\/?|brave:\/\/newtab\/?|chrome:\/\/welcome|brave:\/\/welcome|brave:\/\/rewards|brave:\/\/wallet|chrome:\/\/new-tab-page|edge:\/\/newtab)/i;
    const protectedRe = /^chrome-extension:|dotb|vinted\.|shein\.|groupebarbaray|localhost|127\.0\.0\.1/i;
    const seen = new Set();
    let left = pages.length;
    for (const t of pages) {
      const u = t.url || '';
      let kill = junk.test(u) || u === '';
      if (!kill && !protectedRe.test(u) && /^https?:/i.test(u)) { if (seen.has(u)) kill = true; else seen.add(u); }
      if (kill && left > 1) { await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); left--; closed++; }
    }
  } catch { /* ignore */ }
  return closed;
}

// 2.9.47 (14/12, Raphaël : « ça garde google.com ouvert ») — une fois DotB démarré (qui a ouvert Vinted), l'onglet Google
// de l'ouverture du profil ne sert plus : on le ferme (RAM). Jamais s'il ne reste qu'un onglet.
async function closeGoogleTabs(cdp) {
  let closed = 0;
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pages = targetInfos.filter((x) => x.type === 'page');
    let left = pages.length;
    for (const t of pages) {
      if (/^https?:\/\/(www\.)?google\.[a-z.]+\/?(\?|#|$|webhp|search)/i.test(t.url || '') && left > 1) {
        await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); left--; closed++;
      }
    }
  } catch { /* ignore */ }
  return closed;
}

async function bulkRaise(cdp, { percent = 10, count = 20, round = true, dryRun = true, search = '', titles = [], log = () => {}, pageUrl } = {}) {
  try { return await bulkRaiseInner(cdp, { percent, count, round, dryRun, search, titles, log, pageUrl }); } finally {
    await closeBlankTabs(cdp);
    // 13/12 : on remet la page DotB sur « Automatisations » (sinon elle rouvre sur « Dressing » au prochain lancement)
    if (!dryRun) await backToAutomations(cdp, pageUrl).catch(() => {});
  }
}
async function backToAutomations(cdp, pageUrl) {
  const { sessionId } = await openDotbTab(cdp, pageUrl);
  const h = new Human(cdp, sessionId);
  await sleep(1500);
  const clicked = await h.clickEl(`() => [...document.querySelectorAll('button, a, [role=tab], [role=menuitem], [data-sidebar=menu-button]')].filter((el) => el.getClientRects().length && /^automatisations?$/i.test((el.innerText || '').trim())).pop() || null`).catch(() => false);
  if (!clicked) await cdp.send('Page.navigate', { url: (pageUrl || DOTB_PAGE) + '#/automations' }, sessionId).catch(() => {});
}
async function bulkRaiseInner(cdp, { percent, count, round, dryRun, search, titles, log, pageUrl }) {
  const steps = []; const shots = [];
  const { sessionId } = await openDotbTab(cdp, pageUrl);
  const h = new Human(cdp, sessionId);
  const snap = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId).catch(() => null);
    if (r) shots.push({ name, png: Buffer.from(r.data, 'base64') });
  };
  const step = async (name, fn) => {
    const ok = await fn().catch((e) => { steps.push(`${name} : erreur ${e.message}`); return false; });
    steps.push(`${name} : ${ok ? 'ok' : 'ÉCHEC'}`); if (!ok && /arrondi/i.test(name)) {
      const d = await h.eval(`(() => ({ selects: [...document.querySelectorAll('select')].map((s) => [...s.options].map((o) => o.text)), btns: [...document.querySelectorAll('[role=dialog] button, [role=dialog] [role=combobox], [role=dialog] label, [role=dialog] input')].map((b) => (b.tagName + ':' + (b.innerText || b.value || b.placeholder || '')).slice(0, 50)), dlg: ((document.querySelector('[role=dialog]') || {}).innerText || '').slice(0, 600) }))()`).catch(() => null);
      steps.push('formulaire : ' + JSON.stringify(d));
    }
    log(`${name} : ${ok ? 'ok' : 'ÉCHEC'}`);
    if (!ok) {
      await snap(name);
      const seen = await h.eval(`(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 500)`).catch(() => '');
      steps.push(`page visible : ${seen}`);
    }
    return ok;
  };
  const fail = async () => ({ ok: false, steps, shots });
  await waitFor(h, `document.querySelectorAll('button').length > 3`, 20000);
  await sleep(1200);
  // 1) Dressing (menu de gauche)
  if (!(await step('Dressing', async () => {
    const ok = await h.clickEl(TXT(/^(mon )?dressing$/i));
    await sleep(2500);
    return ok && (await waitFor(h, `document.querySelectorAll('input[type=checkbox], [role=checkbox]').length > 1`, 15000));
  }))) return fail();
  // 1b) 250 articles par page (réglage mémorisé par DotB) — sans bloquer si l'option n'existe pas
  await step('250 par page', async () => {
    const native = await h.eval(`(() => { for (const s of document.querySelectorAll('select')) { const o = [...s.options].find((o) => /^\\s*250\\b/.test(o.text));
      if (o) { if (s.value === o.value) return true; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; } } return false; })()`);
    if (native) { await sleep(2500); return true; }
    const cur = await h.eval(`(() => { const e = [...document.querySelectorAll('button, [role=combobox]')].find((b) => b.getClientRects().length && /^\\s*(10|20|25|30|50|100|250|500)\\s*(\\/|par|per|articles)?/i.test(b.innerText || '') && (b.innerText || '').length < 30); return e ? e.innerText.trim() : ''; })()`);
    if (/^250\b/.test(cur)) return true;
    if (!(await h.clickEl(`() => [...document.querySelectorAll('button, [role=combobox]')].find((b) => b.getClientRects().length && /^\\s*(10|20|25|30|50|100|250|500)\\s*(\\/|par|per|articles)?/i.test(b.innerText || '') && (b.innerText || '').length < 30)`))) return false;
    await sleep(700);
    const ok = await h.clickEl(TXT(/^250\b/));
    await sleep(2500);
    return ok;
  });
  if (search) {
    await step(`Recherche titre « ${search} »`, async () => {
      const ok = await h.clickEl(`() => [...document.querySelectorAll('input')].find((i) => i.getClientRects().length && /recherch|titre|search/i.test((i.placeholder || '') + (i.getAttribute('aria-label') || '')))`);
      if (!ok) return false;
      await h.eval(`(() => { const a = document.activeElement; if (a && a.select) a.select(); })()`);
      await h.type(search); await h.enter(); await sleep(2500);
      return true;
    });
  }
  // 2) Cocher des articles : UNIQUEMENT les cases des lignes (jamais la case « tout sélectionner » de l'en-tête),
  // jamais plus de 100 (limite DotB), et on vérifie le compteur « N selected » affiché par DotB.
  count = Math.max(1, Math.min(100, Number(count) || 20));
  const ROWS = `(() => { const vis = (el) => el.getClientRects().length > 0;
    return [...document.querySelectorAll('input[type=checkbox], [role=checkbox]')].filter((c) => vis(c)
      && !c.closest('thead, [role=columnheader], [role=dialog], nav, aside')
      && c.closest('tr, [role=row], li') && !c.closest('tr, [role=row]')?.querySelector('th, [role=columnheader]')); })()`;
  const selectedCount = `(() => { const m = (document.body.innerText || '').match(/(\\d+)\\s*(selected|sélectionn)/i); return m ? +m[1] : 0; })()`;
  let picked = 0;
  // Sélection PRÉCISE : soit des titres donnés (articles vus à augmenter), soit N lignes tirées au hasard (jamais consécutives).
  const label = titles && titles.length ? `${titles.length} article(s) par titre` : `${count} article(s) au hasard`;
  if (!(await step(`Cocher ${label}`, async () => {
    // décocher une éventuelle sélection existante (case de l'en-tête ou lignes déjà cochées)
    if ((await h.eval(selectedCount)) > 0) {
      for (let k = 0; k < 2 && (await h.eval(selectedCount)) > 0; k++) {
        await h.clickEl(`() => [...document.querySelectorAll('thead input[type=checkbox], [role=columnheader] [role=checkbox], thead [role=checkbox]')][0] || null`);
        await sleep(700);
      }
    }
    const wanted = (titles || []).map((t) => String(t).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean);
    const rowsJs = `(() => ${ROWS})()`;
    const nRows = await h.eval(`${ROWS}.length`);
    steps.push(`${nRows} ligne(s) visibles`);
    // lignes éligibles : on écarte les articles vendus / réservés / masqués / brouillons / supprimés (DotB ne propose alors pas « Modifier le prix »)
    const okRows = await h.eval(`(() => { const bad = /vendu|\\bsold\\b|r[ée]serv|masqu|hidden|brouillon|draft|supprim|deleted|expir/i;
      return ${ROWS}.map((c) => !bad.test(((c.closest('tr, [role=row], li') || {}).innerText || ''))); })()`) || [];
    const okIdx = new Set(okRows.map((v, i) => (v ? i : -1)).filter((i) => i >= 0));
    steps.push(`${nRows - okIdx.size} ligne(s) écartée(s) (vendu/réservé/masqué…)`);
    let idxs = [];
    if (wanted.length) {
      const found = await h.eval(`(() => { const w = ${JSON.stringify(wanted)}; const rows = ${ROWS};
        return w.map((t) => rows.findIndex((c) => ((c.closest('tr, [role=row], li') || {}).innerText || '').toLowerCase().replace(/\\s+/g, ' ').includes(t))); })()`);
      idxs = [...new Set((found || []).filter((i) => i >= 0 && okIdx.has(i)))];
      steps.push(`titres retrouvés : ${idxs.length}/${wanted.length}`);
    } else {
      const pool = Array.from({ length: nRows }, (_, i) => i).filter((i) => okIdx.has(i));
      for (let i = pool.length - 1; i > 0; i--) { const j2 = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j2]] = [pool[j2], pool[i]]; }
      idxs = pool.slice(0, Math.min(count, 100));
    }
    idxs = idxs.slice(0, 100);
    for (const i of idxs) {
      const ok = await h.clickEl(`() => { const c = ${ROWS}[${i}]; if (!c) return null; if (c.matches('input') ? c.checked : c.getAttribute('aria-checked') === 'true') return null; c.scrollIntoView({ block: 'center' }); return c; }`);
      if (ok) { picked++; await sleep(500 + Math.random() * 900); }
    }
    const titlesPicked = await h.eval(`(() => { const rows = ${ROWS}; return rows.filter((c) => c.matches('input') ? c.checked : c.getAttribute('aria-checked') === 'true').map((c) => ((c.closest('tr, [role=row], li') || {}).innerText || '').replace(/\\s+/g, ' ').slice(0, 50)); })()`);
    const n = await h.eval(selectedCount);
    steps.push(`${picked} clic(s), DotB affiche ${n} sélectionné(s) : ${(titlesPicked || []).join(' | ')}`);
    if (n > 0 && n !== picked) steps.push(`attention : ${picked} clic(s) mais DotB affiche ${n}`);
    return picked > 0 && (n === 0 || n <= Math.max(picked, 4));
  }))) return fail();
  await h.eval(`window.scrollTo(0, 0); document.querySelectorAll('*').forEach((e) => { if (e.scrollTop > 0 && e.scrollHeight > e.clientHeight + 50) e.scrollTop = 0; })`).catch(() => {});
  await sleep(1000);
  // 3) Action en masse
  if (!(await step('Action en masse', async () => {
    for (let k = 0; k < 3; k++) {
      const ok = (await h.clickEl(TXT(/^actions? en masse/i))) || (await h.clickEl(TXT(/en masse|bulk actions?/i)));
      await sleep(1200);
      // le menu s'est-il ouvert ? (présence de « Modifier le prix »)
      if (ok && await h.eval(`!!${TXT(/modifier (le )?prix|edit price|change price/i)}()`)) return true;
      if (ok) { await h.key('Escape', 'Escape', 27).catch(() => {}); await sleep(500); }
    }
    return false;
  }))) return fail();
  // 4) Modifier le prix
  if (!(await step('Modifier le prix', async () => { const ok = await h.clickEl(TXT(/^modifier (le )?prix/i)); await sleep(1500); return ok; }))) return fail();
  // 5) Baisser → Augmenter (select natif, radio, onglet ou menu déroulant)
  if (!(await step('Augmenter', async () => {
    const native = await h.eval(`(() => { const s = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /augment|hausse/i.test(o.text)));
      if (!s) return false; const o = [...s.options].find((o) => /augment|hausse/i.test(o.text));
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    if (native) return true;
    if (await h.clickEl(TXT(/^(augmenter|hausse)/i))) { await sleep(600); return true; }
    // menu déroulant affichant « Baisser » : on l'ouvre puis on choisit « Augmenter »
    if (await h.clickEl(TXT(/^(baisser|baisse|diminuer)/i))) { await sleep(700); return await h.clickEl(TXT(/^(augmenter|hausse)/i)); }
    return false;
  }))) return fail();
  // 6) Pourcentage
  if (!(await step(`Pourcentage ${percent} %`, async () => {
    const ok = await h.clickEl(`() => { const vis = (el) => el.getClientRects().length > 0;
      const ins = [...document.querySelectorAll('[role=dialog] input, dialog input, input')].filter((i) => vis(i) && /number|text|^$/.test(i.type || '') && !i.disabled);
      return ins.find((i) => /%|pourcent|percent|valeur|montant/i.test((i.placeholder || '') + (i.name || '') + (i.getAttribute('aria-label') || '') + ((i.closest('label,div') || {}).innerText || '').slice(0, 80))) || ins[ins.length - 1] || null; }`);
    if (!ok) return false;
    await h.key('a', 'KeyA', 65, '').catch(() => {});
    await h.eval(`(() => { const a = document.activeElement; if (a && a.select) a.select(); })()`);
    await h.type(String(percent));
    await sleep(400);
    return true;
  }))) return fail();
  // 7) Arrondir à 10 centimes
  if (round && !(await step('Arrondir à 10 centimes', async () => {
    const native = await h.eval(`(() => { for (const s of document.querySelectorAll('select')) { const o = [...s.options].find((o) => /10\\s*(c|cts|centimes)|0[,.]10/i.test(o.text));
      if (o) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; } } return false; })()`);
    if (native) return true;
    // case à cocher / interrupteur « arrondir » : on ne clique que s'il n'est pas déjà actif
    const state = await h.eval(`(() => { const re = /arrondi/i; const lab = [...document.querySelectorAll('label, div, span')].filter((e) => e.getClientRects().length && re.test(e.innerText || '') && (e.innerText || '').length < 120).sort((a, b) => a.innerText.length - b.innerText.length)[0];
      if (!lab) return 'none'; const c = lab.querySelector('input[type=checkbox], [role=switch], [role=checkbox]') || (lab.parentElement && lab.parentElement.querySelector('input[type=checkbox], [role=switch], [role=checkbox]'));
      if (!c) return 'label'; return (c.matches('input') ? c.checked : c.getAttribute('aria-checked') === 'true') ? 'on' : 'off'; })()`);
    if (state === 'on') return true;
    if (state === 'none') return false;
    if (state === 'off' && await h.clickEl(`() => { const lab = [...document.querySelectorAll('label, div, span')].filter((e) => e.getClientRects().length && /arrondi/i.test(e.innerText || '') && (e.innerText || '').length < 120).sort((a, b) => a.innerText.length - b.innerText.length)[0];
        return lab && (lab.querySelector('input[type=checkbox], [role=switch], [role=checkbox]') || (lab.parentElement && lab.parentElement.querySelector('input[type=checkbox], [role=switch], [role=checkbox]'))); }`)) return true;
    // liste déroulante personnalisée : on ouvre le bouton le plus proche du libellé « Arrondi » puis on choisit « 10 centimes »
    const opened = await h.clickEl(`() => { const lab = [...document.querySelectorAll('label, div, span, p')].filter((e) => e.getClientRects().length && /arrondi/i.test(e.innerText || '') && (e.innerText || '').length < 160).sort((a, b) => a.innerText.length - b.innerText.length)[0];
      if (!lab) return null; let n = lab; for (let i = 0; i < 4 && n; i++, n = n.parentElement) { const b = n.querySelector('button, [role=combobox], [role=radio], [role=switch], input[type=radio]'); if (b && b !== lab) return b; } return null; }`);
    if (opened) {
      await sleep(700);
      if (await h.clickEl(TXT(/(^|\s)(10\s*(c|cts|centimes?)|0[,.]10\s*€?)(\s|$)/i))) return true;
    }
    // dernier recours : le texte « 10 centimes » est une option cliquable
    await h.clickEl(TXT(/arrondi/i)); await sleep(600);
    return await h.clickEl(TXT(/^(10\s*(c|cts|centimes)|0[,.]10)/i));
  }))) return fail();
  await snap('formulaire rempli');
  if (dryRun) { steps.push('MODE À BLANC : formulaire rempli, non validé (page laissée ouverte)'); return { ok: true, dryRun: true, picked, steps, shots }; }
  // 8) Valider
  if (!(await step('Valider', async () => { const ok = await h.clickEl(TXT(/^(valider|appliquer|confirmer|enregistrer|modifier)$/i)); await sleep(2500); return ok; }))) return fail();
  await snap('après validation');
  return { ok: true, picked, steps, shots };
}

module.exports = { bulkRaise, cleanTabs, closeGoogleTabs, cardJs, startAutomations, stopAutomations, diagnose, DOTB_PAGE, DOTB_EXT_ID };
