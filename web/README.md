# tvbox-web（网页版客户端）

React 18 + TypeScript + Vite + pnpm，UI/逻辑复刻 Android TV App（`tvbox-tv`）。
构建产物提交在 `../src/main/resources/static/m/`，由后端以 **/m/** 提供：

    https://tvbox.mikeyxu.top:8443/m/

## 开发（在 WSL 里）

Node/pnpm 走 nvm 里的那套（非交互 shell 需要自己加 PATH）：

    export PATH="$HOME/.nvm/versions/node/v24.10.0/bin:$PATH"
    cd /home/mikey/work/tvbox-web
    pnpm install
    pnpm exec tsc --noEmit -p tsconfig.json   # 类型检查
    pnpm build                                # 产物 dist/

联真想看数据：`vite.config.ts` 里已配 `server.proxy`（/api → https://tvbox.mikeyxu.top:8443），
`pnpm dev` 后浏览器开 http://localhost:5173/m/ 即可。

## 发布

    cd /home/mikey/work/tvbox-web && pnpm build
    rsync -a --delete --exclude node_modules --exclude dist \
        ./src ./index.html ./package.json ./tsconfig.json ./vite.config.ts ./pnpm-lock.yaml \
        /home/mikey/work/tvbox-server/web/
    rm -rf /home/mikey/work/tvbox-server/src/main/resources/static/m
    cp -r dist /home/mikey/work/tvbox-server/src/main/resources/static/m
    cd /home/mikey/work/tvbox-server && git add -A && git commit -m "build(web): 网页版重新构建" && git push
    # 服务器上：git pull --ff-only && ./scripts/deploy.sh

## 依赖的后端接口

- `GET /api/cms?ac=videolist&pg=&t=&year=&area=&by=` 列表/分类
- `GET /api/cms?ac=detail&wd=` 搜索 / `?ids=` 详情（含 vod_play_from / vod_play_url）
- `GET /api/cms/filters?t=<cat>` 筛选维度
- `GET /api/cms/hot` 热搜词、`GET /api/cms/names` 片名清单（拼音首字母补全）
- `GET /api/play/resolve?u=<base64url>` → `/api/play/hls/<token>/index.m3u8`
  （服务端代理 m3u8 与分片，补齐 UA/Referer；HTML 线路返回 502）
