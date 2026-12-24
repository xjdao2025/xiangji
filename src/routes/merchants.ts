import { and, desc, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { OFFICIAL_NODES } from "../data/official-nodes.js";
import {
  appendActionEvent,
  ensureOfficialNodesSeeded,
  getDb,
  isDatabaseConfigured,
} from "../db/index.js";
import {
  MERCHANT_CATEGORIES,
  SHOP_PLATFORMS,
  merchants,
  nodes,
  type ExternalShopLink,
  type MerchantCategory,
  type ShopPlatform,
} from "../db/schema.js";
import { resolvePublicSiteUrl } from "../lib/env.js";
import { readSession } from "../lib/session.js";
import { uploadImageToStorage } from "../lib/storage.js";

const ALLOWED_CATEGORIES = new Set<string>(MERCHANT_CATEGORIES);
const ALLOWED_PLATFORMS = new Set<string>(SHOP_PLATFORMS);

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const merchantRoutes = new Hono();

function sanitizeShops(raw: unknown): ExternalShopLink[] {
  if (!Array.isArray(raw)) return [];
  const out: ExternalShopLink[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawPlatform = String(obj.platform || "").trim();
    const url = String(obj.url || "").trim().slice(0, 500);
    const qrImageUrl = String(obj.qrImageUrl || "").trim().slice(0, 500);
    const note = String(obj.note || "").trim().slice(0, 80);

    // 整行全空时忽略；若填了部分但既无链接又无二维码则明确报错（对齐收集表“店铺链接和二维码至少填一个”）
    if (!rawPlatform && !url && !qrImageUrl && !note) continue;
    if (!ALLOWED_PLATFORMS.has(rawPlatform)) {
      throw new Error(`请选择有效的线上店铺平台（淘宝 / 微信小程序 / 微店 / 抖音 / 有赞 / 其他）`);
    }
    if (!url && !qrImageUrl) {
      throw new Error(`「${rawPlatform}」的店铺链接和二维码图片至少需提供一项`);
    }
    if (url && !/^https?:\/\//i.test(url)) {
      throw new Error(`「${rawPlatform}」店铺链接须以 http:// 或 https:// 开头`);
    }
    if (qrImageUrl && !qrImageUrl.startsWith("/uploads/") && !/^https:\/\//i.test(qrImageUrl)) {
      throw new Error(`「${rawPlatform}」二维码图片地址无效`);
    }

    out.push({
      platform: rawPlatform as ShopPlatform,
      url: url || undefined,
      qrImageUrl: qrImageUrl || undefined,
      note: note || undefined,
    });
  }
  return out;
}

function sanitizePhotos(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => String(v || "").trim())
    .filter((u) => u.startsWith("/uploads/") || u.startsWith("/art/") || /^https:\/\//i.test(u))
    .slice(0, 3);
}

// 1. 首屏初始化数据：30 官方节点 + 已获公开展示授权的真实上架商户（严格过滤未公开电话与内部留档字段）
merchantRoutes.get("/api/bootstrap", async (c) => {
  c.header("Cache-Control", "no-store");
  const publicSiteUrl = resolvePublicSiteUrl(
    c.req.header("x-forwarded-host") || c.req.header("host"),
    c.req.header("x-forwarded-proto")
  );

  if (!isDatabaseConfigured()) {
    return c.json({
      dbConfigured: false,
      publicSiteUrl,
      nodes: OFFICIAL_NODES.map((n) => ({
        id: n.id,
        name: n.name,
        shortName: n.shortName,
        clusterId: n.clusterId,
        clusterName: n.clusterName,
        province: n.province,
        city: n.city,
        description: n.description,
        logoUrl: n.logoUrl,
        lat: n.lat,
        lng: n.lng,
        safeBox: n.safeBox ?? null,
        status: "upcoming",
        merchantCount: 0,
      })),
      merchants: [],
    });
  }

  await ensureOfficialNodesSeeded();
  const db = getDb();

  const [dbNodes, dbMerchants] = await Promise.all([
    db.select().from(nodes),
    db
      .select()
      .from(merchants)
      .where(and(eq(merchants.status, "active"), eq(merchants.publicConsent, true)))
      .orderBy(desc(merchants.updatedAt)),
  ]);

  const nodeMap = new Map(dbNodes.map((n) => [n.id, n]));
  const countByNode = new Map<string, number>();
  for (const m of dbMerchants) {
    countByNode.set(m.nodeId, (countByNode.get(m.nodeId) || 0) + 1);
  }

  const formattedNodes = OFFICIAL_NODES.map((seed) => {
    const row = nodeMap.get(seed.id);
    const merchantCount = countByNode.get(seed.id) || 0;
    const status = merchantCount > 0 || row?.status === "active" ? "active" : "upcoming";
    return {
      id: seed.id,
      name: row?.name || seed.name,
      shortName: row?.shortName || seed.shortName,
      clusterId: row?.clusterId ?? seed.clusterId,
      clusterName: row?.clusterName ?? seed.clusterName,
      province: row?.province || seed.province,
      city: row?.city || seed.city,
      description: row?.description || seed.description,
      logoUrl: row?.logoUrl || seed.logoUrl,
      lat: row?.latWgs84 ?? seed.lat,
      lng: row?.lngWgs84 ?? seed.lng,
      safeBox: row?.safeBoxJson ?? seed.safeBox ?? null,
      status,
      merchantCount,
    };
  });

  const nodeById = new Map(formattedNodes.map((n) => [n.id, n]));
  const publicMerchants = dbMerchants.map((m) => {
    const parentNode = nodeById.get(m.nodeId);
    const photos = Array.isArray(m.photosJson) ? m.photosJson : [];
    return {
      id: m.id,
      nodeId: m.nodeId,
      nodeName: parentNode?.name || "",
      nodeShort: parentNode?.shortName || parentNode?.name || "",
      province: parentNode?.province || "",
      city: parentNode?.city || "",
      name: m.name,
      category: m.category,
      ownerName: m.ownerName,
      story: m.story,
      featuredItems: m.featuredItems || "",
      openHours: m.openHours || "",
      address: m.address,
      phone: m.phonePublic ? m.phone : "",
      phonePublic: m.phonePublic,
      coverPhoto: photos[0] || "",
      photos,
      shops: Array.isArray(m.shopsJson) ? m.shopsJson : [],
      lat: m.latWgs84,
      lng: m.lngWgs84,
      updatedAt: m.updatedAt.toISOString(),
    };
  });

  return c.json({
    dbConfigured: true,
    publicSiteUrl,
    nodes: formattedNodes,
    merchants: publicMerchants,
  });
});

// 2. 主理人读取本人名下商户完整编辑资料（含未公开联系电话、定位原文及备注）
merchantRoutes.get("/api/merchants/mine", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!isDatabaseConfigured()) {
    return c.json({ error: "DATABASE_URL 未配置" }, 503);
  }
  const sess = readSession(c);
  if (!sess?.userId) {
    return c.json({ error: "请先登录数字身份" }, 401);
  }
  const db = getDb();
  const owned = await db.query.merchants.findFirst({
    where: eq(merchants.ownerUserId, sess.userId),
  });
  if (!owned) {
    return c.json({ merchant: null });
  }
  return c.json({
    merchant: {
      id: owned.id,
      nodeId: owned.nodeId,
      name: owned.name,
      category: owned.category,
      ownerName: owned.ownerName,
      story: owned.story,
      featuredItems: owned.featuredItems || "",
      openHours: owned.openHours || "",
      address: owned.address,
      locationRaw: owned.locationRaw || "",
      phone: owned.phone,
      phonePublic: owned.phonePublic,
      publicConsent: owned.publicConsent,
      remark: owned.remark || "",
      photos: Array.isArray(owned.photosJson) ? owned.photosJson : [],
      shops: Array.isArray(owned.shopsJson) ? owned.shopsJson : [],
      lat: owned.latWgs84,
      lng: owned.lngWgs84,
    },
  });
});

// 3. 上传商户展示照片或第三方店铺二维码（生产直传阿里云 OSS，本地开发未配 OSS 时存本地模拟目录）
merchantRoutes.post("/api/uploads", async (c) => {
  if (!isDatabaseConfigured()) {
    return c.json({ error: "DATABASE_URL 未配置，暂不可上传商户资料" }, 503);
  }
  const sess = readSession(c);
  if (!sess?.userId) {
    return c.json({ error: "请先登录后再上传图片" }, 401);
  }

  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) {
    return c.json({ error: "未收到有效的图片文件" }, 400);
  }
  const ext = MIME_TO_EXT[file.type];
  if (!ext) {
    return c.json({ error: "仅支持 JPG、PNG 或 WebP 格式图片" }, 415);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: "单张图片大小不能超过 5MB" }, 413);
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const url = await uploadImageToStorage({
      buffer,
      contentType: file.type,
      ext,
      folder: "uploads",
    });
    return c.json({ ok: true, url });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "图片上传失败" },
      502
    );
  }
});

interface MerchantPayload {
  nodeId: string;
  name: string;
  category: MerchantCategory;
  ownerName: string;
  story: string;
  featuredItems: string;
  openHours: string;
  address: string;
  locationRaw: string;
  phone: string;
  phonePublic: boolean;
  publicConsent: boolean;
  remark: string;
  photos: string[];
  shops: ExternalShopLink[];
  lat: number;
  lng: number;
}

function parseMerchantInput(raw: Record<string, unknown>): MerchantPayload {
  const nodeId = String(raw.nodeId || "").trim();
  const targetNode = OFFICIAL_NODES.find((n) => n.id === nodeId);
  if (!targetNode) {
    throw new Error("请选择有效的乡建DAO官方节点");
  }

  const name = String(raw.name || "").trim().slice(0, 48);
  if (!name) throw new Error("请填写商户名称");

  const rawCat = String(raw.category || "").trim();
  if (!ALLOWED_CATEGORIES.has(rawCat)) {
    throw new Error("请选择有效的商户类别（农产 / 手作 / 餐饮 / 民宿 / 空间 / 其他）");
  }
  const category = rawCat as MerchantCategory;

  const ownerName = String(raw.ownerName || "").trim().slice(0, 24);
  if (!ownerName) throw new Error("请填写主理人称呼");

  const phone = String(raw.phone || "").trim().slice(0, 28);
  if (!phone) throw new Error("请填写联系电话（可选择不公开展示）");

  const address = String(raw.address || "").trim().slice(0, 140);
  if (!address) throw new Error("请填写详细地址");

  const story = String(raw.story || "").trim().slice(0, 600);
  if (!story) throw new Error("请填写商户简介");

  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error("请通过搜索定位或填写经纬度获取有效的地图坐标");
  }

  const photos = sanitizePhotos(raw.photos);
  if (!photos.length) {
    throw new Error("请至少上传 1 张实拍照片（最多 3 张，第 1 张为封面）");
  }

  const publicConsent = raw.publicConsent === true;
  if (!publicConsent) {
    throw new Error("请先勾选同意将商户信息与照片在《乡集》公开展示");
  }

  const phonePublic = raw.phonePublic === true;
  const locationRaw = String(raw.locationRaw || `${lat.toFixed(6)}, ${lng.toFixed(6)}`).trim().slice(0, 300);
  const featuredItems = String(raw.featuredItems || "").trim().slice(0, 120);
  const openHours = String(raw.openHours || "").trim().slice(0, 80);
  const remark = String(raw.remark || "").trim().slice(0, 200);
  const shops = sanitizeShops(raw.shops);

  return {
    nodeId,
    name,
    category,
    ownerName,
    story,
    featuredItems,
    openHours,
    address,
    locationRaw,
    phone,
    phonePublic,
    publicConsent,
    remark,
    photos,
    shops,
    lat,
    lng,
  };
}

// 4. 新增或更新本人名下商户（校验同节点内商户名称不重名）
merchantRoutes.post("/api/merchants", async (c) => {
  if (!isDatabaseConfigured()) {
    return c.json({ error: "DATABASE_URL 未配置，待接入 PostgreSQL 后启用入驻" }, 503);
  }
  const sess = readSession(c);
  if (!sess?.userId) {
    return c.json({ error: "请先登录 Semi 或乡建DAO账号后再入驻" }, 401);
  }

  let input: MerchantPayload;
  try {
    const raw = (await c.req.json()) as Record<string, unknown>;
    input = parseMerchantInput(raw);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "提交参数有误" }, 400);
  }

  await ensureOfficialNodesSeeded();
  const db = getDb();

  try {
    const saved = await db.transaction(async (tx) => {
      const existing = await tx.query.merchants.findFirst({
        where: eq(merchants.ownerUserId, sess.userId),
      });

      const duplicate = await tx.query.merchants.findFirst({
        where: existing
          ? and(
              eq(merchants.nodeId, input.nodeId),
              eq(merchants.name, input.name),
              ne(merchants.id, existing.id)
            )
          : and(eq(merchants.nodeId, input.nodeId), eq(merchants.name, input.name)),
      });
      if (duplicate) {
        throw new Error(`该节点下已存在同名商户「${input.name}」，请区分名称后再提交`);
      }

      if (existing) {
        const [updated] = await tx
          .update(merchants)
          .set({
            nodeId: input.nodeId,
            name: input.name,
            category: input.category,
            ownerName: input.ownerName,
            story: input.story,
            featuredItems: input.featuredItems || null,
            openHours: input.openHours || null,
            address: input.address,
            locationRaw: input.locationRaw,
            phone: input.phone,
            phonePublic: input.phonePublic,
            publicConsent: input.publicConsent,
            remark: input.remark || null,
            photosJson: input.photos,
            shopsJson: input.shops,
            latWgs84: input.lat,
            lngWgs84: input.lng,
            updatedAt: new Date(),
          })
          .where(eq(merchants.id, existing.id))
          .returning();

        await tx
          .update(nodes)
          .set({ status: "active" })
          .where(eq(nodes.id, input.nodeId));

        await appendActionEvent(tx, {
          actorUserId: sess.userId,
          subjectType: "merchant",
          subjectId: updated.id,
          action: "merchant_updated",
          payload: { nodeId: input.nodeId, name: input.name },
        });
        return updated;
      }

      const [created] = await tx
        .insert(merchants)
        .values({
          nodeId: input.nodeId,
          ownerUserId: sess.userId,
          name: input.name,
          category: input.category,
          ownerName: input.ownerName,
          story: input.story,
          featuredItems: input.featuredItems || null,
          openHours: input.openHours || null,
          address: input.address,
          locationRaw: input.locationRaw,
          phone: input.phone,
          phonePublic: input.phonePublic,
          publicConsent: input.publicConsent,
          remark: input.remark || null,
          photosJson: input.photos,
          shopsJson: input.shops,
          latWgs84: input.lat,
          lngWgs84: input.lng,
          status: "active",
        })
        .returning();

      await tx
        .update(nodes)
        .set({ status: "active" })
        .where(eq(nodes.id, input.nodeId));

      await appendActionEvent(tx, {
        actorUserId: sess.userId,
        subjectType: "merchant",
        subjectId: created.id,
        action: "merchant_created",
        payload: { nodeId: input.nodeId, name: input.name },
      });

      return created;
    });

    return c.json({ ok: true, merchantId: saved.id });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "保存失败" }, 400);
  }
});
