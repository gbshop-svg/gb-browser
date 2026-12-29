'use strict';
// Page Optimisation : mesure la machine et applique les réglages de vitesse (Windows).
// Tout ce qui touche à Windows est mémorisé avant, et remis comme avant avec « Annuler ».
// Antivirus : seule la vitesse de ses analyses complètes est réglable, à la demande ; la protection n'est jamais coupée, aucun dossier n'est exclu.
// Jamais touché : pare-feu, mises à jour Windows, cookies et sessions des profils.
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WIN = process.platform === 'win32';
const HIGH_PERF = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'; // mode d'alimentation « Performances élevées »
const EFFECTS = [ // animations Windows (compte utilisateur seulement)
  { key: 'HKCU\\Control Panel\\Desktop\\WindowMetrics', name: 'MinAnimate', type: 'REG_SZ', fast: '0' },
  { key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarAnimations', type: 'REG_DWORD', fast: '0' },
];
// Caches recréés tout seuls par le navigateur : aucune connexion ni cookie dedans
const CACHES = ['Default/Cache', 'Default/Code Cache', 'Default/GPUCache', 'Default/DawnCache', 'Default/DawnGraphiteCache', 'Default/DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'component_crx_cache'];

const run = (cmd, args, timeout = 15000) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 8e6 }, (err, out) => resolve({ ok: !err, out: String(out || '') }));
});

// ── Mesures ──
// Un compteur par usage : chacun mesure depuis SON dernier appel
function cpuMeter() {
let last = null, lastPct = 0;
return () => {
  const now = os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
  if (last && now.all - last.all < 500) return lastPct; // trop court pour une vraie mesure
  if (last) lastPct = Math.max(0, Math.min(100, Math.round(100 * (1 - (now.idle - last.idle) / (now.all - last.all)))));
  last = now;
  return lastPct;
};
}
const cpuPercent = cpuMeter();
async function disk(dir) {
  try { const s = await fs.promises.statfs(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}
/** Attend que le processeur redescende sous `max` % (au plus `ms`) avant d'ouvrir le profil suivant. */
async function waitCalm(max = 80, ms = 90000) {
  const end = Date.now() + ms;
  const cpu = cpuMeter(); cpu();
  do { await new Promise((r) => setTimeout(r, 2500)); } while (cpu() > max && Date.now() < end);
}

async function topProcesses() {
  if (!WIN) return [];
  const ps = "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } | ForEach-Object { $_.Name + '|' + $_.PercentProcessorTime + '|' + $_.WorkingSetPrivate }";
  const { out } = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], 30000);
  return groupProcesses(out, os.cpus().length);
}
/** RAM réelle (privée) de chaque profil : son navigateur et tous ses processus enfants. dirs : { id → dossier du profil } */
async function ramByProfile(dirs) {
  if (WIN) {
    const q = "$w=@{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $w[[int]$_.IDProcess]=$_.WorkingSetPrivate }; Get-CimInstance Win32_Process -Filter \"Name='chrome.exe' OR Name='brave.exe' OR Name='msedge.exe'\" | ForEach-Object { [string]$_.ProcessId+'|'+$_.ParentProcessId+'|'+$w[[int]$_.ProcessId]+'|'+$_.CommandLine }";
    const { out } = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', q], 40000);
    return sumByProfile(out.split(/\r?\n/).map((l) => /^(\d+)\|(\d+)\|(\d*)\|(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], ram: +m[3] || 0, cmd: m[4] })), dirs);
  }
  const { out } = await run('ps', ['-axww', '-o', 'pid=,ppid=,rss=,args='], 15000);
  return sumByProfile(out.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => m && /chrome|brave|edge/i.test(m[4])).map((m) => ({ pid: +m[1], ppid: +m[2], ram: m[3] * 1024, cmd: m[4] })), dirs);
}
function sumByProfile(ps, dirs) {
  const by = new Map(ps.map((p) => [p.pid, p])), l = Object.entries(dirs), out = {};
  const direct = (p) => { const f = l.find(([, d]) => { const i = p.cmd.toLowerCase().indexOf(d.toLowerCase()); return i >= 0 && !/[\w-]/.test(p.cmd[i + d.length] || ''); }); return f && f[0]; };
  for (const p of ps) {
    let id = null; for (let x = p, n = 0; x && !id && n < 8; x = by.get(x.ppid), n++) id = direct(x);
    if (id) { const o = (out[id] = out[id] || { ram: 0, n: 0 }); o.ram += p.ram; o.n++; }
  }
  return out;
}
function groupProcesses(out, cores) {
  const by = new Map();
  for (const line of out.split(/\r?\n/)) {
    const [raw, cpu, ram] = line.split('|');
    if (!raw || ram === undefined) continue;
    const name = raw.replace(/#\d+$/, '');
    const g = by.get(name) || { name, cpu: 0, ram: 0, n: 0 };
    g.cpu += Number(cpu) || 0; g.ram += Number(ram) || 0; g.n++;
    by.set(name, g);
  }
  const all = [...by.values()].map((g) => ({ ...g, cpu: Math.round((g.cpu / cores) * 10) / 10 }));
  const keep = new Set([...[...all].sort((a, b) => b.cpu - a.cpu).slice(0, 5), ...[...all].sort((a, b) => b.ram - a.ram).slice(0, 5)]);
  return [...keep].sort((a, b) => b.cpu - a.cpu || b.ram - a.ram);
}

// ── Réglages Windows ──
async function powerPlan() {
  const { out } = await run('powercfg', ['/getactivescheme']);
  const m = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i.exec(out);
  return m ? m[1].toLowerCase() : null;
}
async function regRead(e) {
  const { ok, out } = await run('reg', ['query', e.key, '/v', e.name]);
  const m = ok && new RegExp(`${e.name}\\s+REG_\\w+\\s+(\\S+)`).exec(out);
  return m ? String(e.type === 'REG_DWORD' ? parseInt(m[1], 16) : m[1]) : null;
}
const regWrite = (e, v) => (v === null ? run('reg', ['delete', e.key, '/v', e.name, '/f']) : run('reg', ['add', e.key, '/v', e.name, '/t', e.type, '/d', v, '/f']));

async function readSystem() {
  if (!WIN) return { supported: false, power: false, effects: false };
  const [plan, ...fx] = await Promise.all([powerPlan(), ...EFFECTS.map(regRead)]);
  return { supported: true, power: plan === HIGH_PERF, effects: fx.every((v, i) => v === EFFECTS[i].fast) };
}
/** Applique alimentation + animations. Renvoie les anciennes valeurs, pour pouvoir annuler. */
async function applySystem() {
  if (!WIN) return { backup: null, power: false, effects: false };
  const backup = { plan: await powerPlan(), fx: await Promise.all(EFFECTS.map(regRead)) };
  await run('powercfg', ['/setactive', HIGH_PERF]);
  for (const e of EFFECTS) await regWrite(e, e.fast);
  return { backup, ...(await readSystem()) };
}
async function restoreSystem(backup) {
  if (!WIN || !backup) return;
  if (backup.plan) await run('powercfg', ['/setactive', backup.plan]);
  for (let i = 0; i < EFFECTS.length; i++) await regWrite(EFFECTS[i], backup.fx[i]);
}

// ── Windows Defender : analyses planifiées plus lentes, protection en temps réel inchangée ──
const psEnv = () => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^psmodulepath$/i.test(k)) delete e[k]; return e; }; // sinon les modules de PowerShell 7 gênent
const ps = (code, timeout = 40000) => new Promise((resolve) => {
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue';${code}`, 'utf16le').toString('base64')], { windowsHide: true, timeout, env: psEnv() }, (err, out) => resolve({ ok: !err, out: String(out || '') }));
});
async function readDefender() {
  if (!WIN) return null;
  const { out } = await ps("$p=Get-MpPreference -ErrorAction Stop; 'GB|'+[int]$p.ScanAvgCPULoadFactor+'|'+[int][bool]$p.EnableLowCpuPriority+'|'+[int][bool]$p.DisableRealtimeMonitoring");
  const m = /GB\|(\d+)\|([01])\|([01])/.exec(out);
  return m ? { load: +m[1], low: m[2] === '1', off: m[3] === '1', calm: +m[1] > 0 && +m[1] <= 20 && m[2] === '1' } : null;
}
async function defenderCalm(on, backup) {
  const avant = await readDefender();
  if (!avant) return { ok: false, error: 'Windows Defender n’est pas là, ou un autre antivirus le remplace' };
  const v = on ? { load: avant.load > 0 && avant.load < 20 ? avant.load : 20, low: true } : backup || { load: 50, low: false };
  const set = `Set-MpPreference -ScanAvgCPULoadFactor ${Math.max(0, Math.min(100, parseInt(v.load, 10) || 0))} -EnableLowCpuPriority $${v.low ? 'true' : 'false'}`;
  const fait = async () => { const a = await readDefender(); return a && a.load === v.load && a.low === !!v.low ? a : null; };
  await ps(set);
  let apres = await fait();
  if (!apres) { // il faut les droits administrateur : Windows demande lui-même la permission
    await ps(`Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile -Command "${set}"'`, 90000);
    apres = await fait();
  }
  return apres ? { ok: true, backup: { load: avant.load, low: avant.low } } : { ok: false, error: 'Windows a refusé : il faut accepter la demande d’administrateur' };
}

// ── Caches des profils ──
async function dirSize(d) {
  let n = 0, items;
  try { items = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return 0; }
  for (const x of items) {
    const f = path.join(d, x.name);
    if (x.isDirectory()) n += await dirSize(f);
    else if (x.isFile()) { try { n += (await fs.promises.stat(f)).size; } catch {} }
  }
  return n;
}
/** Vide les caches de ces dossiers de profils (à n'appeler que sur des profils fermés). Renvoie les octets libérés. */
async function cleanCaches(dirs, stillClosed = () => true) {
  let freed = 0;
  for (const d of dirs) {
    for (const c of CACHES) {
      if (!stillClosed(d)) break; // rouvert entre-temps : on n'y touche plus
      const t = path.join(d, c);
      const size = await dirSize(t);
      try { await fs.promises.rm(t, { recursive: true, force: true }); freed += size; } catch {}
    }
  }
  return freed;
}

const P = os.constants.priority;
function setPriority(pid, level) { try { if (pid) os.setPriority(pid, P[level]); return true; } catch { return false; } }

module.exports = { ramByProfile, sumByProfile, readDefender, defenderCalm, cpuPercent, cpuMeter, disk, waitCalm, topProcesses, groupProcesses, readSystem, applySystem, restoreSystem, cleanCaches, setPriority };
