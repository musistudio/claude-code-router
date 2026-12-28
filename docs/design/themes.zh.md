# miwu 外观与主题

## 安装和启用 Studio

1. 打开「扩展 → 安装 → 主题插件」，点击 **Studio** 右侧的「安装」。应用自带离线安装源。也可以点击「从文件安装主题插件」，选择 [studio.miwu-plugin.json](../../packages/core/src/plugins/themes/studio/studio.miwu-plugin.json)。
2. 回到扩展列表，打开 **Studio** 右侧的开关。插件会将浅色主题设为 **Studio**，深色主题设为 **Studio Night**，同时保留系统明暗偏好和已单独指定的托盘主题。
3. 在「设置 → 外观」中切换颜色模式，或为主窗口和托盘分别选用其他主题。

安装后默认关闭。停用或卸载插件时，仍在使用 Studio 的主窗口会恢复启用前的选择。原主题已移除时会使用 miwu 默认主题。单独选用 Studio 的托盘会恢复跟随主窗口主题。已有自定义主题和个人修改会保留，依赖 Studio 的主题在重新启用插件后可选。

升级前已使用 Studio、单独设置了 Studio 托盘主题，或已保存基于 Studio 的主题和个人修改时，应用会自动迁移并启用插件，保留原选择。新用户需要手动安装和启用。

## 使用 Studio

颜色模式可选「跟随系统」「浅色」或「深色」，更改会自动保存。也可以打开「快速跳转」，搜索 `Studio`，用上下键预览，按 Enter 保存，按 Esc 取消。

Studio 系列的桌面侧栏默认宽 76 像素，只显示图标。鼠标悬浮或用 Tab 键聚焦时，图标右侧会显示名称。窗口宽度不超过 720 像素时改用横向导航。其他内置主题保留原有侧栏。

展开「托盘外观」可设置托盘颜色模式，分别指定浅色和深色主题。默认使用主窗口主题。切换外观会保留原有组件布局、顺序、数据源及图表类型。初次使用保留原先的 miwu 明暗配色。

## 自定义组件

1. 启用 Studio 插件后，下载 [Studio Coral 示例](../public/themes/studio-coral.json)，用文本编辑器打开文件。
2. 在 `styles` 中按组件路径修改属性。比如 `"sidebar": { "width": 72 }` 将桌面侧栏宽度设为 72 像素。可用范围为 64 至 320 像素。
3. 在「设置 → 外观 → 导入主题」中选择文件。通过校验后，应用会安装并启用该主题。

如果只需更改托盘中的账户进度条颜色，修改 `tray.account.meter` 的 `fill`。主窗口和托盘要共用这一样式时，可以选择 `account.meter`。组件使用圆环或弧形时，分别修改 `account.ring` 和 `account.arc`。可在 `account.card` 上设置 `brand` 为 `auto`，从服务商图标获取颜色，或设置为 `theme` 使用主题主色。明确指定的填充色优先。

| 路径示例 | 修改范围 |
| --- | --- |
| `button.primary`、`button.primary.hover` | 主按钮及其悬浮状态 |
| `sidebar.item@overview:selected` | 选中时的概览导航项 |
| `home.header.title`、`home.header.search` | 页面标题、快速跳转 |
| `home.header.gateway`、`home.header.service`、`home.header.endpoint` | 网关背景、服务开关和展开的地址面板 |
| `home.usage.toolbar`、`home.usage.range.item` | 概览工具栏、时间范围选项 |
| `home.usage.summary`、`home.usage.summary.label`、`home.usage.summary.value` | 用量摘要、标签、数值 |
| `home.usage.chart`、`chart.value` | 主窗口分析面板、图表数字 |
| `home.account.meter` | 只在概览内修改进度条 |
| `tray.window`、`tray.status-bar`、`tray.icon` | 托盘面板、状态条、菜单栏文字字体类型 |
| `tray.live-rate.chart`、`tray.token-flow` | 实时速率图表、用量趋势组件 |
| `tray.account.meter@account-2:hover` | 指定 ID 的账户组件内悬浮的进度条 |
| `browser.toolbar`、`browser.tab.selected` | 内置浏览器工具栏和选中标签 |

建议优先使用组件路径和实例 ID。类似 `sidebar.item@overview/1` 的子元素路径依赖组件内部结构，版本更新后可能需要调整。样式按基础主题、导入的主题、个人修改逐字段合并。具体窗口的规则优先于共享组件，实例规则优先于窗口规则，精确子元素优先级最高。同一路径的状态样式覆盖默认样式。

## 使用 JSON 与主题包

Studio 会用全局色板中的 `primary` 和 `primary-foreground` 设置主按钮、选中项和托盘分段按钮，用 `card` 设置面板和输入框背景。对某个组件单独设置颜色后，该组件优先使用自己的配置。删除该项并重新导入即可恢复联动。

「导入主题」支持 JSON 和 `.miwu-theme` 文件。「导出主题」会把主窗口当前使用的主题及已有的个人修改合并为 `.miwu-theme` 文件。可以解压后修改其中的 `theme.json`。

```json
{
  "name": "My Studio",
  "base": "studio.light",
  "colors": { "ring": "#D83753" },
  "styles": {
    "button.primary.hover": { "background": "#34343C" },
    "tray.account.meter": { "fill": "#EC4E67", "height": 8 }
  }
}
```

- `base` 可选内置主题 `miwu.light`、`miwu.dark`、`midnight.dark`、`nord.dark`、`paper.light`、`contrast.dark`。启用 Studio 插件后还可以使用 `studio.light` 和 `studio.dark`。
- 颜色支持 `#RRGGBB` 和 `#RRGGBBAA`。尺寸使用像素数，`fontWeight` 使用数字。可选属性、状态与范围参见 [JSON Schema](../public/schemas/miwu-theme.schema.json)。
- `.miwu-theme` 是 ZIP 压缩包，包含 `manifest.json`、`theme.json`，以及可选的 `fonts/theme.woff2` 和 `icons/<组件名>.png`。每个主题上限 2 MiB，图标最大 512 × 512 像素。主题只接受声明式数据，不能运行脚本、加载远程资源或注入 CSS。
- `typography` 支持字族与基础字号，主题包可包含 WOFF2 字体和 PNG 图标。「设置 → 外观」可切换图标线条样式。macOS 菜单栏使用模板图标，建议导入透明底单色图。原生右键菜单的排版与颜色由操作系统决定。玻璃、着色与文字显示效果取决于平台。内置浏览器主题作用于浏览器控件，不改变网页内容。

## 开发和分发

主题插件的安装清单为 `*.miwu-plugin.json`，包含版本、名称和浅色、深色两套主题数据。当前支持应用注册的 Studio 渲染器。主窗口、托盘和内置浏览器在选用插件主题时加载随应用分发的样式表，切走时卸载。文件安装仅接受已注册的插件 ID 和合法的主题数据，不加载文件提供的脚本或 CSS。主题插件不申请网关权限，也不修改网关插件配置。

主题插件的安装、启用状态和启用前的选择保存在 `appearance.v1.themePlugins`。主题列表、个人修改和明暗偏好保存在本机配置数据库。`appearance.v1` 存储主题，明暗偏好沿用应用的 `theme`。预览不写入数据库。修改组件注册表 `packages/core/src/theme/registry.ts` 后运行 `node scripts/generate-theme-schema.mjs` 更新静态 Schema。

「设置 → 外观 → 主题市场」读取现有插件市场清单中的可选 `themes` 对象。键为 1 至 55 位小写字母、数字或连字符，值为完整主题 JSON。保留原有 `plugins` 数组。客户端只展示通过校验的条目。发布清单前可直接在「设置 → 外观」导入本地文件测试。
