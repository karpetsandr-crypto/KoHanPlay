package com.limelight;

import android.app.*;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

// держит приложение живым в фоне, чтобы после сворачивания не подключаться заново
public class KeepService extends Service {
    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        if (Build.VERSION.SDK_INT >= 26)
            getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("kohan", "Связь с ПК", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, "kohan") : new Notification.Builder(this);
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open == null) open = getPackageManager().getLeanbackLaunchIntentForPackage(getPackageName());
        int fixed = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        if (open != null) b.setContentIntent(PendingIntent.getActivity(this, 0, open, fixed));
        b.setSmallIcon(getApplicationInfo().icon).setContentTitle("KoHanPlay").setContentText("Связь с ПК работает в фоне").setOngoing(true)
            .addAction(0, "Отключить", PendingIntent.getService(this, 1, new Intent(this, KeepService.class).setAction("stop"), fixed));
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, b.build(), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(1, b.build());
        // система требует сначала показать уведомление, и только потом можно остановиться
        if (intent != null && "stop".equals(intent.getAction())) { stopForeground(true); stopSelf(); }
        return START_NOT_STICKY;
    }
}
