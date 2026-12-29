# FX Explorer

个人外汇数据工作台。用 ECB 日度参考汇率研究长期走势，按需下载并离线分析。无需账户、API 密钥或独立后端。

## 本地运行

推荐 Node.js 24 LTS（已在 24.22.1 验证），最低 22.12。首次安装需要联网。

```powershell
npm ci
npm run dev
```

打开终端显示的地址，通常为 `http://127.0.0.1:5173`。离线安装及 Service Worker 请使用生产预览：

```powershell
npm run build
npm run preview
```

默认地址 `http://127.0.0.1:4173`。升级应用需要 HTTP / HTTPS 服务，不能双击 `dist/index.html`。原始 [HTML 原型](prototype/EUR_Historical_Exchange_Rates.html) 仍可双击离线打开，原始字节保持不变。

README.md 位于项目根目录，SPEC.md、DECISIONS.md、CHANGELOG.md 位于 `docs/`，原始 HTML 位于 `prototype/`。本文所有命令均在项目根目录运行。

## 使用

- 默认 EUR 基础货币，比较 USD / CNY / GBP / JPY 近五年走势，以共同有效分组为 100。
- ECB 目录内任意基础 / 目标配对，最多同时对比 8 个目标。目录包含退出或停发币种；历史覆盖不等于有当前报价。
- 币种下拉框可搜索代码、中英文名称，自选币种置顶。支持方向键选择、Enter 确认、Esc 关闭；语言、外观和换算器使用同一套选择控件。
- 实际汇率模式中，两条曲线使用双轴，更多币种使用独立面板；归一化使用同一坐标轴。
- 日期筛选、日 / 周 / 月 / 年粒度、滚轮缩放及拖动时间轴；统计与导出随可视区间更新。
- 快捷区间随最新观察日滚动，手动应用的日期保持固定。图表区可以保存、加载和删除命名视图。保存同名视图会更新该视图。
- 点击图例可临时隐藏曲线。显隐影响图表和 PNG，归一化基准、统计与 CSV/JSON 继续使用原分析范围。
- 换算器使用最新已发布的同日参考价，支持交换币种；不含手续费和买卖价差。
- 输入历史日期并查询，可按该日或此前 14 天内最近的同日观察换算。界面会标明实际观察日期。
- 在“本地数据”下载所选基础和对比币种完整历史；失败会保留已完成部分并提示不完整。
- 在“偏好设置”管理自选、语言、主题、自动更新。设置保存于当前浏览器。
- 图表显示最近一次更新结果。区间未完整缓存时可点击“补下载缺口”。

## 数据、更新与离线

主通道为 [Frankfurter 指定 ECB 接口](https://frankfurter.dev/)，不使用默认混合汇率。失败后尝试 [ECB 官方 Data API](https://data.ecb.europa.eu/help/api/data)，不会改用其他机构报价。[ECB 官方说明](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) 提供发布日期、覆盖及停发说明。

底层保存“1 EUR 对目标币种”，交叉汇率仅由同日观察计算。周（月、年）点为有效日度值的算术平均；区间统计始终使用原始日度值。周末、停发日、覆盖外和未下载数据不补零、不插值、不前向填充。

打开页面、恢复联网或回到页面时检查更新；页面可见时每 30 分钟检查，最近 7 天会重查以发现修订。“更新数据”强制重查当前区间；更早修订通过此操作或重新下载完整历史获取。关闭页面后不运行。

首次访问必须联网加载应用和需要的数据。显示“离线应用已就绪”后，生产版本可以断网重开；历史取决于已完成查询与下载。PWA 需 HTTPS 或 localhost，不预装所有币种历史。部分浏览器可从地址栏安装应用。

清理站点数据、隐私模式或浏览器空间回收可能删除缓存。不同域名、浏览器或端口使用不同存储；请定期备份。API 可用性受所在网络影响，备用官方通道也可能超时；失败时保留缓存并提示。

## 导出与备份

| 文件           | 内容                                                                   |
| -------------- | ---------------------------------------------------------------------- |
| CSV            | 可视分组的实际汇率、日度数量、归一化值、固定基准、来源、通道、获取时间 |
| JSON 数据      | 可视分组、底层日度交叉汇率、原始 EUR 观察、来源元数据和参数            |
| PNG            | 当前可视图表，含币种、可视日期、口径及归一化基准                       |
| 完整 JSON 备份 | 全部缓存、查询覆盖、个人设置，用于手动迁移                             |

分析 JSON 与完整备份用途不同。导入仅接受完整备份：先验证全部内容，再用 IndexedDB 事务整体替换；无效备份不会清空现有数据。文件上限 50 MB。不做跨设备自动同步，不上传备份。备份来源由文件保留，不构成重新向官方核验。

## Cloudflare Pages

先将项目推送到 GitHub：创建空仓库，不自动生成 README 或许可证（本项目已提供），再在项目根目录执行以下命令，将地址替换为你的实际仓库：

```powershell
git remote add origin https://github.com/YOUR_ACCOUNT/fx-explorer.git
git push -u origin master
git push origin --tags
```

然后在 Cloudflare Pages 关联该仓库，生产分支选择 `master`。

`dist/` 是静态产物，无需 Functions、数据库或密钥。Git 部署设置：

| 设置       | 值                                            |
| ---------- | --------------------------------------------- |
| 构建命令   | `npm run build`                               |
| 输出目录   | `dist`                                        |
| 项目根目录 | 仓库根目录                                    |
| 生产分支   | `master`                                      |
| Node 版本  | `NODE_VERSION=24.22.1` 或仓库 `.node-version` |

也可在本机构建后，在 Pages Direct Upload 上传 `dist` 文件夹或将其中内容打包为 ZIP 上传，`index.html` 应在部署包根部。参见 [Pages 构建配置](https://developers.cloudflare.com/pages/configuration/build-configuration/) 和 [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)。

`public/_headers` 随构建复制，限制资源连接并确保 Service Worker 检查更新。默认域名根路径部署；子路径需同步调整 Vite base、manifest scope / start_url 与资源地址。新版本提示重新加载，已存汇率不会随应用升级清空。

当前交付包含本地代码和生产构建；未关联远程仓库，未向 Cloudflare 账户发布。

## 验证与维护

```powershell
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm audit
```

浏览器测试自动启动生产预览，使用明确标注的合成汇率，不将其放入产品数据。覆盖计算、缺失、聚合、缩放、导出、备份、偏好、完整下载、更新失败、手机宽度及真实 Service Worker 离线重载。首次安装测试浏览器需联网。

`npm run format` 格式化源代码和文档，忽略原型。使用 `npm ci` 与锁文件。Workbox 的 glob / minimatch 构建依赖用 overrides 指向修复版本，升级 PWA 插件时复查并重跑构建和离线测试。

品牌图标源文件为 `public/icon.svg`，页面左上角和浏览器标签共用；`public/icon-32.png` 为浏览器兼容版本，`public/icon-192.png` 和 `public/icon-512.png` 为 PWA 安装图标。调整图标后应同步更新 PNG。

代码入口：`src/App.vue`（状态与操作）、`src/components/RateChart.vue`（图表）、`src/math.ts`（纯计算）、`src/api.ts`（来源适配）、`src/storage.ts`（缓存与备份）、`src/exports.ts`（导出）、`src/i18n.ts`（文案）。`src/currencies.json` 为 ECB 目录启动快照，运行时通过同来源目录更新。

正式需求见 [SPEC.md](docs/SPEC.md)，原始问题及确认见 [DECISIONS.md](docs/DECISIONS.md)，版本变化见 [CHANGELOG.md](docs/CHANGELOG.md)。Git 使用 SemVer 标签，当前版本 v1.2.0，历史标签保留。构建生成 `dist/third-party-licenses.txt`，保留运行时依赖的许可与 NOTICE，包括 Vue / idb 的 MIT、ECharts 的 Apache-2.0。数据受 ECB 上游条款约束，Frankfurter 软件许可不替代数据条款。

## License

本项目原创代码和文档采用 [MIT License](LICENSE)，版权署名为 `2026 FX Explorer contributors`。GitHub 会读取根目录 LICENSE；包元数据使用 SPDX 标识 `MIT`。`private: true` 仅用于防止误发布 npm 包，不影响 GitHub 开源或 Cloudflare 部署。

第三方软件保留各自的版权及许可证，包括原型内嵌的 ECharts。汇率数据和来源机构标识不属于本项目 MIT 授权范围，须遵守 [ECB 使用条款](https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html)；Frankfurter 的软件许可不替代 [上游数据条款](https://frankfurter.dev/license/)。

构建会将项目许可复制到 `dist/license.txt`，并生成 `dist/third-party-licenses.txt`；上传 Cloudflare 时应保留这两个文件。GitHub 源码仓库无需提交 node_modules、dist、浏览器缓存、IDE 文件或本地交付压缩包，这些路径已通过 .gitignore 排除。
