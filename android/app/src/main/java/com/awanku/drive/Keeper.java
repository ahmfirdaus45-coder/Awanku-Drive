package com.awanku.drive;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import java.util.ArrayList;
import java.util.List;

/**
 * Menyimpan halaman aplikasi (Bridge + WebView) yang activity-nya sudah ditutup, misalnya diusap
 * dari daftar aplikasi terbaru, selama halaman itu masih punya upload/unduhan yang berjalan.
 * Halaman itu terus bekerja tanpa layar; begitu transfernya selesai ia memanggil Background.stop
 * dan dilepas di sini.
 */
final class Keeper {

    private static final List<Bridge> kept = new ArrayList<>();
    private static final Handler main = new Handler(Looper.getMainLooper());

    private Keeper() {}

    static synchronized void keep(Bridge b) {
        WebView wv = b.getWebView();
        if (wv != null && wv.getParent() instanceof ViewGroup) {
            ((ViewGroup) wv.getParent()).removeView(wv);
        }
        if (!kept.contains(b)) kept.add(b);
        Log.i("AwankuDrive", "Halaman disimpan agar transfer tetap jalan (" + kept.size() + ")");
    }

    static synchronized boolean isKept(Bridge b) {
        return b != null && kept.contains(b);
    }

    static synchronized int count() {
        return kept.size();
    }

    /** Lepas dan hancurkan halaman yang disimpan (dijalankan di thread utama). */
    static void release(Bridge b, long delayMs) {
        main.postDelayed(() -> {
            synchronized (Keeper.class) {
                if (!kept.remove(b)) return;
            }
            try {
                b.onDestroy();
            } catch (Exception e) {
                Log.w("AwankuDrive", "Gagal melepas halaman latar", e);
            }
        }, delayMs);
    }
}
