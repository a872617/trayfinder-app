# TrayFinder · 次品 Color Tray 查找系统

车间托盘（Color Tray）仓位查找与台账系统：网页版 + Electron Windows PC 客户端，数据通过 GitHub 仓库云端同步。

## 仓库结构

| 仓库 | 可见性 | 内容 |
| --- | --- | --- |
| `a872617/trayfinder-app`（本仓库） | 公开 | `index.html` 网页与渲染层、`desktop/` Electron 工程、文档 |
| `a872617/trayfinder-data` | 公开 | 云端数据 `data/tray.json`（条目、仓位、备注、照片） |

## 两端形态

- **网页版**：浏览器打开本仓库 `index.html`（或 Pages 地址）。只读：启动时拉取云端 `tray.json` 展示，不在网页内写入。
- **PC 客户端（Electron exe）**：录入与管理端，内置令牌，可拉取 / 上传云端数据。

## 同步机制

- 云端文件：`data/tray.json`，结构 `{ v, ts, cabinets, rows, cols, categories, colors, items }`。
- **下行（拉取）**：启动、点击顶部状态标签时拉取云端；云端 `ts` 更大才整份覆盖本地，本地更新的数据不会被旧云端冲掉。
- **上行（上传）**：仅 PC 客户端；条目增删改后 0.9s 防抖自动上传，带 `sha` 覆盖写回。
- **离线**：本地 localStorage 作为缓存，无网时照常查看本机数据。
- **冲突**：整份覆盖，同一时间不要两台设备同时改同一台账。

### 安卓 APK 界面壳热更新

- APK 是 WebView 壳：优先加载私有目录缓存的界面 HTML，后台再拉 Pages 上最新的 `index.html`。
- 原生层按文件内 `const BUILD=<数字>` 比对版本：**云端 BUILD 更大**才写缓存，并在本次启动自动重载；相同或更旧则保留本地。拉取带 `no-cache` 头，并校验返回为完整 HTML，避免错误页/旧缓存覆盖。
- **规则：每次改动网页壳（JS/CSS/界面/功能），必须把 `BUILD=` 数字递增一位**，否则安卓端判定版本未变、不会更新壳；只改台账条目/仓位/照片等数据不需要动 BUILD。
- 数据（仓位、条目、照片）始终随云端 `tray.json` 下行，与壳版本无关。

## 工程结构

```
trayfinder-app/
├─ index.html          # 单文件渲染层（内联 CSS/JS、内置托盘照片与字体）
├─ desktop/
│  ├─ main.js          # Electron 主进程：窗口、IPC、GitHub Contents API
│  ├─ preload.js       # 桥接暴露 trayBridge（cloudGet / cloudPut）
│  ├─ package.json
│  └─ app/index.html   # 打包时由根 index.html 拷入（不入库）
└─ docs/               # 架构与同步说明
```

## 打包 Windows 客户端

```bash
cd desktop
npm i
# 打包前把 main.js 里的 __GH_TOKEN__ 替换为有效令牌（令牌不进公开源码）
npm run dist
# 产物：desktop/dist/TrayFinder_<version>.exe（portable 单文件）
```

## 令牌与安全

- 令牌 scope `repo`，打包时注入 PC 客户端；公开源码仓库中保持占位符 `__GH_TOKEN__`。
- 令牌随安装包内置，反编译可提取；泄露后需在 GitHub 撤销重发，并重新出包。
- 数据仓库为公开，条目与照片任何人可通过 raw 链接查看；敏感台账请改为私有仓库并自行加只读中转。

## 后台管理

- 客户端内点左上角 NXP Logo，密码 `0202` 进入数据管理：增删改条目、仓位、照片、备份导入导出。
