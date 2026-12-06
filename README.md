# tvbox-server

TVBox TV 自用后端：**版本推送 / 配置下发 / APK 托管**，三个端点，Spring Boot 4 + Java 21。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/version` | 返回 versionCode / versionName / apkUrl / changelog / forceUpdate / **sha256** / **size**；apkUrl 由 `tvbox.public-base-url` 拼成绝对地址，客户端可用 sha256 校验安装包 |
| GET | `/api/config` | 原样下发 `data/config.json`（一份 TVBox 配置 JSON） |
| GET | `/downloads/app-latest.apk` | 托管 `data/app-latest.apk` |

## 推新版本

**版本信息一律走接口发布，不写配置文件、不改环境变量：**

1. 浏览器打开 `/admin`（公网是 https://tvbox.mikeyxu.top/admin）→ 先输入上传密钥进入发布页
2. 选 APK、填 versionCode（必须大于当前）/ versionName / 更新说明 → 上传并发布
3. 新版本立即成为 `/api/version` 下发的当前版本

命令行等价操作：`./scripts/release.sh app-debug.apk 5 0.5.0 "更新说明"`

`application.yml` 里的 `tvbox.version.*` **只在还没发布过任何版本时**当引导默认值（让 App 第一次也能拿到合法 JSON）。
App 端启动时请求 `/api/version`，versionCode 更大就弹更新框，下载后通过 FileProvider 交给系统安装器。

## 本地运行

```bash
mvn -DskipTests package
java -jar target/tvbox-server-0.2.0.jar                     # 默认 8002
java -jar target/tvbox-server-0.2.0.jar --server.port=8081  # 换端口
```

电视/手机上访问时，把 App 设置页的「服务器地址」填成：

- 同一局域网：`http://<电脑IP>:8002`
- 已上公网：`https://tvbox.mikeyxu.top`（见下一节）

## 公网 HTTPS 部署（edge 反代）

线上形态：`https://tvbox.mikeyxu.top` → edge 反代终结 TLS → 容器 `tvbox-server:8002`。
反代后面有三件事必须做对，否则 App 端"能检查到更新但下载必失败"：

1. **下载地址要显式配置**。反代后面 `ServletUriComponentsBuilder.fromCurrentContextPath()` 只能看到
   容器内地址（`http://tvbox-server:8002` 或 `http://127.0.0.1:8002`），电视端根本连不上。
   所以 `/api/version` 的 `apkUrl` 用 `tvbox.public-base-url` / `TVBOX_PUBLIC_BASE_URL` 拼：

   ```yaml
   tvbox:
     public-base-url: ${TVBOX_PUBLIC_BASE_URL:https://tvbox.mikeyxu.top}   # 不带结尾斜杠
   ```

2. **反代要透传 `X-Forwarded-*`**，服务端已开 `server.forward-headers-strategy: framework`
   （否则日志/重定向里看到的仍是 http + 内网主机名）。Nginx 片段：

   ```nginx
   server {
       listen 443 ssl http2;
       server_name tvbox.mikeyxu.top;

       # APK 上传走 /api/admin/upload，默认 1M 会被 413 挡住，必须放大
       client_max_body_size 132m;
       proxy_read_timeout 300s;
       proxy_send_timeout 300s;

       location / {
           proxy_pass http://127.0.0.1:8002;
           proxy_set_header Host              $host;
           proxy_set_header X-Real-IP         $remote_addr;
           proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host  $host;
           proxy_buffering off;          # APK 下载/上传都是大文件，关掉缓冲更稳
       }
   }
   ```

   Caddy 对应一句：`reverse_proxy 127.0.0.1:8002`（`X-Forwarded-*` 由 Caddy 自动加）。

3. **8002 不要直接暴露公网**。`docker-compose.yml` 里默认 `${TVBOX_BIND_ADDR:-127.0.0.1}:8002:8002`，
   即只绑回环，公网流量只能走反代的 https；反代若从宿主机网卡访问，把它改成 `0.0.0.0`。

> 相关：`/admin` 上传密钥是**必填项**（compose 用 `${VAR:?}` 拒绝空值启动），
> 服务端也做了 fail-closed：没配密钥时管理接口直接 403，不存在"默认口令"。

## Docker Compose 部署

```bash
cp .env.example .env && vi .env    # 必填 TVBOX_UPLOAD_SECRET（openssl rand -hex 16）
./scripts/deploy.sh                # 等价于 docker compose up -d --build + 就绪检查
```

```bash
# 首次：构建镜像并后台启动（第一次会下 Maven 依赖，约 3~5 分钟）
docker compose up -d --build

docker compose ps          # 状态（带 healthcheck，正常显示 healthy）
docker compose logs -f     # 跟踪日志
docker compose down        # 停止并移除容器
```

要点：

- **端口**：`docker-compose.yml` 里写的是 `${TVBOX_BIND_ADDR:-127.0.0.1}:8002:8002`，默认只绑回环（公网走反代）。
  反代若从宿主机网卡访问，在 `.env` 里设 `TVBOX_BIND_ADDR=0.0.0.0`；想换宿主端口改冒号右边那一段。
- **密钥**：`.env` 的 `TVBOX_UPLOAD_SECRET` 是必填项，compose 用 `${VAR:?}` 拒绝空值启动；服务端没配密钥时 `/api/admin/**` 一律 403。
- **数据目录**：`./data` 挂载到容器 `/app/data`，换配置 / 换 APK 只改宿主机文件，不用重建镜像。
- **版本从接口来**：compose 里已不再有 `TVBOX_VERSION_*` 环境变量，发布版本只走 `/admin` 或 `scripts/release.sh`；
  `application.yml` 的 `tvbox.version.*` 只是「一个版本都没发布过」时的引导默认值。
- **推新版本不用重建镜像**：改 Java 代码才需要 `--build`；发版本是上传 APK + 切换指针，秒级生效。
- **健康检查**：不装 curl（省一次 apt），`HEALTHCHECK` 用 bash 的 `/dev/tcp` 探测 8002 端口，`docker compose ps` 能看到 healthy / unhealthy。
- **构建加速**：构建阶段读取 `docker/maven-settings.xml` 走阿里云 Maven 镜像，国内网络首次构建从十几分钟降到 3~5 分钟。

### 用 Docker 推一个新版本

不需要动 compose，也不需要重启容器：

```bash
./scripts/release.sh app-debug.apk 5 0.5.0 "更新说明"     # 会自动读 .env 里的密钥与地址
```

或者在浏览器里打开 `/admin` → 输入密钥 → 上传发布。App 端下次启动就会看到更新提示。

### 不用 compose 直接跑

```bash
cd /path/to/tvbox-server
docker build -t tvbox-server:0.2.0 .
docker run -d --name tvbox-server -p 8002:8002 \
  -v "$(pwd)/data:/app/data" \
  -e TVBOX_VERSION_CODE=2 tvbox-server:0.2.0
```

## App 发布（/admin 后台）

参考 album-server 的做法：APK 存在服务器上，版本指针记录在 `data/releases/metadata.json`，
回滚只是切换指针（软回滚，不会让已装高版本的用户降级）。

### 打开后台

```text
http://192.168.1.100:8002/admin
```

第一次进去先在「上传密钥」里填 `.env` 里的 `TVBOX_UPLOAD_SECRET`（已无内置默认口令；没配置时接口返回 403），存在浏览器 localStorage。
然后选 APK、填 versionCode / versionName / 更新说明，点「上传并发布」——新版本立即成为当前下发给 App 的版本。

### 命令行发布

```bash
./scripts/release.sh app-debug.apk 3 0.3.0 "阶段4/5：直播与后端联调"
# 换服务器/密钥：
SERVER=https://tvbox.mikeyxu.top SECRET=你的密钥 ./scripts/release.sh app-debug.apk 3 0.3.0
# 不传环境变量时，脚本会自动读仓库根目录的 .env（TVBOX_PUBLIC_BASE_URL / TVBOX_UPLOAD_SECRET）
```

### 接口

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/version` | 无 | 当前版本（有发布记录取记录，否则回退 yml） |
| GET | `/downloads/app-latest.apk` | 无 | 当前 APK，支持 Range |
| GET | `/api/admin/releases` | X-Upload-Secret | 版本列表 |
| POST | `/api/admin/upload` | X-Upload-Secret | multipart：file / versionCode / versionName / changelog / force |
| POST | `/api/admin/releases/{code}/activate` | X-Upload-Secret | 软回滚 |
| DELETE | `/api/admin/releases/{code}` | X-Upload-Secret | 删除历史版本（当前版本禁止删） |

### 权限注意

容器默认以 root 运行，`data/releases/` 里的 APK 与 `metadata.json` 会属于 root。
在宿主机上备份/清理时用 `sudo`，或执行一次 `sudo chown -R $(id -u):$(id -g) data` 收权。

### 两条硬规矩

1. **versionCode 必须递增**，且与 App 的 `build.gradle.kts` 里一致；重复的 versionCode 会被接口拒绝。
2. **签名必须一致**：换签名会导致覆盖安装失败，历史 APK 与 keystore 要一起长期保留（`data/releases` 已 gitignore，记得单独备份）。

## 目录约定

```
data/config.json        # 下发的 TVBox 配置（进仓库）
data/app-latest.apk     # 待发布的 APK（已 gitignore，不进仓库）
```

## 技术栈说明

Spring Boot 4 / Spring Framework 7，全 `jakarta.*` 命名空间，Jackson 3 负责 JSON 序列化
（`VersionResponse` 是 record，由 Jackson 3 直接输出）。
`/api/config` 刻意返回原始字符串，避免大配置被二次序列化改动内容。

## 网页版

网页版客户端（React + Vite + hls.js）是独立仓库：https://github.com/Mikey0517/tvbox-web ，
用 docker compose 部署成独立容器（nginx 托管静态站点），公网地址 https://tvbox.mikeyxu.top:8443/m/ 。

edge 反代（~/work/nginx/conf.d/tvbox.conf）里把 /m/ 指到那个容器：

    location = /m { return 302 /m/; }
    location /m/ {
        resolver 127.0.0.11 valid=10s ipv6=off;
        set $web_upstream http://tvbox-web:80;
        proxy_pass $web_upstream;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

更新网页版：在 tvbox-web 仓库构建后 docker compose up -d --build 。
本仓库不再托管 /m/ 静态资源，只为网页版的 /api/* 提供数据与播放代理。
