export interface AppEnv {
  port: number;
  host: string;
  nodeEnv: string;
  publicSiteUrl: string;
  cookieSecret: string;
  databaseUrl: string;
  localUploadDir: string;
  ossRegion: string;
  ossBucket: string;
  ossAccessKeyId: string;
  ossAccessKeySecret: string;
  ossStsToken: string;
  ossEndpoint: string;
  ossPrefix: string;
  ossPublicBaseUrl: string;
  xjdaoFrontendOrigin: string;
  xjdaoApiOrigin: string;
  xjdaoClientId: string;
  xjdaoClientSecret: string;
  xjdaoRedirectUri: string;
  semiFrontendUrl: string;
  semiIssuer: string;
  semiClientId: string;
  semiClientSecret: string;
  semiRedirectUri: string;
  amapWebKey: string;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function getEnv(): AppEnv {
  const nodeEnv = (process.env.NODE_ENV || "development").trim();
  const cookieSecret = (process.env.COOKIE_SECRET || "").trim();
  if (nodeEnv === "production" && !cookieSecret) {
    throw new Error("COOKIE_SECRET must be set in production");
  }

  return {
    port: Number(process.env.PORT || 3000),
    host: (process.env.HOST || "0.0.0.0").trim(),
    nodeEnv,
    publicSiteUrl: trimTrailingSlash((process.env.PUBLIC_SITE_URL || "").trim()),
    cookieSecret: cookieSecret || "xiangji-local-dev-cookie-secret",
    databaseUrl: (process.env.DATABASE_URL || "").trim(),
    localUploadDir: (process.env.LOCAL_UPLOAD_DIR || "./data/uploads").trim(),
    ossRegion: (process.env.OSS_REGION || "").trim(),
    ossBucket: (process.env.OSS_BUCKET || "").trim(),
    ossAccessKeyId: (process.env.OSS_ACCESS_KEY_ID || "").trim(),
    ossAccessKeySecret: (process.env.OSS_ACCESS_KEY_SECRET || "").trim(),
    ossStsToken: (process.env.OSS_STS_TOKEN || "").trim(),
    ossEndpoint: trimTrailingSlash((process.env.OSS_ENDPOINT || "").trim()),
    ossPrefix: (process.env.OSS_PREFIX || "xiangji/v3").trim(),
    ossPublicBaseUrl: trimTrailingSlash((process.env.OSS_PUBLIC_BASE_URL || "").trim()),
    xjdaoFrontendOrigin: trimTrailingSlash(
      (process.env.XJDAO_FRONTEND_ORIGIN || "https://xjdao.xyz").trim()
    ),
    xjdaoApiOrigin: trimTrailingSlash(
      (process.env.XJDAO_API_ORIGIN || "https://xjdao.xyz").trim()
    ),
    xjdaoClientId: (process.env.XJDAO_CLIENT_ID || "").trim(),
    xjdaoClientSecret: (process.env.XJDAO_CLIENT_SECRET || "").trim(),
    xjdaoRedirectUri: (process.env.XJDAO_REDIRECT_URI || "").trim(),
    semiFrontendUrl: trimTrailingSlash(
      (process.env.SEMI_FRONTEND_URL || "https://www.semi.im").trim()
    ),
    semiIssuer: trimTrailingSlash(
      (process.env.SEMI_ISSUER || "https://api.semi.im").trim()
    ),
    semiClientId: (process.env.SEMI_CLIENT_ID || "").trim(),
    semiClientSecret: (process.env.SEMI_CLIENT_SECRET || "").trim(),
    semiRedirectUri: (process.env.SEMI_REDIRECT_URI || "").trim(),
    amapWebKey: (process.env.AMAP_WEB_KEY || "").trim(),
  };
}

const DEFAULT_PUBLIC_FALLBACK = "https://xiangji.xjdao.xyz";

export function resolvePublicSiteUrl(requestHost?: string, forwardedProto?: string): string {
  const env = getEnv();
  if (env.publicSiteUrl && env.publicSiteUrl.startsWith("https://")) {
    return env.publicSiteUrl;
  }
  const host = (requestHost || "").split(",")[0].trim();
  const isLocal =
    !host ||
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1") ||
    host.startsWith("192.168.") ||
    host.startsWith("10.");
  if (isLocal) {
    return DEFAULT_PUBLIC_FALLBACK;
  }
  const proto = (forwardedProto || "https").split(",")[0].trim();
  return `${proto === "http" ? "https" : proto}://${host}`;
}
