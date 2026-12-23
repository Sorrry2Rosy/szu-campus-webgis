# 深圳大学后勤设施巡检与工单处置 WebGIS

本机统一启动入口为根目录 `启动网站.cmd`（或 PowerShell 下的 `启动项目.ps1`），两者都会调用 `ldz-backend/local_dev.py` 完成独立 PostgreSQL/PostGIS 初始化、空间入库、演示账户与前后端启动。优先阅读 [本机启动与验收说明](docs/本机启动与验收说明.md) 和 [验收记录与任务状态](docs/验收记录与任务状态.md)。

面向深圳大学后勤巡检与工单处置的 GIS 网络开发课程项目。管理员负责故障登记、按维修员账号派单及空间分析；维修员查看本人任务、定位导航、开工和提交维修结果，也可登记发现的故障。包含校园巡检地图、选点报修与空间位置识别、20 米重复工单检测、工单管理与权限隔离、空间统计分析页、时空回放以及高德步行导航代理。模拟工单与设施不代表学校真实维修事件；当前没有接入学校、物业或运营商的正式派单系统。

## 技术栈

- 前端：原生 HTML / CSS / JavaScript、Leaflet、MarkerCluster、Bootstrap、ECharts。
- 后端：Python、FastAPI、Pydantic、psycopg。
- 数据库：PostgreSQL + PostGIS（业务库、账户库、测试库分离）。
- GIS：PostGIS 点面判定与米制距离（GiST 空间索引）、GeoJSON、Shapefile、PyProj 测地线距离计算。

## 当前功能

- 校园建筑、道路、绿地、水面、边界、功能区、附属设施和地名图层，支持纯矢量 / OSM / 卫星底图切换。
- 图层开关、属性弹窗、地图选点、比例尺、公共设施查询、测距 / 测面与全屏。
- 教学工单创建、地图聚合、状态展示与筛选；20 米查重使用 PostGIS `ST_DWithin` 空间索引预筛选并保留测地线精确复核。
- 巡检上报面板：按校园边界、功能分区、附近建筑自动识别位置，辅助后勤人员确认上报地点（后端保留报修渠道匹配接口与推荐快照字段）。
- 独立工单管理页：搜索、筛选、编辑描述及备注、顺序推进状态、删除模拟工单、地图定位。
- 空间分析页：分区数量 / 故障密度专题图、HTML5 Canvas 热力图与脉冲动画、ECharts 排名 / 类别 / 月度趋势图、月份时间轴回放及 PostGIS 统计一致性核对。
- 维修员 / 管理员账户登录、会话查询与退出；维修员可注册、查看本人任务和本人上报、处理分配给自己的工单；管理员可以按具体账号派单、查看全校工单和删除模拟工单。完工反馈保存维修结果及可选照片。
- 步行导航与在线地点搜索：服务端代理高德 Web服务 API，坐标在 WGS84 与 GCJ-02 间转换。
- 顶部导航栏提供登录状态、登录 / 注册弹窗与账号信息入口；未登录或会话过期时各页给出明确的后勤巡检账号登录提示。

以上按当前源码整理；完整业务验收以 `docs/自动测试记录.txt` 与人工验收结果为准。

## 目录

```text
WebGis/              前端页面、脚本、样式与 GeoJSON
ldz-backend/         后端、数据库结构与测试
实验数据（深大）/    原始校园 GIS 实验数据
docs/                后续开发任务书
01_项目介绍与设计说明.docx
02_资料收集清单.docx
03_成员分工说明.docx
```

原始空间资料的授权、来源和坐标处理说明需要进一步整理。仓库未为第三方数据或依赖另行授予许可。Leaflet / Bootstrap / MarkerCluster 和底图依赖网络资源，ECharts 文件保存在前端 vendor 目录。

## 本地运行（Windows）

推荐直接双击仓库根目录的 `启动网站.cmd`（无需 PowerShell 执行策略），或在 PowerShell 中运行 `.\启动项目.ps1`。启动器会自动完成独立 PostgreSQL/PostGIS 双库初始化、空间图层导入、演示账户创建以及 8000 / 5500 服务启动。旧版 `WebGis/启动后端.cmd`、`WebGis/启动前端预览.cmd` 已移除，避免误点导致端口冲突或连错数据库。

### 手动方式

先安装 Python 与 PostgreSQL。新克隆的项目不含虚拟环境和数据库内容。

在仓库根目录执行：

```powershell
Set-Location .\ldz-backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
```

按照 [后端说明](ldz-backend/README.md) 或 [本机启动与验收说明](docs/本机启动与验收说明.md) 初始化数据库与空间图层。旧说明中的绝对路径属于开发者原环境，需替换为自己的克隆位置。早期 Word 方案中的 SQLite 已被当前 PostgreSQL 实现替代。

### 运行目录与高德 Key

本机运行数据（独立数据库 `pgdata/`、`connection.json`、`demo-accounts.json`、`amap-key.txt`）保存在仓库外的运行目录，不提交 Git。解析顺序为：环境变量 `CAMPUS_LOCAL_DIR` > `runtime.local.json` 的 `local_dir` > 仓库内 `.local/` > 旧版同级目录 `../szu-campus-webgis-local/`。当前开发机沿用已有的 `../szu-campus-webgis-local/`；换机时把该目录（或仓库内 `.local/`）一并拷贝，或设置 `CAMPUS_LOCAL_DIR` / `CAMPUS_AMAP_KEY` 即可保留演示账号密码与高德 Key。缺少高德 Key 时导航与在线搜索返回 503 并显示说明，本地地图与校园搜索不受影响。

### 手动启动服务

在 PowerShell 中设置 `CAMPUS_DB_DSN` 与 `CAMPUS_ACCOUNTS_DSN` 后，从 `ldz-backend` 目录启动 API：

```powershell
.\.venv\Scripts\python.exe -m app.init_db --demo
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

再从 `WebGis` 目录启动静态前端：

```powershell
python -m http.server 5500 --bind 127.0.0.1
```

- 地图：[http://127.0.0.1:5500/index.html](http://127.0.0.1:5500/index.html)
- 工单管理：[http://127.0.0.1:5500/issues.html](http://127.0.0.1:5500/issues.html)
- API 文档：[http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)
- 健康检查：[http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health)

前端默认请求 `http://127.0.0.1:8000`。后端默认允许 localhost / 127.0.0.1 的 5500 和 5173 来源。勿直接双击 HTML 用 file:// 访问，否则本地 GeoJSON 请求可能受限制。

## 测试

测试需要两个专用 PostgreSQL 测试库，及 `CAMPUS_TEST_DB_DSN`、`CAMPUS_TEST_ACCOUNTS_DSN`。具体建库和设置方式见后端 README。在后端目录执行：

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

未配置测试库时用例会跳过，跳过不代表通过。

## 报修渠道推荐现状

[报修渠道推荐与服务指南后端任务书](docs/WebGIS_报修渠道推荐_后端任务书.md) 规定了分类、服务片区、渠道数据、点面识别和推荐接口的规则。当前后端已上线 `GET /api/repair-routes/match`，在责任片区未核实前返回学校官方服务指南兜底（`decision=fallback`），前端同时展示本地教学分级推荐与官方指南入口；真实渠道的电话、部门和服务范围仍需要核实后再启用 `matched` 规则。
