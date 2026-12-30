# bylwapp 服务端

Go 管理后台。SQLite 使用纯 Go 驱动 `modernc.org/sqlite`，`CGO_ENABLED=0` 即可编译。

```bash
make test
make run
```

默认监听 `:8080`，数据库文件是 `data/bylw.db`。也可以用环境变量或参数：

```bash
BYLW_ADDR=:9090 BYLW_DB=/tmp/bylw.db go run ./cmd/server
go run ./cmd/server -addr :9090 -db /tmp/bylw.db
```

浏览器打开 `http://127.0.0.1:8080`。接口说明见仓库根目录的 README。

## 演示账号与访问安全

- 默认不创建演示账号。只有同时设置 `BYLW_SEED_DEMO_ACCOUNTS=true` 和至少 6 位的 `BYLW_DEMO_ACCOUNT_PASSWORD` 才会创建，密码由部署者自己定。不要在公网环境打开。
- 仓库以前公开过的密码在非演示环境里不能登录，也不能再设置；旧账号需要管理员重置密码。
- 登录和配对码按来源地址限次，次数存在数据库里，重启后仍然有效。来源地址取 TCP 连接的对端，不读取转发头；放在反向代理后面时，所有用户会共用同一个地址的额度。
