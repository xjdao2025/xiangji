import { access, readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import readXlsxFile from "read-excel-file/node";
import { and, eq } from "drizzle-orm";
import { OFFICIAL_NODES, type OfficialNodeSeed } from "../data/official-nodes.js";
import {
  appendActionEvent,
  closeDb,
  getDb,
  isDatabaseConfigured,
  runMigrationsAndSeed,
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
import { uploadImageToStorage } from "../lib/storage.js";

const ALLOWED_CATEGORIES = new Set<string>(MERCHANT_CATEGORIES);
const ALLOWED_PLATFORMS = new Set<string>(SHOP_PLATFORMS);

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

interface ParsedShopRow {
  rowNumber: number;
  merchantName: string;
  platform: ShopPlatform;
  url: string;
  qrFilename: string;
  qrFilePath: string;
  note: string;
}

interface ParsedMerchantRow {
  rowNumber: number;
  name: string;
  category: MerchantCategory;
  address: string;
  locationRaw: string;
  lat: number | null;
  lng: number | null;
  coordSource: string;
  story: string;
  ownerName: string;
  phone: string;
  phonePublic: boolean;
  photoFilenames: string[];
  photoFilePaths: string[];
  publicConsent: boolean;
  featuredItems: string;
  openHours: string;
  ownerSemiHandle: string;
  ownerXjdaoHandle: string;
  remark: string;
  shops: ParsedShopRow[];
}

function cellToString(val: unknown): string {
  if (val == null) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val).trim();
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (typeof obj.hyperlink === "string") {
      return (typeof obj.text === "string" && obj.text.startsWith("http")
        ? obj.text
        : obj.hyperlink
      ).trim();
    }
    if (typeof obj.text === "string") return obj.text.trim();
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === "object" ? String((part as { text?: unknown }).text || "") : ""))
        .join("")
        .trim();
    }
    if (obj.result != null) return cellToString(obj.result);
  }
  return String(val).trim();
}

function parseYesNo(raw: string): boolean | null {
  const s = raw.trim().toLowerCase();
  if (s === "是" || s === "yes" || s === "true" || s === "1") return true;
  if (s === "否" || s === "no" || s === "false" || s === "0") return false;
  return null;
}

function gcj02ToWgs84(lng: number, lat: number): { lng: number; lat: number } {
  const PI = Math.PI;
  const a = 6378245.0;
  const ee = 0.006693421622965943;
  const transformLat = (x: number, y: number) => {
    let ret =
      -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x: number, y: number) => {
    let ret =
      300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
    return ret;
  };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * PI);
  return { lng: +(lng - dLng).toFixed(6), lat: +(lat - dLat).toFixed(6) };
}

function extractCoordinateFromText(
  raw: string
): { lat: number; lng: number; source: string } | null {
  const s = raw.trim();
  const amapParam = s.match(
    /(?:position|location|lnglat|dest)=([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i
  );
  if (amapParam) {
    const lng = Number(amapParam[1]);
    const lat = Number(amapParam[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      const wgs = gcj02ToWgs84(lng, lat);
      return { ...wgs, source: "amap-url" };
    }
  }
  const qqParam = s.match(
    /(?:coord:|center=|q=)([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i
  );
  if (qqParam) {
    const lat = Number(qqParam[1]);
    const lng = Number(qqParam[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      const wgs = gcj02ToWgs84(lng, lat);
      return { ...wgs, source: "wechat-url" };
    }
  }
  const pair = s.match(/([+-]?\d{1,3}\.\d{3,})\s*[,，\s]\s*([+-]?\d{1,3}\.\d{3,})/);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    if (a >= 15 && a <= 55 && b >= 70 && b <= 138) {
      return { lat: +a.toFixed(6), lng: +b.toFixed(6), source: "direct-lat-lng" };
    }
    if (b >= 15 && b <= 55 && a >= 70 && a <= 138) {
      return { lat: +b.toFixed(6), lng: +a.toFixed(6), source: "direct-lng-lat" };
    }
  }
  return null;
}

async function resolveLocationCoordinate(
  locationRaw: string,
  dryRun: boolean
): Promise<{ lat: number; lng: number; source: string } | null> {
  const direct = extractCoordinateFromText(locationRaw);
  if (direct) return direct;

  // 若为高德/微信分享短链（如 https://surl.amap.com/...），在真实导入时尝试跟随一次重定向提取坐标
  const urlMatch = locationRaw.match(/https?:\/\/[^\s)）]+/i);
  if (urlMatch && !dryRun && !urlMatch[0].includes("xxxxxx")) {
    try {
      let currentUrl = urlMatch[0];
      for (let hop = 0; hop < 3; hop++) {
        const resp = await fetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(6000),
        });
        const loc = resp.headers.get("location");
        if (!loc) break;
        const parsed = extractCoordinateFromText(loc);
        if (parsed) return { ...parsed, source: `redirect:${parsed.source}` };
        currentUrl = new URL(loc, currentUrl).href;
      }
    } catch {
      // 网络失败时继续交由上方报错提醒
    }
  }

  return null;
}

function matchOfficialNode(input: string): OfficialNodeSeed | null {
  const q = input.trim().toLowerCase();
  if (!q) return null;
  return (
    OFFICIAL_NODES.find((n) => n.id.toLowerCase() === q) ||
    OFFICIAL_NODES.find((n) => n.name.toLowerCase() === q) ||
    OFFICIAL_NODES.find((n) => n.shortName.toLowerCase() === q) ||
    OFFICIAL_NODES.find(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        q.includes(n.shortName.toLowerCase()) ||
        `${n.province}${n.city}`.toLowerCase().includes(q)
    ) ||
    null
  );
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

function parseArgs(argv: string[]) {
  let targetPath = "";
  let nodeOverride = "";
  let dryRun = false;
  let includeSample = false;

  for (const arg of argv) {
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--include-sample") includeSample = true;
    else if (arg.startsWith("--node=")) nodeOverride = arg.slice("--node=".length).trim();
    else if (!arg.startsWith("--") && !targetPath) targetPath = arg;
  }

  return { targetPath, nodeOverride, dryRun, includeSample };
}

async function resolveInputPaths(rawPath: string): Promise<{ xlsxPath: string; mediaRoot: string }> {
  const abs = resolve(rawPath);
  const st = await stat(abs);
  if (st.isDirectory()) {
    const xlsxPath = join(abs, "乡集商户信息收集表.xlsx");
    if (!(await fileExists(xlsxPath))) {
      throw new Error(`目录内未找到《乡集商户信息收集表.xlsx》: ${abs}`);
    }
    return { xlsxPath, mediaRoot: join(abs, "商户图片") };
  }
  return { xlsxPath: abs, mediaRoot: join(dirname(abs), "商户图片") };
}

async function main() {
  const { targetPath, nodeOverride, dryRun, includeSample } = parseArgs(process.argv.slice(2));
  if (!targetPath) {
    console.error(
      "用法: npm run import:merchants -- <收集包目录或xlsx路径> [--node=<节点ID或名称>] [--dry-run]"
    );
    process.exit(1);
  }

  if (includeSample && !dryRun) {
    throw new Error("安全限制：--include-sample 仅允许与 --dry-run 联用，禁止将示例行导入正式数据库");
  }

  const { xlsxPath, mediaRoot } = await resolveInputPaths(targetPath);
  const allSheets = await readXlsxFile(xlsxPath);
  const sheetByName = new Map(allSheets.map((s) => [s.sheet, s.data]));

  const nodeRows = sheetByName.get("节点信息") || [];
  const merchantRows = sheetByName.get("商户信息");
  const shopRows = sheetByName.get("线上店铺") || [];

  if (!merchantRows) {
    throw new Error("Excel 中缺少「商户信息」工作表");
  }

  // 1. 解析「节点信息」
  const nodeMeta: Record<string, string> = {};
  for (let i = 1; i < nodeRows.length; i++) {
    const row = nodeRows[i];
    const key = cellToString(row?.[0]).replace(/\s*\*\s*$/, "");
    const val = cellToString(row?.[1]);
    if (key) nodeMeta[key] = val;
  }

  const targetNodeInput = nodeOverride || nodeMeta["试点节点名称"] || "";
  const matchedNode = matchOfficialNode(targetNodeInput);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!matchedNode) {
    errors.push(
      `无法匹配所属官方节点（表格「试点节点名称」="${targetNodeInput}"），请补全表格或通过 --node=<节点ID/名称> 指定`
    );
  }

  // 2. 先解析「线上店铺」并按商户名称分组
  const shopsByMerchant = new Map<string, ParsedShopRow[]>();
  for (let i = 2; i < shopRows.length; i++) {
    const row = shopRows[i];
    const rowNumber = i + 1;
    const seq = cellToString(row?.[0]);
    const merchantName = cellToString(row?.[1]);
    const rawPlatform = cellToString(row?.[2]);
    const url = cellToString(row?.[3]);
    const qrFilename = cellToString(row?.[4]);
    const note = cellToString(row?.[5]);

    if (!seq && !merchantName && !rawPlatform && !url && !qrFilename) continue;
    if (seq === "示例" && !includeSample) continue;
    if (!merchantName) {
      errors.push(`「线上店铺」第 ${rowNumber} 行缺少商户名称`);
      continue;
    }
    if (!ALLOWED_PLATFORMS.has(rawPlatform)) {
      errors.push(
        `「线上店铺」第 ${rowNumber} 行（${merchantName}）平台「${rawPlatform}」不在标准 6 项内`
      );
      continue;
    }
    if (!url && !qrFilename) {
      errors.push(`「线上店铺」第 ${rowNumber} 行（${merchantName} · ${rawPlatform}）链接与二维码至少需填一项`);
      continue;
    }
    if (url && !/^https?:\/\//i.test(url)) {
      errors.push(`「线上店铺」第 ${rowNumber} 行（${merchantName} · ${rawPlatform}）链接格式无效: ${url}`);
      continue;
    }

    const qrFilePath = qrFilename ? join(mediaRoot, merchantName, qrFilename) : "";
    const list = shopsByMerchant.get(merchantName) || [];
    list.push({
      rowNumber,
      merchantName,
      platform: rawPlatform as ShopPlatform,
      url,
      qrFilename,
      qrFilePath,
      note,
    });
    shopsByMerchant.set(merchantName, list);
  }

  // 3. 解析「商户信息」
  const parsedMerchants: ParsedMerchantRow[] = [];
  const seenNames = new Set<string>();

  for (let i = 2; i < merchantRows.length; i++) {
    const row = merchantRows[i];
    const rowNumber = i + 1;
    const seq = cellToString(row?.[0]);
    const name = cellToString(row?.[1]);
    const rawCat = cellToString(row?.[2]);
    const address = cellToString(row?.[3]);
    const locationRaw = cellToString(row?.[4]);
    const story = cellToString(row?.[5]);
    const ownerName = cellToString(row?.[6]);
    const phone = cellToString(row?.[7]);
    const phonePublicRaw = cellToString(row?.[8]);
    const photosRaw = cellToString(row?.[9]);
    const consentRaw = cellToString(row?.[10]);
    const featuredItems = cellToString(row?.[11]);
    const openHours = cellToString(row?.[12]);
    const ownerSemiHandle = cellToString(row?.[13]);
    const ownerXjdaoHandle = cellToString(row?.[14]);
    const remark = cellToString(row?.[15]);

    if (!seq && !name && !address && !story) continue;
    if (seq === "示例" && !includeSample) {
      warnings.push(`已按规范自动跳过第 ${rowNumber} 行示例商户「${name}」`);
      continue;
    }

    if (!name) {
      errors.push(`「商户信息」第 ${rowNumber} 行缺少商户名称`);
      continue;
    }
    if (seenNames.has(name)) {
      errors.push(`「商户信息」第 ${rowNumber} 行存在同批次重名商户「${name}」`);
      continue;
    }
    seenNames.add(name);

    if (!ALLOWED_CATEGORIES.has(rawCat)) {
      errors.push(`「商户信息」第 ${rowNumber} 行（${name}）类别「${rawCat}」不在标准 6 项内`);
    }
    if (!address) errors.push(`「商户信息」第 ${rowNumber} 行（${name}）缺少详细地址`);
    if (!locationRaw) errors.push(`「商户信息」第 ${rowNumber} 行（${name}）缺少位置定位`);
    if (!story) errors.push(`「商户信息」第 ${rowNumber} 行（${name}）缺少简介`);
    if (!ownerName) errors.push(`「商户信息」第 ${rowNumber} 行（${name}）缺少主理人称呼`);
    if (!phone) errors.push(`「商户信息」第 ${rowNumber} 行（${name}）缺少联系电话`);

    const phonePublic = parseYesNo(phonePublicRaw);
    if (phonePublic === null) {
      errors.push(`「商户信息」第 ${rowNumber} 行（${name}）电话是否公开须填「是」或「否」`);
    }

    const publicConsent = parseYesNo(consentRaw);
    if (publicConsent === null) {
      errors.push(`「商户信息」第 ${rowNumber} 行（${name}）已告知公开展示并获同意须填「是」或「否」`);
    } else if (!publicConsent) {
      warnings.push(`「商户信息」第 ${rowNumber} 行（${name}）未同意公开展示，导入后不会在前台地图公开显示`);
    }

    const photoFilenames = photosRaw
      .split(/[、,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (photoFilenames.length < 1 || photoFilenames.length > 3) {
      errors.push(
        `「商户信息」第 ${rowNumber} 行（${name}）照片文件名需为 1–3 张（当前 ${photoFilenames.length} 张）`
      );
    }

    const photoFilePaths: string[] = [];
    for (const filename of photoFilenames) {
      const fullPath = join(mediaRoot, name, filename);
      const ext = extname(filename).toLowerCase();
      if (!EXT_TO_MIME[ext]) {
        errors.push(`「商户信息」第 ${rowNumber} 行（${name}）图片扩展名不支持: ${filename}`);
      } else if (!(await fileExists(fullPath))) {
        errors.push(`「商户信息」第 ${rowNumber} 行（${name}）找不到照片文件: 商户图片/${name}/${filename}`);
      } else {
        photoFilePaths.push(fullPath);
      }
    }

    const merchantShops = shopsByMerchant.get(name) || [];
    for (const s of merchantShops) {
      if (s.qrFilename) {
        const ext = extname(s.qrFilename).toLowerCase();
        if (!EXT_TO_MIME[ext]) {
          errors.push(`「线上店铺」第 ${s.rowNumber} 行（${name}）二维码扩展名不支持: ${s.qrFilename}`);
        } else if (!(await fileExists(s.qrFilePath))) {
          errors.push(
            `「线上店铺」第 ${s.rowNumber} 行（${name}）找不到二维码文件: 商户图片/${name}/${s.qrFilename}`
          );
        }
      }
    }

    const resolvedCoord = await resolveLocationCoordinate(locationRaw, dryRun);
    if (!resolvedCoord) {
      errors.push(
        `「商户信息」第 ${rowNumber} 行（${name}）位置定位无法提取经纬度: "${locationRaw}"（请改为高德/微信真实定位链接或「纬度, 经度」）`
      );
    }

    parsedMerchants.push({
      rowNumber,
      name,
      category: (ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "其他") as MerchantCategory,
      address,
      locationRaw,
      lat: resolvedCoord?.lat ?? null,
      lng: resolvedCoord?.lng ?? null,
      coordSource: resolvedCoord?.source ?? "unresolved",
      story,
      ownerName,
      phone,
      phonePublic: Boolean(phonePublic),
      photoFilenames,
      photoFilePaths,
      publicConsent: Boolean(publicConsent),
      featuredItems,
      openHours,
      ownerSemiHandle,
      ownerXjdaoHandle,
      remark,
      shops: merchantShops,
    });
  }

  for (const shopMerchantName of shopsByMerchant.keys()) {
    if (!seenNames.has(shopMerchantName)) {
      errors.push(`「线上店铺」中的商户「${shopMerchantName}」未在「商户信息」表中找到`);
    }
  }

  // 4. 打印预检报告
  console.log("=== 《乡集》商户收集包预检报告 ===");
  console.log(`文件: ${xlsxPath}`);
  console.log(
    `目标节点: ${matchedNode ? `${matchedNode.name} (${matchedNode.id})` : "未匹配"}`
  );
  console.log(`待导入商户: ${parsedMerchants.length} 家`);
  for (const m of parsedMerchants) {
    console.log(
      `  - ${m.name} | ${m.category} | 照片 ${m.photoFilePaths.length} 张 | 线上店铺 ${m.shops.length} 个 | 坐标 ${m.lat ?? "?"},${m.lng ?? "?"} (${m.coordSource}) | 认领账号 semi=${m.ownerSemiHandle || "-"} xjdao=${m.ownerXjdaoHandle || "-"}`
    );
  }
  if (warnings.length) {
    console.log("\n[提示]");
    warnings.forEach((w) => console.log(`  ! ${w}`));
  }
  if (errors.length) {
    console.error("\n[校验未通过，请先修正以下问题]");
    errors.forEach((e) => console.error(`  x ${e}`));
    process.exit(1);
  }

  if (dryRun) {
    console.log("\n[DRY-RUN 通过] 所有字段、坐标与图片文件映射均合法（未写入数据库或 OSS）。");
    return;
  }

  if (!matchedNode) {
    process.exit(1);
  }
  if (!isDatabaseConfigured()) {
    throw new Error("执行真实导入前请先设置 DATABASE_URL 环境变量");
  }

  // 5. 真实导入：自动迁移建表 → 上传图片到 OSS/本地 → 幂等写入 PG
  await runMigrationsAndSeed();
  const db = getDb();

  const insertOnly = process.argv.includes("--insert-only") || process.env.NODE_ENV === "production";
  if (insertOnly) {
    for (const m of parsedMerchants) {
      const duplicate = await db.query.merchants.findFirst({
        where: and(eq(merchants.nodeId, matchedNode.id), eq(merchants.name, m.name)),
      });
      if (duplicate) throw Error("同节点同名商户已存在，停止导入");
    }
  }
  const contactName = nodeMeta["节点对接人"] || null;
  const contactPhone = nodeMeta["对接人联系方式"] || null;
  let createdCount = 0;
  let updatedCount = 0;

  for (const m of parsedMerchants) {
    const uploadedPhotos: string[] = [];
    for (const filePath of m.photoFilePaths) {
      const ext = extname(filePath).toLowerCase();
      const buf = await readFile(filePath);
      const url = await uploadImageToStorage({
        buffer: buf,
        contentType: EXT_TO_MIME[ext],
        ext,
        folder: `merchants/${matchedNode.id}`,
      });
      uploadedPhotos.push(url);
    }

    const uploadedShops: ExternalShopLink[] = [];
    for (const s of m.shops) {
      let qrImageUrl: string | undefined;
      if (s.qrFilePath) {
        const ext = extname(s.qrFilePath).toLowerCase();
        const buf = await readFile(s.qrFilePath);
        qrImageUrl = await uploadImageToStorage({
          buffer: buf,
          contentType: EXT_TO_MIME[ext],
          ext,
          folder: `merchants/${matchedNode.id}/qr`,
        });
      }
      uploadedShops.push({
        platform: s.platform,
        url: s.url || undefined,
        qrImageUrl,
        note: s.note || undefined,
      });
    }

    await db.transaction(async (tx) => {
      const existing = await tx.query.merchants.findFirst({
        where: and(eq(merchants.nodeId, matchedNode.id), eq(merchants.name, m.name)),
      });

      if (existing && insertOnly) throw Error("同节点同名商户已存在，停止导入");
      if (existing) {
        await tx
          .update(merchants)
          .set({
            category: m.category,
            address: m.address,
            locationRaw: m.locationRaw,
            story: m.story,
            ownerName: m.ownerName,
            phone: m.phone,
            phonePublic: m.phonePublic,
            photosJson: uploadedPhotos,
            publicConsent: m.publicConsent,
            featuredItems: m.featuredItems || null,
            openHours: m.openHours || null,
            ownerSemiHandle: m.ownerSemiHandle || existing.ownerSemiHandle,
            ownerXjdaoHandle: m.ownerXjdaoHandle || existing.ownerXjdaoHandle,
            remark: m.remark || null,
            shopsJson: uploadedShops,
            latWgs84: m.lat!,
            lngWgs84: m.lng!,
            updatedAt: new Date(),
          })
          .where(eq(merchants.id, existing.id));
        updatedCount++;
      } else {
        const [inserted] = await tx
          .insert(merchants)
          .values({
            nodeId: matchedNode.id,
            name: m.name,
            category: m.category,
            address: m.address,
            locationRaw: m.locationRaw,
            story: m.story,
            ownerName: m.ownerName,
            phone: m.phone,
            phonePublic: m.phonePublic,
            photosJson: uploadedPhotos,
            publicConsent: m.publicConsent,
            featuredItems: m.featuredItems || null,
            openHours: m.openHours || null,
            ownerSemiHandle: m.ownerSemiHandle || null,
            ownerXjdaoHandle: m.ownerXjdaoHandle || null,
            remark: m.remark || null,
            shopsJson: uploadedShops,
            latWgs84: m.lat!,
            lngWgs84: m.lng!,
            status: "active",
          })
          .returning({ id: merchants.id });

        await appendActionEvent(tx, {
          actorUserId: null,
          subjectType: "merchant",
          subjectId: inserted.id,
          action: "merchant_imported",
          payload: { nodeId: matchedNode.id, name: m.name },
        });
        createdCount++;
      }
      await tx
        .update(nodes)
        .set({
          status: "active",
          ...(contactName ? { contactName } : {}),
          ...(contactPhone ? { contactPhone } : {}),
        })
        .where(eq(nodes.id, matchedNode.id));

    });
  }

  console.log(`\n导入完成：新增 ${createdCount} 家，更新 ${updatedCount} 家商户（节点：${matchedNode.name}）。`);
}

main()
  .catch((err) => {
    console.error("导入失败:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
