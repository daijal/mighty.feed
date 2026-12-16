// SPDX-License-Identifier: MIT
package io.github.daijal.mightyfeed;

import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    // The app's one WebView, kept once its settings are locked down (below).
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MightyFeedPlugin.class);
        super.onCreate(savedInstanceState);
        // The app's pages come from Capacitor's built-in local server, never from
        // file:// or content:// addresses, so the WebView doesn't need to open them.
        // Turning both off means a blog post can't point at files on the phone.
        WebView view = getBridge() == null ? null : getBridge().getWebView();
        if (view != null) {
            WebSettings settings = view.getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            webView = view;
        }
        // Dark status and navigation bars with light icons, matching the app.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));

        // Back button: let the app go back a page (and then to Today) first.
        // Only when it answers "not handled", on Today, does Android leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView == null) { leave(); return; }
                webView.evaluateJavascript("window.MF_BACK ? window.MF_BACK() === true : false", answer -> {
                    if (!"true".equals(answer)) leave();
                });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
