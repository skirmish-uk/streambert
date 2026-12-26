package io.github.skirmish_uk.streambert;

import android.net.Uri;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Matches the desktop app's block list ("host/path" or "*.host/path" per line). */
class HostBlocker {

    private final Map<String, String> exact = new HashMap<>();
    private final Set<String> withSubdomains = new HashSet<>();

    HostBlocker(String list) {
        for (String line : list.split("\n")) {
            int slash = line.indexOf('/');
            if (slash <= 0) continue;
            String host = line.substring(0, slash);
            if (host.startsWith("*.")) withSubdomains.add(host.substring(2));
            else exact.put(host, line.substring(slash).trim());
        }
    }

    boolean isBlocked(Uri url) {
        if (url.getHost() == null) return false;
        String host = url.getHost().toLowerCase(Locale.ROOT);
        String path = exact.get(host);
        if (path != null && (path.equals("/") || String.valueOf(url.getPath()).startsWith(path))) return true;
        for (String h = host; ; h = h.substring(h.indexOf('.') + 1)) {
            if (withSubdomains.contains(h)) return true;
            if (h.indexOf('.') < 0) return false;
        }
    }
}
