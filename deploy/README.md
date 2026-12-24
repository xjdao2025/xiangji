# 乡集 v3 发布与导入

基于 20261222 联测候选包（SHA-256 194f8727bc5ae475a1b5507d177a56ed2257f18d1d9f26ae613191dc0b1dc012）。所有命令在 v3 根目录执行。应用运行于 Node 22，使用 Hono 和 Drizzle。v2 的快照表、支付和硬件接口不属于本版。勿使用 v2 的 schema.sql。

## 本地检查

设置 PRIVATE_ZIP 指向仓库外的原始乡集首批三节点_20261222.zip，不用二次整理的 JSON 包。需要 Node、Python 3、bash、openssl 和 PostgreSQL 命令行及本地服务器工具。演练在临时目录创建隔离集群，使用假密钥拦截 OSS 请求，结束自动清理。

```sh
npm ci --ignore-scripts
npm run build
bash deploy/batch.sh "$PRIVATE_ZIP" check
bash deploy/rehearse.sh "$PRIVATE_ZIP"
ginger config -c ginger.yml
```

## 生产前置条件（以下仅在确认发布后执行）

1. 确认 xiangji.xjdao.xyz 解析至 xjdao.xyz 现有入口，Traefik 使用 le-http，动态服务端口由 Nomad 发现。注册 xjdao.xyz 回调 https://xiangji.xjdao.xyz/auth/xjdao/callback，申请 identity profile posts:write。生产站应用归属 jiangplus，仅启用 xjdao。
2. 沿用 Rice 同机 127.0.0.1:5432 的 postgres 登录，不创建账号、不修改密码。核对实例和备份后，仅在 xiangji 库不存在时执行 `psql -X -U postgres -d postgres -f deploy/bootstrap.sql`。已存在则核对表结构和所有者，禁止删库。共享登录具备跨库权限，数据库名校验只防误连。
3. 在 Nomad 变量 `nomad/jobs/xiangji` 设置一次 DATABASE_URL，迁移和 Web 共用。沿用 Rice 的 secret/xjdao 中 postgres_password，按 URI 编码组装 `postgresql://postgres:<密码>@127.0.0.1:5432/xiangji`。由运维在配置时同步，轮换时同步更新，不要把整个 Rice 密钥集合暴露给任务。prestart 运行同镜像的 dist/scripts/migrate.js。Web 专属路径 `nomad/jobs/xiangji/xiangji/web` 放 COOKIE_SECRET、XJDAO_CLIENT_ID、XJDAO_CLIENT_SECRET、AMAP_WEB_KEY 和下列 OSS 凭证。可选键未启用时填写空字符串。
4. 使用独立私有桶 xjdao-xiangji。将实际桶名作为 OSS_BUCKET 写入 web 任务变量。导入进程同步使用 oss-cn-hangzhou、实际桶名、oss-cn-hangzhou.aliyuncs.com 和 xiangji/v3。发布前核对现网桶及地域。配置 OSS_ACCESS_KEY_ID、OSS_ACCESS_KEY_SECRET、可选 OSS_STS_TOKEN 和 OSS_PUBLIC_BASE_URL（HTTPS 域名根，不含对象前缀）。应用仅获准读写 xiangji/v3/*。OSS_PUBLIC_BASE_URL=https://xiangji.xjdao.xyz/media，由应用代理图片，保持桶私有。核对现有图片域名或 CDN 回源配置，用非敏感样图验证写入和公网读取。
5. 配置本机 .env.ginger 中的 YATCH_TOKEN，权限 0600。先验证 docker build 和 nomad job validate（传入 image 变量），确认远端构建机、仓库、目标主机和 Nomad ACL。提交并核对版本后再上传任务文件和发布。

```sh
scp deploy/xiangji.nomad.hcl root@121.41.70.29:/srv/xjdao/deploy/nomad/xiangji.nomad.hcl
ginger deploy -c ginger.yml
ginger status -c ginger.yml
```

检查 /api/health、/api/bootstrap、HTTPS、xjdao 授权回调和图片加载。健康接口不能证明 OSS 写入成功。

## 三节点首批导入

在可访问同机 PG 的受控主机使用相同提交及编译产物，载入 web 的环境变量，额外设置 NODE_ENV=production 和 OSS_PREFIX=xiangji/v3。先备份 xiangji 库并记录 OSS 对象清单。脚本校验压缩包哈希并预检全部目录，默认只读。每次只导入一户并核对，再进行下一户。

```sh
bash deploy/batch.sh "$PRIVATE_ZIP" check
bash deploy/batch.sh "$PRIVATE_ZIP" apply 3mtluovvvsjr5
bash deploy/batch.sh "$PRIVATE_ZIP" apply 3mtluovwwqmr5
bash deploy/batch.sh "$PRIVATE_ZIP" apply 3mtluoweykqr5
```

分别为北京小毛驴市民农园、绿手指份额农园、晶喜庄园。验收 30 节点、3 个激活、3 家商户、9 张图、2 张店铺码、无自动认领。核对 WGS-84 坐标、电话授权、链接及后台备注隔离。同名导入会停止。图片先于 PG 事务上传，失败时先按清单核对孤立对象，仅重试未落库节点。Nomad 自动回退只处理服务版本，数据库及 OSS 需分别恢复。原始资料放在仓库和镜像之外，验收后清理临时副本。


## 首次实际发布

2026-12-25 已发布 v3-1225a。镜像仓库认证失败时，在 amd64 构建机用 Dockerfile 构建，docker save 经 SSH 直传 docker load，核对两端镜像 ID。使用仓库内 deploy/xiangji.local.nomad.hcl（两处 force_pull 均为 false），上传至 /srv/xjdao/deploy/nomad 后执行 nomad job validate。Ginger 流程为 ginger run release-preloaded -c ginger.yml。后续版本先更新流水线中的镜像标签，禁止复用旧标签。注册表登录失败信息可能含凭证，日志不得外发。杭州 OSS 内网端点不可达，现用 HTTPS 公网端点。

首批三户已导入，11 张图片与原始 SHA-256 一致，不要重复导入。真实用户授权回调和发帖需用户自行确认。
