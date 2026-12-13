package net.dynv6.chesslarp;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.CookieManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/**
 * Wakes up every ~15 minutes (and after a reboot), asks the server what is new for the
 * signed-in player and shows it as a phone notification: game invites and, for people on a
 * daily-puzzle streak, a reminder to keep it going.
 */
public class PollReceiver extends BroadcastReceiver {
    static final String CHANNEL = "chess_updates";
    private static final String PREFS = "chess_larp";
    private static final String KEY_SEEN = "seen_notifications";
    private static final long INTERVAL = AlarmManager.INTERVAL_FIFTEEN_MINUTES;

    /** Starts the repeating check; safe to call every time the app opens. */
    static void schedule(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        alarms.setInexactRepeating(AlarmManager.RTC, System.currentTimeMillis() + 60_000, INTERVAL, pending(context));
    }

    private static PendingIntent pending(Context context) {
        Intent intent = new Intent(context, PollReceiver.class).setAction("net.dynv6.chesslarp.POLL");
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Game invites and reminders", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Friend invites and your daily puzzle streak");
        manager.createNotificationChannel(channel);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            schedule(context);
            return;
        }
        final Context app = context.getApplicationContext();
        final PendingResult result = goAsync();
        new Thread(() -> {
            try {
                check(app);
            } catch (Exception ignored) {
                // Offline or signed out: try again next time.
            } finally {
                result.finish();
            }
        }).start();
    }

    private static void check(Context context) throws Exception {
        String server = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("server_url", BuildConfig.SERVER_URL);
        String base = server.endsWith("/") ? server.substring(0, server.length() - 1) : server;
        String cookie = CookieManager.getInstance().getCookie(base);
        if (cookie == null || cookie.isEmpty()) return;
        HttpURLConnection connection = (HttpURLConnection) new URL(base + "/api/notifications").openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(10_000);
        connection.setRequestProperty("Cookie", cookie);
        connection.setRequestProperty("X-ChessLarp-App", "1");
        if (connection.getResponseCode() != 200) return;
        StringBuilder body = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()))) {
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
        }
        JSONArray items = new JSONObject(body.toString()).getJSONArray("items");
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Set<String> seen = new HashSet<>(prefs.getStringSet(KEY_SEEN, new HashSet<>()));
        Set<String> current = new HashSet<>();
        for (int i = 0; i < items.length(); i += 1) {
            JSONObject item = items.getJSONObject(i);
            String id = item.getString("id");
            current.add(id);
            if (seen.contains(id)) continue;
            show(context, id, item.getString("title"), item.getString("body"), base + item.getString("url"));
        }
        // Remember only what is still pending, so old invites can notify again if re-sent.
        prefs.edit().putStringSet(KEY_SEEN, current).apply();
    }

    private static void show(Context context, String id, String title, String text, String url) {
        if (Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        createChannel(context);
        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("open_url", url);
        PendingIntent tap = PendingIntent.getActivity(context, id.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new android.app.Notification.Builder(context, CHANNEL)
                : new android.app.Notification.Builder(context);
        builder.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(tap);
        context.getSystemService(NotificationManager.class).notify(id.hashCode(), builder.build());
    }
}
