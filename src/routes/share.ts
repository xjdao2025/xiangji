import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { OFFICIAL_NODES } from "../data/official-nodes.js";
import { appendActionEvent, getDb, isDatabaseConfigured } from "../db/index.js";
import { merchants } from "../db/schema.js";
import { getEnv, resolvePublicSiteUrl } from "../lib/env.js";
import { readSession } from "../lib/session.js";

export const shareRoutes = new Hono();

function countGraphemes(text: string): number {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter().segment(text)).length;
  }
  return [...text].length;
}

// 发布动态至乡建DAO站点（xjdao.xyz）社区广场，强制确保正文或卡片附带《乡集》公网回跳链接
shareRoutes.post("/api/posts/share", async (c) => {
  if (!isDatabaseConfigured()) {
    return c.json({ error: "DATABASE_URL 未配置，暂无法发布社区动态" }, 503);
  }

  const sess = readSession(c);
  if (!sess?.userId) {
    return c.json(
      {
        error: "请先使用乡建DAO账号登录并授权发帖权限",
        needsReauth: true,
        reason: "not_logged_in",
      },
      401
    );
  }

  const scopes = String(sess.xjdaoWriteScope || "")
    .split(/\s+/)
    .filter(Boolean);
  const tokenAlive =
    Boolean(sess.xjdaoWriteToken) && Number(sess.xjdaoWriteExp || 0) > Date.now();
  if (!tokenAlive) {
    return c.json(
      {
        error: "乡建DAO发帖令牌（15 分钟有效）已过期，请点击重新授权后发布",
        needsReauth: true,
        reason: "token_expired",
      },
      401
    );
  }
  if (!scopes.includes("posts:write")) {
    return c.json(
      {
        error: "当前登录授权未包含 posts:write 发帖权限，请重新授权",
        needsReauth: true,
        reason: "missing_scope",
      },
      403
    );
  }

  const raw = (await c.req.json()) as {
    text?: string;
    merchantId?: string | null;
    nodeId?: string | null;
    idempotencyKey?: string;
  };

  const userText = String(raw.text || "").trim();
  if (!userText) {
    return c.json({ error: "请输入要分享的动态内容" }, 400);
  }

  const publicSiteUrl = resolvePublicSiteUrl(
    c.req.header("x-forwarded-host") || c.req.header("host"),
    c.req.header("x-forwarded-proto")
  );

  const db = getDb();
  const merchantId = String(raw.merchantId || "").trim();
  const nodeId = String(raw.nodeId || "").trim();

  let targetUrl = `${publicSiteUrl}/`;
  let cardTitle = "乡集 · 全国乡建节点与在地商户线上展览";
  let cardDescription = "浏览全国 30 个乡建DAO官方节点与在地商户风物展览，参与社区交流。";
  let subjectType: "merchant" | "node" | "user" = "user";
  let subjectId = sess.userId;

  if (merchantId) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(merchantId)) {
      return c.json({ error: "商户编号格式有误" }, 400);
    }
    const merchant = await db.query.merchants.findFirst({
      columns: { id: true, nodeId: true, name: true, story: true },
      where: and(
        eq(merchants.id, merchantId),
        eq(merchants.status, "active"),
        eq(merchants.publicConsent, true)
      ),
    });
    if (!merchant) return c.json({ error: "该商户暂不可分享" }, 404);

    const parentNode = OFFICIAL_NODES.find((node) => node.id === merchant.nodeId);
    targetUrl = `${publicSiteUrl}/?merchant=${encodeURIComponent(merchant.id)}`;
    cardTitle = `乡集商户展览 · ${merchant.name}`;
    cardDescription = `${parentNode?.shortName || parentNode?.name || "乡建节点"} · ${merchant.story.slice(0, 120)}`;
    subjectType = "merchant";
    subjectId = merchant.id;
  } else if (nodeId) {
    const node = OFFICIAL_NODES.find((item) => item.id === nodeId);
    if (!node) return c.json({ error: "该节点暂不可分享" }, 404);
    targetUrl = `${publicSiteUrl}/?node=${encodeURIComponent(node.id)}`;
    cardTitle = `乡集节点 · ${node.name}`;
    cardDescription = node.description.slice(0, 140);
    subjectType = "node";
    subjectId = node.id;
  }

  // 确保动态文本包含《乡集》直达链接，支持从社区广场一键跳回
  const finalText = userText.includes(targetUrl) ? userText : `${userText}\n${targetUrl}`;
  if (countGraphemes(finalText) > 300 || Buffer.byteLength(finalText, "utf8") > 3000) {
    return c.json({ error: "动态正文连同乡集直达链接不能超过 300 字，请适当精简文字" }, 422);
  }

  const rawKey = String(raw.idempotencyKey || "").trim();
  const idempotencyKey = /^[A-Za-z0-9._:-]{1,128}$/.test(rawKey) ? rawKey : randomUUID();

  const env = getEnv();
  const upstream = await fetch(`${env.xjdaoApiOrigin}/v1/posts`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sess.xjdaoWriteToken}`,
      "Idempotency-Key": idempotencyKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: finalText,
      article: {
        url: targetUrl,
        title: cardTitle.slice(0, 200),
        description: cardDescription.slice(0, 300),
      },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });

  const payload = (await upstream.json().catch(() => ({}))) as {
    uri?: string;
    cid?: string;
    post_url?: string;
    message?: string;
    error?: string;
  };

  if (upstream.status === 401 || upstream.status === 403) {
    return c.json(
      {
        error:
          payload.message ||
          (upstream.status === 403
            ? "缺少 posts:write 发帖权限，请重新授权"
            : "乡建DAO发帖令牌已失效，请重新授权"),
        needsReauth: true,
        reason: upstream.status === 403 ? "missing_scope" : "token_expired",
      },
      upstream.status
    );
  }

  if (!upstream.ok) {
    return c.json(
      {
        error: payload.message || payload.error || `发布到社区广场失败（HTTP ${upstream.status}）`,
      },
      502
    );
  }

  await appendActionEvent(db, {
    actorUserId: sess.userId,
    subjectType,
    subjectId,
    action: "post_shared",
    payload: {
      uri: payload.uri || "",
      cid: payload.cid || "",
      postUrl: payload.post_url || "",
      targetUrl,
    },
  });

  return c.json(
    {
      ok: true,
      uri: payload.uri || "",
      cid: payload.cid || "",
      postUrl: payload.post_url || `${env.xjdaoFrontendOrigin}`,
      targetUrl,
    },
    201
  );
});
