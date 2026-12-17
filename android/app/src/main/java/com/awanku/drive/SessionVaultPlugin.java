package com.awanku.drive;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Salinan login Telegram yang awet di luar data WebView.
 * Disimpan di SharedPreferences privat aplikasi, dienkripsi AES-GCM dengan kunci di Android Keystore
 * (kunci tidak bisa diambil keluar dan tidak ikut cadangan, jadi salinan cadangan di HP lain tidak bisa dibaca).
 * Tetap ada saat APK diperbarui; hilang hanya kalau aplikasi dihapus, datanya dihapus, atau pengguna Keluar.
 */
@CapacitorPlugin(name = "SessionVault")
public class SessionVaultPlugin extends Plugin {

    private static final String PREFS = "awk_vault";
    private static final String ALIAS = "awk_session_key";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean allowed(String k) {
        return "awk_session".equals(k) || "awk_channel".equals(k);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            KeyStore.Entry e = ks.getEntry(ALIAS, null);
            if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
            ks.deleteEntry(ALIAS);
        }
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return g.generateKey();
    }

    private static String seal(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private static String open(String sealed) throws Exception {
        int i = sealed.indexOf(':');
        if (i <= 0) throw new IllegalArgumentException("format");
        byte[] iv = Base64.decode(sealed.substring(0, i), Base64.NO_WRAP);
        byte[] ct = Base64.decode(sealed.substring(i + 1), Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        return new String(c.doFinal(ct), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String k = call.getString("key");
        if (!allowed(k)) { call.reject("kunci tidak dikenal"); return; }
        JSObject r = new JSObject();
        String sealed = prefs().getString(k, null);
        if (sealed != null) {
            try {
                r.put("value", open(sealed));
            } catch (Exception e) {
                // Tidak bisa dibuka (misal dipulihkan dari cadangan HP lain): abaikan salinan ini
                prefs().edit().remove(k).apply();
            }
        }
        call.resolve(r);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = call.getString("key");
        String v = call.getString("value");
        if (!allowed(k) || v == null || v.isEmpty()) { call.reject("data tidak valid"); return; }
        try {
            // commit (bukan apply): langsung tertulis, walau aplikasi segera ditutup sesudah login
            prefs().edit().putString(k, seal(v)).commit();
            call.resolve();
        } catch (Exception e) {
            call.reject("gagal menyimpan: " + e.getMessage());
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().clear().commit();
        call.resolve();
    }
}
