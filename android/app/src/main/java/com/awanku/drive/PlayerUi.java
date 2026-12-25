package com.awanku.drive;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.annotation.OptIn;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.ui.DefaultTimeBar;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import androidx.media3.ui.TimeBar;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Tampilan pemutar video bawaan bergaya modern (mirip pemutar Google Drive / YouTube):
 * video selalu di tengah, pas layar atau isi layar (cubit untuk ganti), ketuk dua kali kiri/kanan
 * untuk mundur/maju 10 detik, geser atas-bawah untuk kecerahan (kiri) dan volume (kanan),
 * kecepatan, subtitel, trek audio, kunci layar, putar layar, dan indikator memuat yang halus.
 */
@OptIn(markerClass = UnstableApi.class)
final class PlayerUi {

    interface Host {
        void close();

        void next();
    }

    private static final int HIDE_MS = 3500;
    private static final long SEEK_MS = 10_000;
    private static final float[] SPEEDS = { 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f };
    private static final int ACCENT = 0xFF8B96FF;
    private static final int PANEL = 0xF21F2026;

    private final Activity a;
    private final FrameLayout root;
    private final PlayerView view;
    private final Host host;
    private final boolean hasNext;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final SharedPreferences prefs;
    private final AudioManager audio;
    private ExoPlayer player;

    private FrameLayout ctl;
    private ImageView playIcon;
    private View playBtn;
    private DefaultTimeBar bar;
    private TextView posText, durText, speedBtn;
    private ImageView fitBtn, ccBtn, audioBtn;
    private View spinBox;
    private TextView spinText;
    private TextView flashL, flashR;
    private LinearLayout pill;
    private ImageView pillIcon;
    private TextView pillText;
    private View lockChip;
    private FrameLayout menu;

    private boolean shown = true, locked, scrubbing, remain, orientDone, released;
    private int resize;
    // Lapisan subtitel tetap (seperti YouTube): selalu seukuran video saat "Pas layar", jadi saat video
    // di-zoom / dicubit ke "Isi layar" yang membesar hanya videonya; posisi & ukuran subtitel tidak berubah.
    private AspectRatioFrameLayout subFrame;
    // Subtitel dinaikkan, untuk video yang sudah punya teks menempel di gambarnya (hardsub)
    private static final float SUB_UP_LINE = 0.8f;
    private boolean subUp;
    private long bufferingSince;
    private long lastSeekAt;
    private int seekSide;
    private int seekSum;
    private float origBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;

    private final Runnable hider = () -> {
        if (player != null && player.isPlaying() && !scrubbing && menu == null) setShown(false, true);
    };
    private final Runnable progress = new Runnable() {
        @Override
        public void run() {
            update();
            ui.postDelayed(this, 250);
        }
    };
    private final Runnable showSpin = () -> {
        if (spinBox == null) return;
        fade(spinBox, true);
        if (playBtn != null) playBtn.setVisibility(View.INVISIBLE);
    };
    private final Runnable pillOff = () -> {
        if (pill != null) fade(pill, false);
    };
    private final Runnable flashOff = () -> {
        if (flashL != null) fade(flashL, false);
        if (flashR != null) fade(flashR, false);
        seekSum = 0;
    };
    private final Runnable chipOff = () -> {
        if (lockChip != null) fade(lockChip, false);
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int state) {
            onState();
        }

        @Override
        public void onIsPlayingChanged(boolean playing) {
            onState();
        }

        @Override
        public void onPlayWhenReadyChanged(boolean pwr, int reason) {
            onState();
        }

        @Override
        public void onPlayerError(PlaybackException e) {
            bufferingSince = 0;
            ui.removeCallbacks(showSpin);
            if (spinBox != null) spinBox.setVisibility(View.GONE);
            if (playBtn != null) playBtn.setVisibility(View.VISIBLE);
            setShown(true, false);
        }

        @Override
        public void onCues(CueGroup group) {
            // PlayerView sudah menampilkan baris ini di posisi asli; kalau dinaikkan, timpa dengan posisi baru
            if (subUp) showCues(group);
        }

        @Override
        public void onTracksChanged(Tracks tracks) {
            refreshTrackButtons();
        }

        @Override
        public void onVideoSizeChanged(VideoSize vs) {
            orient(vs);
            fitSubs(vs);
        }

        @Override
        public void onPlaybackParametersChanged(PlaybackParameters p) {
            if (speedBtn != null) speedBtn.setText(speedShort(p.speed));
        }
    };

    PlayerUi(Activity a, FrameLayout root, PlayerView view, String title, boolean hasNext, Host host) {
        this.a = a;
        this.root = root;
        this.view = view;
        this.host = host;
        this.hasNext = hasNext;
        this.prefs = a.getSharedPreferences("awk_player", Context.MODE_PRIVATE);
        this.audio = (AudioManager) a.getSystemService(Context.AUDIO_SERVICE);
        this.origBrightness = a.getWindow().getAttributes().screenBrightness;

        view.setUseController(false);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
        resize = prefs.getInt("resize", AspectRatioFrameLayout.RESIZE_MODE_FIT) == AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            : AspectRatioFrameLayout.RESIZE_MODE_FIT;
        view.setResizeMode(resize);
        SubtitleView sv = view.getSubtitleView();
        if (sv != null) {
            detachSubs(sv);
            sv.setStyle(new CaptionStyleCompat(Color.WHITE, Color.TRANSPARENT, Color.TRANSPARENT,
                CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, Typeface.create("sans-serif-medium", Typeface.NORMAL)));
            sv.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * 1.08f);
            // Warna & ukuran bawaan file .ass diabaikan: sebagian file memakai huruf hitam yang tidak terbaca
            sv.setApplyEmbeddedStyles(false);
            sv.setApplyEmbeddedFontSizes(false);
            subUp = prefs.getBoolean("subUp", false);
        }

        buildGestures();
        buildFlash();
        buildSpinner();
        buildControls(title);
        buildPill();
        buildLockChip();

        // Poni/notch: hanya kontrol yang digeser, videonya tetap di tengah layar
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, ins) -> {
            Insets c = ins.getInsets(WindowInsetsCompat.Type.displayCutout());
            if (ctl != null) ctl.setPadding(c.left, c.top, c.right, c.bottom);
            if (lockChip != null) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) lockChip.getLayoutParams();
                lp.bottomMargin = dp(28) + c.bottom;
                lockChip.setLayoutParams(lp);
            }
            return ins;
        });
    }

    void attach(ExoPlayer p) {
        player = p;
        p.addListener(listener);
        speedBtn.setText(speedShort(p.getPlaybackParameters().speed));
        ui.post(progress);
        onState();
        refreshTrackButtons();
    }

    /** true kalau tombol kembali sudah ditangani (tutup menu / layar terkunci). */
    boolean onBack() {
        if (menu != null) {
            closeMenu();
            return true;
        }
        if (locked) {
            showLockChip();
            return true;
        }
        return false;
    }

    void release() {
        released = true;
        ui.removeCallbacksAndMessages(null);
        if (player != null) player.removeListener(listener);
        player = null;
        WindowManager.LayoutParams lp = a.getWindow().getAttributes();
        if (lp.screenBrightness != origBrightness) {
            lp.screenBrightness = origBrightness;
            a.getWindow().setAttributes(lp);
        }
    }

    // ---------- bangun tampilan ----------

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, a.getResources().getDisplayMetrics()));
    }

    private Drawable ripple(boolean round) {
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.WHITE);
        if (round) mask.setShape(GradientDrawable.OVAL);
        else mask.setCornerRadius(dp(12));
        return new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), null, mask);
    }

    private static GradientDrawable rounded(int color, float radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radius);
        return g;
    }

    private ImageView iconBtn(int res, String desc, View.OnClickListener l) {
        ImageView b = new ImageView(a);
        b.setImageResource(res);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        b.setContentDescription(desc);
        b.setBackground(ripple(true));
        b.setClickable(true);
        b.setFocusable(true);
        b.setOnClickListener((v) -> {
            l.onClick(v);
            poke();
        });
        return b;
    }

    private TextView text(float sp, int color) {
        TextView t = new TextView(a);
        t.setTextColor(color);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setIncludeFontPadding(false);
        return t;
    }

    private void buildGestures() {
        View g = new View(a);
        root.addView(g, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        final boolean[] multi = { false };
        final GestureDetector gd = new GestureDetector(a, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }

            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (multi[0]) return true;
                if (locked) {
                    showLockChip();
                    return true;
                }
                if (menu != null) return true;
                setShown(!shown, true);
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (multi[0] || locked || player == null) return true;
                float w = g.getWidth();
                if (e.getX() < w * 0.35f) seekBy(-1);
                else if (e.getX() > w * 0.65f) seekBy(1);
                else togglePlay();
                return true;
            }
        });
        final ScaleGestureDetector sd = new ScaleGestureDetector(a, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            float total = 1f;

            @Override
            public boolean onScaleBegin(ScaleGestureDetector d) {
                total = 1f;
                return !locked;
            }

            @Override
            public boolean onScale(ScaleGestureDetector d) {
                total *= d.getScaleFactor();
                return true;
            }

            @Override
            public void onScaleEnd(ScaleGestureDetector d) {
                if (total > 1.08f) setResize(AspectRatioFrameLayout.RESIZE_MODE_ZOOM, true);
                else if (total < 0.92f) setResize(AspectRatioFrameLayout.RESIZE_MODE_FIT, true);
            }
        });

        // Geser atas-bawah: kiri = kecerahan, kanan = volume
        final float[] down = new float[2];
        final int[] mode = { 0 }; // 0 belum, 1 kecerahan, 2 volume, -1 bukan geser
        final float[] startVal = { 0f };
        final int slop = dp(18);
        g.setOnTouchListener((v, e) -> {
            int act = e.getActionMasked();
            if (act == MotionEvent.ACTION_DOWN) {
                multi[0] = false;
                down[0] = e.getX();
                down[1] = e.getY();
                // Pinggir atas/bawah dipakai sistem (tarik bilah status/navigasi)
                mode[0] = (e.getY() < dp(48) || e.getY() > v.getHeight() - dp(48)) ? -1 : 0;
            } else if (act == MotionEvent.ACTION_POINTER_DOWN) {
                multi[0] = true;
                mode[0] = -1;
            }
            sd.onTouchEvent(e);
            if (act == MotionEvent.ACTION_MOVE && !multi[0] && !locked && mode[0] >= 0) {
                float dx = e.getX() - down[0];
                float dy = e.getY() - down[1];
                if (mode[0] == 0 && Math.abs(dy) > slop && Math.abs(dy) > Math.abs(dx) * 1.5f) {
                    mode[0] = down[0] < v.getWidth() / 2f ? 1 : 2;
                    startVal[0] = mode[0] == 1 ? brightness() : volumeFrac();
                    down[1] = e.getY();
                    MotionEvent c = MotionEvent.obtain(e);
                    c.setAction(MotionEvent.ACTION_CANCEL);
                    gd.onTouchEvent(c);
                    c.recycle();
                    return true;
                } else if (mode[0] == 0 && Math.abs(dx) > slop * 2) {
                    mode[0] = -1;
                }
                if (mode[0] > 0) {
                    float f = Math.max(0f, Math.min(1f, startVal[0] - dy / (v.getHeight() * 0.7f)));
                    if (mode[0] == 1) setBrightness(f);
                    else setVolume(f);
                    return true;
                }
            }
            if (mode[0] > 0 && (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL)) {
                mode[0] = 0;
                return true;
            }
            if (mode[0] <= 0) gd.onTouchEvent(e);
            return true;
        });
    }

    private void buildFlash() {
        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        float big = dp(600);
        flashL = text(15, Color.WHITE);
        flashL.setGravity(Gravity.CENTER);
        GradientDrawable lb = new GradientDrawable();
        lb.setColor(0x2EFFFFFF);
        lb.setCornerRadii(new float[] { 0, 0, big, big, big, big, 0, 0 });
        flashL.setBackground(lb);
        flashL.setVisibility(View.GONE);
        flashR = text(15, Color.WHITE);
        flashR.setGravity(Gravity.CENTER);
        GradientDrawable rb = new GradientDrawable();
        rb.setColor(0x2EFFFFFF);
        rb.setCornerRadii(new float[] { big, big, 0, 0, 0, 0, big, big });
        flashR.setBackground(rb);
        flashR.setVisibility(View.GONE);
        row.addView(flashL, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.36f));
        row.addView(new View(a), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.28f));
        row.addView(flashR, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.36f));
        root.addView(row, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void buildSpinner() {
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        FrameLayout ring = new FrameLayout(a);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(0x66000000);
        ring.setBackground(bg);
        ProgressBar pb = new ProgressBar(a);
        pb.setIndeterminate(true);
        pb.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
        ring.addView(pb, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        box.addView(ring, new LinearLayout.LayoutParams(dp(68), dp(68)));
        spinText = text(13, 0xE6FFFFFF);
        spinText.setPadding(dp(12), dp(6), dp(12), dp(6));
        spinText.setBackground(rounded(0x80000000, dp(14)));
        spinText.setVisibility(View.GONE);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = dp(12);
        box.addView(spinText, tp);
        box.setVisibility(View.GONE);
        spinBox = box;
        // Ruang teks di bawah lingkaran: geser ke atas setengahnya supaya lingkarannya tetap di tengah layar
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(box, lp);
        box.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> v.setTranslationY((v.getHeight() - dp(68)) / 2f));
    }

    private void buildControls(String title) {
        ctl = new FrameLayout(a);
        ctl.setBackgroundColor(0x33000000);

        View st = new View(a);
        st.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xB3000000, 0x00000000 }));
        ctl.addView(st, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(120), Gravity.TOP));
        View sb = new View(a);
        sb.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xC0000000, 0x00000000 }));
        ctl.addView(sb, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(140), Gravity.BOTTOM));

        // Bilah atas: kembali, judul, subtitel, audio, kecepatan, ukuran, putar layar
        LinearLayout top = new LinearLayout(a);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(4), dp(6), dp(6), dp(6));
        top.addView(iconBtn(R.drawable.awk_back, "Tutup pemutar", (v) -> host.close()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView t = text(16, Color.WHITE);
        t.setText(title);
        t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        t.setPadding(dp(4), 0, dp(8), 0);
        top.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        ccBtn = iconBtn(R.drawable.awk_cc, "Subtitel", (v) -> openTracks(C.TRACK_TYPE_TEXT));
        top.addView(ccBtn, new LinearLayout.LayoutParams(dp(48), dp(48)));
        audioBtn = iconBtn(R.drawable.awk_audio, "Trek audio", (v) -> openTracks(C.TRACK_TYPE_AUDIO));
        top.addView(audioBtn, new LinearLayout.LayoutParams(dp(48), dp(48)));
        speedBtn = text(13, Color.WHITE);
        speedBtn.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        speedBtn.setGravity(Gravity.CENTER);
        speedBtn.setMinWidth(dp(44));
        speedBtn.setPadding(dp(10), dp(6), dp(10), dp(6));
        GradientDrawable sp = rounded(0x00000000, dp(14));
        sp.setStroke(dp(1.5f), 0xCCFFFFFF);
        speedBtn.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), sp, null));
        speedBtn.setContentDescription("Kecepatan putar");
        speedBtn.setOnClickListener((v) -> {
            openSpeed();
            poke();
        });
        LinearLayout.LayoutParams spl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        spl.leftMargin = dp(4);
        spl.rightMargin = dp(4);
        top.addView(speedBtn, spl);
        fitBtn = iconBtn(R.drawable.awk_zoom, "Isi layar", (v) -> setResize(
            resize == AspectRatioFrameLayout.RESIZE_MODE_ZOOM ? AspectRatioFrameLayout.RESIZE_MODE_FIT : AspectRatioFrameLayout.RESIZE_MODE_ZOOM, true));
        top.addView(fitBtn, new LinearLayout.LayoutParams(dp(48), dp(48)));
        top.addView(iconBtn(R.drawable.awk_rotate, "Putar layar", (v) -> rotate()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        ctl.addView(top, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));
        updateFitIcon();

        // Tengah: mundur 10, putar/jeda, maju 10
        LinearLayout mid = new LinearLayout(a);
        mid.setOrientation(LinearLayout.HORIZONTAL);
        mid.setGravity(Gravity.CENTER);
        mid.addView(skipBtn(-1), new LinearLayout.LayoutParams(dp(60), dp(60)));
        FrameLayout pb = new FrameLayout(a);
        GradientDrawable pbg = new GradientDrawable();
        pbg.setShape(GradientDrawable.OVAL);
        pbg.setColor(0x59000000);
        GradientDrawable pmask = new GradientDrawable();
        pmask.setShape(GradientDrawable.OVAL);
        pmask.setColor(Color.WHITE);
        pb.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), pbg, pmask));
        pb.setClickable(true);
        pb.setFocusable(true);
        pb.setContentDescription("Putar atau jeda");
        playIcon = new ImageView(a);
        playIcon.setImageResource(R.drawable.awk_pause);
        pb.addView(playIcon, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        pb.setOnClickListener((v) -> {
            togglePlay();
            poke();
        });
        playBtn = pb;
        LinearLayout.LayoutParams pbl = new LinearLayout.LayoutParams(dp(76), dp(76));
        pbl.leftMargin = dp(40);
        pbl.rightMargin = dp(40);
        mid.addView(pb, pbl);
        mid.addView(skipBtn(1), new LinearLayout.LayoutParams(dp(60), dp(60)));
        ctl.addView(mid, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // Bawah: kunci, waktu, bilah putar, durasi, berikutnya
        LinearLayout bot = new LinearLayout(a);
        bot.setOrientation(LinearLayout.HORIZONTAL);
        bot.setGravity(Gravity.CENTER_VERTICAL);
        bot.setPadding(dp(4), 0, dp(4), dp(10));
        bot.addView(iconBtn(R.drawable.awk_lock, "Kunci layar", (v) -> lock()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        posText = text(13, Color.WHITE);
        posText.setText("0:00");
        posText.setPadding(dp(4), 0, dp(6), 0);
        bot.addView(posText);
        bar = new DefaultTimeBar(a);
        bar.setPlayedColor(ACCENT);
        bar.setScrubberColor(ACCENT);
        bar.setBufferedColor(0x99FFFFFF);
        bar.setUnplayedColor(0x40FFFFFF);
        bar.setKeyTimeIncrement(SEEK_MS);
        bar.addListener(new TimeBar.OnScrubListener() {
            @Override
            public void onScrubStart(TimeBar tb, long p) {
                scrubbing = true;
                ui.removeCallbacks(hider);
                posText.setText(fmt(p));
                showPill(0, fmt(p) + "  /  " + fmt(duration()));
            }

            @Override
            public void onScrubMove(TimeBar tb, long p) {
                posText.setText(fmt(p));
                showPill(0, fmt(p) + "  /  " + fmt(duration()));
            }

            @Override
            public void onScrubStop(TimeBar tb, long p, boolean canceled) {
                scrubbing = false;
                if (!canceled && player != null) player.seekTo(p);
                scheduleHide();
            }
        });
        bot.addView(bar, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        durText = text(13, 0xCCFFFFFF);
        durText.setText("--:--");
        durText.setPadding(dp(6), dp(10), dp(8), dp(10));
        durText.setContentDescription("Ketuk untuk ganti durasi / sisa waktu");
        durText.setOnClickListener((v) -> {
            remain = !remain;
            update();
            poke();
        });
        bot.addView(durText);
        if (hasNext) bot.addView(iconBtn(R.drawable.awk_next, "Video berikutnya", (v) -> host.next()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        ctl.addView(bot, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        root.addView(ctl, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private View skipBtn(int dir) {
        FrameLayout f = new FrameLayout(a);
        f.setBackground(ripple(true));
        f.setClickable(true);
        f.setFocusable(true);
        f.setContentDescription(dir < 0 ? "Mundur 10 detik" : "Maju 10 detik");
        ImageView i = new ImageView(a);
        i.setImageResource(R.drawable.awk_replay);
        if (dir > 0) i.setScaleX(-1f);
        f.addView(i, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        TextView n = text(10, Color.WHITE);
        n.setText("10");
        n.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        FrameLayout.LayoutParams np = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        np.topMargin = dp(3);
        f.addView(n, np);
        f.setOnClickListener((v) -> {
            seekBy(dir);
            poke();
        });
        return f;
    }

    private void buildPill() {
        pill = new LinearLayout(a);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setPadding(dp(14), dp(8), dp(16), dp(8));
        pill.setBackground(rounded(0xD9202126, dp(20)));
        pillIcon = new ImageView(a);
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(dp(20), dp(20));
        ip.rightMargin = dp(8);
        pill.addView(pillIcon, ip);
        pillText = text(14, Color.WHITE);
        pillText.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        pill.addView(pillText);
        pill.setVisibility(View.GONE);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        lp.topMargin = dp(64);
        root.addView(pill, lp);
    }

    private void buildLockChip() {
        LinearLayout c = new LinearLayout(a);
        c.setOrientation(LinearLayout.HORIZONTAL);
        c.setGravity(Gravity.CENTER_VERTICAL);
        c.setPadding(dp(14), dp(10), dp(18), dp(10));
        c.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), rounded(0xE6202126, dp(24)), null));
        ImageView i = new ImageView(a);
        i.setImageResource(R.drawable.awk_lock);
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(dp(20), dp(20));
        ip.rightMargin = dp(8);
        c.addView(i, ip);
        TextView t = text(14, Color.WHITE);
        t.setText("Layar terkunci · ketuk untuk buka");
        c.addView(t);
        c.setClickable(true);
        c.setOnClickListener((v) -> unlock());
        c.setVisibility(View.GONE);
        lockChip = c;
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        lp.bottomMargin = dp(28);
        root.addView(c, lp);
    }

    // ---------- perilaku ----------

    private static void fade(View v, boolean in) {
        v.animate().cancel();
        if (in) {
            if (v.getVisibility() != View.VISIBLE) {
                v.setAlpha(0f);
                v.setVisibility(View.VISIBLE);
            }
            v.animate().alpha(1f).setDuration(180).start();
        } else if (v.getVisibility() == View.VISIBLE) {
            v.animate().alpha(0f).setDuration(220).withEndAction(() -> v.setVisibility(View.GONE)).start();
        }
    }

    private void setShown(boolean on, boolean anim) {
        if (released || ctl == null) return;
        if (locked && on) return;
        shown = on;
        if (anim) fade(ctl, on);
        else {
            ctl.animate().cancel();
            ctl.setAlpha(1f);
            ctl.setVisibility(on ? View.VISIBLE : View.GONE);
        }
        SubtitleView sv = view.getSubtitleView();
        if (sv != null) sv.setBottomPaddingFraction(on ? 0.2f : SubtitleView.DEFAULT_BOTTOM_PADDING_FRACTION);
        if (on) {
            update();
            scheduleHide();
        } else {
            ui.removeCallbacks(hider);
        }
    }

    private void scheduleHide() {
        ui.removeCallbacks(hider);
        if (player != null && player.isPlaying()) ui.postDelayed(hider, HIDE_MS);
    }

    private void poke() {
        if (shown) scheduleHide();
    }

    private void togglePlay() {
        if (player == null) return;
        int s = player.getPlaybackState();
        if (s == Player.STATE_ENDED) {
            player.seekTo(0);
            player.play();
        } else if (s == Player.STATE_IDLE) {
            player.prepare();
            player.play();
        } else if (player.getPlayWhenReady()) {
            player.pause();
            setShown(true, true);
        } else {
            player.play();
        }
    }

    private long duration() {
        long d = player == null ? C.TIME_UNSET : player.getDuration();
        return d == C.TIME_UNSET ? 0 : d;
    }

    private void seekBy(int dir) {
        if (player == null) return;
        long dur = duration();
        long t = player.getCurrentPosition() + dir * SEEK_MS;
        if (t < 0) t = 0;
        if (dur > 0 && t > dur) t = dur;
        player.seekTo(t);
        long now = SystemClock.elapsedRealtime();
        if (seekSide != dir || now - lastSeekAt > 900) seekSum = 0;
        seekSide = dir;
        lastSeekAt = now;
        seekSum += 10;
        TextView show = dir < 0 ? flashL : flashR;
        TextView other = dir < 0 ? flashR : flashL;
        other.setVisibility(View.GONE);
        show.setText(dir < 0 ? "\u00AB  " + seekSum + " detik" : seekSum + " detik  \u00BB");
        fade(show, true);
        ui.removeCallbacks(flashOff);
        ui.postDelayed(flashOff, 750);
        update();
    }

    private void onState() {
        if (player == null || released) return;
        int s = player.getPlaybackState();
        boolean buffering = s == Player.STATE_BUFFERING && player.getPlayerError() == null;
        if (buffering) {
            if (bufferingSince == 0) {
                bufferingSince = SystemClock.elapsedRealtime();
                ui.removeCallbacks(showSpin);
                ui.postDelayed(showSpin, 250);
            }
        } else {
            bufferingSince = 0;
            ui.removeCallbacks(showSpin);
            if (spinBox.getVisibility() == View.VISIBLE) fade(spinBox, false);
            playBtn.setVisibility(View.VISIBLE);
        }
        if (s == Player.STATE_ENDED) {
            playIcon.setImageResource(R.drawable.awk_replay);
            playBtn.setContentDescription("Putar ulang");
            setShown(true, false);
        } else {
            boolean pwr = player.getPlayWhenReady();
            playIcon.setImageResource(pwr ? R.drawable.awk_pause : R.drawable.awk_play);
            playBtn.setContentDescription(pwr ? "Jeda" : "Putar");
        }
        if (player.isPlaying()) {
            if (shown) scheduleHide();
        } else {
            ui.removeCallbacks(hider);
        }
    }

    private void update() {
        if (player == null || released) return;
        long dur = duration();
        long pos = player.getCurrentPosition();
        bar.setDuration(dur);
        bar.setBufferedPosition(player.getBufferedPosition());
        if (!scrubbing) {
            bar.setPosition(pos);
            posText.setText(fmt(pos));
        }
        durText.setText(dur <= 0 ? "--:--" : remain ? "-" + fmt(Math.max(0, dur - pos)) : fmt(dur));
        if (bufferingSince > 0) {
            long w = SystemClock.elapsedRealtime() - bufferingSince;
            spinText.setText(w > 12_000 ? "Koneksi lambat, masih mengambil\u2026" : "Mengambil video\u2026");
            spinText.setVisibility(w > 1800 ? View.VISIBLE : View.GONE);
        } else {
            spinText.setVisibility(View.GONE);
        }
    }

    static String fmt(long ms) {
        long s = Math.max(0, ms) / 1000;
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return h > 0 ? String.format(Locale.US, "%d:%02d:%02d", h, m, sec) : String.format(Locale.US, "%d:%02d", m, sec);
    }

    private void showPill(int icon, String txt) {
        if (icon == 0) pillIcon.setVisibility(View.GONE);
        else {
            pillIcon.setImageResource(icon);
            pillIcon.setVisibility(View.VISIBLE);
        }
        pillText.setText(txt);
        fade(pill, true);
        ui.removeCallbacks(pillOff);
        ui.postDelayed(pillOff, 1100);
    }

    private void setResize(int mode, boolean announce) {
        resize = mode;
        view.setResizeMode(mode);
        prefs.edit().putInt("resize", mode).apply();
        updateFitIcon();
        updateHardsub();
        if (announce) showPill(mode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM ? R.drawable.awk_zoom : R.drawable.awk_fit,
            mode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM ? "Isi layar" : "Pas layar");
    }

    private void updateFitIcon() {
        if (fitBtn == null) return;
        boolean zoom = resize == AspectRatioFrameLayout.RESIZE_MODE_ZOOM;
        fitBtn.setImageResource(zoom ? R.drawable.awk_fit : R.drawable.awk_zoom);
        fitBtn.setContentDescription(zoom ? "Pas layar" : "Isi layar");
    }

    private boolean landscape() {
        return a.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
    }

    private void rotate() {
        orientDone = true;
        a.setRequestedOrientation(landscape() ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
    }

    /** Video melebar: langsung layar penuh mendatar (tetap ikut sensor, bisa dibalik). */
    /**
     * Pindahkan SubtitleView keluar dari bingkai video PlayerView (bingkai itu ikut membesar melewati layar
     * saat mode "Isi layar", sehingga subtitel ikut membesar dan terpotong di bawah) ke lapisan sendiri
     * yang selalu memakai ukuran "Pas layar".
     */
    private void detachSubs(SubtitleView sv) {
        if (!(sv.getParent() instanceof ViewGroup)) return;
        ViewGroup old = (ViewGroup) sv.getParent();
        old.removeView(sv);
        subFrame = new AspectRatioFrameLayout(a);
        subFrame.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        subFrame.setClickable(false);
        subFrame.setFocusable(false);
        subFrame.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // Tepat di atas bingkai video, di bawah kontrol & lapisan lain
        int at = view.indexOfChild(old);
        if (at < 0) at = view.indexOfChild((View) old.getParent());
        view.addView(subFrame, at < 0 ? 0 : at + 1,
            new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
    }

    private void fitSubs(VideoSize vs) {
        if (subFrame == null || vs.width <= 0 || vs.height <= 0) return;
        subFrame.setAspectRatio(vs.width * vs.pixelWidthHeightRatio / vs.height);
    }

    private void orient(VideoSize vs) {
        if (orientDone || vs.width <= 0 || vs.height <= 0) return;
        orientDone = true;
        boolean wide = vs.width * vs.pixelWidthHeightRatio > vs.height;
        a.setRequestedOrientation(wide ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
    }

    private void lock() {
        locked = true;
        closeMenu();
        setShown(false, true);
        showLockChip();
    }

    private void unlock() {
        locked = false;
        ui.removeCallbacks(chipOff);
        if (lockChip != null) lockChip.setVisibility(View.GONE);
        setShown(true, true);
    }

    private void showLockChip() {
        fade(lockChip, true);
        ui.removeCallbacks(chipOff);
        ui.postDelayed(chipOff, 2500);
    }

    // ---------- kecerahan & volume ----------

    private float brightness() {
        float b = a.getWindow().getAttributes().screenBrightness;
        if (b >= 0) return b;
        try {
            return Settings.System.getInt(a.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS) / 255f;
        } catch (Throwable t) {
            return 0.5f;
        }
    }

    private void setBrightness(float f) {
        WindowManager.LayoutParams lp = a.getWindow().getAttributes();
        lp.screenBrightness = Math.max(0.01f, f);
        a.getWindow().setAttributes(lp);
        showPill(R.drawable.awk_bright, "Kecerahan " + Math.round(f * 100) + "%");
    }

    private float volumeFrac() {
        int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        return max <= 0 ? 0 : audio.getStreamVolume(AudioManager.STREAM_MUSIC) / (float) max;
    }

    private void setVolume(float f) {
        int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        int v = Math.round(f * max);
        try {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, v, 0);
        } catch (SecurityException ignored) {
            // Mode Jangan Ganggu bisa menolak perubahan volume
        }
        showPill(R.drawable.awk_volume, "Volume " + (max <= 0 ? 0 : Math.round(v * 100f / max)) + "%");
    }

    // ---------- menu (kecepatan, subtitel, audio) ----------

    private interface Pick {
        void on(int index);
    }

    private static String speedShort(float s) {
        return speedLabel(s).replace("Normal", "1x");
    }

    private static String speedLabel(float s) {
        if (Math.abs(s - 1f) < 0.01f) return "Normal";
        String t = Math.abs(s - Math.round(s)) < 0.01f ? String.valueOf(Math.round(s)) : String.valueOf(s);
        return t.replace('.', ',') + "x";
    }

    private void openSpeed() {
        if (player == null) return;
        float cur = player.getPlaybackParameters().speed;
        List<String> labels = new ArrayList<>();
        int sel = -1;
        for (int i = 0; i < SPEEDS.length; i++) {
            labels.add(speedLabel(SPEEDS[i]));
            if (Math.abs(SPEEDS[i] - cur) < 0.01f) sel = i;
        }
        showMenu("Kecepatan putar", labels, sel, (i) -> {
            if (player != null) player.setPlaybackSpeed(SPEEDS[i]);
        });
    }

    private static final class Opt {
        final String label;
        final Tracks.Group group;
        final int index;
        final boolean selected;

        Opt(String label, Tracks.Group group, int index, boolean selected) {
            this.label = label;
            this.group = group;
            this.index = index;
            this.selected = selected;
        }
    }

    private List<Opt> tracks(int type) {
        List<Opt> out = new ArrayList<>();
        if (player == null) return out;
        int n = 0;
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != type) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                n++;
                out.add(new Opt(trackLabel(g.getTrackFormat(i), type, n), g, i, g.isTrackSelected(i)));
            }
        }
        return out;
    }

    private static String trackLabel(Format f, int type, int n) {
        StringBuilder s = new StringBuilder();
        if (f.label != null && !f.label.trim().isEmpty()) s.append(f.label.trim());
        String lang = f.language;
        if (lang != null && !lang.isEmpty() && !"und".equals(lang)) {
            String d = Locale.forLanguageTag(lang).getDisplayLanguage(Locale.forLanguageTag("id"));
            if (d == null || d.isEmpty()) d = lang;
            if (s.length() == 0) s.append(d);
            else if (!s.toString().toLowerCase(Locale.ROOT).contains(d.toLowerCase(Locale.ROOT))) s.append(" \u00B7 ").append(d);
        }
        if (type == C.TRACK_TYPE_AUDIO && f.channelCount > 0) {
            String ch = f.channelCount == 1 ? "Mono" : f.channelCount == 2 ? "Stereo" : f.channelCount == 6 ? "5.1" : f.channelCount == 8 ? "7.1" : f.channelCount + " kanal";
            if (s.length() > 0) s.append(" \u00B7 ");
            s.append(ch);
        }
        if (s.length() == 0) s.append(type == C.TRACK_TYPE_TEXT ? "Subtitel " : "Audio ").append(n);
        return s.toString();
    }

    private void refreshTrackButtons() {
        if (player == null || ccBtn == null) return;
        ccBtn.setVisibility(tracks(C.TRACK_TYPE_TEXT).isEmpty() ? View.GONE : View.VISIBLE);
        audioBtn.setVisibility(tracks(C.TRACK_TYPE_AUDIO).size() < 2 ? View.GONE : View.VISIBLE);
        boolean subOn = false;
        for (Opt o : tracks(C.TRACK_TYPE_TEXT)) subOn |= o.selected;
        ccBtn.setAlpha(subOn ? 1f : 0.55f);
        updateHardsub();
    }

    /**
     * Subtitel hasil baca hardsub ("Indonesia (hardsub)", file .hardsub.srt) hanya tampil saat layar di-zoom: tanpa zoom
     * tulisan aslinya sudah terlihat di gambar, jadi kalau ikut tampil teksnya dobel.
     */
    private void updateHardsub() {
        SubtitleView sv = view.getSubtitleView();
        if (sv == null || player == null) return;
        boolean hard = false;
        for (Opt o : tracks(C.TRACK_TYPE_TEXT)) {
            if (!o.selected) continue;
            Format f = o.group.getTrackFormat(o.index);
            hard |= f.label != null && f.label.toLowerCase(Locale.ROOT).contains("(hardsub)");
        }
        sv.setVisibility(hard && resize != AspectRatioFrameLayout.RESIZE_MODE_ZOOM ? View.INVISIBLE : View.VISIBLE);
    }

    /** Tampilkan baris subtitel; baris di bawah layar dinaikkan kalau dipilih. Teks di atas/tengah tidak digeser. */
    private void showCues(CueGroup group) {
        SubtitleView sv = view.getSubtitleView();
        if (sv == null) return;
        if (!subUp) {
            sv.setCues(group.cues);
            return;
        }
        List<Cue> out = new ArrayList<>();
        for (Cue c : group.cues) {
            boolean text = c.text != null && c.bitmap == null;
            boolean bottom = c.line == Cue.DIMEN_UNSET || (c.lineType == Cue.LINE_TYPE_FRACTION && c.line > SUB_UP_LINE);
            out.add(text && bottom
                ? c.buildUpon().setLine(SUB_UP_LINE, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_END).build()
                : c);
        }
        sv.setCues(out);
    }

    private void openTracks(int type) {
        if (player == null) return;
        final List<Opt> list = tracks(type);
        if (list.isEmpty()) return;
        final boolean text = type == C.TRACK_TYPE_TEXT;
        List<String> labels = new ArrayList<>();
        int sel = -1;
        if (text) {
            labels.add("Mati");
            sel = 0;
        }
        for (int i = 0; i < list.size(); i++) {
            labels.add(list.get(i).label);
            if (list.get(i).selected) sel = i + (text ? 1 : 0);
        }
        if (text) labels.add(subUp ? "Turunkan posisi subtitel" : "Naikkan posisi subtitel");
        showMenu(text ? "Subtitel" : "Trek audio", labels, sel, (i) -> {
            if (player == null) return;
            if (text && i == list.size() + 1) {
                subUp = !subUp;
                prefs.edit().putBoolean("subUp", subUp).apply();
                showCues(player.getCurrentCues());
                return;
            }
            TrackSelectionParameters.Builder b = player.getTrackSelectionParameters().buildUpon();
            int k = text ? i - 1 : i;
            if (k < 0) {
                b.setTrackTypeDisabled(type, true);
            } else {
                Opt o = list.get(k);
                b.setTrackTypeDisabled(type, false).setOverrideForType(new TrackSelectionOverride(o.group.getMediaTrackGroup(), o.index));
            }
            player.setTrackSelectionParameters(b.build());
        });
    }

    private void showMenu(String title, List<String> labels, int selected, Pick pick) {
        closeMenu();
        ui.removeCallbacks(hider);
        FrameLayout m = new FrameLayout(a);
        m.setBackgroundColor(0x59000000);
        m.setClickable(true);
        m.setOnClickListener((v) -> closeMenu());

        LinearLayout card = new LinearLayout(a);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(0, dp(14), 0, dp(8));
        card.setBackground(rounded(PANEL, dp(20)));
        card.setClickable(true);
        TextView h = text(13, 0xB3FFFFFF);
        h.setText(title);
        h.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        h.setPadding(dp(20), 0, dp(20), dp(8));
        card.addView(h);
        ScrollView sc = new ScrollView(a);
        LinearLayout rows = new LinearLayout(a);
        rows.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; i < labels.size(); i++) {
            final int idx = i;
            LinearLayout r = new LinearLayout(a);
            r.setOrientation(LinearLayout.HORIZONTAL);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setPadding(dp(16), 0, dp(20), 0);
            r.setMinimumHeight(dp(48));
            GradientDrawable mask = new GradientDrawable();
            mask.setColor(Color.WHITE);
            r.setBackground(new RippleDrawable(ColorStateList.valueOf(0x26FFFFFF), null, mask));
            r.setClickable(true);
            ImageView ck = new ImageView(a);
            ck.setImageResource(R.drawable.awk_check);
            ck.setImageTintList(ColorStateList.valueOf(ACCENT));
            ck.setVisibility(i == selected ? View.VISIBLE : View.INVISIBLE);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(dp(20), dp(20));
            cp.rightMargin = dp(14);
            r.addView(ck, cp);
            TextView lt = text(15, i == selected ? Color.WHITE : 0xE6FFFFFF);
            lt.setText(labels.get(i));
            lt.setPadding(0, dp(12), 0, dp(12));
            if (i == selected) lt.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            r.addView(lt, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            r.setOnClickListener((v) -> {
                pick.on(idx);
                closeMenu();
            });
            rows.addView(r);
        }
        sc.addView(rows);
        card.addView(sc, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout.LayoutParams lp;
        if (landscape()) {
            lp = new FrameLayout.LayoutParams(dp(300), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.END | Gravity.CENTER_VERTICAL);
            lp.rightMargin = dp(16);
            lp.topMargin = dp(16);
            lp.bottomMargin = dp(16);
        } else {
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
            lp.leftMargin = dp(8);
            lp.rightMargin = dp(8);
            lp.bottomMargin = dp(8);
            lp.topMargin = dp(96);
        }
        m.addView(card, lp);
        root.addView(m, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        menu = m;
        m.setAlpha(0f);
        m.animate().alpha(1f).setDuration(160).start();
    }

    private void closeMenu() {
        if (menu == null) return;
        ViewGroup p = (ViewGroup) menu.getParent();
        if (p != null) p.removeView(menu);
        menu = null;
        scheduleHide();
    }
}
