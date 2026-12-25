// File hasil Pindah dari link yang jatuh ke Drive Saya padahal pemindahannya punya folder tujuan.
// Log repo publik: tidak ada nama file/folder, hanya hitungan & penanda. PINDAH=1: pindahkan ke folder tujuannya.
import tg from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Drive } from '../server/drive.js';
const { TelegramClient } = tg;
const env = process.env;
const DC = { 1: '149.154.175.53', 2: '149.154.167.51', 3: '149.154.175.100', 4: '149.154.167.91', 5: '91.108.56.130' };
const ss = new StringSession(env.AWK_TG_SESSION);
if (DC[ss.dcId]) ss.setDC(ss.dcId, DC[ss.dcId], 443);
const c = new TelegramClient(ss, Number(env.TG_API_ID), env.TG_API_HASH, { connectionRetries: 3, useWSS: false, floodSleepThreshold: 300, deviceModel: 'Awanku Drive Server', systemVersion: 'GitHub Actions', appVersion: '1.0' });
c.setLogLevel('error');
await c.connect();
const d = new Drive(c, { log: (...a) => console.log(...a) });
await d.open('');
await d.load();
const now = Date.now(), H = 3600e3, DAYS = Number(env.HARI || 7);
const iso = (t) => (t ? new Date(t).toISOString().slice(5, 16) : '-');
const jobs = (await d.jobs(0)).filter((j) => (j.t || 0) > now - DAYS * 24 * H).sort((a, b) => (a.t || 0) - (b.t || 0));
const ok = (p) => p && p !== 'root' && d.folders.get(p) && !d.folders.get(p).t;
console.log(`pemindahan ${DAYS} hari: ${jobs.length}, ke subfolder: ${jobs.filter((j) => j.p && j.p !== 'root').length}`);
const PAT = /mabotai/i;
const root = [...d.files.values()].filter((f) => f.p === 'root' && !f.t && (f.meta?.cr || 0) > now - DAYS * 24 * H);
console.log(`file baru di Drive Saya: ${root.length}`);
const plan = [];
for (const f of root) {
  const t = f.meta.cr;
  const win = jobs.map((j, i) => ({ j, i })).filter(({ j }) => t >= (j.t0 || j.t) - 60e3 && t <= (j.t1 || now) + 5 * 60e3);
  const sub = win.filter(({ j }) => j.p && j.p !== 'root');
  const dests = [...new Set(sub.map(({ j }) => j.p))];
  const st = dests.length === 1 ? (ok(dests[0]) ? 'pindah' : 'tujuan hilang/sampah') : dests.length ? 'tujuan ganda' : win.length ? 'pemindahan ke akar' : 'bukan dari pemindahan';
  console.log(` - ${(/\.\w{1,5}$/.exec(f.n)?.[0] || '').toLowerCase()} dibuat ${iso(t)} mabo=${PAT.test(f.n)} pemindahan=[${win.map((w) => w.i)}] -> ${st}`);
  if (st === 'pindah') plan.push([f, dests[0]]);
}
jobs.forEach((j, i) => console.log(`#${i} buat ${iso(j.t)} ${iso(j.t0)}..${iso(j.t1)} st=${j.st} tujuan=${!j.p || j.p === 'root' ? 'akar' : ok(j.p) ? 'subfolder' : 'subfolder hilang/sampah'} link=${(j.links || []).length} file=${j.fd}/${j.ft}`));
const where = (p) => (!p || p === 'root' ? 'akar' : !d.folders.get(p) ? 'FOLDER TIDAK ADA' : d.folders.get(p).t ? 'folder di sampah' : 'subfolder');
const mabo = [...d.files.values()].filter((f) => PAT.test(f.n || ''));
console.log(`file mabo: ${mabo.length}`);
for (const f of mabo) {
  const t = f.meta?.cr;
  const win = jobs.map((j, i) => ({ j, i })).filter(({ j }) => t >= (j.t0 || j.t) - 60e3 && t <= (j.t1 || now) + 5 * 60e3).map((w) => w.i);
  const jp = win.length ? jobs[win[0]].p : null;
  console.log(` * ${(/\.\w{1,5}$/.exec(f.n)?.[0] || '').toLowerCase()} cr=${iso(t)} e=${iso(f.meta?.e)} di=${where(f.p)} sampah=${!!f.t} utuh=${!f.broken} pemindahan=[${win}] samaDenganTujuan=${jp ? jp === f.p : '-'} tujuanAda=${jp ? where(jp) : '-'} ortuSama=${jp ? d.folders.get(jp)?.p === f.p : '-'}`);
}
const orphan = [...d.files.values()].filter((f) => f.p && f.p !== 'root' && !d.folders.has(f.p) && !f.t);
const orphF = [...d.folders.values()].filter((f) => f.p && f.p !== 'root' && !d.folders.has(f.p) && !f.t);
console.log(`file yatim (folder induk tidak ada): ${orphan.length}, folder yatim: ${orphF.length}`);
for (const [i, j] of jobs.entries()) {
  if ((j.t || 0) < now - 30 * H) continue;
  const f = d.folders.get(j.p);
  let cr = null;
  if (f?.msgId) { const [m] = await c.getMessages(d.peer, { ids: [f.msgId] }); cr = Number(/"cr":(\d+)/.exec(m?.message || '')?.[1]) || null; }
  const mine = [...d.files.values()].filter((x) => { const t = x.meta?.cr || 0; return t >= (j.t0 || j.t) - 30e3 && t <= (j.t1 || now) + 30e3 && !/\.(ass|srt)$/i.test(x.n || ''); });
  console.log(`#${i} folder tujuan dibuat ${iso(cr)} (sebelum mulai: ${cr ? Math.round(((j.t0 || j.t) - cr) / 60000) : '?'} mnt) | file di jendela: ${mine.length}, di tujuan: ${mine.filter((x) => x.p === j.p).length}, dipindah sesudah dibuat: ${mine.filter((x) => x.meta?.e && x.meta.e - x.meta.cr > 60e3).length}`);
}
console.log(`siap dipindah: ${plan.length}`);
if (env.PINDAH === '1') {
  let n = 0;
  for (const [f, p] of plan) { await d.setMeta(f, { p }); n++; }
  console.log(`dipindahkan: ${n}`);
}
await c.disconnect();
process.exit(0);
