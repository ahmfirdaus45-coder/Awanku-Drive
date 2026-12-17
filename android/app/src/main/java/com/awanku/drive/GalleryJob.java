package com.awanku.drive;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Dibangunkan Android begitu ada foto/video baru di galeri (cadangan galeri aktif).
 *
 * - Kalau halaman aplikasi masih hidup (terbuka atau masih bekerja di latar), halaman diberi
 *   tahu lalu mengantre fotonya; tugas ini ditahan sebentar supaya Android memberi waktu jalan.
 * - Kalau aplikasi sudah tertutup penuh, muncul notifikasi kecil: ketuk untuk mencadangkan.
 *   (Upload butuh halaman aplikasi, karena koneksi Telegram ada di sana.)
 */
public class GalleryJob extends JobService {

    static final int ID = 7301;
    private static final int NOTIF_ID = 7302;
    private static final String CHANNEL = "gallery";
    private static final long HOLD_MS = 9 * 60 * 1000L;

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static GalleryJob running;
    private static JobParameters params;

    static void schedule(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            JobInfo.Builder b = new JobInfo.Builder(ID, new ComponentName(c, GalleryJob.class));
            b.addTriggerContentUri(new JobInfo.TriggerContentUri(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS));
            b.addTriggerContentUri(new JobInfo.TriggerContentUri(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS));
            // Kumpulkan dulu beberapa foto (misal foto beruntun) sebelum membangunkan
            b.setTriggerContentUpdateDelay(15_000);
            b.setTriggerContentMaxDelay(2 * 60_000);
            js.schedule(b.build());
        } catch (Exception ignored) {}
    }

    static void cancel(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js != null) js.cancel(ID);
        } catch (Exception ignored) {}
    }

    /** Halaman sudah selesai mengantre: akhiri tugas lalu pasang lagi untuk foto berikutnya. */
    static void done() {
        main.post(GalleryJob::finish);
    }

    private static void finish() {
        GalleryJob j = running;
        JobParameters p = params;
        running = null;
        params = null;
        main.removeCallbacksAndMessages(HOLD_TOKEN);
        if (j == null || p == null) return;
        try {
            j.jobFinished(p, false);
        } catch (Exception ignored) {}
        if (GalleryPlugin.enabled(j)) schedule(j.getApplicationContext());
    }

    private static final Object HOLD_TOKEN = new Object();

    @Override
    public boolean onStartJob(JobParameters p) {
        if (!GalleryPlugin.enabled(this)) return false;
        running = this;
        params = p;
        if (GalleryPlugin.ping()) {
            // Beri halaman waktu mengantre & mulai upload; diakhiri lewat done() atau batas waktu
            main.postAtTime(GalleryJob::finish, HOLD_TOKEN, android.os.SystemClock.uptimeMillis() + HOLD_MS);
        } else {
            remind(this);
            main.post(GalleryJob::finish);
        }
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        running = null;
        params = null;
        main.removeCallbacksAndMessages(HOLD_TOKEN);
        if (GalleryPlugin.enabled(this)) main.postDelayed(() -> schedule(getApplicationContext()), 1000);
        return false;
    }

    /** Notifikasi kecil: ada foto/video baru yang belum dicadangkan. */
    static void remind(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Cadangan galeri", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Pengingat foto dan video baru yang belum dicadangkan");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(ctx, 3, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_upload)
                .setContentTitle("Ada foto atau video baru")
                .setContentText("Ketuk untuk mencadangkan ke Awanku Drive")
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setContentIntent(pi);
            nm.notify(NOTIF_ID, b.build());
        } catch (Exception ignored) {}
    }

    /** Notifikasi pengingat dibuang begitu aplikasi dibuka. */
    static void clearReminder(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIF_ID);
        } catch (Exception ignored) {}
    }
}
