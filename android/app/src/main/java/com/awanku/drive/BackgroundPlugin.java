package com.awanku.drive;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Mengatur layanan latar depan TransferService dari JavaScript. */
@CapacitorPlugin(
    name = "Background",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class BackgroundPlugin extends Plugin {

    private boolean running = false;

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, TransferService.class);
        i.putExtra(TransferService.EXTRA_TITLE, call.getString("title", "Awanku Drive"));
        i.putExtra(TransferService.EXTRA_TEXT, call.getString("text", "Memproses file…"));
        i.putExtra(TransferService.EXTRA_PROGRESS, call.getInt("progress", -1));
        try {
            ContextCompat.startForegroundService(ctx, i);
            running = true;
            call.resolve();
        } catch (Exception e) {
            call.reject("Tidak bisa menjalankan layanan latar: " + e.getMessage());
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (!running) {
            call.resolve();
            return;
        }
        Context ctx = getContext();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(
            TransferService.NOTIF_ID,
            TransferService.build(ctx, call.getString("title", "Awanku Drive"), call.getString("text", ""), call.getInt("progress", -1))
        );
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), TransferService.class));
        running = false;
        call.resolve();
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("notifications", call, "notifCallback");
    }

    @PermissionCallback
    private void notifCallback(PluginCall call) {
        call.resolve();
    }
}
