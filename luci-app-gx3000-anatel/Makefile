# SPDX-License-Identifier: GPL-2.0-only

include $(TOPDIR)/rules.mk

LUCI_TITLE:=GX3000 Diagnostics (Efira DIAG/QMI) & Anatel ERB Map
LUCI_DESCRIPTION:=Modem Diagnostics daemon control (efira-diagd over PCIe MHI DIAG + QRTR QMI) and browser-side Anatel ERB Map with Timing Advance serving-tower estimation for Intelbras GX3000.
LUCI_DEPENDS:=+luci-base +rpcd-mod-ucode +gx3000-efira-diagd +curl
LUCI_PKGARCH:=all
LUCI_MINIFY_CSS:=0
LUCI_MINIFY_JS:=0

PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

define Package/luci-app-gx3000-anatel/conffiles
/etc/config/gx3000_anatel
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
