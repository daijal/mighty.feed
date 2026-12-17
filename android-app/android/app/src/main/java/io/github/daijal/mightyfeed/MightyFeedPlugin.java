// SPDX-License-Identifier: MIT
package io.github.daijal.mightyfeed;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * The few things the web page can't do by itself inside the app:
 * open links in the phone's browser, save a file where the user chooses,
 * receive web addresses shared to mighty_feed from other apps, and keep
 * automatic backups in a folder the user chose once.
 */
@CapacitorPlugin(name = "MightyFeed")
public class MightyFeedPlugin extends Plugin {

    /** Open a web or mail link in the phone's own browser or mail app. */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https") && !scheme.equals("mailto")) {
            call.reject("Only web and mail links can be opened.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can open that link.");
        }
    }

    /** Ask where to save a text file (Android's "save as" screen), then write it there. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", "text/plain"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "mightyfeed.txt"));
        startActivityForResult(call, intent, "fileChosen");
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (data == null || data.getData() == null) {
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(data.getData(), "wt")) {
            if (out == null) throw new java.io.IOException("could not open the file");
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            ret.put("saved", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't write the file: " + e.getMessage());
        }
    }

    // ------------------------------------------------------------ automatic backups
    // The user picks a folder once (Android's folder picker). We keep permission to
    // write there, save a backup file now and then, and keep only the newest few.
    // Only files whose names start with AUTO_PREFIX are ever deleted.
    private static final String AUTO_PREFIX = "mighty_feed-auto-backup-";

    /** Ask the user to choose a folder for automatic backups. */
    @PluginMethod
    public void pickBackupFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "folderChosen");
    }

    @ActivityCallback
    private void folderChosen(PluginCall call, ActivityResult result) {
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (data == null || data.getData() == null) {
            ret.put("chosen", false);
            call.resolve(ret);
            return;
        }
        Uri tree = data.getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            ret.put("chosen", true);
            ret.put("folder", tree.toString());
            ret.put("name", folderName(tree));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't use that folder: " + e.getMessage());
        }
    }

    // Big files (backups) are written in pieces, so the page never has to hold
    // the whole file as one string: open → append, append, … → close.
    // The pieces go to a file in the app's own storage first. Only a finished
    // file is copied to where the user wants it, so a backup that stops halfway
    // (an error, or the app being closed) never leaves a broken file there.
    private static final class Pending {
        final File temp;
        final Uri target;   // a file the user picked, or null
        final Uri tree;     // the automatic-backup folder, or null
        final String name;  // the file name to create in that folder
        Pending(File temp, Uri target, Uri tree, String name) {
            this.temp = temp; this.target = target; this.tree = tree; this.name = name;
        }
    }
    private final Map<String, Pending> open = new HashMap<>();

    private File pendingDir() {
        File dir = new File(getContext().getCacheDir(), "pending-files");
        if (!dir.isDirectory() && !dir.mkdirs()) dir = getContext().getCacheDir();
        return dir;
    }

    /** Files left from a backup that never finished (the app was closed) are removed at start. */
    @Override
    public void load() {
        File[] old = new File(getContext().getCacheDir(), "pending-files").listFiles();
        if (old != null) for (File f : old) if (!f.delete()) f.deleteOnExit();
    }

    private String remember(Uri target, Uri tree, String name) throws IOException {
        String id = UUID.randomUUID().toString();
        File temp = new File(pendingDir(), id + ".part");
        if (!temp.createNewFile()) throw new IOException("could not start the file");
        synchronized (open) { open.put(id, new Pending(temp, target, tree, name)); }
        return id;
    }

    /** Start a new automatic backup file in the chosen folder. */
    @PluginMethod
    public void openFolderFile(PluginCall call) {
        String name = call.getString("name", "");
        if (!name.startsWith(AUTO_PREFIX) || name.contains("/")) {
            call.reject("Bad backup file name.");
            return;
        }
        Uri tree = Uri.parse(call.getString("folder", ""));
        if (!hasWriteAccess(tree)) {
            call.reject("mighty_feed no longer has access to the backup folder. Choose it again in Settings.");
            return;
        }
        try {
            JSObject ret = new JSObject();
            ret.put("id", remember(null, tree, name));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't save the backup: " + e.getMessage());
        }
    }

    /** Ask where to save a file (Android's "save as" screen) and start writing it. */
    @PluginMethod
    public void openPickedFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", "application/json"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "mighty_feed.json"));
        startActivityForResult(call, intent, "pickedForWriting");
    }

    @ActivityCallback
    private void pickedForWriting(PluginCall call, ActivityResult result) {
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (data == null || data.getData() == null) {
            ret.put("chosen", false);
            call.resolve(ret);
            return;
        }
        try {
            ret.put("chosen", true);
            ret.put("id", remember(data.getData(), null, null));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't write the file: " + e.getMessage());
        }
    }

    /** Add a piece of text to a file opened above. */
    @PluginMethod
    public void appendFile(PluginCall call) {
        Pending p;
        synchronized (open) { p = open.get(call.getString("id", "")); }
        if (p == null) {
            call.reject("That file is no longer open.");
            return;
        }
        try (OutputStream out = new FileOutputStream(p.temp, true)) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't write the file: " + e.getMessage());
        }
    }

    /** Finish a file: copy it to its place. With `keep`, older automatic backups beyond that many are deleted. */
    @PluginMethod
    public void closeFile(PluginCall call) {
        Pending p;
        synchronized (open) { p = open.remove(call.getString("id", "")); }
        if (p == null) {
            call.reject("That file is no longer open.");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        Uri dest = p.target;
        try {
            if (dest == null) {
                Uri parent = DocumentsContract.buildDocumentUriUsingTree(p.tree, DocumentsContract.getTreeDocumentId(p.tree));
                dest = DocumentsContract.createDocument(cr, parent, "application/json", p.name);
                if (dest == null) throw new IOException("the folder refused a new file");
            }
            try (InputStream in = new FileInputStream(p.temp); OutputStream out = cr.openOutputStream(dest, "wt")) {
                if (out == null) throw new IOException("could not open the file");
                byte[] buf = new byte[1 << 16];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
        } catch (Exception e) {
            // A half-copied file is removed again: one the folder made for us, or the one the user picked.
            if (dest != null) try { DocumentsContract.deleteDocument(cr, dest); } catch (Exception ignored) { /* best effort */ }
            call.reject("Couldn't finish the file: " + e.getMessage());
            return;
        } finally {
            if (!p.temp.delete()) p.temp.deleteOnExit();
        }
        JSObject ret = new JSObject();
        ret.put("saved", true);
        if (p.tree != null && call.getInt("keep") != null) ret.put("removed", pruneAutos(p.tree, Math.max(1, call.getInt("keep"))));
        call.resolve(ret);
    }

    /** Give up on a file: delete what was written. A file the user picked (still empty) is removed too. */
    @PluginMethod
    public void abortFile(PluginCall call) {
        Pending p;
        synchronized (open) { p = open.remove(call.getString("id", "")); }
        if (p != null) {
            if (!p.temp.delete()) p.temp.deleteOnExit();
            if (p.target != null) {
                try { DocumentsContract.deleteDocument(getContext().getContentResolver(), p.target); } catch (Exception ignored) { /* best effort */ }
            }
        }
        call.resolve();
    }

    // Oldest automatic backups go; everything else in the folder is left alone.
    private int pruneAutos(Uri tree, int keep) {
        ContentResolver cr = getContext().getContentResolver();
        List<String[]> autos = new ArrayList<>();
        try {
            String parentId = DocumentsContract.getTreeDocumentId(tree);
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
            try (Cursor c = cr.query(children, new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME },
                    null, null, null)) {
                while (c != null && c.moveToNext()) {
                    String n = c.getString(1);
                    if (n != null && n.startsWith(AUTO_PREFIX) && n.endsWith(".json")) autos.add(new String[] { n, c.getString(0) });
                }
            }
        } catch (Exception e) {
            return 0;
        }
        autos.sort((a, b) -> b[0].compareTo(a[0]));   // names hold the date: newest first
        int removed = 0;
        for (int i = keep; i < autos.size(); i++) {
            try {
                if (DocumentsContract.deleteDocument(cr, DocumentsContract.buildDocumentUriUsingTree(tree, autos.get(i)[1]))) removed++;
            } catch (Exception ignored) {
                // an old file we can't delete is not worth failing the backup over
            }
        }
        return removed;
    }

    /** Stop automatic backups: give the folder permission back. Files already there stay. */
    @PluginMethod
    public void forgetBackupFolder(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("folder", ""));
            if (hasWriteAccess(tree)) {
                getContext().getContentResolver().releasePersistableUriPermission(tree,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            }
        } catch (Exception ignored) {
            // nothing to give back
        }
        call.resolve();
    }

    private boolean hasWriteAccess(Uri tree) {
        for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isWritePermission()) return true;
        }
        return false;
    }

    private String folderName(Uri tree) {
        try {
            Uri doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            try (Cursor c = getContext().getContentResolver().query(doc,
                    new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
            }
        } catch (Exception ignored) {
            // fall through
        }
        return "the chosen folder";
    }

    /** "Share → mighty_feed" from a browser or another app. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) return;
        JSObject data = new JSObject();
        data.put("text", text.length() > 4000 ? text.substring(0, 4000) : text);
        // Kept until the page is listening, so a share that starts the app isn't lost.
        notifyListeners("shared", data, true);
        intent.setAction(Intent.ACTION_MAIN);  // don't handle the same share again after a restart
    }
}
