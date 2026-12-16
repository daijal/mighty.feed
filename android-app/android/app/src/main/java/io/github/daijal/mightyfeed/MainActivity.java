// SPDX-License-Identifier: MIT
package io.github.daijal.mightyfeed;

import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MightyFeedPlugin.class);
        super.onCreate(savedInstanceState);
        // Dark status and navigation bars with light icons, matching the app.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));

        // Back button: let the app go back a page (and then to Today) first.
        // Only when it answers "not handled", on Today, does Android leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() == null ? null : getBridge().getWebView();
                if (web == null) { leave(); return; }
                web.evaluateJavascript("window.MF_BACK ? window.MF_BACK() === true : false", answer -> {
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
