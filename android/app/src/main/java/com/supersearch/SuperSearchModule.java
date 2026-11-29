package com.supersearch;

import android.content.ComponentName;
import android.content.Intent;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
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
 * SuperSearch's native side: lists every folder and file in the shared folders, and reads, page by
 * page, what a .note or .mark file keeps without showing it. Read only: files are never changed.
 *
 * A .note (or a PDF's .mark) file ends with the address of its footer; the footer lists each page's
 * metadata block (<PAGEn:address>; in a .mark, n is the PDF page) and each keyword's block
 * (<KEYWORD_...:address>). Each block is a 4-byte little-endian length followed by its bytes. A page's
 * metadata has its ID (P + the date and time it was added, local time), and in a real-time
 * recognition notebook the recognised text (RECOGNTEXT: base64 JSON) and the MyScript iink data
 * (RECOGNFILE: a zip whose meta.json files hold, in UTC, when the page's handwriting was first
 * recognised and when it last changed). Typed text boxes are records of base64 fields, comma
 * separated, inside the page's TOTALPATH block; field 12 is the text.
 */
public class SuperSearchModule extends ReactContextBaseJavaModule {
    private static final Pattern PAGE = Pattern.compile("<PAGE(\\d+):(\\d+)>");
    private static final Pattern KEYWORDS = Pattern.compile("<KEYWORD_[^:>]*:(\\d+)>");
    private static final Pattern KWPAGE = Pattern.compile("<KEYWORDPAGE:(\\d+)>");
    private static final Pattern KWTEXT = Pattern.compile("<KEYWORD:([^>]*)>");
    private static final Pattern PAGEID = Pattern.compile("<PAGEID:P(\\d{14})");
    private static final Pattern RTEXT = Pattern.compile("<RECOGNTEXT:(\\d+)>");
    private static final Pattern RFILE = Pattern.compile("<RECOGNFILE:(\\d+)>");
    private static final Pattern TOTALPATH = Pattern.compile("<TOTALPATH:(\\d+)>");
    private static final Pattern TEXTBOX = Pattern.compile("<PAGETEXTBOX:(\\d+)>");
    // 19 fields; the last one is followed by a comma too on 3.31 firmware, so it is optional here
    private static final Pattern BOXREC = Pattern.compile("(?:[A-Za-z0-9+/]++=*+,){18,}+(?:[A-Za-z0-9+/]++=*+)?");
    private static final Pattern CREATED = Pattern.compile("\"creationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern MODIFIED = Pattern.compile("\"lastModificationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final int TEXT_MAX = 20000;
    private static final int MAX_ENTRIES = 40000;

    public SuperSearchModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    public String getName() {
        return "SuperSearchNative";
    }

    // ------------------------------------------------------------------ files
    /** SuperSearch's own folder in the plugin host's private storage: not in MyStyle, so it never syncs
     *  (two Supernotes would otherwise write one index file and the sync would make conflict copies). */
    @ReactMethod
    public void dataDir(Promise promise) {
        File d = new File(getReactApplicationContext().getFilesDir(), "supersearch");
        if (!d.exists()) d.mkdirs();
        promise.resolve(d.getAbsolutePath());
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

    /** Every folder and file under the roots (hidden ones and Android/ skipped): path, folder or not,
     *  modified time, size. */
    @ReactMethod
    public void listAll(ReadableArray roots, Promise promise) {
        WritableArray out = Arguments.createArray();
        int[] n = {0};
        for (int i = 0; i < roots.size(); i++) walk(new File(roots.getString(i)), out, 0, n);
        promise.resolve(out);
    }

    private void walk(File dir, WritableArray out, int depth, int[] n) {
        File[] fs = dir.listFiles();
        if (fs == null || depth > 14) return;
        for (File f : fs) {
            if (n[0] >= MAX_ENTRIES) return;
            String name = f.getName();
            if (name.startsWith(".") || (depth == 0 && name.equals("Android"))) continue;
            boolean isDir = f.isDirectory();
            WritableMap m = Arguments.createMap();
            m.putString("path", f.getAbsolutePath());
            m.putBoolean("dir", isDir);
            m.putDouble("mtime", (double) f.lastModified());
            m.putDouble("size", isDir ? 0 : (double) f.length());
            out.pushMap(m);
            n[0]++;
            if (isDir) walk(f, out, depth + 1, n);
        }
    }

    // ------------------------------------------------------------------ reading .note and .mark
    private static long u32(byte[] b) {
        return (b[0] & 0xffL) | ((b[1] & 0xffL) << 8) | ((b[2] & 0xffL) << 16) | ((b[3] & 0xffL) << 24);
    }

    private static byte[] block(RandomAccessFile r, long addr) throws Exception {
        if (addr <= 0 || addr + 4 > r.length()) return new byte[0];
        r.seek(addr);
        byte[] lb = new byte[4];
        r.readFully(lb);
        long n = u32(lb);
        if (n <= 0 || addr + 4 + n > r.length()) return new byte[0];
        byte[] b = new byte[(int) n];
        r.readFully(b);
        return b;
    }

    private static String latin1(byte[] b) {
        return new String(b, StandardCharsets.ISO_8859_1);
    }

    private static String footer(RandomAccessFile r) throws Exception {
        long len = r.length();
        if (len < 8) return "";
        r.seek(len - 4);
        byte[] tail = new byte[4];
        r.readFully(tail);
        return latin1(block(r, u32(tail)));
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

    private static String b64text(String s) {
        try {
            return new String(android.util.Base64.decode(s, android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    /** The typed text boxes of a page, one per line. */
    private static String textBoxes(byte[] totalPath) {
        StringBuilder sb = new StringBuilder();
        Matcher m = BOXREC.matcher(latin1(totalPath));
        while (m.find() && sb.length() < TEXT_MAX) {
            String[] f = m.group().split(",");
            if (f.length < 19) continue;
            String t = b64text(f[12]);
            if (t.isEmpty() || t.equals("none")) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append(t);
        }
        return sb.length() > TEXT_MAX ? sb.substring(0, TEXT_MAX) : sb.toString();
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

    private static long num(Matcher m) {
        return m.find() ? Long.parseLong(m.group(1)) : 0;
    }

    /** A notebook: per page its number (1-based), when it was added ("yyyyMMddHHmmss", local), first and
     *  last written (ms, 0 when the notebook keeps no handwriting data), its recognised handwriting and
     *  its typed text boxes; and its keywords with their pages. */
    @ReactMethod
    public void scanNote(String path, Promise promise) {
        WritableMap res = Arguments.createMap();
        WritableArray out = Arguments.createArray();
        WritableArray kws = Arguments.createArray();
        try (RandomAccessFile r = new RandomAccessFile(path, "r")) {
            String foot = footer(r);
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
                long rt = num(RTEXT.matcher(meta));
                m.putString("text", rt > 0 ? recognisedText(block(r, rt)) : "");
                long tb = num(TEXTBOX.matcher(meta)), tp = num(TOTALPATH.matcher(meta));
                m.putString("boxes", tb > 0 && tp > 0 ? textBoxes(block(r, tp)) : "");
                double first = 0, last = 0;
                long rf = num(RFILE.matcher(meta));
                if (rf > 0) {
                    double[] d = inkDates(block(r, rf));
                    first = d[0];
                    last = d[1];
                }
                m.putDouble("first", first);
                m.putDouble("last", last);
                out.pushMap(m);
            }
            Matcher km = KEYWORDS.matcher(foot);
            while (km.find()) {
                String k = new String(block(r, Long.parseLong(km.group(1))), StandardCharsets.UTF_8);
                Matcher kp = KWPAGE.matcher(k), kt = KWTEXT.matcher(k);
                if (kp.find() && kt.find() && !kt.group(1).trim().isEmpty()) {
                    WritableMap e = Arguments.createMap();
                    e.putInt("p", Integer.parseInt(kp.group(1)));
                    e.putString("kw", kt.group(1).trim());
                    kws.pushMap(e);
                }
            }
            res.putArray("pages", out);
            res.putArray("kws", kws);
            promise.resolve(res);
        } catch (Exception e) {
            promise.reject("SCAN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** A PDF's or book's .mark file: the pages written on (the document's own page numbers, 1-based) and
     *  when writing on each was started ("yyyyMMddHHmmss", local). */
    @ReactMethod
    public void scanMark(String path, Promise promise) {
        WritableArray out = Arguments.createArray();
        try (RandomAccessFile r = new RandomAccessFile(path, "r")) {
            Matcher pm = PAGE.matcher(footer(r));
            while (pm.find()) {
                String meta = latin1(block(r, Long.parseLong(pm.group(2))));
                WritableMap m = Arguments.createMap();
                m.putInt("p", Integer.parseInt(pm.group(1)));
                Matcher id = PAGEID.matcher(meta);
                m.putString("created", id.find() ? id.group(1) : "");
                out.pushMap(m);
            }
            promise.resolve(out);
        } catch (Exception e) {
            promise.reject("SCAN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    // ------------------------------------------------------------------ opening
    private void start(String pkg, String cls, String key, String value, Promise promise) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setComponent(new ComponentName(pkg, cls));
            intent.putExtra(key, value);
            if (key.equals("folder_path")) intent.putExtra("source_type", 2);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getReactApplicationContext().startActivity(intent);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("OPEN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** Open the Supernote's file manager in a folder. */
    @ReactMethod
    public void openFolder(String path, Promise promise) {
        start("com.ratta.supernote.inbox", "com.ratta.supernote.explorer.FileManagerMainActivity", "folder_path", path, promise);
    }

    /** Open a document in the Supernote's document viewer (when the plugin API can't). */
    @ReactMethod
    public void openDocument(String path, Promise promise) {
        start("com.supernote.document", "com.supernote.document.MainActivity", "file_path", path, promise);
    }
}
