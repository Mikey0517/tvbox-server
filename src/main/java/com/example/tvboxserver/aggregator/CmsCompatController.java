package com.example.tvboxserver.aggregator;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * 对 App 暴露的 TVBox type=1（苹果 CMS）兼容接口。
 * 契约按 App 现有解析器来：list/class、vod_id/vod_name/vod_pic/vod_remarks/vod_year/vod_area/type_name、
 * 详情再加 vod_content/vod_actor/vod_play_from/vod_play_url（分隔符 $$$ / # / $）。
 */
@RestController
@RequestMapping("/api/cms")
public class CmsCompatController {

    private final AggregatorProperties props;
    private final AggregatorRepo repo;
    private final CrawlService crawl;
    private final ConfigService config;

    public CmsCompatController(AggregatorProperties props, AggregatorRepo repo, CrawlService crawl,
                               ConfigService config) {
        this.props = props;
        this.repo = repo;
        this.crawl = crawl;
        this.config = config;
    }

    @GetMapping({"", "/"})
    public Map<String, Object> handle(
        @RequestParam(value = "ac", defaultValue = "list") String ac,
        @RequestParam(value = "t", required = false) String t,
        @RequestParam(value = "pg", defaultValue = "1") int pg,
        @RequestParam(value = "ids", required = false) String ids,
        @RequestParam(value = "wd", required = false) String wd,
        @RequestParam(value = "year", required = false) String year,
        @RequestParam(value = "area", required = false) String area,
        @RequestParam(value = "by", required = false) String by,
        @RequestParam(value = "type", required = false) String type,
        // 隐藏模式：只有输入了 6 位 PIN 的客户端才会带这个参数，不做内容过滤（默认仍然过滤成人分类）
        @RequestParam(value = "adult", defaultValue = "0") String adult
    ) {
        if (!props.enabled()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "聚合层未启用（tvbox.aggregator.enabled）");
        }
        return switch (ac) {
            // wd 优先：TVBox 系 App 的搜索有的走 ac=detail&wd=，有的走 ac=videolist&wd=，
            // 以前这里只认 detail，videolist+wd 会被当成普通列表，结果就是「搜什么都是最新一页」
            case "list", "videolist" -> notBlank(wd) ? detail(null, wd, adult) : list(ac, t, pg, year, area, by, type, adult);
            case "detail" -> detail(ids, wd, adult);
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不支持的 ac=" + ac);
        };
    }

    /** 热搜词：拿去当搜索页的「热搜」列表（库里最新的片名）。 */
    @GetMapping("/hot")
    public Map<String, Object> hot(@RequestParam(value = "n", defaultValue = "20") int n) {
        List<String> words = new ArrayList<>();
        try {
            for (Map<String, Object> r : repo.page(null, 0, Math.min(Math.max(n, 1), 40), null)) {
                String name = str(r.get("NAME"));
                if (!name.isBlank() && !words.contains(name)) words.add(name);
            }
        } catch (Exception ignored) {
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("words", words);
        return body;
    }

    /** 网页版的筛选维度（地区/年代/排序），按一级分类给。 */
    @GetMapping("/filters")
    public Map<String, Object> filters(@RequestParam(value = "t", required = false) String t) {
        // 配置里给 App 的格式是 {key,name,value:[{v,n}]}；网页版用更直白的 {key,name,values:[{name,value}]}
        List<Map<String, Object>> groups = new ArrayList<>();
        for (Map<String, Object> group : config.filtersFor(t)) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("key", group.get("key"));
            item.put("name", group.get("name"));
            List<Map<String, Object>> values = new ArrayList<>();
            Object raw = group.get("value");
            if (raw instanceof List<?> list) {
                for (Object o : list) {
                    if (!(o instanceof Map<?, ?> m)) continue;
                    Map<String, Object> v = new LinkedHashMap<>();
                    v.put("name", m.get("n"));
                    v.put("value", m.get("v"));
                    values.add(v);
                }
            }
            item.put("values", values);
            groups.add(item);
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("filters", groups);
        return body;
    }

    /** 片名清单：App 拉下来自己算拼音首字母，输入 MHLS 就能补出「猫和老鼠」。 */
    @GetMapping("/names")
    public Map<String, Object> names(@RequestParam(value = "n", defaultValue = "6000") int n) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("names", repo.names(Math.min(Math.max(n, 1), 20000)));
        return body;
    }

    /** 源健康度（M2）：给运维/排查用。 */
    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("enabled", props.enabled());
        body.put("vod", repo.countAll());
        body.put("sources", repo.sourceHealth());
        return body;
    }

    private Map<String, Object> list(String ac, String t, int pg, String year, String area, String by,
                                    String type, String adult) {
        boolean adultOn = "1".equals(adult);
        int page = Math.max(1, Math.min(pg, 200));
        int size = props.pageSize();
        Map<String, String> filters = new LinkedHashMap<>();
        if (notBlank(year)) filters.put("year", year);
        if (notBlank(area)) filters.put("area", area);
        if (notBlank(by)) filters.put("by", by);
        if (notBlank(type)) filters.put("type", type);
        // 隐藏模式：分类条里会多出「伦理片」这类成人类型，选中它时按 typ 过滤而不是按一级分类
        if (adultOn && t != null && repo.adultTypes().contains(t)) {
            filters.put("type", t);
            t = null;
        }

        // 首页（不传 t）：每个分类各预热一页，然后按入库时间倒序混排
        if (t == null || t.isBlank()) {
            if (repo.countAll(adultOn) == 0) {
                for (Map<String, Object> c : repo.categories()) {
                    String k = String.valueOf(c.get("K"));
                    crawl.syncList(k, 1, filters);
                }
            }
        } else if (repo.countInCategory(t, adultOn) == 0) {
            // 库里没这个分类（或这一页没数据）就先抓一页进来，抓不到就返回空列表而不是 500
            crawl.syncList(t, page, filters);
        }
        List<Map<String, Object>> rows = repo.page(t, (page - 1) * size, size, filters, adultOn);
        if (rows.isEmpty() && page <= 2) {
            crawl.syncList(t, page, filters);
            rows = repo.page(t, (page - 1) * size, size, filters, adultOn);
        }

        List<Map<String, Object>> items = new ArrayList<>(rows.size());
        for (Map<String, Object> r : rows) items.add(toItem(r));

        // 选了「类型」筛选（或隐藏模式下选的成人类型）：总数按片种算
        String typeFilter = filters.get("type");
        long total = (typeFilter != null && !typeFilter.isBlank())
            ? repo.countType(typeFilter, adultOn)
            : (t == null || t.isBlank()) ? repo.countAll(adultOn) : repo.countInCategory(t, adultOn);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", 1);
        body.put("msg", "数据列表");
        // class 两个入口都要给：App 走的是 ac=videolist 取首页，少给就没有分类 chip
        body.put("class", categories(adultOn));
        body.put("list", items);
        body.put("page", page);
        body.put("pagecount", Math.max(1, (int) Math.ceil(total / (double) size)));
        body.put("limit", String.valueOf(size));
        body.put("total", total);
        return body;
    }

    private Map<String, Object> detail(String ids, String wd, String adult) {
        boolean adultOn = "1".equals(adult);
        List<Map<String, Object>> items = new ArrayList<>();
        if (notBlank(ids)) {
            for (String raw : ids.split(",")) {
                String id = raw.trim();
                if (id.isEmpty()) continue;
                int colon = id.indexOf(':');
                String sid = colon > 0 ? id.substring(0, colon) : "";
                String vid = colon > 0 ? id.substring(colon + 1) : id;
                Map<String, Object> row = sid.isEmpty() ? null : repo.vod(sid, vid);
                // 列表接口不带集数：点开时按 TTL 判断是否懒加载一次详情（vod_play_from/url）
                boolean stale = row != null && repo.needsDetail(sid, vid, props.detailTtlMinutes());
                if (!sid.isEmpty() && (row == null || stale) && crawl.syncDetail(sid, vid)) {
                    row = repo.vod(sid, vid);
                }
                if (row != null) items.add(toItem(row));
            }
        } else if (notBlank(wd)) {
            // 库里已经有足够命中就直接返回（搜索要快）；命中太少才去源站抓一轮补齐
            if (repo.search(wd, 8, adultOn).size() < 8) {
                crawl.syncSearch(wd);
            }
            java.util.Set<String> seen = new java.util.HashSet<>();
            for (Map<String, Object> r : repo.search(wd, 40, adultOn)) {
                String key = (str(r.get("NAME")) + "|" + str(r.get("YR"))).toLowerCase().replace(" ", "");
                if (!seen.add(key)) continue;   // 同名同年：跨源只保留一条
                items.add(toItem(r));
            }
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", 1);
        body.put("msg", "数据列表");
        body.put("list", items);
        return body;
    }

    /** 源 key -> 展示名（找不到就退回 key）。 */
    private String sourceName(String sid) {
        if (sid == null || sid.isBlank()) return "";
        return props.sources().stream()
            .filter(s -> s.key().equals(sid))
            .map(AggregatorProperties.SourceDef::name)
            .findFirst()
            .orElse(sid);
    }

    private List<Map<String, Object>> categories() {
        return categories(false);
    }

    /** adultOn=true 时把成人类型（伦理片 …）也当成分类挂到分类条上，只有隐藏模式会走到。 */
    private List<Map<String, Object>> categories(boolean adultOn) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> c : repo.categories()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("type_id", c.get("K"));
            item.put("type_name", c.get("NAME"));
            out.add(item);
        }
        if (adultOn) {
            for (String typ : repo.adultTypes()) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("type_id", typ);
                item.put("type_name", typ);
                out.add(item);
            }
        }
        return out;
    }

    /** 库行 -> CMS 字段；详情才补 vod_content/线路/集。 */
    private Map<String, Object> toItem(Map<String, Object> r) {
        String sid = str(r.get("SID"));
        String vid = str(r.get("VID"));
        String id = sid + ":" + vid;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("vod_id", id);
        m.put("vod_name", str(r.get("NAME")));
        m.put("vod_pic", str(r.get("PIC")));
        m.put("vod_remarks", str(r.get("REMARKS")));
        m.put("vod_year", str(r.get("YR")));
        m.put("vod_area", str(r.get("AREA")));
        m.put("type_name", str(r.get("TYP")));
        // 这条数据来自哪个源（非凡影视/百度影视/无尽影视）：App 用它当结果页的站点角标和筛选 chip
        m.put("vod_src", sourceName(sid));

        List<Map<String, Object>> eps = repo.episodes(sid, vid);
        if (!eps.isEmpty()) {
            m.put("vod_content", str(r.get("CONTENT")));
            m.put("vod_actor", str(r.get("ACTOR")));

            // 按线路聚合，并用巡检测得的平均延迟排序：快的线路排前面（App 默认播第一条）
            Map<String, List<Map<String, Object>>> byFlag = new LinkedHashMap<>();
            for (Map<String, Object> e : eps) {
                byFlag.computeIfAbsent(str(e.get("FLAG")), k -> new ArrayList<>()).add(e);
            }
            List<String> flags = new ArrayList<>(byFlag.keySet());
            flags.sort((a, b) -> Integer.compare(avgLatency(byFlag.get(a)), avgLatency(byFlag.get(b))));

            List<String> blocks = new ArrayList<>();
            for (String flag : flags) {
                StringBuilder sb = new StringBuilder();
                for (Map<String, Object> e : byFlag.get(flag)) {
                    if (sb.length() > 0) sb.append('#');
                    sb.append(str(e.get("NAME"))).append('$').append(str(e.get("URL")));
                }
                blocks.add(sb.toString());
            }
            m.put("vod_play_from", String.join("$$$", flags));
            m.put("vod_play_url", String.join("$$$", blocks));
        }
        return m;
    }

    /** 线路平均延迟；没测过（-1/-2）排最后。 */
    private static int avgLatency(List<Map<String, Object>> eps) {
        int sum = 0;
        int n = 0;
        for (Map<String, Object> e : eps) {
            Object latRaw = e.get("LAT");
            int lat = latRaw == null ? -1 : ((Number) latRaw).intValue();
            if (lat >= 0) {
                sum += lat;
                n++;
            }
        }
        return n == 0 ? Integer.MAX_VALUE : sum / n;
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }
}