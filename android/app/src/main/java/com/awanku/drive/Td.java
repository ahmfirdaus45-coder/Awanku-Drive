package com.awanku.drive;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.drinkless.tdlib.Client;
import org.drinkless.tdlib.TdApi;

/**
 * Mesin Telegram native: satu klien TDLib (library resmi Telegram) untuk seluruh aplikasi.
 *
 * TDLib jalan di thread-nya sendiri di luar WebView, jadi unduh/streaming file tidak lagi lewat kode web
 * dan jembatan base64. Login TDLib terpisah dari login aplikasi web (tampil di Telegram > Perangkat sebagai
 * "Awanku Drive (Android)"); dibuat sekali, lalu disimpan di penyimpanan privat aplikasi.
 *
 * api_id/api_hash sama dengan yang dipakai aplikasi web (dikirim dari sana saat pertama kali), disimpan di
 * SharedPreferences supaya mesin bisa langsung hidup saat aplikasi dibuka berikutnya.
 */
final class Td {

    private static final String TAG = "AwkTd";
    private static final String PREFS = "awk_td";

    interface Listener {
        void onState(TdApi.AuthorizationState s);
    }

    private static volatile Td inst;

    static Td get(Context c) {
        Td t = inst;
        if (t == null) {
            synchronized (Td.class) {
                t = inst;
                if (t == null) inst = t = new Td(c.getApplicationContext());
            }
        }
        return t;
    }

    /** Mesin yang sudah pernah dibuat (tanpa membuat baru). */
    @Nullable
    static Td peek() {
        return inst;
    }

    /** Dipanggil saat aplikasi dibuka: hidupkan mesin kalau api_id sudah pernah disimpan. */
    static void boot(Context c) {
        try {
            SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            int id = p.getInt("api_id", 0);
            String hash = p.getString("api_hash", "");
            if (id > 0 && hash != null && !hash.isEmpty()) get(c).start(id, hash);
        } catch (Throwable t) {
            Log.w(TAG, "boot", t);
        }
    }

    private final Context app;
    private volatile Client client;
    private volatile TdApi.AuthorizationState state;
    private volatile String error;
    private int apiId;
    private String apiHash;
    private volatile boolean storageOptimized;
    private final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<>();
    /** Kabar terbaru tiap file (updateFile); dipakai sumber data video untuk menunggu potongan berikutnya. */
    final ConcurrentHashMap<Integer, TdApi.File> files = new ConcurrentHashMap<>();
    final Object fileLock = new Object();

    private Td(Context app) {
        this.app = app;
    }

    static {
        try {
            TdApi.SetLogVerbosityLevel v = new TdApi.SetLogVerbosityLevel();
            v.newVerbosityLevel = 1;
            Client.execute(v);
        } catch (Throwable ignored) {
        }
    }

    synchronized void start(int id, String hash) {
        if (id <= 0 || hash == null || hash.isEmpty()) return;
        boolean changed = id != apiId || !hash.equals(apiHash);
        apiId = id;
        apiHash = hash;
        if (changed) {
            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt("api_id", id).putString("api_hash", hash).apply();
        }
        if (client == null) {
            error = null;
            client = newClient();
            if (needParams) sendParams();
        }
    }

    private Client newClient() {
        return Client.create(this::onUpdate, e -> Log.w(TAG, "update", e), e -> Log.w(TAG, "default", e));
    }

    /** Kabar "minta parameter" bisa datang sebelum Client.create selesai; dikirim begitu klien siap. */
    private volatile boolean needParams;

    private synchronized void sendParams() {
        Client c = client;
        if (c == null) {
            needParams = true;
            return;
        }
        needParams = false;
        TdApi.SetTdlibParameters p = new TdApi.SetTdlibParameters();
        p.useTestDc = false;
        p.databaseDirectory = new File(app.getFilesDir(), "tdlib").getAbsolutePath();
        // Potongan video/file yang sudah diunduh: di cache, jadi Android boleh membersihkannya saat penyimpanan penuh
        p.filesDirectory = new File(app.getCacheDir(), "tdlib-files").getAbsolutePath();
        p.databaseEncryptionKey = new byte[0];
        p.useFileDatabase = true;
        p.useChatInfoDatabase = true;
        p.useMessageDatabase = false;
        p.useSecretChats = false;
        p.apiId = apiId;
        p.apiHash = apiHash;
        p.systemLanguageCode = "id";
        p.deviceModel = "Awanku Drive (Android)";
        p.systemVersion = "Android " + Build.VERSION.RELEASE;
        p.applicationVersion = appVersion();
        c.send(p, r -> {
            if (r instanceof TdApi.Error) error = ((TdApi.Error) r).message;
        });
    }

    private String appVersion() {
        try {
            String v = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
            return v != null ? v : "1.0";
        } catch (Exception e) {
            return "1.0";
        }
    }

    boolean started() {
        return client != null;
    }

    boolean ready() {
        return state instanceof TdApi.AuthorizationStateReady;
    }

    @Nullable
    TdApi.AuthorizationState state() {
        return state;
    }

    @Nullable
    String error() {
        return error;
    }

    void addListener(Listener l) {
        listeners.addIfAbsent(l);
    }

    void removeListener(Listener l) {
        listeners.remove(l);
    }

    // ---------- kabar dari TDLib (thread TDLib: jangan memanggil call() di sini) ----------

    private void onUpdate(TdApi.Object o) {
        switch (o.getConstructor()) {
            case TdApi.UpdateAuthorizationState.CONSTRUCTOR:
                onAuth(((TdApi.UpdateAuthorizationState) o).authorizationState);
                break;
            case TdApi.UpdateFile.CONSTRUCTOR: {
                TdApi.File f = ((TdApi.UpdateFile) o).file;
                files.put(f.id, f);
                synchronized (fileLock) {
                    fileLock.notifyAll();
                }
                break;
            }
            case TdApi.UpdateMessageSendSucceeded.CONSTRUCTOR: {
                TdApi.UpdateMessageSendSucceeded u = (TdApi.UpdateMessageSendSucceeded) o;
                sent(u.oldMessageId, u.message);
                break;
            }
            case TdApi.UpdateMessageSendFailed.CONSTRUCTOR: {
                TdApi.UpdateMessageSendFailed u = (TdApi.UpdateMessageSendFailed) o;
                sent(u.oldMessageId, u.error);
                break;
            }
            case TdApi.UpdateFileGenerationStart.CONSTRUCTOR: {
                Generator g = generator;
                TdApi.UpdateFileGenerationStart u = (TdApi.UpdateFileGenerationStart) o;
                if (g != null) g.start(u.generationId, u.originalPath, u.destinationPath, u.conversion);
                else failGeneration(u.generationId, "Tidak ada pembuat file");
                break;
            }
            case TdApi.UpdateFileGenerationStop.CONSTRUCTOR: {
                Generator g = generator;
                if (g != null) g.stop(((TdApi.UpdateFileGenerationStop) o).generationId);
                break;
            }
            default:
                break;
        }
    }

    // ---------- hasil kiriman pesan (upload) ----------

    interface SendResult {
        /** message (berhasil) atau error (gagal). */
        void done(TdApi.Object r);
    }

    private final ConcurrentHashMap<Long, SendResult> sendWaiters = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, TdApi.Object> sendEarly = new ConcurrentHashMap<>();

    private void sent(long oldId, TdApi.Object r) {
        SendResult w = sendWaiters.remove(oldId);
        if (w != null) w.done(r);
        else sendEarly.put(oldId, r);
    }

    /** Tunggu hasil kiriman pesan sementara `tmpId` (bisa saja sudah datang lebih dulu). */
    void onSent(long tmpId, SendResult w) {
        TdApi.Object early = sendEarly.remove(tmpId);
        if (early != null) {
            w.done(early);
            return;
        }
        sendWaiters.put(tmpId, w);
        early = sendEarly.remove(tmpId);
        if (early != null && sendWaiters.remove(tmpId) != null) w.done(early);
    }

    void forgetSent(long tmpId) {
        sendWaiters.remove(tmpId);
        sendEarly.remove(tmpId);
    }

    // ---------- file buatan aplikasi (upload dari content://) ----------

    interface Generator {
        void start(long generationId, String originalPath, String destinationPath, String conversion);

        void stop(long generationId);
    }

    volatile Generator generator;

    void failGeneration(long generationId, String msg) {
        TdApi.FinishFileGeneration f = new TdApi.FinishFileGeneration();
        f.generationId = generationId;
        TdApi.Error e = new TdApi.Error();
        e.code = 400;
        e.message = msg;
        f.error = e;
        send(f, null);
    }

    private void onAuth(TdApi.AuthorizationState s) {
        state = s;
        if (s instanceof TdApi.AuthorizationStateWaitTdlibParameters) {
            sendParams();
        } else if (s instanceof TdApi.AuthorizationStateReady) {
            error = null;
            if (!storageOptimized) {
                storageOptimized = true;
                trimCache(60);
            }
        } else if (s instanceof TdApi.AuthorizationStateClosed) {
            // Sesudah keluar, klien lama tidak bisa dipakai lagi: siapkan klien baru untuk login berikutnya
            synchronized (this) {
                client = null;
                files.clear();
                storageOptimized = false;
                if (apiId > 0) client = newClient();
                if (needParams) sendParams();
            }
        }
        for (Listener l : listeners) {
            try {
                l.onState(s);
            } catch (Throwable t) {
                Log.w(TAG, "listener", t);
            }
        }
    }

    // ---------- permintaan ----------

    void send(TdApi.Function f, @Nullable Client.ResultHandler h) {
        Client c = client;
        if (c == null) {
            if (h != null) {
                TdApi.Error e = new TdApi.Error();
                e.code = 500;
                e.message = "Mesin Telegram belum jalan";
                h.onResult(e);
            }
            return;
        }
        c.send(f, h == null ? r -> {} : h);
    }

    /** Kirim dan tunggu jawabannya. Galat TDLib jadi IOException dengan pesan dari Telegram. */
    TdApi.Object call(TdApi.Function f, long timeoutMs) throws IOException {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<TdApi.Object> out = new AtomicReference<>();
        send(f, r -> {
            out.set(r);
            latch.countDown();
        });
        try {
            if (!latch.await(timeoutMs, TimeUnit.MILLISECONDS)) throw new IOException("Waktu habis menunggu Telegram");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("Dibatalkan");
        }
        TdApi.Object r = out.get();
        if (r instanceof TdApi.Error) {
            TdApi.Error e = (TdApi.Error) r;
            throw new TdError(e.code, e.message);
        }
        return r;
    }

    static final class TdError extends IOException {
        final int code;

        TdError(int code, String msg) {
            super(msg);
            this.code = code;
        }
    }

    /** Id chat TDLib untuk channel (id channel dari Telegram/gramjs). */
    static long chatIdOf(long channelId) {
        return -1000000000000L - channelId;
    }

    /** Id pesan TDLib dari id pesan server (TDLib menggeser 20 bit). */
    static long msgIdOf(long serverId) {
        return serverId << 20;
    }

    private final ConcurrentHashMap<Long, Boolean> knownChats = new ConcurrentHashMap<>();

    /**
     * Pastikan TDLib mengenal channel Drive. Sesudah login baru, basis data TDLib masih kosong, jadi daftar
     * chat dimuat sampai channel itu ketemu (dari daftar utama lalu arsip).
     */
    void ensureChat(long channelId) throws IOException {
        long chatId = chatIdOf(channelId);
        if (knownChats.containsKey(chatId)) return;
        if (tryChat(chatId)) return;
        try {
            TdApi.CreateSupergroupChat c = new TdApi.CreateSupergroupChat();
            c.supergroupId = channelId;
            c.force = false;
            call(c, 15_000);
            if (tryChat(chatId)) return;
        } catch (IOException ignored) {
        }
        TdApi.ChatList[] lists = { new TdApi.ChatListMain(), new TdApi.ChatListArchive() };
        for (TdApi.ChatList list : lists) {
            for (int i = 0; i < 60; i++) {
                TdApi.LoadChats lc = new TdApi.LoadChats();
                lc.chatList = list;
                lc.limit = 100;
                try {
                    call(lc, 30_000);
                } catch (TdError e) {
                    if (e.code == 404) break; // semua chat di daftar ini sudah dimuat
                    throw e;
                }
                if (tryChat(chatId)) return;
            }
            if (tryChat(chatId)) return;
        }
        throw new IOException("Channel Awanku Drive tidak ditemukan di akun ini");
    }

    private boolean tryChat(long chatId) {
        try {
            TdApi.GetChat g = new TdApi.GetChat();
            g.chatId = chatId;
            call(g, 15_000);
            knownChats.put(chatId, true);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** File (dokumen/video/audio/foto) di sebuah pesan, atau null kalau pesannya tidak berisi file. */
    @Nullable
    static TdApi.File fileOf(TdApi.MessageContent c) {
        if (c instanceof TdApi.MessageDocument) return ((TdApi.MessageDocument) c).document.document;
        if (c instanceof TdApi.MessageVideo) return ((TdApi.MessageVideo) c).video.video;
        if (c instanceof TdApi.MessageAudio) return ((TdApi.MessageAudio) c).audio.audio;
        if (c instanceof TdApi.MessageAnimation) return ((TdApi.MessageAnimation) c).animation.animation;
        if (c instanceof TdApi.MessageVoiceNote) return ((TdApi.MessageVoiceNote) c).voiceNote.voice;
        if (c instanceof TdApi.MessageVideoNote) return ((TdApi.MessageVideoNote) c).videoNote.video;
        if (c instanceof TdApi.MessagePhoto) {
            TdApi.PhotoSize[] s = ((TdApi.MessagePhoto) c).photo.sizes;
            return s.length > 0 ? s[s.length - 1].photo : null;
        }
        return null;
    }

    private final ConcurrentHashMap<String, TdApi.File> msgFiles = new ConcurrentHashMap<>();

    /** File di pesan channel Drive (id pesan server). Hasil disimpan sementara supaya tidak bolak-balik. */
    TdApi.File messageFile(long channelId, long serverMsgId) throws IOException {
        String key = channelId + ":" + serverMsgId;
        TdApi.File f = msgFiles.get(key);
        if (f != null) return f;
        ensureChat(channelId);
        TdApi.GetMessage g = new TdApi.GetMessage();
        g.chatId = chatIdOf(channelId);
        g.messageId = msgIdOf(serverMsgId);
        TdApi.Message m = (TdApi.Message) call(g, 30_000);
        f = fileOf(m.content);
        if (f == null) throw new IOException("Pesan ini tidak berisi file");
        msgFiles.put(key, f);
        files.put(f.id, f);
        return f;
    }

    private volatile long trimAt;

    /** Sesudah pemutar ditutup, paling sering tiap 15 menit. Dulu hanya saat aplikasi dinyalakan: nonton lama melewati batas. */
    void trimSoon() {
        if (android.os.SystemClock.elapsedRealtime() - trimAt > 15 * 60_000L) trimCache(3600); // file yang dipakai 1 jam terakhir (mis. sedang diunggah) tidak disentuh
    }

    /** Batasi cache potongan file TDLib (video yang pernah diputar) supaya tidak memenuhi HP. */
    void trimCache(int immunity) {
        trimAt = android.os.SystemClock.elapsedRealtime();
        TdApi.OptimizeStorage o = new TdApi.OptimizeStorage();
        o.size = 2L * 1024 * 1024 * 1024;
        o.ttl = 7 * 24 * 3600;
        o.count = -1;
        o.immunityDelay = immunity;
        o.fileTypes = new TdApi.FileType[0];
        o.chatIds = new long[0];
        o.excludeChatIds = new long[0];
        o.returnDeletedFileStatistics = false;
        o.chatLimit = 0;
        send(o, null);
    }

    void logout() {
        knownChats.clear();
        msgFiles.clear();
        send(new TdApi.LogOut(), null);
    }
}
