package com.huisheng.huijing;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String UPDATER_PREFS = "EchoUpdaterPrefs";
    private static final String KEY_LAST_APK = "lastApkKey";
    private static final String KEY_ACTIVE_BUNDLE_ID = "activeBundleId";
    private static final String KEY_ACTIVE_BUNDLE_PATH = "activeBundlePath";
    private static final String KEY_VERIFIED_BUNDLE_ID = "verifiedBundleId";
    private static final String KEY_VERIFIED_BUNDLE_PATH = "verifiedBundlePath";
    private static final String KEY_STAGED_BUNDLE_ID = "stagedBundleId";
    private static final String KEY_STAGED_BUNDLE_PATH = "stagedBundlePath";
    private static final String KEY_STAGED_APP_VERSION = "stagedAppVersion";
    private static final String KEY_STAGED_CHANGELOG = "stagedChangelog";
    private static final String KEY_UNVERIFIED_BUNDLE_ID = "unverifiedBundleId";
    private static final String KEY_BOOT_ATTEMPTS = "bootAttempts";
    private static final String KEY_FAILED_BUNDLE_ID = "failedBundleId";
    private static final String KEY_ROLLED_BACK_FROM = "rolledBackFrom";
    private static final String KEY_DOWNLOADED_APK_PATH = "downloadedApkPath";
    private static final String KEY_DOWNLOADED_APK_VERSION = "downloadedApkVersion";

    private static final int MAX_REDIRECTS = 8;
    private static final int CONNECT_TIMEOUT_MS = 20000;
    private static final int READ_TIMEOUT_MS = 45000;

    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final AtomicBoolean otaBusy = new AtomicBoolean(false);
    private final AtomicBoolean apkBusy = new AtomicBoolean(false);

    /**
     * Called from MainActivity.onCreate() BEFORE super.onCreate().
     * Handles:
     * 1. Clearing stale OTA state when a new APK binary is installed.
     * 2. Crash-safe rollback if a newly applied OTA bundle failed to boot cleanly.
     * 3. Auto-promoting any previously staged OTA bundle on cold start.
     */
    public static void prepareStartupOta(Context ctx) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
            SharedPreferences capPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

            String currentApkKey = getApkSignatureKey(ctx);
            String lastApkKey = prefs.getString(KEY_LAST_APK, "");

            if (!currentApkKey.equals(lastApkKey)) {
                capPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
                prefs.edit()
                    .putString(KEY_LAST_APK, currentApkKey)
                    .putString(KEY_ACTIVE_BUNDLE_ID, "")
                    .putString(KEY_ACTIVE_BUNDLE_PATH, "")
                    .putString(KEY_VERIFIED_BUNDLE_ID, "")
                    .putString(KEY_VERIFIED_BUNDLE_PATH, "")
                    .putString(KEY_STAGED_BUNDLE_ID, "")
                    .putString(KEY_STAGED_BUNDLE_PATH, "")
                    .putString(KEY_STAGED_APP_VERSION, "")
                    .putString(KEY_STAGED_CHANGELOG, "")
                    .putString(KEY_UNVERIFIED_BUNDLE_ID, "")
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .putString(KEY_FAILED_BUNDLE_ID, "")
                    .putString(KEY_ROLLED_BACK_FROM, "")
                    .putString(KEY_DOWNLOADED_APK_PATH, "")
                    .putString(KEY_DOWNLOADED_APK_VERSION, "")
                    .apply();
                deleteRecursive(new File(ctx.getFilesDir(), "ota_bundles"));
                deleteRecursive(new File(ctx.getFilesDir(), "ota_tmp"));
                deleteRecursive(new File(ctx.getCacheDir(), "updates"));
                return;
            }

            // 1. Check crash rollback for unverified OTA bundle
            String unverifiedId = prefs.getString(KEY_UNVERIFIED_BUNDLE_ID, "");
            int bootAttempts = prefs.getInt(KEY_BOOT_ATTEMPTS, 0);
            if (!unverifiedId.isEmpty()) {
                if (bootAttempts >= 2) {
                    String verifiedPath = prefs.getString(KEY_VERIFIED_BUNDLE_PATH, "");
                    String verifiedId = prefs.getString(KEY_VERIFIED_BUNDLE_ID, "");
                    if (!verifiedPath.isEmpty() && isValidBundleDir(new File(verifiedPath))) {
                        capPrefs.edit().putString(WebView.CAP_SERVER_PATH, verifiedPath).apply();
                        prefs.edit()
                            .putString(KEY_ACTIVE_BUNDLE_PATH, verifiedPath)
                            .putString(KEY_ACTIVE_BUNDLE_ID, verifiedId)
                            .putString(KEY_FAILED_BUNDLE_ID, unverifiedId)
                            .putString(KEY_ROLLED_BACK_FROM, unverifiedId)
                            .putString(KEY_UNVERIFIED_BUNDLE_ID, "")
                            .putInt(KEY_BOOT_ATTEMPTS, 0)
                            .apply();
                    } else {
                        capPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
                        prefs.edit()
                            .putString(KEY_ACTIVE_BUNDLE_PATH, "")
                            .putString(KEY_ACTIVE_BUNDLE_ID, "")
                            .putString(KEY_FAILED_BUNDLE_ID, unverifiedId)
                            .putString(KEY_ROLLED_BACK_FROM, unverifiedId)
                            .putString(KEY_UNVERIFIED_BUNDLE_ID, "")
                            .putInt(KEY_BOOT_ATTEMPTS, 0)
                            .apply();
                    }
                    return;
                } else {
                    prefs.edit().putInt(KEY_BOOT_ATTEMPTS, bootAttempts + 1).apply();
                }
            }

            // 2. Promote staged OTA bundle on cold start
            String stagedPath = prefs.getString(KEY_STAGED_BUNDLE_PATH, "");
            String stagedId = prefs.getString(KEY_STAGED_BUNDLE_ID, "");
            if (!stagedPath.isEmpty() && !stagedId.isEmpty() && isValidBundleDir(new File(stagedPath))) {
                capPrefs.edit().putString(WebView.CAP_SERVER_PATH, stagedPath).apply();
                prefs.edit()
                    .putString(KEY_ACTIVE_BUNDLE_PATH, stagedPath)
                    .putString(KEY_ACTIVE_BUNDLE_ID, stagedId)
                    .putString(KEY_UNVERIFIED_BUNDLE_ID, stagedId)
                    .putInt(KEY_BOOT_ATTEMPTS, 1)
                    .putString(KEY_STAGED_BUNDLE_PATH, "")
                    .putString(KEY_STAGED_BUNDLE_ID, "")
                    .putString(KEY_STAGED_APP_VERSION, "")
                    .putString(KEY_STAGED_CHANGELOG, "")
                    .apply();
            }

            // 3. Guard against broken/missing serverBasePath
            String serverPath = capPrefs.getString(WebView.CAP_SERVER_PATH, "");
            if (serverPath != null && !serverPath.isEmpty() && !isValidBundleDir(new File(serverPath))) {
                capPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
                prefs.edit()
                    .putString(KEY_ACTIVE_BUNDLE_PATH, "")
                    .putString(KEY_ACTIVE_BUNDLE_ID, "")
                    .putString(KEY_UNVERIFIED_BUNDLE_ID, "")
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .apply();
            }
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void getUpdateState(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
        SharedPreferences capPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        String appVersion = "1.0.0";
        long versionCode = 1;
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (pi.versionName != null) appVersion = pi.versionName;
            versionCode = PackageInfoCompat.getLongVersionCode(pi);
        } catch (Exception ignored) {
        }

        int nativeVersion = readNativeVersion(ctx);
        String activePath = capPrefs.getString(WebView.CAP_SERVER_PATH, "");
        boolean isUsingOta = activePath != null && !activePath.isEmpty() && isValidBundleDir(new File(activePath));
        String stagedPath = prefs.getString(KEY_STAGED_BUNDLE_PATH, "");
        boolean hasStaged = stagedPath != null && !stagedPath.isEmpty() && isValidBundleDir(new File(stagedPath));

        String apkPath = prefs.getString(KEY_DOWNLOADED_APK_PATH, "");
        boolean hasDownloadedApk = apkPath != null && !apkPath.isEmpty() && new File(apkPath).isFile();

        boolean canInstallPackages = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            canInstallPackages = ctx.getPackageManager().canRequestPackageInstalls();
        }

        JSObject ret = new JSObject();
        ret.put("appVersion", appVersion);
        ret.put("versionCode", versionCode);
        ret.put("nativeVersion", nativeVersion);
        ret.put("isUsingOta", isUsingOta);
        ret.put("activeBundleId", isUsingOta ? prefs.getString(KEY_ACTIVE_BUNDLE_ID, "") : "");
        ret.put("hasStagedBundle", hasStaged);
        ret.put("stagedBundleId", hasStaged ? prefs.getString(KEY_STAGED_BUNDLE_ID, "") : "");
        ret.put("stagedAppVersion", hasStaged ? prefs.getString(KEY_STAGED_APP_VERSION, "") : "");
        ret.put("stagedChangelog", hasStaged ? prefs.getString(KEY_STAGED_CHANGELOG, "") : "");
        ret.put("failedBundleId", prefs.getString(KEY_FAILED_BUNDLE_ID, ""));
        ret.put("rolledBackFrom", prefs.getString(KEY_ROLLED_BACK_FROM, ""));
        ret.put("hasDownloadedApk", hasDownloadedApk);
        ret.put("downloadedApkVersion", hasDownloadedApk ? prefs.getString(KEY_DOWNLOADED_APK_VERSION, "") : "");
        ret.put("canRequestPackageInstalls", canInstallPackages);
        call.resolve(ret);
    }

    @PluginMethod
    public void confirmBundleReady(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
        SharedPreferences capPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        String activePath = capPrefs.getString(WebView.CAP_SERVER_PATH, "");
        String activeId = prefs.getString(KEY_ACTIVE_BUNDLE_ID, "");
        String prevVerifiedPath = prefs.getString(KEY_VERIFIED_BUNDLE_PATH, "");
        String rolledBackFrom = prefs.getString(KEY_ROLLED_BACK_FROM, "");

        SharedPreferences.Editor ed = prefs.edit();
        ed.putString(KEY_UNVERIFIED_BUNDLE_ID, "");
        ed.putInt(KEY_BOOT_ATTEMPTS, 0);
        ed.putString(KEY_ROLLED_BACK_FROM, "");

        if (activePath != null && !activePath.isEmpty() && isValidBundleDir(new File(activePath))) {
            ed.putString(KEY_VERIFIED_BUNDLE_PATH, activePath);
            ed.putString(KEY_VERIFIED_BUNDLE_ID, activeId);
        }
        ed.apply();

        // Clean up unused older OTA bundle directories, keeping active, previous verified, and staged
        final String keep1 = activePath != null ? activePath : "";
        final String keep2 = prevVerifiedPath != null ? prevVerifiedPath : "";
        final String keep3 = prefs.getString(KEY_STAGED_BUNDLE_PATH, "");
        executor.execute(() -> pruneOldBundles(ctx, keep1, keep2, keep3));

        JSObject ret = new JSObject();
        ret.put("confirmed", true);
        ret.put("rolledBackFrom", rolledBackFrom);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadOtaBundle(PluginCall call) {
        final String url = call.getString("url", "");
        final String bundleId = call.getString("bundleId", "");
        final String expectedSha256 = call.getString("sha256", "");
        final String appVersion = call.getString("appVersion", "");
        final String changelog = call.getString("changelog", "");

        if (url == null || url.isEmpty() || bundleId == null || bundleId.isEmpty()) {
            call.reject("缺少热更新包地址或版本标识");
            return;
        }
        if (!otaBusy.compareAndSet(false, true)) {
            call.reject("正在下载更新，请稍候");
            return;
        }

        executor.execute(() -> {
            File tmpZip = null;
            File extractTmpDir = null;
            try {
                Context ctx = getContext();
                String safeId = sanitizeId(bundleId);
                File tmpRoot = new File(ctx.getFilesDir(), "ota_tmp");
                File bundlesRoot = new File(ctx.getFilesDir(), "ota_bundles");
                if (!tmpRoot.exists()) tmpRoot.mkdirs();
                if (!bundlesRoot.exists()) bundlesRoot.mkdirs();

                tmpZip = new File(tmpRoot, safeId + "_" + System.currentTimeMillis() + ".zip");
                String actualSha256 = downloadFileWithProgress(url, tmpZip, "ota");

                if (expectedSha256 != null && !expectedSha256.trim().isEmpty()) {
                    if (!expectedSha256.trim().equalsIgnoreCase(actualSha256)) {
                        throw new IOException("更新包完整性校验失败，请重试");
                    }
                }

                extractTmpDir = new File(tmpRoot, "extract_" + safeId + "_" + System.currentTimeMillis());
                if (!extractTmpDir.mkdirs()) {
                    throw new IOException("无法创建解压临时目录");
                }
                unzipSafely(tmpZip, extractTmpDir);

                if (!isValidBundleDir(extractTmpDir)) {
                    throw new IOException("更新包缺少入口文件 index.html");
                }

                File finalDir = new File(bundlesRoot, safeId);
                if (finalDir.exists()) {
                    deleteRecursive(finalDir);
                }
                if (!extractTmpDir.renameTo(finalDir)) {
                    copyDirectory(extractTmpDir, finalDir);
                    deleteRecursive(extractTmpDir);
                }
                extractTmpDir = null;

                SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_STAGED_BUNDLE_ID, bundleId)
                    .putString(KEY_STAGED_BUNDLE_PATH, finalDir.getAbsolutePath())
                    .putString(KEY_STAGED_APP_VERSION, appVersion != null ? appVersion : "")
                    .putString(KEY_STAGED_CHANGELOG, changelog != null ? changelog : "")
                    .apply();

                JSObject ret = new JSObject();
                ret.put("staged", true);
                ret.put("bundleId", bundleId);
                ret.put("path", finalDir.getAbsolutePath());
                ret.put("sha256", actualSha256);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("下载热更新失败: " + e.getMessage());
            } finally {
                if (tmpZip != null && tmpZip.exists()) {
                    tmpZip.delete();
                }
                if (extractTmpDir != null && extractTmpDir.exists()) {
                    deleteRecursive(extractTmpDir);
                }
                otaBusy.set(false);
            }
        });
    }

    @PluginMethod
    public void applyStagedBundle(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
        String stagedPath = prefs.getString(KEY_STAGED_BUNDLE_PATH, "");
        String stagedId = prefs.getString(KEY_STAGED_BUNDLE_ID, "");

        if (stagedPath == null || stagedPath.isEmpty() || !isValidBundleDir(new File(stagedPath))) {
            call.reject("没有可应用的已下载热更新包");
            return;
        }

        SharedPreferences capPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
        capPrefs.edit().putString(WebView.CAP_SERVER_PATH, stagedPath).apply();
        prefs.edit()
            .putString(KEY_ACTIVE_BUNDLE_PATH, stagedPath)
            .putString(KEY_ACTIVE_BUNDLE_ID, stagedId)
            .putString(KEY_UNVERIFIED_BUNDLE_ID, stagedId)
            .putInt(KEY_BOOT_ATTEMPTS, 1)
            .putString(KEY_STAGED_BUNDLE_PATH, "")
            .putString(KEY_STAGED_BUNDLE_ID, "")
            .putString(KEY_STAGED_APP_VERSION, "")
            .putString(KEY_STAGED_CHANGELOG, "")
            .apply();

        JSObject ret = new JSObject();
        ret.put("applied", true);
        ret.put("bundleId", stagedId);
        call.resolve(ret);

        final String targetPath = stagedPath;
        if (getBridge() != null) {
            getBridge().setServerBasePath(targetPath);
        }
    }

    @PluginMethod
    public void resetToBuiltin(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
        SharedPreferences capPrefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        capPrefs.edit().putString(WebView.CAP_SERVER_PATH, "").apply();
        prefs.edit()
            .putString(KEY_ACTIVE_BUNDLE_PATH, "")
            .putString(KEY_ACTIVE_BUNDLE_ID, "")
            .putString(KEY_VERIFIED_BUNDLE_PATH, "")
            .putString(KEY_VERIFIED_BUNDLE_ID, "")
            .putString(KEY_STAGED_BUNDLE_PATH, "")
            .putString(KEY_STAGED_BUNDLE_ID, "")
            .putString(KEY_UNVERIFIED_BUNDLE_ID, "")
            .putInt(KEY_BOOT_ATTEMPTS, 0)
            .apply();

        JSObject ret = new JSObject();
        ret.put("reset", true);
        call.resolve(ret);

        if (getBridge() != null) {
            getBridge().setServerAssetPath("public");
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final String url = call.getString("url", "");
        final String expectedSha256 = call.getString("sha256", "");
        final String fileName = call.getString("fileName", "huisheng-huijing-latest.apk");
        final String versionName = call.getString("versionName", "");

        if (url == null || url.isEmpty()) {
            call.reject("缺少 APK 下载地址");
            return;
        }
        if (!apkBusy.compareAndSet(false, true)) {
            call.reject("正在下载安装包，请稍候");
            return;
        }

        executor.execute(() -> {
            File partFile = null;
            try {
                Context ctx = getContext();
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();

                String safeName = sanitizeFileName(fileName);
                if (!safeName.toLowerCase(Locale.US).endsWith(".apk")) {
                    safeName = safeName + ".apk";
                }
                File targetFile = new File(updatesDir, safeName);
                partFile = new File(updatesDir, safeName + ".part");

                String actualSha256 = downloadFileWithProgress(url, partFile, "apk");
                if (expectedSha256 != null && !expectedSha256.trim().isEmpty()) {
                    if (!expectedSha256.trim().equalsIgnoreCase(actualSha256)) {
                        throw new IOException("APK 完整性校验失败，请重试");
                    }
                }

                if (targetFile.exists()) targetFile.delete();
                if (!partFile.renameTo(targetFile)) {
                    throw new IOException("写入安装包文件失败");
                }
                partFile = null;

                SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_DOWNLOADED_APK_PATH, targetFile.getAbsolutePath())
                    .putString(KEY_DOWNLOADED_APK_VERSION, versionName != null ? versionName : "")
                    .apply();

                triggerInstallOrPermission(call, targetFile);
            } catch (Exception e) {
                call.reject("下载安装包失败: " + e.getMessage());
            } finally {
                if (partFile != null && partFile.exists()) {
                    partFile.delete();
                }
                apkBusy.set(false);
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(UPDATER_PREFS, Activity.MODE_PRIVATE);
        String apkPath = prefs.getString(KEY_DOWNLOADED_APK_PATH, "");
        if (apkPath == null || apkPath.isEmpty()) {
            call.reject("尚未下载安装包");
            return;
        }
        File apkFile = new File(apkPath);
        if (!apkFile.isFile()) {
            call.reject("已下载的安装包已失效，请重新下载");
            return;
        }
        triggerInstallOrPermission(call, apkFile);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("缺少链接地址");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("无法打开链接: " + e.getMessage());
        }
    }

    private void triggerInstallOrPermission(PluginCall call, File apkFile) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settingsIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(settingsIntent);
            } catch (Exception ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("status", "need_permission");
            ret.put("apkPath", apkFile.getAbsolutePath());
            call.resolve(ret);
            return;
        }

        try {
            Uri contentUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(installIntent);

            JSObject ret = new JSObject();
            ret.put("status", "installing");
            ret.put("apkPath", apkFile.getAbsolutePath());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("调起系统安装界面失败: " + e.getMessage());
        }
    }

    private String downloadFileWithProgress(String urlStr, File destFile, String type) throws Exception {
        HttpURLConnection conn = openConnectionWithRedirects(urlStr);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IOException("服务器返回错误状态码 (" + code + ")");
            }
            long total = -1L;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                total = conn.getContentLengthLong();
            } else {
                String cl = conn.getHeaderField("Content-Length");
                if (cl != null) {
                    try {
                        total = Long.parseLong(cl.trim());
                    } catch (Exception ignored) {
                    }
                }
            }
            MessageDigest md = MessageDigest.getInstance("SHA-256");

            long downloaded = 0;
            long lastEmitMs = 0;
            byte[] buf = new byte[16384];
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(destFile)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    downloaded += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmitMs >= 150) {
                        lastEmitMs = now;
                        emitProgress(type, downloaded, total);
                    }
                }
                out.flush();
            }
            emitProgress(type, downloaded, total > 0 ? total : downloaded);
            return toHex(md.digest());
        } finally {
            conn.disconnect();
        }
    }

    private void emitProgress(String type, long downloaded, long total) {
        JSObject ev = new JSObject();
        ev.put("type", type);
        ev.put("downloaded", downloaded);
        ev.put("total", total);
        int percent = total > 0 ? (int) Math.min(100, Math.round((downloaded * 100.0) / total)) : -1;
        ev.put("percent", percent);
        notifyListeners("updateProgress", ev, false);
    }

    private static HttpURLConnection openConnectionWithRedirects(String urlStr) throws IOException {
        String currentUrl = urlStr;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", "EchoCanvas-Android-Updater/1.0");
            conn.setRequestProperty("Cache-Control", "no-cache");
            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_MOVED_TEMP
                || status == HttpURLConnection.HTTP_MOVED_PERM
                || status == HttpURLConnection.HTTP_SEE_OTHER
                || status == 307
                || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new IOException("重定向响应缺少目标地址");
                }
                currentUrl = new URL(url, location).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("下载重定向次数过多");
    }

    private static void unzipSafely(File zipFile, File targetDir) throws IOException {
        String targetCanonical = targetDir.getCanonicalPath();
        byte[] buf = new byte[16384];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (name == null || name.isEmpty()) continue;
                File outFile = new File(targetDir, name);
                String outCanonical = outFile.getCanonicalPath();
                if (!outCanonical.equals(targetCanonical) && !outCanonical.startsWith(targetCanonical + File.separator)) {
                    throw new IOException("非法压缩包路径: " + name);
                }
                if (entry.isDirectory()) {
                    if (!outFile.exists()) outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buf)) > 0) {
                            fos.write(buf, 0, len);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static boolean isValidBundleDir(File dir) {
        return dir != null && dir.isDirectory() && new File(dir, "index.html").isFile();
    }

    private static int readNativeVersion(Context ctx) {
        try {
            int resId = ctx.getResources().getIdentifier("echo_native_version", "string", ctx.getPackageName());
            if (resId != 0) {
                String val = ctx.getString(resId);
                if (val != null && !val.trim().isEmpty()) {
                    return Integer.parseInt(val.trim());
                }
            }
        } catch (Exception ignored) {
        }
        return 1;
    }

    private static String getApkSignatureKey(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = PackageInfoCompat.getLongVersionCode(pi);
            String name = pi.versionName != null ? pi.versionName : "";
            return code + ":" + name;
        } catch (Exception e) {
            return "unknown";
        }
    }

    private static void pruneOldBundles(Context ctx, String keep1, String keep2, String keep3) {
        File bundlesRoot = new File(ctx.getFilesDir(), "ota_bundles");
        if (!bundlesRoot.isDirectory()) return;
        File[] children = bundlesRoot.listFiles();
        if (children == null) return;
        for (File child : children) {
            String abs = child.getAbsolutePath();
            if (abs.equals(keep1) || abs.equals(keep2) || abs.equals(keep3)) continue;
            deleteRecursive(child);
        }
    }

    private static void copyDirectory(File src, File dst) throws IOException {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) {
                throw new IOException("无法创建目录: " + dst.getAbsolutePath());
            }
            File[] children = src.listFiles();
            if (children != null) {
                for (File child : children) {
                    copyDirectory(child, new File(dst, child.getName()));
                }
            }
        } else {
            byte[] buf = new byte[16384];
            try (InputStream in = new FileInputStream(src);
                 FileOutputStream out = new FileOutputStream(dst)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
            }
        }
    }

    private static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        file.delete();
    }

    private static String sanitizeId(String raw) {
        String clean = raw.replaceAll("[^a-zA-Z0-9._-]", "_");
        return clean.isEmpty() ? ("b_" + System.currentTimeMillis()) : clean;
    }

    private static String sanitizeFileName(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "huisheng-huijing-latest.apk";
        String clean = raw.replaceAll("[^a-zA-Z0-9._-]", "_");
        return clean.isEmpty() ? "huisheng-huijing-latest.apk" : clean;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }
}
