package com.growingio.android.database;

import android.content.ContentUris;
import android.net.Uri;
import com.growingio.android.sdk.TrackerContext;
import com.growingio.android.sdk.track.middleware.EventDatabase;
import com.growingio.android.sdk.track.middleware.EventDbResult;
import com.growingio.android.sdk.track.middleware.GEvent;
import com.growingio.android.sdk.track.modelloader.ModelLoader;
import com.growingio.android.sdk.track.providers.EventSenderProvider;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

/** Gets the SQLite row receipt from the database module registered by the existing tracker. */
public final class UniMPEventAdmission {
    private static final Field CLIENT = findClient();
    private static final Field SEND_HANDLER = findSendHandler();
    private static final Method SCHEDULE_UPLOAD = findUploadMethod();
    private final EventDataManager database;
    private final Object sendHandler;

    private UniMPEventAdmission(EventDataManager database, Object sendHandler) {
        this.database = database;
        this.sendHandler = sendHandler;
    }

    public static UniMPEventAdmission from(TrackerContext context) {
        ModelLoader<EventDatabase, EventDbResult> loader = context.getRegistry()
                .getModelLoader(EventDatabase.class, EventDbResult.class);
        if (CLIENT == null || SCHEDULE_UPLOAD == null || loader == null || loader.getClass() != DatabaseDataLoader.class) return null;
        try {
            EventDataManager client = (EventDataManager) CLIENT.get(loader);
            EventSenderProvider sender = context.getProvider(EventSenderProvider.class);
            Object handler = sender == null ? null : SEND_HANDLER.get(sender);
            return client == null || handler == null ? null : new UniMPEventAdmission(client, handler);
        } catch (IllegalAccessException ignored) {
            return null;
        }
    }

    public boolean insert(GEvent event) {
        Uri row = database.insertEvent(event);
        if (row == null) throw new IllegalStateException("GrowingIO database receipt unavailable");
        long id = ContentUris.parseId(row);
        if (id >= 0) {
            // Guest events use the SDK's non-instant policy. Reuse its batch and backoff scheduling.
            try { SCHEDULE_UPLOAD.invoke(sendHandler); }
            catch (ReflectiveOperationException | RuntimeException ignored) { /* The row is already persisted. */ }
            return true;
        }
        // SQLiteDatabase.insert returns -1 on failure, which SDK 4.5.4 wraps in a non-null URI.
        if ("-1".equals(row.getLastPathSegment())) return false;
        throw new IllegalStateException("Invalid GrowingIO database receipt");
    }

    private static Field findSendHandler() {
        try {
            Field field = EventSenderProvider.class.getDeclaredField("sendHandler");
            field.setAccessible(true);
            return field;
        } catch (NoSuchFieldException | SecurityException ignored) {
            return null;
        }
    }

    private static Method findUploadMethod() {
        if (SEND_HANDLER == null) return null;
        try {
            Method method = SEND_HANDLER.getType().getDeclaredMethod("uploadUninstantEvent");
            method.setAccessible(true);
            return method;
        } catch (NoSuchMethodException | SecurityException ignored) {
            return null;
        }
    }

    private static Field findClient() {
        // SDK 4.5.4's public EventDbResult counts non-null URIs. Retain its database manager
        // so migration, disk-full state, and the uploader all use the original instance.
        try {
            Field client = DatabaseDataLoader.class.getDeclaredField("client");
            if (client.getType() != EventDataManager.class) return null;
            client.setAccessible(true);
            return client;
        } catch (NoSuchFieldException | SecurityException ignored) {
            return null;
        }
    }
}
