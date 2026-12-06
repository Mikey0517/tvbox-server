# tvbox-web（网页版客户端）

React 18 + TypeScript + Vite + pnpm，UI/逻辑复刻 Android TV App（`tvbox-tv`）。
构建产物提交在 `../src/main/resources/static/m/`，由后端以 **/m/** 提供，线上地址：

    https://tvbox.mikeyxu.top:8443/m/

## 开发

本机 WSL 里 pnpm 装不了依赖（symlink 失败），所以工程要放在 Windows 盘上构建。
当前开发副本：`C:\\Users\\Mikey\\work\\tvbox-web`（pnpm 与 node 都在 Windows 侧）。

    cd /mnt/c/Users/Mikey/work/tvbox-web
    node.exe 'C:\\Users\\Mikey\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\pnpm\\bin\\pnpm.mjs' install
    node.exe node_modules/vite/bin/vite.js build        # 直接调 vite，别用 pnpm build（脚本里找 node 会失败）

开发时想连真数据，`vite.config.ts` 里已经配了 `server.proxy`（/api → https://tvbox.mikeyxu.top:8443）。

## 发布

    rsync -a --delete --exclude node_modules --exclude dist <dev>/src ./      # 同步源码
    rm -rf ../src/main/resources/static/m && cp -r <dev>/dist ../src/main/resources/static/m
    git add -A && git commit && git push   # 服务器 git pull + ./scripts/deploy.sh

## 依赖的后端接口

- `GET /api/cms?ac=videolist&pg=&t=&year=&area=&by=` 列表/分类
- `GET /api/cms?ac=detail&wd=` 搜索 / `?ids=` 详情（含 vod_play_from / vod_play_url）
- `GET /api/cms/filters?t=<cat>` 筛选维度
- `GET /api/cms/hot` 热搜词、`GET /api/cms/names` 片名清单（拼音首字母补全）
- `GET /api/play/resolve?u=<base64url>` → `/api/play/hls/<token>/index.m3u8`（服务端代理 m3u8 与分片，补齐 UA/Referer）
