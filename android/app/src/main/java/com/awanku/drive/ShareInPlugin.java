package com.awanku.drive;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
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
 *
 * Juga pemilih file untuk tombol Upload (pick): izin baca file yang dipilih disimpan permanen,
 * jadi kalau aplikasi sempat dimatikan sistem di tengah upload, file itu bisa dibuka lagi
 * (reopen) dan uploadnya lanjut sendiri tanpa memilih ulang.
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
        Uri source; // alamat asli (untuk dibuka lagi setelah aplikasi dimatikan)
        boolean picked; // dari pemilih file aplikasi, bukan menu Bagikan
        boolean persisted; // izin bacanya disimpan permanen
    }

    private final LinkedHashMap<String, Item> items = new LinkedHashMap<>();
    private int counter = 0;

    private File copyDir() {
        return new File(getContext().getCacheDir(), "share-in");
    }

    /** Plugin yang sedang aktif (dipakai upload native TDLib untuk membaca file terdaftar). */
    static volatile ShareInPlugin current;

    /** Alamat file terdaftar, atau null kalau sudah tidak ada. */
    synchronized Uri uriOf(String id) {
        Item it = items.get(id);
        if (it == null) return null;
        return it.copy != null ? Uri.fromFile(it.copy) : it.uri;
    }

    @Override
    public void load() {
        current = this;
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
        synchronized (this) {
            for (Uri u : uris) add(u, false);
        }
        return true;
    }


    /** Daftarkan satu file; null kalau file tidak bisa dibaca. */
    private synchronized Item add(Uri u, boolean picked) {
        ContentResolver r = getContext().getContentResolver();
        Item it = new Item();
        it.id = (picked ? "p" : "s") + (++counter) + "_" + System.currentTimeMillis();
        it.uri = u;
        it.source = u;
        it.picked = picked;
        try {
            it.mime = r.getType(u);
        } catch (Exception ignored) {}
        boolean found = false;
        try (Cursor c = r.query(u, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                found = true;
                int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int si = c.getColumnIndex(OpenableColumns.SIZE);
                if (ni >= 0) it.name = c.getString(ni);
                if (si >= 0 && !c.isNull(si)) it.size = c.getLong(si);
            }
        } catch (Exception ignored) {}
        if (it.size < 0) {
            try (ParcelFileDescriptor p = r.openFileDescriptor(u, "r")) {
                if (p != null) {
                    found = true;
                    it.size = p.getStatSize();
                }
            } catch (Exception ignored) {}
        }
        if (picked && !found) return null;
        if (it.name == null || it.name.isEmpty()) {
            String seg = u.getLastPathSegment();
            it.name = seg != null ? seg : "file";
        }
        items.put(it.id, it);
        return it;
    }

    private static JSObject info(Item it) {
        JSObject o = new JSObject();
        o.put("id", it.id);
        o.put("name", it.name);
        o.put("size", it.size);
        o.put("type", it.mime == null ? "" : it.mime);
        if (it.persisted) o.put("uri", it.source.toString());
        return o;
    }

    /** Pemilih file Android untuk tombol Upload. accept: "" atau "image/*,video/*". */
    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        String accept = call.getString("accept", "");
        if (accept != null && !accept.trim().isEmpty()) {
            String[] types = accept.split("\\s*,\\s*");
            if (types.length == 1) i.setType(types[0]);
            else i.putExtra(Intent.EXTRA_MIME_TYPES, types);
        }
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, call.getBoolean("multiple", true));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(call, i, "pickResult");
        } catch (Exception e) {
            call.reject("Pemilih file tidak tersedia: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        JSArray arr = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == android.app.Activity.RESULT_OK && data != null) {
            List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                for (int k = 0; k < data.getClipData().getItemCount(); k++) {
                    Uri u = data.getClipData().getItemAt(k).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            ContentResolver r = getContext().getContentResolver();
            for (Uri u : uris) {
                boolean kept = false;
                try {
                    r.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    kept = true;
                } catch (Exception ignored) {}
                Item it = add(u, true);
                if (it == null) continue;
                it.persisted = kept;
                arr.put(info(it));
            }
        }
        JSObject res = new JSObject();
        res.put("files", arr);
        call.resolve(res);
    }

    /** Pemilih folder Android (tombol Upload folder): semua file di dalamnya, beserta subfolder. */
    @PluginMethod
    public void pickTree(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(call, i, "treeResult");
        } catch (Exception e) {
            call.reject("Pemilih folder tidak tersedia: " + e.getMessage());
        }
    }

    private static final int TREE_MAX = 5000;

    @ActivityCallback
    private void treeResult(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject res = new JSObject();
            res.put("files", new JSArray());
            res.put("dirs", new JSArray());
            call.resolve(res);
            return;
        }
        final Uri tree = data.getData();
        boolean kept = false;
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            kept = true;
        } catch (Exception ignored) {}
        final boolean persisted = kept;
        new Thread(() -> {
            JSArray files = new JSArray();
            JSArray dirs = new JSArray();
            boolean more = false;
            try {
                ContentResolver r = getContext().getContentResolver();
                String rootId = android.provider.DocumentsContract.getTreeDocumentId(tree);
                String rootName = "Folder";
                Uri rootDoc = android.provider.DocumentsContract.buildDocumentUriUsingTree(tree, rootId);
                try (Cursor c = r.query(rootDoc, new String[] { android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst() && !c.isNull(0)) rootName = c.getString(0);
                } catch (Exception ignored) {}
                rootName = rootName.replace('/', ' ');
                dirs.put(rootName);
                java.util.ArrayDeque<String[]> todo = new java.util.ArrayDeque<>();
                todo.add(new String[] { rootId, rootName });
                String[] proj = {
                    android.provider.DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    android.provider.DocumentsContract.Document.COLUMN_MIME_TYPE,
                    android.provider.DocumentsContract.Document.COLUMN_SIZE,
                };
                while (!todo.isEmpty()) {
                    String[] d = todo.poll();
                    Uri kids = android.provider.DocumentsContract.buildChildDocumentsUriUsingTree(tree, d[0]);
                    try (Cursor c = r.query(kids, proj, null, null, null)) {
                        while (c != null && c.moveToNext()) {
                            String id = c.getString(0);
                            String name = c.isNull(1) ? "file" : c.getString(1).replace('/', ' ');
                            String mime = c.isNull(2) ? "" : c.getString(2);
                            String rel = d[1] + "/" + name;
                            if (android.provider.DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                dirs.put(rel);
                                todo.add(new String[] { id, rel });
                                continue;
                            }
                            if (files.length() >= TREE_MAX) { more = true; continue; }
                            Item it = new Item();
                            synchronized (this) {
                                it.id = "t" + (++counter) + "_" + System.currentTimeMillis();
                            }
                            it.uri = android.provider.DocumentsContract.buildDocumentUriUsingTree(tree, id);
                            it.source = it.uri;
                            it.picked = true;
                            it.persisted = persisted;
                            it.name = name;
                            it.mime = mime;
                            it.size = c.isNull(3) ? -1 : c.getLong(3);
                            synchronized (this) {
                                items.put(it.id, it);
                            }
                            JSObject o = info(it);
                            o.put("rel", rel);
                            files.put(o);
                        }
                    } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                call.reject("Gagal membaca folder: " + e.getMessage());
                return;
            }
            JSObject res = new JSObject();
            res.put("files", files);
            res.put("dirs", dirs);
            res.put("more", more);
            call.resolve(res);
        }).start();
    }

    /**
     * Buka lagi file yang dipilih sebelum aplikasi dimatikan. Hasil sesuai urutan uris;
     * berisi null untuk file yang sudah tidak bisa dibaca (dihapus, izinnya dicabut).
     */
    @PluginMethod
    public void reopen(PluginCall call) {
        JSArray uris = call.getArray("uris");
        JSArray arr = new JSArray();
        try {
            for (int k = 0; uris != null && k < uris.length(); k++) {
                Item it = null;
                try {
                    it = add(Uri.parse(uris.getString(k)), true);
                } catch (Exception ignored) {}
                if (it != null) it.persisted = true;
                arr.put(it == null ? org.json.JSONObject.NULL : info(it));
            }
        } catch (Exception e) {
            call.reject("Gagal membuka file: " + e.getMessage());
            return;
        }
        JSObject res = new JSObject();
        res.put("files", arr);
        call.resolve(res);
    }

    /** Lepas izin baca permanen untuk file yang uploadnya sudah selesai atau dibuang. */
    @PluginMethod
    public void release(PluginCall call) {
        JSArray uris = call.getArray("uris");
        try {
            for (int k = 0; uris != null && k < uris.length(); k++) releaseUri(Uri.parse(uris.getString(k)));
        } catch (Exception ignored) {}
        call.resolve();
    }

    private void releaseUri(Uri u) {
        try {
            getContext().getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {}
    }

    private synchronized JSObject list() {
        JSArray arr = new JSArray();
        for (Item it : items.values()) {
            if (!it.picked) arr.put(info(it));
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
                    // Hanya file dari menu Bagikan; file pilihan dilepas lewat id-nya
                    java.util.Iterator<Item> iter = items.values().iterator();
                    while (iter.hasNext()) {
                        Item it = iter.next();
                        if (it.picked) continue;
                        close(it);
                        dropCopy(it);
                        iter.remove();
                    }
                } else {
                    for (int i = 0; i < ids.length(); i++) {
                        Item it = items.remove(ids.getString(i));
                        if (it != null) {
                            close(it);
                            dropCopy(it);
                            if (it.persisted) releaseUri(it.source);
                        }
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


    /**
     * Gambar kecil (JPEG, sisi terpanjang 320 px) untuk foto/video, dibuat di sisi Android supaya
     * file besar tidak perlu dimuat ke halaman. Mengembalikan kosong kalau tidak bisa.
     */
    @PluginMethod
    public void thumb(PluginCall call) {
        String id = call.getString("id");
        final Item it;
        synchronized (this) {
            it = items.get(id);
        }
        if (it == null) {
            call.resolve(new JSObject());
            return;
        }
        final String given = call.getString("mime", it.mime);
        new Thread(() -> {
            JSObject o = new JSObject();
            String mime = given == null ? "" : given;
            android.graphics.Bitmap bmp = null;
            int w = 0, h = 0;
            long durMs = 0;
            try {
                if (mime.startsWith("video/")) {
                    android.media.MediaMetadataRetriever mr = new android.media.MediaMetadataRetriever();
                    try {
                        mr.setDataSource(getContext(), it.uri);
                        String d = mr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION);
                        durMs = d == null ? 0 : Long.parseLong(d);
                        long at = Math.min(durMs / 5, 20000) * 1000;
                        bmp = mr.getFrameAtTime(at > 0 ? at : 1000000, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    } finally {
                        try { mr.release(); } catch (Exception ignored) {}
                    }
                } else if (mime.startsWith("image/")) {
                    ContentResolver r = getContext().getContentResolver();
                    android.graphics.BitmapFactory.Options op = new android.graphics.BitmapFactory.Options();
                    op.inJustDecodeBounds = true;
                    try (InputStream in = r.openInputStream(it.uri)) {
                        android.graphics.BitmapFactory.decodeStream(in, null, op);
                    }
                    int big = Math.max(op.outWidth, op.outHeight);
                    int sample = 1;
                    while (big / (sample * 2) >= 320) sample *= 2;
                    android.graphics.BitmapFactory.Options op2 = new android.graphics.BitmapFactory.Options();
                    op2.inSampleSize = sample;
                    try (InputStream in = r.openInputStream(it.uri)) {
                        bmp = android.graphics.BitmapFactory.decodeStream(in, null, op2);
                    }
                }
                if (bmp != null) {
                    w = bmp.getWidth();
                    h = bmp.getHeight();
                    float sc = Math.min(1f, 320f / Math.max(w, h));
                    android.graphics.Bitmap small = sc < 1f
                        ? android.graphics.Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * sc)), Math.max(1, Math.round(h * sc)), true)
                        : bmp;
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    small.compress(android.graphics.Bitmap.CompressFormat.JPEG, 60, bos);
                    o.put("data", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                    o.put("w", w);
                    o.put("h", h);
                    if (durMs > 0) o.put("dur", Math.round(durMs / 1000.0));
                }
            } catch (Throwable ignored) {}
            call.resolve(o);
        }).start();
    }

    @PluginMethod
    public void read(PluginCall call) {
        String id = call.getString("id");
        // Jangan pakai call.getLong: di Capacitor itu cuma menerima Long, padahal angka kecil dari
        // JavaScript (misal 524288) sampai sebagai Integer, jadi panjang terbaca 0 dan semua upload
        // dari HP gagal "File sumber terputus". optLong menerima Integer, Long, maupun Double.
        long off = Math.max(0, call.getData().optLong("offset", 0));
        int len = (int) Math.min(MAX_READ, Math.max(0, call.getData().optLong("length", 0)));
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
