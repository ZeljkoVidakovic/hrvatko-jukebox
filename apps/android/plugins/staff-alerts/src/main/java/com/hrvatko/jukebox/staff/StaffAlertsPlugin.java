package com.hrvatko.jukebox.staff;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Staff alert contract for the Android shell.
 * This file is not compiled here: there is no Android SDK on this machine.
 * On a machine with Android Studio, a foreground service (foregroundServiceType=dataSync)
 * should keep a WebSocket to /ws and raise a local notification when a staff
 * message arrives and the screen is off. Do not treat this source as a built APK.
 */
@CapacitorPlugin(name = "StaffAlerts")
public class StaffAlertsPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String hostUrl = call.getString("hostUrl");
        String staffToken = call.getString("staffToken");
        if (hostUrl == null || staffToken == null) {
            call.reject("hostUrl and staffToken are required");
            return;
        }
        JSObject result = new JSObject();
        result.put("running", false);
        result.put("compiled", false);
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        call.resolve();
    }
}
