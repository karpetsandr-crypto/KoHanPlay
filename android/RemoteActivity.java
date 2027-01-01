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
    private boolean menu;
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
                if (r.isForMainFrame() && waiting) failed("Ошибка: " + e.getDescription());
            }
        });
        web.addJavascriptInterface(this, "Android");
        // отступы под строку состояния и панель навигации телефона
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(0xff080818);
        frame.addView(web);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(frame);
        connect();
    }

    // код из QR, страница забирает его один раз
    @JavascriptInterface
    public String takeCode() {
        String code = get("code");
        put("code", "");
        return code;
    }

    @JavascriptInterface
    public void scan() {
        runOnUiThread(() -> {
            com.google.zxing.integration.android.IntentIntegrator scanner = new com.google.zxing.integration.android.IntentIntegrator(this);
            scanner.setPrompt("Наведите на QR-код в лаунчере");
            scanner.setBeepEnabled(false);
            scanner.setOrientationLocked(false);
            scanner.initiateScan();
        });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        com.google.zxing.integration.android.IntentResult found = com.google.zxing.integration.android.IntentIntegrator.parseActivityResult(request, result, data);
        if (found == null || found.getContents() == null) return;
        android.net.Uri uri = android.net.Uri.parse(found.getContents());
        String url = uri.getQueryParameter("url");
        if (!"kohan".equals(uri.getScheme()) || url == null) {
            android.widget.Toast.makeText(this, "Это не код KoHanPlay", android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        use(uri.getQueryParameter("name"), url, uri.getQueryParameter("away"), uri.getQueryParameter("code"));
    }

    // тот же компьютер обновляется, новый добавляется в список
    private void use(String name, String url, String away, String code) {
        String target = null;
        int next = 0;
        for (String id : ids()) {
            next = Math.max(next, Integer.parseInt(id) + 1);
            String saved = prefs.getString(key("url", id), "");
            if (saved.equals(url) || saved.isEmpty()) target = id;
        }
        SharedPreferences.Editor edit = prefs.edit();
        if (target == null) {
            target = "" + next;
            edit.putString("ids", prefs.getString("ids", "0") + "," + target);
        }
        edit.putString("pc", target).commit();
        put("name", name == null ? "" : name);
        put("url", url);
        if (away != null && !away.isEmpty()) put("away", away);
        put("mode", "auto");
        put("code", code == null ? "" : code);
        connect();
    }

    @JavascriptInterface
    public void pick(String name, String url) {
        runOnUiThread(() -> use(name, url, null, null));
    }

    // опрашивает все адреса домашней сети на порту KoHanPlay
    @JavascriptInterface
    public void find() {
        runOnUiThread(() -> {
            attempt++;
            waiting = false;
            final int current = attempt;
            show("<h2>Поиск…</h2><p>Телефон должен быть в той же Wi-Fi сети, что и ПК.</p><button onclick='Android.settings()'>Отмена</button>");
            new Thread(() -> {
                final StringBuffer found = new StringBuffer();
                try {
                    java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(48);
                    for (java.net.NetworkInterface net : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                        for (java.net.InetAddress a : java.util.Collections.list(net.getInetAddresses())) {
                            if (!(a instanceof java.net.Inet4Address) || !a.isSiteLocalAddress()) continue;
                            String base = a.getHostAddress().substring(0, a.getHostAddress().lastIndexOf('.') + 1);
                            for (int i = 1; i < 255; i++) {
                                final String url = "http://" + base + i + ":8765";
                                pool.execute(() -> probe(url, found));
                            }
                        }
                    }
                    pool.shutdown();
                    pool.awaitTermination(20, java.util.concurrent.TimeUnit.SECONDS);
                } catch (Exception ignored) { }
                runOnUiThread(() -> {
                    if (current != attempt) return;
                    show("<h2>Компьютеры в сети</h2>" + (found.length() == 0 ? "<p>Не найдено. Проверьте, что управление включено в лаунчере.</p>" : found.toString())
                        + "<button onclick='Android.settings()'>Назад</button>");
                });
            }).start();
        });
    }

    private void probe(String url, StringBuffer found) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url + "/who").openConnection();
            c.setConnectTimeout(600);
            c.setReadTimeout(1500);
            try (java.util.Scanner in = new java.util.Scanner(c.getInputStream(), "UTF-8")) {
                String name = clean(new org.json.JSONObject(in.useDelimiter("\\A").next()).getString("name"));
                found.append("<button onclick=\"Android.pick('" + name + "','" + url + "')\">" + name + "</button>");
            }
        } catch (Exception ignored) { }
    }

    private String current() { return prefs.getString("pc", "0"); }
    private String key(String name, String id) { return id.equals("0") ? name : name + id; }
    private String get(String name) { return prefs.getString(key(name, current()), ""); }
    private void put(String name, String value) { prefs.edit().putString(key(name, current()), value).apply(); }
    private String mode() { String m = get("mode"); return m.isEmpty() ? "auto" : m; }
    private String[] ids() { return prefs.getString("ids", "0").split(","); }
    private String clean(String text) { return text.replaceAll("[\"'<>&]", ""); }

    @JavascriptInterface
    public void select(String id) {
        prefs.edit().putString("pc", id).apply();
        runOnUiThread(() -> connect());
    }

    @JavascriptInterface
    public void addPc() {
        int next = 0;
        for (String id : ids()) next = Math.max(next, Integer.parseInt(id) + 1);
        prefs.edit().putString("ids", prefs.getString("ids", "0") + "," + next).putString("pc", "" + next).apply();
        settings();
    }

    @JavascriptInterface
    public void removePc() {
        String gone = current();
        StringBuilder left = new StringBuilder();
        for (String id : ids()) if (!id.equals(gone)) left.append(left.length() == 0 ? "" : ",").append(id);
        if (left.length() == 0) return;
        SharedPreferences.Editor edit = prefs.edit();
        for (String name : new String[] { "name", "url", "away", "mode", "token" }) edit.remove(key(name, gone));
        edit.putString("ids", left.toString()).putString("pc", left.toString().split(",")[0]).apply();
        settings();
    }

    private void connect() {
        menu = false;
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
        web.postDelayed(() -> { if (current == attempt && waiting) failed("ПК не ответил за 30 секунд"); }, 30000);
    }

    private void failed(String reason) {
        waiting = false;
        String away = get("away");
        if (mode().equals("auto") && !triedAway && !away.isEmpty()) { triedAway = true; open(away); return; }
        attempt++;
        web.stopLoading();
        String used = triedAway || mode().equals("away") ? away : get("url");
        show("<h2>Не подключилось</h2><p>" + clean(reason) + "</p><p>Адрес: " + clean(used) + "</p>"
            + "<p>Проверьте: KoHanPlay на ПК запущен, в разделе «Телефон и ТВ» адрес «Готово» совпадает с этим.</p>"
            + "<button onclick='Android.retry()'>Повторить</button><button class='s' onclick='Android.settings()'>Настройки</button>");
    }

    // системная кнопка «Назад» возвращает из настроек, а не закрывает приложение
    @Override
    public void onBackPressed() {
        if (menu && !get("url").isEmpty()) connect(); else super.onBackPressed();
    }

    // открывает трансляцию и сам добавляет в неё ПК, ничего вводить не нужно
    @JavascriptInterface
    public void addFar() {
        startActivities(new Intent[] {
            new Intent(this, PcView.class),
            new Intent(this, com.limelight.preferences.AddComputerManually.class).putExtra("host", "127.0.0.1") });
    }

    private void farReady() {
        menu = true;
        show("<button class='s' onclick='Android.retry()'>← Назад</button><h2>Чужая сеть готова</h2>"
            + "<p>1. Нажмите «Открыть трансляцию»: компьютер добавится сам.<br>2. Если на нём замок, нажмите на него и введите показанный PIN в лаунчере на ПК («Телефон и ТВ»).<br>3. Выберите Desktop.</p>"
            + "<p>Если компьютер не появился, нажмите «+» и впишите адрес:</p><h2>127.0.0.1</h2>"
            + "<button onclick='Android.addFar()'>Открыть трансляцию</button>");
    }

    // версию и адрес репозитория подставляет brand.py при сборке
    private static final String VERSION = "@VERSION@";
    private static final String RELEASE = "https://github.com/@REPO@/releases/latest/download/";

    @JavascriptInterface
    public void update() {
        toast("Проверяю обновления…");
        new Thread(() -> {
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(RELEASE + "latest.json").openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                try (java.util.Scanner in = new java.util.Scanner(c.getInputStream(), "UTF-8")) {
                    String latest = new org.json.JSONObject(in.useDelimiter("\\A").next()).getString("version");
                    if (!newer(latest, VERSION)) { toast("У вас последняя версия " + VERSION); return; }
                    toast("Скачиваю " + latest + ". Откройте файл из загрузок, чтобы установить");
                    startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(RELEASE + "KoHanPlay-Remote.apk")));
                }
            } catch (Exception e) {
                toast("Не удалось проверить обновление");
            }
        }).start();
    }

    private static boolean newer(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? Integer.parseInt(x[i]) : 0, q = i < y.length ? Integer.parseInt(y[i]) : 0;
            if (p != q) return p > q;
        }
        return false;
    }

    @JavascriptInterface
    public void retry() { runOnUiThread(() -> connect()); }

    private void show(String body) {
        String style = "<meta name='viewport' content='width=device-width,initial-scale=1'><style>body{background:#080818;color:#ece9ff;font:16px sans-serif;padding:24px}h2{color:#b73eff}input,select,button{width:100%;box-sizing:border-box;font:inherit;padding:14px;margin:8px 0;border-radius:14px;border:1px solid #8a5cff;background:#1a1545;color:#fff}button{background:#7a1ee8}button.s{background:#1a1545}body{padding-bottom:24px}summary{padding:14px 0;color:#b9b4e0}button:focus,input:focus,select:focus,summary:focus{outline:4px solid #26caff;outline-offset:2px}</style>";
        if (getPackageManager().hasSystemFeature("android.software.leanback"))
            body = body.replace("<button onclick='Android.scan()'>Добавить по QR</button>", "");
        web.loadDataWithBaseURL(null, style + body + "<script>var b=document.querySelector('button');if(b)b.focus()</script>", "text/html", "utf-8", null);
        web.requestFocus();
    }

    @JavascriptInterface public String token() { return get("token"); }
    @JavascriptInterface public void saveToken(String t) { put("token", t); }
    @JavascriptInterface public void saveAway(String u) { put("away", u); }
    // трансляция из чужой сети через встроенный Tailscale
    @JavascriptInterface
    public void farPlay() {
        String pc = android.net.Uri.parse(get("away")).getHost();
        if (pc == null) { toast("Нет внешнего адреса ПК"); return; }
        StringBuilder network = new StringBuilder();
        try {
            for (java.net.NetworkInterface n : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp()) continue;
                network.append(n.getName()).append('|').append(n.getIndex()).append('|').append(n.getMTU()).append('|').append(n.isLoopback() ? 1 : 0).append('|');
                for (java.net.InterfaceAddress a : n.getInterfaceAddresses())
                    network.append(a.getAddress().getHostAddress().split("%")[0]).append('/').append(a.getNetworkPrefixLength()).append(',');
                network.append('\n');
            }
        } catch (java.net.SocketException ignored) { }
        java.io.File dir = new java.io.File(getFilesDir(), "tailscale");
        dir.mkdirs();
        com.kohan.ktunnel.Ktunnel.start(dir.getAbsolutePath(), network.toString(), pc);
        toast("Подключаюсь…");
        runOnUiThread(() -> watch(0, ""));
    }

    private void toast(String text) {
        runOnUiThread(() -> android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show());
    }

    private void watch(int seconds, String opened) {
        String state = com.kohan.ktunnel.Ktunnel.status();
        if (state.equals("ready")) {
            farReady();
            return;
        }
        if (state.startsWith("error")) { toast(state); return; }
        if (state.startsWith("login ") && !state.equals(opened)) {
            startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(state.substring(6))));
            opened = state;
        }
        if (seconds > 180) { toast("Не удалось войти за 3 минуты"); return; }
        final String last = opened;
        web.postDelayed(() -> watch(seconds + 1, last), 1000);
    }

    // открывает камеру и возвращает адрес видео для ПК
    @JavascriptInterface
    public String webcam(boolean far) {
        String key = java.util.UUID.randomUUID().toString().replace("-", "");
        if (far) {
            if (!com.kohan.ktunnel.Ktunnel.status().equals("ready")) { toast("Сначала нажмите «Играть из чужой сети» и дождитесь подключения"); return ""; }
            startActivity(new Intent(this, CameraActivity.class).putExtra("key", key).putExtra("low", true));
            return "http://127.0.0.1:8778/" + key;
        }
        String ip = "";
        try {
            for (java.net.NetworkInterface n : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces()))
                for (java.net.InetAddress a : java.util.Collections.list(n.getInetAddresses()))
                    if (a instanceof java.net.Inet4Address && a.isSiteLocalAddress() && (ip.isEmpty() || n.getName().startsWith("wlan"))) ip = a.getHostAddress();
        } catch (java.net.SocketException ignored) { }
        if (ip.isEmpty()) { toast("Подключите телефон к Wi-Fi"); return ""; }
        startActivity(new Intent(this, CameraActivity.class).putExtra("key", key));
        return "http://" + ip + ":8777/" + key;
    }

    @JavascriptInterface public void stream() { startActivity(new Intent(this, PcView.class)); }

    @JavascriptInterface
    public void apply(String name, String url, String away, String mode) {
        final String full = url.startsWith("http") || url.isEmpty() ? url : "http://" + url;
        final String far = away.startsWith("http") || away.isEmpty() ? away : "https://" + away;
        put("name", name);
        put("url", full);
        put("away", far);
        put("mode", mode);
        runOnUiThread(() -> {
            if (mode.equals("away") && far.isEmpty())
                android.widget.Toast.makeText(this, "Нет внешнего адреса. Включите доступ из интернета в лаунчере и впишите адрес https://…ts.net", android.widget.Toast.LENGTH_LONG).show();
            connect();
        });
    }

    @JavascriptInterface
    public void settings() {
        runOnUiThread(() -> {
            menu = true;
            attempt++;
            waiting = false;
            web.stopLoading();
            String home = get("url").replaceAll("[\"<>&]", "");
            String far = get("away").replaceAll("[\"<>&]", "");
            StringBuilder list = new StringBuilder("<p>Мои компьютеры</p>");
            int number = 0;
            for (String id : ids()) {
                number++;
                String title = clean(prefs.getString(key("name", id), ""));
                list.append("<button class='s' onclick=\"Android.select('").append(id).append("')\">").append(id.equals(current()) ? "✓ " : "")
                    .append(title.isEmpty() ? "Компьютер " + number : title).append("</button>");
            }
            show((get("url").isEmpty() ? "" : "<button class='s' onclick='Android.retry()'>← Назад</button>") + "<h2>KoHanPlay</h2><button onclick='Android.scan()'>Добавить по QR</button><button onclick='Android.find()'>Найти в моей сети</button>" + list + "<details><summary>Настроить вручную</summary><button class='s' onclick='Android.addPc()'>+ Добавить компьютер</button>"
                + "<input id='n' value=\"" + clean(get("name")) + "\" placeholder='Название, например: Мой ПК'>"
                + "<p>Адрес из раздела «Телефон и ТВ». Первый раз подключайтесь по домашнему Wi-Fi.</p><input id='u' value=\"" + home + "\" placeholder='192.168.1.10:8765'>"
                + "<p>Адрес для чужой сети (из лаунчера, «Готово: https://…»)</p><input id='a' value=\"" + far + "\" placeholder='https://kohanplay.….ts.net'>"
                + "<select id='m'><option value='auto'>Авто</option><option value='home'>Своя сеть</option><option value='away'>Чужая сеть</option></select>"
                + "<button onclick='Android.apply(n.value.trim(),u.value.trim(),a.value.trim(),m.value)'>Подключиться</button><button onclick='Android.stream()'>Только трансляция</button><button onclick='Android.removePc()'>Убрать выбранный компьютер</button>"
                + "</details><button class='s' onclick='Android.update()'>Проверить обновления (" + VERSION + ")</button><script>m.value='" + mode() + "'</script>");
        });
    }
}
