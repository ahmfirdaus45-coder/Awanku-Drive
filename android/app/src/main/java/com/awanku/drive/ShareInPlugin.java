package com.awanku.drive;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;

/**
 * Menerima file dari menu "Bagikan" Android dan memberi akses baca per potongan ke JavaScript,
 * supaya file berukuran besar (GB) bisa diunggah tanpa disalin atau dimuat utuh ke memori.
 */
@CapacitorPlugin(name = "ShareIn")
public class ShareInPlugin extends Plugin {

    private static final int MAX_READ = 24 * 1024 * 1024;

    private static class Item {
        String id;
        Uri uri;
        String name;
        long size = -1;
        String mime;
        ParcelFileDescriptor pfd;
        FileInputStream fis;
        FileChannel ch;
        InputStream seq;
        long seqPos;
        File copy; // salinan sementara kalau ukuran file sumber tidak diketahui
    }

    private final LinkedHashMap<String, Item> items = new LinkedHashMap<>();
    private int counter = 0;

    private File copyDir() {
        return new File(getContext().getCacheDir(), "share-in");
    }

    @Override
    public void load() {
        // Buang salinan sementara dari sesi sebelumnya
        File[] old = copyDir().listFiles();
        if (old != null) for (File f : old) f.delete();
        Intent intent = getActivity().getIntent();
        if (take(intent)) {
            // Jangan diproses ulang kalau activity dibuat ulang (misal layar diputar)
            getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (take(intent)) {
            notifyListeners("shared", list(), true);
        }
    }

    @SuppressWarnings("deprecation")
    private boolean take(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> l = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        }
        if (uris.isEmpty()) return false;
        ContentResolver r = getContext().getContentResolver();
        synchronized (this) {
            for (Uri u : uris) {
                Item it = new Item();
                it.id = "s" + (++counter) + "_" + System.currentTimeMillis();
                it.uri = u;
                try {
                    it.mime = r.getType(u);
                } catch (Exception ignored) {}
                try (Cursor c = r.query(u, null, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        int si = c.getColumnIndex(OpenableColumns.SIZE);
                        if (ni >= 0) it.name = c.getString(ni);
                        if (si >= 0 && !c.isNull(si)) it.size = c.getLong(si);
                    }
                } catch (Exception ignored) {}
                if (it.size < 0) {
                    try (ParcelFileDescriptor p = r.openFileDescriptor(u, "r")) {
                        if (p != null) it.size = p.getStatSize();
                    } catch (Exception ignored) {}
                }
                if (it.name == null || it.name.isEmpty()) {
                    String seg = u.getLastPathSegment();
                    it.name = seg != null ? seg : "file";
                }
                items.put(it.id, it);
            }
        }
        return true;
    }

    private synchronized JSObject list() {
        JSArray arr = new JSArray();
        for (Item it : items.values()) {
            JSObject o = new JSObject();
            o.put("id", it.id);
            o.put("name", it.name);
            o.put("size", it.size);
            o.put("type", it.mime == null ? "" : it.mime);
            arr.put(o);
        }
        JSObject res = new JSObject();
        res.put("files", arr);
        return res;
    }

    @PluginMethod
    public void getShared(PluginCall call) {
        call.resolve(list());
    }

    @PluginMethod
    public void clear(PluginCall call) {
        JSArray ids = call.getArray("ids");
        synchronized (this) {
            try {
                if (ids == null) {
                    for (Item it : items.values()) { close(it); dropCopy(it); }
                    items.clear();
                } else {
                    for (int i = 0; i < ids.length(); i++) {
                        Item it = items.remove(ids.getString(i));
                        if (it != null) { close(it); dropCopy(it); }
                    }
                }
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    /**
     * Untuk file yang ukurannya tidak dilaporkan aplikasi pengirim: salin dulu ke cache,
     * supaya ukurannya pasti dan bisa dibaca per potongan.
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        String id = call.getString("id");
        final Item it;
        synchronized (this) {
            it = items.get(id);
        }
        if (it == null) {
            call.reject("File yang dibagikan sudah tidak tersedia");
            return;
        }
        new Thread(() -> {
            synchronized (it) {
                if (it.size >= 0) {
                    JSObject o = new JSObject();
                    o.put("size", it.size);
                    call.resolve(o);
                    return;
                }
                File dir = copyDir();
                dir.mkdirs();
                File out = new File(dir, it.id);
                try (InputStream in = getContext().getContentResolver().openInputStream(it.uri);
                     FileOutputStream os = new FileOutputStream(out)) {
                    if (in == null) throw new IOException("Tidak bisa membuka file");
                    byte[] buf = new byte[1024 * 1024];
                    int n;
                    while ((n = in.read(buf)) >= 0) os.write(buf, 0, n);
                } catch (Exception e) {
                    out.delete();
                    call.reject("Gagal menyiapkan file: " + e.getMessage());
                    return;
                }
                close(it);
                it.copy = out;
                it.uri = Uri.fromFile(out);
                it.size = out.length();
                JSObject o = new JSObject();
                o.put("size", it.size);
                call.resolve(o);
            }
        }).start();
    }

    @PluginMethod
    public void read(PluginCall call) {
        String id = call.getString("id");
        Long offL = call.getLong("offset", 0L);
        Long lenL = call.getLong("length", 0L);
        long off = offL == null ? 0 : offL;
        int len = (int) Math.min(MAX_READ, Math.max(0, lenL == null ? 0 : lenL));
        Item it;
        synchronized (this) {
            it = items.get(id);
        }
        if (it == null) {
            call.reject("File yang dibagikan sudah tidak tersedia");
            return;
        }
        synchronized (it) {
            byte[] buf = new byte[len];
            int n = 0;
            try {
                open(it);
                if (it.ch != null) {
                    ByteBuffer bb = ByteBuffer.wrap(buf);
                    long pos = off;
                    while (bb.hasRemaining()) {
                        int r = it.ch.read(bb, pos);
                        if (r < 0) break;
                        pos += r;
                    }
                    n = bb.position();
                } else {
                    ContentResolver r = getContext().getContentResolver();
                    if (off < it.seqPos) {
                        it.seq.close();
                        it.seq = r.openInputStream(it.uri);
                        it.seqPos = 0;
                    }
                    while (it.seqPos < off) {
                        long s = it.seq.skip(off - it.seqPos);
                        if (s <= 0) {
                            if (it.seq.read() < 0) break;
                            s = 1;
                        }
                        it.seqPos += s;
                    }
                    while (n < len) {
                        int rd = it.seq.read(buf, n, len - n);
                        if (rd < 0) break;
                        n += rd;
                    }
                    it.seqPos += n;
                }
                JSObject o = new JSObject();
                o.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                call.resolve(o);
            } catch (Exception e) {
                close(it);
                call.reject("Gagal membaca file: " + e.getMessage());
            }
        }
    }

    private void open(Item it) throws IOException {
        if (it.ch != null || it.seq != null) return;
        if (it.copy != null) {
            FileInputStream fis = new FileInputStream(it.copy);
            it.fis = fis;
            it.ch = fis.getChannel();
            return;
        }
        ContentResolver r = getContext().getContentResolver();
        ParcelFileDescriptor p = null;
        try {
            p = r.openFileDescriptor(it.uri, "r");
        } catch (Exception ignored) {}
        if (p != null) {
            FileInputStream fis = new FileInputStream(p.getFileDescriptor());
            FileChannel ch = fis.getChannel();
            try {
                ch.position(0);
                ch.size();
                it.pfd = p;
                it.fis = fis;
                it.ch = ch;
                return;
            } catch (IOException e) {
                try { fis.close(); } catch (IOException ignored) {}
                try { p.close(); } catch (IOException ignored) {}
            }
        }
        it.seq = r.openInputStream(it.uri);
        if (it.seq == null) throw new IOException("Tidak bisa membuka file");
        it.seqPos = 0;
    }

    private void dropCopy(Item it) {
        if (it.copy != null) {
            it.copy.delete();
            it.copy = null;
        }
    }

    private void close(Item it) {
        try { if (it.fis != null) it.fis.close(); } catch (IOException ignored) {}
        try { if (it.pfd != null) it.pfd.close(); } catch (IOException ignored) {}
        try { if (it.seq != null) it.seq.close(); } catch (IOException ignored) {}
        it.fis = null;
        it.pfd = null;
        it.ch = null;
        it.seq = null;
        it.seqPos = 0;
    }
}
