package com.hrvatko.jukebox.bridge;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native speaker for bridge mode. This file is the plugin contract.
 * It is not compiled in this environment: there is no Android SDK here.
 * On a machine with Android Studio, Media3 ExoPlayer should run inside a
 * MediaSessionService (foregroundServiceType=mediaPlayback) with its own
 * OkHttp WebSocket to /ws/bridge so playback continues with the screen off.
 */
@CapacitorPlugin(name = "BridgePlayer")
public class BridgePlayerPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String hostUrl = call.getString("hostUrl");
        String bridgeToken = call.getString("bridgeToken");
        String deviceName = call.getString("deviceName", "Pixel");
        if (hostUrl == null || bridgeToken == null) {
            call.reject("hostUrl and bridgeToken are required");
            return;
        }
        JSObject result = new JSObject();
        result.put("deviceName", deviceName);
        result.put("platform", "android-native");
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("playing", false);
        call.resolve(result);
    }
}
