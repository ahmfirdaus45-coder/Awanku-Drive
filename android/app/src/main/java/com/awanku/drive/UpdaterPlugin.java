package com.awanku.drive;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Update dari dalam aplikasi: baca versi terpasang, unduh APK baru, lalu buka pemasang Android.
 * Android sendiri menolak APK yang kuncinya beda, jadi hanya APK resmi Awanku Drive yang bisa menimpa.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private volatile boolean busy = false;

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "update");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, "AwankuDrive-baru.apk");
    }

    @SuppressWarnings("deprecation")
    private PackageInfo self() throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        return pm.getPackageInfo(getContext().getPackageName(), 0);
    }

    private static long codeOf(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo p = self();
            JSObject r = new JSObject();
            r.put("code", codeOf(p));
            r.put("name", p.versionName);
            r.put("canInstall", canInstall());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Versi aplikasi tidak terbaca");
        }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    /** Unduh APK ke cache aplikasi. Progres dikirim lewat event "progress" { done, total }. */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Alamat unduhan tidak valid"); return; }
        if (busy) { call.reject("Unduhan pembaruan sedang berjalan"); return; }
        busy = true;
        new Thread(() -> {
            File out = apkFile();
            File part = new File(out.getPath() + ".part");
            HttpURLConnection c = null;
            try {
                URL u = new URL(url);
                // Ikuti pengalihan (Vercel -> GitHub) sendiri, hanya ke https.
                for (int hop = 0; hop < 5; hop++) {
                    c = (HttpURLConnection) u.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("Accept", "application/octet-stream");
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = c.getHeaderField("Location");
                        c.disconnect();
                        if (loc == null) throw new Exception("Pengalihan tanpa alamat");
                        u = new URL(u, loc);
                        if (!"https".equals(u.getProtocol())) throw new Exception("Alamat unduhan tidak aman");
                        continue;
                    }
                    if (code != 200) throw new Exception("Server membalas " + code);
                    break;
                }
                long total = c.getContentLengthLong();
                long done = 0, lastEmit = 0;
                byte[] buf = new byte[64 * 1024];
                try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(part)) {
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        fo.write(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 150) { lastEmit = now; emit(done, total); }
                    }
                }
                emit(done, total);
                if (total > 0 && done != total) throw new Exception("Unduhan terputus");
                // Pastikan isinya memang APK Awanku Drive yang lebih baru.
                PackageInfo got = getContext().getPackageManager().getPackageArchiveInfo(part.getPath(), 0);
                if (got == null) throw new Exception("File yang diunduh bukan APK yang valid");
                if (!getContext().getPackageName().equals(got.packageName)) throw new Exception("APK ini bukan Awanku Drive");
                if (codeOf(got) <= codeOf(self())) throw new Exception("Versi di server tidak lebih baru");
                if (out.exists()) //noinspection ResultOfMethodCallIgnored
                    out.delete();
                if (!part.renameTo(out)) throw new Exception("Gagal menyimpan APK");
                JSObject r = new JSObject();
                r.put("path", out.getPath());
                r.put("code", codeOf(got));
                r.put("name", got.versionName);
                call.resolve(r);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
                call.reject(e.getMessage() == null ? "Gagal mengunduh pembaruan" : e.getMessage());
            } finally {
                if (c != null) c.disconnect();
                busy = false;
            }
        }).start();
    }

    private void emit(long done, long total) {
        JSObject p = new JSObject();
        p.put("done", done);
        p.put("total", total);
        notifyListeners("progress", p);
    }

    /**
     * Buka pemasang Android untuk APK yang sudah diunduh.
     * Kalau izin "Pasang aplikasi tak dikenal" belum diberikan, buka halaman izinnya: { status: "permission" }.
     */
    @PluginMethod
    public void install(PluginCall call) {
        File f = apkFile();
        if (!f.isFile()) { call.reject("APK pembaruan belum diunduh"); return; }
        JSObject r = new JSObject();
        try {
            if (!canInstall()) {
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(s);
                r.put("status", "permission");
                call.resolve(r);
                return;
            }
            Uri content = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(content, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            r.put("status", "started");
            call.resolve(r);
        } catch (ActivityNotFoundException e) {
            call.reject("Pemasang aplikasi tidak ditemukan di HP ini");
        } catch (Exception e) {
            call.reject("Gagal membuka pemasang: " + e.getMessage());
        }
    }

    /** Hapus sisa APK lama di cache (dipanggil saat aplikasi sudah versi terbaru). */
    @PluginMethod
    public void cleanup(PluginCall call) {
        File f = apkFile();
        //noinspection ResultOfMethodCallIgnored
        f.delete();
        //noinspection ResultOfMethodCallIgnored
        new File(f.getPath() + ".part").delete();
        call.resolve();
    }
}
