package com.awanku.drive;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/**
 * Membuka file yang sudah diunduh di aplikasi lain (misalnya VLC / MX Player untuk video MKV
 * yang tidak bisa diputar pemutar bawaan WebView).
 */
@CapacitorPlugin(name = "Opener")
public class OpenerPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String raw = call.getString("uri");
        String mime = call.getString("mime", "*/*");
        if (raw == null || raw.isEmpty()) {
            call.reject("Lokasi file kosong");
            return;
        }
        Uri u = Uri.parse(raw);
        String p = "file".equals(u.getScheme()) ? u.getPath() : raw;
        File f = p == null ? null : new File(p);
        if (f == null || !f.isFile()) {
            call.reject("File tidak ditemukan di perangkat");
            return;
        }
        try {
            Uri content = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(content, mime == null || mime.isEmpty() ? "*/*" : mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(view, "Buka dengan");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Tidak ada aplikasi yang bisa membuka file ini");
        } catch (Exception e) {
            call.reject("Gagal membuka file: " + e.getMessage());
        }
    }
}
