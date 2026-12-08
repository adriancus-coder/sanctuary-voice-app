package com.sanctuaryvoice.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What the page calls when the listener starts and stops the sound, and what
 * tells the page whether headphones are connected.
 *
 * Starting happens on the listener's own tap, while the app is on screen:
 * Android 17 silences sound in the background unless the service began that
 * way.
 *
 * Headphones: the page asks with `headphones()` and is told of every change
 * through the `headphonesChange` event, `{ connected: boolean }`. The page
 * decides what to do with it (the church's setting lives there); this side
 * only reports, and reports the loss as early as Android announces it.
 */
@CapacitorPlugin(name = "Listening")
public class ListeningPlugin extends Plugin {

    private static final int NOTICE_REQUEST = 4101;
    static final String HEADPHONES_EVENT = "headphonesChange";
    /** After Android's early warning, look again: another pair may still be connected. */
    private static final long LOOK_AGAIN_MS = 1500L;

    private boolean askedForNotices = false;
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audio;
    private AudioDeviceCallback deviceCallback;
    private BroadcastReceiver noisyReceiver;
    private Boolean lastReported;

    @Override
    public void load() {
        audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) {
            return;
        }
        deviceCallback = new AudioDeviceCallback() {
            @Override
            public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                reportHeadphones(Headphones.connected(audio));
            }

            @Override
            public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                reportHeadphones(Headphones.connected(audio));
            }
        };
        audio.registerAudioDeviceCallback(deviceCallback, main);

        // Sent just before the sound would move to the phone's speaker: the
        // moment to go silent. The device list may still name the headphones.
        noisyReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                reportHeadphones(false);
                main.postDelayed(() -> reportHeadphones(Headphones.connected(audio)), LOOK_AGAIN_MS);
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            noisyReceiver,
            new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        if (audio != null && deviceCallback != null) {
            audio.unregisterAudioDeviceCallback(deviceCallback);
        }
        if (noisyReceiver != null) {
            getContext().unregisterReceiver(noisyReceiver);
        }
    }

    private void reportHeadphones(boolean connected) {
        if (lastReported != null && lastReported == connected) {
            return;
        }
        lastReported = connected;
        JSObject state = new JSObject();
        state.put("connected", connected);
        notifyListeners(HEADPHONES_EVENT, state);
    }

    /** Whether wired or Bluetooth headphones are connected right now. */
    @PluginMethod
    public void headphones(PluginCall call) {
        if (audio == null) {
            call.reject("The audio output cannot be read on this device");
            return;
        }
        boolean connected = Headphones.connected(audio);
        lastReported = connected;
        JSObject state = new JSObject();
        state.put("connected", connected);
        call.resolve(state);
    }

    /** Changes the two lines of the notice while the service runs; does nothing when it does not. */
    @PluginMethod
    public void notice(PluginCall call) {
        PlaybackService.updateNotice(getContext(), call.getString("title"), call.getString("text"));
        call.resolve();
    }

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
