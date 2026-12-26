package io.github.skirmish_uk.streambert;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.inputmethod.InputMethodManager;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.HashMap;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Native half of src/android/bridge.js. */
@CapacitorPlugin(name = "Streambert")
public class StreambertPlugin extends Plugin {

    private static final String KEY_ALIAS = "streambert-secrets";

    @PluginMethod
    public void getVersion(PluginCall call) {
        call.resolve(new JSObject().put("version", BuildConfig.VERSION_NAME).put("tv", RemoteControl.isTv(getContext())));
    }

    /** TV only: "pointer" (toggle), "tap" (screen centre), "hint" or "keyboard". */
    @PluginMethod
    public void remote(PluginCall call) {
        String action = call.getString("action", "");
        getActivity().runOnUiThread(() -> {
            RemoteControl remote = ((MainActivity) getActivity()).remote;
            if (remote != null && action.equals("pointer")) remote.togglePointer();
            if (remote != null && action.equals("tap")) remote.tapCenter();
            if (remote != null && action.equals("hint")) remote.showHint();
            if (action.equals("keyboard")) {
                InputMethodManager keyboard = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                getBridge().getWebView().requestFocus();
                keyboard.showSoftInput(getBridge().getWebView(), InputMethodManager.SHOW_FORCED);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setTextZoom(PluginCall call) {
        int zoom = Math.round(100 * call.getFloat("factor", 1f));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().getSettings().setTextZoom(zoom);
            call.resolve();
        });
    }

    // -- API keys, encrypted with a key held in the Android Keystore ----------

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("secrets", Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.getKey(KEY_ALIAS, null) instanceof SecretKey key) return key;
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        );
        return gen.generateKey();
    }

    @PluginMethod
    public void secureGet(PluginCall call) {
        JSObject result = new JSObject();
        String stored = prefs().getString(call.getString("key"), null);
        if (stored != null) {
            try {
                String[] parts = stored.split(":");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(
                    Cipher.DECRYPT_MODE,
                    secretKey(),
                    new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP))
                );
                result.put("value", new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            } catch (Exception e) {
                // Unreadable, e.g. restored onto another device: ask for the key again.
            }
        }
        call.resolve(result);
    }

    @PluginMethod
    public void secureSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value", "");
        try {
            if (value.isEmpty()) {
                prefs().edit().remove(key).apply();
            } else {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, secretKey());
                byte[] data = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                prefs()
                    .edit()
                    .putString(
                        key,
                        Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP)
                    )
                    .apply();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not store key: " + e.getMessage());
        }
    }

    @PluginMethod
    public void secureClear(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve();
    }

    // -- Backup export --------------------------------------------------------

    @PluginMethod
    public void saveTextFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "onFilePicked");
    }

    @ActivityCallback
    private void onFilePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve();
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(result.getData().getData(), "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save file: " + e.getMessage());
        }
    }

    // -- Blocked request stats, sent to the UI in batches ---------------------

    private final Handler main = new Handler(Looper.getMainLooper());
    private Map<String, Integer> batch = new HashMap<>();

    void recordBlocked(String host) {
        synchronized (this) {
            if (batch.isEmpty()) main.postDelayed(this::flushBlocked, 250);
            batch.merge(host.replaceFirst("^www\\.", ""), 1, Integer::sum);
        }
    }

    private void flushBlocked() {
        Map<String, Integer> sent;
        synchronized (this) {
            sent = batch;
            batch = new HashMap<>();
        }
        JSObject domains = new JSObject();
        int total = 0;
        for (Map.Entry<String, Integer> e : sent.entrySet()) {
            domains.put(e.getKey(), e.getValue().intValue());
            total += e.getValue();
        }
        notifyListeners("blocked", new JSObject().put("total", total).put("domains", domains));
    }

    // -- Self update ----------------------------------------------------------

    private volatile boolean cancelled;

    @PluginMethod
    public void cancelUpdate(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    /**
     * Downloads a release APK and opens the system installer. Android itself
     * refuses the update unless it is signed with the same key as this app.
     */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://github.com/" + BuildConfig.UPDATE_REPO + "/releases/download/")) {
            call.reject("Unexpected update address");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            getActivity().startActivity(
                new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
            );
            call.reject("Allow Streambert to install apps, then try the update again.");
            return;
        }
        cancelled = false;
        new Thread(() -> {
            File apk = new File(getContext().getCacheDir(), "update.apk");
            try {
                download(url, apk);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                getActivity().startActivity(
                    new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                );
                call.resolve();
            } catch (Exception e) {
                apk.delete();
                call.reject(e.getMessage() == null ? "Update failed" : e.getMessage());
            }
        }).start();
    }

    private void download(String url, File target) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Download failed (HTTP " + conn.getResponseCode() + ")");
            long size = conn.getContentLengthLong();
            long done = 0;
            int shown = -1;
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) {
                    if (cancelled) throw new IOException("Update cancelled");
                    out.write(buf, 0, n);
                    done += n;
                    int percent = size > 0 ? (int) ((100 * done) / size) : 0;
                    if (percent != shown) {
                        shown = percent;
                        notifyListeners(
                            "updateProgress",
                            new JSObject().put("percent", percent).put("label", "Downloading update…")
                        );
                    }
                }
            }
            if (size > 0 && done != size) throw new IOException("Download was incomplete");
        } finally {
            conn.disconnect();
        }
    }
}
