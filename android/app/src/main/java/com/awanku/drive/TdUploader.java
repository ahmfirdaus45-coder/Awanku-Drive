package com.awanku.drive;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.system.Os;
import android.util.Base64;
import android.util.Log;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.drinkless.tdlib.TdApi;

/**
 * Upload native lewat TDLib: file dari HP dikirim ke channel Drive sebagai dokumen, dengan keterangan
 * (#awkdrive) yang sama persis dengan upload lewat aplikasi web, jadi daftar Drive di semua perangkat sama.
 *
 * File dibaca langsung dari lokasi aslinya kalau bisa. Kalau tidak (file dari penyedia lain, mis. Google
 * Drive/Downloads), isinya disalin bertahap ke folder sementara TDLib sambil diunggah (TDLib mulai mengirim
 * bagian yang sudah tersalin tanpa menunggu salinan selesai).
 */
final class TdUploader implements Td.Generator {

    private static final String TAG = "AwkTdUp";
    private static final String CONV = "awk-copy";

    interface Progress {
        void on(long done, long total);
    }

    private final Context app;
    private final Td td;
    /** uri sumber per kode salinan (original_path file buatan). */
    private final ConcurrentHashMap<String, Uri> sources = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, Thread> copying = new ConcurrentHashMap<>();
    /** Upload yang sedang berjalan: jid -> id pesan sementara. */
    private final ConcurrentHashMap<String, Long> running = new ConcurrentHashMap<>();
    private final java.util.Set<String> cancelled = ConcurrentHashMap.newKeySet();

    TdUploader(Context app, Td td) {
        this.app = app.getApplicationContext();
        this.td = td;
        td.generator = this;
    }

    /** Nama aman untuk sistem file. */
    private static String safe(String n) {
        String s = n == null ? "" : n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (s.isEmpty() || s.startsWith(".")) s = "file" + s;
        return s.length() > 180 ? s.substring(s.length() - 180) : s;
    }

    /** Lokasi asli file di HP kalau bisa dibaca langsung (mis. foto/video di galeri), atau null. */
    @Nullable
    private String directPath(Uri uri) {
        if ("file".equals(uri.getScheme())) {
            File f = new File(uri.getPath());
            return f.isFile() && f.canRead() ? f.getAbsolutePath() : null;
        }
        try (ParcelFileDescriptor pfd = app.getContentResolver().openFileDescriptor(uri, "r")) {
            if (pfd == null) return null;
            String real = Os.readlink("/proc/self/fd/" + pfd.getFd());
            if (real == null || !real.startsWith("/")) return null;
            File f = new File(real);
            if (f.isFile() && f.canRead() && f.length() == pfd.getStatSize()) return real;
        } catch (Exception e) {
            Log.i(TAG, "tidak bisa dibaca langsung: " + e.getMessage());
        }
        return null;
    }

    /**
     * Kirim satu file. Hasil: id pesan server. Batal lewat cancel(jid) (IOException "CANCELLED").
     */
    long upload(String jid, Uri uri, String name, long size, long channelId, String caption,
                @Nullable String thumbB64, int thumbW, int thumbH, Progress prog) throws IOException {
        if (!td.ready()) throw new IOException("Mesin Telegram belum siap");
        td.ensureChat(channelId);
        File work = new File(app.getCacheDir(), "td-up/" + jid);
        //noinspection ResultOfMethodCallIgnored
        work.mkdirs();
        long tmpId = 0;
        try {
            TdApi.InputFile input;
            String direct = directPath(uri);
            if (direct != null) {
                TdApi.InputFileLocal l = new TdApi.InputFileLocal();
                l.path = direct;
                input = l;
            } else {
                String key = jid + "/" + safe(name);
                sources.put(key, uri);
                TdApi.InputFileGenerated g = new TdApi.InputFileGenerated();
                g.originalPath = key;
                g.conversion = CONV;
                g.expectedSize = size;
                input = g;
            }
            TdApi.InputDocument doc = new TdApi.InputDocument();
            doc.document = input;
            doc.disableContentTypeDetection = true;
            if (thumbB64 != null && !thumbB64.isEmpty()) {
                try {
                    File tf = new File(work, "thumb.jpg");
                    try (FileOutputStream o = new FileOutputStream(tf)) {
                        o.write(Base64.decode(thumbB64, Base64.DEFAULT));
                    }
                    TdApi.InputFileLocal tl = new TdApi.InputFileLocal();
                    tl.path = tf.getAbsolutePath();
                    TdApi.InputThumbnail th = new TdApi.InputThumbnail();
                    th.thumbnail = tl;
                    // Ukuran asli foto/video (bukan ukuran gambar kecil): biarkan Telegram membacanya sendiri
                    th.width = thumbW > 0 && thumbW <= 320 ? thumbW : 0;
                    th.height = thumbH > 0 && thumbH <= 320 ? thumbH : 0;
                    doc.thumbnail = th;
                } catch (Exception e) {
                    doc.thumbnail = null;
                }
            }
            TdApi.InputMessageDocument content = new TdApi.InputMessageDocument();
            content.document = doc;
            TdApi.FormattedText ft = new TdApi.FormattedText();
            ft.text = caption;
            ft.entities = new TdApi.TextEntity[0];
            content.caption = ft;
            TdApi.SendMessage sm = new TdApi.SendMessage();
            sm.chatId = Td.chatIdOf(channelId);
            TdApi.MessageSendOptions opt = new TdApi.MessageSendOptions();
            opt.disableNotification = true;
            opt.fromBackground = true;
            sm.options = opt;
            sm.inputMessageContent = content;
            if (cancelled.contains(jid)) throw new IOException("CANCELLED");
            TdApi.Message tmp = (TdApi.Message) td.call(sm, 60_000);
            tmpId = tmp.id;
            running.put(jid, tmpId);
            TdApi.File file = Td.fileOf(tmp.content);
            int fileId = file != null ? file.id : 0;

            CountDownLatch latch = new CountDownLatch(1);
            AtomicReference<TdApi.Object> res = new AtomicReference<>();
            td.onSent(tmpId, r -> {
                res.set(r);
                latch.countDown();
            });
            long lastEmit = 0;
            while (true) {
                if (latch.await(300, TimeUnit.MILLISECONDS)) break;
                if (cancelled.contains(jid)) {
                    deleteTmp(channelId, tmpId);
                    throw new IOException("CANCELLED");
                }
                long now = System.currentTimeMillis();
                if (fileId != 0 && now - lastEmit > 400) {
                    lastEmit = now;
                    TdApi.File f = td.files.get(fileId);
                    if (f != null && f.remote != null) prog.on(Math.min(size, f.remote.uploadedSize), size);
                }
            }
            TdApi.Object r = res.get();
            if (r instanceof TdApi.Error) throw new IOException(((TdApi.Error) r).message);
            TdApi.Message m = (TdApi.Message) r;
            prog.on(size, size);
            // File sementara TDLib (salinan) tidak perlu disimpan
            TdApi.File done = Td.fileOf(m.content);
            if (done != null && direct == null) {
                TdApi.DeleteFile del = new TdApi.DeleteFile();
                del.fileId = done.id;
                td.send(del, null);
            }
            return m.id >> 20;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            if (tmpId != 0) deleteTmp(channelId, tmpId);
            throw new IOException("CANCELLED");
        } finally {
            if (tmpId != 0) td.forgetSent(tmpId);
            running.remove(jid);
            cancelled.remove(jid);
            sources.remove(jid + "/" + safe(name));
            File[] fs = work.listFiles();
            if (fs != null) for (File f : fs) //noinspection ResultOfMethodCallIgnored
                f.delete();
            //noinspection ResultOfMethodCallIgnored
            work.delete();
        }
    }

    private void deleteTmp(long channelId, long tmpId) {
        TdApi.DeleteMessages d = new TdApi.DeleteMessages();
        d.chatId = Td.chatIdOf(channelId);
        d.messageIds = new long[] { tmpId };
        d.revoke = true;
        td.send(d, null);
    }

    void cancel(String jid) {
        cancelled.add(jid);
    }

    // ---------- salinan bertahap untuk file buatan ----------

    @Override
    public void start(long gid, String originalPath, String destinationPath, String conversion) {
        Uri src = CONV.equals(conversion) ? sources.get(originalPath) : null;
        if (src == null) {
            td.failGeneration(gid, "Sumber file tidak tersedia");
            return;
        }
        Thread t = new Thread(() -> copy(gid, src, destinationPath), "awk-td-copy");
        copying.put(gid, t);
        t.start();
    }

    @Override
    public void stop(long gid) {
        Thread t = copying.remove(gid);
        if (t != null) t.interrupt();
    }

    private void copy(long gid, Uri src, String dest) {
        ContentResolver cr = app.getContentResolver();
        long done = 0;
        long lastReport = 0;
        try (InputStream in = cr.openInputStream(src); FileOutputStream out = new FileOutputStream(dest)) {
            if (in == null) throw new IOException("File sumber tidak bisa dibuka");
            byte[] buf = new byte[1 << 20];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("Dibatalkan");
                out.write(buf, 0, n);
                done += n;
                if (done - lastReport >= (4 << 20)) {
                    lastReport = done;
                    out.flush();
                    TdApi.SetFileGenerationProgress p = new TdApi.SetFileGenerationProgress();
                    p.generationId = gid;
                    p.expectedSize = 0;
                    p.localPrefixSize = done;
                    td.send(p, null);
                }
            }
            out.getFD().sync();
            TdApi.FinishFileGeneration f = new TdApi.FinishFileGeneration();
            f.generationId = gid;
            f.error = null;
            td.send(f, null);
        } catch (Exception e) {
            td.failGeneration(gid, e.getMessage() == null ? "Gagal membaca file" : e.getMessage());
        } finally {
            copying.remove(gid);
        }
    }
}
