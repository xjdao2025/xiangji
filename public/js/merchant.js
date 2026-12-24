// 商户线上展览详情、第三方店铺跳转/扫码、真实商户入驻编辑、展览名片海报与社区广场回流分享模块

import {
  apiJson,
  closeDialog,
  escapeHtml,
  getPublicOrigin,
  initInteractiveFormValidation,
  openDialog,
  showToast,
  uploadImageFile,
} from "./api.js";
import { renderAuthUI } from "./auth.js";
import { ico, resolveMerchantIconName } from "./icons.js";
import { drawQRToCanvas } from "./qrcode-mini.js";

const brandLogoImg = new Image();
brandLogoImg.src = "/art/xiangji-logo.png";

const MERCHANT_CATEGORIES = ["农产", "手作", "餐饮", "民宿", "空间", "其他"];

// 严格对齐《乡集商户信息收集表.xlsx》「线上店铺 → 平台」6 项下拉标准
const SHOP_PLATFORMS = [
  "淘宝",
  "微信小程序",
  "微店",
  "抖音",
  "有赞",
  "其他",
];

let onboardPhotosDraft = [];
let onboardShopsDraft = [];
let geoSearchTimer = null;
let geoSearchSeq = 0;
let formValidator = null;

// ====== 1. 商户线上展览详情页 + 第三方店铺外跳与二维码预览 ======
export function openMerchantDetail(state, merchantId, { onToggleFavorite, onEditMerchant } = {}) {
  state.selectedMerchantId = merchantId;
  const m = state.merchants.find((item) => item.id === merchantId);
  if (!m) return;

  const isFav = state.favorites.has(m.id);
  const isOwner = Boolean(state.session?.merchant?.id && state.session.merchant.id === m.id);
  const iconName = resolveMerchantIconName(m);
  const photos = Array.isArray(m.photos) && m.photos.length ? m.photos : m.coverPhoto ? [m.coverPhoto] : [];
  const shops = Array.isArray(m.shops) ? m.shops : [];

  const galleryHtml = photos.length
    ? `
      <div class="merchant-gallery ${photos.length > 1 ? "is-multi" : ""}">
        ${photos
          .map(
            (src, idx) => `
          <figure class="stall-plate">
            <img class="stall-plate-img" src="${escapeHtml(src)}" alt="${escapeHtml(m.name)} 展示照片 ${idx + 1}" loading="${idx === 0 ? "eager" : "lazy"}" />
          </figure>
        `
          )
          .join("")}
      </div>
    `
    : "";

  const metaFacts = [
    m.featuredItems ? `<div><strong>在售风物 / 服务：</strong>${escapeHtml(m.featuredItems)}</div>` : "",
    m.openHours ? `<div><strong>营业时间：</strong>${escapeHtml(m.openHours)}</div>` : "",
  ]
    .filter(Boolean)
    .join("");

  const shopsSectionHtml = shops.length
    ? `
      <section class="external-shops-section" aria-label="第三方线上店铺跳转">
        <div class="section-subhead">
          ${ico("bag", "ico-sm")}
          <span>线上店铺访问（跳转至第三方平台）</span>
        </div>
        <div class="divided-list">
          ${shops
            .map(
              (shop, idx) => `
            <div class="list-row shop-link-row">
              <div style="flex:1;min-width:0;">
                <div class="shop-platform-line">
                  <span class="booth-chip">${escapeHtml(shop.platform || "线上店铺")}</span>
                  ${shop.note ? `<span class="meta">${escapeHtml(shop.note)}</span>` : ""}
                </div>
                ${
                  shop.url
                    ? `<div class="meta shop-url-preview">${escapeHtml(shop.url)}</div>`
                    : `<div class="meta">提供店铺二维码 / 小程序码，扫码或微信内长按识别</div>`
                }
              </div>
              <div class="shop-row-actions">
                ${
                  shop.url
                    ? `<a class="button-link gold" href="${escapeHtml(shop.url)}" target="_blank" rel="noopener noreferrer">
                        <span>前往店铺 ↗</span>
                      </a>`
                    : ""
                }
                ${
                  shop.qrImageUrl
                    ? `<button type="button" class="${shop.url ? "" : "gold"} open-shop-qr-btn" data-shop-idx="${idx}">
                        ${ico("qr", "ico-xs")}
                        <span>店铺二维码</span>
                      </button>`
                    : ""
                }
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </section>
    `
    : "";

  const sheet = document.getElementById("detailSheet");
  sheet.innerHTML = `
    <div class="dialog-head">
      <div>
        <h1 id="detailDialogTitle">${ico(iconName)}<span>${escapeHtml(m.name)}</span></h1>
        <div class="stall-meta-row">
          <span class="booth-chip">${escapeHtml(m.nodeShort || m.nodeName || "乡建节点")}</span>
          <span class="status-tag">${escapeHtml(m.category || "在地商户")}</span>
        </div>
        <div class="stall-address-line">
          地址：${escapeHtml(m.address || `${m.province || ""}${m.city || ""}`)}
        </div>
        ${
          m.phone
            ? `<div class="stall-contact-line">联系电话：<a class="contact-phone-link tabular" href="tel:${escapeHtml(m.phone.replace(/[^0-9+]/g, ""))}">${escapeHtml(m.phone)}</a></div>`
            : ""
        }
        <div class="meta" style="margin-top:2px;">
          主理人：${escapeHtml(m.ownerName || "乡建伙伴")}
        </div>
      </div>
      <div class="dialog-head-actions">
        <button type="button" class="fav-star-btn ${isFav ? "active" : ""}" id="favMerchantBtn" aria-label="${isFav ? "取消收藏商户" : "收藏商户"}" aria-pressed="${isFav}" title="${isFav ? "已收藏，点击取消" : "收藏商户"}">
          ${ico(isFav ? "star-filled" : "star")}
        </button>
        <button type="button" class="icon-close-btn" id="closeDetailBtn" aria-label="关闭商户详情" autofocus>
          ${ico("close")}
        </button>
      </div>
    </div>

    ${galleryHtml}

    <p class="stall-story">${escapeHtml(m.story)}</p>

    ${metaFacts ? `<div class="guide-note"><div>${metaFacts}</div></div>` : ""}

    ${shopsSectionHtml}

    <div class="actions-row" style="margin-top:18px;">
      <button type="button" class="gold" id="detailShareSquareBtn">
        ${ico("megaphone", "ico-sm")}
        <span>分享到乡建DAO社区广场</span>
      </button>
      <button type="button" id="detailPosterBtn">
        ${ico("qr", "ico-sm")}
        <span>生成展览名片海报</span>
      </button>
      ${
        isOwner
          ? `<button type="button" class="primary" id="detailEditMineBtn">
              <span>编辑商户资料</span>
            </button>`
          : ""
      }
    </div>
  `;

  document.getElementById("closeDetailBtn").onclick = () => closeDialog("detailDialog");

  document.getElementById("favMerchantBtn").onclick = () => {
    onToggleFavorite?.(m.id);
    const nowFav = state.favorites.has(m.id);
    const btn = document.getElementById("favMerchantBtn");
    if (btn) {
      btn.classList.toggle("active", nowFav);
      btn.setAttribute("aria-pressed", String(nowFav));
      btn.setAttribute("aria-label", nowFav ? "取消收藏商户" : "收藏商户");
      btn.innerHTML = ico(nowFav ? "star-filled" : "star");
    }
  };

  sheet.querySelectorAll(".open-shop-qr-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const shop = shops[Number(btn.dataset.shopIdx)];
      if (!shop?.qrImageUrl) return;
      openExternalShopQrModal(m, shop);
    });
  });

  document.getElementById("detailShareSquareBtn").onclick = async () => {
    await closeDialog("detailDialog");
    openShareModal(state, { merchantId: m.id });
  };

  document.getElementById("detailPosterBtn").onclick = () => {
    drawMerchantPoster(state, m);
    openDialog("posterDialog");
  };

  document.getElementById("detailEditMineBtn")?.addEventListener("click", async () => {
    await closeDialog("detailDialog");
    onEditMerchant?.();
  });

  openDialog("detailDialog");
}

function openExternalShopQrModal(merchant, shop) {
  const title = document.getElementById("shopQrDialogTitle");
  const img = document.getElementById("shopQrImg");
  const note = document.getElementById("shopQrNote");
  const link = document.getElementById("shopQrOpenLink");

  if (title) title.textContent = `${merchant.name} · ${shop.platform || "线上店铺"}`;
  if (img) {
    img.src = shop.qrImageUrl;
    img.alt = `${merchant.name} ${shop.platform || ""} 二维码`;
  }
  if (note) {
    note.textContent = shop.note || "请使用对应平台扫码，或在微信内长按识别二维码访问店铺";
  }
  if (link) {
    if (shop.url) {
      link.href = shop.url;
      link.hidden = false;
    } else {
      link.hidden = true;
      link.removeAttribute("href");
    }
  }
  openDialog("shopQrDialog");
}

// ====== 2. 商户扫码入驻名片 ======
export function openQrStandeeModal(state) {
  const pubOrigin = getPublicOrigin(state.session?.publicSiteUrl);
  const onboardUrl = `${pubOrigin}/?mode=onboard`;
  const urlEl = document.getElementById("onboardDirectUrl");
  if (urlEl) urlEl.textContent = onboardUrl;

  const canvas = document.getElementById("onboardQrCanvas");
  if (canvas) {
    drawQRToCanvas(canvas, onboardUrl, {
      pixelSize: 240,
      margin: 3,
      darkColor: "#1d2d23",
      lightColor: "#ffffff",
    });
  }
  openDialog("qrStandeeDialog");
}

export function downloadStandeeImage(state) {
  const pubOrigin = getPublicOrigin(state.session?.publicSiteUrl);
  const onboardUrl = `${pubOrigin}/?mode=onboard`;
  const out = document.createElement("canvas");
  out.width = 720;
  out.height = 960;
  const ctx = out.getContext("2d");

  ctx.fillStyle = "#f5f2ea";
  ctx.fillRect(0, 0, 720, 960);
  ctx.strokeStyle = "#355441";
  ctx.lineWidth = 5;
  ctx.strokeRect(28, 28, 664, 904);
  ctx.strokeStyle = "#c98f36";
  ctx.lineWidth = 1.8;
  ctx.strokeRect(40, 40, 640, 880);

  ctx.fillStyle = "#263f30";
  ctx.font = 'bold 40px "Noto Serif SC", "Songti SC", serif';
  ctx.textAlign = "center";
  ctx.fillText("乡集 · 节点商户入驻邀请", 360, 130);

  ctx.fillStyle = "#495b4e";
  ctx.font = "21px sans-serif";
  ctx.fillText("全国 30 乡建节点线上信息展览 · 第三方店铺直连导流", 360, 178);

  const qrTemp = document.createElement("canvas");
  drawQRToCanvas(qrTemp, onboardUrl, {
    pixelSize: 430,
    margin: 3,
    darkColor: "#1d2d23",
    lightColor: "#ffffff",
  });
  ctx.drawImage(qrTemp, 145, 232, 430, 430);

  ctx.fillStyle = "#263f30";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("手机扫码填写商户展览资料与定位", 360, 736);

  ctx.fillStyle = "#633f0b";
  ctx.font = "19px sans-serif";
  ctx.fillText("支持挂载淘宝、微信小程序、微店等自有线上店铺链接与二维码", 360, 780);

  ctx.fillStyle = "#495b4e";
  ctx.font = "15px monospace";
  ctx.fillText(onboardUrl, 360, 845);

  if (brandLogoImg.complete && brandLogoImg.naturalWidth > 0) {
    ctx.drawImage(brandLogoImg, 64, 66, 52, 52);
  }

  const a = document.createElement("a");
  a.download = "乡集-节点商户入驻邀请码.png";
  a.href = out.toDataURL("image/png");
  a.click();
}

// ====== 3. 真实商户入驻与资料编辑 ======
function setPhotosErrorVisible(visible) {
  const errEl = document.getElementById("fPhotosError");
  if (errEl) errEl.classList.toggle("is-visible", Boolean(visible));
}

function renderOnboardPhotos() {
  const box = document.getElementById("fPhotosList");
  if (!box) return;
  if (onboardPhotosDraft.length > 0) {
    setPhotosErrorVisible(false);
  }
  if (!onboardPhotosDraft.length) {
    box.innerHTML = `<span class="meta">暂未上传实拍照片（必填 1–3 张，第 1 张作为主封面）</span>`;
    return;
  }
  box.innerHTML = onboardPhotosDraft
    .map(
      (url, idx) => `
      <div class="uploaded-photo-chip">
        <img src="${escapeHtml(url)}" alt="已上传展示图 ${idx + 1}" width="72" height="50" />
        <span class="meta">${idx === 0 ? "主封面" : `图 ${idx + 1}`}</span>
        <button type="button" class="text-link-btn danger-link" data-remove-photo="${idx}">移除</button>
      </div>
    `
    )
    .join("");

  box.querySelectorAll("[data-remove-photo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      onboardPhotosDraft.splice(Number(btn.dataset.removePhoto), 1);
      renderOnboardPhotos();
    });
  });
}

function renderOnboardShops() {
  const box = document.getElementById("onboardShopsList");
  if (!box) return;
  if (!onboardShopsDraft.length) {
    box.innerHTML = `<div class="meta">暂未添加外部线上店铺。如有淘宝、微信小程序、微店等，可点右上角「+ 添加线上店铺」。</div>`;
    return;
  }

  box.innerHTML = onboardShopsDraft
    .map(
      (shop, idx) => `
      <div class="shop-draft-row" data-shop-row="${idx}">
        <div class="shop-draft-top">
          <select data-shop-field="platform" data-shop-idx="${idx}" aria-label="线上店铺 ${idx + 1} 平台">
            ${SHOP_PLATFORMS.map(
              (p) => `<option value="${escapeHtml(p)}" ${shop.platform === p ? "selected" : ""}>${escapeHtml(p)}</option>`
            ).join("")}
          </select>
          <input
            type="url"
            data-shop-field="url"
            data-shop-idx="${idx}"
            value="${escapeHtml(shop.url || "")}"
            placeholder="店铺网页链接（如 https://...，小程序可留空）"
            aria-label="线上店铺 ${idx + 1} 链接"
          />
          <button type="button" class="text-link-btn danger-link" data-remove-shop="${idx}">移除</button>
        </div>
        <div class="shop-draft-bottom">
          <label class="photo-upload-btn compact">
            ${ico("qr", "ico-xs")}
            <span>${shop.qrImageUrl ? "更换店铺二维码" : "上传店铺二维码 / 小程序码"}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-shop-qr-file="${idx}" />
          </label>
          ${
            shop.qrImageUrl
              ? `<span class="status-tag">${ico("check", "ico-xs")}<span>已上传二维码</span></span>`
              : `<span class="meta">链接与二维码至少填一项</span>`
          }
          <input
            type="text"
            data-shop-field="note"
            data-shop-idx="${idx}"
            value="${escapeHtml(shop.note || "")}"
            maxlength="60"
            placeholder="补充说明（选填）"
            aria-label="线上店铺 ${idx + 1} 备注"
          />
        </div>
      </div>
    `
    )
    .join("");

  box.querySelectorAll("[data-shop-field]").forEach((el) => {
    el.addEventListener("input", () => {
      const idx = Number(el.dataset.shopIdx);
      const field = el.dataset.shopField;
      if (onboardShopsDraft[idx]) {
        onboardShopsDraft[idx][field] = el.value;
      }
    });
  });

  box.querySelectorAll("[data-remove-shop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      onboardShopsDraft.splice(Number(btn.dataset.removeShop), 1);
      renderOnboardShops();
    });
  });

  box.querySelectorAll("[data-shop-qr-file]").forEach((inp) => {
    inp.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      const idx = Number(inp.dataset.shopQrFile);
      if (!file || !onboardShopsDraft[idx]) return;
      try {
        showToast("正在上传店铺二维码…");
        const url = await uploadImageFile(file, { maxSide: 900, quality: 0.9 });
        onboardShopsDraft[idx].qrImageUrl = url;
        renderOnboardShops();
        showToast("店铺二维码已上传");
      } catch (err) {
        showToast(err.message || "二维码上传失败");
      } finally {
        inp.value = "";
      }
    });
  });
}

function populateNodeSelect(nodes, preferredNodeId = "") {
  const select = document.getElementById("fNodeId");
  if (!select) return;
  select.replaceChildren();
  for (const n of nodes) {
    select.add(new Option(`${n.province} · ${n.name}`, n.id));
  }
  if (preferredNodeId && nodes.some((n) => n.id === preferredNodeId)) {
    select.value = preferredNodeId;
  } else if (nodes.length) {
    select.value = nodes[0].id;
  }
}

function gcj02ToWgs84Client(lng, lat) {
  const PI = Math.PI;
  const a = 6378245.0;
  const ee = 0.006693421622965943;
  const transformLat = (x, y) => {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x, y) => {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x * PI) / 30.0)) * 2.0) / 3.0;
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

function parseClientCoordinate(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const amapMatch = s.match(/(?:position|location|lnglat)=([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i);
  if (amapMatch) {
    const lng = Number(amapMatch[1]);
    const lat = Number(amapMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return gcj02ToWgs84Client(lng, lat);
    }
  }
  const qqMatch = s.match(/(?:coord:|center=)([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i);
  if (qqMatch) {
    const lat = Number(qqMatch[1]);
    const lng = Number(qqMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return gcj02ToWgs84Client(lng, lat);
    }
  }
  const plain = s.match(/^([+-]?\d{1,3}\.\d+)\s*[,，\s]\s*([+-]?\d{1,3}\.\d+)$/);
  if (plain) {
    const a = Number(plain[1]);
    const b = Number(plain[2]);
    if (a >= 15 && a <= 55 && b >= 70 && b <= 138) return { lat: +a.toFixed(6), lng: +b.toFixed(6) };
    if (b >= 15 && b <= 55 && a >= 70 && a <= 138) return { lat: +b.toFixed(6), lng: +a.toFixed(6) };
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: +a.toFixed(6), lng: +b.toFixed(6) };
  }
  return null;
}

function setSelectedGeo(state, geo) {
  state.selectedGeo = geo || null;
  const hint = document.getElementById("selectedGeoHint");
  if (!hint) return;
  if (geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lng))) {
    hint.innerHTML = `<span style="color:var(--moss-dark);font-weight:600;">已确认定位坐标：${escapeHtml(geo.name || geo.address || "经纬度坐标")}（${Number(geo.lat).toFixed(4)}°N, ${Number(geo.lng).toFixed(4)}°E）</span>`;
  } else {
    hint.textContent = "可通过上方「搜索定位」选取候选地点，或直接粘贴高德/微信定位链接及「纬度, 经度」。";
  }
}

async function searchOnboardGeo(state, query, { silent = false } = {}) {
  const q = String(query || "").trim();
  const box = document.getElementById("geoSearchResults");
  if (!box) return;
  if (q.length < 2) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  const seq = ++geoSearchSeq;
  if (!silent) {
    box.hidden = false;
    box.innerHTML = `<div class="geo-result-empty">正在检索地址坐标…</div>`;
  }

  const { ok, data } = await apiJson(`/api/geocode?q=${encodeURIComponent(q)}`);
  if (seq !== geoSearchSeq) return;
  const results = ok && Array.isArray(data?.results) ? data.results : [];
  if (!results.length) {
    box.hidden = false;
    box.innerHTML = `<div class="geo-result-empty">未找到匹配地点，请补充省市县或乡镇关键词重试</div>`;
    return;
  }

  box.hidden = false;
  box.innerHTML = results
    .map(
      (item, idx) => `
      <button type="button" class="geo-result-item" data-geo-idx="${idx}">
        <strong>${escapeHtml(item.name)}</strong>
        <span>${escapeHtml(item.address || `${item.region || ""}${item.city || ""}`)} · ${Number(item.lat).toFixed(4)}°N, ${Number(item.lng).toFixed(4)}°E</span>
      </button>
    `
    )
    .join("");

  box.querySelectorAll(".geo-result-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const picked = results[Number(btn.dataset.geoIdx)];
      if (!picked) return;
      const locInput = document.getElementById("fLocation");
      if (locInput && !locInput.value.trim()) {
        locInput.value = picked.address || picked.name || q;
      }
      const locRawInput = document.getElementById("fLocationRaw");
      if (locRawInput) {
        locRawInput.value = `${Number(picked.lat).toFixed(6)}, ${Number(picked.lng).toFixed(6)}`;
        locRawInput.classList.remove("user-invalid-fallback");
        locRawInput.setAttribute("aria-invalid", "false");
      }
      setSelectedGeo(state, picked);
      box.hidden = true;
    });
  });
}

export async function openOnboardModal(state, preferredNodeId = "") {
  const isLoggedIn = Boolean(state.session?.loggedIn);
  const loginGate = document.getElementById("onboardLoginGate");
  if (loginGate) loginGate.hidden = isLoggedIn;

  formValidator?.resetValidation();

  let mine = null;
  if (isLoggedIn && state.session?.merchant?.id) {
    const res = await apiJson("/api/merchants/mine");
    if (res.ok && res.data?.merchant) {
      mine = res.data.merchant;
    }
  }

  const titleEl = document.getElementById("onboardDialogTitle");
  const submitTxt = document.getElementById("submitMerchantBtnText");
  populateNodeSelect(state.nodes, mine?.nodeId || preferredNodeId);

  if (mine) {
    if (titleEl) titleEl.textContent = "编辑商户展览资料";
    if (submitTxt) submitTxt.textContent = "保存资料更新";
    document.getElementById("fName").value = mine.name || "";
    document.getElementById("fOwner").value = mine.ownerName || "";
    document.getElementById("fCat").value = MERCHANT_CATEGORIES.includes(mine.category)
      ? mine.category
      : "农产";
    document.getElementById("fPhone").value = mine.phone || "";
    document.getElementById("fPhonePublic").checked = Boolean(mine.phonePublic);
    document.getElementById("fLocation").value = mine.address || "";
    document.getElementById("fLocationRaw").value =
      mine.locationRaw || `${Number(mine.lat).toFixed(6)}, ${Number(mine.lng).toFixed(6)}`;
    document.getElementById("fFeaturedItems").value = mine.featuredItems || "";
    document.getElementById("fOpenHours").value = mine.openHours || "";
    document.getElementById("fStory").value = mine.story || "";
    document.getElementById("fRemark").value = mine.remark || "";
    document.getElementById("fPublicConsent").checked = mine.publicConsent !== false;
    setSelectedGeo(state, {
      name: mine.address,
      address: mine.address,
      lat: mine.lat,
      lng: mine.lng,
    });
    onboardPhotosDraft = Array.isArray(mine.photos) ? [...mine.photos] : [];
    onboardShopsDraft = Array.isArray(mine.shops) ? mine.shops.map((s) => ({ ...s })) : [];
  } else {
    if (titleEl) titleEl.textContent = "节点商户入驻";
    if (submitTxt) submitTxt.textContent = "提交入驻并点亮坐标";
    document.getElementById("onboardForm")?.reset();
    populateNodeSelect(state.nodes, preferredNodeId);
    setSelectedGeo(state, null);
    onboardPhotosDraft = [];
    onboardShopsDraft = [];
  }
  setPhotosErrorVisible(false);

  renderOnboardPhotos();
  renderOnboardShops();
  openDialog("onboardDialog");
}

// ====== 4. 确定性宣纸展览名片海报 ======
function wrapCanvasLines(ctx, text, maxWidth) {
  const chars = [...String(text || "")];
  const lines = [];
  let line = "";
  for (const ch of chars) {
    if (ch === "\n") {
      if (line) lines.push(line);
      line = "";
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function drawMerchantPoster(state, merchant) {
  const canvas = document.getElementById("posterCanvas");
  if (!canvas || !merchant) return;
  const ctx = canvas.getContext("2d");
  const W = 720;
  const H = 1000;
  canvas.width = W;
  canvas.height = H;

  ctx.fillStyle = "#f6f3ea";
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "#355441";
  ctx.lineWidth = 5;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = "#c98f36";
  ctx.lineWidth = 1.8;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  if (brandLogoImg.complete && brandLogoImg.naturalWidth > 0) {
    ctx.drawImage(brandLogoImg, 68, 66, 44, 44);
  }
  ctx.fillStyle = "#263f30";
  ctx.font = 'bold 22px "Noto Serif SC", "Songti SC", serif';
  ctx.fillText(
    "乡集 · 全国乡建节点商户线上展览名片",
    brandLogoImg.complete && brandLogoImg.naturalWidth > 0 ? 122 : 68,
    96
  );

  ctx.fillStyle = "#e4ece5";
  ctx.fillRect(68, 128, 480, 42);
  ctx.fillStyle = "#263f30";
  ctx.font = "600 18px sans-serif";
  ctx.fillText(`所属节点：${merchant.nodeShort || merchant.nodeName || "乡建DAO节点"}`, 84, 155);

  ctx.fillStyle = "#1d2d23";
  ctx.font = 'bold 44px "Noto Serif SC", "Songti SC", serif';
  ctx.fillText(merchant.name.slice(0, 13), 68, 244);

  ctx.fillStyle = "#c98f36";
  ctx.fillRect(68, 272, 150, 4);
  ctx.fillStyle = "#495b4e";
  ctx.font = "18px sans-serif";
  ctx.fillText(
    `主理人：${merchant.ownerName || "乡建伙伴"}  |  类别：${merchant.category}  |  ${(merchant.address || "").slice(0, 18)}`,
    68,
    312
  );

  ctx.fillStyle = "#24382c";
  ctx.font = '25px "Noto Serif SC", "Songti SC", serif';
  const lines = wrapCanvasLines(ctx, merchant.story, W - 136);
  let ty = 378;
  lines.slice(0, 7).forEach((ln) => {
    ctx.fillText(ln, 68, ty);
    ty += 42;
  });

  if (merchant.featuredItems) {
    ctx.fillStyle = "#633f0b";
    ctx.font = "600 19px sans-serif";
    ctx.fillText(`在售风物：${merchant.featuredItems.slice(0, 28)}`, 68, 688);
  }

  ctx.fillStyle = "#263f30";
  ctx.fillRect(68, 722, W - 136, 204);

  const pubOrigin = getPublicOrigin(state.session?.publicSiteUrl);
  const merchantUrl = `${pubOrigin}/?merchant=${encodeURIComponent(merchant.id)}`;
  const qrCanvas = document.createElement("canvas");
  drawQRToCanvas(qrCanvas, merchantUrl, {
    pixelSize: 152,
    margin: 2,
    darkColor: "#1d2d23",
    lightColor: "#ffffff",
  });
  ctx.drawImage(qrCanvas, W - 240, 748, 152, 152);

  ctx.fillStyle = "#fdfaf2";
  ctx.font = 'bold 25px "Noto Serif SC", "Songti SC", serif';
  ctx.fillText("扫码查看商户线上展览主页", 94, 780);
  ctx.fillStyle = "#f2d399";
  ctx.font = "18px sans-serif";
  ctx.fillText("了解在地故事 · 直达商户线上店铺", 94, 822);
  ctx.fillStyle = "rgba(255,255,255,0.84)";
  ctx.font = "16px sans-serif";
  ctx.fillText("全国乡建DAO节点与商户长期连接网络", 94, 862);
}

// ====== 5. 分享动态至乡建DAO社区广场（自动携带《乡集》回跳直达链接） ======
export function openShareModal(state, { merchantId = null, nodeId = null, presetText = "" } = {}) {
  state.sharingTarget = { merchantId, nodeId };
  state.pendingShareKey = "";
  const publishedBox = document.getElementById("sharePublishedBox");
  if (publishedBox) {
    publishedBox.hidden = true;
    publishedBox.innerHTML = "";
  }
  renderAuthUI(state);

  const pubOrigin = getPublicOrigin(state.session?.publicSiteUrl);
  const merchant = merchantId ? state.merchants.find((m) => m.id === merchantId) : null;
  const node = nodeId ? state.nodes.find((n) => n.id === nodeId) : null;

  let deepLink = `${pubOrigin}/`;
  let defaultCopy = `正在浏览《乡集》全国 30 个乡建DAO节点线上展览，认识各地扎根乡土的主理人与在地风物：\n${deepLink}`;
  let targetLabel = "关联链接：《乡集》全国节点总览";

  if (merchant) {
    deepLink = `${pubOrigin}/?merchant=${encodeURIComponent(merchant.id)}`;
    defaultCopy = `在《乡集》看到了「${merchant.nodeShort || merchant.nodeName}」节点的商户【${merchant.name}】：${merchant.story.slice(0, 72)} 欢迎点开直达展览页交流：\n${deepLink}`;
    targetLabel = `关联商户：${merchant.name}（${merchant.nodeShort || merchant.nodeName}）`;
  } else if (node) {
    deepLink = `${pubOrigin}/?node=${encodeURIComponent(node.id)}`;
    defaultCopy = `在《乡集》关注乡建DAO官方节点【${node.name}】：${node.description.slice(0, 76)} 点击链接直达该节点地图：\n${deepLink}`;
    targetLabel = `关联节点：${node.name}`;
  }

  const input = document.getElementById("shareTextInput");
  if (input) {
    input.value = presetText || defaultCopy;
    document.getElementById("shareCharCount").textContent = `${[...input.value].length} / 300`;
  }

  const linkedBox = document.getElementById("shareLinkedTargetBox");
  if (linkedBox) {
    linkedBox.hidden = false;
    linkedBox.innerHTML = `
      <div style="font-weight:600;color:var(--moss-dark);margin-bottom:2px;">${escapeHtml(targetLabel)}</div>
      <div class="meta">发布时将自动携带回跳链接：<code>${escapeHtml(deepLink)}</code></div>
    `;
  }

  openDialog("shareDialog");
}

export function bindMerchantAndShareEvents(state, { onDataChanged } = {}) {
  formValidator = initInteractiveFormValidation(document.getElementById("onboardForm"));

  // 详细地址检索 & 经纬度/地图分享链接直接解析
  const locInput = document.getElementById("fLocation");
  const locRawInput = document.getElementById("fLocationRaw");

  document.getElementById("searchGeoBtn")?.addEventListener("click", () => {
    searchOnboardGeo(state, locInput?.value || "", { silent: false });
  });
  locInput?.addEventListener("input", () => {
    clearTimeout(geoSearchTimer);
    const val = locInput.value.trim();
    if (val.length >= 2) {
      geoSearchTimer = setTimeout(() => searchOnboardGeo(state, val, { silent: true }), 420);
    } else {
      const box = document.getElementById("geoSearchResults");
      if (box) box.hidden = true;
    }
  });
  locInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      searchOnboardGeo(state, locInput.value, { silent: false });
    }
  });

  const applyLocationRawInput = async ({ triggerRemoteSearch = false } = {}) => {
    const val = locRawInput?.value.trim() || "";
    if (!val) {
      setSelectedGeo(state, null);
      return;
    }
    const parsed = parseClientCoordinate(val);
    if (parsed) {
      setSelectedGeo(state, {
        name: "经纬度定位",
        address: locInput?.value.trim() || val,
        lat: parsed.lat,
        lng: parsed.lng,
      });
      return;
    }
    if (triggerRemoteSearch) {
      await searchOnboardGeo(state, val, { silent: false });
    }
  };

  locRawInput?.addEventListener("input", () => {
    const parsed = parseClientCoordinate(locRawInput.value);
    if (parsed) {
      setSelectedGeo(state, {
        name: "经纬度定位",
        address: locInput?.value.trim() || locRawInput.value.trim(),
        lat: parsed.lat,
        lng: parsed.lng,
      });
    } else {
      setSelectedGeo(state, null);
    }
  });
  locRawInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyLocationRawInput({ triggerRemoteSearch: true });
    }
  });
  document.getElementById("parseCoordBtn")?.addEventListener("click", () => {
    applyLocationRawInput({ triggerRemoteSearch: true });
  });

  // 上传商户展示照片（1–3 张）
  const photosInput = document.getElementById("fPhotosInput");
  photosInput?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    if (onboardPhotosDraft.length + files.length > 3) {
      showToast("每家商户最多上传 3 张展示照片");
      photosInput.value = "";
      return;
    }
    try {
      showToast("正在上传展示照片…");
      for (const file of files) {
        const url = await uploadImageFile(file);
        onboardPhotosDraft.push(url);
      }
      renderOnboardPhotos();
      showToast("展示照片已上传");
    } catch (err) {
      showToast(err.message || "照片上传失败");
    } finally {
      photosInput.value = "";
    }
  });

  // 动态添加外部线上店铺
  document.getElementById("addShopRowBtn")?.addEventListener("click", () => {
    if (onboardShopsDraft.length >= 6) {
      showToast("最多可添加 6 个外部线上店铺");
      return;
    }
    onboardShopsDraft.push({ platform: "淘宝", url: "", qrImageUrl: "", note: "" });
    renderOnboardShops();
  });

  // 提交商户入驻 / 修改
  document.getElementById("onboardForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.session?.loggedIn) {
      showToast("请先登录数字身份后再提交商户资料");
      return;
    }

    // 若用户直接粘贴了经纬度或含坐标的地图链接但尚未触发解析，先即时同步一次
    if ((!state.selectedGeo || !Number.isFinite(Number(state.selectedGeo.lat))) && locRawInput?.value) {
      const parsed = parseClientCoordinate(locRawInput.value);
      if (parsed) {
        setSelectedGeo(state, {
          name: "经纬度定位",
          address: locInput?.value.trim() || locRawInput.value.trim(),
          lat: parsed.lat,
          lng: parsed.lng,
        });
      }
    }

    const formOk = formValidator.validateAll();
    const photosOk = onboardPhotosDraft.length >= 1;
    setPhotosErrorVisible(!photosOk);

    if (!formOk) {
      showToast("请检查并补全标红的必填信息");
      return;
    }
    if (!state.selectedGeo || !Number.isFinite(Number(state.selectedGeo.lat))) {
      showToast("请点击「搜索定位」选取候选地点，或在「位置定位」中粘贴有效的经纬度坐标");
      locRawInput?.focus();
      return;
    }
    if (!photosOk) {
      showToast("请至少上传 1 张商户实拍照片（最多 3 张，第 1 张为封面）");
      document.querySelector('label[for="fPhotosInput"].photo-upload-btn')?.scrollIntoView({ block: "nearest" });
      return;
    }

    const activeShops = [];
    for (const s of onboardShopsDraft) {
      const platform = String(s.platform || "").trim();
      const url = String(s.url || "").trim();
      const qrImageUrl = String(s.qrImageUrl || "").trim();
      const note = String(s.note || "").trim();
      if (!url && !qrImageUrl && !note) {
        showToast(`已添加的「${platform || "线上店铺"}」请至少填写店铺链接或上传二维码（如无需添加请点移除）`);
        return;
      }
      if (!url && !qrImageUrl) {
        showToast(`「${platform}」的店铺链接和二维码图片至少需提供一项`);
        return;
      }
      if (url && !/^https?:\/\//i.test(url)) {
        showToast(`「${platform}」店铺链接须以 http:// 或 https:// 开头`);
        return;
      }
      activeShops.push({ platform, url, qrImageUrl, note });
    }

    const submitBtn = document.getElementById("submitMerchantBtn");
    if (submitBtn) submitBtn.disabled = true;
    try {
      const payload = {
        nodeId: document.getElementById("fNodeId").value,
        name: document.getElementById("fName").value.trim(),
        ownerName: document.getElementById("fOwner").value.trim(),
        category: document.getElementById("fCat").value,
        phone: document.getElementById("fPhone").value.trim(),
        phonePublic: document.getElementById("fPhonePublic").checked,
        publicConsent: document.getElementById("fPublicConsent").checked,
        address: document.getElementById("fLocation").value.trim(),
        locationRaw: document.getElementById("fLocationRaw").value.trim(),
        featuredItems: document.getElementById("fFeaturedItems").value.trim(),
        openHours: document.getElementById("fOpenHours").value.trim(),
        story: document.getElementById("fStory").value.trim(),
        remark: document.getElementById("fRemark").value.trim(),
        photos: onboardPhotosDraft,
        shops: activeShops,
        lat: Number(state.selectedGeo.lat),
        lng: Number(state.selectedGeo.lng),
      };

      const { ok, data } = await apiJson("/api/merchants", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!ok || !data?.ok) {
        showToast(data?.error || "保存失败，请检查填写内容");
        return;
      }

      await closeDialog("onboardDialog");
      await onDataChanged?.(data.merchantId);
      showToast("商户展览资料已保存并点亮地图坐标");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("onboardGoLoginBtn")?.addEventListener("click", async () => {
    try {
      sessionStorage.setItem("xiangji_pending_onboard", "1");
    } catch {}
    await closeDialog("onboardDialog");
    openDialog("loginDialog");
  });

  document.getElementById("downloadStandeeBtn")?.addEventListener("click", () =>
    downloadStandeeImage(state)
  );
  document.getElementById("jumpToOnboardBtn")?.addEventListener("click", async () => {
    await closeDialog("qrStandeeDialog");
    openOnboardModal(state);
  });

  document.getElementById("downloadPosterBtn")?.addEventListener("click", () => {
    const canvas = document.getElementById("posterCanvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.download = "乡集-商户线上展览名片.png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  });

  // 分享到乡建DAO社区广场
  document.getElementById("shareTextInput")?.addEventListener("input", (e) => {
    document.getElementById("shareCharCount").textContent = `${[...e.target.value].length} / 300`;
  });

  document.getElementById("shareReloginBtn")?.addEventListener("click", () => {
    const text = document.getElementById("shareTextInput")?.value || "";
    try {
      sessionStorage.setItem(
        "xiangji_pending_share",
        JSON.stringify({
          text,
          merchantId: state.sharingTarget?.merchantId || null,
          nodeId: state.sharingTarget?.nodeId || null,
          idempotencyKey: state.pendingShareKey || "",
        })
      );
    } catch {}
    window.location.href = "/auth/xjdao/start";
  });

  document.getElementById("confirmShareBtn")?.addEventListener("click", async () => {
    const text = document.getElementById("shareTextInput")?.value.trim() || "";
    if (!text) {
      showToast("请输入要发布的动态正文");
      return;
    }
    if (!state.pendingShareKey) {
      state.pendingShareKey =
        globalThis.crypto?.randomUUID?.() || `xj-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }
    const btn = document.getElementById("confirmShareBtn");
    if (btn) btn.disabled = true;
    try {
      const { ok, data } = await apiJson("/api/posts/share", {
        method: "POST",
        body: JSON.stringify({
          text,
          merchantId: state.sharingTarget?.merchantId || null,
          nodeId: state.sharingTarget?.nodeId || null,
          idempotencyKey: state.pendingShareKey,
        }),
      });

      if (data?.needsReauth) {
        if (state.session) {
          state.session.canPostToSquare = false;
          if (data.reason === "token_expired") state.session.xjdaoTokenExpired = true;
        }
        renderAuthUI(state);
        showToast(data.error || "请重新授权乡建DAO发帖权限");
        return;
      }
      if (!ok || !data?.ok) {
        showToast(data?.error || "发布失败，请稍后重试");
        return;
      }

      state.pendingShareKey = "";
      const publishedBox = document.getElementById("sharePublishedBox");
      if (publishedBox) {
        publishedBox.hidden = false;
        publishedBox.innerHTML = `
          <div><strong>已发布到乡建DAO社区广场（含《乡集》回跳直达链接）</strong></div>
          <div><a href="${escapeHtml(data.postUrl || "https://xjdao.xyz")}" target="_blank" rel="noopener noreferrer">前往社区广场查看动态 ↗</a></div>
        `;
      }
      showToast("已发布至乡建DAO社区广场");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}
