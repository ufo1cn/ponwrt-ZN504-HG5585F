#
# luci-app-oaf-offload —— OAF 硬件卸载控制（从 luci-app-appfilter 的 Lua 补丁里独立出来）
#
include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-oaf-offload
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

PKG_LICENSE:=Apache-2.0
PKG_MAINTAINER:=ufo1cn

LUCI_TITLE:=LuCI OAF offload control
LUCI_DESCRIPTION:=Inspect and hand over flow/hardware offloading for the OpenAppFilter service, without patching its Lua application
LUCI_DEPENDS:=+luci-base +rpcd-mod-ucode
LUCI_PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature