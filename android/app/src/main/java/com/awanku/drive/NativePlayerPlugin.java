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
    // Episode berikutnya: nama video sesudahnya (null kalau tidak ada) dan apakah diputar otomatis
    private String nextName;
    private boolean autoNext;
    private boolean goNext;
    private View nextBox;
    private TextView nextText;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Runnable tick;
    private int prevOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;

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
        Activity a = getActivity();
        if (a == null) {
            call.reject("Aplikasi tidak aktif");
            return;
        }
        a.runOnUiThread(() -> {
            try {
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
        view.setShowSubtitleButton(true);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS);
        view.setKeepScreenOn(true);
        overlay.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Bilah atas: tombol kembali + nama file (ikut muncul/hilang bersama kontrol)
        LinearLayout top = new LinearLayout(a);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(4), dp(4), dp(16), dp(12));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xB3000000, 0x00000000 }));
        ImageButton back = new ImageButton(a);
        back.setImageResource(R.drawable.awk_back);
        back.setBackgroundColor(Color.TRANSPARENT);
        back.setContentDescription("Tutup pemutar");
        back.setPadding(dp(12), dp(12), dp(12), dp(12));
        back.setOnClickListener((v) -> teardown(true));
        top.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView title = new TextView(a);
        title.setText(name);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (nextName != null) {
            TextView nb = new TextView(a);
            nb.setText("Berikutnya  \u203A");
            nb.setTextColor(Color.WHITE);
            nb.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            nb.setPadding(dp(14), dp(8), dp(14), dp(8));
            GradientDrawable nbg = new GradientDrawable();
            nbg.setColor(0x33FFFFFF);
            nbg.setCornerRadius(dp(18));
            nb.setBackground(nbg);
            nb.setContentDescription("Putar video berikutnya: " + nextName);
            nb.setOnClickListener((v) -> playNext());
            LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            np.leftMargin = dp(8);
            top.addView(nb, np);
        }
        overlay.addView(top, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) (vis) -> top.setVisibility(vis));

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
        eb.addView(errText);
        Button retry = new Button(a);
        retry.setText("Coba lagi");
        retry.setOnClickListener((v) -> {
            if (player == null) return;
            errBox.setVisibility(View.GONE);
            player.prepare();
            player.play();
        });
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(12);
        eb.addView(retry, rp);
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

        // Poni/notch: geser kontrol supaya tidak tertutup
        ViewCompat.setOnApplyWindowInsetsListener(overlay, (v, ins) -> {
            Insets c = ins.getInsets(WindowInsetsCompat.Type.displayCutout());
            view.setPadding(c.left, 0, c.right, 0);
            top.setPadding(dp(4) + c.left, dp(4) + c.top, dp(16) + c.right, dp(12));
            return ins;
        });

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
            .build();
        player = new ExoPlayer.Builder(a, rf).setTrackSelector(ts).setLoadControl(lc).build();
        player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        player.setHandleAudioBecomingNoisy(true);

        DefaultExtractorsFactory ef = new DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true);
        MediaItem.Builder mb = new MediaItem.Builder()
            .setUri(Uri.parse("awk://file/" + Uri.encode(id) + "/" + Uri.encode(name)));
        MediaSource src;
        if (subs == null || subs.isEmpty()) {
            src = new ProgressiveMediaSource.Factory(() -> new TgDataSource(this, id, size), ef)
                .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(8))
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
            src = new DefaultMediaSourceFactory(() -> new DefaultDataSource(a, new TgDataSource(this, id, size)), ef)
                .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(8))
                .createMediaSource(mb.build());
        }
        player.setMediaSource(src);
        if (startMs > 0) player.seekTo(startMs);
        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException e) {
                if (errBox == null) return;
                errText.setText(message(e));
                errBox.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_READY && errBox != null) errBox.setVisibility(View.GONE);
                if (state == Player.STATE_ENDED) showNext();
            }

            @Override
            public void onVideoSizeChanged(VideoSize vs) {
                // Video melebar: putar ke mode lanskap (tetap ikut sensor, bisa dibalik)
                if (vs.width > 0 && vs.height > 0 && overlay != null) {
                    boolean wide = vs.width * vs.pixelWidthHeightRatio > vs.height;
                    Activity act = getActivity();
                    if (act != null) act.setRequestedOrientation(wide
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        : ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
                }
            }
        });
        view.setPlayer(player);
        player.prepare();
        player.play();

        prevOrientation = a.getRequestedOrientation();
        WindowInsetsControllerCompat ic = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView());
        ic.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        ic.hide(WindowInsetsCompat.Type.systemBars());

        if (a instanceof ComponentActivity) {
            backCb = new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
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
                return "Gagal mengambil video dari Telegram. Cek internet lalu coba lagi.";
        }
    }

    /** Tutup pemutar. Kalau `notify`, aplikasi web diberi tahu posisi terakhir (untuk lanjut nonton). */
    private void teardown(boolean notify) {
        Activity a = getActivity();
        String id = curId;
        boolean next = goNext;
        goNext = false;
        stopTick(false);
        nextBox = null;
        nextText = null;
        nextName = null;
        long pos = 0;
        long dur = 0;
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
                a.setRequestedOrientation(prevOrientation);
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

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (player != null) player.pause();
    }

    @Override
    protected void handleOnDestroy() {
        teardown(false);
        super.handleOnDestroy();
    }
}
