// 统一 1.75px 线宽矢量图标辅助模块（配合 index.html 内置 SVG <symbol> 精灵表，拒绝系统 Emoji 贴纸感）

export function ico(name, extraClass = "") {
  const cls = extraClass ? `ico ${extraClass}` : "ico";
  return `<svg class="${cls}" aria-hidden="true"><use href="#ico-${name}"></use></svg>`;
}

export function resolveMerchantIconName(merchantOrCat = "") {
  const cat =
    typeof merchantOrCat === "object"
      ? merchantOrCat?.category || ""
      : String(merchantOrCat || "");

  if (cat === "餐饮") return "tea";
  if (cat === "手作") return "craft";
  if (cat === "农产") return "wheat";
  if (cat === "民宿" || cat === "空间") return "compass";
  return "sprout";
}
