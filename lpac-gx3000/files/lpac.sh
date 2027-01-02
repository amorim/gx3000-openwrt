#!/bin/sh

# shellcheck source=/dev/null
. /lib/config/uci.sh

APDU_BACKEND="$(uci_get lpac global apdu_backend uqmi)"
APDU_DEBUG="$(uci_get lpac global apdu_debug 0)"

HTTP_BACKEND="$(uci_get lpac global http_backend curl)"
HTTP_DEBUG="$(uci_get lpac global http_debug 0)"

CUSTOM_ISD_R_AID="$(uci_get lpac global custom_isd_r_aid A0000005591010FFFFFFFF8900000100)"

export LPAC_HTTP="$HTTP_BACKEND"
if [ "$HTTP_DEBUG" -eq 1 ]; then
	export LIBEUICC_DEBUG_HTTP="1"
fi

export LPAC_APDU="$APDU_BACKEND"
if [ "$APDU_DEBUG" -eq 1 ]; then
	export LIBEUICC_DEBUG_APDU="1"
fi

if [ "$APDU_BACKEND" = "at" ]; then
	AT_DEVICE="$(uci_get lpac at device /dev/ttyUSB2)"
	AT_DEBUG="$(uci_get lpac at debug 0)"
	export LPAC_APDU_AT_DEVICE="$AT_DEVICE"
	export LPAC_APDU_AT_DEBUG="$AT_DEBUG"
elif [ "$APDU_BACKEND" = "uqmi" ]; then
	UQMI_DEV="$(uci_get lpac uqmi device /dev/cdc-wdm0)"
	UQMI_DEBUG="$(uci_get lpac uqmi debug 0)"
	export LPAC_QMI_DEV="$UQMI_DEV"
	export LPAC_QMI_DEBUG="$UQMI_DEBUG"
	GX3000=/usr/libexec/lpac-gx3000
	if grep -q 'intelbras,gx3000' /proc/device-tree/compatible 2>/dev/null; then
		export PATH="$GX3000:$PATH" # its "uqmi" reaches the card with AT+CSIM
		# A libcurl.so.4 that is the one with GnuTLS: mbedTLS refuses the certificates of the eSIM
		# servers, for their critical policy of the GSMA.
		[ -e "$GX3000/lib/libcurl.so.4" ] && export LD_LIBRARY_PATH="$GX3000/lib"
	else
		GX3000=
	fi
elif [ "$APDU_BACKEND" = "mbim" ]; then
	MBIM_DEVICE="$(uci_get lpac mbim device /dev/cdc-wdm0)"
	MBIM_PROXY="$(uci_get lpac mbim proxy 1)"
	MBIM_SKIP_SLOT_MAPPING="$(uci_get lpac mbim skip_slot_mapping 0)"
	export LPAC_APDU_MBIM_DEVICE="$MBIM_DEVICE"
	export LPAC_APDU_MBIM_USE_PROXY="$MBIM_PROXY"
	export LPAC_APDU_MBIM_SKIP_SLOT_MAPPING="$MBIM_SKIP_SLOT_MAPPING"
fi

export LPAC_CUSTOM_ISD_R_AID="$CUSTOM_ISD_R_AID"

case "$1" in
	-\?|--help|-h|-V|--version)
		shift
		exec /usr/lib/lpac version "$@"
		;;
esac

case "${GX3000:+$1 $2}" in
	"profile disable")
		# Enabling another profile already disables this one; alone, it would leave the router without a line.
		echo '{"type":"lpa","payload":{"code":-1,"message":"es10c_disable_profile","data":"active profile is kept"}}'
		exit 1
		;;
	"profile enable")
		if "$GX3000/switched" busy; then
			echo '{"type":"lpa","payload":{"code":-1,"message":"es10c_enable_profile","data":"call in progress"}}'
			exit 1
		fi
		# The reload below takes the place of the refresh, which cards refuse while the modem uses them.
		[ "$(uci_get lpac gx3000 reload 1)" = 1 ] && set -- "$1" "$2" "$3" 0
		# A card in use by the modem answers "busy", which lpac reports as "unknown" and changes nothing.
		for try in 1 2 3 4 5 6; do
			out="$(/usr/lib/lpac "$@")"
			code=$?
			case "$out" in
				*'"data":"unknown"'*) [ "$try" = 6 ] || sleep 2 ;;
				*) break ;;
			esac
		done
		printf '%s\n' "$out"
		case "$out" in
			*'"code":0'*)
				# Through procd, so that it does not keep the lock of the page.
				if [ "$(uci_get lpac gx3000 reload 1)" = 1 ]; then
					ubus call service delete '{"name":"lpac-switched"}' >/dev/null 2>&1
					ubus call service add "{\"name\":\"lpac-switched\",\"instances\":{\"main\":{\"command\":[\"$GX3000/switched\"]}}}" >/dev/null 2>&1
				fi
				;;
		esac
		exit "$code"
		;;
esac

exec /usr/lib/lpac "$@"
