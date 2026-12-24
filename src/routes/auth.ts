import { and, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  appendActionEvent,
  ensureOfficialNodesSeeded,
  getDb,
  isDatabaseConfigured,
} from "../db/index.js";
import { merchants, userIdentities, users } from "../db/schema.js";
import { generatePkcePair, sealToken, unsealToken } from "../lib/crypto.js";
import { getEnv, resolvePublicSiteUrl } from "../lib/env.js";
import {
  clearSession,
  isHttpsRequest,
  readSession,
  writeSession,
} from "../lib/session.js";

interface OAuthTxPayload {
  state: string;
  verifier: string;
  redirectUri: string;
  exp: number;
}

const XJDAO_TX_COOKIE = "xiangji_xjdao_tx";
const SEMI_TX_COOKIE = "xiangji_semi_tx";

export const authRoutes = new Hono();

function deriveCallbackUrl(c: { req: { header: (k: string) => string | undefined; url: string } }, configured: string, path: string): string {
  if (configured) return configured;
  const parsedUrl = new URL(c.req.url);
  const host = (c.req.header("x-forwarded-host") || c.req.header("host") || parsedUrl.host).split(",")[0].trim();
  const proto = (c.req.header("x-forwarded-proto") || parsedUrl.protocol.replace(/:$/, "")).split(",")[0].trim();
  return `${proto}://${host}${path}`;
}

async function autoClaimPreassignedMerchant(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  userId: string,
  provider: "xjdao" | "semi",
  handle: string
): Promise<void> {
  const normalized = handle.trim().replace(/^@+/, "").toLowerCase();
  if (!normalized) return;

  const alreadyOwns = await tx.query.merchants.findFirst({
    where: eq(merchants.ownerUserId, userId),
  });
  if (alreadyOwns) return;

  const handleCol =
    provider === "semi" ? merchants.ownerSemiHandle : merchants.ownerXjdaoHandle;
  const unclaimed = await tx.query.merchants.findFirst({
    where: and(
      isNull(merchants.ownerUserId),
      sql`lower(ltrim(btrim(${handleCol}), '@')) = ${normalized}`
    ),
  });
  if (!unclaimed) return;

  await tx
    .update(merchants)
    .set({ ownerUserId: userId, updatedAt: new Date() })
    .where(eq(merchants.id, unclaimed.id));

  await appendActionEvent(tx, {
    actorUserId: userId,
    subjectType: "merchant",
    subjectId: unclaimed.id,
    action: "merchant_claimed",
    payload: { provider, handle: normalized },
  });
}

async function resolveOrBindIdentity(params: {
  currentUserId: string | null;
  provider: "xjdao" | "semi";
  issuer: string;
  providerUid: string;
  handle: string;
  profile: Record<string, unknown>;
}): Promise<string> {
  await ensureOfficialNodesSeeded();
  const db = getDb();

  return db.transaction(async (tx) => {
    const existing = await tx.query.userIdentities.findFirst({
      where: and(
        eq(userIdentities.provider, params.provider),
        eq(userIdentities.issuer, params.issuer),
        eq(userIdentities.providerUid, params.providerUid)
      ),
    });

    if (existing) {
      await tx
        .update(userIdentities)
        .set({
          handle: params.handle || existing.handle,
          profileJson: params.profile,
        })
        .where(eq(userIdentities.id, existing.id));
      await autoClaimPreassignedMerchant(tx, existing.userId, params.provider, params.handle);
      return existing.userId;
    }

    if (params.currentUserId) {
      const currentUser = await tx.query.users.findFirst({
        where: eq(users.id, params.currentUserId),
      });
      if (currentUser) {
        await tx.insert(userIdentities).values({
          userId: currentUser.id,
          provider: params.provider,
          issuer: params.issuer,
          providerUid: params.providerUid,
          handle: params.handle || null,
          profileJson: params.profile,
        });
        await appendActionEvent(tx, {
          actorUserId: currentUser.id,
          subjectType: "user",
          subjectId: currentUser.id,
          action: "identity_linked",
          payload: { provider: params.provider, issuer: params.issuer, handle: params.handle },
        });
        await autoClaimPreassignedMerchant(tx, currentUser.id, params.provider, params.handle);
        return currentUser.id;
      }
    }

    const displayName = params.handle || `${params.provider}_${params.providerUid.slice(0, 8)}`;
    const [createdUser] = await tx
      .insert(users)
      .values({ displayName })
      .returning({ id: users.id });

    await tx.insert(userIdentities).values({
      userId: createdUser.id,
      provider: params.provider,
      issuer: params.issuer,
      providerUid: params.providerUid,
      handle: params.handle || null,
      profileJson: params.profile,
    });

    await appendActionEvent(tx, {
      actorUserId: createdUser.id,
      subjectType: "user",
      subjectId: createdUser.id,
      action: "user_registered",
      payload: { provider: params.provider, issuer: params.issuer, handle: params.handle },
    });

    await autoClaimPreassignedMerchant(tx, createdUser.id, params.provider, params.handle);
    return createdUser.id;
  });
}

// 1. 发起乡建DAO OAuth 2.0 + PKCE 登录
authRoutes.get("/auth/xjdao/start", (c) => {
  const env = getEnv();
  if (!isDatabaseConfigured()) {
    return c.redirect("/?auth_error=db_not_configured", 303);
  }
  if (!env.xjdaoClientId || !env.xjdaoClientSecret) {
    return c.redirect("/?auth_error=not_configured", 303);
  }

  const redirectUri = deriveCallbackUrl(c, env.xjdaoRedirectUri, "/auth/xjdao/callback");
  const { state, verifier, challenge } = generatePkcePair();
  const txToken = sealToken<OAuthTxPayload>({
    state,
    verifier,
    redirectUri,
    exp: Date.now() + 10 * 60 * 1000,
  });

  setCookie(c, XJDAO_TX_COOKIE, txToken, {
    path: "/",
    maxAge: 600,
    httpOnly: true,
    sameSite: "Lax",
    secure: redirectUri.startsWith("https://"),
  });

  const authorize = new URL("/oauth/authorize", env.xjdaoFrontendOrigin);
  authorize.search = new URLSearchParams({
    client_id: env.xjdaoClientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "identity profile posts:write",
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
  }).toString();

  return c.redirect(authorize.href, 303);
});

// 2. 乡建DAO OAuth 回调
authRoutes.get("/auth/xjdao/callback", async (c) => {
  const env = getEnv();
  const tx = unsealToken<OAuthTxPayload>(getCookie(c, XJDAO_TX_COOKIE));
  deleteCookie(c, XJDAO_TX_COOKIE, { path: "/" });

  const errCode = c.req.query("error");
  if (errCode) {
    return c.redirect(`/?auth_error=${encodeURIComponent(errCode)}`, 303);
  }

  const code = (c.req.query("code") || "").trim();
  const state = (c.req.query("state") || "").trim();
  if (!tx || !code || !state || tx.state !== state) {
    return c.redirect("/?auth_error=invalid_state", 303);
  }

  const tokenResp = await fetch(`${env.xjdaoApiOrigin}/api/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: env.xjdaoClientId,
      client_secret: env.xjdaoClientSecret,
      code,
      redirect_uri: tx.redirectUri,
      code_verifier: tx.verifier,
    }).toString(),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });

  if (!tokenResp.ok) {
    return c.redirect("/?auth_error=token_exchange_failed", 303);
  }
  const tokenData = (await tokenResp.json()) as {
    access_token?: string;
    scope?: string;
    expires_in?: number;
  };
  if (!tokenData.access_token) {
    return c.redirect("/?auth_error=token_exchange_failed", 303);
  }

  const userResp = await fetch(`${env.xjdaoApiOrigin}/api/oauth/userinfo`, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!userResp.ok) {
    return c.redirect("/?auth_error=userinfo_failed", 303);
  }
  const userInfo = (await userResp.json()) as Record<string, unknown>;
  const sub = String(userInfo.sub || "").trim();
  if (!sub) {
    return c.redirect("/?auth_error=userinfo_failed", 303);
  }
  const handle = typeof userInfo.handle === "string" ? userInfo.handle.trim() : sub;

  const existingSession = readSession(c);
  const userId = await resolveOrBindIdentity({
    currentUserId: existingSession?.userId || null,
    provider: "xjdao",
    issuer: env.xjdaoApiOrigin,
    providerUid: sub,
    handle,
    profile: { handle },
  });

  writeSession(
    c,
    {
      userId,
      xjdaoWriteToken: tokenData.access_token,
      xjdaoWriteScope: String(tokenData.scope || ""),
      xjdaoWriteExp: Date.now() + (Number(tokenData.expires_in) || 900) * 1000,
    },
    isHttpsRequest(c) || tx.redirectUri.startsWith("https://")
  );

  return c.redirect("/?auth_status=ok", 303);
});

// 3. 发起 Semi OAuth 2.0 + PKCE 登录
authRoutes.get("/auth/semi/start", (c) => {
  const env = getEnv();
  if (!isDatabaseConfigured()) {
    return c.redirect("/?semi_error=db_not_configured", 303);
  }
  if (!env.semiClientId || !env.semiClientSecret) {
    return c.redirect("/?semi_error=not_configured", 303);
  }

  const redirectUri = deriveCallbackUrl(c, env.semiRedirectUri, "/auth/semi/callback");
  const { state, verifier, challenge } = generatePkcePair();
  const txToken = sealToken<OAuthTxPayload>({
    state,
    verifier,
    redirectUri,
    exp: Date.now() + 10 * 60 * 1000,
  });

  setCookie(c, SEMI_TX_COOKIE, txToken, {
    path: "/",
    maxAge: 600,
    httpOnly: true,
    sameSite: "Lax",
    secure: redirectUri.startsWith("https://"),
  });

  const authorize = new URL("/oauth/authorize", env.semiFrontendUrl);
  authorize.search = new URLSearchParams({
    client_id: env.semiClientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(authorize.href, 303);
});

// 4. Semi OAuth 回调
authRoutes.get("/auth/semi/callback", async (c) => {
  const env = getEnv();
  c.header("Referrer-Policy", "no-referrer");
  const tx = unsealToken<OAuthTxPayload>(getCookie(c, SEMI_TX_COOKIE));
  deleteCookie(c, SEMI_TX_COOKIE, { path: "/" });

  const errCode = c.req.query("error");
  if (errCode) {
    return c.redirect(`/?semi_error=${encodeURIComponent(errCode)}`, 303);
  }

  const code = (c.req.query("code") || "").trim();
  const state = (c.req.query("state") || "").trim();
  if (!tx || !code || !state || tx.state !== state) {
    return c.redirect("/?semi_error=invalid_state", 303);
  }

  const tokenResp = await fetch(new URL("/oauth/token", env.semiIssuer), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: env.semiClientId,
      client_secret: env.semiClientSecret,
      code,
      redirect_uri: tx.redirectUri,
      code_verifier: tx.verifier,
    }).toString(),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });

  if (!tokenResp.ok) {
    return c.redirect("/?semi_error=token_exchange_failed", 303);
  }
  const tokenData = (await tokenResp.json()) as {
    token_type?: string;
    access_token?: string;
  };
  if (tokenData.token_type !== "Bearer" || !tokenData.access_token) {
    return c.redirect("/?semi_error=token_exchange_failed", 303);
  }

  const userResp = await fetch(new URL("/oauth/userinfo", env.semiIssuer), {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!userResp.ok) {
    return c.redirect("/?semi_error=userinfo_failed", 303);
  }
  const userInfo = (await userResp.json()) as Record<string, unknown>;
  const rawSub = userInfo.sub;
  const sub =
    typeof rawSub === "string"
      ? rawSub.trim()
      : typeof rawSub === "number" && Number.isSafeInteger(rawSub)
      ? String(rawSub)
      : "";
  if (!sub) {
    return c.redirect("/?semi_error=userinfo_failed", 303);
  }
  const handle = typeof userInfo.handle === "string" ? userInfo.handle.trim() : "";

  const existingSession = readSession(c);
  const userId = await resolveOrBindIdentity({
    currentUserId: existingSession?.userId || null,
    provider: "semi",
    issuer: env.semiIssuer,
    providerUid: sub,
    handle,
    profile: {
      handle,
      email: typeof userInfo.email === "string" ? userInfo.email : undefined,
    },
  });

  writeSession(
    c,
    {
      userId,
      xjdaoWriteToken: existingSession?.xjdaoWriteToken,
      xjdaoWriteScope: existingSession?.xjdaoWriteScope,
      xjdaoWriteExp: existingSession?.xjdaoWriteExp,
    },
    isHttpsRequest(c) || tx.redirectUri.startsWith("https://")
  );

  return c.redirect("/?semi_status=ok", 303);
});

// 5. 读取当前统一会话、已绑定的双身份与名下商户摘要
authRoutes.get("/api/session", async (c) => {
  c.header("Cache-Control", "no-store");
  const env = getEnv();
  const publicSiteUrl = resolvePublicSiteUrl(
    c.req.header("x-forwarded-host") || c.req.header("host"),
    c.req.header("x-forwarded-proto")
  );
  const xjdaoConfigured = Boolean(env.xjdaoClientId && env.xjdaoClientSecret);
  const semiConfigured = Boolean(env.semiClientId && env.semiClientSecret);
  const dbConfigured = isDatabaseConfigured();

  const sess = readSession(c);
  if (!sess?.userId || !dbConfigured) {
    return c.json({
      dbConfigured,
      publicSiteUrl,
      xjdaoConfigured,
      semiConfigured,
      loggedIn: false,
      user: null,
      identities: { xjdao: null, semi: null },
      canPostToSquare: false,
      xjdaoTokenExpired: false,
      merchant: null,
    });
  }

  const db = getDb();
  const user = await db.query.users.findFirst({ where: eq(users.id, sess.userId) });
  if (!user) {
    clearSession(c);
    return c.json({
      dbConfigured,
      publicSiteUrl,
      xjdaoConfigured,
      semiConfigured,
      loggedIn: false,
      user: null,
      identities: { xjdao: null, semi: null },
      canPostToSquare: false,
      xjdaoTokenExpired: false,
      merchant: null,
    });
  }

  const linked = await db.query.userIdentities.findMany({
    where: eq(userIdentities.userId, user.id),
  });
  const xjIdentity = linked.find((i) => i.provider === "xjdao") || null;
  const semiIdentity = linked.find((i) => i.provider === "semi") || null;

  const scopes = String(sess.xjdaoWriteScope || "")
    .split(/\s+/)
    .filter(Boolean);
  const tokenAlive =
    Boolean(sess.xjdaoWriteToken) && Number(sess.xjdaoWriteExp || 0) > Date.now();
  const hasPostScope = scopes.includes("posts:write");
  const canPostToSquare = Boolean(xjIdentity && tokenAlive && hasPostScope);
  const xjdaoTokenExpired = Boolean(xjIdentity && !tokenAlive);

  const ownedMerchant = await db.query.merchants.findFirst({
    where: eq(merchants.ownerUserId, user.id),
  });

  return c.json({
    dbConfigured,
    publicSiteUrl,
    xjdaoConfigured,
    semiConfigured,
    loggedIn: true,
    user: {
      id: user.id,
      displayName: user.displayName,
      role: user.role,
    },
    identities: {
      xjdao: xjIdentity
        ? { sub: xjIdentity.providerUid, handle: xjIdentity.handle || xjIdentity.providerUid }
        : null,
      semi: semiIdentity
        ? { sub: semiIdentity.providerUid, handle: semiIdentity.handle || semiIdentity.providerUid }
        : null,
    },
    canPostToSquare,
    xjdaoTokenExpired,
    merchant: ownedMerchant
      ? {
          id: ownedMerchant.id,
          name: ownedMerchant.name,
          nodeId: ownedMerchant.nodeId,
          address: ownedMerchant.address,
          lat: ownedMerchant.latWgs84,
          lng: ownedMerchant.lngWgs84,
        }
      : null,
  });
});

// 6. 退出当前登录会话
authRoutes.post("/api/logout", (c) => {
  clearSession(c);
  return c.json({ ok: true });
});
