package com.awanku.drive;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashSet;
import java.util.Set;

/**
 * Mengatur layanan latar depan TransferService dari JavaScript.
 *
 * Bisa ada lebih dari satu halaman aplikasi yang memakai layanan ini sekaligus: halaman yang
 * terlihat, dan halaman lama yang tetap bekerja di latar setelah aplikasi ditutup dari daftar
 * aplikasi terbaru (lihat Keeper). Layanan baru dihentikan kalau semua halaman sudah selesai.
 */
@CapacitorPlugin(
    name = "Background",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class BackgroundPlugin extends Plugin {

    private static final Set<Bridge> owners = new HashSet<>();

    private boolean running = false;
    /** Kapan start terakhir diminta: layanan butuh sesaat sebelum benar-benar jadi layanan latar depan. */
    private long startedAt = 0;

    /** true kalau halaman ini sedang punya upload/unduhan berjalan. */
    static synchronized boolean isBusy(Bridge b) {
        return b != null && owners.contains(b);
    }

    private static synchronized void own(Bridge b, boolean on) {
        if (on) owners.add(b);
        else owners.remove(b);
    }

    private static synchronized boolean anyOwner() {
        return !owners.isEmpty();
    }

    /** true kalau ada halaman mana pun yang sedang upload/unduh. */
    static boolean anyBusy() {
        return anyOwner();
    }

    /** Beri tahu WebView supaya tetap dianggap terlihat (atau kembali normal). */
    private void refreshWebView() {
        Bridge b = getBridge();
        if (b == null || !(b.getWebView() instanceof KeepAliveWebView)) return;
        KeepAliveWebView wv = (KeepAliveWebView) b.getWebView();
        wv.post(wv::refreshVisibility);
    }

    /** Dipanggil saat layanan dihentikan sistem: tidak ada lagi yang dianggap berjalan. */
    static synchronized void clearOwners() {
        owners.clear();
    }

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, TransferService.class);
        i.putExtra(TransferService.EXTRA_TITLE, call.getString("title", "Awanku Drive"));
        i.putExtra(TransferService.EXTRA_TEXT, call.getString("text", "Memproses file…"));
        i.putExtra(TransferService.EXTRA_PROGRESS, call.getInt("progress", -1));
        try {
            ContextCompat.startForegroundService(ctx, i);
            running = true;
            startedAt = System.currentTimeMillis();
            own(getBridge(), true);
            refreshWebView();
            call.resolve();
        } catch (Exception e) {
            call.reject("Tidak bisa menjalankan layanan latar: " + e.getMessage());
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        JSObject r = new JSObject();
        if (!running) {
            r.put("fg", false);
            call.resolve(r);
            return;
        }
        if (!TransferService.foreground) {
            // Layanan sudah berhenti (gagal mulai atau batas waktu Android): jangan pasang notifikasi
            // "sedang mengunggah" tanpa pemilik yang tidak bisa hilang. JS akan memulai ulang layanan.
            boolean pending = System.currentTimeMillis() - startedAt < 5000;
            if (!pending) running = false;
            r.put("fg", pending);
            call.resolve(r);
            return;
        }
        r.put("fg", true);
        Context ctx = getContext();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(
            TransferService.NOTIF_ID,
            TransferService.build(ctx, call.getString("title", "Awanku Drive"), call.getString("text", ""), call.getInt("progress", -1))
        );
        call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        running = false;
        Bridge b = getBridge();
        own(b, false);
        if (!anyOwner()) {
            getContext().stopService(new Intent(getContext(), TransferService.class));
            // Notifikasi progres tidak boleh tertinggal setelah semua transfer selesai
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(TransferService.NOTIF_ID);
        }
        refreshWebView();
        call.resolve();
        // Halaman tanpa layar yang transfernya sudah selesai: lepaskan supaya tidak memakan memori
        if (Keeper.isKept(b)) Keeper.release(b, 3000);
    }

    /** Jumlah halaman yang masih bekerja di latar setelah aplikasi ditutup. */
    @PluginMethod
    public void kept(PluginCall call) {
        JSObject r = new JSObject();
        r.put("count", Keeper.count());
        call.resolve(r);
    }

    /**
     * Minta Android tidak membatasi baterai aplikasi ini (dialog sistem, pengguna yang memilih).
     * Tanpa ini banyak HP mematikan aplikasi di latar walau sedang upload.
     */
    @PluginMethod
    public void askBattery(PluginCall call) {
        JSObject r = new JSObject();
        Context ctx = getContext();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm == null || pm.isIgnoringBatteryOptimizations(ctx.getPackageName()) || Keeper.isKept(getBridge())) {
            r.put("asked", false);
            call.resolve(r);
            return;
        }
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName()));
            getActivity().startActivity(i);
            r.put("asked", true);
        } catch (Exception e) {
            r.put("asked", false);
        }
        call.resolve(r);
    }

    /** Keadaan layanan latar: fg = notifikasi latar aktif, battery = baterai tidak dibatasi. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        Context ctx = getContext();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        r.put("fg", TransferService.foreground);
        r.put("battery", pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName()));
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        r.put("notif", nm == null || nm.areNotificationsEnabled());
        call.resolve(r);
    }

    /** Buka halaman pengaturan Android untuk aplikasi ini: what = "notif" (notifikasi) atau "app" (info aplikasi). */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Context ctx = getContext();
        String what = call.getString("what", "app");
        Intent i;
        if ("notif".equals(what)) {
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
        }
        try {
            getActivity().startActivity(i);
        } catch (Exception e) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName())));
            } catch (Exception ignored) {
                call.reject("Pengaturan tidak bisa dibuka");
                return;
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        if (Keeper.isKept(getBridge())) {
            // Tidak ada layar untuk menampilkan permintaan izin
            call.resolve();
            return;
        }
        requestPermissionForAlias("notifications", call, "notifCallback");
    }

    @PermissionCallback
    private void notifCallback(PluginCall call) {
        call.resolve();
    }
}
