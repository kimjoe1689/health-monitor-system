# health-monitor-system

health-monitor-system 是一个蓝牙健康数据应用，仓库分成三部分：

health-monitor-system is a Bluetooth health-data application. The repository has three parts:

- `server/`：Go 管理后台，接收客户端上传的测量记录，并在浏览器里查看。留作本机和局域网实现。
  Go admin console. It receives measurements uploaded by clients and shows them in the browser. Kept for a local or LAN deployment.
- `worker/`：同一套 HTTP 接口的 Cloudflare Workers + D1 实现，按免费套餐部署。
  The same HTTP API on Cloudflare Workers + D1, sized for the free tier.
  它也提供患者和看护者用的手机网页 `/h5/`，源码在 `worker/h5/`，说明见 [docs/h5](docs/h5/H5-IMPLEMENTATION.md)。Go 服务端没有这个网页。
  It also serves the mobile page for patients and caregivers at `/h5/`. The source is in `worker/h5/`; see [docs/h5](docs/h5/H5-IMPLEMENTATION.md). The Go server does not have this page.
- `app/`：Flutter 客户端，安装后的名称是 healthApp，包名仍是 `com.bylwapp.bylwapp`。它连接血压计、心率带和智能戒指，把数据记在本机 SQLite，再上传到后台。
  Flutter client. The installed name is healthApp. The package id stays `com.bylwapp.bylwapp`. It connects to a blood-pressure monitor, a heart-rate strap, and a smart ring, stores data in local SQLite, then uploads it.

业务目前就是这三类测量。设备型号可以替换，协议解析和存储字段是按标准蓝牙剖面以及 QRing 戒指明文协议写的。

The product currently covers those three measurements. Device models can be swapped; parsing and stored fields follow the standard Bluetooth profiles and the QRing cleartext protocol.

## 仓库结构 / Repository layout

```text
health-monitor-system/
├── app/          Flutter 客户端 healthApp（Android、iOS） / Flutter client healthApp (Android, iOS)
├── server/       Go 管理后台（本地 / 局域网） / Go admin console (local / LAN)
├── worker/       同一套 API 的 Cloudflare Workers + D1 实现 / Same API on Workers + D1
├── Makefile      转到上面几个子项目的常用命令 / Shortcuts into the projects above
└── .github/workflows/
    ├── ci.yml            测试 / tests
    ├── android-apk.yml   main 上的客户端改动会重打 64 位安装包 / rebuilds the 64-bit APK when the client changes on main
    └── android-release.yml  推送 v* 标签时发布按 ABI 拆分的 APK / publishes split APKs when a v* tag is pushed
```

## 架构 / Architecture

```text
血压计 / 心率带 / 戒指
Blood-pressure monitor / heart-rate strap / ring
        │  BLE
        ▼
Flutter 设备驱动（解析报文）
Flutter device drivers (parse packets)
        │
        ▼
本机 SQLite 日志（先写入并读回，再上传）
Local SQLite journal (write, read back, then upload)
        │  POST /api/v1/devices/{id}/events
        │  超时后 GET 同一 event_id 读回
        │  After a timeout, GET the same event_id
        ▼
Go API（chi + SQLite）或 Workers API（Hono + D1）
Go API (chi + SQLite) or Workers API (Hono + D1)
        │
        ▼
浏览器管理页  /   电脑浏览器的蓝牙采集（读数记到所选账号）
Browser admin page at / , plus desktop Bluetooth collection (readings belong to the chosen account)
```

论文里的四项研究问题对应的功能和导出见 [docs/rq-mapping.md](docs/rq-mapping.md)，组件对照见 [docs/architecture.md](docs/architecture.md)。没有真实记录时，RQ 导出的比率是 `not_evaluable`，程序不会编造结果。

Features and exports for the four thesis research questions are in [docs/rq-mapping.md](docs/rq-mapping.md). The component map is in [docs/architecture.md](docs/architecture.md). When there is no real record, RQ rates are `not_evaluable`. The program does not invent results.

提醒、对照账、SUS 和任务计时在应用里。调试页可以看蓝牙原始字节，并注入断网、提交后超时、时钟异常。`server/devicesim` 与 `tools/device-sim` 用来在没有硬件时彩排同步，输出不能写入论文结果。

Reminders, the ground-truth ledger, SUS, and task timing live in the app. The debug page shows raw Bluetooth bytes and can inject a dropped network, a timeout after submit, or a bad clock. `server/devicesim` and `tools/device-sim` rehearse sync without hardware. Their output must not be written into thesis results.

客户端按广播名和服务 UUID 选择驱动：

The client picks a driver from the advertised name and service UUID:

| 驱动 / Driver | 目标设备 / Device | 蓝牙剖面 / Bluetooth profile |
| --- | --- | --- |
| 标准血压 / Standard blood pressure | 鱼跃 YE680B（蓝牙版） / Yuwell YE680B (Bluetooth) | Blood Pressure `0x1810`，测量特征 `0x2A35`（indicate），数值为 IEEE-11073 SFLOAT。可选对时：`0x2A08`，或 Current Time `0x1805` / `0x2A2B`。 Measurement `0x2A35` (indicate), IEEE-11073 SFLOAT. Optional time set: `0x2A08`, or Current Time `0x1805` / `0x2A2B`. |
| 标准心率 / Standard heart rate | 迈金 H303 胸带 / Magene H303 chest strap | Heart Rate `0x180D`，测量特征 `0x2A37`（notify），支持 uint8/uint16、佩戴状态、能耗和 RR 间期。 Measurement `0x2A37` (notify): uint8/uint16, worn state, energy, and RR intervals. |
| QRing 戒指 / QRing | Colmi R09、Yawell R05，以及同协议的 R02/R03/R06/R07/R10/R12 / Same protocol: R02/R03/R06/R07/R10/R12 | Gadgetbridge `yawell/ring` 的明文协议。实时和历史：步数、心率、血氧、睡眠、压力、HRV；体温仅 R09/R05，且必须先打开体温记录。 Cleartext protocol. Live and history: steps, heart rate, SpO2, sleep, stress, HRV. Temperature is R09/R05 only, and recording must be enabled first. |

戒指报文是 16 字节，最后一字节是前面载荷的校验和。SpO2、睡眠、体温走 big-data v2，载荷使用 CRC-16/MODBUS。实现对照的是 Gadgetbridge 的协议行为，没有把上游源码拷进本仓库。

A ring packet is 16 bytes. The last byte is the checksum of the payload before it. SpO2, sleep, and temperature use big-data v2 with CRC-16/MODBUS. The implementation follows Gadgetbridge's protocol behavior. Upstream source was not copied into this repository.

电脑上的 Chrome 或 Edge 也可以采集。管理页「蓝牙采集」用 Web Bluetooth 读取血压计、心率带和 Smart Ring，再按同一条事件契约上传。连接前要选择读数属于哪个账号。客户端同步则记在当前登录的病人、医生或看护者账号上。需要 HTTPS 或 localhost。

A desktop Chrome or Edge browser can collect too. The admin page's Bluetooth collect view uses Web Bluetooth for the blood-pressure monitor, heart-rate strap, and Smart Ring, then uploads through the same event contract. The operator chooses the account before connecting. A sync from the client is stored for the signed-in patient, doctor, or caregiver. It needs HTTPS or localhost.

## 环境 / Environment

- Go 1.27.5 或更新版本。`modernc.org/sqlite` 当前版本要求 Go 1.26 以上，这样可以不开 CGO、方便交叉编译。
  Go 1.27.5 or newer. The current `modernc.org/sqlite` needs Go 1.26+, so the build stays CGO-free and easy to cross-compile.
- Flutter stable（本仓库在 Flutter 3.50.1 / Dart 3.14.0 上跑过 `flutter analyze` 和 `flutter test`）。
  Flutter stable. This repo has passed `flutter analyze` and `flutter test` on Flutter 3.50.1 / Dart 3.14.0.
- 客户端测试在 Linux 上需要系统里的 `libsqlite3.so.0`。
  Client tests on Linux need the system's `libsqlite3.so.0`.

## 运行服务端 / Run the server

```bash
cd server
make test
make run
```

然后打开 <http://127.0.0.1:8080>。页面可以录入一条测量、按类型筛选，也可以删除设备和记录。

Then open <http://127.0.0.1:8080>. The page can enter one measurement, filter by type, and delete devices and records.

监听地址和数据库路径：

Listen address and database path:

```bash
# 环境变量 / environment variables
BYLW_ADDR=:9090 BYLW_DB=/tmp/bylw.db make -C server run

# 参数优先于环境变量 / flags override environment variables
cd server && go run ./cmd/server -addr :9090 -db /tmp/bylw.db
```

交叉编译示例：

Cross-compile example:

```bash
cd server
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o bin/bylw-server ./cmd/server
```

启动时会自动执行 `server/internal/migrate/sql` 里的迁移。重复启动不会重放已经记入 `schema_migrations` 的脚本。

Startup applies the migrations in `server/internal/migrate/sql`. A later start does not replay a script already recorded in `schema_migrations`.

Go 后台登录和管理员账号是分开的。库里还没有用户时，用 `BYLW_BOOTSTRAP_ADMIN_USER` 和至少 8 位的 `BYLW_BOOTSTRAP_ADMIN_PASSWORD` 创建第一个管理员。后台登录是 `POST /api/v1/admin/login`（管理员用户名）。客户端登录是 `POST /api/v1/auth/login`：没有绑定 Gmail 时用用户名和密码，已绑定则用 Gmail 和密码。两边的令牌不能互用。公网部署用下面的 Workers，不要把这个进程直接暴露出去。

Console sign-in and app accounts are separate. When the database has no user yet, `BYLW_BOOTSTRAP_ADMIN_USER` and a `BYLW_BOOTSTRAP_ADMIN_PASSWORD` of at least 8 characters create the first administrator. The console signs in with `POST /api/v1/admin/login` (administrator username). The client signs in with `POST /api/v1/auth/login`: a username and password when no Gmail is bound, or the Gmail and password when one is. Tokens from one side cannot be used on the other. For a public deployment use the Workers below. Do not expose this process directly.

## 公网入口 / Public entry

| 用途 / Use | 地址 / Address |
| --- | --- |
| 管理后台 / Admin console | <https://health.zzjteacher.com> |
| 客户端默认服务器 / Default client server | `https://health.zzjteacher.com` |
| Android 安装包（仅 64 位 ARM） / Android package (64-bit ARM only) | <https://health.zzjteacher.com/download/healthApp.apk> |

仓库里的安装包是 `worker/public/download/healthApp.apk`。`app/` 有改动并推到 `main` 时，`.github/workflows/android-apk.yml` 会重打这个 64 位包并提交回去，随后由 Cloudflare 部署。32 位手机不能安装。

The package in the repository is `worker/public/download/healthApp.apk`. When `app/` changes on `main`, `.github/workflows/android-apk.yml` rebuilds that 64-bit package and commits it. Cloudflare then deploys it. 32-bit phones cannot install it.

管理页可以新增和编辑账号，一个账号可以同时拥有管理员、医生、病人、看护者中的任意组合。记录页可以按账号筛选，并显示这个人各项测量的最近一次。只有设置了 `SEED_DEMO_ACCOUNTS=true` 和 `DEMO_ACCOUNT_PASSWORD`（Go 为 `BYLW_SEED_DEMO_ACCOUNTS`、`BYLW_DEMO_ACCOUNT_PASSWORD`）时，才会创建演示账号 `doctor1`、`doctor2`、`patient1`、`patient2`、`caregiver1`、`caregiver2`，密码是你设置的那个。公网站点不要设置。以前公开过的演示密码已停用，仍在使用它的账号需要管理员重置密码。`Patient 1` 这类带空格的显示名会按 `patient1` 登录。1 号和 2 号各自组成一组医患看护关系。

The admin page can add and edit accounts. One account can hold any combination of administrator, doctor, patient, and caregiver. Records can be filtered by account and show the latest value of each measurement for that person. Demo accounts `doctor1`, `doctor2`, `patient1`, `patient2`, `caregiver1`, and `caregiver2` are created only when `SEED_DEMO_ACCOUNTS=true` and `DEMO_ACCOUNT_PASSWORD` are set (`BYLW_SEED_DEMO_ACCOUNTS` and `BYLW_DEMO_ACCOUNT_PASSWORD` for Go), with the password you choose. Do not set them on a public site. The demo password published earlier is refused; an account that still uses it needs an administrator to reset it. A display name such as `Patient 1` signs in as `patient1`. Set 1 and set 2 are each one doctor, one patient, and one caregiver.

## Cloudflare Workers

接口和 Go 后台一致，Flutter 不用改请求格式。默认地址是 `https://health.zzjteacher.com`，设置里可以改回局域网的 Go 后台。已经保存过旧地址 `https://bylw-api.zzjteacher.com` 的安装会在下次读取设置时改到这个地址。管理员在网页里生成 6 位配对码，采集端 `POST /api/v1/devices/pair` 换设备令牌（10 分钟、一次有效）。RQ2 需要能对上 `device_id` 和 `match_key` 的佩戴、数据缺口或照护逾期对照；没有这类匹配行时召回率和特异度保持 `not_evaluable`，页面不会补成 0%。

The API matches the Go server, so Flutter does not change its request format. The default address is `https://health.zzjteacher.com`. Settings can point back at a LAN Go server. An install that already saved `https://bylw-api.zzjteacher.com` switches to the new address the next time settings are read. An administrator creates a 6-digit pairing code in the web page. The collector exchanges it with `POST /api/v1/devices/pair` for a device token (10 minutes, single use). RQ2 needs worn, data-gap, or care-attention ground truth that shares `device_id` and `match_key` with a device event. With no such matched rows, recall and specificity stay `not_evaluable`. The page does not fill them in as 0%.

本地检查：

Local check:

```bash
cd worker
npm ci
npm test
```

GitHub Actions 的 `ci.yml` 只跑测试，不部署。推到 `main` 后，由 Cloudflare 按 `worker/wrangler.toml` 部署公开站点。第一次手工部署仍要创建 D1，把 `database_id` 换成真实 id，执行合并后的 schema，并设置 secret。详细步骤见 [worker/README.md](worker/README.md)。打包产物是 `worker/deploy-bundle/index.js`，schema 是 `worker/deploy-bundle/schema.sql`。

The GitHub Actions `ci.yml` runs tests and does not deploy. A push to `main` is what Cloudflare deploys for the public site, using `worker/wrangler.toml`. A first manual deploy still creates the D1 database, puts the real `database_id` in that file, applies the combined schema, and sets the secrets. Steps are in [worker/README.md](worker/README.md). The bundle is `worker/deploy-bundle/index.js`. The schema is `worker/deploy-bundle/schema.sql`.

## 运行客户端 / Run the client

```bash
cd app
flutter pub get
flutter gen-l10n   # lib/l10n/gen 不入库，由 ARB 生成 / not committed; generated from ARB
flutter analyze
flutter test
flutter run
```

- 首页的“同步”按钮和自动同步都走 `SyncWorker`：把本机日志里待上传的事件逐条 `POST /api/v1/devices/{id}/events`。超时这类结果不明的情况先按 `event_id` 读回再决定是否重发；503、429 和断网按指数退避加抖动重试（尊重 `Retry-After`），4xx 拒绝不重试。旧的 `/api/sync` 上传已经下线。
  The home-screen Sync button and auto-sync both use `SyncWorker`. Pending journal events are posted one by one to `POST /api/v1/devices/{id}/events`. An unknown outcome such as a timeout is read back by `event_id` before a resend. 503, 429, and a dropped network retry with exponential backoff and jitter (honoring `Retry-After`). A 4xx rejection is not retried. The old `/api/sync` upload is gone.
- 本机 SQLite（日志、测量、戒指报文）开 WAL 和 `busy_timeout`，蓝牙回调、同步和界面读取可以同时进行。
  Local SQLite (journal, measurements, ring packets) uses WAL and `busy_timeout`, so Bluetooth callbacks, sync, and the UI can read at the same time.
- 设置页保存服务器根地址，默认 `https://health.zzjteacher.com`。设置里仍可改成电脑上 Go 后台的局域网地址，例如 `http://192.168.1.20:8080`。`http` 和 `https` 都可以。
  Settings stores the server root. The default is `https://health.zzjteacher.com`. It can be changed to a LAN Go server, for example `http://192.168.1.20:8080`. Both `http` and `https` work.
- 扫描页连接设备。血压计可以对时，戒指可以拉历史。R09/R05 同步前会先写体温记录开关。
  The scan page connects devices. The blood-pressure monitor can be time-set. The ring can pull history. R09/R05 writes the temperature-recording switch before sync.
- 设置页可切换界面语言，立即生效并记住选择；“跟随系统”按系统语言列表挑第一个支持的语言，找不到时用英语。
  Settings changes the UI language immediately and remembers it. Follow system picks the first supported language, otherwise English.
- 登录页在未绑定 Gmail 时用用户名和密码。新账号只能用 Google 注册，因此邮箱一定经过验证；已有账号仍可用密码登录。管理后台开启 Google 登录并填好网页客户端 ID 与回调地址后，客户端的 Google 登录会打开 Google 页面：尚未登录就进入登录页，已经登录则进入账号选择（`prompt=select_account`）。选中的 Gmail 若还没绑定，再输入已有账号的用户名和密码即可绑定。回调地址是设置里的 Redirect URI，默认 `https://health.zzjteacher.com/google/callback`，并且必须和 Google Cloud 里该网页客户端允许的地址一致。
  The sign-in page uses a username and password when no Gmail is bound. A new account needs Google sign-in, so its address is verified. Existing accounts keep their password sign-in. See [Google sign-in](docs/release/GOOGLE-OAUTH-SETUP.md). After the console turns Google sign-in on and saves the web client id and redirect URI, the client's Google button opens Google's page: the login page when there is no session, or the account chooser when one already exists (`prompt=select_account`). If that Gmail is not bound yet, the existing username and password attach it. The redirect is the Redirect URI in settings, by default `https://health.zzjteacher.com/google/callback`, and it must match the URI allowed for that web client in Google Cloud.

## 多语言 / Languages

应用和管理页都支持 13 种语言：简体中文、繁體中文、English、Español、Français、Deutsch、日本語、한국어、Português、Русский、العربية（从右到左排版）、हिन्दी、Filipino。

The app and the admin page support 13 languages: Simplified Chinese, Traditional Chinese, English, Spanish, French, German, Japanese, Korean, Portuguese, Russian, Arabic (right to left), Hindi, and Filipino.

- 应用：`app/lib/l10n/app_*.arb`，`app_en.arb` 是模板（含占位符说明）。新增文案先加到模板，再补齐其他 12 个文件；`test/l10n_test.dart` 会检查键集合一致、值非空、占位符一致。上传和存储的数据（设备型号、测量类型、事件字段）不随语言变化。
  App: `app/lib/l10n/app_*.arb`. `app_en.arb` is the template, including placeholder metadata. Add a string to the template first, then the other 12 files. `test/l10n_test.dart` checks that keys match, values are non-empty, and placeholders match. Uploaded and stored data (device model, measurement type, event fields) does not change with language.
- 管理页：`server/internal/web/locales/*.json` 内联进同一份 `index.html`。按 `Accept-Language` 选语言，页面菜单的选择存在 `localStorage`（`bylw_lang`）。Workers 的 `worker/src/admin-page.ts` 由 `npm run build:admin` 从 Go 的页面生成，Go 测试会在两份不一致时失败。
  Admin page: `server/internal/web/locales/*.json` is inlined into one `index.html`. The first language comes from `Accept-Language`. The menu choice is stored in `localStorage` (`bylw_lang`). `worker/src/admin-page.ts` is generated from the Go page by `npm run build:admin`. A Go test fails when the two copies differ.

`flutter_blue_plus` 2.x 把个人、非营利和教育用途标成 `License.nonprofit`。如果这个应用以后商用，需要改成 `License.commercial` 并取得对方的商业授权。

`flutter_blue_plus` 2.x marks personal, nonprofit, and educational use as `License.nonprofit`. A commercial app must switch to `License.commercial` and obtain that vendor's commercial license.

## HTTP API

Go 和 Workers 两端路径、状态码和 JSON 字段一致。早期的 `/api/devices`、`/api/measurements`、`/api/sync` 已被事件日志 API 取代，两端都没有这些路由。

Go and Workers share paths, status codes, and JSON fields. The early `/api/devices`, `/api/measurements`, and `/api/sync` routes were replaced by the event-journal API. Neither side still has them.

| 方法 / Method | 路径 / Path | 说明 / Description |
| --- | --- | --- |
| `GET` | `/health` | 存活检查，顺带 ping 数据库；失败是 503 `degraded`。 Liveness check, including a database ping. Failure is 503 `degraded`. |
| `GET` | `/ready` | 就绪检查，给负载均衡用。数据库可用且迁移完成才是 200；停机排空期间是 503 `draining`。 Readiness for a load balancer. 200 only when the database is usable and migrations are applied. 503 `draining` while shutting down. |
| `GET` | `/` | 管理页（13 种语言），含电脑蓝牙采集。 Admin page (13 languages), including desktop Bluetooth collection. |
| `POST` | `/api/v1/admin/login` | 管理后台登录（用户名）。返回 `audience` 为 `console`。 Console sign-in (username). `audience` is `console`. |
| `POST` | `/api/v1/auth/login` | 客户端登录。未绑定 Gmail 时提交 `username` 和 `password`；已绑定则提交 `email` 和 `password`。返回 `audience` 为 `client`。管理员用户名会被拒绝。 Client sign-in. Send `username` and `password` when no Gmail is bound, or `email` and `password` when one is. `audience` is `client`. An administrator username is rejected. |
| `GET` | `/google/start` | healthApp 在浏览器中打开，带上手机密钥的哈希，再转到 Google。 healthApp opens it in the browser with the hash of a secret. It goes on to Google. |
| `POST` | `/api/v1/auth/register` | 新账号，必须带 Google 票据或 ID token；角色只能是病人、医生、看护者。 New account. Needs a Google ticket or ID token. Role patient, doctor or caregiver. |
| `GET` | `/google/callback` | Google 授权码回调。成功后跳回 `bylwapp://auth`。 Google authorization-code callback. On success it returns to `bylwapp://auth`. |
| `POST` | `/api/v1/auth/google/finish` | 用回调票据和手机密钥（`verifier`）完成 Google 登录。尚未绑定的 Gmail 返回 404 `account not bound`。 Finish Google sign-in with the callback ticket and the phone's secret (`verifier`). An unbound Gmail returns 404 `account not bound`. |
| `POST` | `/api/v1/auth/google/bind` | 把已验证的 Gmail 绑定到已有用户名账号。 Bind a verified Gmail address to an existing username account. |
| `POST` | `/api/v1/devices/pair` | 用 6 位配对码换设备令牌。 Exchange a 6-digit pairing code for a device token. |
| `POST` | `/api/v1/devices/register` | 采集端登记。新设备要带登录令牌，已有设备要带当前 `device_token` 或由所有者登录。 Collector registration. A new id needs a signed-in caller; an existing id needs its current `device_token` or its signed-in owner. |
| `GET` | `/api/v1/devices/me` | 当前设备令牌对应的设备。 Device that owns the current device token. |
| `POST` | `/api/v1/devices/{id}/events` | 上传一条事件（设备令牌）。相同 `event_id` + `payload_hash` 是 duplicate；同 id 不同哈希是 conflict，保留第一份。 Upload one event (device token). The same `event_id` + `payload_hash` is a duplicate. The same id with a different hash is a conflict, and the first copy is kept. |
| `GET` | `/api/v1/devices/{id}/events/{event_id}` | 读回，用于超时后的对账。 Read-back, used to reconcile after a timeout. |
| `GET` | `/api/v1/dashboard/events` `devices` `conflicts` `series` | 护理者或管理员。`events` 可用 `owner` 按用户名筛选。 Caregiver or administrator. `events` accepts `owner` to filter by username. |
| `GET` | `/download/healthApp.apk` | 64 位 Android 安装包。 The 64-bit Android package. |
| `GET` | `/api/v1/exports/rq1.json` … `rq4.json`，`events.json` `events.csv` `reconciliation.json` | 分母为 0 时 `not_evaluable`。 `not_evaluable` when the denominator is 0. |
| `GET` `POST` | `/api/v1/ground-truth`，`POST /api/v1/ground-truth/import` | 对照账。 Ground-truth ledger. |
| `POST` | `/api/v1/admin/users` `devices` `devices/{id}/tokens` `devices/{id}/pairing-codes` | 仅管理员。 Administrator only. |

事件里的 `sensor_kind` 是 `blood_pressure`、`heart_rate` 或 `ring`；`measurement_type` 可以是 `blood_pressure`、`heart_rate`、`steps`、`spo2`、`sleep`、`sleep_session`、`stress`、`hrv`、`temperature`。`values` 必须是 JSON 对象，字段随类型变化，例如心率的 `bpm` 和 `rr_intervals_ms`，睡眠的 `stage` 和 `duration_min`，体温的 `celsius`。

`sensor_kind` is `blood_pressure`, `heart_rate`, or `ring`. `measurement_type` may be `blood_pressure`, `heart_rate`, `steps`, `spo2`, `sleep`, `sleep_session`, `stress`, `hrv`, or `temperature`. `values` must be a JSON object. Fields depend on the type, for example `bpm` and `rr_intervals_ms` for heart rate, `stage` and `duration_min` for sleep, and `celsius` for temperature.

### 并发与可用性 / Concurrency and availability

- 写入幂等：同一事件并发提交只落库一次，其余返回 duplicate。数据库忙或繁忙排队超时返回 503 `server busy` 并带 `Retry-After`，客户端据此退避重试。
  Idempotent writes: concurrent submits of the same event store it once. The rest return duplicate. A locked database or a queue wait that times out returns 503 `server busy` with `Retry-After`. The client backs off from that.
- Go：SQLite 开 WAL，单写连接（`BEGIN IMMEDIATE` + busy 重试）加只读连接池；读写超时、请求头和 1 MiB 请求体上限、panic 恢复、并发上限 `BYLW_MAX_INFLIGHT`（默认 256）。收到 SIGINT/SIGTERM 后 `/ready` 先变 503，再排空进行中的请求，最后做 WAL checkpoint 并关闭数据库。
  Go: SQLite WAL, one writer (`BEGIN IMMEDIATE` plus busy retries) and a read-only pool. Read and write timeouts, header and 1 MiB body limits, panic recovery, and an in-flight cap `BYLW_MAX_INFLIGHT` (default 256). After SIGINT/SIGTERM, `/ready` becomes 503, in-flight requests drain, then a WAL checkpoint runs and the database closes.
- Workers：登记、配对、上传和对照账导入都是单个 D1 batch，不会写一半。
  Workers: registration, pairing, upload, and ground-truth import each run as one D1 batch, so a write is not left half done.

## 测试 / Tests

```bash
make server-test   # go vet + go test
make server-race   # go test -race，需要 cgo 和 gcc / needs cgo and gcc
make app-test      # 先 flutter gen-l10n / runs flutter gen-l10n first
make worker-test
```

服务端测试覆盖配置优先级、迁移可重复执行、健康检查和就绪检查、并发上传的幂等、配对码竞争、繁忙重试、优雅停机、管理页以及多语言文案完整性。客户端测试除了同步的退避、读回对账和并发写入，还用样例字节覆盖：

Server tests cover config precedence, repeatable migrations, health and readiness, idempotent concurrent uploads, pairing-code races, busy retries, graceful shutdown, the admin page, and complete translations. Client tests cover sync backoff, read-back reconciliation, and concurrent writes, plus sample bytes for:

- 血压 SFLOAT（含 NaN、无穷和一位小数）以及 `0x2A35` 标志位。
  Blood-pressure SFLOAT (NaN, infinities, and one decimal place) and the `0x2A35` flags.
- 心率 `0x2A37` 的 uint8/uint16、佩戴状态、能耗和 RR。
  Heart-rate `0x2A37` uint8/uint16, worn state, energy, and RR.
- 戒指 16 字节校验和、CRC-16/MODBUS、活动/心率/血氧/睡眠/压力/HRV/体温解码，以及历史同步状态机。
  Ring 16-byte checksum, CRC-16/MODBUS, activity/heart-rate/SpO2/sleep/stress/HRV/temperature decoding, and the history-sync state machine.

## 还没在真机上验证的部分 / Not yet checked on hardware

开发环境里没有蓝牙硬件，下面这些在代码里标了 `TODO(hardware)`：

This development environment has no Bluetooth hardware. The items below are marked `TODO(hardware)` in the code:

- YE680B 实际暴露的是 `0x2A08` 还是 Current Time，以及 indicate 在 iOS 上的表现。
  Whether a YE680B actually exposes `0x2A08` or Current Time, and how indicate behaves on iOS.
- H303 是否完全按标准心率剖面通知，有没有厂商附加字节。
  Whether the H303 notifies exactly as the standard heart-rate profile, and whether the vendor appends extra bytes.
- 戒指连接后的 MTU、分包、无应答超时，以及 R09/R05 写入体温开关后是否真的开始记录。
  Ring MTU, fragmentation, and no-response timeout after connect, and whether R09/R05 really starts recording after the temperature switch is written.
- 戒指时间没有时区字段，当前把表盘时间当成 UTC 存储。
  Ring time has no time-zone field. The face time is stored as UTC.
- `flutter_blue_plus` 的扫描和连接只在代码路径里接好，没有实机日志。
  `flutter_blue_plus` scan and connect are wired in code only. There is no device log yet.

解析和上传本身不依赖真机，可以用上面的单元测试和管理页手动录入检查。

Parsing and upload do not need a real device. The unit tests above and a manual entry on the admin page can check them.
