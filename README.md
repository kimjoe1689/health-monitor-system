# health-monitor-system

health-monitor-system 是一个蓝牙健康数据应用，仓库分成三部分：

- `server/`：Go 管理后台，接收客户端上传的测量记录，并在浏览器里查看。留作本机和局域网实现。
- `worker/`：同一套 HTTP 接口的 Cloudflare Workers + D1 实现，按免费套餐部署。
- `app/`：Flutter 客户端，连接血压计、心率带和智能戒指，把数据记在本机 SQLite，再上传到后台。

业务目前就是这三类测量。设备型号可以替换，协议解析和存储字段是按标准蓝牙剖面以及 QRing 戒指明文协议写的。

## 仓库结构

```text
bylwapp/
├── app/          Flutter 客户端（Android、iOS）
├── server/       Go 管理后台（本地 / 局域网）
├── worker/       同一套 API 的 Cloudflare Workers + D1 实现
├── Makefile      转到上面几个子项目的常用命令
└── .github/workflows/ci.yml
```

## 架构

```text
血压计 / 心率带 / 戒指
        │  BLE
        ▼
Flutter 设备驱动（解析报文）
        │
        ▼
本机 SQLite 日志（先写入并读回，再上传）
        │  POST /api/v1/devices/{id}/events
        │  超时后 GET 同一 event_id 读回
        ▼
Go API（chi + SQLite）或 Workers API（Hono + D1）
        │
        ▼
浏览器管理页  /
```

论文里的四项研究问题对应的功能和导出见 [docs/rq-mapping.md](docs/rq-mapping.md)，组件对照见 [docs/architecture.md](docs/architecture.md)。没有真实记录时，RQ 导出的比率是 `not_evaluable`，程序不会编造结果。

提醒、对照账、SUS 和任务计时在应用里。调试页可以看蓝牙原始字节，并注入断网、提交后超时、时钟异常。`server/devicesim` 与 `tools/device-sim` 用来在没有硬件时彩排同步，输出不能写入论文结果。

客户端按广播名和服务 UUID 选择驱动：

| 驱动 | 目标设备 | 蓝牙剖面 |
| --- | --- | --- |
| 标准血压 | 鱼跃 YE680B（蓝牙版） | Blood Pressure `0x1810`，测量特征 `0x2A35`（indicate），数值为 IEEE-11073 SFLOAT。可选对时：`0x2A08`，或 Current Time `0x1805` / `0x2A2B` |
| 标准心率 | 迈金 H303 胸带 | Heart Rate `0x180D`，测量特征 `0x2A37`（notify），支持 uint8/uint16、佩戴状态、能耗和 RR 间期 |
| QRing 戒指 | Colmi R09、Yawell R05，以及同协议的 R02/R03/R06/R07/R10/R12 | Gadgetbridge `yawell/ring` 的明文协议。实时和历史：步数、心率、血氧、睡眠、压力、HRV；体温仅 R09/R05，且必须先打开体温记录 |

戒指报文是 16 字节，最后一字节是前面载荷的校验和。SpO2、睡眠、体温走 big-data v2，载荷使用 CRC-16/MODBUS。实现对照的是 Gadgetbridge 的协议行为，没有把上游源码拷进本仓库。

## 环境

- Go 1.27.4 或更新版本。`modernc.org/sqlite` 当前版本要求 Go 1.26 以上，这样可以不开 CGO、方便交叉编译。
- Flutter stable（本仓库在 Flutter 3.50.1 / Dart 3.14.0 上跑过 `flutter analyze` 和 `flutter test`）。
- 客户端测试在 Linux 上需要系统里的 `libsqlite3.so.0`。

## 运行服务端

```bash
cd server
make test
make run
```

然后打开 <http://127.0.0.1:8080>。页面可以录入一条测量、按类型筛选，也可以删除设备和记录。

监听地址和数据库路径：

```bash
# 环境变量
BYLW_ADDR=:9090 BYLW_DB=/tmp/bylw.db make -C server run

# 参数优先于环境变量
cd server && go run ./cmd/server -addr :9090 -db /tmp/bylw.db
```

交叉编译示例：

```bash
cd server
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o bin/bylw-server ./cmd/server
```

启动时会自动执行 `server/internal/migrate/sql` 里的迁移。重复启动不会重放已经记入 `schema_migrations` 的脚本。

Go 后台有登录。库里还没有用户时，用 `BYLW_BOOTSTRAP_ADMIN_USER` 和至少 8 位的 `BYLW_BOOTSTRAP_ADMIN_PASSWORD` 创建第一个管理员。公网部署用下面的 Workers，不要把这个进程直接暴露出去。

## Cloudflare Workers

接口和 Go 后台一致，Flutter 不用改请求格式。默认地址是 `https://bylw-api.zzjteacher.com`，设置里可以改回局域网的 Go 后台。管理员在网页里生成 6 位配对码，采集端 `POST /api/v1/devices/pair` 换设备令牌（10 分钟、一次有效）。没有对照数据时，RQ 导出仍然是 `not_evaluable`。

本地检查：

```bash
cd worker
npm ci
npm test
```

部署不在 CI 里做。先创建 D1，把 `worker/wrangler.toml` 里的 `database_id` 换成真实 id，再执行合并后的 schema，设置 secret，最后上传已经打好的单个脚本。详细步骤、API 上传时的 `main_module` 和 bindings 见 [worker/README.md](worker/README.md)。打包产物是 `worker/deploy-bundle/index.js`，schema 是 `worker/deploy-bundle/schema.sql`。

## 运行客户端

```bash
cd app
flutter pub get
flutter gen-l10n   # lib/l10n/gen 不入库，由 ARB 生成
flutter analyze
flutter test
flutter run
```

- 首页的“同步”按钮和自动同步都走 `SyncWorker`：把本机日志里待上传的事件逐条 `POST /api/v1/devices/{id}/events`。超时这类结果不明的情况先按 `event_id` 读回再决定是否重发；503、429 和断网按指数退避加抖动重试（尊重 `Retry-After`），4xx 拒绝不重试。旧的 `/api/sync` 上传已经下线。
- 本机 SQLite（日志、测量、戒指报文）开 WAL 和 `busy_timeout`，蓝牙回调、同步和界面读取可以同时进行。
- 设置页保存服务器根地址，默认 `https://bylw-api.zzjteacher.com`。设置里仍可改成电脑上 Go 后台的局域网地址，例如 `http://192.168.1.20:8080`。`http` 和 `https` 都可以。
- 扫描页连接设备。血压计可以对时，戒指可以拉历史。R09/R05 同步前会先写体温记录开关。
- 设置页可切换界面语言，立即生效并记住选择；“跟随系统”按系统语言列表挑第一个支持的语言，找不到时用英语。

## 多语言

应用和管理页都支持 13 种语言：简体中文、繁體中文、English、Español、Français、Deutsch、日本語、한국어、Português、Русский、العربية（从右到左排版）、हिन्दी、Filipino。

- 应用：`app/lib/l10n/app_*.arb`，`app_en.arb` 是模板（含占位符说明）。新增文案先加到模板，再补齐其他 12 个文件；`test/l10n_test.dart` 会检查键集合一致、值非空、占位符一致。上传和存储的数据（设备型号、测量类型、事件字段）不随语言变化。
- 管理页：`server/internal/web/locales/*.json` 内联进同一份 `index.html`。按 `Accept-Language` 选语言，页面菜单的选择存在 `localStorage`（`bylw_lang`）。Workers 的 `worker/src/admin-page.ts` 由 `npm run build:admin` 从 Go 的页面生成，Go 测试会在两份不一致时失败。

`flutter_blue_plus` 2.x 把个人、非营利和教育用途标成 `License.nonprofit`。如果这个应用以后商用，需要改成 `License.commercial` 并取得对方的商业授权。

## HTTP API

Go 和 Workers 两端路径、状态码和 JSON 字段一致。早期的 `/api/devices`、`/api/measurements`、`/api/sync` 已被事件日志 API 取代，两端都没有这些路由。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | 存活检查，顺带 ping 数据库；失败是 503 `degraded` |
| `GET` | `/ready` | 就绪检查，给负载均衡用。数据库可用且迁移完成才是 200；停机排空期间是 503 `draining` |
| `GET` | `/` | 管理页（13 种语言） |
| `POST` | `/api/v1/auth/login` | 管理员 / 护理者登录 |
| `POST` | `/api/v1/devices/pair` | 用 6 位配对码换设备令牌 |
| `POST` | `/api/v1/devices/register` | 采集端自助登记 |
| `GET` | `/api/v1/devices/me` | 当前设备令牌对应的设备 |
| `POST` | `/api/v1/devices/{id}/events` | 上传一条事件（设备令牌）。相同 `event_id` + `payload_hash` 是 duplicate；同 id 不同哈希是 conflict，保留第一份 |
| `GET` | `/api/v1/devices/{id}/events/{event_id}` | 读回，用于超时后的对账 |
| `GET` | `/api/v1/dashboard/events` `devices` `conflicts` `series` | 护理者或管理员 |
| `GET` | `/api/v1/exports/rq1.json` … `rq4.json`，`events.json` `events.csv` `reconciliation.json` | 分母为 0 时 `not_evaluable` |
| `GET` `POST` | `/api/v1/ground-truth`，`POST /api/v1/ground-truth/import` | 对照账 |
| `POST` | `/api/v1/admin/users` `devices` `devices/{id}/tokens` `devices/{id}/pairing-codes` | 仅管理员 |

事件里的 `sensor_kind` 是 `blood_pressure`、`heart_rate` 或 `ring`；`measurement_type` 可以是 `blood_pressure`、`heart_rate`、`steps`、`spo2`、`sleep`、`sleep_session`、`stress`、`hrv`、`temperature`。`values` 必须是 JSON 对象，字段随类型变化，例如心率的 `bpm` 和 `rr_intervals_ms`，睡眠的 `stage` 和 `duration_min`，体温的 `celsius`。

### 并发与可用性

- 写入幂等：同一事件并发提交只落库一次，其余返回 duplicate。数据库忙或繁忙排队超时返回 503 `server busy` 并带 `Retry-After`，客户端据此退避重试。
- Go：SQLite 开 WAL，单写连接（`BEGIN IMMEDIATE` + busy 重试）加只读连接池；读写超时、请求头和 1 MiB 请求体上限、panic 恢复、并发上限 `BYLW_MAX_INFLIGHT`（默认 256）。收到 SIGINT/SIGTERM 后 `/ready` 先变 503，再排空进行中的请求，最后做 WAL checkpoint 并关闭数据库。
- Workers：登记、配对、上传和对照账导入都是单个 D1 batch，不会写一半。

## 测试

```bash
make server-test   # go vet + go test
make server-race   # go test -race，需要 cgo 和 gcc
make app-test      # 先 flutter gen-l10n
make worker-test
```

服务端测试覆盖配置优先级、迁移可重复执行、健康检查和就绪检查、并发上传的幂等、配对码竞争、繁忙重试、优雅停机、管理页以及多语言文案完整性。客户端测试除了同步的退避、读回对账和并发写入，还用样例字节覆盖：

- 血压 SFLOAT（含 NaN、无穷和一位小数）以及 `0x2A35` 标志位
- 心率 `0x2A37` 的 uint8/uint16、佩戴状态、能耗和 RR
- 戒指 16 字节校验和、CRC-16/MODBUS、活动/心率/血氧/睡眠/压力/HRV/体温解码，以及历史同步状态机

## 还没在真机上验证的部分

开发环境里没有蓝牙硬件，下面这些在代码里标了 `TODO(hardware)`：

- YE680B 实际暴露的是 `0x2A08` 还是 Current Time，以及 indicate 在 iOS 上的表现
- H303 是否完全按标准心率剖面通知，有没有厂商附加字节
- 戒指连接后的 MTU、分包、无应答超时，以及 R09/R05 写入体温开关后是否真的开始记录
- 戒指时间没有时区字段，当前把表盘时间当成 UTC 存储
- `flutter_blue_plus` 的扫描和连接只在代码路径里接好，没有实机日志

解析和上传本身不依赖真机，可以用上面的单元测试和管理页手动录入检查。
