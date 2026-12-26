package io.github.skirmish_uk.streambert;

import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public class MainActivity extends BridgeActivity {

    private PlayerChromeClient chrome;
    private HostBlocker blocker;
    RemoteControl remote; // TVs only, otherwise null

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StreambertPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0a0a0a"));
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);

        WebView web = bridge.getWebView();
        WebSettings settings = web.getSettings();
        // Some players reject the WebView user agent, so present plain Chrome.
        settings.setUserAgentString(settings.getUserAgentString().replace("; wv", "").replace("Version/4.0 ", ""));
        // Routes window.open/_blank through onCreateWindow, which refuses them.
        settings.setSupportMultipleWindows(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        if (RemoteControl.isTv(this)) {
            remote = new RemoteControl(this, web);
            // Lets bridge.js lay the page out 1280px wide, like the desktop app
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
        }

        blocker = new HostBlocker(readAsset("public/blocked-hosts.txt"));
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            String agent = readAsset("player-agent.js").replace("const TV = false", "const TV = " + (remote != null));
            WebViewCompat.addDocumentStartJavaScript(web, agent, Collections.singleton("*"));
        }
        bridge.setWebViewClient(new PlayerWebViewClient(bridge));
        chrome = new PlayerChromeClient(bridge);
        web.setWebChromeClient(chrome);

        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (remote != null && remote.hidePointer()) return;
                    if (chrome.isFullscreen()) {
                        chrome.onHideCustomView();
                        return;
                    }
                    web.evaluateJavascript("!!(window.__streambertBack && window.__streambertBack())", (handled) -> {
                        if (!"true".equals(handled)) moveTaskToBack(true);
                    });
                }
            }
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && remote != null) remote.resetKeyboard();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        return (remote != null && remote.onKey(event)) || super.dispatchKeyEvent(event);
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Missing asset " + name, e);
        }
    }

    // InputStream.readAllBytes() needs API 33
    private static byte[] readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        return out.toByteArray();
    }

    /** Blocks ad hosts and stops embedded pages from navigating the app away. */
    private class PlayerWebViewClient extends BridgeWebViewClient {

        PlayerWebViewClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (blocker.isBlocked(url)) {
                StreambertPlugin plugin = plugin();
                if (plugin != null) plugin.recordBlocked(url.getHost());
                return new WebResourceResponse(
                    "text/plain",
                    "utf-8",
                    403,
                    "Blocked",
                    Collections.emptyMap(),
                    new ByteArrayInputStream(new byte[0])
                );
            }
            return super.shouldInterceptRequest(view, request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (request.isForMainFrame()) {
                return !("https".equals(url.getScheme()) && "localhost".equals(url.getHost()));
            }
            // Embedded frames may browse the web but not launch other apps.
            String scheme = String.valueOf(url.getScheme());
            return !scheme.matches("https?|about|blob|data");
        }
    }

    private StreambertPlugin plugin() {
        return bridge.getPlugin("Streambert") == null ? null : (StreambertPlugin) bridge.getPlugin("Streambert").getInstance();
    }

    /** Adds HTML5 fullscreen, which Capacitor's own client cancels. */
    private class PlayerChromeClient extends BridgeWebChromeClient {

        private View view;
        private CustomViewCallback callback;

        PlayerChromeClient(Bridge bridge) {
            super(bridge);
        }

        boolean isFullscreen() {
            return view != null;
        }

        @Override
        public boolean onCreateWindow(WebView web, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            return false;
        }

        @Override
        public void onShowCustomView(View customView, CustomViewCallback customCallback) {
            if (view != null) {
                customCallback.onCustomViewHidden();
                return;
            }
            view = customView;
            callback = customCallback;
            view.setBackgroundColor(Color.BLACK);
            ((ViewGroup) getWindow().getDecorView()).addView(
                view,
                new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            );
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), view);
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }

        @Override
        public void onHideCustomView() {
            if (view == null) return;
            ((ViewGroup) getWindow().getDecorView()).removeView(view);
            view = null;
            CustomViewCallback done = callback;
            callback = null;
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).show(WindowInsetsCompat.Type.systemBars());
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            done.onCustomViewHidden();
        }
    }
}
