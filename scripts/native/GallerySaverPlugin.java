package com.huisheng.huijing;

import android.content.ContentResolver;
import android.content.ContentValues;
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

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "GallerySaver")
public class GallerySaverPlugin extends Plugin {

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
