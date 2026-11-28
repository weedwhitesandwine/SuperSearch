package com.daytrace;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Daytrace's native side: lists the notebooks and reads, page by page, the dates a .note file keeps
 * without showing them. Read only: notebooks are never changed.
 *
 * A .note file ends with the address of its footer; the footer lists each page's metadata block
 * (<PAGEn:address>). Each block is a 4-byte little-endian length followed by its bytes. A page's
 * metadata has its ID (P + the date and time it was added, local time), and in a real-time
 * recognition notebook the recognised text (RECOGNTEXT: base64 JSON) and the MyScript iink data
 * (RECOGNFILE: a zip whose meta.json files hold, in UTC, when the page's handwriting was first
 * recognised and when it last changed).
 */
public class DaytraceModule extends ReactContextBaseJavaModule {
    private static final Pattern PAGE = Pattern.compile("<PAGE(\\d+):(\\d+)>");
    private static final Pattern PAGEID = Pattern.compile("<PAGEID:P(\\d{14})");
    private static final Pattern RTEXT = Pattern.compile("<RECOGNTEXT:(\\d+)>");
    private static final Pattern RFILE = Pattern.compile("<RECOGNFILE:(\\d+)>");
    private static final Pattern CREATED = Pattern.compile("\"creationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern MODIFIED = Pattern.compile("\"lastModificationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final int TEXT_MAX = 600;

    public DaytraceModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    public String getName() {
        return "DaytraceNative";
    }

    // ------------------------------------------------------------------ files
    /** Daytrace's own folder in the plugin host's private storage: not in MyStyle, so it never syncs
     *  (two Supernotes would otherwise write one index file and the sync would make conflict copies). */
    @ReactMethod
    public void dataDir(Promise promise) {
        File d = new File(getReactApplicationContext().getFilesDir(), "daytrace");
        if (!d.exists()) d.mkdirs();
        promise.resolve(d.getAbsolutePath());
    }

    @ReactMethod
    public void exists(String path, Promise promise) {
        promise.resolve(new File(path).exists());
    }

    @ReactMethod
    public void readText(String path, Promise promise) {
        try {
            File f = new File(path);
            if (!f.exists()) {
                promise.resolve(null);
                return;
            }
            byte[] b = new byte[(int) f.length()];
            try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
                r.readFully(b);
            }
            promise.resolve(new String(b, StandardCharsets.UTF_8));
        } catch (Exception e) {
            promise.resolve(null);
        }
    }

    @ReactMethod
    public void writeText(String path, String text, Promise promise) {
        try {
            File f = new File(path);
            File dir = f.getParentFile();
            if (dir != null && !dir.exists()) dir.mkdirs();
            File tmp = new File(path + ".tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) {
                o.write(text.getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(f)) {
                f.delete();
                tmp.renameTo(f);
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("WRITE_FAILED", e.getMessage(), e);
        }
    }

    /** Every .note under root (hidden folders skipped): path, modified time, size. */
    @ReactMethod
    public void listNotes(String root, Promise promise) {
        WritableArray out = Arguments.createArray();
        walk(new File(root), out, 0);
        promise.resolve(out);
    }

    private void walk(File dir, WritableArray out, int depth) {
        File[] fs = dir.listFiles();
        if (fs == null || depth > 12) return;
        for (File f : fs) {
            String n = f.getName();
            if (n.startsWith(".")) continue;
            if (f.isDirectory()) walk(f, out, depth + 1);
            else if (n.toLowerCase(Locale.ROOT).endsWith(".note")) {
                WritableMap m = Arguments.createMap();
                m.putString("path", f.getAbsolutePath());
                m.putDouble("mtime", (double) f.lastModified());
                m.putDouble("size", (double) f.length());
                out.pushMap(m);
            }
        }
    }

    // ------------------------------------------------------------------ one notebook
    private static byte[] block(RandomAccessFile r, long addr) throws Exception {
        if (addr <= 0 || addr + 4 > r.length()) return new byte[0];
        r.seek(addr);
        byte[] lb = new byte[4];
        r.readFully(lb);
        long n = (lb[0] & 0xffL) | ((lb[1] & 0xffL) << 8) | ((lb[2] & 0xffL) << 16) | ((lb[3] & 0xffL) << 24);
        if (n <= 0 || addr + 4 + n > r.length()) return new byte[0];
        byte[] b = new byte[(int) n];
        r.readFully(b);
        return b;
    }

    private static String latin1(byte[] b) {
        return new String(b, StandardCharsets.ISO_8859_1);
    }

    /** "2026-11-27 06:11:48.434049" (UTC) -> milliseconds, or 0. */
    private static double utcMillis(String s) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date d = f.parse(s.length() > 19 ? s.substring(0, 19) : s);
            return d == null ? 0 : (double) d.getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    /** The recognised handwriting of a page, as plain text (the text elements' labels). */
    private static String recognisedText(byte[] b64) {
        try {
            byte[] json = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            JSONObject o = new JSONObject(new String(json, StandardCharsets.UTF_8));
            JSONArray els = o.optJSONArray("elements");
            if (els == null) return "";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < els.length() && sb.length() < TEXT_MAX; i++) {
                JSONObject e = els.optJSONObject(i);
                if (e == null || !"Text".equals(e.optString("type"))) continue;
                if (sb.length() > 0) sb.append('\n');
                sb.append(e.optString("label", ""));
            }
            return sb.length() > TEXT_MAX ? sb.substring(0, TEXT_MAX) : sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** When a page's handwriting was first recognised and when it last changed, from its iink zip. */
    private static double[] inkDates(byte[] zip) {
        double first = 0, last = 0;
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(zip))) {
            ZipEntry e;
            byte[] buf = new byte[8192];
            while ((e = z.getNextEntry()) != null) {
                if (!e.getName().endsWith("meta.json")) continue;
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                int n;
                while ((n = z.read(buf)) > 0 && o.size() < 65536) o.write(buf, 0, n);
                String s = o.toString("UTF-8");
                Matcher c = CREATED.matcher(s);
                if (c.find()) {
                    double t = utcMillis(c.group(1));
                    if (t > 0 && (first == 0 || t < first)) first = t;
                }
                Matcher m = MODIFIED.matcher(s);
                if (m.find()) {
                    double t = utcMillis(m.group(1));
                    if (t > last) last = t;
                }
            }
        } catch (Exception ignored) {
        }
        return new double[] {first, last};
    }

    /** Per page: number (1-based), when it was added ("yyyyMMddHHmmss", local), first and last
     *  written (ms, 0 when the notebook keeps no handwriting data), and its recognised text. */
    @ReactMethod
    public void scanNote(String path, Promise promise) {
        WritableArray out = Arguments.createArray();
        try (RandomAccessFile r = new RandomAccessFile(path, "r")) {
            long len = r.length();
            if (len < 8) {
                promise.resolve(out);
                return;
            }
            r.seek(len - 4);
            byte[] tail = new byte[4];
            r.readFully(tail);
            long footAddr = (tail[0] & 0xffL) | ((tail[1] & 0xffL) << 8) | ((tail[2] & 0xffL) << 16) | ((tail[3] & 0xffL) << 24);
            String foot = latin1(block(r, footAddr));
            List<long[]> pages = new ArrayList<>();
            Matcher pm = PAGE.matcher(foot);
            while (pm.find()) pages.add(new long[] {Long.parseLong(pm.group(1)), Long.parseLong(pm.group(2))});
            pages.sort((a, b) -> Long.compare(a[0], b[0]));
            for (long[] pg : pages) {
                String meta = latin1(block(r, pg[1]));
                WritableMap m = Arguments.createMap();
                m.putInt("p", (int) pg[0]);
                Matcher id = PAGEID.matcher(meta);
                m.putString("created", id.find() ? id.group(1) : "");
                String text = "";
                Matcher rt = RTEXT.matcher(meta);
                if (rt.find() && Long.parseLong(rt.group(1)) > 0) text = recognisedText(block(r, Long.parseLong(rt.group(1))));
                m.putString("text", text);
                double first = 0, last = 0;
                Matcher rf = RFILE.matcher(meta);
                if (rf.find() && Long.parseLong(rf.group(1)) > 0) {
                    double[] d = inkDates(block(r, Long.parseLong(rf.group(1))));
                    first = d[0];
                    last = d[1];
                }
                m.putDouble("first", first);
                m.putDouble("last", last);
                out.pushMap(m);
            }
            promise.resolve(out);
        } catch (Exception e) {
            promise.reject("SCAN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }
}
