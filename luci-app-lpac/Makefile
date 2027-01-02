# SPDX-License-Identifier: Apache-2.0

include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI support for lpac
LUCI_DESCRIPTION:=Manage eUICC information and eSIM profiles with lpac
LUCI_DEPENDS:=+luci-base +lpac-gx3000 +ucode-mod-uloop
LUCI_MINIFY_JS:=0
LUCI_MINIFY_CSS:=0

define Package/luci-app-lpac/conffiles
/etc/config/luci_lpac
endef

PKG_VERSION:=27.1.4
PKG_RELEASE:=1

LUCI_MAINTAINER:=As-tsaqib <0xfiqks@gmail.com>
PKG_LICENSE:=Apache-2.0

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
