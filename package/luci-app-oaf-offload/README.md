# luci-app-oaf-offload

把「硬件流卸载」和 OAF（应用过滤）之间的来回切换做成一个独立页面，从 `luci-app-appfilter` 的 Lua 补丁里拆出来。

菜单入口：**网络 → OAF 硬件卸载**（`admin/network/oaf-offload`）。

![OAF 硬件卸载页面](screenshots/oaf-offload-zh.png)

## 为什么需要它

OAF 依赖逐包看流量，硬件流卸载（flow offload）会把已建立的连接直接丢给交换芯片，两边冲突。常见现象是开了 OAF 之后规则不生效，或者开了卸载之后 CPU 占用正常但过滤全部失效。

上游的做法是单向关闭：`hnat.sh` 只会把卸载关掉，不会帮你关回去。这个页面的作用是**可逆**：关闭卸载前先把当前值记下来，恢复时按原值写回，原本没有的字段就删掉。

## 页面上的东西

- **当前状态**：读 `/etc/oaf-offload.state` 和当前 `firewall` 配置，显示卸载值、是否存过原值
- **立即关闭卸载**：等价于 `/usr/bin/oaf-offload on`
- **恢复原始设置**：等价于 `/usr/bin/oaf-offload restore`，只在存过原值时才可用

原始值存在 `/etc/oaf-offload.state`，已加进 `/etc/sysupgrade.conf`，重启和升级都保留。

## 自动联动

如果不希望每次手动点，可以让 OAF 服务自己带：

- `appfilter.global.auto_disable_offload=1` — OAF 启动时自动关闭卸载
- `appfilter.global.auto_restore_offload=0` — 停止 OAF 时不自动恢复，留给页面手动点

两个键由 `/etc/init.d/appfilter` 读取，默认值在 `/etc/uci-defaults/99-custom-settings` 里设置。

## 依赖

- `/usr/bin/oaf-offload`（由 `open-app-filter` 包提供）
- 没装 OAF 时页面仍能打开，状态照常显示，但开关和按钮不可用，并提示先装 `open-app-filter`