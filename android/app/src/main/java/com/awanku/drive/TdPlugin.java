package com.awanku.drive;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.drinkless.tdlib.TdApi;

/**
 * Jembatan aplikasi web <-> mesin Telegram native (TDLib, lihat Td.java): status login dan langkah login.
 *
 * Login dibuat otomatis dengan cara "Tautkan perangkat" (QR): TDLib meminta token, aplikasi web (yang sudah
 * login) menyetujuinya, jadi tidak perlu kode OTP. Akun dengan verifikasi 2 langkah tetap diminta kata sandi.
 * Kalau cara itu gagal, login lewat nomor HP + kode juga tersedia.
 */
@CapacitorPlugin(name = "Td")
public class TdPlugin extends Plugin implements Td.Listener {

    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    private Td td;

    @Override
    public void load() {
        td = Td.get(getContext());
        td.addListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (td != null) td.removeListener(this);
        bg.shutdown();
    }

    static String name(TdApi.AuthorizationState s) {
        if (s == null) return "none";
        if (s instanceof TdApi.AuthorizationStateReady) return "ready";
        if (s instanceof TdApi.AuthorizationStateWaitPhoneNumber) return "phone";
        if (s instanceof TdApi.AuthorizationStateWaitOtherDeviceConfirmation) return "qr";
        if (s instanceof TdApi.AuthorizationStateWaitCode) return "code";
        if (s instanceof TdApi.AuthorizationStateWaitPassword) return "password";
        if (s instanceof TdApi.AuthorizationStateWaitTdlibParameters) return "starting";
        if (s instanceof TdApi.AuthorizationStateWaitRegistration) return "register";
        if (s instanceof TdApi.AuthorizationStateWaitEmailAddress || s instanceof TdApi.AuthorizationStateWaitEmailCode) return "email";
        if (s instanceof TdApi.AuthorizationStateLoggingOut || s instanceof TdApi.AuthorizationStateClosing) return "closing";
        if (s instanceof TdApi.AuthorizationStateClosed) return "closed";
        return "other";
    }

    private JSObject info() {
        JSObject o = new JSObject();
        TdApi.AuthorizationState s = td.state();
        o.put("state", td.started() ? name(s) : "off");
        if (s instanceof TdApi.AuthorizationStateWaitOtherDeviceConfirmation) {
            o.put("link", ((TdApi.AuthorizationStateWaitOtherDeviceConfirmation) s).link);
        } else if (s instanceof TdApi.AuthorizationStateWaitPassword) {
            o.put("hint", ((TdApi.AuthorizationStateWaitPassword) s).passwordHint);
        } else if (s instanceof TdApi.AuthorizationStateWaitCode) {
            TdApi.AuthenticationCodeInfo ci = ((TdApi.AuthorizationStateWaitCode) s).codeInfo;
            if (ci != null) o.put("phone", ci.phoneNumber);
        }
        String err = td.error();
        if (err != null) o.put("error", err);
        return o;
    }

    @Override
    public void onState(TdApi.AuthorizationState s) {
        notifyListeners("state", info(), true);
    }

    /** Hidupkan mesin dengan api_id/api_hash milik aplikasi. */
    @PluginMethod
    public void init(PluginCall call) {
        int id = call.getData().optInt("apiId", 0);
        String hash = call.getString("apiHash", "");
        if (id <= 0 || hash == null || hash.isEmpty()) {
            call.reject("api_id Telegram belum diatur");
            return;
        }
        try {
            td.start(id, hash);
            call.resolve(info());
        } catch (Throwable t) {
            call.reject("Mesin Telegram native gagal dijalankan: " + t.getMessage());
        }
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(info());
    }

    private interface Step {
        void run() throws IOException;
    }

    private void step(PluginCall call, Step s) {
        bg.execute(() -> {
            try {
                s.run();
                call.resolve(info());
            } catch (IOException e) {
                JSObject d = new JSObject();
                if (e instanceof Td.TdError) d.put("code", ((Td.TdError) e).code);
                call.reject(e.getMessage(), e instanceof Td.TdError ? String.valueOf(((Td.TdError) e).code) : null, null, d);
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage()));
            }
        });
    }

    /** Mulai login "Tautkan perangkat": state berganti ke "qr" dengan link tg://login?token=... */
    @PluginMethod
    public void qr(PluginCall call) {
        step(call, () -> {
            TdApi.RequestQrCodeAuthentication r = new TdApi.RequestQrCodeAuthentication();
            r.otherUserIds = new long[0];
            td.call(r, 30_000);
        });
    }

    @PluginMethod
    public void password(PluginCall call) {
        String pw = call.getString("password", "");
        step(call, () -> {
            TdApi.CheckAuthenticationPassword r = new TdApi.CheckAuthenticationPassword();
            r.password = pw;
            td.call(r, 60_000);
        });
    }

    @PluginMethod
    public void phone(PluginCall call) {
        String ph = call.getString("phone", "");
        step(call, () -> {
            TdApi.SetAuthenticationPhoneNumber r = new TdApi.SetAuthenticationPhoneNumber();
            r.phoneNumber = ph;
            r.settings = new TdApi.PhoneNumberAuthenticationSettings();
            r.settings.authenticationTokens = new String[0];
            td.call(r, 60_000);
        });
    }

    @PluginMethod
    public void code(PluginCall call) {
        String c = call.getString("code", "");
        step(call, () -> {
            TdApi.CheckAuthenticationCode r = new TdApi.CheckAuthenticationCode();
            r.code = c;
            td.call(r, 60_000);
        });
    }

    /** Pastikan channel Drive dikenali TDLib (dimuat sekali sesudah login baru). */
    @PluginMethod
    public void chat(PluginCall call) {
        String ch = call.getString("channelId", "");
        step(call, () -> {
            long id;
            try {
                id = Long.parseLong(ch);
            } catch (NumberFormatException e) {
                throw new IOException("Id channel tidak valid");
            }
            td.ensureChat(id);
        });
    }

    @PluginMethod
    public void logout(PluginCall call) {
        if (td.started()) td.logout();
        call.resolve();
    }
}
