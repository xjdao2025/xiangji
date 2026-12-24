# 《乡集》(xiangji) Agent 开发与设计规范 (AGENTS.md)

当前为乡集 v3，原生前端、Hono、Drizzle、PostgreSQL 和 OSS。公开站点 https://xiangji.xjdao.xyz，乡建 DAO OAuth 和发帖仍用 https://xjdao.xyz。部署见 [部署指南](deploy/README.md)。商户原表及密钥不得进入代码库或镜像。

---

## 硬性前端与视觉规范（Mandatory Rule）

- **所有前端开发、UI 重构和样式修改，必须同时遵循 [`modern-web-guidance`](.agents/skills/modern-web-guidance/SKILL.md) 的现代原生 Web 标准（优先使用原生 `popover` / `<dialog>`、CSS Anchor Positioning、Container Queries、View Transitions 等，避免过时 hack 和重型 JS 替代方案）以及 [`impeccable`](.agents/skills/impeccable/SKILL.md) 的反 AI 味设计规范（禁止默认紫蓝渐变、模板化圆角卡片堆砌和无意义装饰）。**

### 执行细则

1. **先查后写（`modern-web-guidance`）**：
   - 在新增或重构任何 HTML 结构、CSS 布局/动效、弹层交互、表单或客户端 DOM 逻辑前，必须先按 `.agents/skills/modern-web-guidance/SKILL.md` 流程检索最新 Web 平台标准实践，严禁凭旧训练惯性手写过时的 `.overlay.open` 定位/遮罩或修改 `body` `overflow` 锁滚动等 hack。
   - **Browser Support 策略**：允许使用 Baseline Newly Available 原生特性，针对受限支持特性采用零外部依赖的轻量渐进增强回退（保持项目零 npm 运行时依赖与离线可靠运行能力）。
2. **反 AI 味审美底线（`impeccable`）**：
   - 在进行任何 UI 调整前，必须遵循 `.agents/skills/impeccable/SKILL.md` 及 `.agents/skills/impeccable/reference/craft-floor.md` 的设计准则。
   - **严禁**：默认紫蓝/霓虹渐变、标题上方眉标胶囊（eyebrow/kicker pill）、系统 Emoji 充当 UI 图标体系、无节制的嵌套圆角卡片堆砌、冗余状态词堆砌、生硬后台术语暴露给普通游客、以及无叙事目的的纯炫技装饰。
   - **坚守本项目视觉语境**：东方田野宣纸质感、`Noto Serif SC` 宋体刊头与统一 1.75px 线宽矢量纹章、克制的草木苔绿与茶珀配色（对比度满足 WCAG AA ≥ 4.5:1）、清晰的集市街巷展位秩序感与留白呼吸感。
3. **角色与安全边界**：
   - 逛集游客视图与摊主入驻管理功能严格分离；摊主个人 `xjdao.xyz` 收款密钥仅保存在服务端，绝不可通过任何接口暴露至前端响应。
   - 所有供线下手机扫描的二维码必须统一使用公网 HTTPS 域名，禁止输出 `localhost` 或 `127.0.0.1`。
