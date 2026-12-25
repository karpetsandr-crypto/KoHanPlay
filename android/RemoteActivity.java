package com.limelight;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.*;

public class RemoteActivity extends Activity {
    private WebView web;
    private SharedPreferences prefs;
    private boolean triedAway;
    private boolean waiting;
    private int attempt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getPreferences(MODE_PRIVATE);
        web = new WebView(this);
        web.setBackgroundColor(0xff080818);
        web.getSettings().setJavaScriptEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                if (url.startsWith("http")) waiting = false;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && waiting) failed();
            }
        });
        web.addJavascriptInterface(this, "Android");
        setContentView(web);
        connect();
    }

    private String get(String key) { return prefs.getString(key, ""); }
    private String mode() { return prefs.getString("mode", "auto"); }

    private void connect() {
        triedAway = false;
        String url = mode().equals("away") ? get("away") : get("url");
        if (url.isEmpty()) settings(); else open(url);
    }

    // пока идёт подключение, на экране есть надпись и кнопка настроек
    private void open(final String url) {
        final int current = ++attempt;
        waiting = false;
        web.stopLoading();
        show("<h2>KoHanPlay</h2><p>Подключаюсь к ПК…</p><button onclick='Android.settings()'>Настройки подключения</button>");
        web.postDelayed(() -> { if (current == attempt) { waiting = true; web.loadUrl(url); } }, 500);
        web.postDelayed(() -> { if (current == attempt && waiting) failed(); }, 8000);
    }

    private void failed() {
        waiting = false;
        String away = get("away");
        if (mode().equals("auto") && !triedAway && !away.isEmpty()) { triedAway = true; open(away); }
        else settings();
    }

    private void show(String body) {
        String style = "<meta name='viewport' content='width=device-width,initial-scale=1'><style>body{background:#080818;color:#ece9ff;font:16px sans-serif;padding:24px}h2{color:#b73eff}input,select,button{width:100%;box-sizing:border-box;font:inherit;padding:14px;margin:8px 0;border-radius:14px;border:1px solid #8a5cff;background:#1a1545;color:#fff}button{background:#7a1ee8}</style>";
        web.loadDataWithBaseURL(null, style + body, "text/html", "utf-8", null);
    }

    @JavascriptInterface public String token() { return get("token"); }
    @JavascriptInterface public void saveToken(String t) { prefs.edit().putString("token", t).apply(); }
    @JavascriptInterface public void saveAway(String u) { prefs.edit().putString("away", u).apply(); }
    @JavascriptInterface public void stream() { startActivity(new Intent(this, PcView.class)); }

    @JavascriptInterface
    public void apply(String url, String away, String mode) {
        final String full = url.startsWith("http") || url.isEmpty() ? url : "http://" + url;
        final String far = away.startsWith("http") || away.isEmpty() ? away : "https://" + away;
        prefs.edit().putString("url", full).putString("away", far).putString("mode", mode).apply();
        runOnUiThread(() -> {
            if (mode.equals("away") && far.isEmpty())
                android.widget.Toast.makeText(this, "Нет внешнего адреса. Включите доступ из интернета в лаунчере и впишите адрес https://…ts.net", android.widget.Toast.LENGTH_LONG).show();
            connect();
        });
    }

    @JavascriptInterface
    public void settings() {
        runOnUiThread(() -> {
            attempt++;
            waiting = false;
            web.stopLoading();
            String home = get("url").replaceAll("[\"<>&]", "");
            String far = get("away").replaceAll("[\"<>&]", "");
            show("<h2>KoHanPlay</h2><p>Адрес из раздела Remote. Первый раз подключайтесь по домашнему Wi-Fi.</p><input id='u' value=\"" + home + "\" placeholder='192.168.1.10:8765'>"
                + "<p>Адрес для чужой сети (из лаунчера, «Готово: https://…»)</p><input id='a' value=\"" + far + "\" placeholder='https://kohanplay.….ts.net'>"
                + "<select id='m'><option value='auto'>Авто</option><option value='home'>Своя сеть</option><option value='away'>Чужая сеть</option></select>"
                + "<button onclick='Android.apply(u.value.trim(),a.value.trim(),m.value)'>Подключиться</button><button onclick='Android.stream()'>Только трансляция</button>"
                + "<script>m.value='" + mode() + "'</script>");
        });
    }
}
