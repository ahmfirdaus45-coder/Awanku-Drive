package com.awanku.drive;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * WebView aplikasi. Selama ada upload/unduhan berjalan, halaman tetap dianggap terlihat walau
 * pengguna pindah ke aplikasi lain atau layar mati. Tanpa ini Chromium memperlakukan halaman
 * sebagai tersembunyi dan memperlambat pekerjaannya, sehingga upload terjeda sampai aplikasi
 * dibuka lagi. Begitu transfer selesai, keadaan sebenarnya dipakai lagi.
 */
public class KeepAliveWebView extends CapacitorWebView {

    private int actual = View.VISIBLE;
    private int reported = View.VISIBLE;

    public KeepAliveWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        actual = visibility;
        report();
    }

    /** Dipanggil saat transfer mulai/selesai (thread utama). */
    public void refreshVisibility() {
        report();
    }

    private void report() {
        int v = BackgroundPlugin.anyBusy() ? View.VISIBLE : actual;
        if (v == reported) return;
        reported = v;
        super.onWindowVisibilityChanged(v);
    }
}
