package com.awanku.drive;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.net.Uri;
import android.os.Environment;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.drinkless.tdlib.TdApi;

/**
 * Jembatan aplikasi web <-> mesin Telegram native (TDLib, lihat Td.java): status login dan langkah login.
 *
 * Login dibuat otomatis dengan cara "Tautkan perangkat" (QR): TDLib meminta token, aplikasi web (yang sudah
 * login) menyetujuinya, jadi tidak perlu kode OTP. Akun dengan verifikasi 2 langkah tetap diminta kata sandi.
 * Kalau cara itu gagal, login lewat nomor HP + kode juga tersedia.
 */
@CapacitorPlugin(name = "Td")
public class TdPlugin extends Plugin implements Td.Listener {

    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    /** Unduhan ke perangkat (beberapa bisa berjalan bersamaan). */
    private final ExecutorService dl = Executors.newFixedThreadPool(3);
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private Td td;
    private TdUploader up;
    private final ExecutorService ups = Executors.newFixedThreadPool(3);

    @Override
    public void load() {
        td = Td.get(getContext());
        td.addListener(this);
        up = new TdUploader(getContext(), td);
    }

    @Override
    protected void handleOnDestroy() {
        if (td != null) td.removeListener(this);
        bg.shutdown();
        dl.shutdown();
        ups.shutdown();
    }

    static String name(TdApi.AuthorizationState s) {
        if (s == null) return "none";
        if (s instanceof TdApi.AuthorizationStateReady) return "ready";
        if (s instanceof TdApi.AuthorizationStateWaitPhoneNumber) return "phone";
        if (s instanceof TdApi.AuthorizationStateWaitOtherDeviceConfirmation) return "qr";
        if (s instanceof TdApi.AuthorizationStateWaitCode) return "code";
        if (s instanceof TdApi.AuthorizationStateWaitPassword) return "password";
        if (s instanceof TdApi.AuthorizationStateWaitTdlibParameters) return "starting";
        if (s instanceof TdApi.AuthorizationStateWaitRegistration) return "register";
        if (s instanceof TdApi.AuthorizationStateWaitEmailAddress || s instanceof TdApi.AuthorizationStateWaitEmailCode) return "email";
        if (s instanceof TdApi.AuthorizationStateLoggingOut || s instanceof TdApi.AuthorizationStateClosing) return "closing";
        if (s instanceof TdApi.AuthorizationStateClosed) return "closed";
        return "other";
    }

    private JSObject info() {
        JSObject o = new JSObject();
        TdApi.AuthorizationState s = td.state();
        o.put("state", td.started() ? name(s) : "off");
        if (s instanceof TdApi.AuthorizationStateWaitOtherDeviceConfirmation) {
            o.put("link", ((TdApi.AuthorizationStateWaitOtherDeviceConfirmation) s).link);
        } else if (s instanceof TdApi.AuthorizationStateWaitPassword) {
            o.put("hint", ((TdApi.AuthorizationStateWaitPassword) s).passwordHint);
        } else if (s instanceof TdApi.AuthorizationStateWaitCode) {
            TdApi.AuthenticationCodeInfo ci = ((TdApi.AuthorizationStateWaitCode) s).codeInfo;
            if (ci != null) o.put("phone", ci.phoneNumber);
        }
        String err = td.error();
        if (err != null) o.put("error", err);
        return o;
    }

    @Override
    public void onState(TdApi.AuthorizationState s) {
        notifyListeners("state", info(), true);
    }

    /** Hidupkan mesin dengan api_id/api_hash milik aplikasi. */
    @PluginMethod
    public void init(PluginCall call) {
        int id = call.getData().optInt("apiId", 0);
        String hash = call.getString("apiHash", "");
        if (id <= 0 || hash == null || hash.isEmpty()) {
            call.reject("api_id Telegram belum diatur");
            return;
        }
        try {
            td.start(id, hash);
            call.resolve(info());
        } catch (Throwable t) {
            call.reject("Mesin Telegram native gagal dijalankan: " + t.getMessage());
        }
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(info());
    }

    private interface Step {
        void run() throws IOException;
    }

    private void step(PluginCall call, Step s) {
        bg.execute(() -> {
            try {
                s.run();
                call.resolve(info());
            } catch (IOException e) {
                JSObject d = new JSObject();
                if (e instanceof Td.TdError) d.put("code", ((Td.TdError) e).code);
                call.reject(e.getMessage(), e instanceof Td.TdError ? String.valueOf(((Td.TdError) e).code) : null, null, d);
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage()));
            }
        });
    }

    /** Mulai login "Tautkan perangkat": state berganti ke "qr" dengan link tg://login?token=... */
    @PluginMethod
    public void qr(PluginCall call) {
        step(call, () -> {
            TdApi.RequestQrCodeAuthentication r = new TdApi.RequestQrCodeAuthentication();
            r.otherUserIds = new long[0];
            td.call(r, 30_000);
        });
    }

    @PluginMethod
    public void password(PluginCall call) {
        String pw = call.getString("password", "");
        step(call, () -> {
            TdApi.CheckAuthenticationPassword r = new TdApi.CheckAuthenticationPassword();
            r.password = pw;
            td.call(r, 60_000);
        });
    }

    @PluginMethod
    public void phone(PluginCall call) {
        String ph = call.getString("phone", "");
        step(call, () -> {
            TdApi.SetAuthenticationPhoneNumber r = new TdApi.SetAuthenticationPhoneNumber();
            r.phoneNumber = ph;
            r.settings = new TdApi.PhoneNumberAuthenticationSettings();
            r.settings.authenticationTokens = new String[0];
            td.call(r, 60_000);
        });
    }

    @PluginMethod
    public void code(PluginCall call) {
        String c = call.getString("code", "");
        step(call, () -> {
            TdApi.CheckAuthenticationCode r = new TdApi.CheckAuthenticationCode();
            r.code = c;
            td.call(r, 60_000);
        });
    }

    /** Pastikan channel Drive dikenali TDLib (dimuat sekali sesudah login baru). */
    @PluginMethod
    public void chat(PluginCall call) {
        String ch = call.getString("channelId", "");
        step(call, () -> {
            long id;
            try {
                id = Long.parseLong(ch);
            } catch (NumberFormatException e) {
                throw new IOException("Id channel tidak valid");
            }
            td.ensureChat(id);
        });
    }

    // ---------- unduh ke perangkat ----------

    /**
     * Simpan file Drive ke Documents/<path> lewat TDLib: tiap bagian diunduh ke cache TDLib lalu disalin
     * (disambung) ke file tujuan, kemudian cache-nya dihapus. Progres dikirim lewat event "save".
     * Data: { jid, chan, parts: [[msgId, size], ...], path }
     */
    @PluginMethod
    public void save(PluginCall call) {
        String jid = call.getString("jid", "");
        String path = call.getString("path", "");
        long chan;
        long[] msgs;
        long[] sizes;
        try {
            chan = Long.parseLong(call.getString("chan", "0"));
            org.json.JSONArray ps = call.getArray("parts");
            msgs = new long[ps.length()];
            sizes = new long[ps.length()];
            for (int i = 0; i < ps.length(); i++) {
                org.json.JSONArray x = ps.getJSONArray(i);
                msgs[i] = x.getLong(0);
                sizes[i] = x.getLong(1);
            }
        } catch (Exception e) {
            call.reject("Data file tidak lengkap");
            return;
        }
        if (path.isEmpty() || path.contains("..") || msgs.length == 0) {
            call.reject("Data file tidak lengkap");
            return;
        }
        long total = 0;
        for (long z : sizes) total += z;
        final long fTotal = total;
        dl.execute(() -> {
            File out = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), path);
            boolean ok = false;
            try {
                if (!td.ready()) throw new IOException("Mesin Telegram belum siap");
                File dir = out.getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("Folder Documents tidak bisa dibuat");
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    long base = 0;
                    for (int i = 0; i < msgs.length; i++) {
                        TdApi.File f = td.messageFile(chan, msgs[i]);
                        File local = fetchWhole(jid, f, base, fTotal);
                        try (FileInputStream in = new FileInputStream(local)) {
                            FileChannel src = in.getChannel();
                            FileChannel dst = fos.getChannel();
                            long n = src.size();
                            long at = 0;
                            while (at < n) at += src.transferTo(at, n - at, dst);
                        }
                        // Sudah tersimpan di Documents: cache TDLib untuk bagian ini tidak perlu lagi
                        TdApi.DeleteFile del = new TdApi.DeleteFile();
                        del.fileId = f.id;
                        td.send(del, null);
                        base += sizes[i];
                    }
                    fos.getFD().sync();
                }
                ok = true;
                JSObject r = new JSObject();
                r.put("uri", Uri.fromFile(out).toString());
                r.put("where", "Documents/" + path);
                call.resolve(r);
            } catch (IOException e) {
                call.reject(cancelled.contains(jid) ? "CANCELLED" : e.getMessage());
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage()));
            } finally {
                cancelled.remove(jid);
                if (!ok) out.delete();
            }
        });
    }

    /** Unduh satu file utuh ke cache TDLib (menunggu sampai selesai), kirim progres. */
    private File fetchWhole(String jid, TdApi.File f, long base, long total) throws IOException {
        int id = f.id;
        long lastDone = -1;
        long lastChange = System.currentTimeMillis();
        long lastEmit = 0;
        int kicks = 0;
        long lastStart = System.currentTimeMillis();
        startDownload(id);
        while (true) {
            if (cancelled.contains(jid)) {
                TdApi.CancelDownloadFile c = new TdApi.CancelDownloadFile();
                c.fileId = id;
                c.onlyIfPending = false;
                td.send(c, null);
                throw new IOException("CANCELLED");
            }
            TdApi.File cur = td.files.get(id);
            if (cur == null) cur = f;
            if (cur.local != null && cur.local.isDownloadingCompleted && cur.local.path != null && !cur.local.path.isEmpty()) {
                File local = new File(cur.local.path);
                if (local.isFile()) return local;
            }
            long done = cur.local != null ? cur.local.downloadedSize : 0;
            long now = System.currentTimeMillis();
            if (done != lastDone) {
                lastDone = done;
                lastChange = now;
            } else if (cur.local != null && !cur.local.isDownloadingActive && now - lastStart > 5_000) {
                // Dihentikan pihak lain (mis. video yang sama diputar lalu ditutup): langsung dilanjutkan
                lastStart = now;
                startDownload(id);
            } else if (now - lastChange > 60_000) {
                // Macet: mulai ulang unduhannya beberapa kali sebelum menyerah
                if (++kicks > 3) throw new IOException("Unduhan dari Telegram macet, coba lagi");
                startDownload(id);
                lastChange = now;
            }
            if (now - lastEmit > 400) {
                lastEmit = now;
                JSObject o = new JSObject();
                o.put("jid", jid);
                o.put("done", base + done);
                o.put("total", total);
                notifyListeners("save", o);
            }
            synchronized (td.fileLock) {
                try {
                    td.fileLock.wait(300);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException("CANCELLED");
                }
            }
        }
    }

    private void startDownload(int id) {
        TdApi.DownloadFile d = new TdApi.DownloadFile();
        d.fileId = id;
        d.priority = 16;
        d.offset = 0;
        d.limit = 0;
        d.synchronous = false;
        td.send(d, r -> {
            if (r instanceof TdApi.File) {
                TdApi.File x = (TdApi.File) r;
                td.files.put(x.id, x);
                synchronized (td.fileLock) {
                    td.fileLock.notifyAll();
                }
            }
        });
    }

    @PluginMethod
    public void cancelSave(PluginCall call) {
        String jid = call.getString("jid", "");
        if (!jid.isEmpty()) cancelled.add(jid);
        call.resolve();
    }

    // ---------- upload ----------

    /**
     * Unggah file terdaftar (menu Bagikan / pemilih file, lihat ShareInPlugin) ke channel Drive.
     * Data: { jid, shareId, name, size, chan, caption, thumb (base64 jpg), tw, th }. Progres: event "up".
     * Hasil: { msgId } (id pesan server).
     */
    @PluginMethod
    public void upload(PluginCall call) {
        String jid = call.getString("jid", "");
        String shareId = call.getString("shareId", "");
        String name = call.getString("name", "file");
        String caption = call.getString("caption", "");
        String thumb = call.getString("thumb");
        int tw = call.getData().optInt("tw", 0);
        int th = call.getData().optInt("th", 0);
        long size = call.getData().optLong("size", -1);
        long chan;
        try {
            chan = Long.parseLong(call.getString("chan", "0"));
        } catch (NumberFormatException e) {
            call.reject("Id channel tidak valid");
            return;
        }
        ShareInPlugin si = ShareInPlugin.current;
        Uri uri = si != null ? si.uriOf(shareId) : null;
        if (uri == null || caption.isEmpty() || size <= 0 || chan <= 0) {
            call.reject("File sumber tidak tersedia");
            return;
        }
        ups.execute(() -> {
            try {
                long msgId = up.upload(jid, uri, name, size, chan, caption, thumb, tw, th, (done, total) -> {
                    JSObject o = new JSObject();
                    o.put("jid", jid);
                    o.put("done", done);
                    o.put("total", total);
                    notifyListeners("up", o);
                });
                call.resolve(new JSObject().put("msgId", msgId));
            } catch (IOException e) {
                call.reject(e.getMessage());
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage()));
            }
        });
    }

    @PluginMethod
    public void cancelUpload(PluginCall call) {
        String jid = call.getString("jid", "");
        if (!jid.isEmpty()) up.cancel(jid);
        call.resolve();
    }

    @PluginMethod
    public void logout(PluginCall call) {
        if (td.started()) td.logout();
        call.resolve();
    }
}
