<p align="center">
  <img src="./public/art/xiangji-logo.png" width="96" height="96" alt="乡集标志" />
</p>

<h1 align="center">乡集 (xiangji)</h1>

<p align="center">
  全国 30 个乡建DAO官方节点与在地商户的线上信息展览、风物导览与社区交流应用<br />
  公网目标站点：<code>https://xiangji.xjdao.xyz</code>
</p>

---

## 架构概览

- **后端服务**：Node.js 22 + TypeScript + Hono + Drizzle ORM（PostgreSQL），单镜像无状态 Docker 交付（默认端口 `3000`，支持 `PORT` 环境变量覆盖）。
- **数据库**：PostgreSQL（独立库），生产环境由 Nomad prestart 执行 `drizzle/` 目录下的幂等 SQL 迁移并初始化 30 个官方节点，无需手工建表。
- **对象存储**：商户实拍展示照片与第三方线上店铺二维码直传**阿里云 OSS**（`src/lib/storage.ts`，支持 RAM 密钥、STS 令牌、同地域内网 Endpoint 与自定义公网域名；仅本地开发未配置 OSS 时写入 `./data/uploads` 模拟）。
- **前端**：原生 HTML / CSS / ES Modules + 本地化 Leaflet 1.9.4 高德中文底图（浏览器零打包依赖）。
- **业务边界**：
  - 统一采用「节点 — 商户」线上展览与交流叙事；
  - 不做站内商城与交易结算，支持商户配置外部平台（淘宝 / 微信小程序 / 微店 / 抖音 / 有赞 / 其他）链接外跳或二维码大图识别；
  - 支持乡建 DAO（`xjdao.xyz`）与 Semi（`semi.im`）双 OAuth 2.0 PKCE 登录绑定，以及带《乡集》直达回跳链接的社区广场分享（`POST /v1/posts`）；
  - 客观行为事件表 `action_events` 仅追加记录真实动作，无主观道德标签。

---

## 阿里云服务器 Docker 部署说明（交付清单）

### 1. 构建与运行

生产站使用 [Ginger、Nomad 与三节点导入指南](deploy/README.md)。迁移和服务复用 Rice 现有 PG 账号，连接独立的 xiangji 库。图片存入乡集独立 OSS 桶的 xiangji/v3/ 前缀。健康检查为 GET /api/health。

### 2. 环境变量说明（完整模板见 [`.env.example`](./.env.example)）

| 变量名 | 是否生产必填 | 说明 |
| :--- | :--- | :--- |
| `PORT` / `HOST` | 否 | 默认 `3000` / `0.0.0.0` |
| `PUBLIC_SITE_URL` | **是** | 公网 HTTPS 域名，固定为 `https://xiangji.xjdao.xyz`（用于名片二维码与社区广场回跳链接） |
| `COOKIE_SECRET` | **是** | 32 字节以上随机密钥，用于 AES-256-GCM 加密登录会话 Cookie |
| `DATABASE_URL` | **是** | PostgreSQL 独立库连接串，如 `postgres://user:pass@host:5432/xiangji` |
| `OSS_REGION` | **是** | 阿里云 OSS 地域，如 `oss-cn-hangzhou` |
| `OSS_BUCKET` | **是** | 阿里云 OSS Bucket 名称 |
| `OSS_ACCESS_KEY_ID` | **是** | 具备该前缀上传权限的 RAM AccessKeyId |
| `OSS_ACCESS_KEY_SECRET` | **是** | 对应 RAM AccessKeySecret |
| `OSS_PREFIX` | 否 | 存放目录前缀，生产固定为 `xiangji/v3` |
| `OSS_ENDPOINT` | 否 | 可选同地域 ECS 内网 Endpoint（如 `oss-cn-hangzhou.aliyuncs.com`） |
| `OSS_PUBLIC_BASE_URL` | 否 | 可选自定义公网 HTTPS 域名（不填则默认 `https://<Bucket>.<Region>.aliyuncs.com`） |
| `OSS_STS_TOKEN` | 否 | 若使用临时 STS 凭证时填写 |
| `XJDAO_FRONTEND_ORIGIN` / `XJDAO_API_ORIGIN` | 否 | 默认 `https://xjdao.xyz`（对接测试站；按需切换） |
| `XJDAO_CLIENT_ID` / `XJDAO_CLIENT_SECRET` | **是** | 乡建 DAO OAuth 应用凭证（权限：`identity profile posts:write`） |
| `XJDAO_REDIRECT_URI` | **是** | `https://xiangji.xjdao.xyz/auth/xjdao/callback` |
| `SEMI_CLIENT_ID` / `SEMI_CLIENT_SECRET` | 否 | Semi OAuth 应用凭证（`https://www.semi.im/oauth/apps`） |
| `SEMI_REDIRECT_URI` | 否 | `https://xiangji.xjdao.xyz/auth/semi/callback` |
| `AMAP_WEB_KEY` | 否 | 可选高德 Web 服务 Key（增强乡镇地址搜索定位） |

---

## 本地模拟开发

1. 首次开发时复制环境变量模板。已有 `.env` 时请保留原文件：

```bash
cp -n .env.example .env
```

本机预览时将 `HOST` 设为 `127.0.0.1`，用于检查地图、商户资料和图片。保留 `PUBLIC_SITE_URL=https://xiangji.xjdao.xyz`。服务器使用独立配置，请勿复制本机 `.env`。

真实登录请从部署好且证书有效的 [乡集公网首页](https://xiangji.xjdao.xyz/) 发起。[xjdao 登录指南](https://github.com/xjdao2025/integration/blob/main/xjdao-oauth-login.md)要求使用已登记的完整 HTTPS 回调。核对应用管理页与 `XJDAO_REDIRECT_URI` 均为 `https://xiangji.xjdao.xyz/auth/xjdao/callback`。本机 HTTP 地址会被拒绝，从本机发起登录再返回公网也无法带回本机的登录 Cookie。生产环境仅启用乡建 DAO 登录。

2. 在本机 .env 设置 POSTGRES_PASSWORD 和对应的 DATABASE_URL（连接本机的 xiangji 库），再启动 PostgreSQL：

```bash
docker compose -f docker-compose.dev.yml up -d
```

3. 安装依赖并启动开发服务（未填 OSS 密钥时本地开发模式自动落盘 `./data/uploads`）：

```bash
npm ci
node --env-file=.env "$(command -v npm)" run dev
```

访问 `http://127.0.0.1:3000`（商户入驻直达：`http://127.0.0.1:3000/?mode=onboard`）。

---

## 试点节点商户收集包一键导入

严格匹配试点节点回收的《乡集商户信息收集表.xlsx》+ `商户图片/<商户名称>/` 结构（自动跳过浅绿色 `示例` 行，支持按 `主理人 Semi 账号` / `主理人乡建DAO测试站账号` 首次登录自动认领）：

```bash
# 1. 先预检表格字段、坐标与图片文件映射（不写库、不传 OSS）
npm run import:merchants -- /path/to/解压后的节点收集包 --dry-run

# 2. 确认目标库与图片存储配置后再执行导入
node --env-file=.env --import tsx src/scripts/import-merchants.ts /path/to/解压后的节点收集包
```

生产导入同节点同名时停止，开发模式默认允许更新。导入中断后先核对数据库记录与已上传对象，再决定如何恢复。

容器内执行同样支持：`node dist/scripts/import-merchants.js /path/to/收集包`。

---

## 目录结构

```text
src/
  server.ts                Hono 入口、启动校验、健康检查与静态托管
  db/schema.ts             Drizzle PostgreSQL 5 张核心表定义
  db/index.ts              PG 连接、自动 SQL 迁移与 30 官方节点播种
  lib/storage.ts           阿里云 OSS 签名上传（生产必填；本地开发模拟回退）
  lib/env.ts               环境变量读取与公网域名解析
  lib/crypto.ts            PKCE 与 AES-256-GCM 会话加解密
  lib/session.ts           HttpOnly 会话 Cookie 管理
  routes/auth.ts           乡建DAO + Semi 双 OAuth 登录、绑定与主理人自动认领
  routes/merchants.ts      首屏节点商户聚合、入驻/编辑与图片上传
  routes/share.ts          社区广场发帖（自动携带 xiangji.xjdao.xyz 回跳深链）
  routes/geocode.ts        经纬度/高德微信链接解析与地址检索
  scripts/import-merchants.ts  收集表 + 图片文件夹预检与一键导入 CLI
drizzle/                   标准 PostgreSQL SQL 迁移文件
public/                    原生 ESM 前端（5 个业务模块 + 本地化 Leaflet）
Dockerfile                 阿里云生产无状态容器镜像定义
docker-compose.dev.yml     本地开发模拟 PostgreSQL 配置
```
