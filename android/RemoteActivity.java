package com.limelight;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.*;

// экраны лежат в самом приложении, поэтому видны без связи и не перезагружаются после сворачивания
public class RemoteActivity extends Activity {
    private WebView web;
    private SharedPreferences prefs;
    private final java.util.concurrent.ExecutorService net = java.util.concurrent.Executors.newFixedThreadPool(4);
    private volatile String good = "";
    private long checked;
    private static volatile RemoteActivity live;
    private boolean resumed;
    private Runnable pending;
    private int tunnelRun;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        live = this;
        prefs = getPreferences(MODE_PRIVATE);
        web = new WebView(this);
        web.setBackgroundColor(0xff080818);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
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
        try (java.util.Scanner in = new java.util.Scanner(getAssets().open("remote.html"), "UTF-8")) {
            web.loadDataWithBaseURL("https://app.kohanplay/", in.useDelimiter("\\A").next(), "text/html", "utf-8", null);
        } catch (java.io.IOException e) {
            toast("Приложение повреждено, установите заново");
        }
        if (android.os.Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 2);
    }

    // служба с уведомлением не даёт системе выгрузить приложение и разорвать связь
    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        js("window.pause&&pause(false)");
        if (pending != null) { Runnable next = pending; pending = null; next.run(); }
        try {
            Intent keep = new Intent(this, KeepService.class);
            if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(keep); else startService(keep);
        } catch (Exception ignored) { }
    }

    @Override
    protected void onPause() {
        resumed = false;
        js("window.pause&&pause(true)");
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.back?back():false", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }

    private void js(final String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }
    private void refresh() { good = ""; js("changed()"); }

    @JavascriptInterface
    public String pcs() {
        org.json.JSONObject all = new org.json.JSONObject();
        org.json.JSONArray list = new org.json.JSONArray();
        try {
            for (String id : ids()) {
                String url = prefs.getString(key("url", id), ""), away = prefs.getString(key("away", id), "");
                if (url.isEmpty() && away.isEmpty()) continue;
                list.put(new org.json.JSONObject().put("id", id).put("name", prefs.getString(key("name", id), "")).put("url", url).put("away", away));
            }
            all.put("current", current()).put("list", list).put("version", VERSION)
                .put("tv", getPackageManager().hasSystemFeature("android.software.leanback"));
        } catch (org.json.JSONException ignored) { }
        return all.toString();
    }

    @JavascriptInterface
    public void request(final int seq, final String json) {
        final String home = get("url"), away = get("away"), token = get("token");
        net.execute(() -> {
            String text = null, route = "";
            try {
                String base = base(home, away);
                if (base != null) {
                    route = base.equals(away) ? "away" : "home";
                    text = post(base + "/api", new org.json.JSONObject(json).put("token", token).toString());
                }
            } catch (Exception e) {
                // команду не повторяем: она могла уже выполниться
                good = "";
            }
            js("reply(" + seq + "," + (text == null ? "null" : org.json.JSONObject.quote(text)) + ",'" + route + "')");
        });
    }

    // сначала домашний адрес, потом внешний; из интернета раз в полминуты проверяем, не дома ли уже
    private synchronized String base(String home, String away) {
        long now = android.os.SystemClock.elapsedRealtime();
        if (!good.isEmpty() && (good.equals(home) || good.equals(away))) {
            if (good.equals(away) && now - checked > 30000) { checked = now; if (alive(home, 1500)) good = home; }
            return good;
        }
        checked = now;
        if (alive(home, 2500)) return good = home;
        if (alive(away, 8000)) return good = away;
        return null;
    }

    private boolean alive(String url, int wait) {
        if (url.isEmpty()) return false;
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url + "/who").openConnection();
            c.setConnectTimeout(wait);
            c.setReadTimeout(wait);
            return c.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        }
    }

    private String post(String url, String body) throws java.io.IOException {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        c.setConnectTimeout(4000);
        c.setReadTimeout(20000);
        c.setDoOutput(true);
        try (java.io.OutputStream out = c.getOutputStream()) { out.write(body.getBytes("UTF-8")); }
        try (java.util.Scanner in = new java.util.Scanner(c.getInputStream(), "UTF-8")) {
            return in.useDelimiter("\\A").hasNext() ? in.next() : "";
        }
    }

    // экран трансляции отдаёт сюда PIN, чтобы не вводить его на ПК руками
    static void sendPin(String pin) {
        RemoteActivity a = live;
        if (a != null) a.forward(pin);
    }

    private void forward(final String pin) {
        final String home = get("url"), away = get("away"), token = get("token");
        if (token.isEmpty()) return;
        net.execute(() -> {
            try {
                String base = base(home, away);
                if (base == null) return;
                String text = post(base + "/api", new org.json.JSONObject().put("cmd", "pin").put("token", token).put("pin", pin).toString());
                String error = new org.json.JSONObject(text).optString("error");
                toast(error.isEmpty() ? "PIN передан на ПК, подождите несколько секунд" : error);
            } catch (Exception ignored) { }
        });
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
        put("code", code == null ? "" : code);
        refresh();
    }

    @JavascriptInterface
    public void pick(String name, String url) {
        runOnUiThread(() -> use(name, url, null, null));
    }

    // опрашивает все адреса домашней сети на порту KoHanPlay
    @JavascriptInterface
    public void find() {
        new Thread(() -> {
            final org.json.JSONArray found = new org.json.JSONArray();
            try {
                java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(48);
                for (java.net.NetworkInterface n : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                    for (java.net.InetAddress a : java.util.Collections.list(n.getInetAddresses())) {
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
            js("found(" + found.toString() + ")");
        }).start();
    }

    private void probe(String url, org.json.JSONArray found) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url + "/who").openConnection();
            c.setConnectTimeout(600);
            c.setReadTimeout(1500);
            try (java.util.Scanner in = new java.util.Scanner(c.getInputStream(), "UTF-8")) {
                String name = clean(new org.json.JSONObject(in.useDelimiter("\\A").next()).getString("name"));
                found.put(new org.json.JSONObject().put("name", name).put("url", url));
            }
        } catch (Exception ignored) { }
    }

    private String current() { return prefs.getString("pc", "0"); }
    private String key(String name, String id) { return id.equals("0") ? name : name + id; }
    private String get(String name) { return prefs.getString(key(name, current()), ""); }
    private void put(String name, String value) { prefs.edit().putString(key(name, current()), value).apply(); }
    private String[] ids() { return prefs.getString("ids", "0").split(","); }
    private String clean(String text) { return text.replaceAll("[\"'<>&]", ""); }

    @JavascriptInterface
    public void select(String id) {
        prefs.edit().putString("pc", id).commit();
        runOnUiThread(() -> refresh());
    }

    @JavascriptInterface
    public void add(String name, String url, String away) {
        String home = url.isEmpty() || url.startsWith("http") ? url : "http://" + url;
        String far = away.isEmpty() || away.startsWith("http") ? away : "https://" + away;
        runOnUiThread(() -> use(name, home, far, null));
    }

    // правка выбранного компьютера
    @JavascriptInterface
    public void save(String name, String url, String away) {
        String home = url.isEmpty() || url.startsWith("http") ? url : "http://" + url;
        String far = away.isEmpty() || away.startsWith("http") ? away : "https://" + away;
        put("name", name);
        put("url", home);
        put("away", far);
        runOnUiThread(() -> refresh());
    }

    @JavascriptInterface
    public void removePc() {
        String gone = current();
        StringBuilder left = new StringBuilder();
        for (String id : ids()) if (!id.equals(gone)) left.append(left.length() == 0 ? "" : ",").append(id);
        SharedPreferences.Editor edit = prefs.edit();
        for (String name : new String[] { "name", "url", "away", "token", "added" }) edit.remove(key(name, gone));
        String ids = left.length() == 0 ? "0" : left.toString();
        edit.putString("ids", ids).putString("pc", ids.split(",")[0]).commit();
        runOnUiThread(() -> refresh());
    }

    // дома компьютер добавляется в трансляцию сам, один раз
    @JavascriptInterface
    public void stream() {
        if (get("added").isEmpty() && !get("url").isEmpty()) addFar();
        else startActivity(new Intent(this, PcView.class));
    }

    @JavascriptInterface
    public void addFar() {
        boolean away = !get("away").isEmpty() && good.equals(get("away"));
        String host = away || get("url").isEmpty() ? "127.0.0.1" : android.net.Uri.parse(get("url")).getHost();
        if (!away) put("added", "1");
        startActivities(new Intent[] {
            new Intent(this, PcView.class),
            new Intent(this, com.limelight.preferences.AddComputerManually.class).putExtra("host", host) });
    }

    private void farReady() {
        runOnUiThread(() -> startActivities(new Intent[] {
            new Intent(this, PcView.class),
            new Intent(this, com.limelight.preferences.AddComputerManually.class).putExtra("host", "127.0.0.1") }));
    }

    @JavascriptInterface public String token() { return get("token"); }
    @JavascriptInterface public void saveToken(String t) { put("token", t); }
    @JavascriptInterface public void saveAway(String u) { put("away", u); }
    // трансляция из чужой сети через встроенный Tailscale
    @JavascriptInterface
    public void farPlay() {
        tunnel(this::farReady);
    }

    // поднимает туннель Tailscale и выполняет действие, когда он готов
    private void tunnel(final Runnable ready) {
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
        runOnUiThread(() -> watch(++tunnelRun, 0, "", ready));
    }

    private void toast(String text) {
        runOnUiThread(() -> android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show());
    }

    private void watch(final int run, int seconds, String opened, final Runnable ready) {
        // повторное нажатие заменяет прежнее ожидание
        if (run != tunnelRun) return;
        String state = com.kohan.ktunnel.Ktunnel.status();
        if (state.equals("ready")) {
            // пока открыт вход в браузере, новый экран открыть нельзя: ждём возвращения
            if (resumed) ready.run(); else pending = ready;
            return;
        }
        if (state.startsWith("error")) { toast(state); return; }
        if (state.startsWith("login ") && !state.equals(opened)) {
            startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(state.substring(6))));
            opened = state;
        }
        if (seconds > 180) { toast("Не удалось войти за 3 минуты"); return; }
        final String last = opened;
        web.postDelayed(() -> watch(run, seconds + 1, last, ready), 1000);
    }

    // открывает камеру и возвращает адрес видео для ПК
    @JavascriptInterface
    public String webcam(boolean far) {
        // ключ постоянный: адрес камеры не меняется, и ПК не остаётся со старым
        String saved = prefs.getString("camkey", "");
        if (saved.isEmpty()) { saved = java.util.UUID.randomUUID().toString().replace("-", ""); prefs.edit().putString("camkey", saved).apply(); }
        final String key = saved;
        if (far) {
            // туннель поднимается сам, адрес странице передаём, когда камера открылась
            runOnUiThread(() -> tunnel(() -> {
                startActivity(new Intent(this, CameraActivity.class).putExtra("key", key).putExtra("low", true));
                js("go0({cmd:'webcam',url:'http://127.0.0.1:8778/" + key + "'})");
            }));
            return "";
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
}
