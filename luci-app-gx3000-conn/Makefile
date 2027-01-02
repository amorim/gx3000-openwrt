# SPDX-License-Identifier: GPL-2.0-only

include $(TOPDIR)/rules.mk

LUCI_TITLE:=GX3000 Connection Info (Efira-inspired UI)
LUCI_DESCRIPTION:=Live 5G/4G cellular RF metrics, Multi-WAN failover status/switcher, and throughput charts for Intelbras GX3000.
LUCI_DEPENDS:=+luci-base +rpcd-mod-ucode +uqmi +ucode-mod-uloop +coreutils-timeout
LUCI_PKGARCH:=all
LUCI_MINIFY_CSS:=0

PKG_VERSION:=1.2.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

define Package/luci-app-gx3000-conn/conffiles
/etc/config/gx3000_leds
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
