import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { isDatabaseConfigured, runMigrationsAndSeed } from "./db/index.js";
import { getEnv } from "./lib/env.js";
import { isOssConfigured, getMedia } from "./lib/storage.js";
import { authRoutes } from "./routes/auth.js";
import { geocodeRoutes } from "./routes/geocode.js";
import { merchantRoutes } from "./routes/merchants.js";
import { shareRoutes } from "./routes/share.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "..", "public");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

export const app = new Hono();

app.get("/api/health", (c) =>
  c.json({
    ok: true,
    dbConfigured: isDatabaseConfigured(),
    storage: isOssConfigured() ? "oss" : "local-dev",
  })
);

app.get("/media/*",async c=>{
  const key=c.req.path.slice("/media/".length);
  if (!isOssConfigured() || !/^xiangji\/v3\/(uploads|merchants\/[a-z0-9]+(?:\/qr)?)\/\d+-[a-f0-9-]{36}\.(jpe?g|png|webp)$/i.test(key)) return c.notFound();
  const response=await getMedia(key);
  if (!response.ok) {
    await response.body?.cancel();
    return response.status===404 ? c.notFound() : c.text("图片暂不可用",502);
  }
  return new Response(response.body,{headers:{
    "Content-Type":MIME_TYPES[extname(key).toLowerCase()],
    "X-Content-Type-Options":"nosniff",
    "Cache-Control":"public, max-age=31536000, immutable"
  }});
});
app.route("/", authRoutes);
app.route("/", merchantRoutes);
app.route("/", shareRoutes);
app.route("/", geocodeRoutes);

// 仅限本地开发未配 OSS 时的模拟上传图片读取；生产环境所有图片直出阿里云 OSS 公网域名
app.get("/uploads/:filename", async (c) => {
  const env = getEnv();
  if (env.nodeEnv === "production" || isOssConfigured()) {
    return c.notFound();
  }
  const rawName = c.req.param("filename");
  if (!/^[A-Za-z0-9._-]+$/.test(rawName) || rawName.includes("..")) {
    return c.notFound();
  }
  const filePath = join(env.localUploadDir, rawName);
  try {
    const buf = await readFile(filePath);
    const mime = MIME_TYPES[extname(rawName).toLowerCase()] || "application/octet-stream";
    return c.body(new Uint8Array(buf), 200, {
      "Content-Type": mime,
      "Cache-Control": "public, max-age=31536000, immutable",
    });
  } catch {
    return c.notFound();
  }
});

// 托管 public/ 静态资源与 SPA 首页回退
app.get("*", async (c) => {
  const pathname = new URL(c.req.url).pathname;
  if (pathname.startsWith("/api/") || pathname.startsWith("/auth/")) {
    return c.json({ error: "Not Found" }, 404);
  }
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const safeRel = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = join(publicDir, safeRel);

  try {
    const buf = await readFile(fullPath);
    const ext = extname(fullPath).toLowerCase();
    return c.body(new Uint8Array(buf), 200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
    });
  } catch {
    const indexBuf = await readFile(join(publicDir, "index.html"));
    return c.body(new Uint8Array(indexBuf), 200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    });
  }
});

async function startServer(): Promise<void> {
  const env = getEnv();
  if (env.nodeEnv === "production" && (!isDatabaseConfigured() || !isOssConfigured() || env.cookieSecret.length < 32 || !env.publicSiteUrl.startsWith("https://"))) {
    throw Error("生产环境需要 PG、OSS、独立会话密钥和 HTTPS 站点");
  }
  if (isDatabaseConfigured()) {
    await runMigrationsAndSeed();
    console.log("PostgreSQL 迁移与 30 个官方节点初始化已就绪");
  }
  serve(
    {
      fetch: app.fetch,
      hostname: env.host,
      port: env.port,
    },
    (info) => {
      console.log(
        `《乡集》服务已启动: http://${info.address}:${info.port} (storage=${isOssConfigured() ? "oss" : "local-dev"})`
      );
    }
  );
}

if (process.env.XIANGJI_NO_LISTEN !== "1") {
  startServer().catch((err) => {
    console.error("《乡集》服务启动失败:", err);
    process.exit(1);
  });
}
