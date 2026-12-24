// 前端公共基础设施：API 请求、图片上传、公网域名解析、原生 <dialog> 与交互后表单校验（Modern Web Guidance）

export function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

const DEFAULT_PUBLIC_ORIGIN = "https://xiangji.xjdao.xyz";

export function getPublicOrigin(configuredOrigin = "") {
  if (configuredOrigin && configuredOrigin.startsWith("https://")) {
    return configuredOrigin.replace(/\/+$/, "");
  }
  const { protocol, hostname, origin } = window.location;
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.startsWith("192.168.") ||
    hostname.startsWith("10.")
  ) {
    return DEFAULT_PUBLIC_ORIGIN;
  }
  return protocol === "https:" ? origin : DEFAULT_PUBLIC_ORIGIN;
}

export function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  if (Object.hasOwn(HTMLElement.prototype, "popover")) {
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      el.showPopover();
    } catch {}
  }
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.remove("show");
    if (Object.hasOwn(HTMLElement.prototype, "popover")) {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {}
    }
  }, 3400);
}

export async function apiJson(url, options = {}) {
  const resp = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...(options.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

// 浏览器端将大图压缩到 ≤ 1280px 后通过 FormData 上传至 /api/uploads
export async function uploadImageFile(file, { maxSide = 1280, quality = 0.84 } = {}) {
  let uploadBlob = file;
  let filename = file.name || "upload.jpg";

  if (typeof createImageBitmap === "function" && file.type !== "image/png") {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      if (scale < 1 || file.size > 900 * 1024) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) =>
          canvas.toBlob((b) => resolve(b), "image/webp", quality)
        );
        if (blob) {
          uploadBlob = blob;
          filename = filename.replace(/\.[^.]+$/, "") + ".webp";
        }
      }
      bitmap.close?.();
    } catch {}
  }

  const fd = new FormData();
  fd.append("file", uploadBlob, filename);
  const { ok, data } = await apiJson("/api/uploads", {
    method: "POST",
    body: fd,
  });
  if (!ok || !data?.url) {
    throw new Error(data?.error || "图片上传失败");
  }
  return data.url;
}

// ====== 原生 <dialog> Top-Layer 离散过渡检测与开闭控制 ======
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
    return false;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = "none";
  supportsDisplayTransition = getComputedStyle(probe).display === "block";
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay());
}

export function openDialog(id, { onBeforeOpen } = {}) {
  onBeforeOpen?.();
  const dlg = document.getElementById(id);
  if (!dlg) return;
  dlg.removeAttribute("data-closing");
  if (!dlg.open) {
    dlg.showModal();
  }
}

export async function closeDialog(idOrEl) {
  const dlg = typeof idOrEl === "string" ? document.getElementById(idOrEl) : idOrEl;
  if (!dlg || !dlg.open) return;

  if (!supportsTopLayerExit()) {
    dlg.setAttribute("data-closing", "");
    const animations = dlg.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 380)),
      ]);
    }
    if (!dlg.hasAttribute("data-closing")) return;
    dlg.removeAttribute("data-closing");
  }

  if (dlg.open) {
    dlg.close();
  }
}

export function initDialogBehaviors({ onDialogClosed } = {}) {
  document.querySelectorAll("dialog.modal-dialog").forEach((dlg) => {
    dlg.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeDialog(dlg);
    });
    dlg.addEventListener("close", () => {
      dlg.returnValue = "";
      onDialogClosed?.(dlg.id);
    });
  });

  // Safari 等尚未原生支持 <dialog closedby="any"> 浏览器的背景点击轻关闭回退
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = e.target === dialog && isOutside(e, dialog);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && e.target === dialog && isOutside(e, dialog)) {
          closeDialog(dialog);
        }
        pressedOutside = false;
      });
    }
  }

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeDialog(btn.dataset.close));
  });
}

// ====== 交互后表单校验与 ARIA 同步（validate-input-after-interaction） ======
export function initInteractiveFormValidation(form) {
  if (!form) return { validateAll: () => true, resetValidation: () => {} };

  const linkError = (el, shown) => {
    const errorId = el.dataset?.error;
    if (!errorId) return;
    const ids = (el.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  };

  let announcer = document.getElementById("formErrorAnnouncer");
  if (!announcer) {
    announcer = document.createElement("div");
    announcer.id = "formErrorAnnouncer";
    announcer.setAttribute("aria-live", "polite");
    announcer.className = "visually-hidden";
    document.body.append(announcer);
  }

  let announceTimer;
  const dirty = new WeakSet();

  const syncField = (el, forceDirty = false, announce = false) => {
    if (!el?.matches?.("input, select, textarea") || !el.willValidate) return true;
    if (forceDirty) dirty.add(el);
    const valid = el.validity.valid && (el.required ? el.value.trim().length > 0 : true);
    const showErr = !valid && (dirty.has(el) || el.matches?.(":user-invalid"));
    el.classList.toggle("user-invalid-fallback", showErr);
    el.setAttribute("aria-invalid", showErr ? "true" : "false");
    linkError(el, showErr);

    if (showErr && announce && el.dataset?.error) {
      const errEl = document.getElementById(el.dataset.error);
      const labelText = el.labels?.[0]?.textContent?.trim() || "";
      if (errEl) {
        clearTimeout(announceTimer);
        announcer.textContent = "";
        announceTimer = setTimeout(() => {
          announcer.textContent = `${labelText ? labelText + "：" : ""}${errEl.textContent.trim()}`;
        }, 450);
      }
    }
    return valid;
  };

  form.querySelectorAll("input, select, textarea").forEach((el) => {
    el.setAttribute("aria-invalid", "false");
  });

  form.addEventListener(
    "blur",
    (e) => {
      if (e.target?.matches?.("input, select, textarea")) {
        syncField(e.target, true, true);
      }
    },
    true
  );
  form.addEventListener("input", (e) => {
    if (dirty.has(e.target)) syncField(e.target, false, false);
  });
  form.addEventListener("change", (e) => {
    if (e.target?.matches?.("input, select, textarea")) {
      syncField(e.target, true, true);
    }
  });

  const validateAll = () => {
    let firstInvalid = null;
    for (const el of form.querySelectorAll("input, select, textarea")) {
      if (!el.willValidate) continue;
      const ok = syncField(el, true, false);
      if (!ok && !firstInvalid) firstInvalid = el;
    }
    if (firstInvalid) firstInvalid.focus();
    return !firstInvalid;
  };

  const resetValidation = () => {
    for (const el of form.querySelectorAll("input, select, textarea")) {
      el.classList.remove("user-invalid-fallback");
      el.setAttribute("aria-invalid", "false");
      linkError(el, false);
    }
  };

  return { validateAll, resetValidation };
}
