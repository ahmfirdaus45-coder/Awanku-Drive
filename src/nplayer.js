// Pemutar video bawaan APK (ExoPlayer). Datanya diambil dari Telegram lewat worker, per jendela
// 1 MB sesuai permintaan pemutar, jadi MKV / file 4 GB+ bisa diputar & di-seek tanpa diunduh utuh.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { readAt, errText } from './tg.js';
import { resumeAt, rememberPos } from './resume.js';
import { readPrefs } from './prefs.js';
import { subMime } from './subs.js';
import { tdInfo } from './tdnative.js';

const NP = Capacitor.isNativePlatform() ? registerPlugin('NativePlayer') : null;
export const hasNativePlayer = () => !!NP;
// Layar kunci muncul: tutup pemutar (posisi tonton tetap tersimpan lewat event closed)
if (NP && typeof window !== 'undefined') window.addEventListener('awk-lock', () => { NP.close().catch(() => {}); });

let wired = null;
let onClosed = null;
const LS_KEY = 'awk_pos';
const load = () => { try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { return {}; } };
const save = (m) => { try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch {} };

function wire() {
  if (!wired) {
    wired = Promise.all([
      NP.addListener('read', async ({ rid, id, start, len }) => {
        try {
          // 6 potongan 512 KB sesudahnya ikut diambil supaya video besar tidak tersendat
          const data = await readAt(id, start, len, true, 6);
          await NP.feed({ rid, data });
        } catch (e) {
          NP.feed({ rid, err: errText(e) }).catch(() => {});
        }
      }),
      // Aplikasi masuk latar: posisi disimpan sekarang (Android bisa mematikan aplikasi tanpa event closed)
      NP.addListener('pos', ({ id, pos, dur }) => { save(rememberPos(load(), id, pos, dur)); }),
      NP.addListener('closed', ({ id, pos, dur, next }) => {
        save(rememberPos(load(), id, pos, dur));
        const f = onClosed;
        if (f) f(id, !!next);
      }),
    ]).catch((e) => { wired = null; throw e; });
  }
  return wired;
}

/** Posisi tontonan tersimpan (dipakai juga pemutar di browser). */
export const posMap = load;
export function savePos(id, pos, dur) { save(rememberPos(load(), id, pos, dur)); }
export function clearPos() { try { localStorage.removeItem(LS_KEY); } catch {} }

/**
 * Putar video di pemutar bawaan. closed(id, next) dipanggil saat pemutar ditutup; next = true kalau penonton
 * memilih (atau hitung mundur memutar) video berikutnya. nextItem: video sesudahnya di folder yang sama, kalau ada.
 * subs: subtitel terpisah [{ text, ext, label, lang }] (lihat subs.js).
 */
export async function playNative(it, closed, nextItem = null, subs = []) {
  await wire();
  onClosed = closed;
  const P = readPrefs();
  // Letak file di Telegram: pemutar membaca langsung lewat TDLib (native) kalau mesinnya sudah siap
  const tg = await tdInfo(it);
  await NP.open({
    id: it.id, name: it.n, size: it.s, startMs: P.resume ? resumeAt(load(), it.id) : 0,
    ...(nextItem ? { nextName: nextItem.n, autoNext: P.autoNext } : {}),
    ...(tg ? { tg } : {}),
    ...(subs.length ? { subs: subs.map((x) => ({ data: x.text, mime: subMime(x.ext), label: x.label, lang: x.lang })) } : {}),
  });
}

/**
 * Tambahkan subtitel ke video yang sedang diputar di pemutar bawaan dan langsung tampilkan.
 * Hasil true kalau berhasil (false kalau pemutar sudah ditutup / sedang memutar video lain).
 */
export async function addNativeSub(id, s) {
  if (!NP) return false;
  try {
    const r = await NP.addSub({ id, data: s.text, mime: subMime(s.ext), label: s.label, lang: s.lang });
    return !!r?.added;
  } catch { return false; }
}
