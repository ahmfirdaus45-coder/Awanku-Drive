package com.awanku.drive;

import android.net.Uri;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import java.io.IOException;
import java.io.InterruptedIOException;
import org.drinkless.tdlib.TdApi;

/**
 * Sumber data ExoPlayer yang membaca file langsung lewat TDLib (native), tanpa melewati WebView.
 *
 * TDLib mengunduh file mulai dari posisi putar ke cache-nya (jendela ~96 MB ke depan, diperpanjang selama
 * video berjalan), dan pemutar membaca bagian yang sudah ada dengan readFilePart. Seek ke mana pun cukup
 * memulai unduhan dari titik itu. File yang dipecah jadi beberapa pesan (> 1,9 GB) disambung di sini.
 *
 * Kalau TDLib belum siap atau pesannya tidak bisa dibaca, sumber lama (lewat aplikasi web) dipakai.
 */
@OptIn(markerClass = UnstableApi.class)
final class TdDataSource extends BaseDataSource {

    private static final String TAG = "AwkTdData";
    /** Ukuran satu bacaan dari cache TDLib. */
    private static final int BUF = 1024 * 1024;
    /** Jendela unduhan ke depan, dan kapan diperpanjang. */
    private static final long WINDOW = 96L * 1024 * 1024;
    private static final long REFILL = 32L * 1024 * 1024;
    /** Menyerah kalau tidak ada data baru selama ini. */
    private static final long STALL_MS = 30_000;

    private static final class Part {
        final long msgId;
        final long start;
        final long size;
        int fileId;

        Part(long msgId, long start, long size) {
            this.msgId = msgId;
            this.start = start;
            this.size = size;
        }
    }

    private final Td td;
    private final long channelId;
    private final Part[] parts;
    private final long total;
    private final DataSource fallback;

    private boolean resolved;
    private boolean useFallback;
    /** Sumber lama sedang dipakai untuk bacaan yang terbuka sekarang. */
    private boolean viaFallback;
    @Nullable private Uri uri;
    private boolean opened;
    private long pos;
    private long end;
    @Nullable private byte[] buf;
    private long bufStart;
    // Unduhan yang sedang diminta ke TDLib
    private int reqFile;
    private long reqOffset = -1;
    private long reqLimit;

    TdDataSource(Td td, long channelId, long[] msgIds, long[] sizes, DataSource fallback) {
        super(/* isNetwork= */ true);
        this.td = td;
        this.channelId = channelId;
        this.fallback = fallback;
        parts = new Part[msgIds.length];
        long at = 0;
        for (int i = 0; i < msgIds.length; i++) {
            parts[i] = new Part(msgIds[i], at, sizes[i]);
            at += sizes[i];
        }
        total = at;
    }

    private void resolve() throws IOException {
        if (resolved) return;
        for (Part p : parts) {
            TdApi.File f = td.messageFile(channelId, p.msgId);
            p.fileId = f.id;
        }
        resolved = true;
    }

    @Override
    public long open(DataSpec spec) throws IOException {
        uri = spec.uri;
        if (!useFallback) {
            try {
                if (!td.ready()) throw new IOException("Mesin Telegram belum siap");
                resolve();
            } catch (InterruptedIOException e) {
                throw e;
            } catch (IOException e) {
                Log.w(TAG, "pakai sumber lama: " + e.getMessage());
                useFallback = true;
            }
        }
        viaFallback = useFallback;
        if (viaFallback) return fallback.open(spec);
        transferInitializing(spec);
        if (spec.position > total) {
            throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
        }
        pos = spec.position;
        end = spec.length == C.LENGTH_UNSET ? total : Math.min(total, pos + spec.length);
        buf = null;
        opened = true;
        transferStarted(spec);
        return end - pos;
    }

    private Part partAt(long p) {
        for (Part x : parts) if (p < x.start + x.size) return x;
        return parts[parts.length - 1];
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (viaFallback) return fallback.read(buffer, offset, length);
        if (length == 0) return 0;
        if (pos >= end) return C.RESULT_END_OF_INPUT;
        if (buf == null || pos < bufStart || pos >= bufStart + buf.length) {
            try {
                fill();
            } catch (InterruptedIOException e) {
                throw e;
            } catch (IOException e) {
                // TDLib tidak bisa memberi data di titik ini: pemutar akan membuka ulang dari posisi yang sama,
                // dan bukaan berikutnya memakai sumber lama (lewat aplikasi web)
                Log.w(TAG, "pindah ke sumber lama: " + e.getMessage());
                useFallback = true;
                throw e;
            }
        }
        int at = (int) (pos - bufStart);
        int n = (int) Math.min(Math.min(length, buf.length - at), end - pos);
        System.arraycopy(buf, at, buffer, offset, n);
        pos += n;
        bytesTransferred(n);
        return n;
    }

    /** Isi buf dengan data mulai dari pos (menunggu TDLib kalau bagian itu belum terunduh). */
    private void fill() throws IOException {
        Part p = partAt(pos);
        long local = pos - p.start;
        long want = Math.min(Math.min(BUF, p.size - local), end - pos);
        long lastProgress = System.currentTimeMillis();
        long lastPrefix = -1;
        boolean retried = false;
        while (true) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Dibatalkan");
            ensureDownload(p, local);
            long have = prefix(p.fileId, local);
            if (have >= want || (have > 0 && done(p.fileId))) {
                long n = Math.min(have, want);
                TdApi.ReadFilePart r = new TdApi.ReadFilePart();
                r.fileId = p.fileId;
                r.offset = local;
                r.count = n;
                TdApi.Data d = (TdApi.Data) td.call(r, 30_000);
                if (d.data == null || d.data.length == 0) throw new IOException("Data video kosong dari Telegram");
                buf = d.data;
                bufStart = pos;
                return;
            }
            if (have != lastPrefix) {
                lastPrefix = have;
                lastProgress = System.currentTimeMillis();
            } else if (System.currentTimeMillis() - lastProgress > STALL_MS) {
                // Unduhan macet: minta ulang sekali dari titik ini sebelum menyerah
                if (!retried) {
                    retried = true;
                    TdApi.CancelDownloadFile c = new TdApi.CancelDownloadFile();
                    c.fileId = p.fileId;
                    c.onlyIfPending = false;
                    td.send(c, null);
                    reqOffset = -1;
                    lastProgress = System.currentTimeMillis();
                    continue;
                }
                throw new IOException("Waktu habis menunggu data dari Telegram");
            }
            synchronized (td.fileLock) {
                try {
                    td.fileLock.wait(200);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new InterruptedIOException("Dibatalkan");
                }
            }
        }
    }

    private boolean done(int fileId) {
        TdApi.File f = td.files.get(fileId);
        return f != null && f.local != null && f.local.isDownloadingCompleted;
    }

    private long prefix(int fileId, long local) throws IOException {
        TdApi.File f = td.files.get(fileId);
        if (f != null && f.local != null && f.local.isDownloadingCompleted) return Math.max(0, f.size - local);
        TdApi.GetFileDownloadedPrefixSize g = new TdApi.GetFileDownloadedPrefixSize();
        g.fileId = fileId;
        g.offset = local;
        TdApi.FileDownloadedPrefixSize s = (TdApi.FileDownloadedPrefixSize) td.call(g, 15_000);
        return s.size;
    }

    /** Pastikan TDLib sedang mengunduh bagian di sekitar posisi ini (jendela ke depan). */
    private void ensureDownload(Part p, long local) {
        if (done(p.fileId)) return;
        if (reqFile == p.fileId && reqOffset >= 0 && local >= reqOffset && local + REFILL <= reqOffset + reqLimit) return;
        reqFile = p.fileId;
        reqOffset = local;
        reqLimit = WINDOW;
        TdApi.DownloadFile d = new TdApi.DownloadFile();
        d.fileId = p.fileId;
        d.priority = 32;
        d.offset = local;
        d.limit = WINDOW;
        d.synchronous = false;
        td.send(d, r -> {
            if (r instanceof TdApi.File) {
                TdApi.File f = (TdApi.File) r;
                td.files.put(f.id, f);
                synchronized (td.fileLock) {
                    td.fileLock.notifyAll();
                }
            }
        });
    }

    @Nullable
    @Override
    public Uri getUri() {
        return viaFallback ? fallback.getUri() : uri;
    }

    @Override
    public void close() throws IOException {
        if (viaFallback) {
            viaFallback = false;
            fallback.close();
            return;
        }
        buf = null;
        uri = null;
        if (reqFile != 0) {
            // Berhenti mengunduh (pemutar ditutup atau seek): unduhan baru dimulai dari posisi berikutnya
            TdApi.CancelDownloadFile c = new TdApi.CancelDownloadFile();
            c.fileId = reqFile;
            c.onlyIfPending = false;
            td.send(c, null);
            td.trimSoon();
            reqFile = 0;
            reqOffset = -1;
        }
        if (opened) {
            opened = false;
            transferEnded();
        }
    }
}
