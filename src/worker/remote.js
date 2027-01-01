// Fitur "Pindah dari link": login server terpisah dan catatan antrean di channel Drive.
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { computeCheck } from 'telegram/Password';
import { live } from './core.js';
import { JOB_TAG, parseJob, jobText, newJob } from '../jobs.js';
import { SUB_TAG, parseSub } from '../substatus.js';
import { CFG_TAG, parseCfg, cfgText } from '../cfg.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- login server ----------
// Server (GitHub Actions) memakai login Telegram SENDIRI, bukan login HP ini. Dibuat dengan cara yang sama
// seperti "Tautkan perangkat" (QR) tapi otomatis: login baru disetujui oleh login app ini. Login server
// tampil di Telegram > Perangkat sebagai "Awanku Drive Server" dan bisa dicabut kapan saja tanpa
// mengeluarkan app. String login server langsung dikirim ke endpoint, tidak pernah dikembalikan ke UI.
let pend = null; // { c2, base, key, gkey }

async function sendSetup(base, key, body) {
  const r = await fetch(`${base}/api/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Awk-Key': key },
    body: JSON.stringify({ act: 'setup', ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: j.error || 'http' });
  return j;
}

async function finish() {
  const { c2, base, key, gkey } = pend;
  pend = null;
  const session = c2.session.save();
  try {
    await sendSetup(base, key, { session, ...(gkey ? { gkey } : {}) });
  } catch (e) {
    // Gagal disimpan: cabut lagi login server supaya tidak ada login menggantung
    await c2.invoke(new Api.auth.LogOut()).catch(() => {});
    await c2.disconnect().catch(() => {});
    throw e;
  }
  await c2.disconnect().catch(() => {});
  return 'ok';
}

async function drop() {
  if (!pend) return;
  const { c2 } = pend;
  pend = null;
  await c2.disconnect().catch(() => {});
}

export async function linkServer({ base, key, gkey }) {
  await drop();
  const { client, API_ID, API_HASH } = live();
  if (!client) throw new Error('Belum tersambung ke Telegram');
  const c2 = new TelegramClient(new StringSession(''), API_ID, API_HASH, {
    connectionRetries: 5,
    useWSS: true,
    deviceModel: 'Awanku Drive Server',
    appVersion: '1.0',
    systemVersion: 'GitHub Actions',
  });
  c2.setLogLevel('error');
  await c2.connect();
  pend = { c2, base, key, gkey };
  const exp = () => c2.invoke(new Api.auth.ExportLoginToken({ apiId: API_ID, apiHash: API_HASH, exceptIds: [] }));
  try {
    let r = await exp();
    if (r instanceof Api.auth.LoginToken) {
      await client.invoke(new Api.auth.AcceptLoginToken({ token: r.token }));
      for (let i = 0; i < 8 && r instanceof Api.auth.LoginToken; i++) {
        await sleep(i ? 1000 : 300);
        r = await exp();
      }
    }
    if (r instanceof Api.auth.LoginTokenMigrateTo) {
      await c2._switchDC(r.dcId);
      r = await c2.invoke(new Api.auth.ImportLoginToken({ token: r.token }));
    }
    if (!(r instanceof Api.auth.LoginTokenSuccess)) throw new Error('Telegram belum menyetujui login server. Coba lagi.');
    return await finish();
  } catch (e) {
    if (e?.errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password';
    await drop();
    throw e;
  }
}

/** Akun dengan verifikasi 2 langkah: lanjutkan login server dengan kata sandi Telegram. */
export async function linkServerPassword(pw) {
  if (!pend) throw new Error('Mulai lagi dari tombol Sambungkan');
  const { c2 } = pend;
  try {
    const info = await c2.invoke(new Api.account.GetPassword());
    await c2.invoke(new Api.auth.CheckPassword({ password: await computeCheck(info, pw) }));
  } catch (e) {
    if (e?.errorMessage === 'PASSWORD_HASH_INVALID') throw e; // boleh coba lagi
    await drop();
    throw e;
  }
  return finish();
}

export const cancelLinkServer = drop;

// ---------- akun pengunggah kedua ----------
// Akun Telegram lain milik pengguna, admin di channel Drive. Telegram membatasi kecepatan unggah per akun,
// jadi server mengunggah lewat akun ini. Login dibuat di sini dengan nomor HP + kode dari Telegram, lalu
// string loginnya langsung dikirim ke endpoint (tersimpan terkunci di GitHub), tidak pernah ke UI.
let hp = null; // { c3, base, key, phone, hash }

async function helperDrop() {
  if (!hp) return;
  const { c3 } = hp;
  hp = null;
  await c3.disconnect().catch(() => {});
}

const helperClient = async (session) => {
  await helperDrop();
  const { API_ID, API_HASH } = live();
  const c3 = new TelegramClient(new StringSession(session), API_ID, API_HASH, {
    connectionRetries: 5, useWSS: true, deviceModel: 'Awanku Drive Server', appVersion: '1.0', systemVersion: 'GitHub Actions',
  });
  c3.setLogLevel('error');
  await c3.connect();
  return c3;
};

export async function helperStart({ base, key, phone }) {
  const { API_ID, API_HASH } = live();
  const c3 = await helperClient('');
  try {
    const r = await c3.sendCode({ apiId: API_ID, apiHash: API_HASH }, String(phone).replace(/[^\d+]/g, ''));
    hp = { c3, base, key, phone, hash: r.phoneCodeHash };
    return { via: r.isCodeViaApp ? 'app' : 'sms', hash: r.phoneCodeHash, session: c3.session.save() };
  } catch (e) {
    await c3.disconnect().catch(() => {});
    throw e;
  }
}

/** Lanjutkan langkah kode sesudah halamannya sempat ditutup Android: kode hanya cocok dengan sambungan yang memintanya. */
export async function helperResume({ base, key, phone, hash, session }) {
  if (hp?.hash === hash) return;
  const c3 = await helperClient(session);
  hp = { c3, base, key, phone, hash };
}

async function helperFinish() {
  const { c3, base, key } = hp;
  const { peer } = live();
  const want = peer?.channelId?.toString();
  // Pastikan akun ini admin di channel Drive yang sama, supaya server tidak gagal diam-diam nanti
  let ok = false;
  for (const d of await c3.getDialogs({ limit: 200 })) {
    const c = d.entity;
    if (c instanceof Api.Channel && c.id.toString() === want) { ok = !!(c.creator || c.adminRights?.postMessages); break; }
  }
  if (!ok) {
    await helperLogout();
    throw new Error('Akun kedua belum jadi admin di channel Awanku Drive (perlu izin kirim postingan). Jadikan admin dulu, lalu coba lagi.');
  }
  try {
    await sendSetup(base, key, { session2: c3.session.save() });
  } catch (e) {
    await helperLogout();
    throw e;
  }
  hp = null;
  await c3.disconnect().catch(() => {});
  return 'ok';
}

async function helperLogout() {
  if (!hp) return;
  const { c3 } = hp;
  hp = null;
  await c3.invoke(new Api.auth.LogOut()).catch(() => {});
  await c3.disconnect().catch(() => {});
}

export async function helperCode(code) {
  if (!hp) throw new Error('Mulai lagi dari tombol Sambungkan akun kedua');
  const { c3, phone, hash } = hp;
  if (!c3.connected) await c3.connect(); // sambungan bisa putus selama aplikasinya di latar
  try {
    const r = await c3.invoke(new Api.auth.SignIn({ phoneNumber: String(phone).replace(/[^\d+]/g, ''), phoneCodeHash: hash, phoneCode: String(code).trim() }));
    if (r instanceof Api.auth.AuthorizationSignUpRequired) { await helperDrop(); throw new Error('Nomor ini belum punya akun Telegram'); }
  } catch (e) {
    if (e?.errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password';
    if (e?.errorMessage === 'PHONE_CODE_INVALID' || (!e?.errorMessage && hp)) throw e; // salah ketik atau jaringan putus: boleh coba lagi
    await helperDrop();
    throw e;
  }
  return helperFinish();
}

export async function helperPassword(pw) {
  if (!hp) throw new Error('Mulai lagi dari tombol Sambungkan akun kedua');
  const { c3 } = hp;
  if (!c3.connected) await c3.connect();
  try {
    const info = await c3.invoke(new Api.account.GetPassword());
    await c3.invoke(new Api.auth.CheckPassword({ password: await computeCheck(info, pw) }));
  } catch (e) {
    if (e?.errorMessage === 'PASSWORD_HASH_INVALID' || !e?.errorMessage) throw e;
    await helperDrop();
    throw e;
  }
  return helperFinish();
}

export const helperCancel = helperDrop;

// ---------- catatan pemindahan ----------
function need() {
  const { client, peer } = live();
  if (!client || !peer) throw new Error('Drive belum terbuka');
  return { client, peer };
}

export async function listJobs() {
  const { client, peer } = need();
  // Pencarian Telegram kadang belum memuat catatan yang baru dikirim: baca juga pesan terbaru.
  const out = new Map();
  const add = (m) => {
    const j = parseJob(m.message);
    if (j && !out.has(m.id)) out.set(m.id, { ...j, msgId: m.id, date: m.date });
  };
  for await (const m of client.iterMessages(peer, { limit: 60 })) add(m);
  try { for await (const m of client.iterMessages(peer, { search: JOB_TAG, limit: 100 })) add(m); } catch {}
  return [...out.values()];
}

/** Kabar terjemahan subtitle terakhir dari server, atau null. */
export async function subStatus() {
  const { client, peer } = need();
  const L = await client.getMessages(peer, { search: SUB_TAG, limit: 5 });
  return (L || []).map((m) => parseSub(m?.message)).filter(Boolean).sort((a, b) => (b.upd || 0) - (a.upd || 0))[0] || null;
}

export async function addJob(opts) {
  const { client, peer } = need();
  const job = newJob(opts);
  const m = await client.sendMessage(peer, { message: jobText(job), linkPreview: false });
  return { ...job, msgId: m.id };
}

async function readJob(msgId) {
  const { client, peer } = need();
  const [m] = await client.getMessages(peer, { ids: [msgId] });
  const j = m && parseJob(m.message);
  if (!j) throw new Error('Catatan pemindahan tidak ditemukan');
  return j;
}

export async function editJob(msgId, patch) {
  const { client, peer } = need();
  const j = { ...(await readJob(msgId)), ...patch };
  try {
    await client.invoke(new Api.messages.EditMessage({ peer, id: msgId, message: jobText(j) }));
  } catch (e) {
    if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
  }
  return { ...j, msgId };
}

export async function deleteJobs(ids) {
  const { client, peer } = need();
  await client.deleteMessages(peer, ids, { revoke: true });
}

// ---------- pengaturan tersimpan di channel (#awkcfg) ----------
let cfgMsg = 0;
/** Catatan pengaturan terbaru di channel, atau null. */
export async function getConfig() {
  const { client, peer } = need();
  let best = null;
  const add = (m) => { const c = parseCfg(m.message); if (c && (!best || m.id > best.msgId)) best = { ...c, msgId: m.id }; };
  let searchErr = null;
  try { for await (const m of client.iterMessages(peer, { search: CFG_TAG, limit: 20 })) add(m); } catch (e) { searchErr = e; }
  if (!best) for await (const m of client.iterMessages(peer, { limit: 60 })) add(m);
  // Pencarian gagal (jaringan/flood) dan catatan tidak ada di 60 pesan terakhir: belum tentu memang tidak ada.
  // Dulu dianggap kosong, lalu catatan baru dibuat dari isi HP saja dan jadi yang terbaru, menutupi kunci
  // pemindahan & pengaturan yang tersimpan. Lempar galat supaya sinkron dicoba lagi lain kali.
  if (!best && searchErr) throw searchErr;
  cfgMsg = best?.msgId || 0;
  return best;
}

/** Simpan pengaturan (sunting catatan yang ada, atau buat baru). */
export async function saveConfig(cfg) {
  const { client, peer } = need();
  if (!cfgMsg) await getConfig();
  const text = cfgText(cfg);
  if (cfgMsg) {
    try {
      await client.invoke(new Api.messages.EditMessage({ peer, id: cfgMsg, message: text }));
      return true;
    } catch (e) {
      if (e.errorMessage === 'MESSAGE_NOT_MODIFIED') return true;
      if (!/MESSAGE_ID_INVALID|MESSAGE_EDIT_TIME_EXPIRED/.test(e.errorMessage || '')) throw e;
    }
  }
  const m = await client.sendMessage(peer, { message: text, linkPreview: false });
  cfgMsg = m.id;
  return true;
}
