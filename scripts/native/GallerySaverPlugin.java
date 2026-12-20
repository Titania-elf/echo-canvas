package com.huisheng.huijing;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.FileProvider;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "GallerySaver")
public class GallerySaverPlugin extends Plugin {

    private static volatile GallerySaverPlugin activeInstance;
    private static volatile JSObject pendingShare;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    public static void handleIncomingIntent(Context ctx, Intent intent) {
        if (ctx == null || intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        JSObject payload = null;

        try {
            if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
                CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
                if (cs != null && cs.toString().trim().length() > 0) {
                    payload = new JSObject();
                    payload.put("type", "text");
                    payload.put("source", "process_text");
                    payload.put("text", cs.toString());
                }
            } else if (Intent.ACTION_SEND.equals(action) && type != null) {
                if (type.startsWith("image/")) {
                    Uri imgUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                    if (imgUri != null) {
                        String dataUrl = readUriToDataUrl(ctx, imgUri, type);
                        if (dataUrl != null) {
                            payload = new JSObject();
                            payload.put("type", "image");
                            payload.put("source", "share_image");
                            payload.put("dataUrl", dataUrl);
                            String extraText = intent.getStringExtra(Intent.EXTRA_TEXT);
                            if (extraText != null) payload.put("text", extraText);
                        }
                    }
                } else if (type.startsWith("text/")) {
                    String extraText = intent.getStringExtra(Intent.EXTRA_TEXT);
                    if (extraText != null && extraText.trim().length() > 0) {
                        payload = new JSObject();
                        payload.put("type", "text");
                        payload.put("source", "share_text");
                        payload.put("text", extraText);
                    }
                }
            }
        } catch (Exception ignored) {
        }

        if (payload != null) {
            GallerySaverPlugin inst = activeInstance;
            if (inst != null && inst.hasListeners("incomingShare")) {
                pendingShare = null;
                inst.notifyListeners("incomingShare", payload, false);
            } else {
                pendingShare = payload;
            }
        }
    }

    private static String readUriToDataUrl(Context ctx, Uri uri, String fallbackMime) {
        try {
            ContentResolver resolver = ctx.getContentResolver();
            String mime = resolver.getType(uri);
            if (mime == null || mime.isEmpty() || mime.equals("image/*")) {
                mime = (fallbackMime != null && !fallbackMime.equals("image/*")) ? fallbackMime : "image/jpeg";
            }
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) return null;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > 12 * 1024 * 1024) break;
                    baos.write(buf, 0, n);
                }
                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                return "data:" + mime + ";base64," + b64;
            }
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject data = pendingShare;
        pendingShare = null;
        JSObject ret = new JSObject();
        if (data != null) {
            ret.put("hasShare", true);
            ret.put("payload", data);
        } else {
            ret.put("hasShare", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void readClipboardText(PluginCall call) {
        JSObject ret = new JSObject();
        String text = "";
        try {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData clip = cm.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence cs = clip.getItemAt(0).coerceToText(getContext());
                    if (cs != null) text = cs.toString();
                }
            }
        } catch (Exception ignored) {
        }
        ret.put("text", text);
        call.resolve(ret);
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        String base64Data = call.getString("base64");
        String fileName = call.getString("fileName", "huisheng_" + System.currentTimeMillis() + ".png");
        String mimeType = call.getString("mimeType", "image/png");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("缺少图片数据");
            return;
        }

        try {
            int commaIdx = base64Data.indexOf(',');
            String pureBase64 = commaIdx >= 0 ? base64Data.substring(commaIdx + 1) : base64Data;
            byte[] imageBytes = Base64.decode(pureBase64, Base64.DEFAULT);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
                values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/回声绘境");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("无法写入系统相册");
                    return;
                }

                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        call.reject("相册写入流打开失败");
                        return;
                    }
                    out.write(imageBytes);
                }

                values.clear();
                values.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, values, null, null);

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("album", "Pictures/回声绘境");
                ret.put("fileName", fileName);
                call.resolve(ret);
            } else {
                File dir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
                    "回声绘境"
                );
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                File outFile = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(imageBytes);
                }
                MediaScannerConnection.scanFile(getContext(), new String[]{outFile.getAbsolutePath()}, new String[]{mimeType}, null);

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("album", "Pictures/回声绘境");
                ret.put("fileName", fileName);
                call.resolve(ret);
            }
        } catch (Exception e) {
            call.reject("保存到系统相册失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareImage(PluginCall call) {
        String base64Data = call.getString("base64");
        String fileName = call.getString("fileName", "huisheng_" + System.currentTimeMillis() + ".png");
        String mimeType = call.getString("mimeType", "image/png");
        String text = call.getString("text", "");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("缺少图片数据");
            return;
        }

        try {
            int commaIdx = base64Data.indexOf(',');
            String pureBase64 = commaIdx >= 0 ? base64Data.substring(commaIdx + 1) : base64Data;
            byte[] imageBytes = Base64.decode(pureBase64, Base64.DEFAULT);

            File cacheDir = new File(getContext().getCacheDir(), "share");
            if (!cacheDir.exists()) {
                cacheDir.mkdirs();
            }
            File outFile = new File(cacheDir, fileName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(imageBytes);
            }

            Uri contentUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                outFile
            );

            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_STREAM, contentUri);
            if (text != null && !text.isEmpty()) {
                intent.putExtra(Intent.EXTRA_TEXT, text);
            }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(intent, "分享图片到 Discord");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("shared", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("系统分享调用失败: " + e.getMessage());
        }
    }
}
