# SPDX-License-Identifier: AGPL-3.0-only
# mdd-phone comes built from the releases of router-phone, because the AMR codecs that it links are not in
# the feeds of OpenWrt. SOURCE.txt, in the same file, names the exact source, and .github/workflows/release.yml
# of that repository builds it. The file is the one of the NX620v: the program serves both routers.

include $(TOPDIR)/rules.mk

PKG_NAME:=gx3000-vowifi
PKG_VERSION:=0.3.4
PKG_RELEASE:=1

PKG_SOURCE:=nx620v-all-$(PKG_VERSION)-arm64.tar.gz
PKG_SOURCE_URL:=https://github.com/diogosilvan/router-phone/releases/download/v$(PKG_VERSION)
PKG_HASH:=cfc245fe94ca32ca2606c329c04b6429a7246f8ee1b65fa63a6614de803feca7
PKG_BUILD_DIR:=$(BUILD_DIR)/$(PKG_NAME)-$(PKG_VERSION)
UNPACK_CMD=mkdir -p $(PKG_BUILD_DIR) && gzip -dc $(DL_DIR)/$(PKG_SOURCE) | tar -C $(PKG_BUILD_DIR) -xf -

PKG_LICENSE:=AGPL-3.0-only
PKG_LICENSE_FILES:=LICENSE-AGPL-3.0.txt

include $(INCLUDE_DIR)/package.mk

# A Go program without section headers: there is nothing left to strip.
RSTRIP:=:
STRIP:=:

define Package/gx3000-vowifi
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Telephony
  TITLE:=Wi-Fi calling as a SIP extension, with a LuCI page
  URL:=https://github.com/diogosilvan/router-phone
  DEPENDS:=@aarch64 +curl +jsonfilter +uqmi +luci-base +rpcd-mod-ucode \
	+ucode-mod-fs +ucode-mod-ubus +ucode-mod-uci
endef

define Package/gx3000-vowifi/description
  Registers the SIM of the Intelbras GX3000 on the Wi-Fi calling of the carrier
  and offers the line as a SIP extension on the LAN. It comes turned off. While
  it is on, the RJ-11 port does not call. Needs the at-daemon of QModem.
endef

define Package/gx3000-vowifi/conffiles
/etc/config/vowifi
endef

define Build/Configure
endef

define Build/Compile
endef

define Package/gx3000-vowifi/install
	$(INSTALL_DIR) $(1)/usr/bin $(1)/usr/share/doc/gx3000-vowifi
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/mdd-phone $(1)/usr/bin/
	$(foreach p,mdd-sip mdd-vowifi mdd-aka-at,$(LN) mdd-phone $(1)/usr/bin/$(p);)
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/*.txt $(1)/usr/share/doc/gx3000-vowifi/
	gzip -9n $(1)/usr/share/doc/gx3000-vowifi/*LICENSE*.txt
	$(CP) ./files/* $(1)/
	chmod 755 $(1)/etc/init.d/vowifi $(1)/usr/libexec/vowifi/vowifi-phone
endef

define Package/gx3000-vowifi/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
rm -f /tmp/luci-indexcache*
/etc/init.d/rpcd reload
exit 0
endef

# Returns the calls to the modem before the programs go away.
define Package/gx3000-vowifi/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/vowifi stop
i=0; while [ -e /var/run/vowifi/modem-voice-off ] && [ $$i -lt 45 ]; do sleep 1; i=$$((i+1)); done
exit 0
endef

$(eval $(call BuildPackage,gx3000-vowifi))
