// 统一数字身份登录与双身份（乡建DAO xjdao.xyz + Semi semi.im）绑定模块

import { apiJson, escapeHtml, openDialog, showToast } from "./api.js";

export async function refreshAuthSession(state) {
  const { ok, data } = await apiJson("/api/session");
  if (!ok || !data) return state.session;
  state.session = {
    dbConfigured: Boolean(data.dbConfigured),
    publicSiteUrl: data.publicSiteUrl || "",
    xjdaoConfigured: Boolean(data.xjdaoConfigured),
    semiConfigured: Boolean(data.semiConfigured),
    loggedIn: Boolean(data.loggedIn),
    user: data.user || null,
    identities: data.identities || { xjdao: null, semi: null },
    canPostToSquare: Boolean(data.canPostToSquare),
    xjdaoTokenExpired: Boolean(data.xjdaoTokenExpired),
    merchant: data.merchant || null,
  };
  renderAuthUI(state);
  return state.session;
}

export function getDisplayHandle(state) {
  const xj = state.session?.identities?.xjdao;
  const semi = state.session?.identities?.semi;
  if (xj?.handle) {
    return xj.handle.startsWith("@") ? xj.handle : `@${xj.handle}`;
  }
  if (semi?.handle) {
    return `Semi · ${semi.handle}`;
  }
  if (state.session?.user?.displayName) {
    return state.session.user.displayName;
  }
  return "";
}

export function renderAuthUI(state) {
  const sess = state.session;
  const accountBtn = document.getElementById("accountBtn");
  const accountBtnText = document.getElementById("accountBtnText");
  const label = sess?.loggedIn ? getDisplayHandle(state) : "";

  if (accountBtnText) {
    accountBtnText.textContent = label || "登录";
  }
  if (accountBtn) {
    accountBtn.classList.toggle("is-signed-in", Boolean(sess?.loggedIn));
  }

  // 右上角主理人商户徽章（仅已入驻商户显示）
  const myMerchant = sess?.merchant || null;
  const badgeBtn = document.getElementById("merchantBadgeBtn");
  const badgeName = document.getElementById("merchantBadgeName");
  if (badgeBtn && badgeName) {
    if (myMerchant?.name) {
      badgeName.textContent = myMerchant.name;
      badgeBtn.hidden = false;
    } else {
      badgeBtn.hidden = true;
      badgeName.textContent = "";
    }
  }

  const menuOnboardLabel = document.getElementById("menuOnboardLabel");
  const menuOnboardMeta = document.getElementById("menuOnboardMeta");
  if (menuOnboardLabel) {
    menuOnboardLabel.textContent = myMerchant ? "管理我的商户" : "商户入驻";
  }
  if (menuOnboardMeta) {
    menuOnboardMeta.textContent = myMerchant ? "编辑" : "扫码";
  }

  // 登录弹窗内的双通道绑定状态
  const xj = sess?.identities?.xjdao || null;
  const semi = sess?.identities?.semi || null;

  const xjDesc = document.getElementById("xjdaoAccountDesc");
  const xjBtn = document.getElementById("xjdaoLoginActionBtn");
  if (xjDesc) {
    if (!sess?.dbConfigured) {
      xjDesc.textContent = "待接入 PostgreSQL 数据库后启用";
    } else if (xj && sess.canPostToSquare) {
      xjDesc.textContent = `已绑定 @${xj.handle.replace(/^@/, "")}（支持发布社区广场动态）`;
    } else if (xj && sess.xjdaoTokenExpired) {
      xjDesc.textContent = `已绑定 @${xj.handle.replace(/^@/, "")}（15 分钟发帖令牌已过期，可点右侧刷新）`;
    } else if (xj) {
      xjDesc.textContent = `已绑定 @${xj.handle.replace(/^@/, "")}`;
    } else if (sess.xjdaoConfigured) {
      xjDesc.textContent = sess.loggedIn
        ? "未绑定 · 点击可将乡建DAO身份关联到当前账号"
        : "未登录 · xjdao.xyz（支持分享至社区广场）";
    } else {
      xjDesc.textContent = "待配置 XJDAO_CLIENT_ID / SECRET";
    }
  }
  if (xjBtn) {
    const needsRefresh = Boolean(xj && !sess.canPostToSquare);
    xjBtn.hidden = Boolean(xj && !needsRefresh);
    xjBtn.textContent = needsRefresh
      ? "刷新发帖授权"
      : sess?.loggedIn
      ? "绑定 乡建DAO"
      : "使用 乡建DAO 登录";
  }

  const semiDesc = document.getElementById("semiAccountDesc");
  const semiBtn = document.getElementById("semiLoginActionBtn");
  if (semiDesc) {
    if (!sess?.dbConfigured) {
      semiDesc.textContent = "待接入 PostgreSQL 数据库后启用";
    } else if (semi) {
      semiDesc.textContent = `已绑定 ${semi.handle}（Semi 数字身份）`;
    } else if (sess.semiConfigured) {
      semiDesc.textContent = sess.loggedIn
        ? "未绑定 · 点击可将 Semi 身份关联到当前账号"
        : "未登录 · semi.im（推荐商户主理人优先绑定）";
    } else {
      semiDesc.textContent = "待配置 SEMI_CLIENT_ID / SECRET";
    }
  }
  if (semiBtn) {
    semiBtn.hidden = Boolean(semi);
    semiBtn.textContent = sess?.loggedIn ? "绑定 Semi" : "使用 Semi 登录";
  }

  const logoutRow = document.getElementById("logoutDialogRow");
  if (logoutRow) {
    logoutRow.hidden = !sess?.loggedIn;
  }

  // 分享弹窗权限提示同步
  const shareHint = document.getElementById("sharePublishModeHint");
  const publishBtn = document.getElementById("confirmShareBtn");
  const reloginBtn = document.getElementById("shareReloginBtn");
  const reloginTxt = document.getElementById("shareReloginBtnText");
  if (shareHint) {
    if (sess?.canPostToSquare && xj) {
      shareHint.innerHTML = `已授权 <code>@${escapeHtml(xj.handle.replace(/^@/, ""))}</code> · 发布后带《乡集》直达链接同步至 <code>xjdao.xyz</code> 社区广场`;
    } else if (xj && sess?.xjdaoTokenExpired) {
      shareHint.textContent = "当前发帖授权（15 分钟有效期）已过期，点击下方按钮重新授权即可发布";
    } else {
      shareHint.innerHTML = `需使用乡建DAO账号（<code>xjdao.xyz</code>）授权后发布至社区广场`;
    }
  }
  if (publishBtn && reloginBtn) {
    if (sess?.canPostToSquare) {
      publishBtn.hidden = false;
      reloginBtn.hidden = true;
    } else {
      publishBtn.hidden = true;
      reloginBtn.hidden = false;
      if (reloginTxt) {
        reloginTxt.textContent = xj && sess?.xjdaoTokenExpired
          ? "发帖授权已过期，点击重新授权"
          : "使用 乡建DAO 授权并发布";
      }
    }
  }
}

export function bindAuthEvents(state, { onLogout, onLocateMyMerchant } = {}) {
  document.getElementById("accountBtn")?.addEventListener("click", () => {
    renderAuthUI(state);
    openDialog("loginDialog");
  });

  document.getElementById("xjdaoLoginActionBtn")?.addEventListener("click", () => {
    window.location.href = "/auth/xjdao/start";
  });

  document.getElementById("semiLoginActionBtn")?.addEventListener("click", () => {
    window.location.href = "/auth/semi/start";
  });

  document.getElementById("logoutAllActionBtn")?.addEventListener("click", async () => {
    await apiJson("/api/logout", { method: "POST" });
    await refreshAuthSession(state);
    onLogout?.();
    showToast("已退出当前登录账号");
  });

  document.getElementById("merchantBadgeBtn")?.addEventListener("click", () => {
    if (state.session?.merchant) {
      onLocateMyMerchant?.(state.session.merchant);
    }
  });
}
