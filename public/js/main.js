// 《乡集》前端主入口：状态协调、全国节点—商户搜索、收藏筛选、缘分盲盒、轻量互助展示与深链路由

import {
  apiJson,
  closeDialog,
  escapeHtml,
  initDialogBehaviors,
  openDialog,
  showToast,
} from "./api.js";
import { bindAuthEvents, refreshAuthSession } from "./auth.js";
import { ico, resolveMerchantIconName } from "./icons.js";
import { NationalMapRenderer } from "./map-renderer.js";
import {
  bindMerchantAndShareEvents,
  openMerchantDetail,
  openOnboardModal,
  openQrStandeeModal,
  openShareModal,
} from "./merchant.js";

const FORTUNE_QUOTES = [
  "今日宜慢行全国乡建版图，饮一盏山野清茶，读一段在地主理人的耕耘故事。",
  "每一次跨越山海的驻足与交流，都在让全国乡建节点之间的连接更紧密一分。",
  "风物有源，乡土有声；愿你在这一处节点遇见值得长久交往的同行伙伴。",
  "最好的风物不在算法榜单里，而在主理人扎根土地的日常与守望间。",
];

const SHOWCASE_MUTUAL_AID_ITEMS = [
  {
    mode: "online",
    tag: "远程共创",
    node: "北京小毛驴市民农园",
    title: "协助整理季度生态农园产销档案与图文编排",
    note: "全国伙伴可线上远程协作 · 真实互助与客观履约记录将在下一阶段开放",
  },
  {
    mode: "offline",
    tag: "在地协作",
    node: "云南云丰耕乡",
    title: "苍洱节点开放日现场影像记录与访客导览协助",
    note: "到访节点现场参与 · 建立跨地域乡建伙伴真实连接",
  },
  {
    mode: "online",
    tag: "知识共建",
    node: "屏南乡村振兴研究院",
    title: "古村落传统手艺主理人口述访谈文字校对",
    note: "线上远程支持 · 让更多在地手艺人的故事被看见",
  },
];

const FAV_STORAGE_KEY = "xiangji_favorite_merchants";

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

const state = {
  nodes: [],
  merchants: [],
  favorites: loadFavorites(),
  onlyFavs: false,
  selectedMerchantId: null,
  selectedGeo: null,
  sharingTarget: null,
  pendingShareKey: "",
  mapView: null,
  session: {
    dbConfigured: false,
    publicSiteUrl: "",
    xjdaoConfigured: false,
    semiConfigured: false,
    loggedIn: false,
    user: null,
    identities: { xjdao: null, semi: null },
    canPostToSquare: false,
    xjdaoTokenExpired: false,
    merchant: null,
  },
};

let mapRenderer = null;

function saveFavorites() {
  localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify([...state.favorites]));
}

function toggleFavorite(merchantId) {
  if (state.favorites.has(merchantId)) {
    state.favorites.delete(merchantId);
    showToast("已取消收藏");
  } else {
    state.favorites.add(merchantId);
    showToast("已加入收藏商户");
  }
  saveFavorites();
  syncUI();
}

function getVisibleMerchants() {
  if (state.onlyFavs) {
    return state.merchants.filter((m) => state.favorites.has(m.id));
  }
  return state.merchants;
}

function syncUI() {
  const favCountEl = document.getElementById("favCount");
  if (favCountEl) favCountEl.textContent = String(state.favorites.size);

  const favBanner = document.getElementById("favFilterBanner");
  if (favBanner) {
    if (state.onlyFavs && state.favorites.size === 0) {
      state.onlyFavs = false;
    }
    favBanner.hidden = !state.onlyFavs;
  }

  mapRenderer?.setState({
    nodes: state.nodes,
    allMerchants: state.merchants,
    merchants: getVisibleMerchants(),
    selectedId: state.selectedMerchantId,
    onlyFavs: state.onlyFavs,
    ownedMerchantId: state.session?.merchant?.id || "",
  });
}

async function reloadBootstrapData() {
  const { ok, data } = await apiJson("/api/bootstrap");
  if (!ok || !data) return;
  state.nodes = Array.isArray(data.nodes) ? data.nodes : [];
  state.merchants = Array.isArray(data.merchants) ? data.merchants : [];
  if (data.publicSiteUrl && state.session) {
    state.session.publicSiteUrl = data.publicSiteUrl;
  }
  syncUI();
}

function renderBreadcrumb(ctx) {
  state.mapView = ctx;
  const bar = document.getElementById("mapBreadcrumbBar");
  if (!bar || !ctx) return;

  if (ctx.mode === "favorites") {
    bar.innerHTML = `
      <button type="button" class="crumb-btn" id="crumbBackNational">← 返回全国</button>
      <span class="crumb-sep">/</span>
      <span class="crumb-label">已收藏商户（<strong class="tabular">${state.favorites.size}</strong> 家）</span>
    `;
    document.getElementById("crumbBackNational")?.addEventListener("click", () => {
      state.onlyFavs = false;
      mapRenderer?.goNational();
      syncUI();
    });
    return;
  }

  if (ctx.mode === "cluster") {
    bar.innerHTML = `
      <button type="button" class="crumb-btn" id="crumbBackNational">← 返回全国</button>
      <span class="crumb-sep">/</span>
      <span class="crumb-label"><strong>${escapeHtml(ctx.clusterName)}</strong>（${ctx.clusterNodeCount} 个官方节点 · 点击节点查看商户展览）</span>
    `;
    document.getElementById("crumbBackNational")?.addEventListener("click", () =>
      mapRenderer?.goNational()
    );
    return;
  }

  if (ctx.mode === "node" && ctx.activeNode) {
    const n = ctx.activeNode;
    const count = Number(n.merchantCount) || 0;
    const statusText = count > 0 ? `${count} 家入驻商户` : "节点待点亮 · 欢迎本节点商户入驻";
    bar.innerHTML = `
      <button type="button" class="crumb-btn" id="crumbBackNational">← 全国</button>
      ${
        ctx.activeClusterId
          ? `<span class="crumb-sep">/</span><button type="button" class="crumb-btn" id="crumbBackCluster">${escapeHtml(ctx.clusterName)}</button>`
          : ""
      }
      <span class="crumb-sep">/</span>
      <span class="crumb-label"><strong>${escapeHtml(n.shortName || n.name)}</strong> · <span>${escapeHtml(statusText)}</span></span>
      <button type="button" class="crumb-btn" id="crumbShareNodeBtn" style="margin-left:6px;">分享节点</button>
    `;
    document.getElementById("crumbBackNational")?.addEventListener("click", () =>
      mapRenderer?.goNational()
    );
    document.getElementById("crumbBackCluster")?.addEventListener("click", () =>
      mapRenderer?.enterCluster(ctx.activeClusterId)
    );
    document.getElementById("crumbShareNodeBtn")?.addEventListener("click", () =>
      openShareModal(state, { nodeId: n.id })
    );
    return;
  }

  bar.innerHTML = `
    <span class="crumb-label">全国 <strong class="tabular">${ctx.totalNodes || 30}</strong> 个乡建DAO官方节点 · 已入驻 <strong class="tabular">${ctx.totalMerchants || 0}</strong> 家真实商户 · 点击节点逐级浏览展览</span>
  `;
}

function renderSearchResults(rawQuery) {
  const box = document.getElementById("mapSearchResults");
  if (!box) return;
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  const matchedNodes = state.nodes
    .filter((n) =>
      `${n.name} ${n.shortName} ${n.province} ${n.city} ${n.clusterName || ""}`
        .toLowerCase()
        .includes(q)
    )
    .slice(0, 4);

  const matchedMerchants = state.merchants
    .filter((m) =>
      `${m.name} ${m.nodeName} ${m.nodeShort} ${m.address} ${m.ownerName} ${m.category} ${m.featuredItems || ""}`
        .toLowerCase()
        .includes(q)
    )
    .slice(0, 6);

  const items = [
    ...matchedNodes.map((n) => ({ type: "node", data: n })),
    ...matchedMerchants.map((m) => ({ type: "merchant", data: m })),
  ].slice(0, 8);

  if (!items.length) {
    box.hidden = false;
    box.innerHTML = `<div class="search-empty">未找到包含「${escapeHtml(rawQuery.trim())}」的节点或商户</div>`;
    return;
  }

  box.hidden = false;
  box.innerHTML = items
    .map((item) => {
      if (item.type === "node") {
        const n = item.data;
        const sub = n.merchantCount > 0 ? `${n.merchantCount} 家商户` : "待点亮";
        return `
          <button type="button" class="map-search-item" role="option" data-search-type="node" data-target-id="${escapeHtml(n.id)}">
            <span class="search-kind-tag kind-node">节点</span>
            <span class="search-item-body">
              <strong>${escapeHtml(n.shortName || n.name)}</strong>
              <span class="search-item-sub">${escapeHtml(n.province)} · ${escapeHtml(n.city)} · ${escapeHtml(sub)}</span>
            </span>
          </button>
        `;
      }
      const m = item.data;
      return `
        <button type="button" class="map-search-item" role="option" data-search-type="merchant" data-target-id="${escapeHtml(m.id)}">
          <span class="search-kind-tag kind-merchant">商户</span>
          <span class="search-item-body">
            <strong>${escapeHtml(m.name)}</strong>
            <span class="search-item-sub">${escapeHtml(m.category)} · ${escapeHtml(m.nodeShort || m.nodeName)}${m.address ? ` · ${escapeHtml(m.address)}` : ""}</span>
          </span>
        </button>
      `;
    })
    .join("");

  box.querySelectorAll(".map-search-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      box.hidden = true;
      if (btn.dataset.searchType === "node") {
        mapRenderer?.enterNode(btn.dataset.targetId);
      } else {
        const found = state.merchants.find((x) => x.id === btn.dataset.targetId);
        if (found) {
          mapRenderer?.focusMerchant(found, { openDetail: true });
        }
      }
    });
  });
}

function renderFavoritesModal() {
  const favList = state.merchants.filter((m) => state.favorites.has(m.id));
  const toolbar = document.getElementById("favoritesToolbar");
  const countEl = document.getElementById("favoritesModalCount");
  const filterBtn = document.getElementById("toggleFavMapFilterBtn");
  const listEl = document.getElementById("favoritesListContainer");

  if (countEl) countEl.textContent = String(favList.length);
  if (toolbar) toolbar.hidden = favList.length === 0;
  if (filterBtn) {
    filterBtn.textContent = state.onlyFavs ? "在地图显示全部节点与商户" : "仅在地图显示已收藏商户";
  }

  if (!favList.length) {
    listEl.innerHTML = `<div class="meta" style="padding:18px 0;">暂未收藏商户。在地图点开任意已入驻商户，点击右上角星标即可收藏。</div>`;
    return;
  }

  listEl.innerHTML = favList
    .map(
      (m) => `
      <div class="list-row">
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;font-weight:600;color:var(--ink);">${escapeHtml(m.name)}</div>
          <div class="meta">${escapeHtml(m.nodeShort || m.nodeName)}${m.address ? ` · ${escapeHtml(m.address)}` : ""}</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <button type="button" class="gold fav-visit-btn" data-merchant-id="${escapeHtml(m.id)}">查看商户</button>
          <button type="button" class="fav-remove-btn" data-merchant-id="${escapeHtml(m.id)}" aria-label="取消收藏 ${escapeHtml(m.name)}">${ico("close", "ico-xs")}</button>
        </div>
      </div>
    `
    )
    .join("");

  listEl.querySelectorAll(".fav-visit-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = state.merchants.find((x) => x.id === btn.dataset.merchantId);
      await closeDialog("favoritesDialog");
      if (target) {
        mapRenderer?.focusMerchant(target, { openDetail: true });
      }
    });
  });

  listEl.querySelectorAll(".fav-remove-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.favorites.delete(btn.dataset.merchantId);
      saveFavorites();
      renderFavoritesModal();
      syncUI();
    });
  });
}

function renderMutualAidShowcase() {
  const listEl = document.getElementById("mutualAidShowcaseList");
  if (!listEl) return;
  listEl.innerHTML = SHOWCASE_MUTUAL_AID_ITEMS.map(
    (item) => `
      <div class="list-row">
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="task-mode-badge ${item.mode === "online" ? "online" : "offline"}">${item.mode === "online" ? "线上远程" : "线下在地"}</span>
            <span class="task-tag">${escapeHtml(item.tag)}</span>
            <span class="meta">${escapeHtml(item.node)}</span>
          </div>
          <div class="task-title">${escapeHtml(item.title)}</div>
          <div class="task-perk">${escapeHtml(item.note)}</div>
        </div>
        <span class="status-tag">展示示例</span>
      </div>
    `
  ).join("");
}

function handleBlindBox() {
  const pool = getVisibleMerchants();
  if (!pool.length) {
    showToast("当前还没有已入驻的真实商户可供抽取，待首批节点商户导入后即刻开启");
    return;
  }
  if (mapRenderer?.isBlindBoxRunning) return;
  mapRenderer?.runBlindBoxSpotlight((picked) => {
    const quote = FORTUNE_QUOTES[Math.floor(Math.random() * FORTUNE_QUOTES.length)];
    const box = document.getElementById("fortuneCardBox");
    const iconName = resolveMerchantIconName(picked);
    box.innerHTML = `
      <div class="dialog-head" style="justify-content:center;border-bottom:none;padding-bottom:2px;">
        <h1 id="fortuneDialogTitle">${ico(iconName)}<span>${escapeHtml(picked.name)}</span></h1>
      </div>
      <div class="meta">${escapeHtml(picked.nodeShort || picked.nodeName)} · ${escapeHtml(picked.address || picked.category)}</div>
      <div class="fortune-stamp">全国乡集 · 寻访有缘</div>
      <p class="fortune-quote">「${escapeHtml(quote)}」</p>
      <div class="actions-row">
        <button type="button" id="closeFortuneOnlyBtn" autofocus>收下签文</button>
        <button type="button" class="gold" id="goFortuneMerchantBtn">查看商户展览 →</button>
      </div>
    `;
    document.getElementById("closeFortuneOnlyBtn").onclick = () => closeDialog("fortuneDialog");
    document.getElementById("goFortuneMerchantBtn").onclick = async () => {
      await closeDialog("fortuneDialog");
      openMerchantDetail(state, picked.id, {
        onToggleFavorite: toggleFavorite,
        onEditMerchant: () => openOnboardModal(state),
      });
    };
    openDialog("fortuneDialog");
  });
}

function bindNavigationPopover() {
  const trigger = document.getElementById("menuTriggerBtn");
  const panel = document.getElementById("navMenuPopover");
  const hasNativePopover = Object.hasOwn(HTMLElement.prototype, "popover");
  let hoverTimer = null;
  let openedByHoverAt = 0;

  const isOpen = () =>
    panel
      ? hasNativePopover
        ? panel.matches(":popover-open")
        : panel.hasAttribute("data-popover-open")
      : false;

  const showMenu = () => {
    clearTimeout(hoverTimer);
    if (!panel || isOpen()) return;
    if (hasNativePopover) {
      try {
        panel.showPopover({ source: trigger || undefined });
      } catch {}
    } else {
      panel.setAttribute("data-popover-open", "");
    }
  };

  const hideMenu = () => {
    clearTimeout(hoverTimer);
    if (!panel || !isOpen()) return;
    if (hasNativePopover) {
      try {
        panel.hidePopover();
      } catch {}
    } else {
      panel.removeAttribute("data-popover-open");
    }
  };

  if (trigger && panel) {
    if (hasNativePopover) {
      trigger.addEventListener("click", (e) => {
        if (e.detail > 0 && Date.now() - openedByHoverAt < 650 && isOpen()) {
          e.preventDefault();
        }
      });
    } else {
      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isOpen()) hideMenu();
        else showMenu();
      });
      document.addEventListener("click", (e) => {
        if (isOpen() && !panel.contains(e.target) && e.target !== trigger) hideMenu();
      });
    }
    const scheduleHide = () => {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(hideMenu, 180);
    };
    trigger.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse") return;
      if (!isOpen()) openedByHoverAt = Date.now();
      showMenu();
    });
    trigger.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") scheduleHide();
    });
    panel.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") clearTimeout(hoverTimer);
    });
    panel.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") scheduleHide();
    });
  }

  return { hideMenu };
}

async function init() {
  mapRenderer = new NationalMapRenderer({
    mapContainer: document.getElementById("leafletMap"),
    canvas: document.getElementById("mapCanvasSurface"),
    onSelectMerchant: (id) =>
      openMerchantDetail(state, id, {
        onToggleFavorite: toggleFavorite,
        onEditMerchant: () => openOnboardModal(state),
      }),
    onSelectNode: (node, nodeMerchants) => {
      if (!nodeMerchants.length) {
        showToast(`「${node.shortName || node.name}」节点筹备点亮中，欢迎本节点商户入驻`);
      }
    },
    onViewChange: renderBreadcrumb,
  });

  initDialogBehaviors({
    onDialogClosed: (id) => {
      if (id === "detailDialog") {
        state.selectedMerchantId = null;
        syncUI();
      }
    },
  });

  const { hideMenu } = bindNavigationPopover();

  bindAuthEvents(state, {
    onLogout: () => syncUI(),
    onLocateMyMerchant: (myMerchant) => {
      const found = state.merchants.find((m) => m.id === myMerchant.id);
      if (found) {
        mapRenderer?.focusMerchant(found, { openDetail: true });
      } else if (myMerchant.nodeId) {
        mapRenderer?.enterNode(myMerchant.nodeId);
      }
    },
  });

  bindMerchantAndShareEvents(state, {
    onDataChanged: async (merchantId) => {
      await Promise.all([refreshAuthSession(state), reloadBootstrapData()]);
      const target = state.merchants.find((m) => m.id === merchantId);
      if (target) {
        mapRenderer?.focusMerchant(target, { openDetail: true });
      }
    },
  });

  // 搜索框事件
  const searchInput = document.getElementById("mapSearchInput");
  const searchWrap = document.getElementById("mapSearchWrap");
  const searchResults = document.getElementById("mapSearchResults");
  searchInput?.addEventListener("input", () => renderSearchResults(searchInput.value));
  searchInput?.addEventListener("focus", () => {
    if (searchInput.value.trim()) renderSearchResults(searchInput.value);
  });
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && searchResults) {
      searchResults.hidden = true;
      searchInput.blur();
    } else if (e.key === "Enter" && searchResults && !searchResults.hidden) {
      const first = searchResults.querySelector(".map-search-item");
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });
  document.addEventListener("click", (e) => {
    if (searchResults && !searchResults.hidden && searchWrap && !searchWrap.contains(e.target)) {
      searchResults.hidden = true;
    }
  });

  // 顶部与导航目录按钮
  document.getElementById("blindBoxBtn")?.addEventListener("click", () => {
    hideMenu();
    handleBlindBox();
  });

  document.getElementById("openOnboardBtn")?.addEventListener("click", () => {
    hideMenu();
    if (state.session?.merchant) {
      openOnboardModal(state);
    } else {
      openQrStandeeModal(state);
    }
  });

  document.getElementById("openMutualAidBtn")?.addEventListener("click", () => {
    hideMenu();
    renderMutualAidShowcase();
    openDialog("mutualAidDialog");
  });

  document.getElementById("openFavsBtn")?.addEventListener("click", () => {
    hideMenu();
    renderFavoritesModal();
    openDialog("favoritesDialog");
  });

  document.getElementById("toggleFavMapFilterBtn")?.addEventListener("click", async () => {
    state.onlyFavs = !state.onlyFavs;
    syncUI();
    await closeDialog("favoritesDialog");
    showToast(state.onlyFavs ? "地图仅显示已收藏商户" : "已恢复显示全部节点与商户");
  });

  document.getElementById("clearFavFilterBtn")?.addEventListener("click", () => {
    state.onlyFavs = false;
    syncUI();
  });

  document.getElementById("openShareGlobalBtn")?.addEventListener("click", () => {
    hideMenu();
    openShareModal(state, {
      nodeId: state.mapView?.mode === "node" ? state.mapView.activeNode?.id : null,
    });
  });

  // 初始化并行拉取会话与地图节点/商户数据
  await Promise.all([refreshAuthSession(state), reloadBootstrapData()]);

  // 处理 URL 深链参数与 OAuth 回调状态（?merchant=... / ?node=... / ?mode=onboard / ?auth_status=...）
  const qs = new URLSearchParams(window.location.search);
  const mode = qs.get("mode");
  const targetMerchantId = qs.get("merchant");
  const targetNodeId = qs.get("node");
  const authStatus = qs.get("auth_status");
  const authError = qs.get("auth_error");
  const semiStatus = qs.get("semi_status");
  const semiError = qs.get("semi_error");

  if (mode === "onboard") {
    openOnboardModal(state, targetNodeId || "");
  } else if (targetMerchantId) {
    const found = state.merchants.find((m) => m.id === targetMerchantId);
    if (found) {
      mapRenderer?.focusMerchant(found, { openDetail: true });
    } else {
      showToast("未找到该商户或资料尚未公开上架");
    }
  } else if (targetNodeId) {
    mapRenderer?.enterNode(targetNodeId);
  }

  const restorePendingDrafts = () => {
    try {
      if (sessionStorage.getItem("xiangji_pending_onboard") === "1") {
        sessionStorage.removeItem("xiangji_pending_onboard");
        setTimeout(() => openOnboardModal(state), 240);
        return;
      }
      const rawDraft = sessionStorage.getItem("xiangji_pending_share");
      if (rawDraft) {
        sessionStorage.removeItem("xiangji_pending_share");
        const draft = JSON.parse(rawDraft);
        setTimeout(() => {
          openShareModal(state, {
            merchantId: draft.merchantId || null,
            nodeId: draft.nodeId || null,
            presetText: draft.text || "",
          });
          if (draft.idempotencyKey) state.pendingShareKey = draft.idempotencyKey;
        }, 240);
      }
    } catch {}
  };

  if (authStatus === "ok") {
    showToast("已登录并关联乡建DAO账号");
    window.history.replaceState({}, "", "/");
    restorePendingDrafts();
  } else if (semiStatus === "ok") {
    showToast("已登录并关联 Semi 数字身份");
    window.history.replaceState({}, "", "/");
    restorePendingDrafts();
  } else if (authError || semiError) {
    const code = authError || semiError;
    const msgMap = {
      db_not_configured: "尚未配置 PostgreSQL 数据库（DATABASE_URL），暂无法完成登录落库",
      not_configured: "服务端尚未配置对应 OAuth Client ID / Secret",
      access_denied: "已取消授权登录",
      invalid_state: "登录会话校验已过期，请重新发起登录",
      token_exchange_failed: "换取授权令牌失败，请核对密钥与回调地址",
    };
    showToast(msgMap[code] || `登录未完成：${code}`);
    window.history.replaceState({}, "", "/");
  }
}

init();
