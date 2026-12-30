package com.limelight;

import android.app.Activity;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.net.*;

// телефон как камера: кадры раздаются по Wi-Fi, пока открыт этот экран
@SuppressWarnings("deprecation")
public class CameraActivity extends Activity implements SurfaceHolder.Callback {
    private Camera camera;
    private SurfaceHolder holder;
    private ServerSocket server;
    private volatile byte[] frame;
    private volatile int number;
    private int facing = Camera.CameraInfo.CAMERA_FACING_BACK;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        FrameLayout root = new FrameLayout(this);
        SurfaceView view = new SurfaceView(this);
        root.addView(view);
        Button flip = new Button(this);
        flip.setText("Сменить камеру");
        flip.setOnClickListener(v -> { facing = 1 - facing; close(); open(); });
        root.addView(flip, new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL));
        setContentView(root);
        holder = view.getHolder();
        holder.addCallback(this);
        if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.CAMERA") != 0)
            requestPermissions(new String[] { "android.permission.CAMERA" }, 1);
        serve(getIntent().getStringExtra("key"));
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) { open(); }

    private void open() {
        if (camera != null || !holder.getSurface().isValid()) return;
        if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.CAMERA") != 0) return;
        try {
            camera = Camera.open(Camera.getNumberOfCameras() > 1 ? facing : 0);
            Camera.Parameters p = camera.getParameters();
            Camera.Size best = p.getPreviewSize();
            for (Camera.Size s : p.getSupportedPreviewSizes()) if (s.width == 1280 && s.height == 720) best = s;
            p.setPreviewSize(best.width, best.height);
            if (p.getSupportedFocusModes().contains("continuous-video")) p.setFocusMode("continuous-video");
            camera.setParameters(p);
            camera.setPreviewDisplay(holder);
            final int w = best.width, h = best.height;
            camera.setPreviewCallback((data, c) -> {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                new YuvImage(data, ImageFormat.NV21, w, h, null).compressToJpeg(new Rect(0, 0, w, h), 70, out);
                frame = out.toByteArray();
                number++;
            });
            camera.startPreview();
        } catch (Exception e) {
            Toast.makeText(this, "Камера недоступна: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void close() {
        if (camera == null) return;
        camera.setPreviewCallback(null);
        camera.stopPreview();
        camera.release();
        camera = null;
    }

    // поток MJPEG: картинку получает только тот, кто знает ключ из адреса
    private void serve(final String key) {
        new Thread(() -> {
            try {
                server = new ServerSocket(8777);
                while (!server.isClosed()) {
                    final Socket s = server.accept();
                    new Thread(() -> {
                        try (Socket client = s) {
                            String line = new BufferedReader(new InputStreamReader(client.getInputStream())).readLine();
                            if (line == null || !line.startsWith("GET /" + key)) return;
                            OutputStream out = client.getOutputStream();
                            out.write("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=f\r\nCache-Control: no-store\r\n\r\n".getBytes());
                            int sent = 0;
                            while (!server.isClosed()) {
                                if (sent == number || frame == null) { Thread.sleep(10); continue; }
                                sent = number;
                                byte[] jpeg = frame;
                                out.write(("--f\r\nContent-Type: image/jpeg\r\nContent-Length: " + jpeg.length + "\r\n\r\n").getBytes());
                                out.write(jpeg);
                                out.write("\r\n".getBytes());
                                out.flush();
                            }
                        } catch (Exception ignored) { }
                    }).start();
                }
            } catch (IOException ignored) { }
        }).start();
    }

    @Override public void surfaceCreated(SurfaceHolder h) { open(); }
    @Override public void surfaceChanged(SurfaceHolder h, int format, int width, int height) { }
    @Override public void surfaceDestroyed(SurfaceHolder h) { close(); }

    @Override
    protected void onDestroy() {
        close();
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        super.onDestroy();
    }
}
