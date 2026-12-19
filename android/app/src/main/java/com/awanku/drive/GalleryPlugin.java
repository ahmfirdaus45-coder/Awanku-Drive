package com.awanku.drive;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Cadangan galeri otomatis (seperti Google Photos): membaca daftar foto & video di HP lewat
 * MediaStore, memberi tahu halaman aplikasi saat ada foto/video baru (GalleryJob), dan melaporkan
 * apakah koneksi sekarang Wi-Fi (tidak dihitung kuota).
 *
 * Unggahnya sendiri tetap dilakukan halaman aplikasi (antrean upload yang sama), karena koneksi
 * Telegram ada di sana. File dibuka lewat ShareIn.reopen memakai alamat content:// dari sini.
 */
@CapacitorPlugin(
    name = "Gallery",
    permissions = {
        @Permission(alias = "media", strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class GalleryPlugin extends Plugin {

    static final String PREFS = "awk_gallery";
    private static final Set<GalleryPlugin> live = Collections.newSetFromMap(new WeakHashMap<>());

    private ConnectivityManager.NetworkCallback netCb;

    static boolean enabled(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("on", false);
    }

    /** Beri tahu semua halaman aplikasi yang masih hidup. false kalau tidak ada. */
    static boolean ping() {
        List<GalleryPlugin> list;
        synchronized (live) {
            list = new ArrayList<>(live);
        }
        boolean any = false;
        for (GalleryPlugin p : list) {
            try {
                if (p.getBridge() == null || p.getBridge().getWebView() == null) continue;
                p.notifyListeners("changed", new JSObject());
                any = true;
            } catch (Exception ignored) {}
        }
        return any;
    }

    @Override
    public void load() {
        synchronized (live) {
            live.add(this);
        }
        if (enabled(getContext())) GalleryJob.schedule(getContext());
        GalleryJob.clearReminder(getContext());
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            netCb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    notifyListeners("net", net());
                }

                @Override
                public void onLost(Network network) {
                    notifyListeners("net", net());
                }
            };
            if (cm != null) cm.registerDefaultNetworkCallback(netCb);
        } catch (Exception ignored) {
            netCb = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (live) {
            live.remove(this);
        }
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && netCb != null) cm.unregisterNetworkCallback(netCb);
        } catch (Exception ignored) {}
        netCb = null;
        super.handleOnDestroy();
    }

    private boolean has(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    /** full = semua foto & video, partial = hanya yang dipilih (Android 14), none = belum diizinkan. */
    private String access() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (has(Manifest.permission.READ_MEDIA_IMAGES) || has(Manifest.permission.READ_MEDIA_VIDEO)) return "full";
            if (Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) return "partial";
            return "none";
        }
        return has(Manifest.permission.READ_EXTERNAL_STORAGE) ? "full" : "none";
    }

    private JSObject net() {
        JSObject o = new JSObject();
        boolean online = false, wifi = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            Network n = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities nc = n == null ? null : cm.getNetworkCapabilities(n);
            if (nc != null) {
                online = nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                wifi = nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
                    || nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            }
        } catch (Exception ignored) {}
        o.put("online", online);
        o.put("wifi", wifi);
        return o;
    }

    private JSObject state() {
        JSObject o = net();
        o.put("access", access());
        o.put("on", enabled(getContext()));
        return o;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    /** Minta izin baca foto & video (dialog sistem). */
    @PluginMethod
    public void request(PluginCall call) {
        if ("full".equals(access())) {
            call.resolve(state());
            return;
        }
        requestPermissionForAlias(Build.VERSION.SDK_INT >= 33 ? "media" : "storage", call, "permDone");
    }

    @PermissionCallback
    private void permDone(PluginCall call) {
        call.resolve(state());
    }

    /** Hidupkan/matikan pemantau foto baru di latar. */
    @PluginMethod
    public void setAuto(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit().putBoolean("on", on).apply();
        if (on) GalleryJob.schedule(getContext());
        else GalleryJob.cancel(getContext());
        call.resolve(state());
    }

    /** Halaman selesai memproses kabar foto baru: tugas latar boleh diakhiri. */
    @PluginMethod
    public void jobDone(PluginCall call) {
        GalleryJob.done();
        call.resolve();
    }

    private static Uri filesUri() {
        return MediaStore.Files.getContentUri("external");
    }

    private static final String MEDIA = MediaStore.Files.FileColumns.MEDIA_TYPE + " IN ("
        + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE + "," + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO + ")";

    /** Daftar album (folder galeri) beserta jumlah foto/videonya. */
    @PluginMethod
    public void albums(PluginCall call) {
        if ("none".equals(access())) {
            call.reject("Izin galeri belum diberikan");
            return;
        }
        new Thread(() -> {
            Map<String, JSObject> map = new LinkedHashMap<>();
            String[] proj = { "bucket_id", "bucket_display_name", MediaStore.MediaColumns.DATE_ADDED };
            try (Cursor c = getContext().getContentResolver().query(filesUri(), proj, MEDIA, null, MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
                while (c != null && c.moveToNext()) {
                    String id = c.isNull(0) ? "" : c.getString(0);
                    if (id == null || id.isEmpty()) continue;
                    JSObject a = map.get(id);
                    if (a == null) {
                        a = new JSObject();
                        a.put("id", id);
                        String n = c.isNull(1) ? null : c.getString(1);
                        a.put("name", n == null || n.isEmpty() ? "Galeri" : n);
                        a.put("count", 0);
                        a.put("latest", c.getLong(2));
                        map.put(id, a);
                    }
                    a.put("count", a.getInteger("count", 0) + 1);
                }
            } catch (Exception e) {
                call.reject("Gagal membaca album: " + e.getMessage());
                return;
            }
            JSArray arr = new JSArray();
            for (JSObject a : map.values()) arr.put(a);
            JSObject r = new JSObject();
            r.put("albums", arr);
            call.resolve(r);
        }).start();
    }

    /**
     * Foto & video yang ditambahkan setelah `since` (detik), dari album `buckets` (null = semua),
     * urut dari yang paling lama. Paling banyak `limit` item.
     */
    @PluginMethod
    public void scan(PluginCall call) {
        if ("none".equals(access())) {
            call.reject("Izin galeri belum diberikan");
            return;
        }
        // optLong, bukan getLong: detik (misal 1734567890) sampai sebagai Integer dan getLong mengabaikannya
        final long since = Math.max(0, call.getData().optLong("since", 0));
        final int limit = Math.max(1, Math.min(5000, call.getInt("limit", 500)));
        final Set<String> buckets = new HashSet<>();
        JSArray b = call.getArray("buckets");
        final boolean all = b == null;
        try {
            for (int i = 0; b != null && i < b.length(); i++) buckets.add(b.getString(i));
        } catch (Exception ignored) {}
        new Thread(() -> {
            String[] proj = {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_ADDED,
                MediaStore.Files.FileColumns.MEDIA_TYPE,
                "bucket_id",
                "bucket_display_name",
            };
            String sel = MEDIA + " AND " + MediaStore.MediaColumns.DATE_ADDED + " > ?";
            JSArray arr = new JSArray();
            try (Cursor c = getContext().getContentResolver().query(filesUri(), proj, sel, new String[] { String.valueOf(since) },
                MediaStore.MediaColumns.DATE_ADDED + " ASC")) {
                while (c != null && c.moveToNext() && arr.length() < limit) {
                    String bucket = c.isNull(6) ? "" : c.getString(6);
                    if (!all && !buckets.contains(bucket)) continue;
                    long size = c.isNull(2) ? 0 : c.getLong(2);
                    if (size <= 0) continue;
                    long id = c.getLong(0);
                    boolean video = c.getInt(5) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
                    Uri base = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                    JSObject o = new JSObject();
                    o.put("id", String.valueOf(id));
                    o.put("uri", ContentUris.withAppendedId(base, id).toString());
                    String name = c.isNull(1) ? null : c.getString(1);
                    o.put("name", name == null || name.isEmpty() ? (video ? "video_" : "foto_") + id : name);
                    o.put("size", size);
                    o.put("mime", c.isNull(3) ? "" : c.getString(3));
                    o.put("added", c.getLong(4));
                    o.put("bucket", bucket);
                    String bn = c.isNull(7) ? null : c.getString(7);
                    o.put("album", bn == null || bn.isEmpty() ? "Galeri" : bn);
                    arr.put(o);
                }
            } catch (Exception e) {
                call.reject("Gagal membaca galeri: " + e.getMessage());
                return;
            }
            JSObject r = new JSObject();
            r.put("items", arr);
            r.put("now", System.currentTimeMillis() / 1000);
            call.resolve(r);
        }).start();
    }
}
