package com.sanctuaryvoice.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What the page calls when the listener starts and stops the sound. Starting
 * happens on the listener's own tap, while the app is on screen: Android 17
 * silences sound in the background unless the service began that way.
 */
@CapacitorPlugin(name = "Listening")
public class ListeningPlugin extends Plugin {

    private static final int NOTICE_REQUEST = 4101;
    private boolean askedForNotices = false;

    @PluginMethod
    public void start(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(context, PlaybackService.class);
        intent.putExtra(PlaybackService.EXTRA_TITLE, call.getString("title"));
        intent.putExtra(PlaybackService.EXTRA_TEXT, call.getString("text"));
        try {
            ContextCompat.startForegroundService(context, intent);
        } catch (RuntimeException ex) {
            call.reject("The playback service could not start", ex);
            return;
        }
        askForNotices();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext();
        context.stopService(new Intent(context, PlaybackService.class));
        call.resolve();
    }

    /**
     * The service runs without this permission; with it the notice also shows
     * on the lock screen, where the listener can get back to the app. Asked once.
     */
    private void askForNotices() {
        if (askedForNotices || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return;
        }
        askedForNotices = true;
        if (
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return;
        }
        getActivity()
            .runOnUiThread(() ->
                ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    NOTICE_REQUEST
                )
            );
    }
}
