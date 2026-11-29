# 架构对照 / Architecture mapping

论文里的床旁信息亭仍是论证结构。当前代码没有 ESP32，也没有改论文正文。手机应用加上三只 BLE 设备承担原来信息亭的采集角色，Go + SQLite 承担原来 Firebase 的副本和授权角色。同一套 HTTP 契约也可以部署成 Cloudflare Workers + D1（`worker/`）；Go 后台留在仓库里，给本机和局域网用。

| 论文里的部分 Thesis component | 现在的实现 Current implementation |
| --- | --- |
| 床旁传感器与界面 kiosk sensors and bedside UI | `app/` 里的 Flutter 采集端，外加鱼跃 YE680B、迈金 H303、Colmi/Yawell R09/R05。解析器仍在 `app/lib/ble/`。 |
| 事件身份 event_id + payload_hash | `bylw-measure/1`。哈希是规范 JSON 的 SHA-256，见 `server/schema` 与 `app/lib/journal/canonical_event.dart`。 |
| MicroSD 本地日志 local-first journal | 手机 SQLite `journal` 表。写入后再读回核对哈希，才允许上传。 |
| 同步工人 sync worker | `app/lib/sync/sync_worker.dart`，以及 `server/devicesim` 彩排。支持自动同步和“立即同步”。同一日志同时只跑一轮；暂时性失败按指数退避加抖动重试，结果不明时先读回再决定是否重发。 |
| Firebase Realtime Database | `POST/GET /api/v1/devices/{device_id}/events/{event_id}`。相同 id 且哈希相同是 duplicate；哈希不同是 conflict，保留第一份回执。 |
| Firebase Auth 与默认拒绝的规则 | 采集端设备令牌；护理者 / 管理员登录。未携带凭据拒绝访问。设备令牌不能看后台，护理者不能签发令牌。 |
| 护理者仪表板 dashboard | `server/internal/web/index.html`，Workers 侧把同一页面内联进 `worker/src/admin-page.ts`。最近 100 条、每台采集端状态、同步是否偏旧、冲突、测量趋势。管理员还可以发 6 位配对码。 |
| 降级状态 degraded operating state | `NOMINAL`、`BLE_DISCONNECTED`、`NETWORK_DEGRADED`、`AUTH_FAILURE`、`CLOCK_DEGRADED`。调试页可以注入断网、提交后超时和时钟异常。 |
| 独立 ground truth | `ground_truth` 表、CSV 导入、应用里的对照账。RQ2 只在 match_key 对上时计算混淆矩阵。 |
| 并发与可用性 concurrency and availability | 手机与 Go 端 SQLite 都开 WAL 和 busy_timeout；Go 单写连接加只读池，Workers 每次写入是一个 D1 batch。重复或并发提交幂等。忙时 503 + `Retry-After`。`/health` 看存活，`/ready` 看就绪；Go 收到停机信号先排空请求再关库。 |
| 多语言 localization | 应用与管理页各 13 种语言，阿拉伯语从右到左。只翻译界面；事件字段、设备型号和导出内容不随语言变化，因此不影响 payload_hash 和 RQ 计算。 |
| Chapter 4 导出 | `/api/v1/exports/rq1.json` 到 `rq4.json`，以及事件 CSV/JSON 和对账 JSON。分母为 0 时状态是 `not_evaluable`，不填一个假装测出来的比率。 |

这些导出是证据格式，不是已经完成的实验结果。
