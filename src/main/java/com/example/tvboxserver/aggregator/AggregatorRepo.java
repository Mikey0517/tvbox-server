package com.example.tvboxserver.aggregator;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** 聚合层的读写（H2）。字段全部用短名，避免 H2/Postgres 的保留字坑。 */
@Repository
public class AggregatorRepo {

    private final JdbcTemplate jdbc;

    public AggregatorRepo(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void saveCategories(List<String[]> rows) {
        for (String[] r : rows) {
            jdbc.update("merge INTO cat (k, name, sort) KEY (k) VALUES (?, ?, 0)", r[0], r[1]);
        }
    }

    public void saveSourceCat(String src, String tid, String cat) {
        jdbc.update("merge INTO src_cat (src, tid, cat) KEY (src, tid) VALUES (?, ?, ?)", src, tid, cat);
    }

    public void saveSource(AggregatorProperties.SourceDef s) {
        jdbc.update(
            "merge INTO src (k, name, api, ua) KEY (k) VALUES (?, ?, ?, ?)",
            s.key(), s.name(), s.api(), s.ua() == null ? "" : s.ua()
        );
    }

    public List<Map<String, Object>> categories() {
        return jdbc.queryForList("select k, name from cat order by sort, k");
    }

    public List<String> sourceTids(String cat) {
        return jdbc.queryForList("select tid from src_cat where cat = ?", String.class, cat);
    }

    public List<String> sourceKeyForTid(String tid) {
        return jdbc.queryForList("select src from src_cat where tid = ?", String.class, tid);
    }

    public void upsertVod(
        String sid, String vid, String name, String pic, String content, String actor,
        String yr, String area, String remarks, String cat, String typ, long upd
    ) {
        jdbc.update(
            "merge INTO vod (sid, vid, name, pic, content, actor, yr, area, remarks, cat, typ, upd, fetched) " +
            "KEY (sid, vid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            sid, vid, trunc(name, 200), trunc(pic, 600), content, trunc(actor, 600),
            trunc(yr, 10), trunc(area, 40), trunc(remarks, 200), cat, trunc(typ, 60),
            upd, System.currentTimeMillis()
        );
    }

    public void replaceEpisodes(String sid, String vid, List<Object[]> episodes) {
        jdbc.update("delete from ep where sid = ? and vid = ?", sid, vid);
        for (Object[] e : episodes) {
            jdbc.update(
                "insert into ep (sid, vid, flag, idx, name, url) values (?, ?, ?, ?, ?, ?)",
                sid, vid, e[0], e[1], e[2], trunc(String.valueOf(e[3]), 1000)
            );
        }
    }

    /**
     * 内容安全：源站有一堆「伦理片 / 福利片 / 三级片」分类，首页混排里会直接冒出来。
     * 只按分类名过滤（按片名过滤会误伤正常片子），列表、搜索、热搜、片名索引都加上，
     * App 和网页版走同一条路径，一起生效。
     */
    private static final String SAFE = " and (typ is null or ("
        + "typ not like '%伦理%' and typ not like '%情色%' and typ not like '%三级%'"
        + " and typ not like '%福利%' and typ not like '%写真%' and typ not like '%成人%'"
        + " and typ not like '%色情%' and typ not like '%自拍%' and typ not like '%偷拍%'"
        + " and typ not like '%淫%' and typ not like '%另类%'))";

    /** includeAdult=true 时不做内容过滤：只有手持 6 位 PIN 解锁「隐藏模式」的客户端才会传。 */
    private static String safe(boolean includeAdult) {
        return includeAdult ? "" : SAFE;
    }

    public long countInCategory(String cat) {
        return countInCategory(cat, false);
    }

    public long countInCategory(String cat, boolean includeAdult) {
        if (cat == null || cat.isBlank()) return countAll(includeAdult);
        Long n = jdbc.queryForObject(
            "select count(*) from vod where cat = ?" + safe(includeAdult), Long.class, cat);
        return n == null ? 0 : n;
    }

    public long countAll() {
        return countAll(false);
    }

    public long countAll(boolean includeAdult) {
        Long n = jdbc.queryForObject("select count(*) from vod where 1=1" + safe(includeAdult), Long.class);
        return n == null ? 0 : n;
    }

    private static final String ADULT_LIKE = "(typ like '%伦理%' or typ like '%情色%' or typ like '%三级%'"
        + " or typ like '%福利%' or typ like '%写真%' or typ like '%成人%' or typ like '%色情%'"
        + " or typ like '%自拍%' or typ like '%偷拍%' or typ like '%淫%' or typ like '%另类%')";

    /** 成人类型（伦理片 / 福利片 …）：只有隐藏模式才需要，正常模式不出现在任何列表里。 */
    public List<String> adultTypes() {
        return jdbc.queryForList(
            "select typ from vod where typ is not null and typ <> '' and " + ADULT_LIKE +
                " group by typ order by count(*) desc limit 12",
            String.class
        );
    }

    /** 某个一级分类下的「类型」筛选项（片种），按数量倒序，成人类型不算。 */
    public List<String> distinctTypes(String cat) {
        return jdbc.queryForList(
            "select typ from vod where cat = ? and typ is not null and typ <> ''" + SAFE +
                " group by typ order by count(*) desc limit 24",
            String.class, cat
        );
    }

    public List<Map<String, Object>> page(String cat, int offset, int limit, Map<String, String> filters) {
        return page(cat, offset, limit, filters, false);
    }

    public List<Map<String, Object>> page(String cat, int offset, int limit, Map<String, String> filters,
                                         boolean includeAdult) {
        StringBuilder sql = new StringBuilder(
            "select sid, vid, name, pic, remarks, yr, area, typ from vod where 1=1" + safe(includeAdult)
        );
        List<Object> args = new ArrayList<>();
        if (cat != null && !cat.isBlank()) {
            sql.append(" and cat = ?");
            args.add(cat);
        }
        if (filters != null) {
            if (notBlank(filters.get("area"))) {
                sql.append(" and area = ?");
                args.add(filters.get("area"));
            }
            if (notBlank(filters.get("year"))) {
                sql.append(" and yr = ?");
                args.add(filters.get("year"));
            }
            if (notBlank(filters.get("type"))) {
                sql.append(" and typ = ?");
                args.add(filters.get("type"));
            }
        }
        String by = filters == null ? "" : String.valueOf(filters.getOrDefault("by", ""));
        sql.append("old".equals(by) ? " order by upd asc" : " order by upd desc");
        sql.append(" limit ? offset ?");
        args.add(limit);
        args.add(offset);
        return jdbc.queryForList(sql.toString(), args.toArray());
    }

    public Map<String, Object> vod(String sid, String vid) {
        List<Map<String, Object>> rows = jdbc.queryForList(
            "select sid, vid, name, pic, content, actor, yr, area, remarks, typ from vod where sid = ? and vid = ?",
            sid, vid
        );
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** M3：详情是否过期（没有集数，或抓取时间超过 TTL）。 */
    public boolean needsDetail(String sid, String vid, long ttlMinutes) {
        List<Map<String, Object>> rows = jdbc.queryForList(
            "select fetched from vod where sid = ? and vid = ?", sid, vid
        );
        if (rows.isEmpty()) return true;
        Object fetched = rows.get(0).get("FETCHED");
        long at = fetched == null ? 0 : ((Number) fetched).longValue();
        Long eps = jdbc.queryForObject(
            "select count(*) from ep where sid = ? and vid = ?", Long.class, sid, vid
        );
        boolean stale = System.currentTimeMillis() - at > ttlMinutes * 60_000L;
        return (eps == null || eps == 0) || stale;
    }

    /** M3：还没抓过集数的片子（按源站更新时间倒序），给预热队列用。 */
    public List<Map<String, Object>> vodsWithoutEpisodes(int limit) {
        return jdbc.queryForList(
            "select v.sid, v.vid from vod v where not exists " +
            "(select 1 from ep e where e.sid = v.sid and e.vid = v.vid) order by v.upd desc limit ?",
            limit
        );
    }

    /** 抽检用：随机取一些还没检查过的集。 */
    public List<Map<String, Object>> sampleEpisodes(int limit) {
        return jdbc.queryForList(
            "select sid, vid, flag, idx, url from ep where ok is null or checked is null or checked = 0 " +
            "order by rand() limit ?", limit
        );
    }

    public void markEpisode(String sid, String vid, String flag, int idx, boolean ok, int latencyMs) {
        jdbc.update(
            "update ep set ok = ?, lat = ?, checked = ? where sid = ? and vid = ? and flag = ? and idx = ?",
            ok, latencyMs, System.currentTimeMillis(), sid, vid, flag, idx
        );
    }

    public List<Map<String, Object>> episodes(String sid, String vid) {
        return jdbc.queryForList(
            "select flag, idx, name, url, lat from ep where sid = ? and vid = ? and ok is not false " +
            "order by flag, idx", sid, vid
        );
    }

    /** 全部片名（去重，按最近入库排）：给 App 做拼音首字母索引 / 补全用。 */
    public List<String> names(int limit) {
        return names(limit, false);
    }

    public List<String> names(int limit, boolean includeAdult) {
        return jdbc.queryForList(
            "select name from vod where name is not null and name <> ''" + safe(includeAdult) + " group by name order by max(upd) desc limit ?",
            String.class, limit
        );
    }

    public List<Map<String, Object>> search(String keyword, int limit) {
        return search(keyword, limit, false);
    }

    public List<Map<String, Object>> search(String keyword, int limit, boolean includeAdult) {
        // 名字完全命中 > 以关键字开头 > 其它包含关键字，同档按入库时间倒序
        return jdbc.queryForList(
            "select sid, vid, name, pic, remarks, yr, area, typ from vod where name like ?" + safe(includeAdult) +
                " order by case when name = ? then 0 when name like ? then 1 else 2 end, upd desc limit ?",
            "%" + keyword + "%", keyword, keyword + "%", limit
        );
    }

    public List<String> distinctYears(String cat) {
        // 源站偶尔把「悬疑 / 恐怖」之类的分类写进 yr 列，这里只认 4 位数字年份，免得年代筛选混进脏值
        List<String> raw = jdbc.queryForList(
            "select yr from vod where cat = ? and yr is not null and yr <> '' group by yr order by yr desc limit 60",
            String.class, cat
        );
        List<String> years = new ArrayList<>();
        for (String y : raw) {
            if (y != null && y.matches("[0-9]{4}")) years.add(y);
            if (years.size() >= 12) break;
        }
        return years;
    }

    /** 「类型」筛选用：某片种在该分类下的条数（分页总数要用它，不能拿整个分类的总数）。 */
    public long countType(String typ, boolean includeAdult) {
        Long n = jdbc.queryForObject(
            "select count(*) from vod where typ = ?" + safe(includeAdult), Long.class, typ);
        return n == null ? 0 : n;
    }

    public List<String> distinctAreas(String cat) {
        return jdbc.queryForList(
            "select area from vod where cat = ? and area is not null and area <> '' group by area order by count(*) desc limit 10",
            String.class, cat
        );
    }

    public void markOk(String key) {
        jdbc.update("update src set ok_cnt = coalesce(ok_cnt,0) + 1, last_ok = ? where k = ?",
            System.currentTimeMillis(), key);
    }

    public void markErr(String key, String err) {
        jdbc.update("update src set err_cnt = coalesce(err_cnt,0) + 1, last_err = ? where k = ?",
            trunc(err == null ? "" : err, 300), key);
    }

    /**
     * M2.1：源是否还在冷却期。
     * 判定很保守：失败次数 >= 成功次数*3 + 5，且最近 30 分钟没有成功过 → 跳过它，
     * 免得每次点分类都卡在一个挂掉的源上（bczy 那种）。
     */
    public boolean isCooling(String key) {
        List<Map<String, Object>> rows = jdbc.queryForList(
            "select coalesce(ok_cnt,0) ok, coalesce(err_cnt,0) err, last_ok from src where k = ?", key
        );
        if (rows.isEmpty()) return false;
        Map<String, Object> r = rows.get(0);
        long ok = ((Number) r.get("OK")).longValue();
        long err = ((Number) r.get("ERR")).longValue();
        Object lastOkRaw = r.get("LAST_OK");
        long lastOk = lastOkRaw == null ? 0L : ((Number) lastOkRaw).longValue();
        boolean tooManyErr = err >= ok * 3 + 5;
        boolean staleOk = System.currentTimeMillis() - lastOk > 30L * 60 * 1000;
        return tooManyErr && staleOk;
    }

    public List<Map<String, Object>> sourceHealth() {
        return jdbc.queryForList(
            "select k, name, coalesce(ok_cnt,0) ok_cnt, coalesce(err_cnt,0) err_cnt, last_ok, last_err from src order by k"
        );
    }

    public Map<String, Long> health() {
        Map<String, Long> out = new LinkedHashMap<>();
        out.put("vod", countAll());
        return out;
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }

    private static String trunc(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}
