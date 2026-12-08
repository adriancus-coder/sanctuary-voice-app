package com.sanctuaryvoice.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;

/**
 * The app is the site in a full-screen web view. Three things are added here:
 * the playback service that keeps the sound going with the screen off, passkeys
 * for the team's sign-in, and opening a church's address inside the app.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ListeningPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        allowPasskeys();
    }

    /**
     * Web views refuse passkeys unless the app asks for them. "For app" means
     * only sites that name this app in their asset links file may use them.
     */
    private void allowPasskeys() {
        if (bridge == null || bridge.getWebView() == null) {
            return;
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(
                bridge.getWebView().getSettings(),
                WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
            );
        }
    }

    /** Called on a cold start too: BridgeActivity hands the launch intent here. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openLink(intent);
    }

    /**
     * A tapped or scanned address of the site (the church's permanent address)
     * opens that page here instead of the app's start page.
     */
    private void openLink(Intent intent) {
        if (intent == null || bridge == null || bridge.getWebView() == null) {
            return;
        }
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri link = intent.getData();
        String home = bridge.getAppUrl();
        if (link == null || link.getHost() == null || home == null) {
            return;
        }
        Uri site = Uri.parse(home);
        if (site.getHost() == null || !site.getHost().equalsIgnoreCase(link.getHost())) {
            return;
        }
        String address = link.buildUpon().scheme("https").build().toString();
        WebView web = bridge.getWebView();
        // Already there: loading it again would cut the sound.
        if (address.equals(web.getUrl())) {
            return;
        }
        web.loadUrl(address);
    }

    @Override
    public void onDestroy() {
        // Without the page there is nothing left to play.
        stopService(new Intent(this, PlaybackService.class));
        super.onDestroy();
    }
}
