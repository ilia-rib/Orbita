package ru.orbita.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Orbita native Android shell.
 *
 * The whole task manager lives in assets/orbita.html and runs locally (offline.js).
 * This activity adds the two things a WebView cannot provide by itself:
 *  - direct writes into the user's chosen Android calendar via CalendarContract;
 *  - file chooser (import) and MediaStore Downloads (export .orbitasync / .ics).
 *
 * The manifest deliberately has no INTERNET permission. External navigation is blocked.
 */
public class MainActivity extends Activity {
    private static final String TAG = "Orbita";
    private static final int REQUEST_FILE = 2401;
    private static final int REQUEST_CALENDAR_PERMISSION = 2402;
    private static final String START_URL = "file:///android_asset/orbita.html";

    private static final int MAX_LOG_BYTES = 128 * 1024;
    private static final Object LOG_LOCK = new Object();
    private static boolean crashHandlerInstalled = false;
    private static long lastRendererCrash = 0;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private final CopyOnWriteArrayList<ValueCallback<Boolean>> permissionCallbacks = new CopyOnWriteArrayList<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private static File logFile(Context context) { return new File(context.getFilesDir(), "orbita-native.log"); }

    /** Лог оболочки в закрытой папке приложения: сбои Java и WebView, которые не видит страница. Никуда не отправляется. */
    private static void writeLog(Context context, String message, Throwable error) {
        if (error == null) Log.w(TAG, message); else Log.e(TAG, message, error);
        synchronized (LOG_LOCK) {
            try {
                File file = logFile(context);
                if (file.length() > MAX_LOG_BYTES) {
                    byte[] old = Files.readAllBytes(file.toPath());
                    Files.write(file.toPath(), Arrays.copyOfRange(old, old.length / 2, old.length));
                }
                String time = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.ROOT).format(new Date());
                String text = time + " " + message + "\n" + (error == null ? "" : Log.getStackTraceString(error) + "\n");
                try (FileOutputStream os = new FileOutputStream(file, true)) { os.write(text.getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) {
                Log.e(TAG, "Не удалось записать лог", e);
            }
        }
    }

    private static void installCrashHandler(Context app) {
        if (crashHandlerInstalled) return;
        crashHandlerInstalled = true;
        final Thread.UncaughtExceptionHandler system = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            writeLog(app, "Аварийное завершение, поток " + thread.getName(), error);
            if (system != null) system.uncaughtException(thread, error);
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashHandler(getApplicationContext());
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#11162B"));
        window.setNavigationBarColor(Color.parseColor("#FFFFFF"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F4F6FB"));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSafeBrowsingEnabled(true);

        webView.addJavascriptInterface(new NativeBridge(), "OrbitaNative");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme();
                if (scheme.equals("file") && uri.toString().startsWith("file:///android_asset/")) {
                    return false;
                }
                // Orbita is strictly offline: do not open external web pages from inside the app.
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Внешние ссылки отключены в офлайн-приложении", Toast.LENGTH_SHORT).show());
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                boolean local = url != null && url.startsWith("file:///android_asset/");
                return !local;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                writeLog(MainActivity.this, detail.didCrash() ? "Сбой процесса WebView" : "Android завершил процесс WebView из-за нехватки памяти", null);
                long now = SystemClock.elapsedRealtime();
                // Повторный сбой сразу после перезапуска: пусть Android закроет приложение, а не крутит его по кругу.
                if (lastRendererCrash != 0 && now - lastRendererCrash < 30000) return false;
                lastRendererCrash = now;
                if (webView != null) {
                    ((ViewGroup) webView.getParent()).removeView(webView);
                    webView.destroy();
                    webView = null;
                }
                recreate();
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                String text = message.message() + " (строка " + message.lineNumber() + ")";
                // Попадают и ошибки, случившиеся до загрузки собственного лога страницы.
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) writeLog(MainActivity.this, "Страница: " + text, null);
                else Log.d(TAG, text);
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    try { filePathCallback.onReceiveValue(null); } catch (Exception ignored) { }
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(intent, REQUEST_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    writeLog(MainActivity.this, "Не удалось открыть выбор файла", e);
                    Toast.makeText(MainActivity.this, "Не удалось открыть выбор файла: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    return false;
                }
            }
        });
        webView.loadUrl(START_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_FILE) {
            ValueCallback<Uri[]> callback = filePathCallback;
            filePathCallback = null;
            if (callback == null) return;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                callback.onReceiveValue(new Uri[]{ data.getData() });
            } else {
                callback.onReceiveValue(null);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean hasCalendarPermission() {
        return checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED;
    }

    private void notifyCalendarPermission(boolean granted) {
        final String js = "window.OrbitaNativeEvents && window.OrbitaNativeEvents.onCalendarPermission(" + (granted ? "true" : "false") + ");";
        mainHandler.post(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
            for (ValueCallback<Boolean> cb : permissionCallbacks) {
                try { cb.onReceiveValue(granted); } catch (Exception ignored) { }
            }
            permissionCallbacks.clear();
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_CALENDAR_PERMISSION) {
            boolean granted = grantResults.length >= 2;
            for (int result : grantResults) granted = granted && result == PackageManager.PERMISSION_GRANTED;
            notifyCalendarPermission(granted);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("OrbitaNative");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Methods exposed to the local page as window.OrbitaNative. */
    private class NativeBridge {
        @JavascriptInterface
        public String getLog() {
            synchronized (LOG_LOCK) {
                try {
                    File file = logFile(MainActivity.this);
                    return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : "";
                } catch (Exception e) {
                    return "Не удалось прочитать лог: " + e.getMessage();
                }
            }
        }

        @JavascriptInterface
        public boolean hasCalendarPermission() {
            return MainActivity.this.hasCalendarPermission();
        }

        @JavascriptInterface
        public void requestCalendarPermission() {
            if (hasCalendarPermission()) {
                notifyCalendarPermission(true);
                return;
            }
            runOnUiThread(() -> {
                try {
                    requestPermissions(new String[]{ Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR }, REQUEST_CALENDAR_PERMISSION);
                } catch (Exception e) {
                    writeLog(MainActivity.this, "Не удалось запросить доступ к календарю", e);
                    notifyCalendarPermission(false);
                }
            });
        }

        @JavascriptInterface
        public String getCalendars() {
            JSONObject root = new JSONObject();
            if (!hasCalendarPermission()) {
                try { root.put("error", "Нет разрешения на чтение календаря. Разрешите доступ в настройках Android."); } catch (Exception ignored) { }
                return root.toString();
            }
            JSONArray list = new JSONArray();
            String[] projection = new String[]{
                    CalendarContract.Calendars._ID,
                    CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
                    CalendarContract.Calendars.ACCOUNT_NAME,
                    CalendarContract.Calendars.OWNER_ACCOUNT,
                    CalendarContract.Calendars.CALENDAR_COLOR,
                    CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
                    CalendarContract.Calendars.IS_PRIMARY
            };
            try (Cursor cursor = getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)) {
                if (cursor != null) {
                    int idxId = cursor.getColumnIndex(CalendarContract.Calendars._ID);
                    int idxName = cursor.getColumnIndex(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME);
                    int idxAccount = cursor.getColumnIndex(CalendarContract.Calendars.ACCOUNT_NAME);
                    int idxColor = cursor.getColumnIndex(CalendarContract.Calendars.CALENDAR_COLOR);
                    int idxAccess = cursor.getColumnIndex(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL);
                    int idxPrimary = cursor.getColumnIndex(CalendarContract.Calendars.IS_PRIMARY);
                    while (cursor.moveToNext()) {
                        int access = idxAccess >= 0 ? cursor.getInt(idxAccess) : CalendarContract.Calendars.CAL_ACCESS_OWNER;
                        if (access < CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR) continue; // read-only calendars cannot receive events
                        JSONObject cal = new JSONObject();
                        cal.put("id", String.valueOf(cursor.getLong(idxId)));
                        cal.put("displayName", idxName >= 0 ? String.valueOf(cursor.getString(idxName)) : "Календарь");
                        cal.put("accountName", idxAccount >= 0 && cursor.getString(idxAccount) != null ? cursor.getString(idxAccount) : "");
                        cal.put("color", idxColor >= 0 ? cursor.getInt(idxColor) : 0);
                        cal.put("primary", idxPrimary >= 0 && cursor.getInt(idxPrimary) == 1);
                        list.put(cal);
                    }
                }
            } catch (Exception e) {
                writeLog(MainActivity.this, "Не удалось получить список календарей", e);
                try { root.put("error", "Не удалось получить список календарей: " + e.getMessage()); } catch (Exception ignored) { }
                return root.toString();
            }
            try { root.put("calendars", list); } catch (Exception ignored) { }
            return root.toString();
        }

        @JavascriptInterface
        public String addEvent(String calendarId, String title, String description, String location, long startMs, long endMs, boolean allDay) {
            JSONObject out = new JSONObject();
            try {
                if (!hasCalendarPermission()) throw new SecurityException("Нет разрешения на запись в календарь");
                if (title == null || title.trim().isEmpty()) throw new IllegalArgumentException("Название события пусто");
                long calId;
                try { calId = Long.parseLong(calendarId); } catch (Exception e) { throw new IllegalArgumentException("Некорректный календарь"); }
                if (endMs <= startMs) endMs = startMs + 3600000L;
                ContentValues values = new ContentValues();
                values.put(CalendarContract.Events.CALENDAR_ID, calId);
                values.put(CalendarContract.Events.TITLE, title);
                values.put(CalendarContract.Events.DESCRIPTION, description == null ? "" : description);
                values.put(CalendarContract.Events.EVENT_LOCATION, location == null ? "" : location);
                values.put(CalendarContract.Events.DTSTART, startMs);
                values.put(CalendarContract.Events.DTEND, endMs);
                values.put(CalendarContract.Events.EVENT_TIMEZONE, allDay ? "UTC" : TimeZone.getDefault().getID());
                if (allDay) values.put(CalendarContract.Events.ALL_DAY, 1);
                values.put(CalendarContract.Events.HAS_ALARM, 0);
                Uri uri = getContentResolver().insert(CalendarContract.Events.CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("Календарь не принял событие (возможно, календарь только для чтения)");
                out.put("ok", true);
                out.put("id", ContentUris.parseId(uri));
                out.put("uri", uri.toString());
            } catch (Exception e) {
                writeLog(MainActivity.this, "Не удалось добавить событие в календарь", e);
                try { out.put("ok", false); out.put("error", e.getMessage() == null ? e.toString() : e.getMessage()); } catch (Exception ignored) { }
            }
            return out.toString();
        }

        @JavascriptInterface
        public String saveFile(String filename, String mime, String base64Data) {
            JSONObject out = new JSONObject();
            Uri uri = null;
            try {
                String safeName = (filename == null || filename.trim().isEmpty()) ? "orbita-file.txt" : filename.trim();
                safeName = safeName.replace('/', '_').replace('\\', '_');
                if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                byte[] bytes = Base64.decode(base64Data == null ? "" : base64Data, Base64.DEFAULT);
                ContentResolver resolver = getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Orbita");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("Не удалось создать файл в папке Загрузки");
                try (OutputStream os = resolver.openOutputStream(uri)) {
                    if (os == null) throw new IllegalStateException("Не удалось открыть файл для записи");
                    os.write(bytes);
                    os.flush();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
                out.put("ok", true);
                out.put("name", safeName);
                out.put("uri", uri.toString());
            } catch (Exception e) {
                writeLog(MainActivity.this, "Не удалось сохранить файл", e);
                if (uri != null) { try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { } }
                try { out.put("ok", false); out.put("error", e.getMessage() == null ? e.toString() : e.getMessage()); } catch (Exception ignored) { }
            }
            return out.toString();
        }
    }
}
