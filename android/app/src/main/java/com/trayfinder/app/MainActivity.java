package com.trayfinder.app;

import android.app.Activity;
import android.Manifest;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.content.ContentResolver;
import android.provider.MediaStore;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 次品 Color Tray 查找系统 —— 安卓 WebView 壳
 * - 界面壳优先加载私有目录缓存；后台拉取云端最新壳，版本更新则写缓存并本次启动自动重载
 * - 云端数据走 GitHub Contents API；令牌由原生层持有，经 JS 桥注入
 * - 纯 WebView，不打包 native so，兼容 armv7 / arm64 旧设备
 * - WebChromeClient.onShowFileChooser 支持网页 <input type="file"> 选图
 */
public class MainActivity extends Activity {

    private static final String GH_OWNER = "a872617";
    private static final String GH_REPO = "trayfinder-data";
    private static final String DATA_PATH = "data/tray.json";
    private static final String HTML_URL = "https://a872617.github.io/trayfinder-app/index.html";
    /** 令牌打包时注入，源码保持占位符 */
    private static final String TOKEN = "__GH_TOKEN__";
    private static final int REQ_FILE = 1001;
    private static final int REQ_CAMERA = 1002;
    private static final int REQ_PERM_CAMERA = 1003;

    private WebView web;
    private File cacheFile;
    private ValueCallback<Uri[]> fileCb;
    private Uri cameraUri;
    private Runnable pendingCameraAction;
    private boolean reloaded = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        cacheFile = new File(getFilesDir(), "web.html");

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setDatabaseEnabled(true);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                injectBridge();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = callback;
                Intent gallery = new Intent(Intent.ACTION_GET_CONTENT);
                gallery.addCategory(Intent.CATEGORY_OPENABLE);
                gallery.setType("image/*");
                Intent camera = null;
                try {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                    cameraUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                    camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    if (cameraUri != null) camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                } catch (Exception e) { camera = null; cameraUri = null; }
                Intent chooser = new Intent(Intent.ACTION_CHOOSER);
                chooser.putExtra(Intent.EXTRA_INTENT, gallery);
                if (camera != null) {
                    chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
                }
                chooser.putExtra(Intent.EXTRA_TITLE, "选择图片来源");
                try {
                    startActivityForResult(chooser, REQ_FILE);
                } catch (Exception e) {
                    if (fileCb != null) fileCb.onReceiveValue(null);
                    fileCb = null;
                }
                return true;
            }
        });
        setContentView(web);

        loadInitial();
        checkUpdate();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE) {
            Uri[] result = null;
            if (resultCode == RESULT_OK) {
                if (data != null && data.getData() != null) result = new Uri[]{data.getData()};
                else if (cameraUri != null) result = new Uri[]{cameraUri};
            }
            if (fileCb != null) {
                fileCb.onReceiveValue(result);
                fileCb = null;
            }
            cameraUri = null;
        } else if (requestCode == REQ_CAMERA) {
            final Uri photo = cameraUri;
            cameraUri = null;
            if (resultCode == RESULT_OK && photo != null) {
                String dataUrl = uriToDataUrl(photo);
                if (dataUrl != null) {
                    final String js = "window.__onCameraPhoto && window.__onCameraPhoto(" + org.json.JSONObject.quote(dataUrl) + ")";
                    runOnUiThread(new Runnable() {
                        @Override public void run() { web.evaluateJavascript(js, null); }
                    });
                }
            }
        }
    }

    private boolean cameraPermGranted() {
        if (Build.VERSION.SDK_INT >= 23) {
            return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private void requestCameraThen(final Runnable action) {
        if (cameraPermGranted()) { action.run(); return; }
        pendingCameraAction = action;
        if (Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_PERM_CAMERA);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PERM_CAMERA) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted && pendingCameraAction != null) {
                Runnable r = pendingCameraAction; pendingCameraAction = null; r.run();
            } else {
                pendingCameraAction = null;
                runOnUiThread(() -> web.evaluateJavascript("alert('相机权限被拒绝，无法拍照')", null));
            }
        }
    }

    private void startCameraActivity() {
        Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        try {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            cameraUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (cameraUri != null) cam.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
        } catch (Exception e) { cameraUri = null; }
        if (cam.resolveActivity(getPackageManager()) == null) {
            runOnUiThread(() -> web.evaluateJavascript("alert('未找到可拍照的相机应用')", null));
            return;
        }
        startActivityForResult(cam, REQ_CAMERA);
    }

    /** 读取 Uri 图片为 dataURL（base64），供网页侧相机回调使用 */
    private String uriToDataUrl(Uri uri) {
        try (InputStream in = getContentResolver().openInputStream(uri);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            if (in == null) return null;
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
            return "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    private void loadInitial() {
        if (cacheFile.exists() && cacheFile.length() > 1000) {
            web.loadUrl("file://" + cacheFile.getAbsolutePath());
        } else {
            web.loadUrl("file:///android_asset/index.html");
        }
    }

    /** 后台拉取最新界面壳：版本更新才写缓存并本次启动自动重载；相同/更旧则保留本地 */
    private void checkUpdate() { checkUpdate(false); }

    private void checkUpdate(final boolean force) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String html = fetch(HTML_URL + "?t=" + System.currentTimeMillis());
                    if (html == null || html.length() <= 1000 || html.indexOf("<html") < 0) return;
                    long remote = readBuild(html);
                    if (remote <= 0) return;
                    long local = currentBuild();
                    if (remote > local) {
                        writeFile(cacheFile, html);
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (!reloaded) {
                                    reloaded = true;
                                    web.loadUrl("file://" + cacheFile.getAbsolutePath());
                                }
                            }
                        });
                    } else if (force && cacheFile.length() > 1000) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                web.loadUrl("file://" + cacheFile.getAbsolutePath());
                            }
                        });
                    }
                } catch (Exception ignored) {
                }
            }
        }).start();
    }

    private long currentBuild() {
        String html;
        if (cacheFile.exists() && cacheFile.length() > 1000) {
            html = readFile(cacheFile);
        } else {
            html = readAsset();
        }
        return readBuild(html);
    }

    private long readBuild(String html) {
        if (html == null) return 0;
        Matcher m = Pattern.compile("BUILD=\\s*(\\d+)").matcher(html);
        if (m.find()) {
            try {
                return Long.parseLong(m.group(1));
            } catch (Exception e) {
            }
        }
        return 0;
    }

    private String readAsset() {
        try {
            InputStream in = getAssets().open("index.html");
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
            in.close();
            return bos.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private String readFile(File f) {
        try (FileInputStream fis = new FileInputStream(f)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    /** 把原生桥适配成网页侧 window.trayBridge */
    private void injectBridge() {
        String js = "window.trayBridge={isElectron:false,canWrite:true,"
                + "cloudGet:function(){return JSON.parse(AndroidBridge.cloudGet());},"
                + "cloudPut:function(p){return JSON.parse(AndroidBridge.cloudPut(JSON.stringify(p)));},"
                + "reloadShell:function(){return JSON.parse(AndroidBridge.reloadShell());}};";
        web.evaluateJavascript(js, null);
    }

    /** JS 桥：供网页读写云端数据 */
    class Bridge {

        @JavascriptInterface
        public String cloudGet() {
            try {
                String api = "/repos/" + GH_OWNER + "/" + GH_REPO + "/contents/" + DATA_PATH;
                HttpResp r = github("GET", api, null);
                if (r.status == 404) return "{\"ok\":false,\"message\":\"云端暂无数据\"}";
                if (r.status != 200) return "{\"ok\":false,\"message\":\"HTTP " + r.status + "\"}";
                JSONObject jo = new JSONObject(r.body);
                String content = jo.optString("content", "");
                String dataStr = new String(Base64.decode(content, Base64.DEFAULT), StandardCharsets.UTF_8);
                JSONObject data = new JSONObject(dataStr);
                long ts = data.optLong("ts", 0);
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("ts", ts);
                out.put("data", data);
                out.put("sha", jo.optString("sha", ""));
                return out.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"message\":\"" + e.getMessage() + "\"}";
            }
        }

        @JavascriptInterface
        public String cloudPut(String payload) {
            try {
                if (payload == null || payload.trim().isEmpty()) {
                    return "{\"ok\":false,\"message\":\"空数据，拒绝上传\"}";
                }
                /* 校验必须是合法 JSON 对象，防止把 undefined/非法文本写坏云端 */
                try { new JSONObject(payload); }
                catch (Exception je) { return "{\"ok\":false,\"message\":\"数据格式非法，拒绝上传\"}"; }
                String api = "/repos/" + GH_OWNER + "/" + GH_REPO + "/contents/" + DATA_PATH;
                String content = Base64.encodeToString(payload.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                String sha = null;
                try {
                    HttpResp g = github("GET", api, null);
                    if (g.status == 200) sha = new JSONObject(g.body).optString("sha", null);
                } catch (Exception ignored) {
                }
                JSONObject body = new JSONObject();
                body.put("message", "update tray data @ " + System.currentTimeMillis());
                body.put("content", content);
                body.put("branch", "main");
                if (sha != null) body.put("sha", sha);
                HttpResp r = github("PUT", api, body.toString());
                if (r.status >= 200 && r.status < 300) return "{\"ok\":true}";
                return "{\"ok\":false,\"message\":\"HTTP " + r.status + "\"}";
            } catch (Exception e) {
                return "{\"ok\":false,\"message\":\"" + e.getMessage() + "\"}";
            }
        }

        /** 网页手动触发：重新拉取线上最新壳并切换 */
        @JavascriptInterface
        public String reloadShell() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    reloaded = false;
                    checkUpdate(true);
                }
            });
            return "{\"ok\":true}";
        }

        /** 调起系统相机拍照，结果经 onActivityResult 回传网页 window.__onCameraPhoto */
        @JavascriptInterface
        public String takePhoto() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    requestCameraThen(new Runnable() {
                        @Override public void run() { startCameraActivity(); }
                    });
                }
            });
            return "{\"ok\":true}";
        }

        /** 保存网页传来的 dataURL 图片到系统相册/Pictures，供 WebView 下载图片 */
        @JavascriptInterface
        public String saveImage(String dataUrl, String name) {
            try {
                String b64 = dataUrl;
                int idx = dataUrl.indexOf(",");
                if (idx >= 0) b64 = dataUrl.substring(idx + 1);
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                String fname = (name == null || name.isEmpty()) ? ("tray_" + System.currentTimeMillis() + ".jpg") : name;
                ContentResolver cr = getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, fname);
                v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TrayFinder");
                }
                Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return "{\"ok\":false,\"message\":\"存储不可用\"}";
                OutputStream os = cr.openOutputStream(uri);
                if (os == null) return "{\"ok\":false,\"message\":\"无法写入\"}";
                os.write(bytes);
                os.close();
                return "{\"ok\":true}";
            } catch (Exception e) {
                return "{\"ok\":false,\"message\":\"" + e.getMessage() + "\"}";
            }
        }
    }

    private static class HttpResp {
        int status;
        String body;
    }

    private HttpResp github(String method, String api, String bodyJson) throws Exception {
        URL url = new URL("https://api.github.com" + api);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod(method);
        conn.setRequestProperty("Authorization", "token " + TOKEN);
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        conn.setRequestProperty("User-Agent", "TrayFinder-Android");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        if (bodyJson != null) {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.getOutputStream().write(bodyJson.getBytes(StandardCharsets.UTF_8));
        }
        int status = conn.getResponseCode();
        InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while (is != null && (n = is.read(buf)) != -1) bos.write(buf, 0, n);
        HttpResp r = new HttpResp();
        r.status = status;
        r.body = bos.toString("UTF-8");
        conn.disconnect();
        return r;
    }

    private String fetch(String urlStr) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
        conn.setRequestProperty("Pragma", "no-cache");
        InputStream is = conn.getInputStream();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
        conn.disconnect();
        return bos.toString("UTF-8");
    }

    private void writeFile(File f, String text) {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
}
