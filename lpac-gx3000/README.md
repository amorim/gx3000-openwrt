# lpac on the Intelbras GX3000

The FM160 modem of this router answers "Access denied" when QMI opens the eSIM application of the card, and refuses `AT+CCHO`. It accepts `AT+CSIM`. On this router only, `/usr/bin/lpac` puts `/usr/libexec/lpac-gx3000` first in `PATH`, where a program named `uqmi` takes the requests of lpac's uqmi driver and sends them with `AT+CSIM` through the `at-daemon` ubus object. The backend is still called `uqmi` in the page.

`profile disable` is refused: enabling another profile already replaces the one in use. After `profile enable`, `switched` makes the modem read the card again (`AT+CFUN=0`, then `1`) and starts the SIP phone of the `gx3000-vowifi` package again, if it was on. The page has an option for this, in Settings. The mobile internet stops for about a minute. The change is refused during a call.

Options, in `/etc/config/lpac`, section `gx3000`: `reload` (`0` does not reload the card nor start the SIP phone), `phone` (`0` leaves the SIP phone stopped after a change), `port` (AT port) and `object` (ubus object, for tests).

The tests, with a simulated card, are in [gx3000-esim](https://github.com/diogosilvan/gx3000-esim), where this package and the page are maintained.

The servers that hand out profiles have certificates with a critical policy of the GSMA, which mbedTLS, the library of OpenWrt's libcurl, refuses (`X509 - Unavailable feature`). On the GX3000, `lpac` uses `libcurl-gnutls` instead, through a link in `/usr/libexec/lpac-gx3000/lib`. The rest of the system keeps its own.

**Tested** on a GX3000 against that simulated card: information, list with icons, enable, nickname, delete, a block that takes 33 seconds and a channel left open by a killed lpac. On a real removable eSIM card, the information, the four profiles and the notifications were read, and profiles were changed, with the reload of the modem and the SIP phone started again. A profile was downloaded and others were deleted from the page.
