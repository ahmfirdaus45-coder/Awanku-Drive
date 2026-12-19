package com.awanku.drive;

import android.net.Uri;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.util.ArrayDeque;

/**
 * Sumber data ExoPlayer yang mengambil isi file langsung dari Telegram lewat klien Telegram di
 * aplikasi web (Web Worker). File tidak pernah diunduh utuh: yang diminta hanya jendela 1 MB di
 * sekitar posisi putar, jadi file 4 GB+ (beberapa pesan Telegram) dan seek ke tengah/akhir tetap
 * ringan. Jendela berikutnya diminta lebih dulu (makin banyak kalau pemutaran berurutan).
 */
@OptIn(markerClass = UnstableApi.class)
final class TgDataSource extends BaseDataSource {

    static final int WIN = 1024 * 1024;
    static final int MAX_AHEAD = 4;
    private static final long TIMEOUT_MS = 25_000;
    private static final int TRIES = 2;

    private final NativePlayerPlugin bridge;
    private final String id;
    private final long size;

    @Nullable private Uri uri;
    private boolean opened;
    private long pos;   // posisi byte berikutnya yang dibaca pemutar
    private long end;   // batas (eksklusif)
    private long next;  // awal jendela berikutnya yang belum diminta
    private int depth;
    private final ArrayDeque<NativePlayerPlugin.Req> ahead = new ArrayDeque<>();
    @Nullable private byte[] cur;
    private int curOff;

    TgDataSource(NativePlayerPlugin bridge, String id, long size) {
        super(/* isNetwork= */ true);
        this.bridge = bridge;
        this.id = id;
        this.size = size;
    }

    @Override
    public long open(DataSpec spec) throws IOException {
        uri = spec.uri;
        transferInitializing(spec);
        if (spec.position > size) {
            throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
        }
        pos = spec.position;
        end = spec.length == C.LENGTH_UNSET ? size : Math.min(size, pos + spec.length);
        next = pos;
        depth = 1; // baru buka/seek: minta sedikit dulu, tambah kalau ternyata dibaca berurutan
        cur = null;
        curOff = 0;
        fill();
        opened = true;
        transferStarted(spec);
        return end - pos;
    }

    private void fill() {
        while (ahead.size() < depth && next < end) {
            int len = (int) Math.min(WIN - (next % WIN), end - next);
            ahead.add(bridge.request(id, next, len));
            next += len;
        }
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (length == 0) return 0;
        if (pos >= end) return C.RESULT_END_OF_INPUT;
        if (cur == null || curOff >= cur.length) {
            if (ahead.isEmpty()) fill();
            NativePlayerPlugin.Req r = ahead.poll();
            if (r == null) return C.RESULT_END_OF_INPUT;
            byte[] data = fetch(r);
            if (data.length != r.len) {
                // Data lebih pendek dari yang diminta: jendela yang sudah antre jadi tidak nyambung
                for (NativePlayerPlugin.Req x : ahead) bridge.drop(x);
                ahead.clear();
                next = r.start + data.length;
                if (data.length == 0) {
                    throw new DataSourceException(PlaybackException.ERROR_CODE_IO_UNSPECIFIED);
                }
            }
            cur = data;
            curOff = 0;
            if (depth < MAX_AHEAD) depth++;
            fill();
        }
        int n = (int) Math.min(Math.min(length, cur.length - curOff), end - pos);
        System.arraycopy(cur, curOff, buffer, offset, n);
        curOff += n;
        pos += n;
        bytesTransferred(n);
        return n;
    }

    /** Tunggu satu jendela; kalau gagal/kelamaan, minta ulang beberapa kali sebelum menyerah. */
    private byte[] fetch(NativePlayerPlugin.Req r) throws IOException {
        IOException last = null;
        for (int t = 0; t < TRIES; t++) {
            try {
                return bridge.await(r, TIMEOUT_MS);
            } catch (InterruptedIOException e) {
                throw e;
            } catch (IOException e) {
                last = e;
                if (t + 1 < TRIES) r = bridge.request(id, r.start, r.len);
            }
        }
        throw last;
    }

    @Nullable
    @Override
    public Uri getUri() {
        return uri;
    }

    @Override
    public void close() {
        for (NativePlayerPlugin.Req x : ahead) bridge.drop(x);
        ahead.clear();
        cur = null;
        uri = null;
        if (opened) {
            opened = false;
            transferEnded();
        }
    }
}
