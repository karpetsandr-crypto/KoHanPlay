package com.limelight;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

public class RemoteActivity extends Activity {
    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView v, int code, String text, String url) { ask(); }
        });
        web.addJavascriptInterface(this, "Android");
        setContentView(web);
        String url = getPreferences(MODE_PRIVATE).getString("url", null);
        if (url == null) ask(); else web.loadUrl(url);
    }

    private void ask() {
        final EditText input = new EditText(this);
        input.setText(getPreferences(MODE_PRIVATE).getString("url", "http://192.168."));
        new AlertDialog.Builder(this).setTitle("Адрес из KoHanPlay").setView(input)
            .setPositiveButton("Открыть", (d, w) -> {
                String url = input.getText().toString().trim();
                if (!url.startsWith("http://")) url = "http://" + url;
                getPreferences(MODE_PRIVATE).edit().putString("url", url).apply();
                web.loadUrl(url);
            }).show();
    }

    @JavascriptInterface
    public void stream() {
        startActivity(new Intent(this, PcView.class));
    }
}
