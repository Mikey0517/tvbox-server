package com.example.tvboxserver.aggregator;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * 生成下发给 App 的 TVBox 配置：只有一个 type=1 的站点，指向本服务的 /api/cms/。
 * filter 从库里现算（有哪些年代/地区就给哪些），点「全部」发空值。
 */
@Service
public class ConfigService {

    private final AggregatorProperties props;
    private final AggregatorRepo repo;
    private final CrawlService crawl;
    private final ObjectMapper mapper;
    private final String publicBaseUrl;
    private final java.nio.file.Path configFile;

    public ConfigService(
        AggregatorProperties props,
        AggregatorRepo repo,
        CrawlService crawl,
        ObjectMapper mapper,
        @Value("${tvbox.public-base-url:}") String publicBaseUrl,
        @Value("${tvbox.config-file:}") String configFile
    ) {
        this.configFile = configFile == null || configFile.isBlank()
            ? null
            : java.nio.file.Path.of(configFile).toAbsolutePath().normalize();
        this.props = props;
        this.repo = repo;
        this.crawl = crawl;
        this.mapper = mapper;
        this.publicBaseUrl = publicBaseUrl == null ? "" : publicBaseUrl.trim();
    }

    public boolean enabled() {
        return props.enabled();
    }

    public String build() {
        crawl.syncCategories();
        Map<String, Object> site = new LinkedHashMap<>();
        site.put("key", "mikey");
        site.put("name", "Mikey的资源库");
        site.put("type", 1);
        site.put("api", base() + "/api/cms/");
        site.put("searchable", 1);
        site.put("quickSearch", 1);
        site.put("filter", filters());

        List<Object> sites = new ArrayList<>();
        sites.add(site);
        sites.addAll(existingSites());

        // 关键：type=3 的站点要有顶层 spider（jar 地址;md5;hash）才能加载运行时，
        // 这些字段必须从原配置原样带出去，否则 App 会报「配置里没有 spider 字段」。
        var origin = readConfig();
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("sites", sites);
        copy(origin, root, "spider", "");
        copy(origin, root, "wallpaper", "");
        copy(origin, root, "logo", "");
        copy(origin, root, "lives", List.of());
        copy(origin, root, "parses", List.of());
        copy(origin, root, "flags", List.of("youku", "qq", "iqiyi"));
        copy(origin, root, "headers", List.of());
        return mapper.writeValueAsString(root);
    }

    /** 读 data/config.json（不存在就返回 null）。 */
    private tools.jackson.databind.JsonNode readConfig() {
        try {
            if (configFile == null || !java.nio.file.Files.isRegularFile(configFile)) return null;
            return mapper.readTree(java.nio.file.Files.readString(configFile));
        } catch (Exception e) {
            return null;
        }
    }

    /** 把原配置里的某个字段原样带出去；没有就用兜底值。 */
    @SuppressWarnings("unchecked")
    private void copy(tools.jackson.databind.JsonNode origin, Map<String, Object> target, String field, Object fallback) {
        if (origin != null && origin.has(field) && !origin.get(field).isNull()) {
            target.put(field, mapper.convertValue(origin.get(field), Object.class));
        } else {
            target.put(field, fallback);
        }
    }

    /** 保留 data/config.json 里原有的站点，自建源只是多一个，不替换用户已有的配置。 */
    @SuppressWarnings("unchecked")
    private List<Object> existingSites() {
        try {
            var root = readConfig();
            if (root == null) return List.of();
            var sites = root.get("sites");
            if (sites == null || !sites.isArray()) return List.of();
            List<Object> kept = new ArrayList<>();
            for (var node : sites) {
                if (!node.has("name")) continue;
                String name = node.path("name").asString("");
                String api = node.path("api").asString("");
                String key = node.path("key").asString("");
                if (isPanLike(name, api, key)) continue;
                kept.add(mapper.convertValue(node, Map.class));
            }
            return kept;
        } catch (Exception e) {
            return List.of();
        }
    }

    /** 网盘/搜索/推送/解析这类站点不要进点播源。 */
    private boolean isPanLike(String name, String api, String key) {
        String hay = (name + "|" + api + "|" + key).toLowerCase();
        String[] bad = {
            "网盘", "云盘", "盘搜", "夸克", "磁力", "p2p", "搜索", "搜搜", "推送", "解析",
            "mydrive", "seedhub", "ypanso", "bpanso", "kkss", "uuss", "pushguard", "sp360",
            "xpath", "本地", "文件", "更新维护", "请勿相信", "————", "https://", "http://",
        };
        for (String b : bad) {
            if (hay.contains(b)) return true;
        }
        return false;
    }

    private String base() {
        String b = publicBaseUrl.isBlank() ? "" : publicBaseUrl;
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        return b;
    }

    /** 库里暂时没数据时的兜底筛选项。 */
    private static final List<String> DEFAULT_AREAS = List.of(
        "大陆", "香港", "台湾", "美国", "韩国", "日本", "泰国", "英国", "法国"
    );
    private static final List<String> DEFAULT_YEARS = List.of(
        "2026", "2025", "2024", "2023", "2022", "2021", "2020", "2019", "2018"
    );

    /** 某个一级分类的筛选维度（网页版 /api/cms/filters 用）。 */
    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> filtersFor(String category) {
        if (category == null || category.isBlank()) return List.of();
        Object groups = filters().get(category);
        return groups instanceof List ? (List<Map<String, Object>>) groups : List.of();
    }

    private Map<String, Object> filters() {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map<String, Object> c : repo.categories()) {
            String key = String.valueOf(c.get("K"));
            List<Map<String, Object>> groups = new ArrayList<>();
            // 类型（片种）：动作片 / 喜剧片 / 恐怖片 …（成人类型永远不进这里）
            List<String> types = repo.distinctTypes(key);
            if (!types.isEmpty()) {
                groups.add(group("type", "类型", types));
            }
            // 库里还没有数据时给一份兜底值，保证每个分类都能看到筛选行
            List<String> areas = repo.distinctAreas(key);
            if (areas.isEmpty()) {
                areas = DEFAULT_AREAS;
            }
            if (!areas.isEmpty()) {
                groups.add(group("area", "地区", areas));
            }
            List<String> years = repo.distinctYears(key);
            if (years.isEmpty()) {
                years = DEFAULT_YEARS;
            }
            if (!years.isEmpty()) {
                groups.add(group("year", "年代", years));
            }
            groups.add(group("by", "排序", List.of("time", "old")));
            if (!groups.isEmpty()) out.put(key, groups);
        }
        return out;
    }

    private Map<String, Object> group(String key, String name, List<String> values) {
        List<Map<String, Object>> vs = new ArrayList<>();
        Map<String, Object> all = new LinkedHashMap<>();
        all.put("v", "");
        all.put("n", "全部");
        vs.add(all);
        for (String v : values) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("v", v);
            item.put("n", "by".equals(key) ? ("time".equals(v) ? "最新" : "最早") : v);
            vs.add(item);
        }
        Map<String, Object> g = new LinkedHashMap<>();
        g.put("key", key);
        g.put("name", name);
        g.put("value", vs);
        return g;
    }
}
