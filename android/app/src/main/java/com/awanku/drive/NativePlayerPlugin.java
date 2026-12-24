package com.awanku.drive;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.OptIn;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.Loader;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.ui.PlayerView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Pemutar video bawaan aplikasi (Media3 ExoPlayer + dekoder audio FFmpeg) untuk MKV, MP4, AVI, TS,
 * dll. Tampil di atas WebView dalam activity yang sama, jadi klien Telegram di aplikasi web tetap
 * berjalan dan menyuplai data. Mendukung seek, pilih trek audio, subtitel bawaan (SRT/ASS/PGS/VobSub),
 * kecepatan putar, dan layar penuh.
 */
@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    /** Satu permintaan rentang byte ke aplikasi web. */
    static final class Req {
        final long rid;
        final long start;
        final int len;
        final CountDownLatch latch = new CountDownLatch(1);
        volatile byte[] data;
        volatile String err;

        Req(long rid, long start, int len) {
            this.rid = rid;
            this.start = start;
            this.len = len;
        }
    }

    /** Subtitel terpisah (.srt/.vtt/.ass) yang dikirim aplikasi web bersama videonya. */
    static final class Sub {
        final String text, mime, label, lang;

        Sub(String text, String mime, String label, String lang) {
            this.text = text;
            this.mime = mime;
            this.label = label;
            this.lang = lang;
        }
    }

    private final ConcurrentHashMap<Long, Req> pending = new ConcurrentHashMap<>();
    private final AtomicLong seq = new AtomicLong();

    private ExoPlayer player;
    private FrameLayout overlay;
    private View errBox;
    private TextView errText;
    private OnBackPressedCallback backCb;
    private String curId;
    private String curName;
    private long curSize;
    private List<Sub> curSubs = new ArrayList<>();
    // Letak file di Telegram (channel + pesan per bagian), untuk dibaca langsung lewat TDLib
    private long tgChan;
    private long[] tgMsgs;
    private long[] tgSizes;
    // Episode berikutnya: nama video sesudahnya (null kalau tidak ada) dan apakah diputar otomatis
    private String nextName;
    private boolean autoNext;
    private boolean goNext;
    private View nextBox;
    private PlayerUi pui;
    private TextView nextText;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Runnable tick;
    private int prevOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    // Lanjut ke episode berikutnya: orientasi layar tidak dikembalikan dulu (supaya tidak berputar bolak-balik)
    private boolean chaining;
    private final Runnable restoreOrient = () -> {
        Activity act = getActivity();
        if (chaining && overlay == null && act != null) act.setRequestedOrientation(prevOrientation);
        chaining = false;
    };
    private PlayerView pview;
    // Sambung ulang otomatis kalau data dari Telegram terputus di tengah video
    private static final long[] RECOVER_MS = { 1_000, 4_000, 10_000 };
    private int recoverN;
    private int skipN;
    private final Runnable settled = () -> {
        recoverN = 0;
        skipN = 0;
    };
    private final Runnable recover = () -> {
        if (player != null && player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
    };

    /** Batas cadangan video di memori: sepertiga jatah memori aplikasi, 32-96 MB. */
    private static int bufferBytes() {
        long max = Runtime.getRuntime().maxMemory() / 3;
        return (int) Math.max(32L * 1024 * 1024, Math.min(96L * 1024 * 1024, max));
    }

    /** Galat pengambilan data (2xxx) selain file/format yang memang bermasalah. */
    private static boolean transientError(PlaybackException e) {
        return e.errorCode >= 2000 && e.errorCode < 3000
            && e.errorCode != PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE;
    }

    /**
     * Isi file di titik ini tidak bisa dibaca (bukan soal jaringan atau memori): mencoba ulang tidak akan
     * pernah berhasil, satu-satunya jalan adalah melompatinya.
     */
    private static boolean badSpot(PlaybackException e) {
        if (e.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED) return true;
        for (Throwable t = e.getCause(); t != null; t = t.getCause()) {
            if (t instanceof OutOfMemoryError) return false;
            if (t instanceof Loader.UnexpectedLoaderException) return !(t.getCause() instanceof OutOfMemoryError);
        }
        return false;
    }

    /** Lanjut dari `ms` sesudah posisi sekarang. false kalau video belum sempat terbuka atau sudah di ujung. */
    private boolean skip(long ms) {
        if (player == null) return false;
        long dur = player.getDuration();
        long to = player.getCurrentPosition() + ms;
        if (dur == C.TIME_UNSET || to >= dur) return false;
        if (errBox != null) errBox.setVisibility(View.GONE);
        ui.removeCallbacks(recover);
        ui.removeCallbacks(settled);
        player.seekTo(to);
        player.prepare();
        player.play();
        return true;
    }

    /** Sebab asli galat (mis. pesan dari Telegram), untuk ditampilkan kecil di bawah pesan umum. */
    private static String detail(Throwable e) {
        String s = "";
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof OutOfMemoryError) return "memori HP tidak cukup";
            s = t.getMessage() != null && !t.getMessage().isEmpty() ? t.getMessage() : t.getClass().getSimpleName();
        }
        return s.length() > 140 ? s.substring(0, 140) : s;
    }

    // ---------- jembatan data (dipanggil dari thread pemuat ExoPlayer) ----------

    Req request(String id, long start, int len) {
        Req r = new Req(seq.incrementAndGet(), start, len);
        pending.put(r.rid, r);
        JSObject o = new JSObject();
        o.put("rid", r.rid);
        o.put("id", id);
        o.put("start", start);
        o.put("len", len);
        notifyListeners("read", o);
        return r;
    }

    byte[] await(Req r, long timeoutMs) throws IOException {
        try {
            if (!r.latch.await(timeoutMs, TimeUnit.MILLISECONDS)) {
                pending.remove(r.rid);
                throw new IOException("Waktu habis menunggu data dari Telegram");
            }
        } catch (InterruptedException e) {
            pending.remove(r.rid);
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("Dibatalkan");
        }
        if (r.err != null) throw new IOException(r.err);
        return r.data != null ? r.data : new byte[0];
    }

    void drop(Req r) {
        pending.remove(r.rid);
    }

    /** Jawaban dari aplikasi web: { rid, data (base64) } atau { rid, err }. */
    @PluginMethod
    public void feed(PluginCall call) {
        long rid = call.getData().optLong("rid", -1);
        Req r = pending.remove(rid);
        if (r != null) {
            String err = call.getString("err");
            if (err != null) {
                r.err = err;
            } else {
                String d = call.getString("data");
                try {
                    r.data = d == null ? new byte[0] : Base64.decode(d, Base64.DEFAULT);
                } catch (IllegalArgumentException e) {
                    r.err = "Data rusak";
                }
            }
            r.latch.countDown();
        }
        call.resolve();
    }

    // ---------- tampilan ----------

    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("id");
        String name = call.getString("name", "Video");
        long size = call.getData().optLong("size", -1);
        long startMs = call.getData().optLong("startMs", 0);
        String next = call.getString("nextName");
        boolean auto = call.getData().optBoolean("autoNext", true);
        List<Sub> subs = new ArrayList<>();
        JSArray arr = call.getArray("subs");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String t = o.optString("data", "");
                if (t.isEmpty()) continue;
                subs.add(new Sub(t, o.optString("mime", "application/x-subrip"), o.optString("label", ""), o.optString("lang", "")));
            }
        }
        if (id == null || size <= 0) {
            call.reject("Data file tidak lengkap");
            return;
        }
        long chan = 0;
        long[] msgs = null;
        long[] sizes = null;
        JSObject tg = call.getObject("tg");
        if (tg != null) {
            try {
                chan = Long.parseLong(tg.optString("chan", "0"));
                org.json.JSONArray ps = tg.optJSONArray("parts");
                if (ps != null && ps.length() > 0) {
                    msgs = new long[ps.length()];
                    sizes = new long[ps.length()];
                    long sum = 0;
                    for (int i = 0; i < ps.length(); i++) {
                        org.json.JSONArray x = ps.getJSONArray(i);
                        msgs[i] = x.getLong(0);
                        sizes[i] = x.getLong(1);
                        sum += sizes[i];
                    }
                    if (sum != size) msgs = null;
                }
            } catch (Exception e) {
                msgs = null;
            }
        }
        final long fChan = chan;
        final long[] fMsgs = msgs;
        final long[] fSizes = sizes;
        Activity a = getActivity();
        if (a == null) {
            call.reject("Aplikasi tidak aktif");
            return;
        }
        a.runOnUiThread(() -> {
            try {
                tgChan = fChan;
                tgMsgs = fMsgs;
                tgSizes = fSizes;
                show(id, name, size, startMs, next, auto, subs);
                call.resolve();
            } catch (Throwable t) {
                teardown(false);
                call.reject("Pemutar gagal dibuka: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        Activity a = getActivity();
        if (a == null) {
            call.resolve();
            return;
        }
        a.runOnUiThread(() -> {
            teardown(true);
            call.resolve();
        });
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getContext().getResources().getDisplayMetrics());
    }

    private void show(String id, String name, long size, long startMs, String next, boolean auto, List<Sub> subs) {
        teardown(true);
        Activity a = getActivity();
        curId = id;
        nextName = next != null && !next.isEmpty() ? next : null;
        autoNext = auto;

        overlay = new FrameLayout(a);
        overlay.setBackgroundColor(Color.BLACK);
        overlay.setClickable(true);
        overlay.setFocusable(true);

        PlayerView view = new PlayerView(a);
        // Layar tetap menyala hanya selama video berjalan/memuat (dijeda lama: layar boleh mati)
        view.setKeepScreenOn(true);
        pview = view;
        overlay.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Kontrol modern (gestur, kecepatan, subtitel, kunci layar, dll.) ada di PlayerUi
        pui = new PlayerUi(a, overlay, view, name, nextName != null, new PlayerUi.Host() {
            @Override
            public void close() {
                teardown(true);
            }

            @Override
            public void next() {
                playNext();
            }
        });

        // Pesan error + coba lagi
        LinearLayout eb = new LinearLayout(a);
        eb.setOrientation(LinearLayout.VERTICAL);
        eb.setGravity(Gravity.CENTER_HORIZONTAL);
        eb.setPadding(dp(24), dp(20), dp(24), dp(20));
        GradientDrawable ebg = new GradientDrawable();
        ebg.setColor(0xE6202124);
        ebg.setCornerRadius(dp(16));
        eb.setBackground(ebg);
        errText = new TextView(a);
        errText.setTextColor(Color.WHITE);
        errText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        errText.setGravity(Gravity.CENTER);
        // Lebar tetap: tanpa ini kotak hanya selebar tombol dan pesannya terpotong jadi "Gagal"
        eb.addView(errText, new LinearLayout.LayoutParams(dp(300), ViewGroup.LayoutParams.WRAP_CONTENT));
        Button retry = new Button(a);
        retry.setText("Coba lagi");
        retry.setOnClickListener((v) -> {
            if (player == null) return;
            errBox.setVisibility(View.GONE);
            ui.removeCallbacks(recover);
            recoverN = 0;
            player.prepare();
            player.play();
        });
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(12);
        eb.addView(retry, rp);
        Button jump = new Button(a);
        jump.setText("Lewati 10 detik");
        jump.setOnClickListener((v) -> {
            recoverN = 0;
            skip(10_000);
        });
        eb.addView(jump, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        eb.setVisibility(View.GONE);
        errBox = eb;
        FrameLayout.LayoutParams ep = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        ep.leftMargin = dp(24);
        ep.rightMargin = dp(24);
        overlay.addView(eb, ep);

        // Kartu "episode berikutnya" (muncul saat video selesai), hitung mundur 5 detik kalau otomatis
        if (nextName != null) {
            LinearLayout nbx = new LinearLayout(a);
            nbx.setOrientation(LinearLayout.VERTICAL);
            nbx.setPadding(dp(18), dp(16), dp(18), dp(14));
            GradientDrawable nxb = new GradientDrawable();
            nxb.setColor(0xF0202124);
            nxb.setCornerRadius(dp(16));
            nbx.setBackground(nxb);
            TextView lbl = new TextView(a);
            lbl.setText("Berikutnya");
            lbl.setTextColor(0xB3FFFFFF);
            lbl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            nbx.addView(lbl);
            TextView nn = new TextView(a);
            nn.setText(nextName);
            nn.setTextColor(Color.WHITE);
            nn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
            nn.setMaxLines(2);
            nn.setEllipsize(TextUtils.TruncateAt.END);
            nbx.addView(nn);
            nextText = new TextView(a);
            nextText.setTextColor(0xB3FFFFFF);
            nextText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            nbx.addView(nextText);
            LinearLayout row = new LinearLayout(a);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.END);
            Button cancel = new Button(a);
            cancel.setText("Batal");
            cancel.setOnClickListener((v) -> stopTick(true));
            Button go = new Button(a);
            go.setText("Putar sekarang");
            go.setOnClickListener((v) -> playNext());
            row.addView(cancel);
            row.addView(go);
            LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rlp.topMargin = dp(8);
            nbx.addView(row, rlp);
            nbx.setVisibility(View.GONE);
            nextBox = nbx;
            FrameLayout.LayoutParams xp = new FrameLayout.LayoutParams(dp(320), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
            xp.rightMargin = dp(24);
            xp.bottomMargin = dp(96);
            overlay.addView(nbx, xp);
        }

        ViewGroup root = a.findViewById(android.R.id.content);
        root.addView(overlay, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.requestApplyInsets(overlay);

        // Pemutar
        DefaultRenderersFactory rf = new DefaultRenderersFactory(a)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON) // FFmpeg hanya kalau HP tidak bisa (AC3, DTS, dll.)
            .setEnableDecoderFallback(true);
        DefaultTrackSelector ts = new DefaultTrackSelector(a);
        ts.setParameters(ts.buildUponParameters().setPreferredTextLanguages("id", "in", "ind"));
        DefaultLoadControl lc = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(20_000, 90_000, 1_500, 4_000)
            // Film 10 GB+ (bitrate tinggi): batasi cadangan sesuai memori HP, supaya aplikasi tidak kehabisan memori
            .setTargetBufferBytes(bufferBytes())
            .setPrioritizeTimeOverSizeThresholds(false)
            .build();
        player = new ExoPlayer.Builder(a, rf).setTrackSelector(ts).setLoadControl(lc).build();
        player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        player.setHandleAudioBecomingNoisy(true);

        curName = name;
        curSize = size;
        curSubs = subs == null ? new ArrayList<>() : new ArrayList<>(subs);
        player.setMediaSource(source(a, id, name, size, curSubs));
        if (startMs > 0) player.seekTo(startMs);
        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException e) {
                if (errBox == null) return;
                // Gangguan jaringan/sambungan: coba lanjut sendiri dari posisi yang sama sebelum menampilkan pesan
                if (transientError(e) && !badSpot(e) && recoverN < RECOVER_MS.length) {
                    ui.removeCallbacks(settled);
                    ui.removeCallbacks(recover);
                    ui.postDelayed(recover, RECOVER_MS[recoverN++]);
                    return;
                }
                // Data di titik ini tidak terbaca (selalu gagal di detik yang sama): lompati, jangan berhenti
                if (badSpot(e) && skipN < 3 && skip(10_000L * (skipN + 1))) {
                    skipN++;
                    Toast.makeText(a, "Ada bagian video yang rusak, dilewati", Toast.LENGTH_SHORT).show();
                    return;
                }
                errText.setText(message(e));
                errBox.setVisibility(View.VISIBLE);
            }

            @Override
            public void onIsPlayingChanged(boolean playing) {
                keepOn();
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_READY && errBox != null) errBox.setVisibility(View.GONE);
                // Sudah lancar 20 detik: jatah sambung ulang otomatis penuh lagi
                ui.removeCallbacks(settled);
                if (state == Player.STATE_READY) ui.postDelayed(settled, 20_000);
                if (state == Player.STATE_ENDED) showNext();
                keepOn();
            }
        });
        view.setPlayer(player);
        pui.attach(player);
        player.prepare();
        player.play();

        ui.removeCallbacks(restoreOrient);
        if (!chaining) prevOrientation = a.getRequestedOrientation();
        chaining = false;
        WindowInsetsControllerCompat ic = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView());
        ic.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        ic.hide(WindowInsetsCompat.Type.systemBars());

        if (a instanceof ComponentActivity) {
            backCb = new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (pui != null && pui.onBack()) return;
                    teardown(true);
                }
            };
            ((ComponentActivity) a).getOnBackPressedDispatcher().addCallback(backCb);
        }
    }

    /** Video selesai: tampilkan kartu episode berikutnya (hitung mundur kalau otomatis). */
    private void showNext() {
        if (nextBox == null || nextName == null) return;
        nextBox.setVisibility(View.VISIBLE);
        stopTick(false);
        if (!autoNext) {
            nextText.setText("Ketuk Putar sekarang untuk lanjut");
            return;
        }
        final int[] left = { 5 };
        tick = new Runnable() {
            @Override
            public void run() {
                if (nextBox == null) return;
                if (left[0] <= 0) {
                    playNext();
                    return;
                }
                nextText.setText("Diputar dalam " + left[0] + " detik");
                left[0]--;
                ui.postDelayed(this, 1000);
            }
        };
        tick.run();
    }

    private void stopTick(boolean hide) {
        if (tick != null) {
            ui.removeCallbacks(tick);
            tick = null;
        }
        if (hide && nextBox != null) nextBox.setVisibility(View.GONE);
    }

    /** Tutup video ini dan minta aplikasi web memutar video berikutnya. */
    /**
     * Sumber data video: langsung lewat TDLib (native) kalau mesinnya sudah login dan letak file di Telegram
     * diketahui; kalau tidak, lewat klien Telegram di aplikasi web seperti sebelumnya.
     */
    private androidx.media3.datasource.DataSource data(String id, long size, long chan, long[] msgs, long[] sizes) {
        TgDataSource web = new TgDataSource(this, id, size);
        Td td = Td.peek();
        if (td != null && td.ready() && chan > 0 && msgs != null) {
            return new TdDataSource(td, chan, msgs, sizes, web);
        }
        return web;
    }

    /** Sumber video + subtitel terpisah (subtitel pertama jadi bawaan). */
    private MediaSource source(Activity a, String id, String name, long size, List<Sub> subs) {
        DefaultExtractorsFactory ef = new DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true);
        final long chan = tgChan;
        final long[] msgs = tgMsgs;
        final long[] sizes = tgSizes;
        MediaItem.Builder mb = new MediaItem.Builder()
            .setUri(Uri.parse("awk://file/" + Uri.encode(id) + "/" + Uri.encode(name)));
        MediaSource src;
        if (subs == null || subs.isEmpty()) {
            ef.setSubtitleParserFactory(new SafeSubtitles());
            src = new ProgressiveMediaSource.Factory(() -> data(id, size, chan, msgs, sizes), ef)
                .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(4))
                .createMediaSource(mb.build());
        } else {
            // Subtitel terpisah: dikirim sebagai data: URI (DefaultDataSource membacanya sendiri);
            // video tetap lewat TgDataSource (skema awk:// diteruskan ke sumber dasar).
            List<MediaItem.SubtitleConfiguration> sc = new ArrayList<>();
            for (int i = 0; i < subs.size(); i++) {
                Sub sb = subs.get(i);
                String b64 = Base64.encodeToString(sb.text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                sc.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse("data:" + sb.mime + ";base64," + b64))
                    .setMimeType(sb.mime)
                    .setLanguage(sb.lang.isEmpty() ? null : sb.lang)
                    .setLabel(sb.label.isEmpty() ? "Subtitel " + (i + 1) : sb.label)
                    .setSelectionFlags(i == 0 ? C.SELECTION_FLAG_DEFAULT : 0)
                    .build());
            }
            mb.setSubtitleConfigurations(sc);
            src = new DefaultMediaSourceFactory(() -> new DefaultDataSource(a, data(id, size, chan, msgs, sizes)), ef)
                .setSubtitleParserFactory(new SafeSubtitles())
                .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(4))
                .createMediaSource(mb.build());
        }
        return src;
    }

    /**
     * Tambah subtitel saat video sedang diputar (mis. terjemahan Indonesia yang baru selesai dibuat) dan
     * langsung tampilkan. Posisi tonton tetap; video hanya memuat ulang sebentar.
     */
    @PluginMethod
    public void addSub(PluginCall call) {
        String id = call.getString("id");
        String t = call.getString("data", "");
        Activity a = getActivity();
        if (id == null || t == null || t.isEmpty() || a == null) {
            call.reject("Data subtitel tidak lengkap");
            return;
        }
        Sub sb = new Sub(t, call.getString("mime", "application/x-subrip"), call.getString("label", ""), call.getString("lang", ""));
        a.runOnUiThread(() -> {
            if (player == null || !id.equals(curId)) {
                call.resolve(new JSObject().put("added", false));
                return;
            }
            curSubs.add(0, sb);
            long pos = player.getCurrentPosition();
            boolean go = player.getPlayWhenReady();
            player.setMediaSource(source(a, curId, curName, curSize, curSubs), pos);
            player.prepare();
            player.setPlayWhenReady(go);
            call.resolve(new JSObject().put("added", true));
        });
    }

    private void playNext() {
        if (nextName == null || curId == null) return;
        goNext = true;
        teardown(true);
    }

    private static String message(PlaybackException e) {
        switch (e.errorCode) {
            case PlaybackException.ERROR_CODE_DECODER_INIT_FAILED:
            case PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED:
            case PlaybackException.ERROR_CODE_DECODING_FAILED:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES:
                return "HP ini tidak bisa memutar format video ini (codec-nya tidak didukung atau terlalu berat, misalnya 4K HEVC 10-bit atau AV1).";
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED:
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED:
            case PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED:
                return "File video rusak atau formatnya tidak dikenali.";
            case PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED:
            case PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED:
                return "Audio video ini tidak bisa diputar di HP ini.";
            default:
                String d = detail(e);
                return "Gagal mengambil video dari Telegram. Cek internet lalu coba lagi." + (d.isEmpty() ? "" : "\n(" + d + ")");
        }
    }

    /** Tutup pemutar. Kalau `notify`, aplikasi web diberi tahu posisi terakhir (untuk lanjut nonton). */
    private void teardown(boolean notify) {
        Activity a = getActivity();
        String id = curId;
        boolean next = goNext;
        goNext = false;
        stopTick(false);
        ui.removeCallbacks(recover);
        ui.removeCallbacks(settled);
        recoverN = 0;
        skipN = 0;
        nextBox = null;
        nextText = null;
        nextName = null;
        long pos = 0;
        long dur = 0;
        if (pui != null) {
            pui.release();
            pui = null;
        }
        pview = null;
        if (player != null) {
            pos = player.getCurrentPosition();
            dur = player.getDuration();
            player.release();
            player = null;
        }
        if (overlay != null) {
            ViewGroup p = (ViewGroup) overlay.getParent();
            if (p != null) p.removeView(overlay);
            overlay = null;
            errBox = null;
            errText = null;
            if (a != null) {
                if (next) {
                    // Episode berikutnya segera dibuka; kalau ternyata tidak, orientasi dikembalikan sebentar lagi
                    chaining = true;
                    ui.postDelayed(restoreOrient, 4000);
                } else a.setRequestedOrientation(prevOrientation);
                WindowInsetsControllerCompat ic = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView());
                ic.show(WindowInsetsCompat.Type.navigationBars());
            }
        }
        if (backCb != null) {
            backCb.remove();
            backCb = null;
        }
        for (Req r : pending.values()) {
            r.err = "Pemutar ditutup";
            r.latch.countDown();
        }
        pending.clear();
        curId = null;
        if (notify && id != null) {
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("pos", pos);
            o.put("dur", dur == C.TIME_UNSET ? 0 : dur);
            if (next) o.put("next", true);
            notifyListeners("closed", o);
        }
    }

    /** Layar menyala selama video diputar atau sedang memuat; dijeda/selesai: ikut pengaturan layar HP. */
    private void keepOn() {
        if (pview == null || player == null) return;
        int s = player.getPlaybackState();
        pview.setKeepScreenOn(player.isPlaying() || (player.getPlayWhenReady() && s == Player.STATE_BUFFERING));
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (player != null) {
            player.pause();
            // Simpan posisi tontonan sekarang: kalau aplikasi dimatikan Android di latar, lanjut nonton tetap benar
            if (curId != null) {
                long dur = player.getDuration();
                JSObject o = new JSObject();
                o.put("id", curId);
                o.put("pos", player.getCurrentPosition());
                o.put("dur", dur == C.TIME_UNSET ? 0 : dur);
                notifyListeners("pos", o);
            }
        }
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        // Aplikasi ditutup (diusap dari daftar aplikasi) saat ada transfer: onDestroy plugin bisa tidak terpanggil,
        // jadi pemutar dilepas di sini supaya decoder & memori tidak tertahan.
        Activity a = getActivity();
        if (a != null && a.isFinishing() && player != null) teardown(true);
    }

    @Override
    protected void handleOnDestroy() {
        teardown(false);
        super.handleOnDestroy();
    }
}
