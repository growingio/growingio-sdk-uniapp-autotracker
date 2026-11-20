package com.example.unimpdemo;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.growingio.unimp.UniMPHost;
import com.growingio.unimp.demo.DemoAnalytics;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;

import io.dcloud.feature.sdk.DCUniMPSDK;
import io.dcloud.feature.sdk.Interface.IUniMP;
import io.dcloud.feature.unimp.config.UniMPOpenConfiguration;
import io.dcloud.feature.unimp.config.UniMPReleaseConfiguration;

public final class MainActivity extends Activity {
    private static final String APP_ID = DemoAnalytics.GUEST_APP_ID;
    private static final String TAG = "GIO-UNIMP-DEMO";
    private static final int CLOSE_DELAY_MS = 15000;
    private static final DCUniMPSDK SDK = DCUniMPSDK.getInstance();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    // The guest can outlive a configuration change of the host controls.
    private static WeakReference<MainActivity> activeControls = new WeakReference<>(null);
    private static IUniMP guest;
    private static String openingId;
    private static boolean installing;

    private LinearLayout controls;
    private TextView stateText;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setTitle("原生 Android UniMP 宿主");
        ScrollView scroll = new ScrollView(this);
        controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(12 * getResources().getDisplayMetrics().density);
        controls.setPadding(padding, padding, padding, padding);
        scroll.addView(controls);
        setContentView(scroll);
        stateText = new TextView(this);
        controls.addView(stateText);
        activeControls = new WeakReference<>(this);

        button("安装共享 .wgt", this::install);
        button("打开客体", () -> open(false));
        button("打开并定时关闭", () -> open(true));
        button("宿主发起关闭", MainActivity::close);
        button("记录宿主事件", () -> withAnalytics(() -> {
            DemoAnalytics.trackHostEvent("native");
            status("已提交宿主测试事件", "host-event-submitted");
        }));
        button("设置宿主测试身份", () -> hostIdentity(true));
        button("清除宿主测试身份", () -> hostIdentity(false));
        button("开启客体身份写入", () -> identityWrite(true));
        button("关闭客体身份写入", () -> identityWrite(false));
        button("开启采集", () -> dataCollection(true));
        button("暂停采集", () -> dataCollection(false));
        button("触发上传", () -> withAnalytics(() -> {
            DemoAnalytics.flush();
            status("已请求上传", "flush-requested");
        }));
        status(DemoAnalytics.isReady() ? "GrowingIO 4.5.4 已就绪" : "GrowingIO 初始化失败", "host-started");
    }

    @Override
    protected void onDestroy() {
        if (activeControls.get() == this) activeControls.clear();
        super.onDestroy();
    }

    private void install() {
        if (!SDK.isInitialize()) {
            status("UniMP SDK 尚未就绪", "unimp-not-ready");
            return;
        }
        if (installing || (guest != null && guest.isRunning())) {
            status("请先关闭当前客体", "install-busy");
            return;
        }
        File wgt;
        try {
            wgt = copyWgt();
        } catch (IOException error) {
            status("共享 .wgt 读取失败", "wgt-copy-failed");
            return;
        }
        UniMPReleaseConfiguration config = new UniMPReleaseConfiguration();
        config.wgtPath = wgt.getAbsolutePath();
        installing = true;
        SDK.releaseWgtToRunPath(APP_ID, config, (code, ignored) -> MAIN.post(() -> {
            installing = false;
            status(code == 1 ? "共享 .wgt 已安装" : "安装失败 " + code, "install-result=" + code);
        }));
    }

    private File copyWgt() throws IOException {
        File target = new File(getCacheDir(), DemoAnalytics.WGT_FILE);
        try (InputStream input = getAssets().open(DemoAnalytics.WGT_FILE);
             FileOutputStream output = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
            }
        }
        return target;
    }

    private void open(boolean scheduleClose) {
        if (!DemoAnalytics.isReady() || !SDK.isInitialize()) {
            status("宿主尚未就绪", "host-not-ready");
            return;
        }
        if (installing || !SDK.isExistsApp(APP_ID)) {
            status("请先安装共享 .wgt", "wgt-not-installed");
            return;
        }
        if (guest != null && guest.isRunning()) {
            status("已有未结束的客体", "open-busy");
            return;
        }
        String requested = UniMPHost.open(APP_ID);
        if (requested == null) {
            status("已有未结束的客体", "open-busy");
            return;
        }
        openingId = requested;
        try {
            UniMPOpenConfiguration config = new UniMPOpenConfiguration();
            config.extraData.put("growingioUniMP", new JSONObject().put("openingId", requested));
            SDK.setUniMPOnCloseCallBack(appId -> {
                if (APP_ID.equals(appId)) MAIN.post(() -> finishClose(requested));
            });
            SDK.setCapsuleCloseButtonClickCallBack(appId -> {
                if (APP_ID.equals(appId)) MAIN.post(() -> close(requested));
            });
            guest = SDK.openUniMP(this, APP_ID, config);
            if (guest == null) throw new IllegalStateException("Missing UniMP instance");
            status("已请求打开客体", "open-requested");
            if (scheduleClose) MAIN.postDelayed(() -> close(requested), CLOSE_DELAY_MS);
        } catch (Exception error) {
            UniMPHost.close(APP_ID, requested);
            UniMPHost.closed(APP_ID, requested);
            openingId = null;
            guest = null;
            status("打开客体失败", "open-failed=" + error.getClass().getSimpleName());
        }
    }

    private static void close() {
        if (openingId == null) {
            status("没有待关闭的客体", "no-opening");
            return;
        }
        close(openingId);
    }

    private static void close(String requested) {
        if (!requested.equals(openingId) || guest == null) return;
        UniMPHost.close(APP_ID, requested);
        boolean requestedClose = guest.closeUniMP();
        status(requestedClose ? "已请求关闭客体" : "关闭请求失败，可重试",
                requestedClose ? "close-requested" : "close-failed");
    }

    private static void finishClose(String requested) {
        if (!requested.equals(openingId)) return;
        // DCloud's global callback identifies only the appId. Check the current handle.
        if (guest != null && guest.isRunning()) return;
        UniMPHost.close(APP_ID, requested);
        UniMPHost.closed(APP_ID, requested);
        openingId = null;
        guest = null;
        status("客体已关闭", "closed");
    }

    private void hostIdentity(boolean enabled) {
        withAnalytics(() -> {
            DemoAnalytics.setHostIdentity(enabled);
            status(enabled ? "已请求设置宿主测试身份" : "已请求清除宿主测试身份", "host-identity=" + enabled);
        });
    }

    private void identityWrite(boolean enabled) {
        withAnalytics(() -> {
            DemoAnalytics.setIdentityWrite(enabled);
            status(enabled ? "已允许客体写入身份" : "已收回客体身份写入权限", "identity-write=" + enabled);
        });
    }

    private void dataCollection(boolean enabled) {
        withAnalytics(() -> {
            DemoAnalytics.setDataCollection(enabled);
            status(enabled ? "已请求开启采集" : "已请求暂停采集", "collect=" + enabled);
        });
    }

    private void withAnalytics(Runnable action) {
        if (DemoAnalytics.isReady()) {
            action.run();
        } else {
            status("GrowingIO 尚未就绪", "analytics-unavailable");
        }
    }

    private void button(String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(view -> action.run());
        controls.addView(button);
    }

    private static void status(String label, String marker) {
        MainActivity activity = activeControls.get();
        if (activity != null) activity.stateText.setText(label);
        Log.i(TAG, "native " + marker);
    }
}
