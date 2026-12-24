package com.awanku.drive;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private static long lastGone;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareInPlugin.class);
        registerPlugin(BackgroundPlugin.class);
        registerPlugin(OpenerPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(SessionVaultPlugin.class);
        registerPlugin(NativePlayerPlugin.class);
        registerPlugin(GalleryPlugin.class);
        registerPlugin(LockPlugin.class);
        registerPlugin(TdPlugin.class);
        // Mesin Telegram native (TDLib) langsung hidup kalau sudah pernah disiapkan
        Td.boot(this);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        hideStatusBar();
        // Jangan turunkan prioritas WebView saat aplikasi tidak terlihat (upload tetap jalan)
        WebView wv = getBridge().getWebView();
        if (wv != null) wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        // Memori HP penuh: Android bisa mematikan mesin tampilan. Bawaannya seluruh aplikasi ikut tertutup;
        // di sini halamannya dimuat ulang, dan upload yang tertunda dilanjutkan dari catatannya.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                long now = SystemClock.elapsedRealtime();
                boolean loop = lastGone > 0 && now - lastGone < 15_000;
                lastGone = now;
                if (loop || isFinishing() || isDestroyed()) return false; // mati berulang: jangan berputar terus
                recreate();
                return true;
            }
        });
        // Tombol/gestur kembali: tanya aplikasi web dulu (tutup dialog, pratinjau, naik folder, dst).
        // Hanya kalau web bilang tidak ada lagi yang bisa ditutup, aplikasi dipindah ke latar.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView w = getBridge() != null ? getBridge().getWebView() : null;
                if (w == null) { leave(); return; }
                w.evaluateJavascript(
                    "(function(){try{return !!((window.awkUpdBack&&window.awkUpdBack())||(window.awkBack&&window.awkBack()));}catch(e){return false;}})()",
                    (r) -> { if (!"true".equals(r)) leave(); });
            }
        });
    }

    /**
     * Aplikasi ditutup (misal diusap dari daftar aplikasi terbaru) saat masih ada upload/unduhan:
     * halaman tidak dihancurkan, tapi disimpan Keeper dan terus bekerja tanpa layar sampai
     * transfernya selesai. Layanan latar depan menjaga prosesnya tetap hidup.
     */
    @Override
    public void onDestroy() {
        if (bridge != null && isFinishing() && !isChangingConfigurations() && BackgroundPlugin.isBusy(bridge)) {
            Keeper.keep(bridge);
            bridge = null; // BridgeActivity.onDestroy tidak menghancurkan halaman kalau bridge null
        }
        super.onDestroy();
    }

    /**
     * Kabari halaman saat aplikasi ditinggal/dibuka lagi. Selama transfer berjalan WebView sengaja
     * selalu "terlihat" (KeepAliveWebView), jadi visibilitychange di web tidak bisa dipakai untuk kunci app.
     */
    @Override
    public void onPause() {
        super.onPause();
        appState("pause");
    }

    @Override
    public void onResume() {
        super.onResume();
        appState("resume");
    }

    private void appState(String s) {
        WebView w = getBridge() != null ? getBridge().getWebView() : null;
        if (w != null) w.evaluateJavascript("window.awkAppState&&window.awkAppState('" + s + "')", null);
    }

    /** Ke latar, bukan ditutup paksa: upload/unduhan yang masih jalan tidak ikut mati. */
    private void leave() {
        if (!moveTaskToBack(true)) finish();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideStatusBar();
    }

    /** Layar penuh: status bar disembunyikan, muncul sebentar kalau diusap dari atas. */
    private void hideStatusBar() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.statusBars());
    }
}
