package com.awanku.drive;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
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

    /**
     * Kirim salinan file yang sudah diunduh lewat lembar Bagikan Android (WhatsApp, Gmail, Bluetooth, dll.),
     * seperti "Kirim salinan" di Google Drive / OneDrive.
     */
    @PluginMethod
    public void send(PluginCall call) {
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
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime == null || mime.isEmpty() ? "*/*" : mime);
            send.putExtra(Intent.EXTRA_STREAM, content);
            send.setClipData(ClipData.newRawUri(f.getName(), content));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Kirim ke");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal membuka menu kirim: " + e.getMessage());
        }
    }

    /** Lembar Bagikan Android untuk teks (misalnya link bagikan file). */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.isEmpty()) {
            call.reject("Teks kosong");
            return;
        }
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, text);
            String title = call.getString("title");
            if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
            getActivity().startActivity(Intent.createChooser(send, "Bagikan link"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal membuka menu bagikan: " + e.getMessage());
        }
    }

    /** Buka alamat web di browser atau aplikasinya (misalnya t.me di Telegram). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Alamat tidak valid");
            return;
        }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            call.resolve();
        } catch (Exception e) {
            call.reject("Tidak ada aplikasi untuk membuka link ini");
        }
    }
}
