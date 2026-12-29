/* GB Browser — UI de synchronisation et transfert E2EE (Phase 4, 22/12) */
'use strict';

// Ce module étend l'app principale : il ajoute une page "Synchronisation" avec
//   • appairage de l'appareil à GB SHOP
//   • liste des profils cloud à importer (canal A)
//   • transfert de session complet avec code 4 chiffres (canal B)
//   • liste des appareils de l'organisation
//
// Il réutilise l'infra existante (S, ic, esc, head, modal, toast, ACTIONS, render).
// La page "sync" est câblée dans la table de dispatch de render() via un patch index.html.

// État dédié
S.sync = {
  state: null, available: [], devices: [], labelDraft: '',
  handoffState: null, pendingHandoffs: [], waitingTargets: [],
  selected: new Set(), loading: false, pollTimer: null,
  transfer: null,
};

async function loadSync(showBusy = true) {
  if (showBusy) S.sync.loading = true;
  // Reset auto du flag batch au bout de 10min pour éviter qu'il reste coincé après un plantage
  if (S.sync._batchRunning && S.sync._batchStartedAt && (Date.now() - S.sync._batchStartedAt) > 10 * 60 * 1000) {
    S.sync._batchRunning = false;
    S.sync._batchStartedAt = null;
  }
  try {
    const [st, dev, avail, hState, pending, targets] = await Promise.all([
      gb.invoke('sync:state'),
      gb.invoke('sync:listDevices'),
      gb.invoke('sync:listAvailable'),
      gb.invoke('handoff:state'),
      gb.invoke('handoff:listPending'),
      gb.invoke('handoff:listWaitingTargets'),
    ]);
    S.sync.state = st && !st.error ? st : null;
    S.sync.devices = (dev && dev.devices) || [];
    S.sync.available = (avail && avail.profiles) || [];
    S.sync.handoffState = hState || null;
    S.sync.pendingHandoffs = (pending && pending.handoffs) || [];
    S.sync.waitingTargets = (targets && targets.targets) || [];
  } catch (e) { /* IPC a échoué : on garde les anciennes valeurs */ }
  S.sync.loading = false;
  if (S.page === 'sync') render();
}

function syncPollStart() {
  if (S.sync.pollTimer) return;
  S.sync.pollTimer = setInterval(() => { if (S.page === 'sync') loadSync(false); }, 6000);
}
function syncPollStop() {
  if (S.sync.pollTimer) { clearInterval(S.sync.pollTimer); S.sync.pollTimer = null; }
}

function syncAgo(iso) {
  if (!iso) return '—';
  const diff = Date.now() - Date.parse(iso);
  if (diff < 60_000) return 'à l\'instant';
  if (diff < 3_600_000) return `il y a ${Math.round(diff / 60_000)} min`;
  if (diff < 86_400_000) return `il y a ${Math.round(diff / 3_600_000)} h`;
  return new Date(iso).toLocaleDateString('fr-FR');
}
function syncExpiresIn(iso) {
  if (!iso) return '—';
  const days = Math.round((Date.parse(iso) - Date.now()) / 86_400_000);
  if (days <= 0) return 'aujourd\'hui';
  return `dans ${days} j`;
}
function kindIcon(k) { return k === 'mac' ? '🍎' : k === 'windows' ? '🪟' : '🐧'; }

function renderDeviceCard() {
  const st = S.sync.state;
  if (!st) return '<div class="hint">Chargement…</div>';
  if (!st.safeStorageAvailable) {
    return `<div class="hint" style="color:var(--red)">Stockage sécurisé (Keychain / DPAPI) indisponible — la synchronisation ne peut pas être activée sur cet appareil.</div>`;
  }
  if (!st.paired) {
    const labelDraft = S.drafts['sync-label'] ?? st.device.label ?? '';
    return `<div class="field"><label>Nom de cet appareil</label>
      <input class="input" id="sync-label" value="${esc(labelDraft)}" maxlength="80" placeholder="MacBook Pro Raphaël">
      <div class="hint">Ce nom apparaît dans "Mes appareils" côté GB SHOP et sur les autres postes.</div></div>
    <div class="card-foot" style="padding-top:12px"><button class="btn primary" data-act="sync-pair">${ic('link')}Appairer cet appareil</button></div>`;
  }
  return `<div class="setrow" style="border-top:none">
    <div class="st"><b>${esc(st.device.label)}</b>
      <span>${kindIcon(st.device.kind)} ${esc(st.device.kind)} · appareil ${esc(st.device.id.slice(0, 8))}…</span></div>
    <div><span class="pill green"><span class="pd"></span>appairé</span></div>
  </div>
  <div class="setrow">
    <div class="st"><b>Jeton d'appareil</b><span>Expire ${syncExpiresIn(st.tokenExpiresAt)} · ré-appairage demandé avant expiration</span></div>
    <button class="btn sm ghost" data-act="sync-unpair">Désappairer</button>
  </div>
  ${st.lastError ? `<div class="hint" style="color:var(--red);padding:8px 12px">⚠ ${esc(st.lastError)}</div>` : ''}`;
}

function renderAvailableCard() {
  const avail = S.sync.available;
  if (S.sync.loading && !avail.length) return '<div class="hint">Chargement…</div>';
  if (!avail.length) return '<div class="hint">Aucun profil créé sur un autre appareil en attente d\'import. Les profils créés sur un autre appareil appairé apparaîtront ici automatiquement.</div>';
  const rows = avail.map((p) => {
    const checked = S.sync.selected.has(p.syncId) ? 'checked' : '';
    const pl = p.payload || {};
    return `<div class="setrow"><div style="display:flex;gap:10px;align-items:center;flex:1">
      <input type="checkbox" data-sel-sync="${esc(p.syncId)}" ${checked}>
      <div class="st"><b>${esc(pl.name || 'Profil sans nom')}</b>
        <span>${esc(p.syncCode)} · ${esc(pl.dotbAccountLabel || 'pas de boutique')} · depuis ${esc(p.originDeviceId.slice(0, 8))}… · mis à jour ${syncAgo(p.updatedAt)}</span></div></div>
      <button class="btn sm primary" data-act="sync-import-one" data-id="${esc(p.syncId)}">${ic('download')}Importer</button></div>`;
  }).join('');
  const n = S.sync.selected.size;
  return rows + (n ? `<div class="card-foot" style="padding-top:12px"><button class="btn primary" data-act="sync-import-selection">${ic('download')}Importer la sélection (${n})</button></div>` : '');
}

function renderHandoffCard() {
  const hs = S.sync.handoffState;
  const pending = S.sync.pendingHandoffs;
  const targets = S.sync.waitingTargets;
  let html = '';

  if (hs && hs.waiting) {
    html += `<div class="setrow" style="border-top:none"><div class="st">
      <b>En attente d'un transfert entrant</b>
      <span>Expire ${syncExpiresIn(hs.waitingExpiresAt)} · sur l'autre appareil, choisis "Transférer vers ${esc(S.sync.state ? S.sync.state.device.label : 'cet appareil')}"</span></div>
      <button class="btn sm ghost" data-act="handoff-cancel-waiting">Annuler l'attente</button></div>`;
  } else {
    html += `<div class="setrow" style="border-top:none"><div class="st">
      <b>Recevoir un profil complet</b>
      <span>Active l'attente pour qu'un autre appareil puisse te transférer un profil avec Google et Vinted déjà connectés.</span></div>
      <button class="btn primary" data-act="handoff-start-waiting">${ic('upload')}Attendre un transfert</button></div>`;
  }

  if (pending.length) {
    html += pending.map((h) => `<div class="setrow"><div class="st">
      <b>${esc(h.sourceDeviceLabel)} veut te transférer un profil</b>
      <span>Taille : ${(h.ciphertextSize / 1024 / 1024).toFixed(1)} Mo chiffrés · expire ${syncExpiresIn(h.expiresAt)} · code à vérifier : <b style="font-family:monospace;letter-spacing:2px;font-size:18px">${esc(h.verifCode)}</b></span></div>
      <button class="btn sm primary" data-act="handoff-accept" data-id="${esc(h.id)}" data-code="${esc(h.verifCode)}" data-source="${esc(h.sourceDeviceLabel)}">Vérifier et accepter</button></div>`).join('');
  }

  if (targets.length) {
    html += `<div class="setrow"><div class="st">
      <b>Envoyer un profil vers un autre appareil</b>
      <span>Appareils actuellement en attente d'un transfert :</span></div></div>`;
    html += targets.map((t) => {
      const kind = S.sync.devices.find((d) => d.deviceId === t.targetDeviceId)?.kind || 'linux';
      return `<div class="setrow"><div class="st">
        <span>${kindIcon(kind)} ${esc(t.targetDeviceLabel)}</span>
        <span>Expire ${syncExpiresIn(t.expiresAt)}</span></div>
        <button class="btn sm primary" data-act="handoff-pick-profile" data-handoff="${esc(t.id)}" data-target-label="${esc(t.targetDeviceLabel)}" data-target-pubkey="${esc(t.targetPubkey)}" data-target-device-id="${esc(t.targetDeviceId)}">Choisir un profil à envoyer</button></div>`;
    }).join('');
  }

  return html;
}

function renderDevicesCard() {
  const devs = S.sync.devices;
  if (!devs.length) return '<div class="hint">Aucun appareil appairé pour le moment.</div>';
  return devs.map((d) => {
    const self = S.sync.state && d.deviceId === S.sync.state.device.id;
    return `<div class="setrow"><div class="st">
      <b>${kindIcon(d.kind)} ${esc(d.label)} ${self ? '<span class="pill" style="margin-left:6px">cet appareil</span>' : ''}</b>
      <span>Appairé ${syncAgo(d.createdAt)} · vu ${syncAgo(d.lastSeenAt)} · expire ${syncExpiresIn(d.expiresAt)}</span></div>
      ${self ? '' : `<button class="btn sm ghost" data-act="sync-revoke-device" data-id="${esc(d.tokenId)}" data-label="${esc(d.label)}">Révoquer</button>`}</div>`;
  }).join('');
}

function pageSync() {
  return `${head('Synchronisation', 'Partage de profils et sessions entre tes appareils', `<button class="btn icon ghost" data-act="sync-refresh" title="Actualiser">${ic('refresh')}</button>`)}
  <div class="page-body">
    <div class="grid2">
      <div class="col">
        <div class="card">
          <div class="card-head"><div class="hi" style="color:var(--info);background:rgba(59,130,246,.12)">${ic('link')}</div>
            <div><h3>Cet appareil</h3><div class="hs">Appairage à GB SHOP — jeton stocké dans le Trousseau système.</div></div></div>
          <div class="card-body">${renderDeviceCard()}</div>
        </div>
        <div class="card">
          <div class="card-head"><div class="hi" style="color:var(--green);background:rgba(34,197,94,.12)">${ic('monitor')}</div>
            <div><h3>Mes appareils</h3><div class="hs">Postes GB Browser appairés à ton organisation.</div></div></div>
          <div class="card-body">${renderDevicesCard()}</div>
        </div>
      </div>
      <div class="col">
        <div class="card">
          <div class="card-head"><div class="hi" style="color:var(--orange);background:rgba(245,158,11,.12)">${ic('download')}</div>
            <div><h3>Profils à importer</h3><div class="hs">Métadonnées uniquement — proxy à configurer après import.</div></div></div>
          <div class="card-body">${renderAvailableCard()}</div>
        </div>
        <div class="card">
          <div class="card-head"><div class="hi" style="color:#64748b;background:rgba(100,116,139,.14)">${ic('upload')}</div>
            <div><h3>Transfert complet (session active)</h3><div class="hs">Google et Vinted déjà connectés après transfert. Chiffré bout-en-bout.</div></div></div>
          <div class="card-body">${renderHandoffCard()}</div>
        </div>
      </div>
    </div>
  </div>`;
}

// Expose pageSync globalement pour que la table de dispatch de render() puisse l'appeler
window.pageSync = pageSync;

// ── Modales ─────────────────────────────────────────────────────────────────────

function openTransferConfirmModal(t) {
  const title = 'Vérifier le code de transfert';
  const body = `<p>Le profil <b>${esc(t.profileName)}</b> est prêt à être transféré vers <b>${esc(t.targetLabel)}</b>.</p>
  <p>Sur l'autre appareil, le même code doit s'afficher. <b>Vérifie visuellement que les deux codes correspondent avant de confirmer.</b></p>
  <div style="text-align:center;margin:20px 0">
    <div style="font-family:monospace;font-size:48px;letter-spacing:12px;font-weight:bold;color:var(--info)">${esc(t.verifCode)}</div>
    <div class="hint">Taille chiffrée : ${(t.size / 1024 / 1024).toFixed(1)} Mo</div>
  </div>
  <p class="hint">⚠ Si les codes diffèrent, annule ce transfert.</p>`;
  const footer = `<button class="btn ghost" data-act="handoff-cancel-transfer" data-id="${esc(t.handoffId)}">Annuler</button>
  <button class="btn primary" data-act="handoff-confirm-transfer" data-id="${esc(t.handoffId)}">${ic('check')}Codes identiques — Envoyer</button>`;
  modal(title, body, footer, false);
}

function openAcceptHandoffModal(handoffId, code, sourceLabel) {
  const title = 'Vérifier le code de transfert';
  const body = `<p><b>${esc(sourceLabel)}</b> veut te transférer un profil complet.</p>
  <p>Sur <b>${esc(sourceLabel)}</b>, un code à 4 chiffres est affiché. <b>Il doit correspondre exactement à celui-ci :</b></p>
  <div style="text-align:center;margin:20px 0">
    <div style="font-family:monospace;font-size:48px;letter-spacing:12px;font-weight:bold;color:var(--info)">${esc(code)}</div>
  </div>
  <p class="hint">⚠ Si les codes diffèrent, refuse le transfert.</p>`;
  const footer = `<button class="btn ghost" data-close>Refuser</button>
  <button class="btn primary" data-act="handoff-do-accept" data-id="${esc(handoffId)}">${ic('check')}Codes identiques — Accepter</button>`;
  modal(title, body, footer, false);
}

function openPickProfileModal(handoffId, targetLabel, targetPubkey, targetDeviceId) {
  const profiles = S.data.profiles.filter((p) => !p.sourcing && !p.closedByVinted);
  if (!profiles.length) {
    modal(`Transférer vers ${esc(targetLabel)}`, '<p class="hint">Aucun profil disponible à transférer.</p>', '', true);
    return;
  }
  const rows = profiles.map((p) => `<label class="setrow" style="cursor:pointer">
    <input type="checkbox" class="gb-handoff-pick" data-profile="${esc(p.id)}" style="margin-right:12px;transform:scale(1.2);accent-color:var(--info)">
    <div class="st" style="flex:1"><b>${esc(p.name)}</b><span>${p.proxy ? '<span class="pill green"><span class="pd"></span>proxy configuré</span>' : '<span class="pill" style="color:var(--orange)">sans proxy</span>'}</span></div>
  </label>`).join('');
  const body = `
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <button class="btn ghost" data-act="handoff-pick-all" data-handoff="${esc(handoffId)}" data-target-label="${esc(targetLabel)}" data-target-pubkey="${esc(targetPubkey)}">Tout sélectionner</button>
      <button class="btn ghost" data-act="handoff-pick-none" data-handoff="${esc(handoffId)}" data-target-label="${esc(targetLabel)}" data-target-pubkey="${esc(targetPubkey)}">Aucun</button>
      <span style="flex:1"></span>
      <span id="gb-handoff-count" class="hint" style="align-self:center">0 sélectionné(s)</span>
    </div>
    ${rows}`;
  const footer = `<button class="btn ghost" data-close>Annuler</button>
    <button class="btn primary" data-act="handoff-batch-start" data-handoff="${esc(handoffId)}" data-target-label="${esc(targetLabel)}" data-target-pubkey="${esc(targetPubkey)}" data-target-device-id="${esc(targetDeviceId || '')}">${ic('upload')}Envoyer les profils sélectionnés</button>`;
  modal(`Transférer vers ${esc(targetLabel)}`, body, footer, false);
  // Mettre à jour le compteur au clic sur une checkbox
  setTimeout(() => {
    document.querySelectorAll('.gb-handoff-pick').forEach((cb) => {
      cb.addEventListener('change', () => {
        const n = document.querySelectorAll('.gb-handoff-pick:checked').length;
        const el = document.getElementById('gb-handoff-count');
        if (el) el.textContent = `${n} sélectionné(s)`;
      });
    });
  }, 0);
}

function getPickedProfileIds() {
  return Array.from(document.querySelectorAll('.gb-handoff-pick:checked')).map((cb) => cb.dataset.profile);
}

async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Envoie N profils en les groupant par bundles de BUNDLE_SIZE (limite mémoire).
// Chaque bundle = 1 chiffrement + 1 demande à accepter côté récepteur (grâce à l'auto-restart).
const BUNDLE_SIZE = 1; // max profils par bundle pour éviter "Array buffer allocation failed"

async function batchTransferProfiles(profileIds, targetLabel, targetPubkey, firstHandoffId, targetDeviceId) {
  const total = profileIds.length;
  const names = profileIds.map((id) => S.data.profiles.find((x) => x.id === id)?.name || id);
  // Split en bundles
  const bundles = [];
  for (let i = 0; i < profileIds.length; i += BUNDLE_SIZE) {
    bundles.push(profileIds.slice(i, i + BUNDLE_SIZE));
  }
  const bundleWord = bundles.length === 1 ? '1 paquet' : `${bundles.length} paquets de ${BUNDLE_SIZE} max`;
  const acceptWord = bundles.length === 1 ? 'une seule' : `${bundles.length}`;
  const body = `<p>Envoi de <b>${total}</b> profil(s) vers <b>${esc(targetLabel)}</b> en ${bundleWord}.</p>
    <p class="hint">${esc(targetLabel)} aura <b>${acceptWord}</b> demande(s) à accepter.</p>
    <div style="margin-top:12px">
      <div style="height:8px;background:var(--border);border-radius:4px;overflow:hidden">
        <div id="gb-batch-bar" style="height:100%;background:var(--accent);width:0%;transition:width .3s"></div>
      </div>
      <p class="hint" id="gb-batch-status" style="margin-top:8px">Préparation…</p>
    </div>
    <details style="margin-top:12px"><summary style="cursor:pointer;color:var(--info)">Profils (${total})</summary>
      <p class="hint" style="margin-top:8px">${names.map((n) => esc(n)).join(' · ')}</p>
    </details>`;
  modal(`Transfert multiple`, body, '<button class="btn ghost" data-close>Fermer</button>', false);
  const setStatus = (msg, pct) => {
    const s = document.getElementById('gb-batch-status');
    const b = document.getElementById('gb-batch-bar');
    if (s) s.textContent = msg;
    if (b && pct != null) b.style.width = `${pct}%`;
  };

  let currentHandoffId = firstHandoffId;
  let currentTargetPubkey = targetPubkey;
  let okBundles = 0, failBundles = 0;
  for (let i = 0; i < bundles.length; i++) {
    const bundle = bundles[i];
    // Attendre que le target soit prêt (il peut être en attente ou pas selon accept/re-startWaiting)
    if (i > 0) {
      setStatus(`Bundle ${i + 1}/${bundles.length} — en attente que ${esc(targetLabel)} soit prêt…`, (i / bundles.length) * 100);
      let targetFound = null;
      for (let attempt = 0; attempt < 120 && !targetFound; attempt++) {
        await sleep(2000);
        const tg = await gb.invoke('handoff:listWaitingTargets');
        if (tg && tg.ok && Array.isArray(tg.targets)) {
          // On filtre par targetDeviceId (stable) car la targetPubkey change à chaque startWaiting
          targetFound = tg.targets.find((t) => {
            if (targetDeviceId && t.targetDeviceId) return t.targetDeviceId === targetDeviceId && t.id !== currentHandoffId;
            return t.id !== currentHandoffId; // fallback si pas de deviceId connu
          });
        }
      }
      if (!targetFound) {
        failBundles += (bundles.length - i);
        setStatus(`${targetLabel} n'est pas revenu en attente — abandon des bundles restants.`, (i / bundles.length) * 100);
        break;
      }
      currentHandoffId = targetFound.id;
      currentTargetPubkey = targetFound.targetPubkey; // important : nouvelle paire de clés = nouvelle pubkey
    }
    setStatus(`Bundle ${i + 1}/${bundles.length} — empaquetage de ${bundle.length} profil(s)…`, (i / bundles.length) * 100 + 5);
    const res = await gb.invoke('handoff:transferManyTo', bundle, { id: currentHandoffId, targetPubkey: currentTargetPubkey });
    if (!res || !res.ok) {
      failBundles++;
      setStatus(`Bundle ${i + 1}/${bundles.length} — empaquetage échoué : ${res?.error || 'erreur'}`, (i / bundles.length) * 100);
      await sleep(2000);
      continue;
    }
    setStatus(`Bundle ${i + 1}/${bundles.length} — envoi (${(res.size / 1024 / 1024).toFixed(1)} Mo)…`, ((i + 0.5) / bundles.length) * 100);
    const cres = await gb.invoke('handoff:confirmTransfer', res.handoffId);
    if (!cres || !cres.ok) {
      failBundles++;
      setStatus(`Bundle ${i + 1}/${bundles.length} — envoi échoué : ${cres?.error || 'erreur'}`, ((i + 0.5) / bundles.length) * 100);
      await sleep(2000);
      continue;
    }
    okBundles++;
    setStatus(`Bundle ${i + 1}/${bundles.length} envoyé ✓ (${bundle.length} profil(s) à accepter)`, ((i + 1) / bundles.length) * 100);
    await sleep(1500);
  }
  const msg = `${okBundles} bundle(s) envoyé(s)${failBundles ? `, ${failBundles} échec(s)` : ''}`;
  setStatus(`Terminé : ${msg}`, 100);
  toast(`Batch terminé — ${msg}`, failBundles ? 'err' : 'ok');
  loadSync();
}

// ── Actions ─────────────────────────────────────────────────────────────────────

Object.assign(ACTIONS, {
  'sync-refresh': () => loadSync(true),
  'sync-pair': async () => {
    const label = ($('#sync-label')?.value || '').trim();
    const res = await gb.invoke('sync:pair', { label: label || undefined });
    if (res && res.ok) { toast('Appareil appairé avec succès', 'ok'); loadSync(); }
    else toast(`Appairage échoué : ${res?.error || 'erreur inconnue'}`, 'err');
  },
  'sync-unpair': async () => {
    if (!confirm('Désappairer cet appareil ? Le jeton reste valide côté serveur jusqu\'à révocation explicite.')) return;
    await gb.invoke('sync:unpair');
    toast('Désappairé localement', 'ok');
    loadSync();
  },
  'sync-import-one': async (el) => {
    const id = el.dataset.id;
    el.disabled = true; el.innerHTML = '<span class="spin"></span>Import…';
    const res = await gb.invoke('sync:import', id);
    if (res && res.ok) { toast(`Profil "${res.profile.name}" importé — pense à configurer son proxy`, 'ok'); await refresh(); loadSync(); }
    else toast(`Import échoué : ${res?.error || 'erreur'}`, 'err');
  },
  'sync-import-selection': async () => {
    const ids = [...S.sync.selected];
    if (!ids.length) return;
    toast(`Import de ${ids.length} profil(s)…`);
    const res = await gb.invoke('sync:importMany', ids);
    S.sync.selected.clear();
    const ok = res && res.results ? res.results.filter((r) => r.ok).length : 0;
    const err = res && res.results ? res.results.length - ok : 0;
    toast(`${ok} profil(s) importé(s)${err ? `, ${err} échec(s)` : ''}`, err ? 'err' : 'ok');
    await refresh(); loadSync();
  },
  'sync-revoke-device': async (el) => {
    const id = el.dataset.id;
    const label = el.dataset.label;
    if (!confirm(`Révoquer "${label}" ? Son jeton sera refusé au prochain appel. Les profils déjà importés localement sur cet appareil ne sont PAS effacés.`)) return;
    const res = await gb.invoke('sync:revokeDevice', id);
    if (res && res.ok) { toast('Appareil révoqué', 'ok'); loadSync(); }
    else toast(`Révocation échouée : ${res?.error || 'erreur'}`, 'err');
  },
  'handoff-start-waiting': async () => {
    const res = await gb.invoke('handoff:startWaiting');
    if (res && res.ok) { toast('En attente d\'un transfert entrant', 'ok'); loadSync(); }
    else toast(`Échec : ${res?.error || 'erreur'}`, 'err');
  },
  'handoff-cancel-waiting': async () => {
    await gb.invoke('handoff:cancelWaiting');
    toast('Attente annulée', 'ok');
    loadSync();
  },
  'handoff-accept': (el) => openAcceptHandoffModal(el.dataset.id, el.dataset.code, el.dataset.source),
  'handoff-do-accept': async (el) => {
    const id = el.dataset.id;
    el.disabled = true; el.innerHTML = '<span class="spin"></span>Déchiffrement…';
    const res = await gb.invoke('handoff:acceptPending', id);
    closeModal();
    if (res && res.ok) {
      const n = res.count || 1;
      if (n > 1) toast(`${n} profils reçus avec sessions actives — Google et Vinted connectés`, 'ok');
      else toast(`Profil "${res.profile.name}" reçu avec session active — Google et Vinted déjà connectés`, 'ok');
      await refresh(); loadSync(); goPage('profiles');
    } else {
      toast(`Transfert refusé : ${res?.error || 'erreur'}`, 'err');
      loadSync();
    }
  },
  'handoff-pick-profile': (el) => openPickProfileModal(el.dataset.handoff, el.dataset.targetLabel, el.dataset.targetPubkey, el.dataset.targetDeviceId),
  'handoff-pick-all': () => {
    document.querySelectorAll('.gb-handoff-pick').forEach((cb) => { cb.checked = true; });
    const n = document.querySelectorAll('.gb-handoff-pick').length;
    const el = document.getElementById('gb-handoff-count');
    if (el) el.textContent = `${n} sélectionné(s)`;
  },
  'handoff-pick-none': () => {
    document.querySelectorAll('.gb-handoff-pick').forEach((cb) => { cb.checked = false; });
    const el = document.getElementById('gb-handoff-count');
    if (el) el.textContent = `0 sélectionné(s)`;
  },
  'handoff-batch-start': async (el) => {
    if (el.dataset.locked === '1') return; // garde-fou anti double-clic
    el.dataset.locked = '1';
    el.disabled = true;
    const original = el.innerHTML;
    el.innerHTML = '<span class="spin"></span>Envoi en cours…';
    const ids = getPickedProfileIds();
    if (!ids.length) { toast('Aucun profil sélectionné', 'err'); el.dataset.locked = ''; el.disabled = false; el.innerHTML = original; return; }
    if (S.sync._batchRunning) { toast('Un batch est déjà en cours', 'err'); return; }
    S.sync._batchRunning = true;
    S.sync._batchStartedAt = Date.now();
    const targetLabel = el.dataset.targetLabel;
    const targetPubkey = el.dataset.targetPubkey;
    const targetDeviceId = el.dataset.targetDeviceId;
    const handoffId = el.dataset.handoff;
    try {
      await batchTransferProfiles(ids, targetLabel, targetPubkey, handoffId, targetDeviceId);
    } finally {
      S.sync._batchRunning = false;
      S.sync._batchStartedAt = null;
    }
  },
  'handoff-start-transfer': async (el) => {
    const profileId = el.dataset.profile;
    const handoffId = el.dataset.handoff;
    const targetLabel = el.dataset.targetLabel;
    const targetPubkey = el.dataset.targetPubkey;
    const p = S.data.profiles.find((x) => x.id === profileId);
    closeModal();
    toast('Empaquetage et chiffrement en cours…');
    const res = await gb.invoke('handoff:transferTo', profileId, { id: handoffId, targetPubkey });
    if (res && res.ok) {
      S.sync.transfer = { handoffId: res.handoffId, verifCode: res.verifCode, targetLabel, profileName: p?.name || 'Profil', size: res.size };
      openTransferConfirmModal(S.sync.transfer);
    } else toast(`Empaquetage échoué : ${res?.error || 'erreur'}`, 'err');
  },
  'handoff-confirm-transfer': async (el) => {
    const id = el.dataset.id;
    el.disabled = true; el.innerHTML = '<span class="spin"></span>Envoi…';
    const res = await gb.invoke('handoff:confirmTransfer', id);
    closeModal();
    if (res && res.ok) toast('Transfert envoyé, en attente d\'acceptation sur l\'autre appareil', 'ok');
    else toast(`Envoi échoué : ${res?.error || 'erreur'}`, 'err');
    S.sync.transfer = null;
    loadSync();
  },
  'handoff-cancel-transfer': async (el) => {
    await gb.invoke('handoff:cancelTransfer', el.dataset.id);
    S.sync.transfer = null;
    closeModal();
    toast('Transfert annulé', 'ok');
  },
});

// Sélection des profils cloud
document.addEventListener('change', (e) => {
  if (e.target.dataset.selSync) {
    if (e.target.checked) S.sync.selected.add(e.target.dataset.selSync);
    else S.sync.selected.delete(e.target.dataset.selSync);
    render();
  }
});

// Démarrage / arrêt du polling selon la page active
const _origGoPage = typeof goPage === 'function' ? goPage : null;
if (_origGoPage) {
  window.goPage = function (page) {
    _origGoPage(page);
    if (page === 'sync') { loadSync(false); syncPollStart(); } else syncPollStop();
  };
}

// Chargement initial dès que l'app a reçu son premier état
(async function initSyncUI() {
  for (let i = 0; i < 50 && !S.data; i++) await new Promise((r) => setTimeout(r, 100));
  loadSync(false);
})();
