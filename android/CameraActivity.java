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
    private boolean low, running = true;
    private int facing = Camera.CameraInfo.CAMERA_FACING_BACK;
    private FrameLayout root;
    private SurfaceView view;
    private int turned = -1, shownW, shownH;
    private android.hardware.display.DisplayManager.DisplayListener rotation;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff000000);
        view = new SurfaceView(this);
        root.addView(view);
        Button flip = new Button(this);
        flip.setText("Сменить камеру");
        flip.setOnClickListener(v -> { facing = 1 - facing; close(); open(); });
        root.addView(flip, new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL));
        setContentView(root);
        holder = view.getHolder();
        holder.addCallback(this);
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> { if (r - l != or - ol || b - t != ob - ot) root.post(this::fit); });
        // телефон повернули: камеру нужно настроить заново
        rotation = new android.hardware.display.DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) { }
            @Override public void onDisplayRemoved(int id) { }
            @Override public void onDisplayChanged(int id) {
                if (camera != null && getWindowManager().getDefaultDisplay().getRotation() != turned) { close(); open(); }
            }
        };
        ((android.hardware.display.DisplayManager) getSystemService(DISPLAY_SERVICE)).registerDisplayListener(rotation, null);
        if (android.os.Build.VERSION.SDK_INT >= 23 && (checkSelfPermission("android.permission.CAMERA") != 0 || checkSelfPermission("android.permission.RECORD_AUDIO") != 0))
            requestPermissions(new String[] { "android.permission.CAMERA", "android.permission.RECORD_AUDIO" }, 1);
        low = getIntent().getBooleanExtra("low", false);
        serve(getIntent().getStringExtra("key"));
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) { open(); }

    private void open() {
        if (camera != null || !holder.getSurface().isValid()) return;
        if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.CAMERA") != 0) return;
        try {
            final int which = Camera.getNumberOfCameras() > 1 ? facing : 0;
            camera = Camera.open(which);
            Camera.CameraInfo info = new Camera.CameraInfo();
            Camera.getCameraInfo(which, info);
            turned = getWindowManager().getDefaultDisplay().getRotation();
            int degrees = turned * 90;
            boolean front = info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT;
            final int angle = front ? (info.orientation + degrees) % 360 : (info.orientation - degrees + 360) % 360;
            camera.setDisplayOrientation(front ? (360 - angle) % 360 : angle);
            Camera.Parameters p = camera.getParameters();
            Camera.Size best = p.getPreviewSize();
            // дома лучшее до 1080p, через интернет 640x480
            int most = 0;
            for (Camera.Size s : p.getSupportedPreviewSizes()) {
                if (low ? s.width == 640 && s.height == 480 : s.width <= 1920 && s.height <= 1080 && s.width * s.height > most) {
                    best = s;
                    most = s.width * s.height;
                }
            }
            p.setPreviewSize(best.width, best.height);
            if (p.getSupportedFocusModes().contains("continuous-video")) p.setFocusMode("continuous-video");
            camera.setParameters(p);
            camera.setPreviewDisplay(holder);
            final int w = best.width, h = best.height;
            final boolean upright = angle % 180 != 0;
            shownW = upright ? h : w;
            shownH = upright ? w : h;
            fit();
            final long[] last = { 0 };
            for (int i = 0; i < 3; i++) camera.addCallbackBuffer(new byte[w * h * 3 / 2]);
            camera.setPreviewCallbackWithBuffer((data, c) -> {
                long now = android.os.SystemClock.elapsedRealtime();
                if (!low || now - last[0] >= 66) {
                    last[0] = now;
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    new YuvImage(turn(data, w, h, angle), ImageFormat.NV21, shownW, shownH, null).compressToJpeg(new Rect(0, 0, shownW, shownH), low ? 55 : 85, out);
                    frame = out.toByteArray();
                    number++;
                }
                c.addCallbackBuffer(data);
            });
            camera.startPreview();
        } catch (Exception e) {
            Toast.makeText(this, "Камера недоступна: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    // предпросмотр вписывается в экран с теми же пропорциями, что и кадр
    private void fit() {
        if (shownW == 0 || root.getWidth() == 0) return;
        float scale = Math.min((float) root.getWidth() / shownW, (float) root.getHeight() / shownH);
        view.setLayoutParams(new FrameLayout.LayoutParams((int) (shownW * scale), (int) (shownH * scale), Gravity.CENTER));
    }

    // поворот кадра NV21, чтобы на ПК картинка была той же стороной вверх, что и в жизни
    private static byte[] turn(byte[] d, int w, int h, int angle) {
        if (angle == 0) return d;
        byte[] out = new byte[w * h * 3 / 2];
        int size = w * h, i = 0;
        if (angle == 180) {
            for (; i < size; i++) out[i] = d[size - 1 - i];
            for (int j = 0; j < size / 2; j += 2) {
                out[size + j] = d[size + size / 2 - 2 - j];
                out[size + j + 1] = d[size + size / 2 - 1 - j];
            }
            return out;
        }
        boolean right = angle == 90;
        for (int x = 0; x < w; x++)
            for (int y = 0; y < h; y++) out[i++] = right ? d[(h - 1 - y) * w + x] : d[y * w + (w - 1 - x)];
        for (int x = 0; x < w; x += 2)
            for (int y = 0; y < h / 2; y++) {
                int from = size + (right ? (h / 2 - 1 - y) * w + x : y * w + (w - 2 - x));
                out[i++] = d[from];
                out[i++] = d[from + 1];
            }
        return out;
    }

    private void close() {
        if (camera == null) return;
        camera.setPreviewCallbackWithBuffer(null);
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
                            if (line.startsWith("GET /" + key + "/audio")) { sound(client.getOutputStream()); return; }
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

    // микрофон телефона: 48 кГц, моно, 16 бит
    private void sound(OutputStream out) throws IOException {
        if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.RECORD_AUDIO") != 0) return;
        int min = android.media.AudioRecord.getMinBufferSize(48000, android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT);
        android.media.AudioRecord mic = new android.media.AudioRecord(android.media.MediaRecorder.AudioSource.VOICE_COMMUNICATION, 48000,
            android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 9600));
        try {
            mic.startRecording();
            out.write("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n\r\n".getBytes());
            byte[] buffer = new byte[1920];
            while (running) {
                int n = mic.read(buffer, 0, buffer.length);
                if (n <= 0) break;
                out.write(buffer, 0, n);
            }
        } finally {
            mic.release();
        }
    }

    @Override public void surfaceCreated(SurfaceHolder h) { open(); }
    @Override public void surfaceChanged(SurfaceHolder h, int format, int width, int height) { }
    @Override public void surfaceDestroyed(SurfaceHolder h) { close(); }

    @Override
    protected void onDestroy() {
        running = false;
        ((android.hardware.display.DisplayManager) getSystemService(DISPLAY_SERVICE)).unregisterDisplayListener(rotation);
        close();
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        super.onDestroy();
    }
}
