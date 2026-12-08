package com.sanctuaryvoice.app;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;

/**
 * Whether sound would reach the listener's own ears rather than the room.
 *
 * Android names what is connected, not what it looks like, so "headphones"
 * here means an output a person wears or plugs in for themselves: wired
 * headphones or a headset, a USB audio adapter, Bluetooth media audio, a
 * Bluetooth LE headset, a hearing aid. The phone's own speaker and earpiece,
 * HDMI, docks and Bluetooth LE speakers do not count.
 *
 * Android does not say whether a classic Bluetooth device is a pair of
 * headphones or a speaker without the Bluetooth permission, which this app
 * does not ask for; a Bluetooth speaker therefore counts as headphones.
 */
final class Headphones {

    /** AudioDeviceInfo.TYPE_BLE_HEARING_AID, written out because older SDK versions do not name it. */
    private static final int TYPE_BLE_HEARING_AID = 33;

    private Headphones() {}

    static boolean isPersonalOutput(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_USB_DEVICE:
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_HEARING_AID:
            case TYPE_BLE_HEARING_AID:
                return true;
            default:
                return false;
        }
    }

    /** True while at least one such output is connected. */
    static boolean connected(AudioManager audio) {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (isPersonalOutput(device.getType())) {
                return true;
            }
        }
        return false;
    }
}
