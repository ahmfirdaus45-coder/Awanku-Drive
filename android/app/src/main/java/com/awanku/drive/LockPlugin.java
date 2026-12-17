package com.awanku.drive;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Kunci aplikasi: buka dengan sidik jari / wajah (biometrik Android). PIN cadangan dicek di
 * halaman aplikasi; plugin ini hanya menampilkan dialog biometrik sistem.
 */
@CapacitorPlugin(name = "Lock")
public class LockPlugin extends Plugin {

    private static final int KINDS = BiometricManager.Authenticators.BIOMETRIC_STRONG
        | BiometricManager.Authenticators.BIOMETRIC_WEAK;

    /** biometric: bisa dipakai sekarang; enrolled=false: HP mendukung tapi belum ada sidik jari terdaftar. */
    @PluginMethod
    public void available(PluginCall call) {
        int r;
        try {
            r = BiometricManager.from(getContext()).canAuthenticate(KINDS);
        } catch (Exception e) {
            r = BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE;
        }
        JSObject o = new JSObject();
        o.put("biometric", r == BiometricManager.BIOMETRIC_SUCCESS);
        o.put("hardware", r == BiometricManager.BIOMETRIC_SUCCESS || r == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED);
        call.resolve(o);
    }

    /** Tampilkan dialog biometrik. Hasil {ok}; ok=false dengan reason: pin | cancel | error. */
    @PluginMethod
    public void auth(PluginCall call) {
        final String title = call.getString("title", "Buka Awanku Drive");
        final String subtitle = call.getString("subtitle", "");
        final String negative = call.getString("negative", "Pakai PIN");
        getActivity().runOnUiThread(() -> {
            try {
                FragmentActivity act = (FragmentActivity) getActivity();
                BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        JSObject o = new JSObject();
                        o.put("ok", true);
                        call.resolve(o);
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence msg) {
                        JSObject o = new JSObject();
                        o.put("ok", false);
                        String reason = "error";
                        if (code == BiometricPrompt.ERROR_NEGATIVE_BUTTON) reason = "pin";
                        else if (code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_CANCELED) reason = "cancel";
                        o.put("reason", reason);
                        o.put("msg", msg == null ? "" : msg.toString());
                        call.resolve(o);
                    }
                    // onAuthenticationFailed: sidik jari tidak cocok, dialog tetap terbuka untuk dicoba lagi
                });
                BiometricPrompt.PromptInfo.Builder b = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setNegativeButtonText(negative)
                    .setAllowedAuthenticators(KINDS)
                    .setConfirmationRequired(false);
                if (subtitle != null && !subtitle.isEmpty()) b.setSubtitle(subtitle);
                prompt.authenticate(b.build());
            } catch (Exception e) {
                JSObject o = new JSObject();
                o.put("ok", false);
                o.put("reason", "error");
                o.put("msg", String.valueOf(e.getMessage()));
                call.resolve(o);
            }
        });
    }
}
