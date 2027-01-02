# SPDX-License-Identifier: AGPL-3.0-only

include $(TOPDIR)/rules.mk

# The feed "packages" has an lpac too, which cannot reach the card on this router: hence the name.
PKG_NAME:=lpac-gx3000
PKG_VERSION:=2.3.0
PKG_RELEASE:=9

PKG_SOURCE:=lpac-$(PKG_VERSION).tar.gz
PKG_SOURCE_URL:=https://codeload.github.com/estkme-group/lpac/tar.gz/refs/tags/v$(PKG_VERSION)?
PKG_HASH:=661dffbd1e9e5732dab4a0bb0a9837d4906c8c66bd748bda262fe3e8d3e420f6
PKG_BUILD_DIR:=$(BUILD_DIR)/$(PKG_NAME)/lpac-$(PKG_VERSION)

PKG_MAINTAINER:=As-tsaqib <0xfiqks@gmail.com>
PKG_LICENSE:=AGPL-3.0-only LGPL-2.0-only

CMAKE_INSTALL:=1

include $(INCLUDE_DIR)/package.mk
include $(INCLUDE_DIR)/cmake.mk

define Package/lpac-gx3000
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=eSIM profile manager (lpac) for the Intelbras GX3000
  DEPENDS:=+libcurl +libcurl-gnutls +uqmi
  CONFLICTS:=lpac
  URL:=https://github.com/estkme-group/lpac
endef

define Package/lpac-gx3000/description
  lpac is an eUICC eSIM LPA manager written in C. This downstream
  compatibility build uses lpac v2.3.0 with the upstream environment and
  version fixes, detailed SM-DS discovery, strict notification sequence
  handling, and selected fixes through lpac pull request 444.
endef

define Package/lpac-gx3000/conffiles
/etc/config/lpac
endef

TARGET_CFLAGS += $(FPIC)

CMAKE_OPTIONS += \
  -DLPAC_WITH_APDU_PCSC=OFF \
  -DLPAC_WITH_APDU_AT=ON \
  -DLPAC_WITH_APDU_UQMI=ON \
  -DLPAC_WITH_APDU_MBIM=OFF \
  -DLPAC_WITH_APDU_QMI_QRTR=OFF

define Package/lpac-gx3000/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) ./files/lpac.sh $(1)/usr/bin/lpac

	$(INSTALL_DIR) $(1)/etc/config
	$(CP) ./files/lpac.uci $(1)/etc/config/lpac

	$(INSTALL_DIR) $(1)/usr/lib
	$(INSTALL_BIN) $(PKG_INSTALL_DIR)/usr/bin/lpac $(1)/usr/lib/lpac

	$(INSTALL_DIR) $(1)/usr/libexec/lpac-gx3000 $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/gx3000/uqmi ./files/gx3000/switched $(1)/usr/libexec/lpac-gx3000/
	$(INSTALL_DIR) $(1)/usr/libexec/lpac-gx3000/lib
	$(LN) /usr/lib/libcurl-gnutls.so.4 $(1)/usr/libexec/lpac-gx3000/lib/libcurl.so.4
	$(INSTALL_DATA) ./files/gx3000/defaults $(1)/etc/uci-defaults/90-lpac-gx3000
endef

$(eval $(call BuildPackage,lpac-gx3000))
