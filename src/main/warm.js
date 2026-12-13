// Warm « humain » : Google, leboncoin, Wikipédia, sites FR — vraie frappe clavier,
// mouvements de souris, défilement à la molette, clics, acceptation des cookies.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const ri = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => [...arr].sort(() => Math.random() - 0.5);

// ── Recherches « au hasard » réalistes ───────────────
const OBJETS = ['commode', 'table basse', 'buffet', 'armoire', 'chaise', 'bureau', 'lampe de chevet', 'miroir', 'canapé d’angle', 'fauteuil',
  'vélo électrique', 'poussette', 'machine à café', 'tondeuse', 'perceuse', 'aspirateur', 'barbecue', 'trottinette', 'console', 'appareil photo',
  'doudoune', 'manteau en laine', 'sac à main', 'baskets', 'bottes', 'montre', 'enceinte bluetooth', 'lit bébé', 'étagère', 'tapis'];
const QUALIFS = ['bois massif', 'en chêne', 'vintage', 'scandinave', 'en cuir', 'en rotin', 'industriel', 'blanc', 'noir', 'en métal', 'pliable', 'ancien', 'design', 'reconditionné', ''];
const SUFFIXES = ["d'occasion", 'occasion', 'pas cher', 'prix', 'avis', 'comment choisir', 'à vendre', 'bon état', 'livraison', ''];
const INFOS = ['recette gratin dauphinois', 'météo Lyon ce week-end', 'horaires marée Saint-Malo', 'comment détartrer une bouilloire', 'programme télé ce soir',
  'meilleur film 2025', 'recette pâte à crêpes', 'distance Paris Bordeaux', 'comment enlever une tache de gras', 'résultat ligue 1', 'ouverture piscine municipale',
  'recette cookies moelleux', 'comment planter des tomates', 'idée sortie dimanche', 'horaire déchetterie', 'prix essence aujourd’hui', 'histoire de la tour Eiffel',
  'comment faire un noeud de cravate', 'recette soupe potiron', 'jours fériés 2026', 'meilleure crème hydratante', 'que faire à Nantes', 'calories banane'];
const LBC = ['commode', 'vélo', 'canapé', 'table', 'poussette', 'lampe', 'buffet', 'chaise', 'bureau', 'armoire', 'tondeuse', 'miroir', 'jeux société', 'livres'];
const SITES = [
  // actu
  'https://www.lemonde.fr/', 'https://www.lefigaro.fr/', 'https://www.20minutes.fr/', 'https://www.ouest-france.fr/', 'https://www.leparisien.fr/',
  'https://www.francetvinfo.fr/', 'https://www.bfmtv.com/', 'https://www.liberation.fr/', 'https://www.lepoint.fr/', 'https://www.lequipe.fr/',
  // cuisine, maison, jardin
  'https://www.marmiton.org/', 'https://cuisine.journaldesfemmes.fr/', 'https://www.750g.com/', 'https://www.leroymerlin.fr/', 'https://www.castorama.fr/',
  'https://www.maisonsdumonde.com/FR/fr', 'https://www.ikea.com/fr/fr/', 'https://www.mr-bricolage.fr/', 'https://www.jardiland.com/',
  // shopping
  'https://www.decathlon.fr/', 'https://www.fnac.com/', 'https://www.boulanger.com/', 'https://www.darty.com/', 'https://www.cdiscount.com/',
  'https://www.carrefour.fr/', 'https://www.leclercdrive.fr/', 'https://www.sephora.fr/', 'https://www.zalando.fr/', 'https://www.kiabi.com/', 'https://www.laredoute.fr/',
  // pratique, culture, loisirs
  'https://meteofrance.com/', 'https://www.allocine.fr/', 'https://www.doctissimo.fr/', 'https://www.pagesjaunes.fr/', 'https://www.sncf-connect.com/',
  'https://www.booking.com/index.fr.html', 'https://www.tripadvisor.fr/', 'https://www.jeuxvideo.com/', 'https://www.01net.com/', 'https://www.journaldunet.com/',
  'https://www.service-public.fr/', 'https://www.larousse.fr/', 'https://www.linternaute.com/', 'https://www.ameli.fr/', 'https://www.seloger.com/',
];

function randomQuery() {
  if (Math.random() < 0.35) return pick(INFOS);
  return [pick(OBJETS), pick(QUALIFS), pick(SUFFIXES)].filter(Boolean).join(' ');
}

// Bannières de cookies : on cherche (aussi dans les shadow DOM) le bouton qui ACCEPTE, quel que soit son texte.
// CMP connus d'abord (Didomi, OneTrust, Google, Axeptio, Quantcast, Cookiebot, Usercentrics, CookieYes, TrustArc,
// Commanders Act, consentmanager, Sirdata…), puis analyse du texte des boutons.
const DOM_HELPERS = `
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const all = (sel, root = document, out = []) => { root.querySelectorAll(sel).forEach((e) => out.push(e)); root.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) all(sel, e.shadowRoot, out); }); return out; };
  const inOverlay = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement || (n.getRootNode() && n.getRootNode().host)) {
    if (!(n instanceof Element)) continue; const cs = getComputedStyle(n);
    if (n.getAttribute('role') === 'dialog' || n.getAttribute('aria-modal') === 'true' || n.tagName === 'DIALOG' || cs.position === 'fixed' || cs.position === 'sticky' || /cookie|consent|cmp|gdpr|rgpd|privacy|modal|popup|popin|overlay|banner/i.test(n.id + ' ' + n.className)) return true; } return false; };
  const center = (el) => { el.scrollIntoView && el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const txt = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').replace(/\\s+/g, ' ').trim();
`;
const CONSENT_JS = `(() => {${DOM_HELPERS}
  const ids = ['#didomi-notice-agree-button', '#onetrust-accept-btn-handler', '#L2AGLb', 'button[aria-label="Tout accepter"]', '#axeptio_btn_acceptAll',
    '.fc-cta-consent', '#tarteaucitronPersonalize2', '#tarteaucitronAllAllowed', 'button[data-testid="uc-accept-all-button"]', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
    '#CybotCookiebotDialogBodyButtonAccept', '.cky-btn-accept', '#cookiescript_accept', '#truste-consent-button', '#footer_tc_privacy_button', '#popin_tc_privacy_button_2',
    '#cmpbntyestxt', '.cmpboxbtnyes', '.qc-cmp2-summary-buttons button[mode="primary"]', '.sd-cmp-JnaLO', '[data-cookiefirst-action="accept"]', '#hs-eu-confirmation-button',
    '.iubenda-cs-accept-btn', '#accept-all-cookies', '#acceptAllCookies', 'button[id*="accept-all" i]', 'button[class*="accept-all" i]', 'button[data-action="accept-all"]'];
  for (const s of ids) { const el = all(s).find(vis); if (el) return center(el); }
  // Textes qui ACCEPTENT (jamais « refuser », « paramétrer », « continuer sans accepter »…)
  const strong = /^(tout accepter|accepter tout|accepter tous( les cookies)?|accepter les cookies|accepter( et (fermer|continuer|poursuivre))?|tout autoriser|consentir|je consens|j[’']y consens|consentir à tout|tout consentir|autoriser( tous| tout| tous les cookies| les cookies)?|j[’']accepte( tout| les cookies)?|oui,? j[’']accepte|accept all( cookies)?|accept( cookies)?|allow all|i agree|agree( and close)?|ok pour moi|continuer avec les cookies|accepter & fermer)$/i;
  const weak = /^(ok|d[’']accord|j[’']ai compris|compris|continuer|fermer et accepter|c[’']est noté|valider)$/i;
  const bad = /refus|reject|deny|param|personnal|g[ée]rer|manage|config|sans accepter|without|plus d[’']options|en savoir/i;
  const btns = all('button, a[role=button], [role=button], input[type=button], input[type=submit], a[href="#"], span[onclick], div[onclick]').filter((el) => { const t = txt(el); return t && t.length < 50 && !bad.test(t) && vis(el); });
  const hit = btns.find((el) => strong.test(txt(el))) || btns.find((el) => weak.test(txt(el)) && inOverlay(el));
  return hit ? center(hit) : null;
})()`;

const CONSENT_EL_JS = CONSENT_JS.replace('if (el) return center(el); }', 'if (el) return el; }').replace('return hit ? center(hit) : null;', 'return hit || null;');
// Mêmes règles côté Node, pour l'arbre d'accessibilité
const ACCEPT_RE = /^(tout accepter|accepter tout|accepter tous( les cookies)?|accepter les cookies|accepter( et (fermer|continuer|poursuivre))?|tout autoriser|consentir|je consens|j[’']y consens|consentir à tout|tout consentir|autoriser( tous| tout| tous les cookies| les cookies)?|j[’']accepte( tout| les cookies)?|oui,? j[’']accepte|accept all( cookies)?|accept( cookies)?|allow all|i agree|agree( and close)?|ok pour moi|continuer avec les cookies|accepter & fermer)$/i;
const WEAK_RE = /^(ok|d[’']accord|j[’']ai compris|compris|fermer et accepter|c[’']est noté|valider)$/i;
const BAD_RE = /refus|reject|deny|param|personnal|g[ée]rer|manage|config|sans accepter|without|plus d[’']options|en savoir/i;
const COOKIE_WORDS = /cookie|traceur|consentement|vie priv[ée]e|confidentialit|partenaires|privacy|consent/i;
const CMP_URL = /consent|cmp|privacy|cookie|sp_message|sourcepoint|privacy-mgmt|fundingchoices|trustarc|truste|quantcast|consensu|didomi|usercentrics|onetrust|sirdata|commandersact|gdpr|rgpd|axeptio|cookiebot/i;

// Popups qui gênent (newsletter, appli, notifications, pubs plein écran, « 10 % de réduction »…) : bouton de fermeture
const POPUP_JS = `(() => {${DOM_HELPERS}
  const closeTxt = /^(×|✕|✖|x|fermer|fermer la fenêtre|close|non merci|non,? merci|plus tard|pas maintenant|ignorer|passer|je ne suis pas intéressée?|continuer sur le site|rester sur le site web|no thanks|not now|skip|dismiss)$/i;
  const cand = all('button, [role=button], a, span, div, svg, i').filter((el) => {
    if (!vis(el)) return false;
    const t = txt(el); const lbl = ((el.getAttribute('aria-label') || '') + ' ' + (el.title || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + el.id).toLowerCase();
    const r = el.getBoundingClientRect(); if (r.width > 400 || r.height > 120) return false;
    return (closeTxt.test(t) || /(^|[\\s_-])(close|fermer|dismiss|modal-close|popup-close|btn-close|icon-close)([\\s_-]|$)/.test(lbl)) && inOverlay(el);
  });
  // Seulement dans une vraie fenêtre par-dessus la page (dialog / fixed), jamais un lien de menu
  const el = cand.find((e) => e.tagName === 'BUTTON' || e.getAttribute('role') === 'button') || cand[0];
  return el ? center(el) : null;
})()`;

class Human {
  constructor(cdp, sessionId, shouldStop, log) {
    this.c = cdp;
    this.s = sessionId;
    this.log = log || (() => {});
    this.frames = new Map(); // cadres isolés (autre site) rattachés à l'onglet : sessionId -> url
    this.mx = ri(200, 600);
    this.my = ri(150, 400);
    this.stop = shouldStop || (() => false);
  }

  check() { if (this.stop()) throw new Error('arrêté'); }
  send(m, p = {}) { return this.c.send(m, p, this.s); }

  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }).catch(() => null);
    return r && r.result ? r.result.value : null;
  }

  async viewport() {
    return (await this.eval('({w: innerWidth, h: innerHeight})')) || { w: 1280, h: 800 };
  }

  async goto(url) {
    this.check();
    await this.send('Page.navigate', { url }).catch(() => {});
    await this.waitLoad();
  }

  async waitLoad(max = 15000) {
    const end = Date.now() + max;
    await sleep(800);
    while (Date.now() < end) {
      const st = await this.eval('document.readyState');
      if (st === 'complete' || st === 'interactive') break;
      await sleep(400);
    }
    await sleep(rand(1200, 2500));
  }

  async url() { return (await this.eval('location.href')) || ''; }

  async blocked() {
    const u = await this.url();
    if (/google\.[a-z.]+\/sorry|captcha/i.test(u)) return true;
    return !!(await this.eval(`!!document.querySelector('iframe[src*="captcha"], iframe[src*="datadome"], #challenge-form, .g-recaptcha')`));
  }

  // Trajectoire de souris courbe (Bézier) avec micro-pauses
  async moveTo(x, y) {
    this.check();
    const sx = this.mx, sy = this.my;
    const cx1 = sx + (x - sx) * rand(0.2, 0.4) + rand(-80, 80), cy1 = sy + (y - sy) * rand(0.2, 0.4) + rand(-80, 80);
    const cx2 = sx + (x - sx) * rand(0.6, 0.8) + rand(-60, 60), cy2 = sy + (y - sy) * rand(0.6, 0.8) + rand(-60, 60);
    const dist = Math.hypot(x - sx, y - sy);
    // 2.9.23 (25/11, Raphaël : « le glissement jusqu'à Valider n'était pas naturel ») : trajet plus lent (≈ 0,5 à 1,6 s),
    // vitesse qui varie, et sur un long trajet un léger dépassement puis une petite correction, comme une vraie main.
    const steps = Math.max(18, Math.min(90, Math.round(dist / rand(6, 11))));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const px = (1 - e) ** 3 * sx + 3 * (1 - e) ** 2 * e * cx1 + 3 * (1 - e) * e ** 2 * cx2 + e ** 3 * x;
      const py = (1 - e) ** 3 * sy + 3 * (1 - e) ** 2 * e * cy1 + 3 * (1 - e) * e ** 2 * cy2 + e ** 3 * y;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(px), y: Math.round(py) }).catch(() => {});
      await sleep(rand(8, 26) + (Math.random() < 0.06 ? rand(40, 140) : 0));
    }
    this.mx = x; this.my = y;
    if (dist > 250 && Math.random() < 0.6 && !this._noOvershoot) {
      const ox = x + rand(4, 14) * Math.sign(x - sx || 1), oy = y + rand(-6, 6);
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(ox), y: Math.round(oy) }).catch(() => {});
      await sleep(rand(60, 160));
      for (let i = 1; i <= 4; i++) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(ox + (x - ox) * i / 4), y: Math.round(oy + (y - oy) * i / 4) }).catch(() => {}); await sleep(rand(15, 40)); }
    }
  }

  async wander(n = ri(1, 3)) {
    const vp = await this.viewport();
    for (let i = 0; i < n; i++) {
      await this.moveTo(ri(80, vp.w - 80), ri(80, vp.h - 80));
      await sleep(rand(150, 700));
    }
  }

  async clickAt(x, y) {
    await this.moveTo(x + rand(-3, 3), y + rand(-2, 2));
    await sleep(rand(220, 600)); // 2.9.23 : on « vise » un instant avant de cliquer
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: this.mx, y: this.my, button: 'left', clickCount: 1 });
    await sleep(rand(45, 130));
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: this.mx, y: this.my, button: 'left', clickCount: 1 });
  }

  // Clique sur l'élément renvoyé par une expression JS (après l'avoir amené à l'écran)
  async clickEl(finderJs) {
    const ok = await this.eval(`(() => { const el = (${finderJs})(); if (!el) return false; el.scrollIntoView({block: 'center', behavior: 'smooth'}); window.__gbEl = el; return true; })()`);
    if (!ok) return false;
    await sleep(rand(600, 1100));
    const r = await this.eval(`(() => { const r = window.__gbEl.getBoundingClientRect(); return { x: r.left + r.width * (0.3 + Math.random() * 0.4), y: r.top + r.height * (0.35 + Math.random() * 0.3), w: r.width }; })()`);
    if (!r || !r.w) return false;
    // État avant le clic : adresse, bouton « pressé », champ actif — pour vérifier que le clic a eu un effet
    const before = await this.eval(`(() => { const el = window.__gbEl; return { url: location.href, pressed: el.getAttribute('aria-pressed'), sig: (el.getAttribute('aria-label') || '') + '|' + el.className + '|' + el.innerHTML.length, tag: el.tagName, href: el.__gbHref || (el.closest && el.closest('a[href]') ? el.closest('a[href]').href : null) }; })()`) || {};
    await this.clickAt(r.x, r.y);
    if (!this.fallbackClicks) return true; // filet de secours : seulement pendant les warms (pas pendant les modifs de prix, DotB…)
    // 11/12 : dans la fenêtre du warm (en arrière-plan), le vrai clic souris peut ne pas arriver sur Mac.
    // S'il n'a rien fait : clic direct sur l'élément, puis (lien) ouverture directe de la page.
    if (before.href) { for (let i = 0; i < 10 && (await this.url()) === before.url; i++) await sleep(300); }
    else await sleep(1300);
    const after = await this.eval(`(() => { const el = window.__gbEl; const on = el && el.isConnected; return { url: location.href, pressed: on ? el.getAttribute('aria-pressed') : '__gone', sig: on ? (el.getAttribute('aria-label') || '') + '|' + el.className + '|' + el.innerHTML.length : '__gone', focused: !!el && document.activeElement === el }; })()`) || {};
    const isField = before.tag === 'INPUT' || before.tag === 'TEXTAREA';
    const worked = after.url !== before.url || after.pressed !== before.pressed || after.sig !== before.sig || (isField && after.focused);
    if (!worked) {
      if (!this._fallbackLogged) { this._fallbackLogged = true; this.log('clic souris sans effet en arrière-plan — clic direct utilisé'); }
      await this.eval(`(() => { const el = window.__gbEl; if (!el) return; if (el.focus) el.focus(); if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el.click(); })()`);
      if (before.href) {
        await sleep(1800);
        if ((await this.url()) === before.url) await this.send('Page.navigate', { url: before.href }).catch(() => {});
      }
    }
    return true;
  }

  async scroll(times = ri(3, 7)) {
    const vp = await this.viewport();
    await this.moveTo(ri(vp.w * 0.3, vp.w * 0.7), ri(vp.h * 0.3, vp.h * 0.7));
    for (let i = 0; i < times; i++) {
      this.check();
      const down = Math.random() < 0.85;
      const ticks = ri(2, 5);
      for (let t = 0; t < ticks; t++) {
        await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: this.mx, y: this.my, deltaX: 0, deltaY: down ? ri(90, 130) : -ri(90, 130) }).catch(() => {});
        await sleep(rand(30, 90));
      }
      await sleep(rand(700, 2600));
      if (Math.random() < 0.3) await this.wander(1);
    }
  }

  async key(key, code, vk, text) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text });
    await sleep(rand(30, 90));
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }

  // Frappe caractère par caractère, rythme irrégulier, quelques fautes corrigées
  async type(text) {
    for (const ch of text) {
      this.check();
      if (/[a-z]/i.test(ch) && Math.random() < 0.035) {
        const wrong = 'azertyuiopqsdfghjklmwxcvbn'[ri(0, 25)];
        await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: wrong, text: wrong });
        await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: wrong });
        await sleep(rand(180, 420));
        await this.key('Backspace', 'Backspace', 8);
        await sleep(rand(120, 300));
      }
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
      await sleep(rand(20, 70));
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      await sleep(ch === ' ' ? rand(120, 450) : rand(55, 210));
      if (Math.random() < 0.04) await sleep(rand(500, 1300));
    }
  }

  async enter() { await this.key('Enter', 'Enter', 13, '\r'); }

  // Bannières de cookies dans des iframes (Sourcepoint, TCF…) : clic direct dans le cadre
  async acceptConsentFrames() {
    const tree = await this.send('Page.getFrameTree').catch(() => null);
    if (!tree) return false;
    const frames = [];
    const walk = (n) => { (n.childFrames || []).forEach((c) => { frames.push(c.frame); walk(c); }); };
    walk(tree.frameTree);
    for (const f of frames) {
      if (!/consent|sp_message|cmp|privacy|didomi|cookie|sourcepoint|quantcast|onetrust|trustarc|truste|usercentrics|gdpr|rgpd|sirdata|commandersact/i.test(f.url + (f.name || ''))) continue;
      const w = await this.send('Page.createIsolatedWorld', { frameId: f.id, worldName: 'gb' }).catch(() => null);
      if (!w) continue;
      const r = await this.send('Runtime.evaluate', {
        contextId: w.executionContextId, returnByValue: true,
        expression: `(() => { const re = /^(tout accepter|accepter tout|accepter tous( les cookies)?|accepter( et fermer| et continuer| tout)?|tout autoriser|consentir|tout consentir|autoriser tous( les cookies)?|j'accepte|j’accepte|accept all( cookies)?|accept|allow all|i agree|accepter les cookies|ok|d'accord|d’accord)$/i;
          const b = [...document.querySelectorAll('button, [role=button], a')].find((el) => re.test((el.innerText || el.title || '').trim()));
          if (b) { b.click(); return true; } return false; })()`,
      }).catch(() => null);
      if (r && r.result && r.result.value) { await sleep(rand(1000, 1800)); return true; }
    }
    return false;
  }

  // Rattache les cadres isolés (bannières Sourcepoint, Google, TrustArc… servies depuis un autre site)
  async watchFrames() {
    this.c.on((m) => {
      if (m.sessionId !== this.s) return;
      if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'iframe') this.frames.set(m.params.sessionId, m.params.targetInfo.url || '');
      if (m.method === 'Target.detachedFromTarget') this.frames.delete(m.params.sessionId);
    });
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
  }

  // Analyse « lecteur d'écran » : l'arbre d'accessibilité liste TOUS les boutons, même dans un shadow DOM fermé.
  async acceptByAX(session, realClick) {
    const send = (m, p = {}) => this.c.send(m, p, session);
    await send('Accessibility.enable').catch(() => {});
    const tree = await send('Accessibility.getFullAXTree', {}).catch(() => null);
    if (!tree || !tree.nodes) return false;
    const name = (n) => (n.name && typeof n.name.value === 'string' ? n.name.value.replace(/\s+/g, ' ').trim() : '');
    const cookiePage = tree.nodes.some((n) => COOKIE_WORDS.test(name(n)));
    const btns = tree.nodes.filter((n) => !n.ignored && n.backendDOMNodeId && n.role && /button|link|menuitem|checkbox/.test(n.role.value)
      && name(n).length < 50 && !BAD_RE.test(name(n)));
    const order = [...btns.filter((n) => ACCEPT_RE.test(name(n))), ...(cookiePage ? btns.filter((n) => WEAK_RE.test(name(n))) : [])];
    for (const n of order) {
      const r = await send('DOM.resolveNode', { backendNodeId: n.backendDOMNodeId }).catch(() => null);
      if (!r || !r.object) continue;
      const box = await send('Runtime.callFunctionOn', { objectId: r.object.objectId, returnByValue: true,
        functionDeclaration: 'function(){ this.scrollIntoView && this.scrollIntoView({block:"center"}); const b=this.getBoundingClientRect(); return b.width>2&&b.height>2 ? {x:b.left+b.width/2,y:b.top+b.height/2} : null; }' }).catch(() => null);
      const pos = box && box.result && box.result.value;
      if (!pos) continue;
      await sleep(rand(600, 1300));
      if (realClick) await this.clickAt(pos.x, pos.y); // vrai clic souris dans la page
      else await send('Runtime.callFunctionOn', { objectId: r.object.objectId, functionDeclaration: 'function(){ this.click(); }' }).catch(() => {});
      await sleep(rand(1000, 1700));
      // Toujours là ? clic direct sur l'élément
      const still = await send('Runtime.callFunctionOn', { objectId: r.object.objectId, returnByValue: true,
        functionDeclaration: 'function(){ if(!this.isConnected) return false; const b=this.getBoundingClientRect(); return b.width>2&&b.height>2&&getComputedStyle(this).visibility!=="hidden"; }' }).catch(() => null);
      if (still && still.result && still.result.value) { await send('Runtime.callFunctionOn', { objectId: r.object.objectId, functionDeclaration: 'function(){ this.click(); }' }).catch(() => {}); await sleep(rand(800, 1400)); }
      return name(n);
    }
    return false;
  }

  // Bannière dans un cadre isolé (autre site) : analyse dans chaque cadre rattaché
  async acceptInIsolatedFrames() {
    const list = [...this.frames.entries()].sort((a, b) => (CMP_URL.test(b[1]) ? 1 : 0) - (CMP_URL.test(a[1]) ? 1 : 0));
    for (const [sid, url] of list.slice(0, 12)) {
      const got = await this.acceptByAX(sid, false);
      if (got) return got;
      if (!CMP_URL.test(url)) continue;
      const r = await this.c.send('Runtime.evaluate', { expression: CONSENT_EL_JS, returnByValue: false }, sid).catch(() => null);
      if (r && r.result && r.result.objectId) {
        await this.c.send('Runtime.callFunctionOn', { objectId: r.result.objectId, functionDeclaration: 'function(){ this.click(); }' }, sid).catch(() => {});
        await sleep(rand(1000, 1600));
        return 'cadre';
      }
    }
    return false;
  }

  // Le bouton trouvé par CONSENT_JS est-il toujours affiché ? Si oui (clic souris raté), clic direct.
  async ensureConsentClicked() {
    const r = await this.send('Runtime.evaluate', { expression: CONSENT_EL_JS, returnByValue: false }).catch(() => null);
    if (r && r.result && r.result.objectId) {
      await this.send('Runtime.callFunctionOn', { objectId: r.result.objectId, functionDeclaration: 'function(){ this.click(); }' }).catch(() => {});
      await sleep(rand(900, 1500));
    }
  }

  // Accepte les cookies (page, shadow DOM, puis cadres intégrés) puis ferme les popups qui gênent.
  // Appelé après chaque chargement de page pendant le warm.
  async acceptConsent() {
    await sleep(rand(800, 1600)); // les bannières arrivent souvent avec un peu de retard
    let clicked = false;
    const tryAll = async () => {
      // 1) recherche dans la page (CMP connus + texte des boutons, shadow DOM ouverts) → vrai clic souris
      for (let i = 0; i < 2; i++) {
        const pos = await this.eval(CONSENT_JS);
        if (!pos) break;
        clicked = 'page';
        await sleep(rand(700, 1600));
        await this.clickAt(pos.x, pos.y);
        await sleep(rand(1200, 2000));
      }
      if (clicked) { await this.ensureConsentClicked(); return; }
      // 2) analyse « lecteur d'écran » de la page (shadow DOM fermés, boutons sans vrai <button>)
      clicked = await this.acceptByAX(this.s, true);
      if (clicked) return;
      // 3) cadres isolés servis par un autre site (Sourcepoint, Google, TrustArc…)
      clicked = await this.acceptInIsolatedFrames();
      if (clicked) return;
      // 4) cadres du même site
      clicked = await this.acceptConsentFrames();
    };
    await tryAll();
    if (!clicked) { await sleep(rand(2000, 3000)); await tryAll(); } // bannière arrivée en retard
    if (clicked) { let host = ''; try { host = new URL(await this.url()).hostname.replace(/^www\./, ''); } catch {} this.log(`cookies acceptés${host ? ' · ' + host : ''}`); }
    else {
      // 12/12 : bannière restée affichée ? On l'écrit dans le Journal avec ses boutons, pour adapter la détection.
      const miss = await this.eval(`(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
        const boxes = [...document.querySelectorAll('div, section, aside, dialog, form')].filter((e) => { const cs = getComputedStyle(e); return (cs.position === 'fixed' || cs.position === 'sticky' || e.getAttribute('role') === 'dialog') && vis(e) && /cookie|consentement|traceur|vie priv|partenaires/i.test(e.innerText || ''); });
        const frames = [...document.querySelectorAll('iframe')].filter((f) => vis(f) && /consent|cmp|privacy|cookie|sp_message|didomi|sourcepoint/i.test((f.src || '') + (f.id || '') + (f.name || '')) && !/safeframe|googlesyndication|doubleclick|adnxs|criteo/i.test(f.src || ''));
        if (!boxes.length && !frames.length) return null;
        const btns = boxes.length ? [...boxes[0].querySelectorAll('button, a, [role=button]')].filter(vis).map((b) => (b.innerText || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim()).filter(Boolean).slice(0, 8) : [];
        return { cadre: !boxes.length, boutons: btns.join(' | '), src: frames[0] ? (frames[0].src || '').slice(0, 60) : '' };
      })()`);
      if (miss) { let host = ''; try { host = new URL(await this.url()).hostname.replace(/^www\./, ''); } catch {}
        this.log(`⚠ cookies NON acceptés · ${host} — ${miss.cadre ? 'bannière dans un cadre (' + miss.src + ')' : 'boutons : ' + (miss.boutons || 'aucun')}`); }
    }
    await this.closePopups();
    return clicked;
  }

  async closePopups() {
    for (let i = 0; i < 3; i++) {
      const pos = await this.eval(POPUP_JS);
      if (!pos) break;
      await sleep(rand(600, 1400));
      const before = await this.url();
      await this.clickAt(pos.x, pos.y);
      await sleep(rand(900, 1600));
      if ((await this.url()) !== before) { await this.waitLoad(); break; } // clic qui a changé de page : on n'insiste pas
    }
    // Certaines fenêtres ne se ferment qu'avec Échap
    if (await this.eval(`!!document.querySelector('[aria-modal="true"], dialog[open]')`)) await this.key('Escape', 'Escape', 27, '');
  }

  // Clique un lien ; si le clic n'a pas changé de page, on y va quand même (comme un clic raté puis réussi)
  async followLink(finderJs) {
    const before = await this.url();
    const href = await this.eval(`(() => { const el = (${finderJs})(); return el ? el.href : null; })()`);
    if (!href) return false;
    // Lien « nouvel onglet » : on l'ouvre dans le même onglet (sinon une nouvelle fenêtre fait passer Chrome devant)
    await this.eval(`(() => { for (const a of document.querySelectorAll('a[href]')) if (a.href === ${JSON.stringify(href)} && a.target && a.target !== '_self') a.target = '_self'; })()`);
    await this.clickEl(`() => [...document.querySelectorAll('a[href]')].find((a) => a.href === ${JSON.stringify(href)})`);
    await sleep(2500);
    const now = await this.url();
    if (now === before) {
      await this.send('Page.navigate', { url: href }).catch(() => {});
    }
    await this.waitLoad();
    return true;
  }
}

// ── Scénarios ────────────────────────────────────────
const GOOGLE_RESULT = `() => {
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    if (!a.querySelector('h3')) continue;
    let u; try { u = new URL(a.href); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || /(^|\\.)google\\.|youtube\\.com|gstatic|webcache/.test(u.hostname)) continue;
    if (a.getClientRects().length) out.push(a);
  }
  return out[Math.floor(Math.random() * Math.min(out.length, 7))];
}`;

async function google(h, log) {
  await h.goto('https://www.google.fr/');
  await h.acceptConsent();
  if (await h.blocked()) { log('Google demande une vérification — étape passée'); return; }
  const n = ri(2, 4);
  for (let i = 0; i < n; i++) {
    const q = randomQuery();
    log(`Google : « ${q} »`);
    if (!(await h.url()).includes('google.')) await h.goto('https://www.google.fr/');
    const ok = await h.clickEl(`() => document.querySelector('textarea[name=q], input[name=q]')`);
    if (!ok) return;
    await sleep(rand(300, 800));
    await h.eval(`(() => { const el = document.querySelector('textarea[name=q], input[name=q]'); if (el) { el.value = ''; } })()`);
    await h.type(q);
    await sleep(rand(400, 1200));
    await h.enter();
    await h.waitLoad();
    if (await h.blocked()) { log('Google demande une vérification — étape passée'); return; }
    await h.scroll(ri(2, 4));
    const visits = ri(1, 3);
    for (let v = 0; v < visits; v++) {
      if (!(await h.followLink(GOOGLE_RESULT))) break;
      let host = ''; try { host = new URL(await h.url()).hostname; } catch {}
      log(`→ ${host}`);
      await h.acceptConsent();
      await h.scroll(ri(3, 6));
      for (let k = 0; k < ri(1, 3); k++) {
        const sameSite = `() => { const l = [...document.querySelectorAll('a[href]')].filter((a) => { try { const u = new URL(a.href); return u.hostname === location.hostname && u.pathname.length > 6 && a.getClientRects().length; } catch { return false; } }); return l[Math.floor(Math.random() * Math.min(l.length, 30))]; }`;
        if (!(await h.followLink(sameSite))) break;
        await h.acceptConsent();
        await h.scroll(ri(2, 5));
      }
      await h.send('Page.navigate', { url: 'https://www.google.fr/search?q=' + encodeURIComponent(q) }).catch(() => {});
      await h.waitLoad();
    }
  }
}

async function leboncoin(h, log) {
  const q = pick(LBC) + (Math.random() < 0.5 ? ' ' + pick(QUALIFS) : '');
  log(`leboncoin : « ${q.trim()} »`);
  await h.goto('https://www.leboncoin.fr/');
  await h.acceptConsent();
  if (await h.blocked()) { log('leboncoin demande une vérification — étape passée'); return; }
  await h.scroll(ri(1, 3));
  await h.eval('scrollTo({top: 0, behavior: "smooth"})');
  await sleep(1000);
  const ok = await h.clickEl(`() => document.querySelector('input[type=search], input[name=search], input[placeholder*="echerch"]')`);
  if (ok) {
    await h.type(q.trim());
    await sleep(rand(500, 1200));
    await h.enter();
    await h.waitLoad();
    if (await h.blocked()) return;
    await h.scroll(ri(3, 6));
    if (await h.clickEl(`() => { const a = [...document.querySelectorAll('a[href*="/ad/"]')]; return a[Math.floor(Math.random() * Math.min(a.length, 12))]; }`)) {
      await h.waitLoad();
      await h.scroll(ri(2, 5));
    }
  }
}

async function wikipedia(h, log) {
  log('Wikipédia : article au hasard');
  await h.goto('https://fr.wikipedia.org/wiki/Sp%C3%A9cial:Page_au_hasard');
  await h.scroll(ri(3, 6));
  for (let i = 0; i < ri(1, 2); i++) {
    const ok = await h.clickEl(`() => { const l = [...document.querySelectorAll('#mw-content-text p a[href^="/wiki/"]')].filter(a => !a.href.includes(':')); return l[Math.floor(Math.random() * Math.min(l.length, 15))]; }`);
    if (!ok) break;
    await h.waitLoad();
    await h.scroll(ri(2, 5));
  }
}

async function randomSite(h, log, url) {
  log(`Visite : ${new URL(url).hostname.replace(/^www\./, '')}`);
  await h.goto(url);
  await h.acceptConsent();
  if (await h.blocked()) return;
  await h.scroll(ri(2, 5));
  const pages = ri(2, 4);
  for (let i = 0; i < pages; i++) {
    const inner = `() => { const l = [...document.querySelectorAll('main a[href], article a[href], a[href]')].filter((a) => { try { const u = new URL(a.href); return u.hostname.replace(/^www\\./, '') === location.hostname.replace(/^www\\./, '') && u.pathname.length > 8 && !/login|connexion|compte|panier|account|cart/i.test(u.pathname) && a.getClientRects().length; } catch { return false; } }); return l[Math.floor(Math.random() * Math.min(l.length, 40))]; }`;
    if (!(await h.followLink(inner))) break;
    await h.acceptConsent();
    await h.scroll(ri(3, 6));
    if (Math.random() < 0.5) await h.wander(ri(2, 4));
    if (Math.random() < 0.25) { await h.send('Page.navigate', { url: await h.eval('document.referrer') || url }).catch(() => {}); await h.waitLoad(); }
  }
}


// ── Parcours partenaires : sites où tournent les mêmes régies pub que Vinted.
// Leurs cookies tiers sont ceux que ces régies retrouvent ensuite sur Vinted.
const PARTNERS = [
  // Sites financés par la pub, où tournent les régies citées dans la politique cookies de Vinted
  // (Google Ads/AdSense/Analytics, Meta, Index Exchange, PubMatic, TripleLift, Sovrn…)
  'https://www.marmiton.org/', 'https://www.750g.com/', 'https://www.journaldesfemmes.fr/', 'https://www.doctissimo.fr/',
  'https://www.20minutes.fr/', 'https://www.ouest-france.fr/', 'https://www.lefigaro.fr/', 'https://www.leparisien.fr/',
  'https://www.allocine.fr/', 'https://www.linternaute.com/', 'https://www.jeuxvideo.com/', 'https://www.aufeminin.com/',
  'https://www.elle.fr/', 'https://www.marieclaire.fr/', 'https://www.cosmopolitan.fr/', 'https://www.leboncoin.fr/',
  // 12/12 : médias et marchands qui figurent EUX-MÊMES dans la liste des fournisseurs de Vinted (fenêtre de consentement)
  // Prisma Media
  'https://www.femmeactuelle.fr/', 'https://www.voici.fr/', 'https://www.gala.fr/', 'https://www.capital.fr/',
  'https://www.programme-tv.net/', 'https://www.cuisineactuelle.fr/', 'https://www.geo.fr/',
  // TF1 / M6 / France TV / Altice / Orange / Solocal
  'https://www.tf1info.fr/', 'https://www.lci.fr/', 'https://www.rtl.fr/', 'https://www.francetvinfo.fr/', 'https://www.bfmtv.com/',
  'https://actu.orange.fr/', 'https://www.pagesjaunes.fr/',
  // Marchands et services de la liste
  'https://www.dailymotion.com/fr', 'https://www.accuweather.com/fr/', 'https://www.kelkoo.fr/', 'https://www.carrefour.fr/',
  'https://www.ikea.com/fr/fr/', 'https://www.ebay.fr/', 'https://www.booking.com/index.fr.html', 'https://www.tripadvisor.fr/',
  'https://www.kayak.fr/', 'https://www.expedia.fr/', 'https://www.oscaro.com/', 'https://www.calzedonia.com/fr/', 'https://fr.indeed.com/',
  // Fournisseur propre à Vinted (mesure des inscriptions et des annonces)
  'https://www.pinterest.fr/',
];

async function partnerTour(h, log, n = ri(4, 6)) {
  for (const u of shuffle(PARTNERS).slice(0, n)) {
    try { await randomSite(h, log, u); } catch (e) { if (e.message === 'arrêté') throw e; log(`partenaire ignoré : ${e.message}`); }
    await sleep(rand(1500, 4000));
  }
}

// Arrivée « naturelle » sur Vinted : recherche Google puis clic sur le résultat (sinon accès direct)
async function arriveVinted(h, log) {
  try {
    await h.goto('https://www.google.fr/');
    await h.acceptConsent();
    if (!(await h.blocked()) && await h.clickEl(`() => document.querySelector('textarea[name=q], input[name=q]')`)) {
      await sleep(rand(300, 800));
      await h.type(pick(['vinted', 'vinted.fr', 'vinted vêtements occasion']));
      await sleep(rand(400, 1200));
      await h.enter();
      await h.waitLoad();
      if (!(await h.blocked())) {
        await h.scroll(ri(1, 2));
        const ok = await h.followLink(`() => [...document.querySelectorAll('a[href]')].find((a) => a.querySelector('h3') && /(^|\\.)vinted\\.fr$/.test(new URL(a.href).hostname) && a.getClientRects().length)`);
        if (ok && (await h.url()).includes('vinted.fr')) { log('→ Vinted via Google'); await h.acceptConsent(); await h.scroll(ri(2, 4)); return; }
      }
    }
  } catch (e) { if (e.message === 'arrêté') throw e; }
  log('→ Vinted (accès direct)');
  await h.goto('https://www.vinted.fr/');
  await h.acceptConsent();
  await h.scroll(ri(2, 4));
}

// ── Vinted : se balader comme une vraie acheteuse (recherche, catalogue, annonces) — aucune action (ni favori, ni message) ──
const VINTED_Q = ['pull col roulé', 'robe longue', 'cardigan maille', 'jupe plissée', 'manteau laine', 'pull grosse maille', 'robe pull',
  'blouse dentelle', 'jupe longue', 'veste en jean', 'trench femme', 'pull rayé', 'robe noire', 'chemise à carreaux', 'gilet boutons dorés',
  'pantalon large', 'jupe satin', 'top dentelle', 'robe vintage', 'pull jacquard', 'doudoune femme', 'bottes cuir', 'sac bandoulière'];
// 12/12 : sur Vinted, le lien <a> d'une annonce n'a souvent pas de surface à l'écran (c'est l'image / le bloc à
// l'intérieur qui en a). On renvoie donc la partie VISIBLE de la carte (le clic remonte jusqu'au lien).
const ITEM_TARGETS_JS = `(() => {
  const big = (e) => { const r = e.getBoundingClientRect(); return r.width > 30 && r.height > 30 ? r : null; };
  const out = [];
  for (const a of document.querySelectorAll('a[href*="/items/"]')) {
    if (/[/](edit|new)/.test(a.href) || !/[/]items[/][0-9]+/.test(a.href)) continue;
    let t = big(a) ? a : null;
    if (!t) t = [...a.querySelectorAll('img, div, span')].find(big) || null;
    if (!t) { let p = a.parentElement; for (let i = 0; i < 3 && p && p !== document.body && !t; i++, p = p.parentElement) if (big(p) && p.querySelectorAll('a[href*="/items/"]').length <= 2) t = p; }
    if (t) { t.__gbHref = a.href; out.push(t); }
  }
  return out;
})()`;
const VINTED_ITEM = `() => { const l = ${ITEM_TARGETS_JS}; return l[Math.floor(Math.random() * Math.min(l.length, 24))]; }`;

async function vinted(h, log) {
  log('Vinted : balade sur le site');
  await h.goto('https://www.vinted.fr/');
  await h.acceptConsent();
  if (await h.blocked()) { log('Vinted demande une vérification — étape passée'); return; }
  await h.scroll(ri(2, 4));
  await h.wander(ri(1, 3));
  const searches = ri(1, 2);
  for (let s = 0; s < searches; s++) {
    const q = pick(VINTED_Q);
    log(`Vinted : recherche « ${q} »`);
    await h.eval('scrollTo({top: 0, behavior: "smooth"})');
    await sleep(rand(600, 1200));
    const ok = await h.clickEl(`() => document.querySelector('input#search_text, input[data-testid*="search-text"], input[name="search_text"], input[type="search"]')`);
    if (ok) {
      await h.eval(`(() => { const el = document.querySelector('input#search_text, input[data-testid*="search-text"], input[name="search_text"], input[type="search"]'); if (el) el.select && el.select(); })()`);
      await h.type(q);
      await sleep(rand(500, 1300));
      await h.enter();
      await h.waitLoad();
    } else {
      await h.goto('https://www.vinted.fr/catalog?search_text=' + encodeURIComponent(q));
    }
    if (await h.blocked()) return;
    await h.scroll(ri(2, 5));
    // 2 à 4 annonces regardées par recherche (6 au plus au total)
    const views = ri(2, 4);
    for (let v = 0; v < views; v++) {
      const before = await h.url();
      if (!(await h.clickEl(VINTED_ITEM))) break;
      await h.waitLoad();
      await h.scroll(ri(1, 3));
      if (Math.random() < 0.6) await h.wander(ri(1, 3));
      await sleep(rand(3500, 11000)); // temps de lecture de l'annonce
      await h.send('Page.navigate', { url: before }).catch(() => {});
      await h.waitLoad();
      await h.scroll(ri(1, 2));
    }
  }
  // Parfois : un tour par une catégorie du menu
  if (Math.random() < 0.5 && (await h.clickEl(`() => { const l = [...document.querySelectorAll('a[href*="/catalog/"]')].filter((a) => a.getClientRects().length); return l[Math.floor(Math.random() * Math.min(l.length, 20))]; }`))) {
    await h.waitLoad();
    await h.scroll(ri(2, 4));
  }
}

// ── Warm « Vinted » (la nuit, DotB en pause) : une vraie session d'acheteuse sur Vinted ──
// Fil d'accueil, recherches tapées au clavier avec filtres, annonces regardées (photos feuilletées),
// boutiques de vendeuses visitées, catégories, et parfois 1 favori. Jamais de message, d'offre ni d'achat.
const VINTED_ITEM_PAGE = /[/]items[/][0-9]+/;
const PRICE_TO = ['15', '20', '25', '30', '40'];
const ORDERS = ['newest_first', 'relevance', 'price_low_to_high'];

async function vintedLookItem(h, log, { canFav }) {
  await h.waitLoad();
  await sleep(rand(1200, 2500));
  // Feuilleter les photos : clic sur la photo principale, flèche droite, Échap
  if (Math.random() < 0.65 && (await h.clickEl(`() => [...document.querySelectorAll('[data-testid*="item-photo"] img, .item-photos img, figure img')].find((i) => i.getClientRects().length && i.naturalWidth > 150)`))) {
    await sleep(rand(900, 1800));
    for (let i = 0, n = ri(1, 4); i < n; i++) { await h.key('ArrowRight', 'ArrowRight', 39); await sleep(rand(900, 2600)); }
    await h.key('Escape', 'Escape', 27);
    await sleep(rand(600, 1200));
  }
  await h.scroll(ri(1, 3));
  if (Math.random() < 0.6) await h.wander(ri(1, 2));
  await sleep(rand(4000, 12000)); // lecture de la description
  let faved = false;
  if (canFav && Math.random() < 0.55) {
    // Bouton « cœur » : <button> ou [role=button] dont le libellé / data-testid parle de favori, pas déjà activé
    const FAV = `() => [...document.querySelectorAll('button, [role=button]')].find((b) => {
      const s = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('data-testid') || '') + ' ' + (b.title || '')).toLowerCase();
      return /favori|favourite|favorite/.test(s) && !/retir|remove|supprim|unfav/.test(s) && b.getAttribute('aria-pressed') !== 'true' && b.getClientRects().length;
    })`;
    if (await h.clickEl(FAV)) {
      await sleep(rand(900, 1600));
      const st = await h.eval(`(() => { const b = window.__gbEl; if (!b || !b.isConnected) return 'ok'; const s = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('data-testid') || '')).toLowerCase(); return b.getAttribute('aria-pressed') === 'true' || /retir|remove|supprim/.test(s) ? 'ok' : 'incertain'; })()`);
      faved = true;
      log(st === 'ok' ? 'Vinted : 1 annonce mise en favori' : 'Vinted : clic sur le favori (état non confirmé)');
      await sleep(rand(800, 1800));
    } else if (!h._favMissLogged) {
      h._favMissLogged = true;
      const seen = await h.eval(`[...document.querySelectorAll('button, [role=button]')].map((b) => (b.getAttribute('aria-label') || b.getAttribute('data-testid') || '').trim()).filter(Boolean).slice(0, 12).join(' · ')`);
      log(`Vinted : bouton favori introuvable — boutons vus : ${String(seen || 'aucun').slice(0, 220)}`);
    }
  }
  // Parfois : la boutique de la vendeuse
  if (Math.random() < 0.3) {
    const before = await h.url();
    if (await h.clickEl(`() => [...document.querySelectorAll('a[href*="/member/"]')].find((a) => a.getClientRects().length && /[/]member[/][0-9]+/.test(a.href))`)) {
      await h.waitLoad();
      if (await h.blocked()) return faved;
      log('Vinted : boutique d’une vendeuse');
      await h.scroll(ri(2, 4));
      await sleep(rand(2500, 6000));
      await h.send('Page.navigate', { url: before }).catch(() => {});
      await h.waitLoad();
    }
  }
  return faved;
}

async function vintedDeep(h, log, intensity = 'court') {
  const searches = intensity === 'long' ? ri(3, 4) : intensity === 'normal' ? ri(2, 3) : ri(2, 2);
  let favs = 0;
  const favCap = intensity === 'long' ? 4 : intensity === 'normal' ? 2 : 1; // 02/12 : plus de favoris quand la chauffe monte en puissance
  log('Vinted : fil d’accueil');
  await h.goto('https://www.vinted.fr/');
  await h.acceptConsent();
  if (await h.blocked()) { log('Vinted demande une vérification — warm arrêté'); return; }
  await h.scroll(ri(3, 6));
  await h.wander(ri(1, 3));
  // 1 annonce du fil d'accueil
  if (await h.clickEl(VINTED_ITEM)) { if (await vintedLookItem(h, log, { canFav: favs < favCap })) favs++; }
  for (const q of shuffle(VINTED_Q).slice(0, searches)) {
    h.check();
    log(`Vinted : recherche « ${q} »`);
    await h.goto('https://www.vinted.fr/');
    await sleep(rand(800, 1600));
    const box = `() => document.querySelector('input#search_text, input[data-testid*="search-text"], input[name="search_text"], input[type="search"]')`;
    if (await h.clickEl(box)) {
      await h.eval(`(() => { const el = (${box})(); if (el && el.select) el.select(); })()`);
      await h.type(q);
      await sleep(rand(500, 1300));
      await h.enter();
      await h.waitLoad();
    } else {
      await h.goto('https://www.vinted.fr/catalog?search_text=' + encodeURIComponent(q));
    }
    if (await h.blocked()) return;
    await h.scroll(ri(2, 4));
    // Comme une vraie acheteuse : parfois un filtre prix ou un tri
    if (Math.random() < 0.5) {
      const u = new URL(await h.url());
      if (/\/catalog/.test(u.pathname)) {
        if (Math.random() < 0.5) u.searchParams.set('price_to', pick(PRICE_TO)); else u.searchParams.set('order', pick(ORDERS));
        log('Vinted : filtre appliqué');
        await h.goto(u.toString());
        if (await h.blocked()) return;
        await h.scroll(ri(1, 3));
      }
    }
    const listUrl = await h.url();
    for (let v = 0, n = ri(2, 4); v < n; v++) {
      if (!(await h.clickEl(VINTED_ITEM))) break;
      if (await vintedLookItem(h, log, { canFav: favs < favCap })) favs++;
      if (VINTED_ITEM_PAGE.test(await h.url()) || !(await h.url()).startsWith(listUrl.split('?')[0])) {
        await h.send('Page.navigate', { url: listUrl }).catch(() => {});
        await h.waitLoad();
      }
      await h.scroll(ri(1, 2));
    }
  }
  // Un tour par une catégorie, et parfois la page de ses favoris
  if (Math.random() < 0.6 && (await h.clickEl(`() => { const l = [...document.querySelectorAll('a[href*="/catalog/"]')].filter((a) => a.getClientRects().length); return l[Math.floor(Math.random() * Math.min(l.length, 20))]; }`))) {
    await h.waitLoad();
    log('Vinted : tour dans une catégorie');
    await h.scroll(ri(2, 5));
  }
  if (Math.random() < 0.3) {
    await h.goto('https://www.vinted.fr/member/items/favourite_list');
    await h.scroll(ri(1, 3));
  }
}

// Warm chronométré : d'abord les sites partenaires (régies pub de Vinted), puis des sites variés, jusqu'à la fin du temps.
// Jamais Vinted : c'est l'utilisateur qui l'ouvre lui-même ensuite.
async function timedTour(h, log, minutes) {
  const end = Date.now() + minutes * 60e3;
  const others = SITES.filter((u) => !PARTNERS.includes(u));
  let pool = [...shuffle(PARTNERS), ...shuffle(others)];
  let done = 0, total = 0, k = 0;
  log(`warm de ${minutes} min — sites partenaires puis sites variés, sans Vinted`);
  while (Date.now() < end - 45e3) {
    if (k >= pool.length) { pool = shuffle([...PARTNERS, ...others]); k = 0; } // tout visité : on refait un tour
    const u = pool[k++]; total++;
    try { await randomSite(h, log, u); done++; } catch (e) { if (e.message === 'arrêté') throw e; log(`étape ignorée : ${e.message}`); }
    if (Math.random() < 0.15 && Date.now() < end - 2 * 60e3) { try { await wikipedia(h, log); } catch (e) { if (e.message === 'arrêté') throw e; } }
    await sleep(rand(1500, 4000));
  }
  log(`warm terminé : ${done} sites visités`);
  return { steps: done, total };
}

// Warm Vinted chronométré (11/12, Raphaël) : comme une vraie acheteuse pendant ~10 min — fil d'accueil, recherches,
// filtres, photos, descriptions, boutiques de vendeuses, et QUELQUES favoris (2 à 4 par session, jamais plus).
// Aucune offre ni aucun message : ce sont de vrais vendeurs, et des offres en série par un robot font bannir.
// Vinted charge ses annonces APRÈS la page : on attend qu'elles apparaissent (10 s max) avant de cliquer.
async function waitItems(h, log, where) {
  let n = 0;
  for (let i = 0; i < 20; i++) {
    n = (await h.eval(`${ITEM_TARGETS_JS}.length`)) || 0;
    if (n > 0) break;
    await sleep(500);
  }
  if (!n) {
    const href = await h.eval(`(() => { const l = [...document.querySelectorAll('a[href*="/items/"]')].map((a) => a.href).filter((u) => /[/]items[/][0-9]+/.test(u) && !/[/](edit|new)/.test(u)); return l.length ? l[Math.floor(Math.random() * Math.min(l.length, 24))] : null; })()`);
    if (href) { h._directItem = href; return -1; } // annonces présentes mais aucune cliquable : la suite les ouvre directement
    const info = (await h.eval(`({ url: location.href.slice(0, 90), titre: document.title.slice(0, 60), liens: document.querySelectorAll('a').length, items: document.querySelectorAll('a[href*="/items/"]').length })`)) || {};
    log(`Vinted : aucune annonce visible (${where}) — page « ${info.titre} », ${info.liens} liens dont ${info.items} vers /items/ · ${info.url}`);
  }
  return n;
}

// Ouvre une annonce : clic sur la carte visible ; sinon ouverture directe de l'annonce (dernier recours)
async function openItem(h, log) {
  if (await h.clickEl(VINTED_ITEM)) return true;
  const href = h._directItem || (await h.eval(`(() => { const l = [...document.querySelectorAll('a[href*="/items/"]')].map((a) => a.href).filter((u) => /[/]items[/][0-9]+/.test(u) && !/[/](edit|new)/.test(u)); return l.length ? l[Math.floor(Math.random() * Math.min(l.length, 24))] : null; })()`));
  h._directItem = null;
  if (!href) return false;
  if (!h._directLogged) { h._directLogged = true; log('Vinted : annonces non cliquables — ouverture directe'); }
  await h.send('Page.navigate', { url: href }).catch(() => {});
  return true;
}

async function vintedTimed(h, log, minutes) {
  const end = Date.now() + minutes * 60e3;
  const favCap = ri(2, 4);
  let favs = 0, items = 0;
  const left = () => Date.now() < end - 40e3;
  log(`Warm Vinted de ${minutes} min (${favCap} favoris max, aucune offre)`);
  await h.goto('https://www.vinted.fr/');
  await h.acceptConsent();
  if (await h.blocked()) { log('Vinted demande une vérification — warm arrêté'); return { steps: 0, total: 1 }; }
  await h.scroll(ri(3, 6));
  if (left() && (await waitItems(h, log, 'accueil')) && (await openItem(h, log))) { items++; await h.waitLoad(); log(`Vinted : annonce ouverte · ${(await h.url()).replace(/^https:\/\/www\.vinted\.fr/, '').slice(0, 60)}`); if (await vintedLookItem(h, log, { canFav: favs < favCap })) favs++; }
  const queries = shuffle(VINTED_Q);
  let qi = 0;
  while (left()) {
    h.check();
    const q = queries[qi++ % queries.length];
    log(`Vinted : recherche « ${q} »`);
    await h.goto('https://www.vinted.fr/');
    await sleep(rand(800, 1600));
    const box = `() => document.querySelector('input#search_text, input[data-testid*="search-text"], input[name="search_text"], input[type="search"]')`;
    if (await h.clickEl(box)) {
      await h.eval(`(() => { const el = (${box})(); if (el && el.select) el.select(); })()`);
      await h.type(q); await sleep(rand(500, 1300)); await h.enter(); await h.waitLoad();
    } else await h.goto('https://www.vinted.fr/catalog?search_text=' + encodeURIComponent(q));
    if (await h.blocked()) { log('Vinted demande une vérification — warm arrêté'); break; }
    await h.scroll(ri(2, 4));
    if (Math.random() < 0.5) {
      const u = new URL(await h.url());
      if (/\/catalog/.test(u.pathname)) {
        if (Math.random() < 0.5) u.searchParams.set('price_to', pick(PRICE_TO)); else u.searchParams.set('order', pick(ORDERS));
        log('Vinted : filtre appliqué'); await h.goto(u.toString()); if (await h.blocked()) break; await h.scroll(ri(1, 3));
      }
    }
    const listUrl = await h.url();
    if (!(await waitItems(h, log, `recherche « ${q} »`))) continue;
    for (let v = 0, n = ri(2, 4); v < n && left(); v++) {
      if (v > 0) await waitItems(h, log, 'retour à la liste');
      if (!(await openItem(h, log))) { log('Vinted : aucune annonce à ouvrir'); break; }
      items++;
      await h.waitLoad();
      log(`Vinted : annonce ouverte · ${(await h.url()).replace(/^https:\/\/www\.vinted\.fr/, '').slice(0, 60)}`);
      if (await vintedLookItem(h, log, { canFav: favs < favCap })) favs++;
      if (VINTED_ITEM_PAGE.test(await h.url()) || !(await h.url()).startsWith(listUrl.split('?')[0])) { await h.send('Page.navigate', { url: listUrl }).catch(() => {}); await h.waitLoad(); }
      await h.scroll(ri(1, 2));
    }
    if (left() && Math.random() < 0.25) { await h.goto('https://www.vinted.fr/member/items/favourite_list'); await h.scroll(ri(1, 3)); }
  }
  log(`Warm Vinted terminé : ${items} annonces regardées, ${favs} favori(s)`);
  return { steps: items, total: items };
}

async function runWarm(cdp, { log = () => {}, shouldStop, intensity = 'normal', focus = '', minutes = 0 } = {}) {
  // Fenêtre à part, ouverte en arrière-plan : le warm tourne sans passer devant ce que tu fais.
  // (un simple onglet caché ne reçoit pas les clics ; une fenêtre derrière les autres, si — voir les options de lancement)
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId).catch(() => {});
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {}); // la page se croit au premier plan
  await cdp.send('Page.setWebLifecycleState', { state: 'active' }, sessionId).catch(() => {});
  const h = new Human(cdp, sessionId, shouldStop, log);
  h.fallbackClicks = true; // warm : clic direct si le clic souris n'arrive pas dans la fenêtre en arrière-plan
  await h.watchFrames();
  // 11/12 (Raphaël : « ça ouvre des nouvelles pages et ça repasse devant ») : tout onglet ou fenêtre ouvert par la page
  // du warm (pub, lien « nouvel onglet », popup) est refermé aussitôt — le warm reste dans sa fenêtre, en fond.
  let popups = 0;
  cdp.on((m) => {
    if (m.method !== 'Target.targetCreated') return;
    const ti = m.params.targetInfo;
    if (ti.type === 'page' && ti.openerId === targetId) { popups++; cdp.send('Target.closeTarget', { targetId: ti.targetId }).catch(() => {}); }
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
  if (focus === 'vintedTimed') {
    const r = await vintedTimed(h, log, minutes || 10);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    return r;
  }
  if (focus === 'creation') {
    // Préparation création de compte (10/12, Raphaël : « Vinted c'est moi qui le lance à la fin ») :
    // 15 min sur plein de sites, PAS de Vinted. On finit sur Google, fenêtre au premier plan.
    const r = await timedTour(h, log, 15);
    await h.goto('https://www.google.fr/').catch(() => {});
    await cdp.send('Page.bringToFront', {}, sessionId).catch(() => {});
    log('prêt — ouvre Vinted toi-même dans cette fenêtre');
    return r;
  }
  if (focus === 'vinted') {
    // Warm Vinted : 2 sites partenaires (mêmes régies pub), puis une vraie session Vinted
    const plan = [...shuffle(PARTNERS).slice(0, 2).map((u) => () => randomSite(h, log, u)), () => vintedDeep(h, log, intensity)];
    let done = 0;
    for (const step of plan) {
      try { await step(); done++; } catch (e) { if (e.message === 'arrêté') throw e; log(`étape ignorée : ${e.message}`); }
      await sleep(rand(1500, 4000));
    }
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    return { steps: done, total: plan.length };
  }
  if (minutes > 0) {
    // Warm chronométré (bouton « Lancer un warm ») : 15 min sur plein de sites, sans Vinted
    const r = await timedTour(h, log, minutes);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    return r;
  }
  const others = shuffle(SITES).slice(0, intensity === 'long' ? 12 : intensity === 'court' ? 3 : 7);
  const steps = [
    ...shuffle(PARTNERS).slice(0, intensity === 'long' ? 5 : 3).map((u) => () => randomSite(h, log, u)),
    () => leboncoin(h, log),
    () => wikipedia(h, log),
    ...others.map((u) => () => randomSite(h, log, u)),
  ];
  // Sites variés mélangés, puis Vinted en dernier (Google retiré : peu utile et souvent bloqué par un captcha).
  const plan = [...steps.slice(0, intensity === 'long' ? 5 : 3), ...shuffle(steps.slice(intensity === 'long' ? 5 : 3))]; // partenaires d'abord — plus de Vinted dans le warm (10/12)
  let done = 0;
  for (const step of plan) {
    try { await step(); done++; } catch (e) {
      if (e.message === 'arrêté') throw e;
      log(`étape ignorée : ${e.message}`);
    }
    await sleep(rand(1500, 4000));
  }
  await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  return { steps: done, total: plan.length };
}

module.exports = { runWarm, randomQuery, Human, PARTNERS };
