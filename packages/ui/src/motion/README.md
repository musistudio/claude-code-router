# miwu 动效配置

在 [tokens.ts](./tokens.ts) 调整项目动效。把 `durationScale` 从 1 改为 0.8，所有动效时长会缩短 20%。请使用正数。系统开启「减少动态效果」时，静态样式、即时切换或无循环的预设会优先生效。

| 配置 | 用途 |
| --- | --- |
| `durations` | 以毫秒定义每类动效。组件和计时器读取缩放后的 `motionMs` |
| `motionCurves` | 默认使用 `out` 响应鼠标操作。跨区域移动可用 `in-out` 或 `drawer` |
| `motionOffset`、`pressScale` | 位移距离和按钮按压比例。菜单行不缩放 |
| `interaction` | 悬停吸附范围、Tooltip 等待时间等交互参数，独立于播放速度 |

## 使用方式

- [tailwind.ts](./tailwind.ts) 把参数输出到根元素。普通 `transition-colors` 默认使用反馈时长，展开面板可写 `transition-[width] duration-(--ui-duration-panel)`。
- [effects.css](./effects.css) 维护 CSS 关键帧、滑块、浮层、引导页和减少动态效果的规则。独立浏览器窗口通过 [browser.ts](./browser.ts) 使用相同配置。
- [presets.ts](./presets.ts) 集中维护 React 动画。组件传入 `useReducedMotion()` 和实际尺寸、方向等状态。使用 `uiTransition` 将毫秒换算为 Motion 所需的秒。
- 键盘打开 Select 和命令面板时立即显示。循环动画在减少动态效果时应停止重复。
- 文档站在 Astro 构建时读取配置。CDN 按钮是无外部依赖的单文件脚本，改动后使用 Node 24 执行 `npm --prefix cdn run sync:motion` 更新内嵌变量。两个 CDN 部署脚本都会先同步。

## 验证

运行 `npm --prefix packages/ui test` 检查时长换算和预设，运行 `node cdn/sync-motion.mjs --check` 检查 CDN 同步状态。执行 `npm run build:assets` 后可以运行 `npx playwright test sidebar-hover` 检查浏览器中的实际样式。
