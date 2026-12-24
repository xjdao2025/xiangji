// 乡集 · 全国 30 乡建节点与在地商户线上展览地图引擎（Leaflet 1.9.4 + 高德 Retina 中文瓦片 + Canvas 暖色光晕 + 两段式缘分盲盒）

import { ico, resolveMerchantIconName } from "./icons.js";
import { escapeHtml } from "./api.js";

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// WGS-84 → GCJ-02 坐标对齐（数据库统一保存标准 WGS-84，仅在渲染高德底图时转换）
export function wgs84ToGcj02(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return [30.6, 111.0];
  if (numLng < 72.004 || numLng > 137.8347 || numLat < 0.8293 || numLat > 55.8271) {
    return [numLat, numLng];
  }
  const PI = Math.PI;
  const a = 6378245.0;
  const ee = 0.006693421622965943;
  const x = numLng - 105.0;
  const y = numLat - 35.0;
  let dLat =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0 +
    ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  let dLng =
    300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0 +
    ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  const radLat = (numLat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * PI);
  return [numLat + dLat, numLng + dLng];
}

export class NationalMapRenderer {
  constructor({ mapContainer, canvas, onSelectMerchant, onSelectNode, onViewChange }) {
    this.mapContainer = mapContainer;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onSelectMerchant = onSelectMerchant;
    this.onSelectNode = onSelectNode;
    this.onViewChange = onViewChange;

    this.width = 960;
    this.height = 600;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.nodes = [];
    this.allMerchants = [];
    this.merchants = [];
    this.onlyFavs = false;
    this.selectedId = null;
    this.ownedMerchantId = "";

    this.viewMode = "national"; // national | cluster | node
    this.activeClusterId = null;
    this.activeNodeId = null;
    this._flyLockUntil = 0;

    this.ripples = [];
    this.markersByKey = new Map();
    this._blindBox = null;
    this.motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");

    this._initLeaflet();
    this._initFeedback();
    this._bindResize();
    this._startLoop();
  }

  _initLeaflet() {
    const L = window.L;
    if (!L || !this.mapContainer) return;

    const isMobile = window.innerWidth <= 680;
    this._lastMobile = isMobile;
    this.map = L.map(this.mapContainer, {
      center: isMobile ? [29.8, 111.5] : [30.6, 111.0],
      zoom: isMobile ? 3.5 : 5,
      minZoom: 3.5,
      maxZoom: 18,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    });

    this.map.attributionControl.setPrefix("");

    L.tileLayer(
      "https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=2&style=8&x={x}&y={y}&z={z}",
      {
        subdomains: ["1", "2", "3", "4"],
        maxZoom: 18,
        maxNativeZoom: 18,
        attribution: "高德地图 · 乡建DAO",
      }
    ).addTo(this.map);

    this.markerLayer = L.layerGroup().addTo(this.map);
    this.map.on("dragstart", () => this.cancelBlindBox());
    this.mapContainer.addEventListener("wheel", () => this.cancelBlindBox(), { passive: true });
    this.mapContainer.addEventListener("pointerdown", () => this.cancelBlindBox(), { passive: true });

    this.map.on("zoomend", () => {
      if (Date.now() < this._flyLockUntil || this.onlyFavs) return;
      const z = this.map.getZoom();
      if (this.viewMode === "node" && z <= 6.2) {
        const activeNode = this.nodes.find((n) => n.id === this.activeNodeId);
        if (activeNode?.clusterId && z > 5.1) {
          this.viewMode = "cluster";
          this.activeClusterId = activeNode.clusterId;
          this.activeNodeId = null;
        } else {
          this.viewMode = "national";
          this.activeClusterId = null;
          this.activeNodeId = null;
        }
        this._syncMarkers();
        this._emitViewChange();
      } else if (this.viewMode === "cluster" && z <= 5.0) {
        this.viewMode = "national";
        this.activeClusterId = null;
        this._syncMarkers();
        this._emitViewChange();
      }
    });
  }

  _bindResize() {
    const parent = this.canvas.parentElement;
    window.addEventListener("resize", () => this.resize());
    if (typeof ResizeObserver !== "undefined" && parent) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(parent);
    }
    this.resize();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(320, Math.round(rect.width));
    this.height = Math.max(400, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.map?.invalidateSize();
    const isMobile = this.width <= 680;
    if (this.map && this._lastMobile !== isMobile) {
      this._lastMobile = isMobile;
      if (this.viewMode === "national") {
        this._flyLockUntil = Date.now() + 500;
        this.map.setView(isMobile ? [29.8, 111.5] : [30.6, 111.0], isMobile ? 3.5 : 5, {
          animate: false,
        });
      }
    }
  }

  setState({ nodes, allMerchants, merchants, selectedId, onlyFavs, ownedMerchantId }) {
    const filterChanged = onlyFavs !== undefined && Boolean(onlyFavs) !== this.onlyFavs;
    if (Array.isArray(nodes)) this.nodes = nodes;
    if (Array.isArray(allMerchants)) this.allMerchants = allMerchants;
    if (Array.isArray(merchants)) this.merchants = merchants;
    if (selectedId !== undefined) this.selectedId = selectedId;
    if (onlyFavs !== undefined) this.onlyFavs = Boolean(onlyFavs);
    if (ownedMerchantId !== undefined) this.ownedMerchantId = ownedMerchantId || "";
    if (this._blindBox && (filterChanged || !this.merchants.some((m) => m.id === this._blindBox.picked.id))) {
      this.cancelBlindBox();
    }
    this._syncMarkers();
    this._emitViewChange();
  }

  getViewContext() {
    const activeNode = this.activeNodeId
      ? this.nodes.find((n) => n.id === this.activeNodeId) || null
      : null;
    const clusterNodes = this.activeClusterId
      ? this.nodes.filter((n) => n.clusterId === this.activeClusterId)
      : [];
    const activeNodesCount = this.nodes.filter((n) => n.status === "active" || n.merchantCount > 0).length;
    return {
      mode: this.onlyFavs ? "favorites" : this.viewMode,
      activeClusterId: this.activeClusterId,
      clusterName: clusterNodes[0]?.clusterName || "",
      clusterNodeCount: clusterNodes.length,
      activeNode,
      totalNodes: this.nodes.length,
      activeNodesCount,
      totalMerchants: this.allMerchants.length,
    };
  }

  _emitViewChange() {
    this.onViewChange?.(this.getViewContext());
  }

  goNational() {
    if (!this.map) return;
    this.cancelBlindBox();
    this.viewMode = "national";
    this.activeClusterId = null;
    this.activeNodeId = null;
    this._flyLockUntil = Date.now() + 1400;
    const isMobile = this.width <= 680;
    this.map.flyTo(isMobile ? [29.8, 111.5] : [30.6, 111.0], isMobile ? 3.5 : 5, { duration: 0.9 });
    this._syncMarkers();
    this._emitViewChange();
  }

  enterCluster(clusterId) {
    if (!this.map || !clusterId) return;
    this.cancelBlindBox();
    const members = this.nodes.filter((n) => n.clusterId === clusterId);
    if (!members.length) return;
    if (members.length === 1) {
      this.enterNode(members[0].id);
      return;
    }

    this.viewMode = "cluster";
    this.activeClusterId = clusterId;
    this.activeNodeId = null;
    this._flyLockUntil = Date.now() + 1400;

    const spread = this._spreadCloseNodes(members);
    const bounds = window.L.latLngBounds(spread.map((n) => wgs84ToGcj02(n.displayLat, n.displayLng)));
    this.map.flyToBounds(bounds.pad(0.28), {
      duration: 0.85,
      maxZoom: 10,
      paddingTopLeft: [64, 118],
      paddingBottomRight: [64, 72],
    });
    this._syncMarkers();
    this._emitViewChange();
  }

  enterNode(nodeId) {
    if (!this.map || !nodeId) return;
    this.cancelBlindBox();
    const node = this.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    this.viewMode = "node";
    this.activeClusterId = node.clusterId || null;
    this.activeNodeId = node.id;
    this._flyLockUntil = Date.now() + 1500;

    const nodeMerchants = this.merchants.filter((m) => m.nodeId === node.id);
    const pts = [
      wgs84ToGcj02(node.lat, node.lng),
      ...nodeMerchants.map((m) => wgs84ToGcj02(m.lat, m.lng)),
    ];
    const bounds = window.L.latLngBounds(pts);
    this.map.flyToBounds(bounds.pad(0.28), {
      duration: 0.95,
      maxZoom: 12.5,
      paddingTopLeft: [56, 112],
      paddingBottomRight: [56, 76],
    });
    this._syncMarkers();
    this._emitViewChange();
    this.onSelectNode?.(node, nodeMerchants);
  }

  focusMerchant(merchant, { openDetail = false, fromBlindBox = false } = {}) {
    if (!this.map || !merchant) return;
    if (!fromBlindBox) this.cancelBlindBox();
    const node = this.nodes.find((n) => n.id === merchant.nodeId);
    this.viewMode = "node";
    this.activeClusterId = node?.clusterId || null;
    this.activeNodeId = merchant.nodeId || node?.id || null;
    this._flyLockUntil = Date.now() + 1500;

    if (this.motionPreference.matches) {
      this.map.setView(wgs84ToGcj02(merchant.lat, merchant.lng), 13, { animate: false });
    } else {
      this.map.flyTo(wgs84ToGcj02(merchant.lat, merchant.lng), 13, { duration: 0.85 });
    }
    this._syncMarkers();
    this._emitViewChange();

    setTimeout(() => {
      const pos = this.getMerchantScreenPos(merchant);
      if (pos && !fromBlindBox) this.addRipple(pos.x, pos.y, "#c98b2d");
      if (openDetail) this.onSelectMerchant?.(merchant.id);
    }, 850);
  }

  getMerchantScreenPos(merchant) {
    if (!this.map || !merchant || !Number.isFinite(Number(merchant.lat))) {
      return { x: this.width * 0.5, y: this.height * 0.5 };
    }
    const pt = this.map.latLngToContainerPoint(wgs84ToGcj02(merchant.lat, merchant.lng));
    return { x: pt.x, y: pt.y };
  }

  _buildNationalClusters() {
    const clusterGroups = new Map();
    const standalones = [];

    for (const node of this.nodes) {
      if (node.clusterId) {
        if (!clusterGroups.has(node.clusterId)) clusterGroups.set(node.clusterId, []);
        clusterGroups.get(node.clusterId).push(node);
      } else {
        standalones.push(node);
      }
    }

    const clusters = [];
    for (const [clusterId, members] of clusterGroups.entries()) {
      if (members.length === 1) {
        standalones.push(members[0]);
        continue;
      }
      const avgLat = members.reduce((s, n) => s + n.lat, 0) / members.length;
      const avgLng = members.reduce((s, n) => s + n.lng, 0) / members.length;
      const merchantCount = members.reduce((s, n) => s + (Number(n.merchantCount) || 0), 0);
      const activeNodeCount = members.filter((n) => n.status === "active" || n.merchantCount > 0).length;
      clusters.push({
        clusterId,
        name: members[0].clusterName || members[0].city,
        nodeCount: members.length,
        activeNodeCount,
        merchantCount,
        lat: avgLat,
        lng: avgLng,
        members,
      });
    }

    return { clusters, standalones };
  }

  _spreadCloseNodes(nodes, minLatGap = 0.145, minLngGap = 0.34) {
    const out = nodes.map((n) => ({ ...n, displayLat: n.lat, displayLng: n.lng }));
    for (let pass = 0; pass < 10; pass++) {
      for (let i = 0; i < out.length; i++) {
        for (let j = i + 1; j < out.length; j++) {
          const dy = (out[j].displayLat - out[i].displayLat) / minLatGap;
          const dx = (out[j].displayLng - out[i].displayLng) / minLngGap;
          const dist = Math.hypot(dx, dy);
          if (dist < 1) {
            const angle = dist > 0.001 ? Math.atan2(dy, dx) : i * 2.1 + j * 1.15;
            const push = (1 - dist) * 0.56;
            out[j].displayLat += Math.sin(angle) * push * minLatGap;
            out[j].displayLng += Math.cos(angle) * push * minLngGap;
            out[i].displayLat -= Math.sin(angle) * push * minLatGap;
            out[i].displayLng -= Math.cos(angle) * push * minLngGap;
          }
        }
      }
    }
    return out;
  }

  _syncMarkers() {
    if (!this.map || !this.markerLayer) return;
    const L = window.L;
    this._wantedMarkerKeys = new Set();

    if (this.onlyFavs) {
      this._renderMerchantMarkers(this.merchants);
      this._finishMarkerSync();
      return;
    }

    if (this.viewMode === "national") {
      const { clusters, standalones } = this._buildNationalClusters();
      const combined = [
        ...clusters.map((c) => ({ kind: "cluster", ref: c, lat: c.lat, lng: c.lng })),
        ...standalones.map((n) => ({ kind: "node", ref: n, lat: n.lat, lng: n.lng })),
      ];
      const spreadNational = this._spreadCloseNodes(combined, 1.85, 3.6);

      for (const entry of spreadNational) {
        if (entry.kind === "cluster") {
          const c = entry.ref;
          const hasMerchants = c.merchantCount > 0;
          const tier = hasMerchants ? "tier-hot" : "tier-warm";
          const statusCopy = hasMerchants
            ? `${c.merchantCount} 家入驻商户`
            : "节点筹备点亮中";
          const icon = L.divIcon({
            className: "leaflet-custom-pin-wrap",
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: `
              <button type="button" class="map-cluster-pin ${tier}" aria-label="${escapeHtml(c.name)} ${c.nodeCount}个官方节点，${escapeHtml(statusCopy)}">
                <span class="cluster-badge-row">
                  <strong class="cluster-name">${escapeHtml(c.name)}</strong>
                  <span class="cluster-count tabular">${c.nodeCount} 节点</span>
                </span>
                <span class="cluster-heat-row tabular">
                  <span class="cluster-flame-dot" aria-hidden="true"></span>
                  <span>${escapeHtml(statusCopy)}</span>
                </span>
              </button>
            `,
          });
          this._upsertMarker(
            c.clusterId,
            wgs84ToGcj02(entry.displayLat, entry.displayLng),
            icon,
            hasMerchants ? 320 : 260,
            () => this.enterCluster(c.clusterId)
          );
        } else {
          this._addNodeMarker(entry.ref, entry.displayLat, entry.displayLng, 220);
        }
      }
      this._finishMarkerSync();
      return;
    }

    if (this.viewMode === "cluster") {
      const members = this.nodes.filter((n) => n.clusterId === this.activeClusterId);
      const spread = this._spreadCloseNodes(members);
      for (const n of spread) {
        this._addNodeMarker(n, n.displayLat, n.displayLng, 300);
      }
      this._finishMarkerSync();
      return;
    }

    if (this.viewMode === "node") {
      const activeNode = this.nodes.find((n) => n.id === this.activeNodeId);
      const nodeMerchants = this.merchants.filter((m) => m.nodeId === this.activeNodeId);
      if (nodeMerchants.length > 0) {
        this._renderMerchantMarkers(nodeMerchants);
      } else if (activeNode) {
        this._addNodeMarker(activeNode, activeNode.lat, activeNode.lng, 300);
      }
    }
    this._finishMarkerSync();
  }

  _upsertMarker(key, latLng, icon, zIndexOffset, onClick) {
    this._wantedMarkerKeys.add(key);
    let marker = this.markersByKey.get(key);
    if (!marker) {
      marker = window.L.marker(latLng, { icon, zIndexOffset }).addTo(this.markerLayer);
      marker._iconMarkup = icon.options.html;
      marker.on("click", (event) => {
        window.L.DomEvent.stopPropagation(event);
        this.cancelBlindBox();
        onClick();
      });
      marker.on("mouseover", () => marker.setZIndexOffset(2000));
      marker.on("mouseout", () => marker.setZIndexOffset(marker._baseZIndex));
      this.markersByKey.set(key, marker);
    } else {
      const current = marker.getLatLng();
      if (current.lat !== latLng[0] || current.lng !== latLng[1]) marker.setLatLng(latLng);
      if (marker._iconMarkup !== icon.options.html && !this._blindBox) {
        marker.setIcon(icon);
        marker._iconMarkup = icon.options.html;
      }
    }
    marker._baseZIndex = zIndexOffset;
    marker.setZIndexOffset(this._blindBox?.key === key ? 2200 : zIndexOffset);
    const element = marker.getElement();
    if (element) {
      element.dataset.mapKey = key;
      element.classList.toggle("blindbox-landed", this._blindBox?.landed === key);
    }
    return marker;
  }

  _finishMarkerSync() {
    for (const [key, marker] of this.markersByKey) {
      if (!this._wantedMarkerKeys.has(key)) {
        this.markerLayer.removeLayer(marker);
        this.markersByKey.delete(key);
      }
    }
  }

  _addNodeMarker(node, lat, lng, zOffset = 220) {
    const L = window.L;
    const count = Number(node.merchantCount) || 0;
    const isActive = count > 0 || node.status === "active";
    const tier = isActive ? "tier-hot" : "tier-empty node-upcoming";
    const subCopy = count > 0 ? `${count} 家入驻商户` : "待点亮 · 即将开放";
    const logoHtml = node.logoUrl
      ? `<img class="node-pin-logo" src="${escapeHtml(node.logoUrl)}" alt="" width="24" height="24" loading="lazy" onerror="this.style.display='none'" />`
      : "";

    const icon = L.divIcon({
      className: "leaflet-custom-pin-wrap",
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `
        <button type="button" class="map-node-pin ${tier}" aria-label="${escapeHtml(node.name)}，${escapeHtml(subCopy)}">
          ${logoHtml}
          <span class="node-pin-copy">
            <strong class="node-pin-name">${escapeHtml(node.shortName || node.name)}</strong>
            <span class="node-pin-meta tabular">${escapeHtml(subCopy)}</span>
          </span>
        </button>
      `,
    });

    this._upsertMarker(node.id, wgs84ToGcj02(lat, lng), icon, isActive ? zOffset + 40 : zOffset, () =>
      this.enterNode(node.id)
    );
  }

  _renderMerchantMarkers(merchants) {
    const L = window.L;
    for (const m of merchants) {
      if (!Number.isFinite(Number(m.lat)) || !Number.isFinite(Number(m.lng))) continue;
      const isSelected = this.selectedId === m.id;
      const isOwned = Boolean(this.ownedMerchantId && this.ownedMerchantId === m.id);
      const thumbSrc = m.coverPhoto || (Array.isArray(m.photos) ? m.photos[0] : "") || "";
      const markerMedia = thumbSrc
        ? `<img class="stall-marker-photo" src="${escapeHtml(thumbSrc)}" alt="" width="44" height="44" decoding="async" />`
        : ico(resolveMerchantIconName(m));

      const cls = [
        "stall-pin",
        "warm",
        isSelected ? "selected" : "",
        isOwned ? "is-owned" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const icon = L.divIcon({
        className: "leaflet-custom-pin-wrap leaflet-stall-wrap",
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        html: `
          <button type="button" class="${cls}" aria-label="${escapeHtml(m.name)}，${escapeHtml(m.category)}">
            <div class="stall-marker ${thumbSrc ? "has-photo" : ""}">
              <span class="stall-marker-icon">${markerMedia}</span>
              ${isOwned ? `<span class="owned-dot" title="我的入驻商户"></span>` : ""}
            </div>
            <div class="stall-label">
              <span class="stall-name-txt">${escapeHtml(m.name)}</span>
              <span class="stall-sub-txt">${escapeHtml(m.category || m.nodeShort || "")}</span>
            </div>
          </button>
        `,
      });

      this._upsertMarker(
        m.id,
        wgs84ToGcj02(m.lat, m.lng),
        icon,
        isOwned ? 480 : isSelected ? 450 : 220,
        () => this.onSelectMerchant?.(m.id)
      );
    }
  }

  addRipple(x, y, color = "#d89c3e") {
    if (this.motionPreference.matches) return;
    for (let k = 0; k < 2; k++) {
      this.ripples.push({
        x,
        y,
        r: 12 + k * 8,
        maxR: 72 + k * 24,
        alpha: 0.85 - k * 0.2,
        color,
      });
    }
  }

  _initFeedback() {
    this.feedbackLayer = document.createElement("div");
    this.feedbackLayer.className = "map-feedback-layer";
    this.feedbackLayer.setAttribute("aria-hidden", "true");
    this.canvas.parentElement.append(this.feedbackLayer);

    this.feedbackAnnouncement = document.createElement("p");
    this.feedbackAnnouncement.className = "map-feedback-announcement";
    this.feedbackAnnouncement.setAttribute("role", "status");
    this.feedbackAnnouncement.setAttribute("aria-live", "polite");
    this.canvas.parentElement.append(this.feedbackAnnouncement);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.cancelBlindBox();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.cancelBlindBox();
    });
  }

  _visibleKeyForMerchant(merchant) {
    if (this.markersByKey.has(merchant.id)) return merchant.id;
    if (this.onlyFavs || this.viewMode === "node") return null;
    if (this.markersByKey.has(merchant.nodeId)) return merchant.nodeId;
    const node = this.nodes.find((item) => item.id === merchant.nodeId);
    return node?.clusterId && this.markersByKey.has(node.clusterId) ? node.clusterId : null;
  }

  _markerRect(key) {
    const marker = this.markersByKey.get(key);
    const button = marker?.getElement()?.querySelector("button");
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    const stage = this.canvas.parentElement.getBoundingClientRect();
    return {
      x: rect.left - stage.left,
      y: rect.top - stage.top,
      width: rect.width,
      height: rect.height,
    };
  }

  get isBlindBoxRunning() {
    return Boolean(this._blindBox);
  }

  cancelBlindBox() {
    const run = this._blindBox;
    if (!run) return;
    this._blindBox = null;
    run.controller.abort();
    this.map?.stop();
    run.frame.remove();
    run.caption.remove();
    if (run.landed) {
      this.markersByKey.get(run.landed)?.getElement()?.classList.remove("blindbox-landed");
    }
    this._syncMarkers();
    this.feedbackAnnouncement.textContent = "已停止抽取";
  }

  _waitForBlindBox(ms, run) {
    return new Promise((resolve) => {
      if (run.controller.signal.aborted) {
        resolve(false);
        return;
      }
      let timer;
      const finish = (result) => {
        clearTimeout(timer);
        run.controller.signal.removeEventListener("abort", abort);
        resolve(result);
      };
      const abort = () => finish(false);
      run.controller.signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => finish(true), ms);
    });
  }

  _flyBlindBox(run, picked) {
    return new Promise((resolve) => {
      let timer;
      let settled = false;
      const target = window.L.latLng(wgs84ToGcj02(picked.lat, picked.lng));
      const atTarget = () =>
        Math.abs(this.map.getZoom() - 13) <= 0.6 && this.map.getCenter().distanceTo(target) < 400;
      const finish = (force = false) => {
        if (settled) return;
        if (!run.controller.signal.aborted && !atTarget() && force !== true) return;
        settled = true;
        clearTimeout(timer);
        this.map.off("moveend", onMoveEnd);
        run.controller.signal.removeEventListener("abort", onAbort);
        resolve(!run.controller.signal.aborted);
      };
      const onMoveEnd = () => finish(true);
      const onAbort = () => finish(true);
      run.controller.signal.addEventListener("abort", onAbort, { once: true });
      this.map.on("moveend", onMoveEnd);
      timer = setTimeout(() => finish(true), this.motionPreference.matches ? 40 : 1200);
      this.focusMerchant(picked, { fromBlindBox: true });
      if (this.motionPreference.matches || atTarget()) finish(true);
    });
  }

  _flyToNodeForBlindBox(run, nodeId) {
    return new Promise((resolve) => {
      if (run.controller.signal.aborted) {
        resolve(false);
        return;
      }
      const node = this.nodes.find((n) => n.id === nodeId);
      if (!node) {
        resolve(false);
        return;
      }

      this.viewMode = "node";
      this.activeClusterId = node.clusterId || null;
      this.activeNodeId = node.id;
      this._flyLockUntil = Date.now() + 1800;

      const nodeMerchants = this.merchants.filter(
        (m) => m.nodeId === node.id && Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng))
      );
      const pts = [
        wgs84ToGcj02(node.lat, node.lng),
        ...nodeMerchants.map((m) => wgs84ToGcj02(m.lat, m.lng)),
      ];
      const bounds = window.L.latLngBounds(pts);
      this._syncMarkers();
      this._emitViewChange();

      let timer;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.map.off("moveend", finish);
        run.controller.signal.removeEventListener("abort", finish);
        resolve(!run.controller.signal.aborted);
      };
      run.controller.signal.addEventListener("abort", finish, { once: true });
      this.map.on("moveend", finish);
      timer = setTimeout(finish, this.motionPreference.matches ? 40 : 1150);

      const opts = {
        duration: 0.72,
        maxZoom: 12.5,
        paddingTopLeft: [56, 118],
        paddingBottomRight: [56, 92],
        animate: !this.motionPreference.matches,
      };
      this.map.stop();
      if (this.motionPreference.matches) {
        this.map.fitBounds(bounds.pad(0.28), opts);
        finish();
      } else {
        this.map.flyToBounds(bounds.pad(0.28), opts);
      }
    });
  }

  async _runFrameHopSequence(run, keys, finalKey, delays) {
    if (this.motionPreference.matches || keys.length <= 1) return true;
    const shuffled = [...keys].sort(() => Math.random() - 0.5);
    let prev = null;
    for (let i = 0; i < delays.length; i++) {
      let nextKey = i === delays.length - 1 ? finalKey : shuffled[i % shuffled.length];
      if (i < delays.length - 1 && nextKey === prev && shuffled.length > 1) {
        nextKey = shuffled[(i + 1) % shuffled.length];
      }
      prev = nextKey;
      run.key = nextKey;
      this._positionFeedback();
      if (!(await this._waitForBlindBox(delays[i], run))) return false;
    }
    return true;
  }

  _blindBoxVisibleKeys(pool) {
    return [...new Set(pool.map((m) => this._visibleKeyForMerchant(m)).filter(Boolean))].filter(
      (key) => {
        const rect = this._markerRect(key);
        return (
          rect &&
          rect.x + rect.width > 12 &&
          rect.x < this.width - 12 &&
          rect.y + rect.height > 112 &&
          rect.y < this.height - 60
        );
      }
    );
  }

  async runBlindBoxSpotlight(onPicked) {
    if (this._blindBox || !this.map || document.hidden) return null;
    const isInsideNode = !this.onlyFavs && this.viewMode === "node" && Boolean(this.activeNodeId);
    const isInsideCluster =
      !this.onlyFavs && this.viewMode === "cluster" && Boolean(this.activeClusterId);

    let pool = this.merchants.filter(
      (m) => Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng))
    );
    if (isInsideNode) {
      pool = pool.filter((m) => m.nodeId === this.activeNodeId);
    } else if (isInsideCluster) {
      const nodeIds = new Set(
        this.nodes.filter((n) => n.clusterId === this.activeClusterId).map((n) => n.id)
      );
      pool = pool.filter((m) => nodeIds.has(m.nodeId));
    }
    if (!pool.length) {
      this.feedbackAnnouncement.textContent = "当前范围暂无已入驻商户可供抽取";
      return null;
    }

    const picked = pool[Math.floor(Math.random() * pool.length)];
    const targetNode = this.nodes.find((n) => n.id === picked.nodeId);
    const targetNodeLabel =
      targetNode?.shortName || targetNode?.name || picked.nodeShort || picked.nodeName || "乡建节点";

    const frame = document.createElement("div");
    frame.className = "map-draw-frame";
    const caption = document.createElement("div");
    caption.className = "map-draw-caption";
    caption.textContent = isInsideNode
      ? `正在「${targetNodeLabel}」寻访有缘商户…`
      : "第 1 步 · 寻访已点亮节点…";
    this.feedbackLayer.append(frame, caption);

    const run = {
      picked,
      frame,
      caption,
      key: null,
      landed: null,
      controller: new AbortController(),
    };
    this._blindBox = run;
    this.feedbackAnnouncement.textContent = "正在抽取有缘商户，按 Escape 或拖动地图可停止";

    try {
      if (!this.onlyFavs && !isInsideNode) {
        const stage1Keys = this._blindBoxVisibleKeys(pool);
        const stage1FinalKey = this._visibleKeyForMerchant(picked);
        if (stage1Keys.length > 1 && stage1FinalKey) {
          const ok1 = await this._runFrameHopSequence(
            run,
            stage1Keys,
            stage1FinalKey,
            [85, 95, 110, 130, 165, 210]
          );
          if (!ok1) return null;
        }
        run.key = stage1FinalKey;
        run.caption.textContent = `进入「${targetNodeLabel}」抽取在地商户…`;
        this._positionFeedback();
        if (!(await this._waitForBlindBox(this.motionPreference.matches ? 80 : 300, run))) {
          return null;
        }

        if (!(await this._flyToNodeForBlindBox(run, picked.nodeId))) return null;
        if (!(await this._waitForBlindBox(this.motionPreference.matches ? 40 : 180, run))) {
          return null;
        }

        const nodePool = this.merchants.filter(
          (m) =>
            m.nodeId === picked.nodeId &&
            Number.isFinite(Number(m.lat)) &&
            Number.isFinite(Number(m.lng))
        );
        run.caption.textContent = `第 2 步 · 在「${targetNodeLabel}」抽取有缘商户…`;
        let nodeKeys = this._blindBoxVisibleKeys(nodePool);
        if (!nodeKeys.includes(picked.id)) {
          nodeKeys = nodePool.map((m) => m.id).filter((id) => this.markersByKey.has(id));
        }
        if (nodeKeys.length > 1) {
          const ok2 = await this._runFrameHopSequence(
            run,
            nodeKeys,
            picked.id,
            [85, 95, 110, 130, 165, 220, 290]
          );
          if (!ok2) return null;
        }
      } else {
        let keys = this._blindBoxVisibleKeys(pool);
        if (!keys.includes(picked.id)) {
          keys = pool.map((m) => m.id).filter((id) => this.markersByKey.has(id));
        }
        if (keys.length > 1) {
          const ok = await this._runFrameHopSequence(
            run,
            keys,
            picked.id,
            [85, 95, 110, 130, 165, 220, 290]
          );
          if (!ok) return null;
        }
      }

      run.key = picked.id;
      run.caption.textContent = `今日有缘 · ${picked.name}`;
      this._positionFeedback();
      if (!(await this._flyBlindBox(run, picked))) return null;
      if (!this.merchants.some((m) => m.id === picked.id)) return null;

      run.landed = picked.id;
      run.frame.classList.add("is-landed");
      this.markersByKey.get(picked.id)?.getElement()?.classList.add("blindbox-landed");
      this.markersByKey.get(picked.id)?.setZIndexOffset(2400);
      const pos = this.getMerchantScreenPos(picked);
      if (pos) this.addRipple(pos.x, pos.y, "#c98b2d");
      this.feedbackAnnouncement.textContent = `抽中了${picked.name}`;
      this._positionFeedback();

      if (!(await this._waitForBlindBox(this.motionPreference.matches ? 300 : 780, run))) {
        return null;
      }
      onPicked?.(this.allMerchants.find((m) => m.id === picked.id) || picked);
      return picked;
    } finally {
      if (this._blindBox === run) {
        this._blindBox = null;
        frame.remove();
        caption.remove();
        this.markersByKey.get(picked.id)?.getElement()?.classList.remove("blindbox-landed");
        this._syncMarkers();
      }
    }
  }

  _positionFeedback() {
    const run = this._blindBox;
    if (!run) return;
    const rect = this._markerRect(run.key);
    run.frame.hidden = !rect;
    if (rect) {
      run.frame.style.width = `${Math.ceil(rect.width + 16)}px`;
      run.frame.style.height = `${Math.ceil(rect.height + 16)}px`;
      run.frame.style.transform = `translate(${(rect.x - 8).toFixed(1)}px,${(rect.y - 8).toFixed(1)}px)`;
    }
  }

  _startLoop() {
    const tick = (ts) => {
      if (!document.hidden) {
        this._renderOverlay(ts * 0.001);
        if (this._blindBox) this._positionFeedback();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  _renderOverlay(time) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (this.map) {
      this._drawAmbientGlowLayer(ctx, time);
      this._drawRipples(ctx);
      this._drawCompass(ctx, w, h);
    }

    ctx.restore();
  }

  _drawAmbientGlowLayer(ctx, time) {
    const pulse = this.motionPreference.matches ? 1 : 0.95 + 0.05 * Math.sin(time * 1.4);
    ctx.save();
    ctx.globalCompositeOperation = "multiply";

    if (this.viewMode === "national" && !this.onlyFavs) {
      const { clusters, standalones } = this._buildNationalClusters();
      for (const c of clusters) {
        const pt = this.map.latLngToContainerPoint(wgs84ToGcj02(c.lat, c.lng));
        const active = c.merchantCount > 0;
        const radius = (active ? 62 : 42) * pulse;
        this._drawGlowBlob(ctx, pt.x, pt.y, radius, active ? 0.34 : 0.14);
      }
      for (const n of standalones) {
        const pt = this.map.latLngToContainerPoint(wgs84ToGcj02(n.lat, n.lng));
        const active = n.merchantCount > 0 || n.status === "active";
        this._drawGlowBlob(ctx, pt.x, pt.y, (active ? 46 : 30) * pulse, active ? 0.28 : 0.12);
      }
    } else if (this.viewMode === "cluster" && !this.onlyFavs) {
      const members = this.nodes.filter((n) => n.clusterId === this.activeClusterId);
      for (const n of members) {
        const pt = this.map.latLngToContainerPoint(wgs84ToGcj02(n.lat, n.lng));
        const active = n.merchantCount > 0 || n.status === "active";
        this._drawGlowBlob(ctx, pt.x, pt.y, (active ? 48 : 32) * pulse, active ? 0.24 : 0.1);
      }
    } else {
      const visible = this.onlyFavs
        ? this.merchants
        : this.merchants.filter((m) => m.nodeId === this.activeNodeId);
      for (const m of visible) {
        if (!Number.isFinite(Number(m.lat))) continue;
        const pt = this.map.latLngToContainerPoint(wgs84ToGcj02(m.lat, m.lng));
        this._drawGlowBlob(ctx, pt.x, pt.y, 34, 0.2);
      }
    }
    ctx.restore();
  }

  _drawGlowBlob(ctx, x, y, r, alpha) {
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, `rgba(216, 118, 42, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(232, 162, 64, ${(alpha * 0.55).toFixed(3)})`);
    grad.addColorStop(1, "rgba(244, 200, 108, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawRipples(ctx) {
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 1.9;
      rp.alpha *= 0.955;
      if (rp.r >= rp.maxR || rp.alpha < 0.03) {
        this.ripples.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = rp.alpha;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  _drawCompass(ctx, w, h) {
    const compact = w < 540;
    const cx = compact ? 30 : 40;
    const cy = compact ? h - 34 : h - 42;
    const r = compact ? 14 : 18;

    ctx.save();
    ctx.fillStyle = "rgba(251, 249, 243, 0.9)";
    ctx.strokeStyle = "rgba(38, 63, 48, 0.34)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#263f30";
    ctx.beginPath();
    ctx.moveTo(cx, cy - r + 2);
    ctx.lineTo(cx + 4, cy);
    ctx.lineTo(cx, cy - 2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#9a6216";
    ctx.beginPath();
    ctx.moveTo(cx, cy - r + 2);
    ctx.lineTo(cx - 4, cy);
    ctx.lineTo(cx, cy - 2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(38, 63, 48, 0.26)";
    ctx.beginPath();
    ctx.moveTo(cx, cy + r - 2);
    ctx.lineTo(cx + 3, cy);
    ctx.lineTo(cx - 3, cy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#1d2d23";
    ctx.font = "700 9.5px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("N", cx, cy - r - 6);
    ctx.restore();
  }
}
