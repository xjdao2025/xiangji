import {
  boolean,
  doublePrecision,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { SafeBox } from "../data/official-nodes.js";

// 严格对齐《乡集商户信息收集表.xlsx》「商户信息 → 类别」6 项下拉标准
export const MERCHANT_CATEGORIES = [
  "农产",
  "手作",
  "餐饮",
  "民宿",
  "空间",
  "其他",
] as const;
export type MerchantCategory = (typeof MERCHANT_CATEGORIES)[number];

// 严格对齐《乡集商户信息收集表.xlsx》「线上店铺 → 平台」6 项下拉标准
export const SHOP_PLATFORMS = [
  "淘宝",
  "微信小程序",
  "微店",
  "抖音",
  "有赞",
  "其他",
] as const;
export type ShopPlatform = (typeof SHOP_PLATFORMS)[number];

export interface ExternalShopLink {
  platform: ShopPlatform;
  url?: string;
  qrImageUrl?: string;
  note?: string;
}

// 1. 内部统一用户表
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  role: text("role").notNull().default("member"), // member | admin
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 2. 外部数字身份映射表（支持同一用户同时绑定乡建DAO与 Semi 身份）
export const userIdentities = pgTable(
  "user_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // xjdao | semi
    issuer: text("issuer").notNull(),
    providerUid: text("provider_uid").notNull(),
    handle: text("handle"),
    profileJson: jsonb("profile_json").$type<Record<string, unknown>>().notNull().default({}),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_identities_provider_issuer_uid_idx").on(
      table.provider,
      table.issuer,
      table.providerUid
    ),
    index("user_identities_user_id_idx").on(table.userId),
  ]
);

// 3. 30 个乡建DAO官方节点表（含「节点信息」表对接人留档字段，仅后台保存不公开）
export const nodes = pgTable("nodes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
  clusterId: text("cluster_id"),
  clusterName: text("cluster_name"),
  province: text("province").notNull(),
  city: text("city").notNull(),
  description: text("description").notNull(),
  logoUrl: text("logo_url"),
  latWgs84: doublePrecision("lat_wgs84").notNull(),
  lngWgs84: doublePrecision("lng_wgs84").notNull(),
  safeBoxJson: jsonb("safe_box_json").$type<SafeBox | null>(),
  contactName: text("contact_name"),
  contactPhone: text("contact_phone"),
  status: text("status").notNull().default("upcoming"), // active | upcoming
});

// 4. 真实在地商户表（1:1 完整对齐《乡集商户信息收集表.xlsx》「商户信息」16 列 + 「线上店铺」6 列）
export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(), // 商户名称 *（同节点内不得重名）
    category: text("category").notNull(), // 类别 *（农产 | 手作 | 餐饮 | 民宿 | 空间 | 其他）
    address: text("address").notNull(), // 详细地址 *
    locationRaw: text("location_raw").notNull().default(""), // 位置定位 *（原始分享链接或经纬度文本留档）
    story: text("story").notNull(), // 简介 *
    ownerName: text("owner_name").notNull(), // 主理人称呼 *
    phone: text("phone").notNull(), // 联系电话 *
    phonePublic: boolean("phone_public").notNull().default(false), // 电话是否公开 *
    photosJson: jsonb("photos_json").$type<string[]>().notNull().default([]), // 照片文件名 *（转换后的 1–3 张图片 URL，第 1 张为封面）
    publicConsent: boolean("public_consent").notNull().default(true), // 已告知公开展示并获同意 *
    featuredItems: text("featured_items"), // 在售风物 / 服务（选填，仅文字展示）
    openHours: text("open_hours"), // 营业时间（选填）
    ownerSemiHandle: text("owner_semi_handle"), // 主理人 Semi 账号（选填，批量导入后主理人首次登录自动认领绑定）
    ownerXjdaoHandle: text("owner_xjdao_handle"), // 主理人乡建DAO测试站账号（选填，首次登录自动认领绑定）
    remark: text("remark"), // 备注（选填，仅后台留档不公开）
    shopsJson: jsonb("shops_json").$type<ExternalShopLink[]>().notNull().default([]), // 线上店铺（平台 * + 店铺链接 / 二维码图片 + 备注）
    latWgs84: doublePrecision("lat_wgs84").notNull(),
    lngWgs84: doublePrecision("lng_wgs84").notNull(),
    status: text("status").notNull().default("active"), // active | hidden
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("merchants_node_id_name_idx").on(table.nodeId, table.name),
    index("merchants_node_id_idx").on(table.nodeId),
    index("merchants_owner_user_id_idx").on(table.ownerUserId),
  ]
);

// 5. 无主观道德倾向、只追加的客观行为事件表
export const actionEvents = pgTable(
  "action_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    subjectType: text("subject_type").notNull(), // user | merchant | node
    subjectId: text("subject_id").notNull(),
    action: text("action").notNull(), // user_registered | identity_linked | merchant_claimed | merchant_created | merchant_updated | post_shared
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("action_events_actor_idx").on(table.actorUserId),
    index("action_events_subject_idx").on(table.subjectType, table.subjectId),
  ]
);
