package com.supersearch;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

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
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * SuperSearch's native side: lists every folder and file in the shared folders and on SD cards, and
 * reads, page by page, what a .note or .mark file keeps without showing it. Read only: files are
 * never changed.
 *
 * A .note (or a PDF's .mark) file ends with the address of its footer; the footer lists each page's
 * metadata block (<PAGEn:address>; in a .mark, n is the document's own page) and each keyword's block
 * (<KEYWORD_...:address>). Each block is a 4-byte little-endian length followed by its bytes. A page's
 * metadata has its ID (P + the date and time it was added, local time), its drawn content
 * (<TOTALPATH:address>, 0 when the page is blank), and in a real-time recognition notebook the
 * recognised text (RECOGNTEXT: base64 JSON) and the MyScript iink data (RECOGNFILE: a zip whose
 * meta.json files hold, in UTC, when the handwriting was first recognised and when it last changed).
 * Typed text boxes are records of 19 comma-separated base64 fields inside the TOTALPATH block;
 * field 12 is the text.
 *
 * Shared with SuperHubOne (copied by its tools/sync-supersearch.sh): change it here.
 */
public class SuperSearchModule extends ReactContextBaseJavaModule {
    /** Raise when what scanNote / scanMark return changes: only that kind of file is read again. */
    private static final int NOTE_READER = 3;
    private static final int MARK_READER = 3;

    private static final Pattern PAGE = Pattern.compile("<PAGE(\\d+):(\\d+)>");
    private static final Pattern KEYWORDS = Pattern.compile("<KEYWORD_[^:>]*:(\\d+)>");
    private static final Pattern KWPAGE = Pattern.compile("<KEYWORDPAGE:(\\d+)>");
    private static final Pattern KWTEXT = Pattern.compile("<KEYWORD:([^>]*)>");
    private static final Pattern PAGEID = Pattern.compile("<PAGEID:P(\\d{14})");
    private static final Pattern RTEXT = Pattern.compile("<RECOGNTEXT:(\\d+)>");
    private static final Pattern RFILE = Pattern.compile("<RECOGNFILE:(\\d+)>");
    private static final Pattern TOTALPATH = Pattern.compile("<TOTALPATH:(\\d+)>");
    private static final Pattern TEXTBOX = Pattern.compile("<PAGETEXTBOX:(\\d+)>");
    /** A text-box record: exactly 19 fields (on 3.31 firmware a comma follows the last one too). */
    private static final Pattern BOXREC = Pattern.compile("(?:[A-Za-z0-9+/]++=*+,){18}+[A-Za-z0-9+/]++=*+");
    private static final Pattern CREATED = Pattern.compile("\"creationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern MODIFIED = Pattern.compile("\"lastModificationDate\"\\s*:\\s*\"([^\"]+)\"");
    private static final int TEXT_MAX = 20000;
    private static final int MAX_ENTRIES = 60000;
    /** Folders on an SD card that are never the user's own. */
    private static final Pattern SD_SYSTEM = Pattern.compile("^(Android|LOST\\.DIR|System Volume Information|\\$RECYCLE\\.BIN)$", Pattern.CASE_INSENSITIVE);
    private static final ThreadLocal<SimpleDateFormat> UTC = ThreadLocal.withInitial(() -> {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f;
    });

    public SuperSearchModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    public String getName() {
        return "SuperSearchNative";
    }

    @Override
    public Map<String, Object> getConstants() {
        Map<String, Object> c = new HashMap<>();
        c.put("NOTE_READER", NOTE_READER);
        c.put("MARK_READER", MARK_READER);
        return c;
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

    /** Write a file whole: into a temporary file first, then renamed over the old one. */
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
                if (!tmp.renameTo(f)) throw new Exception("could not replace " + path);
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("WRITE_FAILED", e.getMessage(), e);
        }
    }

    /** SD cards, e.g. ["/storage/1C04-5DD5"] ([] when none). The plugin host's view of /storage does
     *  not list them, so ask Android: its storage volumes, and each volume's app folder cut at /Android/. */
    @ReactMethod
    public void storageVolumes(Promise promise) {
        LinkedHashSet<String> roots = new LinkedHashSet<>();
        Context ctx = getReactApplicationContext();
        try {
            android.os.storage.StorageManager sm = (android.os.storage.StorageManager) ctx.getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= 30) {
                for (android.os.storage.StorageVolume v : sm.getStorageVolumes()) {
                    File d = v.isPrimary() ? null : v.getDirectory();
                    if (d != null) roots.add(d.getAbsolutePath());
                }
            }
        } catch (Throwable ignored) {
        }
        try {
            File[] dirs = ctx.getExternalFilesDirs(null);
            if (dirs != null)
                for (File f : dirs) {
                    if (f == null) continue;
                    String p = f.getAbsolutePath();
                    int i = p.indexOf("/Android/");
                    if (!p.startsWith("/storage/emulated/") && i > 0) roots.add(p.substring(0, i));
                }
        } catch (Throwable ignored) {
        }
        WritableArray out = Arguments.createArray();
        for (String r : roots) if (new File(r).canRead()) out.pushString(r);
        promise.resolve(out);
    }

    /** Every folder and file under the roots, as one line each: "d|f <tab> modified <tab> size <tab> path".
     *  Hidden ones, the folders in `skip`, and an SD card's system folders are left out. One string
     *  instead of thousands of objects keeps the hand-over to the search quick. */
    @ReactMethod
    public void listAll(ReadableArray roots, ReadableArray skip, Promise promise) {
        Set<String> skipped = new HashSet<>();
        for (int i = 0; i < skip.size(); i++) skipped.add(skip.getString(i));
        StringBuilder sb = new StringBuilder(1 << 16);
        int[] n = {0};
        for (int i = 0; i < roots.size(); i++) {
            String root = roots.getString(i);
            walk(new File(root), sb, 0, n, skipped, !root.startsWith("/storage/emulated/"));
        }
        promise.resolve(sb.toString());
    }

    private void walk(File dir, StringBuilder sb, int depth, int[] n, Set<String> skipped, boolean sd) {
        File[] fs = dir.listFiles();
        if (fs == null || depth > 14) return;
        for (File f : fs) {
            if (n[0] >= MAX_ENTRIES) return;
            String name = f.getName();
            if (name.startsWith(".") || (depth == 0 && (name.equals("Android") || (sd && SD_SYSTEM.matcher(name).matches())))) continue;
            String path = f.getAbsolutePath();
            if (skipped.contains(path)) continue;
            boolean isDir = f.isDirectory();
            sb.append(isDir ? 'd' : 'f').append('\t').append(f.lastModified()).append('\t').append(isDir ? 0 : f.length()).append('\t').append(path).append('\n');
            n[0]++;
            if (isDir) walk(f, sb, depth + 1, n, skipped, sd);
        }
    }

    // ------------------------------------------------------------------ reading .note and .mark
    private static long u32(byte[] b) {
        return (b[0] & 0xffL) | ((b[1] & 0xffL) << 8) | ((b[2] & 0xffL) << 16) | ((b[3] & 0xffL) << 24);
    }

    private static byte[] block(RandomAccessFile r, long len, long addr) throws Exception {
        if (addr <= 0 || addr + 4 > len) return new byte[0];
        r.seek(addr);
        byte[] lb = new byte[4];
        r.readFully(lb);
        long n = u32(lb);
        if (n <= 0 || addr + 4 + n > len) return new byte[0];
        byte[] b = new byte[(int) n];
        r.readFully(b);
        return b;
    }

    private static String latin1(byte[] b) {
        return new String(b, StandardCharsets.ISO_8859_1);
    }

    private static String footer(RandomAccessFile r, long len) throws Exception {
        if (len < 8) return "";
        r.seek(len - 4);
        byte[] tail = new byte[4];
        r.readFully(tail);
        return latin1(block(r, len, u32(tail)));
    }

    private static long num(Pattern p, String s) {
        Matcher m = p.matcher(s);
        return m.find() ? Long.parseLong(m.group(1)) : 0;
    }

    /** Five-point stars drawn on a page: one <FIVESTAR:...> tag each. */
    private static int stars(String meta) {
        int n = 0, i = 0;
        while ((i = meta.indexOf("<FIVESTAR:", i)) >= 0) {
            n++;
            i += 10;
        }
        return n;
    }

    private static String created(String meta) {
        Matcher id = PAGEID.matcher(meta);
        return id.find() ? id.group(1) : "";
    }

    /** "2026-11-27 06:11:48.434049" (UTC) -> milliseconds, or 0. */
    private static double utcMillis(String s) {
        try {
            Date d = UTC.get().parse(s.length() > 19 ? s.substring(0, 19) : s);
            return d == null ? 0 : (double) d.getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    /** Lines joined with new lines, cut at TEXT_MAX. */
    private static final class Lines {
        final StringBuilder sb = new StringBuilder();

        boolean full() {
            return sb.length() >= TEXT_MAX;
        }

        void add(String s) {
            if (s.isEmpty() || full()) return;
            if (sb.length() > 0) sb.append('\n');
            sb.append(s);
        }

        String text() {
            return sb.length() > TEXT_MAX ? sb.substring(0, TEXT_MAX) : sb.toString();
        }
    }

    /** The recognised handwriting of a page, as plain text (the text elements' labels). */
    private static String recognisedText(byte[] b64) {
        try {
            JSONObject o = new JSONObject(new String(android.util.Base64.decode(b64, android.util.Base64.DEFAULT), StandardCharsets.UTF_8));
            JSONArray els = o.optJSONArray("elements");
            Lines out = new Lines();
            for (int i = 0; els != null && i < els.length() && !out.full(); i++) {
                JSONObject e = els.optJSONObject(i);
                if (e != null && "Text".equals(e.optString("type"))) out.add(e.optString("label", ""));
            }
            return out.text();
        } catch (Exception e) {
            return "";
        }
    }

    /** The typed text boxes of a page, one per line. */
    private static String textBoxes(byte[] totalPath) {
        Lines out = new Lines();
        Matcher m = BOXREC.matcher(latin1(totalPath));
        while (m.find() && !out.full()) {
            String[] f = m.group().split(",");
            if (f.length < 19) continue;
            try {
                String t = new String(android.util.Base64.decode(f[12], android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
                if (!t.equals("none")) out.add(t);
            } catch (Exception ignored) {
            }
        }
        return out.text();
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
                if (m.find()) last = Math.max(last, utcMillis(m.group(1)));
            }
        } catch (Exception ignored) {
        }
        return new double[] {first, last};
    }

    /** The pages listed in a footer, in page order: [number, metadata address]. */
    private static List<long[]> pages(String foot) {
        List<long[]> pages = new ArrayList<>();
        Matcher pm = PAGE.matcher(foot);
        while (pm.find()) pages.add(new long[] {Long.parseLong(pm.group(1)), Long.parseLong(pm.group(2))});
        pages.sort((a, b) -> Long.compare(a[0], b[0]));
        return pages;
    }

    private static WritableArray keywords(RandomAccessFile r, long len, String foot) throws Exception {
        WritableArray kws = Arguments.createArray();
        Matcher km = KEYWORDS.matcher(foot);
        while (km.find()) {
            String k = new String(block(r, len, Long.parseLong(km.group(1))), StandardCharsets.UTF_8);
            Matcher kp = KWPAGE.matcher(k), kt = KWTEXT.matcher(k);
            if (kp.find() && kt.find() && !kt.group(1).trim().isEmpty()) {
                WritableMap e = Arguments.createMap();
                e.putInt("p", Integer.parseInt(kp.group(1)));
                e.putString("kw", kt.group(1).trim());
                kws.pushMap(e);
            }
        }
        return kws;
    }

    /** A notebook: per page its number (1-based), when it was added ("yyyyMMddHHmmss", local), first and
     *  last written (ms, 0 when the notebook keeps no handwriting data), its recognised handwriting, its
     *  typed text boxes, its stars and whether it is blank; and its keywords with their pages. */
    @ReactMethod
    public void scanNote(String path, Promise promise) {
        try (RandomAccessFile r = new RandomAccessFile(path, "r")) {
            long len = r.length();
            String foot = footer(r, len);
            WritableArray out = Arguments.createArray();
            for (long[] pg : pages(foot)) {
                String meta = latin1(block(r, len, pg[1]));
                WritableMap m = Arguments.createMap();
                m.putInt("p", (int) pg[0]);
                m.putString("created", created(meta));
                long rt = num(RTEXT, meta), tp = num(TOTALPATH, meta), rf = num(RFILE, meta);
                m.putString("text", rt > 0 ? recognisedText(block(r, len, rt)) : "");
                m.putString("boxes", num(TEXTBOX, meta) > 0 && tp > 0 ? textBoxes(block(r, len, tp)) : "");
                m.putBoolean("blank", tp == 0);
                m.putInt("stars", stars(meta));
                double[] d = rf > 0 ? inkDates(block(r, len, rf)) : new double[] {0, 0};
                m.putDouble("first", d[0]);
                m.putDouble("last", d[1]);
                out.pushMap(m);
            }
            WritableMap res = Arguments.createMap();
            res.putArray("pages", out);
            res.putArray("kws", keywords(r, len, foot));
            promise.resolve(res);
        } catch (Exception e) {
            promise.reject("SCAN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    /** A PDF's or book's .mark file: per page written on (the document's own page number, 1-based) when
     *  writing on it was started, its typed text boxes, and a signature that changes whenever the page
     *  does (its metadata names where its content is stored); and its keywords. */
    @ReactMethod
    public void scanMark(String path, Promise promise) {
        try (RandomAccessFile r = new RandomAccessFile(path, "r")) {
            long len = r.length();
            String foot = footer(r, len);
            WritableArray out = Arguments.createArray();
            for (long[] pg : pages(foot)) {
                String meta = latin1(block(r, len, pg[1]));
                long tp = num(TOTALPATH, meta);
                WritableMap m = Arguments.createMap();
                m.putInt("p", (int) pg[0]);
                m.putString("created", created(meta));
                m.putString("boxes", num(TEXTBOX, meta) > 0 && tp > 0 ? textBoxes(block(r, len, tp)) : "");
                m.putString("sig", Integer.toHexString(meta.hashCode()));
                m.putBoolean("blank", tp == 0);
                m.putInt("stars", stars(meta));
                out.pushMap(m);
            }
            WritableMap res = Arguments.createMap();
            res.putArray("pages", out);
            res.putArray("kws", keywords(r, len, foot));
            promise.resolve(res);
        } catch (Exception e) {
            promise.reject("SCAN_FAILED", e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    // ------------------------------------------------------------------ opening
    private void start(String pkg, String cls, String key, String value, boolean folder, Promise promise) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setComponent(new ComponentName(pkg, cls));
            intent.putExtra(key, value);
            if (folder) intent.putExtra("source_type", 2);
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
        start("com.ratta.supernote.inbox", "com.ratta.supernote.explorer.FileManagerMainActivity", "folder_path", path, true, promise);
    }

    /** Open a document (TXT, or anything the plugin API can't open) in the Supernote's document viewer. */
    @ReactMethod
    public void openDocument(String path, Promise promise) {
        start("com.supernote.document", "com.supernote.document.MainActivity", "file_path", path, false, promise);
    }
}
