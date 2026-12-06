package com.example.tvboxserver.web;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * 网页版的播放代理。
 *
 * 浏览器没法给 m3u8/分片加 UA、Referer（源站基本都要），也不能跨域直连，
 * 所以这里把播放地址包一层：/api/play/resolve 拿到带签名的 token，
 * 之后 index.m3u8 和每个分片都走本服务，由服务端补齐请求头并改写播放列表里的地址。
 *
 * token = base64url(真实地址) . 过期时间戳 . md5(地址 + 过期 + 密钥)
 * —— 不签名就等于开了个任意 URL 的开放代理，会被人拿去当图床/刷流量。
 */
@RestController
@RequestMapping("/api/play")
public class PlayProxyController {

    private static final Logger log = LoggerFactory.getLogger(PlayProxyController.class);
    private static final long TTL_MS = 12L * 60 * 60 * 1000;
    private static final String FALLBACK_UA = "okhttp/4.12.0";

    private final String secret;
    private final HttpClient http = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(8))
        .followRedirects(HttpClient.Redirect.NORMAL)
        .build();

    public PlayProxyController(@Value("${tvbox.upload-secret:}") String secret) {
        this.secret = secret == null ? "" : secret.trim();
    }

    /** 前端把 vod_play_url 里的地址丢进来，换一个可播的 m3u8 地址。 */
    @GetMapping("/resolve")
    public Map<String, Object> resolve(@RequestParam("u") String encoded) {
        String url = decode(encoded);
        if (url.isBlank() || !(url.startsWith("http://") || url.startsWith("https://"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "播放地址不合法");
        }
        String token = sign(url);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("url", "/api/play/hls/" + token + "/index.m3u8");
        return body;
    }

    /** 播放列表：拉源站 m3u8，把里面的地址改写成走本服务的代理地址。 */
    @GetMapping("/hls/{token}/index.m3u8")
    public ResponseEntity<byte[]> index(@PathVariable("token") String token) {
        String url = verify(token);
        String base = baseOf(url);
        String text = fetchText(url);
        if (!text.startsWith("#EXTM3U")) {
            // 有些源的这个线路给的是 HTML 播放页（不是 m3u8），包一层只会让浏览器一直转圈，
            // 直接告诉前端「这线路不通，换一条」
            if (text.contains("<html") || text.contains("<!DOCTYPE") || text.contains("<HTML")) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "该线路返回的是网页不是播放流，换一条线路试试");
            }
            // 其它情况（比如直接给 mp4）：伪装成单流播放列表，让播放器直接拉
            return text(textOf("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n" + proxyUrl(token, base, url)));
        }
        return text(rewrite(text, token, base));
    }

    /** 分片/子播放列表代理：是 m3u8 就继续改写，是二进制就边下边转。 */
    @GetMapping("/hls/{token}/p")
    public ResponseEntity<StreamingResponseBody> part(@PathVariable("token") String token,
                                                      @RequestParam("u") String encoded,
                                                      @org.springframework.web.bind.annotation.RequestHeader(
                                                          value = HttpHeaders.RANGE, required = false) String range) {
        verify(token);
        String url = decode(encoded);
        Map<String, String> headers = headersOf(url);
        String raw = stripHeaders(url);
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(raw))
            .timeout(Duration.ofSeconds(20))
            .header("User-Agent", headers.getOrDefault("User-Agent", FALLBACK_UA));
        headers.forEach((k, v) -> {
            if (!"User-Agent".equalsIgnoreCase(k)) builder.header(k, v);
        });
        if (range != null && !range.isBlank()) builder.header("Range", range);
        HttpRequest request = builder.GET().build();
        try {
            HttpResponse<InputStream> response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
            String contentType = response.headers().firstValue("content-type").orElse("");
            if (contentType.contains("mpegurl") || contentType.contains("m3u8")) {
                String text = new String(response.body().readAllBytes(), StandardCharsets.UTF_8);
                byte[] rewritten = rewrite(text, token, baseOf(raw)).getBytes(StandardCharsets.UTF_8);
                return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_TYPE, "application/vnd.apple.mpegurl")
                    .body(out -> out.write(rewritten));
            }
            InputStream in = response.body();
            StreamingResponseBody body = out -> {
                try (in) {
                    in.transferTo(out);
                }
            };
            ResponseEntity.BodyBuilder rb = ResponseEntity.status(response.statusCode())
                .header(HttpHeaders.CONTENT_TYPE, contentType.isBlank() ? "application/octet-stream" : contentType);
            response.headers().firstValue("content-range").ifPresent(v -> rb.header(HttpHeaders.CONTENT_RANGE, v));
            response.headers().firstValue("accept-ranges").ifPresent(v -> rb.header(HttpHeaders.ACCEPT_RANGES, v));
            return rb.body(body);
        } catch (Exception e) {
            log.warn("分片代理失败 {}: {}", raw, e.toString());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "源站分片获取失败");
        }
    }

    // ---------------- 内部工具 ----------------

    private ResponseEntity<byte[]> text(String body) {
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_TYPE, "application/vnd.apple.mpegurl")
            .header(HttpHeaders.CACHE_CONTROL, "no-store")
            .body(body.getBytes(StandardCharsets.UTF_8));
    }

    private String textOf(String s) {
        return s;
    }

    /** 把播放列表里的每一条 URI 都换成代理地址（相对地址按播放列表所在目录解析）。 */
    private String rewrite(String playlist, String token, String base) {
        StringBuilder out = new StringBuilder(playlist.length() + 256);
        for (String line : playlist.split("\r?\n")) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                out.append(line).append('\n');
            } else if (trimmed.startsWith("#")) {
                // #EXT-X-KEY / #EXT-X-MAP 之类里面带 URI="..."
                out.append(rewriteAttributes(line, token, base)).append('\n');
            } else {
                out.append(proxyUrl(token, base, trimmed)).append('\n');
            }
        }
        return out.toString();
    }

    private String rewriteAttributes(String line, String token, String base) {
        int idx = line.indexOf("URI=\"");
        if (idx < 0) return line;
        int start = idx + 5;
        int end = line.indexOf('"', start);
        if (end < 0) return line;
        String uri = line.substring(start, end);
        String proxied = proxyUrl(token, base, uri);
        return line.substring(0, start) + proxied + line.substring(end);
    }

    private String proxyUrl(String token, String base, String uri) {
        String absolute = URI.create(base).resolve(uri).toString();
        return "/api/play/hls/" + token + "/p?u=" + encode(absolute);
    }

    private String baseOf(String url) {
        int q = url.indexOf('?');
        String clean = q > 0 ? url.substring(0, q) : url;
        int slash = clean.lastIndexOf('/');
        return slash > 0 ? clean.substring(0, slash + 1) : clean;
    }

    private String fetchText(String url) {
        Map<String, String> headers = headersOf(url);
        String raw = stripHeaders(url);
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(raw))
            .timeout(Duration.ofSeconds(15))
            .header("User-Agent", headers.getOrDefault("User-Agent", FALLBACK_UA))
            .header("Accept", "*/*");
        headers.forEach((k, v) -> {
            if (!"User-Agent".equalsIgnoreCase(k)) builder.header(k, v);
        });
        try {
            HttpResponse<String> response = http.send(builder.GET().build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "源站返回 HTTP " + response.statusCode());
            }
            return response.body();
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "源站播放列表获取失败：" + e.getMessage());
        }
    }

    /** 地址里可能带 App 那套 @Referer=...@User-Agent=... 后缀，拆出来当请求头。 */
    private Map<String, String> headersOf(String url) {
        Map<String, String> headers = new LinkedHashMap<>();
        int at = url.indexOf("@Referer=");
        if (at > 0) {
            String rest = url.substring(at + 9);
            int next = rest.indexOf('@');
            headers.put("Referer", next > 0 ? rest.substring(0, next) : rest);
        }
        int ua = url.indexOf("@User-Agent=");
        if (ua > 0) {
            String rest = url.substring(ua + 12);
            int next = rest.indexOf('@');
            headers.put("User-Agent", next > 0 ? rest.substring(0, next) : rest);
        }
        return headers;
    }

    private String stripHeaders(String url) {
        int at = url.indexOf("@Referer=");
        if (at < 0) at = url.indexOf("@User-Agent=");
        return at > 0 ? url.substring(0, at) : url;
    }

    private String sign(String url) {
        long expires = System.currentTimeMillis() + TTL_MS;
        String payload = encode(url);
        return payload + "." + expires + "." + md5(url + "|" + expires + "|" + secret);
    }

    private String verify(String token) {
        String[] parts = token.split("\\.");
        if (parts.length != 3) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "播放令牌格式不对");
        String url = decode(parts[0]);
        long expires;
        try {
            expires = Long.parseLong(parts[1]);
        } catch (NumberFormatException e) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "播放令牌格式不对");
        }
        if (System.currentTimeMillis() > expires) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "播放令牌已过期，重新打开即可");
        }
        String expected = md5(url + "|" + expires + "|" + secret);
        if (!MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), parts[2].getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "播放令牌无效");
        }
        return url;
    }

    private String md5(String text) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] digest = md.digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String encode(String raw) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    private String decode(String encoded) {
        try {
            return new String(Base64.getUrlDecoder().decode(encoded), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "地址解码失败");
        }
    }

    /** 前端也可能用 JSON 里的地址直接播放 mp4：统一按 m3u8 处理，非 m3u8 会自动退化成直链。 */
    @GetMapping(value = "/probe", produces = MediaType.APPLICATION_JSON_VALUE)
    public Map<String, Object> probe(@RequestParam("u") String encoded) {
        String url = decode(encoded);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", true);
        body.put("url", "/api/play/hls/" + sign(url) + "/index.m3u8");
        return body;
    }
}
