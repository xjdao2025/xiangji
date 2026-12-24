import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sealToken, unsealToken } from "./crypto.js";

export const SESSION_COOKIE = "xiangji_session";
const SESSION_TTL_SEC = 7 * 24 * 3600;

export interface SessionData {
  userId: string;
  xjdaoWriteToken?: string;
  xjdaoWriteScope?: string;
  xjdaoWriteExp?: number;
  exp: number;
}

export function readSession(c: Context): SessionData | null {
  const raw = getCookie(c, SESSION_COOKIE);
  return unsealToken<SessionData>(raw);
}

export function writeSession(
  c: Context,
  input: Omit<SessionData, "exp">,
  isSecure: boolean
): void {
  const token = sealToken<SessionData>({
    ...input,
    exp: Date.now() + SESSION_TTL_SEC * 1000,
  });
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    maxAge: SESSION_TTL_SEC,
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecure,
  });
}

export function clearSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function isHttpsRequest(c: Context): boolean {
  const proto = (c.req.header("x-forwarded-proto") || "").split(",")[0].trim();
  if (proto === "https") return true;
  return c.req.url.startsWith("https://");
}
