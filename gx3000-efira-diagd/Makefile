# SPDX-License-Identifier: GPL-3.0-only

include $(TOPDIR)/rules.mk

PKG_NAME:=gx3000-efira-diagd
PKG_VERSION:=151
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-only

include $(INCLUDE_DIR)/package.mk

define Package/gx3000-efira-diagd
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=Efira DIAG + QMI daemon for Intelbras GX3000 (FM160-EAU)
  DEPENDS:=+kmod-qrtr-mhi +libpthread
endef

define Package/gx3000-efira-diagd/description
  Streams Qualcomm DIAG logs over PCIe MHI (/dev/wwan0qcdm0, full 16 KB MTU)
  and QMI over QRTR (mhi0_IPCR) over TCP (default port 43555) for both
  the remote Efira app and the LuCI Anatel Map / Diagnostics pages.
endef

define Package/gx3000-efira-diagd/conffiles
/etc/config/gx3000_diag
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) -O2 -D_GNU_SOURCE -DEFIRA_NO_LIBDIAG -DEFIRA_WITH_QMI -DEFIRA_QMI_EMBED \
		-Wno-format-truncation $(TARGET_LDFLAGS) \
		-o $(PKG_BUILD_DIR)/efira-diagd \
		$(PKG_BUILD_DIR)/efira-diagd.c $(PKG_BUILD_DIR)/efira-qmid.c -lm -lpthread
	$(TARGET_CC) $(TARGET_CFLAGS) -O2 $(TARGET_LDFLAGS) \
		-o $(PKG_BUILD_DIR)/efira-diag-query \
		$(PKG_BUILD_DIR)/efira-diag-query.c
endef

define Package/gx3000-efira-diagd/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/config $(1)/etc/init.d
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/efira-diagd $(1)/usr/sbin/efira-diagd
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/efira-diag-query $(1)/usr/sbin/efira-diag-query
	$(INSTALL_BIN) ./files/efira-diagd-run $(1)/usr/sbin/efira-diagd-run
	$(INSTALL_BIN) ./files/efira-diagd.init $(1)/etc/init.d/efira-diagd
	$(INSTALL_CONF) ./files/gx3000_diag.uci $(1)/etc/config/gx3000_diag
endef

$(eval $(call BuildPackage,gx3000-efira-diagd))
