# Intelbras GX3000 — OpenWrt com NSS

Port do **OpenWrt** para o roteador 5G **Intelbras GX3000**, baseado em **[`kuncy7/openwrt-nss-edma`](https://github.com/kuncy7/openwrt-nss-edma)** (branch `c3po-tag-8021q`, **Linux 6.18.68 AArch64**, aceleração por hardware **Qualcomm NSS 12.5-210** via `stmmac` + DSA + `ath11k` + PCIe MHI `rmnet_rx`).

> **Status: funcionando em produção** — boot frio até conexão 5G NR dual-stack (`rmnet0` **QMAPv5** em `mhi_hwip0` + NSS `rmnet_rx`) com failover Multi-WAN (`mwan3`), painel Efira-style, `qmodem`, `btop`, temas Bootstrap/Footstrap/Argon, LEDs frontais AW9523B + portas `lan1`/`lan2`, guarda simétrica contra vazamento de IPv6 e correção de crash sob speedtest Wi-Fi.
> Todos os ajustes de kernel, modem 5G (FM160-EAU), QMAPv5, QMI, PM, LEDs e desativação de `nft_flow_offload` já estão **embutidos diretamente na imagem**. O firmware original da Intelbras permanece intacto no outro slot A/B (`mtd16`), permitindo rollback seguro a qualquer momento.

> **Nota:** em versões futuras serão adicionados mais pacotes por padrão na imagem.

---

## Status verificado

| Subsistema | Status |
|---|---|
| **Kernel / OS** | Linux `6.18.68` AArch64 + OpenWrt (`NSS.FW.12.5-210-MP.R`, offload ECM + Wi-Fi + `rmnet_rx`) |
| **LAN / Gerenciamento** | `br-lan` em **`192.168.1.1/24`** (padrão da imagem), `lan1` (`eth0` PHY GE interno) + `lan2@eth1` (`QCA8337N` `0x1302` porta 2) |
| **Wi-Fi 6** | `phy0` (IPQ5018 2,4 GHz, `if_num 203`) + `phy1` (`QCN6122` 5 GHz **`userpd3`/`wifi2@b00b040`**, `if_num 215`, `HE160`) |
| **Modem 5G** | **Fibocom FM160-EAU (`17cb:0308`, Snapdragon X62)** em `pcie1` (`0001:01:00.0`, `mhi-pci-generic` `qcom-sdx65m`) |
| **Dados 5G (`wan_5g`)** | Dual-stack **IPv4 + IPv6** via `uqmi` em `/dev/wwan0qmi0` → **`rmnet0` (QMAPv5 `mux_id 1`) sobre `mhi_hwip0` (NSS `rmnet_rx`)**, `rx/tx csum on`, `gro off`, testado em Vivo 5G NR |
| **Multi-WAN (`mwan3`)** | WAN cabeada (`wan`, métrica `10`) preferida com failover automático para 5G (`wan_5g`, métrica `20`); políticas pré-prontas `prefer_wan`, `prefer_5g`, `wan_only`, `only_5g` e `balanced` + guarda simétrica de IPv6 (`gx3000-sync-ipv6`) |
| **Interface Web (LuCI)** | Tema padrão **Bootstrap** (com **Footstrap** e **Argon** pré-instalados na variante **Full**; apenas **Bootstrap** na **Lean**) + **`luci-app-gx3000-conn` v1.2.2** (painel de conexão estilo Efira com status de registro **IMS**, fórmulas RSRP/RSRQ/SINR alinhadas ao DIAG em NR-SA/LTE, visão compacta no Overview, controle de *band/RAT/PCI lock* e `5G SA`, e configuração do LED RGB) + **`qmodem`** |
| **DIAG/QMI Efira e Mapa Anatel (Full)** | Inclusos na variante **Full**: **`gx3000-efira-diagd`** (`efira-151` + `kmod-qrtr-mhi`, DIAG PCIe MHI 16 KB sem drops + QMI sobre QRTR na porta TCP `43555`) e **`luci-app-gx3000-anatel`** (*Modem > Diagnostics* e *Modem > Anatel Map* com cache local IndexedDB no navegador, zero armazenamento no roteador, Timing Advance via DIAG e estimativa Bayesiana de torre servidora) |
| **Telefonia RJ-11 (VoLTE)** | **DXS101 FXS SLIC** embutido e habilitado por padrão na variante **Full** (tom de discagem, DTMF, `AT+CLCC`, chamada e desligamento) com runtime ARM32 (`slic-blobs/`), `gx3000-slic-run` e `gx3000-voiced`; **VoLTE TIM Brasil (`724-02`) validado** após ajuste pontual de EFS no modem (ver [seção dedicada](#telefonia-rj-11-e-volte-na-tim-brasil)) |
| **VoWiFi SIP e eSIM (Full)** | Inclusos na variante **Full**: **`gx3000-vowifi`** (ramal SIP via VoWiFi em *Services > Telefone SIP*, desligado por padrão) e **`luci-app-lpac` / `lpac-gx3000`** (gerenciador de perfis eSIM em *Services > eSIM Manager*) |
| **Desempenho 5G (Tier 2)** | **698,48 Mbps DL / 106,79 Mbps UL** (pico 6s **801,8 Mbps**, agregação QMAPv5 **10,7×**, `0` falhas em `rmnet_rx`) — equivalente ao firmware original Intelbras (ver [Comparativo de desempenho](#desempenho-5g-tier-2-qmapv5-vs-firmware-original)) |
| **Utilitários** | `btop`, `ip-full`, `ethtool`, `coreutils-timeout`, `kmod-rmnet` (+ `tmux` na variante **Full**) |

---

## O que já está embutido na imagem

Além do suporte completo de placa (DTS, calibração Wi-Fi e NSS 12.5-210), a build inclui diretamente no SquashFS:

- **Kernel com patch `938` (`mhi_pci_generic.ko`, perfil Tier 2 QMAPv5):** desativa *burst-mode doorbells* (`MHI_DB_BRST_DISABLE`) em `IP_HW0(100/101)` com `512` descritores cada, define `.no_m3 = true`, `timeout_ms = 60000`, expõe canais DUN (`32`/`33`, `/dev/wwan0at0`), separa anéis de evento (`ev0=64` CTRL, `ev1/ev2=256` QMI/DUN/DIAG/IPCR, `ev3/ev4=128` IP_SW0, `ev5/ev6=1024` IP_HW0 com **`irq_moderation_ms = 5`**) e define **`MRU=16384`**.
- **Kernel com patch `939` (`leds-aw9523.ko`):** driver I2C para o controlador frontal Awinic **AW9523B** (`0x5b`: LEDs RGB de status, `5G`, `4G`, `phone`, `wifi` e portas `amber:wan`/`green:wan`).
- **Kernel com patch `940` (`mhi_net.ko`):** copia cada `sk_buff` de TX com `skb_copy(skb, GFP_ATOMIC)` antes de `mhi_queue_skb()` para isolar os buffers de DMA (detalhes na seção [Correção de crash do modem 5G sob speedtest Wi-Fi](#correção-de-crash-do-modem-5g-sob-speedtest-wi-fi)).
- **Agregação QMAPv5 (`kmod-rmnet` + `00-gx3000-qmap`):** executa no `add` de `mhi_hwip0` (antes do bind do `nss_rmnet_rx`), carrega `rmnet`, define `mhi_hwip0` em `MTU 16384 up`, cria `rmnet0` (`mux_id 1`, `ingress-deaggregation on`, `ingress-mapv5-checksum on`, `egress-mapv5-checksum on`, `MTU 1500`) e aplica **`ethtool -K rmnet0 rx on tx on gro off`** (evitando bypass de `gro` no `nss_rmnet_rx`).
- **GPIOs corrigidos do modem SDX62 no DTB:** `power=HIGH`, `reset=LOW`, `forceboot=HIGH` (boot normal, fora de EDL).
- **`gx3000-qmi-hold` (`S19`) e `gx3000-modem-pcie` (`S20`):** habilitados por padrão para manter `/dev/wwan0qmi0` aberto em `O_WRONLY` (evitando *thrashing* `START`/`RESET`) e realizar *rescan* PCIe no boot se necessário.
- **`01-gx3000-mhi-pm` (hotplug `wwan`):** trava `power/control=on` e `mhi0` em `M0`.
- **`/lib/netifd/proto/qmi.sh` adaptado para PCIe MHI + QMAPv5:** usa `rmnet0` quando disponível, configura `--wda-set-data-format raw-ip` com QMAPv5 (`32` datagramas / `16384 B` UL+DL), chama `--bind-mux 1 --endpoint-type pcie --endpoint-iface 4` **antes** de `--set-ip-family` para IPv4 e IPv6, preserva o perfil `1` com APN vazia e corrige a rota `/32` do gateway IPv4.
- **`mwan3` + `17-gx3000-mwan3-ecm` + `gx3000-sync-ipv6`:** habilita `net.ecm.mwan3_enable=1`, faz flush de fluxos ECM nas transições, recupera sessões QMI WDS travadas em `wan_5g` e sincroniza **de forma simétrica** a delegação de prefixo (`network.lan.ip6class`) e o bloqueio de saída IPv6 (`inet gx3000_v6guard` em nftables) para evitar vazamento de IPv6 do link em standby em qualquer direção.
- **`luci-app-gx3000-conn` (`v1.2.2`) + proteção contra travamento de `uqmi`:** painel de conexão estilo Efira (visão completa e compacta no Overview, incluindo status de registro **IMS** via `AT+CIREG?` e métricas RSRP/RSRQ/SINR corrigidas para coincidir com o DIAG em 5G NR-SA e LTE), seletor de política `mwan3`, controle de *band/RAT/PCI lock* e `5G SA`, controle do LED RGB (`gx3000-ledd`) e `timeout -k 1 3` (GNU `coreutils-timeout`) em todas as chamadas `uqmi` para impedir que um `uqmi` preso em `do_epoll_wait` congele `rpcd`/`uhttpd` (LuCI).
- **`gx3000-efira-diagd` + `luci-app-gx3000-anatel` (Full):** daemon unificado **Efira DIAG + QMI** (`efira-151` + `kmod-qrtr-mhi`, `/dev/wwan0qcdm0` com transferências PCIe MHI de 16 KB sem drops sob download 5G e QMI via QRTR `mhi0_IPCR` para combos CA / band lock no app Efira), página **Modem > Diagnostics** (controle manual e opção de início automático no boot) e página **Modem > Anatel Map** (*Anatel ERBs map* com MapLibre GL, banco de ERBs/SEI baixado via proxy streaming sem gravar na flash e processado 100% no navegador via IndexedDB, animações suaves de cluster/pin, gestos cooperativos de 2 dedos no mobile e estimativa de ERB servidora usando Timing Advance em tempo real).
- **`/etc/uci-defaults/99_gx3000_defaults`:** pré-configura `wan`/`wan6` (métrica `10`/`11`, `lan.ip6class='wan6'`) e `wan_5g` QMI dual-stack (métrica `20`), `mwan3` (`prefer_wan`), `qmodem` em modo gerenciamento, LEDs `lan1`/`lan2`, tema padrão Bootstrap (mantendo Footstrap e Argon) e `flow_offloading=0` no firewall.

---

## Mapa de hardware verificado

| Subsistema | Detalhes do GX3000 |
|---|---|
| **SoC** | Qualcomm **IPQ5018** (`AP-MP03.6-C1`, rev 1.1), `512 MiB` RAM |
| **NAND** | **256 MiB** SPI NAND (`GigaDevice GD5F2GQ5REYIG`, SLC, PEB `128 KiB`, página `2 KiB`); slots A/B `rootfs`/`rootfs_1` (`58 MiB` cada) |
| **Bootloader** | `uboot2.0 25.08.27` (`mtd12`, fork de `pepe2k/u-boot_mod`). **Segure WPS por > 3 s ao ligar** para recuperação HTTP em `http://192.168.1.1`. |
| **Console UART** | `blsp1_uart1` (`serial@78af000`, `115200n8`, GPIO 20/21) |
| **Ethernet 0 (`lan1`)** | `gmac0` (`eth0`) → PHY GE interno em `mdio@88000` addr `7` |
| **Ethernet 1 (`lan2`)** | `gmac1` (`eth1`) → `UNIPHY0` SGMII → **`QCA8337N`** (`0x1302`) em `mdio@90000` (reset GPIO `39`, porta 2, PHY addr `1`) |
| **Wi-Fi 2,4 GHz (`phy0`)** | IPQ5018 integrado (`userpd1`, `bdwlan.b23`, `0:ART` `0x1000`, MAC `0xc`) |
| **Wi-Fi 5 GHz (`phy1`)** | **QCN6122** (`userpd3`/`wifi2@b00b040`, `bdwlan.b50`, `0:ART` `0x26800`, MAC `0x12`, `q6_qcn6122_data2@4ed00000`) |
| **Modem 5G** | **Fibocom FM160-EAU (SDX62, `17cb:0308`)** em `pcie1` (`0x80000000`, `v2m0` MSI), `perst=GPIO 18` |
| **GPIOs do modem** | Níveis físicos verificados no `sdx62_power_probe()` stock: **`GPIO 3` (power) = HIGH (1)**, **`GPIO 43` (reset) = LOW (0)**, **`GPIO 45` (forceboot) = HIGH (1, boot normal)**, `GPIO 27` (`ap2mdm`) = HIGH (1) |
| **LEDs** | `aw9523b` em `i2c@78b7000` addr `0x5b` (RGB de status, `5G`/`4G`/`phone`/`wifi` e WAN `amber:wan`/`green:wan`) + LEDs da porta `lan2` via `qca8k` (`90000.mdio-1:01:amber:lan`/`green:lan`). *Obs.:* WAN pisca por software (`ledtrig-netdev`, `50 ms` / `10 Hz`) enquanto LAN usa offload do switch `QCA8337N` (`QCA8K_LED_BLINK_4HZ`, `4 Hz` / `125 ms`), por isso o LED de WAN aparenta ser mais responsivo. |
| **Botões** | `wps`: GPIO `38` (ativo baixo), `reset`: GPIO `40` (ativo baixo) |

---

## Arquivos da release

A partir da **`v0.5.0`**, cada release oferece **duas variantes** (geradas a partir de `kuncy7/openwrt-nss-edma`, `c3po-tag-8021q`, commit `5c3d450`, **Linux 6.18.68**, AArch64):

- **Full (`-full-`):** imagem completa com todos os recursos, incluindo telefonia RJ-11 (`slic-blobs/`, `gx3000-slic`, `gx3000-voiced`, `kmod-spi-dev`), telefone SIP via VoWiFi (`gx3000-vowifi`), gerenciador de eSIM (`luci-app-lpac` + `lpac-gx3000`), daemon Efira DIAG+QMI (`gx3000-efira-diagd` + `kmod-qrtr-mhi`), páginas *Modem > Diagnostics* e *Modem > Anatel Map* (`luci-app-gx3000-anatel`), temas extras (**Footstrap** e **Argon**) e **`tmux`**.
- **Lean (`-lean-`):** imagem enxuta (~7,4 MiB menor, liberando mais espaço em flash/overlay) mantendo todo o núcleo de rede/5G/NSS/mwan3/qmodem/LuCI (`luci-app-gx3000-conn` v1.2.2 com status IMS e RSRP/RSRQ/SINR corrigidos, LEDs, `btop`, tema **Bootstrap**), **sem** telefonia RJ-11/SLIC, **sem** `gx3000-vowifi`, **sem** eSIM (`lpac`), **sem** DIAG/Anatel, **sem** temas extras e **sem** `tmux`.

### Variante Full (completa)

| Arquivo | Tamanho | SHA-256 | Finalidade |
|---|---:|---|---|
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-squashfs-factory.ubi` | `31.064.064 B` | `08088be05720f3c0da0eac29c0cd83ce14ab29d7e9c4fcf936989343df6b18dd` | **Primeira instalação via SSH (`ubiformat`)** |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-squashfs-sysupgrade.bin` | `29.757.708 B` | `3fd401658cf49c870217d30af4cc9be137907416d3387a1edb8031fb90f2af61` | Atualizações futuras via `sysupgrade` |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-initramfs-uImage.itb` | `29.879.720 B` | `23d24ab8589f2f872dff9ac23eb96973b1f152a6674cbdd9361f5e0794152944` | Boot temporário em RAM via U-Boot (`tftpboot` + `bootm`) |

### Variante Lean (enxuta)

| Arquivo | Tamanho | SHA-256 | Finalidade |
|---|---:|---|---|
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-lean-squashfs-factory.ubi` | `23.330.816 B` | `a62b4ba6bbc23e7d3eeb169d8dc4bb472f25e9d500ba785811cce144d96206b2` | **Primeira instalação via SSH (`ubiformat`)** |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-lean-squashfs-sysupgrade.bin` | `22.200.588 B` | `1fca594310bac3b630068067bf731e2b5623e3886314acdb2e44f8fd0f8ce6eb` | Atualizações futuras via `sysupgrade` |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-lean-initramfs-uImage.itb` | `21.967.328 B` | `7cd12f02af14e84bc39c840686fbde64d68b027e414ff4ef63a51c1c7da41abc` | Boot temporário em RAM via U-Boot (`tftpboot` + `bootm`) |

*(Todos os hashes também acompanham a release em `SHA256SUMS.txt`.)*

---

## Avisos importantes

- **NUNCA** apague ou grave nas partições `0:SBL1`, `0:QSEE`, `0:DEVCFG`, `0:CDT`, `0:APPSBL`, `0:MIBIB` ou `0:ART`.
- **NUNCA** leia `/sys/bus/nvmem/devices/qfprom0/nvmem` pelo Linux (causa reset imediato pelo watchdog do TrustZone).
- **NUNCA** escreva em `/sys/bus/mhi/devices/mhi0/soc_reset` (reinicia o roteador).
- **Atenção ao layout A/B (`mtd15` vs `mtd16`):**
  - No **firmware original Intelbras** (`rootfs.primaryboot = 1`): `mtd16` é o sistema ativo (`"rootfs"`) e **`mtd15` é o slot inativo (`"rootfs_1"`)**.
  - No **OpenWrt** (`rootfs.primaryboot = 0`): **`mtd15` aparece como `"rootfs"`** (ativo) e `mtd16` aparece como `"rootfs_1"` (firmware original preservado).
- **Antes de usar `sysupgrade` no futuro**, confira `/sys/class/ubi/ubi0/mtd_num` (`15`) e `CI_UBIPART` em `/lib/upgrade/platform.sh` para garantir que ele não sobrescreva o slot errado.

---

## Como instalar via SSH (a partir do firmware original Intelbras)

Este guia pressupõe que você já possui **acesso SSH** ao Intelbras GX3000 com firmware original (usuário padrão **`admin`**, IP padrão **`192.168.1.1`**), conectado por cabo Ethernet. Substitua o usuário ou IP se você os alterou.

### 1. Baixar os arquivos e enviar a imagem para `/tmp`

Baixe da [página de Releases](https://github.com/amorim/gx3000-openwrt/releases) a variante desejada (`-full-` ou `-lean-`, exemplo abaixo usando `-full-`) e o `SHA256SUMS.txt`.

Do seu computador, envie a imagem para o roteador via `scp`:

```bash
scp openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-squashfs-factory.ubi admin@192.168.1.1:/tmp/
```

*(Se o cliente SSH recusar algoritmos antigos no firmware stock, adicione `-o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa` ou `-O` para modo SCP legado.)*

### 2. Conectar via SSH e fazer backup das partições críticas

```bash
ssh admin@192.168.1.1
```

No roteador, valide o hash da imagem contra `SHA256SUMS.txt` e confira o layout das partições MTD:

```sh
sha256sum /tmp/openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-squashfs-factory.ubi
# Esperado (Full): 08088be05720f3c0da0eac29c0cd83ce14ab29d7e9c4fcf936989343df6b18dd
# Esperado (Lean): a62b4ba6bbc23e7d3eeb169d8dc4bb472f25e9d500ba785811cce144d96206b2

cat /proc/mtd
```

Confirme que:
- `mtd2` é `"0:BOOTCONFIG"` (`00040000`)
- `mtd3` é `"0:BOOTCONFIG1"` (`00040000`)
- `mtd13` é `"0:ART"` (`00100000`)
- `mtd15` é `"rootfs_1"` (`03a00000`) — **slot de destino**
- `mtd16` é `"rootfs"` (`03a00000`) — **firmware original em execução**

Faça backup das partições de boot e calibração:

```sh
dd if=/dev/mtd2 of=/tmp/mtd2_bootconfig.bin
dd if=/dev/mtd3 of=/tmp/mtd3_bootconfig1.bin
dd if=/dev/mtd13 of=/tmp/mtd13_art.bin
```

Em outro terminal no seu computador, copie os backups para um local seguro antes de continuar:

```bash
scp admin@192.168.1.1:/tmp/mtd2_bootconfig.bin admin@192.168.1.1:/tmp/mtd3_bootconfig1.bin admin@192.168.1.1:/tmp/mtd13_art.bin ./
```

### 3. Verificar o slot ativo no `0:BOOTCONFIG`

Na estrutura `bootconfig` da Qualcomm:
- offset `0`: magic inicial `a0 a1 a2 a3`
- offset `112`: nome da entrada `rootfs` (16 bytes)
- offset `128`: `primaryboot` (`uint32` LE — `1` = `mtd16`, `0` = `mtd15`)
- offset `332`: magic final `b0 b1 b2 b3`

Verifique esses valores no roteador antes de gravar qualquer coisa:

```sh
echo "magic_start: $(dd if=/dev/mtd2 bs=1 skip=0 count=4 2>/dev/null | hexdump -v -e '/1 "%02x"')"
echo "magic_end:   $(dd if=/dev/mtd2 bs=1 skip=332 count=4 2>/dev/null | hexdump -v -e '/1 "%02x"')"
echo "entry_name:  $(dd if=/dev/mtd2 bs=1 skip=112 count=6 2>/dev/null)"
echo "primaryboot: $(dd if=/dev/mtd2 bs=1 skip=128 count=4 2>/dev/null | hexdump -v -e '/1 "%02x"')"
```

A saída esperada é:
- `magic_start: a0a1a2a3`
- `magic_end:   b0b1b2b3`
- `entry_name:  rootfs`
- `primaryboot: 01000000` (ou seja, `1` — confirmando que o firmware original está em `mtd16` e que `mtd15` está livre)

> **Se `primaryboot` não for `01000000` ou os campos não coincidirem, PARE aqui** e inspecione sua tabela `/proc/mtd` e `0:BOOTCONFIG` antes de gravar.

### 4. Gravar o OpenWrt no slot inativo (`mtd15`)

Com `primaryboot = 1` confirmado, grave a imagem `factory.ubi` em `/dev/mtd15` mantendo os parâmetros da NAND do GX3000 (PEB `128 KiB`, página `2048`, VID header offset `2048`):

```sh
ubiformat /dev/mtd15 -y -s 2048 -O 2048 -f /tmp/openwrt-qualcommax-ipq50xx-intelbras_gx3000-full-squashfs-factory.ubi
```

Aguarde o comando concluir **sem erros** e sem desligar o roteador.

### 5. Alternar o boot para o slot `mtd15` (`BOOTCONFIG`)

Crie uma cópia do `0:BOOTCONFIG` com `rootfs.primaryboot = 0`, grave primeiro na cópia redundante (`mtd3`) e depois na primária (`mtd2`), validando com `cmp`:

```sh
cp /tmp/mtd2_bootconfig.bin /tmp/bootconfig_openwrt.bin
printf '\x00\x00\x00\x00' | dd of=/tmp/bootconfig_openwrt.bin bs=1 seek=128 count=4 conv=notrunc

# Confere que somente o campo primaryboot mudou (esperado: 00000000)
dd if=/tmp/bootconfig_openwrt.bin bs=1 skip=128 count=4 2>/dev/null | hexdump -v -e '/1 "%02x"'; echo

# Grava e valida mtd3 (0:BOOTCONFIG1) e depois mtd2 (0:BOOTCONFIG)
mtd write /tmp/bootconfig_openwrt.bin /dev/mtd3 && \
  dd if=/dev/mtd3 of=/tmp/verify3.bin bs=131072 count=2 2>/dev/null && \
  cmp /tmp/bootconfig_openwrt.bin /tmp/verify3.bin && \
  echo "mtd3 OK"

mtd write /tmp/bootconfig_openwrt.bin /dev/mtd2 && \
  dd if=/dev/mtd2 of=/tmp/verify2.bin bs=131072 count=2 2>/dev/null && \
  cmp /tmp/bootconfig_openwrt.bin /tmp/verify2.bin && \
  echo "mtd2 OK"
```

Só reinicie depois de ver **`mtd3 OK`** e **`mtd2 OK`**!

### 6. Reiniciar e acessar o OpenWrt

```sh
sync
reboot
```

Após ~35 segundos, configure sua placa de rede para DHCP (ou IP estático na faixa `192.168.1.0/24`) e acesse:
- **SSH:** `ssh root@192.168.1.1` (sem senha inicial — defina uma com `passwd`)
- **LuCI (web):** `http://192.168.1.1`

O modem 5G (`wan`) já vem pré-configurado para conexão dual-stack via QMI no perfil `1`. Se a sua operadora exigir uma APN específica, configure-a em **LuCI → Rede → Interfaces → `wan`** (ou via `uci set network.wan.apn='SUA_APN' && uci commit network && ifup wan`).

---

## Recuperação e rollback para o firmware original

### Voltar para o Intelbras stock (`mtd16`) via SSH no OpenWrt

```sh
dd if=/dev/mtd2 of=/tmp/bootconfig_back.bin bs=131072 count=2
printf '\x01\x00\x00\x00' | dd of=/tmp/bootconfig_back.bin bs=1 seek=128 count=4 conv=notrunc

mtd write /tmp/bootconfig_back.bin /dev/mtd3 && \
  dd if=/dev/mtd3 of=/tmp/v3.bin bs=131072 count=2 2>/dev/null && \
  cmp /tmp/bootconfig_back.bin /tmp/v3.bin && echo "mtd3 OK"

mtd write /tmp/bootconfig_back.bin /dev/mtd2 && \
  dd if=/dev/mtd2 of=/tmp/v2.bin bs=131072 count=2 2>/dev/null && \
  cmp /tmp/bootconfig_back.bin /tmp/v2.bin && echo "mtd2 OK"

sync
reboot
```

### Recuperação por hardware (sem UART)

Desligue o roteador da tomada, **segure o botão WPS por mais de 3 segundos** enquanto liga a alimentação — o bootloader `uboot2.0 25.08.27` abrirá a página de recuperação HTTP em **`http://192.168.1.1`**.

---

## Desempenho 5G: Tier 2 (QMAPv5) vs firmware original

Medições comparativas com **`speedtest.exe -s 8288`** na mesma torre em **EN-DC 5CC** (`B3 15 MHz + n78 100 MHz + B1 20 MHz + B7 20 MHz + B28 10 MHz`), comparando o firmware original Intelbras (kernel `4.4.60`, `rmnet_nss`, `QMAP`) com as otimizações no OpenWrt `6.18.68`:

| Métrica | Stock GX3000 (`QMAP`, `rmnet_nss`) | OpenWrt Baseline (sem QMAP) | Tier 1 (`intmod=5`, `MRU=2048`) | **Tier 2 (`QMAPv5`, `rmnet0`, `csum on`, `gro off`, `MRU=16384`)** |
|---|---:|---:|---:|---:|
| **Download / Upload** | `704,77 / 97,43 Mbps` | `652,92 / 73,78 Mbps` | `682,10 / 84,76 Mbps` | **`698,48 / 106,79 Mbps`** |
| **Pico DL (6s)** | `804,9 Mbps` | `694,5 Mbps` | `725,2 Mbps` | **`801,8 Mbps`** |
| **Latência (Idle / DL / UL)** | `34,2 / 312 / 92 ms` | `30,1 / 443 / 175 ms` | `35,0 / 474 / 205 ms` | `38,5 / 329 / 195 ms` |
| **Agregação QMAP** | `9,7×` | `1×` | `1×` | **`10,7×`** |
| **CPU0 / CPU1 busy** | `94,0% / 93,4%` (`187%`) | `99,5% / 51,0%` (`151%`) | `80,3% / 45,9%` (`126%`) | `96,2% / 80,8%` (`177%`) |
| **NSS Core 0 (média)** | `30%` | `22%` | `22%` | `47%` |
| **`rmnet_rx` enqueue failed** | `2.644` | `0–96` | — | **`0`** |

Detalhes importantes do QMAPv5 no FM160-EAU (SDX62):
- `00-gx3000-qmap` precisa rodar no evento `add` de `mhi_hwip0` (antes do bind do `nss_rmnet_rx`) para que o módulo `rmnet` assuma o `rx_handler` e o `nss_rmnet_rx` se associe a `rmnet0`.
- O bind de mux via `uqmi` exige `--bind-mux 1 --endpoint-type pcie --endpoint-iface 4` e **precisa ser chamado antes** de `--set-ip-family` (caso contrário o IPv6 retorna `"Policy mismatch"`).
- `ethtool -K rmnet0 rx on tx on gro off` é essencial para manter o caminho acelerado no NSS (com `gro on`, o tráfego sofre bypass para a pilha da CPU).

---

## Guarda simétrica de IPv6 (`gx3000-sync-ipv6`)

Como o `mwan3` deste setup roteia IPv6 pela tabela `default` e o `odhcpd` delega qualquer prefixo `/64` disponível para `br-lan`, sem controle extra o IPv6 do link em standby vazava (ex.: IPv4 pela WAN cabeada e IPv6 pelo 5G — ou o inverso se a WAN cabeada for dual-stack e o 5G for IPv4-only).

O script [`gx3000-sync-ipv6`](luci-app-gx3000-conn/root/usr/sbin/gx3000-sync-ipv6) (acionado em transições do `mwan3` via `17-gx3000-mwan3-ecm` e ao trocar a política no painel `luci-app-gx3000-conn`) mantém delegação de prefixo e saída IPv6 alinhadas ao link ativo:

- **Link ativo = `wan`** (`wan_only`, `prefer_wan` com `wan` online ou `prefer_5g` em failover para `wan`): define `network.lan.ip6class='wan6'` e instala a tabela nftables `inet gx3000_v6guard` rejeitando IPv6 global em `forward`/`output` para `{ "rmnet0", "mhi_hwip0" }` (`icmpv6 admin-prohibited`).
- **Link ativo = `5g`** (`only_5g`, `prefer_5g` com `wan_5g` online ou `prefer_wan` em failover para `wan_5g`): define `network.lan.ip6class='wan_5g'` e bloqueia IPv6 global em `network.wan6.device` (e `l3_device` se existir, ex. `pppoe-wan`).
- **Link ativo = `both`** (`balanced`): remove `inet gx3000_v6guard` e permite ambos os prefixos (`wan6` e `wan_5g` em lista UCI).
- Tráfego link-local (`fe80::/10`) e multicast link-local (`ff02::/16`) permanece liberado para não interromper ND, RAs e DHCPv6 no link de reserva.

---

## Estabilidade de `uqmi` / LuCI (`timeout -k 1 3`)

Mesmo com `-t 1500`, chamadas `uqmi` (especialmente `--get-cell-location-info`) podem ficar presas indefinidamente em `do_epoll_wait`. Como o `rpcd` serializa chamadas ucode, um único `uqmi` travado podia encher os workers do `uhttpd` e congelar a interface web (`http://192.168.40.1/`). Todas as chamadas `uqmi` em `gx3000-conn.uc`, `gx3000-ledd` e `17-gx3000-mwan3-ecm` agora usam `timeout -k 1 3` (GNU `coreutils-timeout`).

---

## Correção de crash do modem 5G sob speedtest Wi-Fi

### Sintoma
Durante testes de velocidade (Ookla Speedtest) pelo celular conectado no Wi-Fi 5 GHz (`QCN6122`), o firmware do modem **Fibocom FM160-EAU (SDX62)** travava imediatamente:

```text
mhi-pci-generic 0001:01:00.0: firmware crashed (6)   # MHI_CB_SYS_ERROR -> EE: SECONDARY BOOTLOADER
```

### Diagnóstico e isolamento
1. **Ethernet (`lan2`) + ECM + `nss_rmnet_rx`:** 5/5 testes passaram sem crash (**640–710 Mbps DL / 73–97 Mbps UL**, além de downloads IPv6).
2. **Wi-Fi (`phy1-ap0`, `ath11k nss_offload=1`) com `qca-nss-ecm` desligado:** sem crash (limitado a ~90 Mbps em software).
3. **Wi-Fi com `ath11k nss_offload=0` e ECM ligado:** sem crash (limitado a ~46 Mbps em modo host no QCN6122).
4. **Wi-Fi com ECM ligado e TX power reduzido para `10 dBm` (16× menos potência de RF):** continuou travando imediatamente — descartando queda de alimentação/RF no 12 V.
5. **Wi-Fi com `dev.nss.skb_reuse.max_size=0`:** continuou travando, mas levou mais tentativas para reproduzir — indicando problema de compartilhamento/reúso ou mutação de buffer no caminho de TX.
6. **`mhi_net.ko` instrumentado (sem `skb_copy`):** zero pacotes não lineares, GSO, desalinhados, com tamanho inválido ou cabeçalho não-IP, mas o crash continuou.
7. **`mhi_net.ko` com `skb_copy(skb, GFP_ATOMIC)` no TX (`mhi_ndo_xmit`):** **o crash desapareceu por completo** (verificado com `> 4,82 GB RX / 487 MB TX`, `0` erros e `0` drops em speedtests Wi-Fi consecutivos em `MHI M0 · MISSION MODE`).

### Causa raiz e correção (`patch 940`)
Em `drivers/net/mhi_net.c`, `mhi_ndo_xmit()` entrega `skb->data` diretamente para `mhi_queue_skb()`, que chama `dma_map_single(skb->data, skb->len)` sem isolar o buffer contra *pools* compartilhados/reutilizados do caminho acelerado **`ath11k nss_offload=1` (`wifili`) → `ECM` → `nss_rmnet_rx` → `mhi_hwip0`**.

O patch [`patches/940-net-mhi_net-copy-tx-skb-for-dma-isolation.patch`](patches/940-net-mhi_net-copy-tx-skb-for-dma-isolation.patch) copia cada `sk_buff` de saída em `mhi_ndo_xmit()` para um buffer linear novo e exclusivo via `skb_copy(skb, GFP_ATOMIC)` antes de chamar `mhi_queue_skb()` (consumindo o `sk_buff` original e descartando caso falhe a alocação), eliminando o `MHI_CB_SYS_ERROR` sob carga intensa no Wi-Fi.

---

## Pacotes opcionais: eSIM

`luci-app-lpac` e `lpac-gx3000` leem, baixam, trocam e excluem perfis de um **chip eSIM físico e regravável** no SIM 1, pela página **Services > eSIM Manager**. Um chip comum não tem perfis para gerenciar.

- **Acesso ao chip:** o FM160-EAU recusa o aplicativo de eSIM por QMI e não aceita `AT+CCHO`. Um adaptador usa `AT+CSIM` pelo `at-daemon` do QModem, só no GX3000 (detalhes em [`lpac-gx3000/README.md`](lpac-gx3000/README.md)).
- **Troca de perfil:** o modem é recarregado (`AT+CFUN=0`/`1`) e a internet móvel para por cerca de um minuto.
- **Certificados:** os servidores de eSIM usam uma extensão crítica que o mbedTLS recusa. Por isso o `lpac` usa `libcurl-gnutls`; o resto do sistema não muda.

Para incluir na build, copie as duas pastas para `package/custom/` e selecione a página, que traz o `lpac-gx3000`:

```sh
echo 'CONFIG_PACKAGE_luci-app-lpac=y' >> .config && make defconfig
```

O feed `packages` também tem um `lpac`, que não alcança o chip neste modem. Por isso o pacote daqui tem outro nome, e os dois não podem ser instalados juntos. A página e o adaptador são mantidos em [gx3000-esim](https://github.com/diogosilvan/gx3000-esim), um fork de [tsaQB/luci-app-lpac](https://github.com/tsaQB/luci-app-lpac) (Apache-2.0); o `lpac` é AGPL-3.0/LGPL-2.0.

---

## Telefonia RJ-11 e VoLTE na TIM Brasil

### Arquitetura do RJ-11 (DXS101 FXS SLIC)

A porta RJ-11 do GX3000 usa um SLIC **DXS101** (`Version 1.2, Step A11`) controlado via SPI em *userspace* (`blsp1_spi1` / `/dev/spidev1.0`, `4,8 MHz`, reset ativo-baixo na **GPIO `42`**), com áudio PCM ligado **diretamente** ao modem Fibocom FM160-EAU (ativado via `AT+GTPCMOUT=1`).

- **Kernel:** requer `CONFIG_COMPAT=y` (e subopções ARM32) + `kmod-spi-dev` + nós `&blsp1_spi1` / `slic-reset` no DTS.
- **Runtime ARM32 embutido na imagem (`slic-blobs/`):** `slic`, `libdxs.so`, `fw_dxs-2.1.3.bin`, `/etc/config/slic` e as libs `musl` ARM32 necessárias já vêm empacotados em `/opt/slic-arm32/` e `/etc/slic/` (~812 KB). Ao copiar `slic-blobs/` para um checkout/build em Linux, recrie os symlinks `ld-musl-arm.so.1 -> libc.so` e `libjson-c.so.2 -> libjson-c.so.2.0.1` (já presentes na imagem de release). *(Nota: esses arquivos são binários proprietários do fabricante, incluídos separados do código GPL-2.0 apenas para viabilizar telefonia RJ-11 fora da caixa.)*
- **`gx3000-slic-run` (`START=98`):** aguarda `/dev/spidev1.0` e `/var/run/ubus/ubus.sock`, cria os symlinks `/dev/spidev32766.0` e `/var/run/ubus.sock`, pulsa a GPIO `42` e tenta reiniciar automaticamente até `3×` caso o DXS101 retorne o erro de boot frio `0x4023`.
- **`gx3000-voiced` (`START=99`):** roteia todos os comandos AT pelo `at-daemon.sendat` do `qmodem` (evitando disputa em `/dev/wwan0at0`), inicializa `AT+GTPCMOUT=1`, `AT+CLIP=1`, `AT+CAVIMS=1` e `AT+CVMOD=3`, filtra `AT+CLCC` para chamadas de voz (`mode == 0`) e publica `at_ril` / eventos `ril_call` para o `slic` (emitindo `END` imediatamente se `ATD` retornar erro).

### Correção do VoLTE na TIM Brasil (`724-02` / `724-03` / `724-04`)

#### Sintoma e causa raiz
Com chip **TIM Brasil (`724-02`)**, mesmo com `CID 2 = ims` ativo e P-CSCFs recebidos, **tanto o OpenWrt quanto o firmware original Intelbras** derrubavam as chamadas para 3G (CSFB), e o `QMI IMSA` (`0x0020`) reportava **`408 Request Timeout`**:

- O modem **FM160-EAU (`89612.1000.00.03.05.22`)** trava a seleção de perfil PDC em `ROW_Commercial` / `SW_DEFAULT` (`mcfg_autoselect_by_uim = 0x07`).
- Pelo `QMI PDC` (`0x24`), `SET_SELECTED` rejeita os outros 17 MBNs armazenados — incluindo `TIM_Brazil_Commercial` — com `0x0003` (`INTERNAL`), mesmo em `AT+CFUN=0`/`4`.
- Alterar `PDC SET_FEATURE` para `flex_mapping=0` oculta os outros 17 perfis da lista PDC (erro `0x0029`).
- Além disso, o servidor IMS da TIM pode parar temporariamente de responder após várias tentativas falhas de registro (basta aguardar o *backoff* e testar com um único ciclo `AT+CFUN=4`/`1`).

#### Diff exato entre `TIM_Brazil_Commercial` e `ROW_Commercial`
Os arquivos `mcfg_sw.mbn` foram extraídos diretamente da imagem oficial `FM160-EAU-TIM` (`89612.1000.00.03.05.22`, contêiner `obif` → `NON-HLOS.ubi`):
- `/readonly/firmware/image/modem_pr/mcfg/configs/mcfg_sw/generic/LATAM/TIM/Commercial/Brazil/mcfg_sw.mbn` (`45.332 B`)
- `/readonly/firmware/image/modem_pr/mcfg/configs/mcfg_sw/generic/common/ROW/Commercial/mcfg_sw.mbn` (`51.124 B`)

Os arquivos `ims_user_agent` e `ims_sip_config` são **idênticos** nos dois perfis. No EFS do modem (acessado via porta USB DIAG do próprio FM160-EAU, `USB\VID_2CB7&PID_0104&MI_00`), apenas **2 arquivos persistentes** foram suficientes para registrar VoLTE na TIM — **sem** alterar `mcfg_autoselect_by_uim`, `ims_user_agent` ou sair de `ROW_Commercial`:

| Arquivo EFS (slot 0 / base, sem `_Subscription01`) | Offset (0-based) | Original (`ROW_Commercial`) | Novo (`TIM_Brazil_Commercial`) |
|---|---|---:|---:|
| `/nv/item_files/ims/qp_ims_common_config` | `0x001` | `0x40` | **`0x00`** |
| `/nv/item_files/ims/qp_ims_reg_config_db` | `0x001` | `0x00` | **`0x10`** |
| `/nv/item_files/ims/qp_ims_reg_config_db` | `0x002` | `0x41` | **`0x10`** |
| `/nv/item_files/ims/qp_ims_reg_config_db` | `0x008` | `0x88` | **`0xc8`** |
| `/nv/item_files/ims/qp_ims_reg_config_db` | `0x0a8` | `0xf2` | **`0x00`** |

*(O arquivo `qp_ims_service_enablement_config` foi revertido pelo modem após reboot e **não** foi necessário para o registro na TIM. Os backups completos originais de `/nv/item_files/ims` e `/nv/item_files/mcfg` devem sempre ser feitos antes de qualquer alteração.)*

#### Procedimento via `EfsTools` (Windows, porta DIAG do modem)

1. **Backup obrigatório:**
   ```powershell
   EfsTools.exe downloadDirectory -i /nv/item_files/ims -o efs_ims_backup
   EfsTools.exe downloadDirectory -i /nv/item_files/mcfg -o efs_mcfg_backup
   ```
   *(No `EfsTools 0.14`, defina `port="COMx"` em `EfsTools.dll.config`.)*
2. **Gravação dos 2 arquivos** (arquivos regulares, **sem** `-t` e com `-n` para sobrescrever os existentes):
   ```powershell
   EfsTools.exe writeFile -n -i tim_efs\nv\item_files\ims\qp_ims_common_config -o /nv/item_files/ims/qp_ims_common_config
   EfsTools.exe writeFile -n -i tim_efs\nv\item_files\ims\qp_ims_reg_config_db -o /nv/item_files/ims/qp_ims_reg_config_db
   ```
   > **Cuidados com o `EfsTools 0.14` no SDX62:**
   > - A mensagem `Critical error. EFS error. Code = 306` vem de `EFS_SYNC_NO_WAIT` (opcode `48`) não suportado/remoto nessa build e **não** significa falha na gravação — sempre confirme lendo de volta com `EfsTools.exe readFile`.
   > - O `EfsTools 0.14` aplica modo `0x8309` (`777` decimal em vez de `0777` octal) ao gravar; restaure o modo original **`0x81FF`** via `EFS2_DIAG_CHMOD` (subsys `0x13`, cmd `0x12`, `mode = 0x01FF`) e verifique com `EFS_STAT` / `listDirectory`.
3. **Reiniciar o GX3000** (e, se ainda estiver em *backoff*, aguardar alguns minutos e fazer um único ciclo `AT+CFUN=4` → `AT+CFUN=1`).

#### Resultado verificado ao vivo
- **`AT+CIREG?`:** `+CIREG: 0,1`
- **`QMI IMSA 0x0020`:** `status=REGISTERED (2)`, `tech=WWAN (1)`
- **`QMI IMSA 0x0021`:** `VOICE = AVAIL (2)`, `SMS = AVAIL (2)`
- **`AT+COPS?`:** `+COPS: 0,0,"TIM",13` (`EN-DC` 4G + 5G NSA)
- **Chamada real pela porta RJ-11:** funcionando via **VoLTE**, sem queda para 3G.

---

## Pacote opcional: telefone SIP por VoWiFi

`gx3000-vowifi` registra o chip no **VoWiFi da operadora** e oferece a linha como ramal SIP na rede local, para aplicativos e telefones IP, com a página **Services > Telefone SIP**.

- **Vem desligado.** Enquanto está desligado, o RJ-11 e o `gx3000-voiced` funcionam normalmente. Ao ligar, o `gx3000-voiced` para e a voz do modem é desativada, porque a operadora divide as chamadas entre dois registros; **o RJ-11 não faz nem recebe ligações**. Desligar devolve tudo ao RJ-11.
- **Números de emergência são recusados.** Mantenha outro telefone.
- **Operadoras:** no GX3000, testado na Vivo (`724-11`), com chamadas nos dois sentidos. Outras dependem do VoWiFi da linha.

Para incluir na build, copie a pasta para `package/custom/` e selecione o pacote:

```sh
echo 'CONFIG_PACKAGE_gx3000-vowifi=y' >> .config && make defconfig
```

O programa (`mdd-phone`, AGPL-3.0, cerca de 14 MB) vem compilado das [releases do router-phone](https://github.com/diogosilvan/router-phone/releases), com o hash conferido pelo `Makefile`, porque os codecs AMR não estão nos feeds do OpenWrt. O código e a receita de compilação estão nesse repositório.

---

## Estrutura do repositório

```text
gx3000-openwrt/
├── dts/
│   ├── gx3000-stock.dts              # Device tree original decompilado (3.223 linhas)
│   └── ipq5018-gx3000.dts            # DTS OpenWrt funcional (GPIOs sdx62 + QCN6122 userpd3 + AW9523B + QCA8337N LEDs)
├── gx3000-efira-diagd/               # Full: daemon Efira DIAG (PCIe MHI 16 KB) + QMI (QRTR) + cliente local
├── gx3000-vowifi/                    # Opcional: telefone SIP por VoWiFi (Services > Telefone SIP)
├── dump/
│   ├── gx3000-hw-inventory.txt       # Inventário não sensível (/proc/mtd, cmdline, dmesg, rede)
│   └── dtc-warnings.txt              # Avisos do dtc ao decompilar o DTB stock
├── luci-app-gx3000-anatel/           # Full: LuCI Diagnostics + Anatel ERBs map (MapLibre GL, IndexedDB, TA)
├── luci-app-gx3000-conn/             # Pacote LuCI v1.2.2 (painel Efira-style + status IMS, RSRP/RSRQ/SINR fix, band/PCI lock, LED RGB, gx3000-sync-ipv6)
├── luci-app-lpac/                    # Opcional: página de eSIM (Services > eSIM Manager)
├── lpac-gx3000/                      # Opcional: lpac 2.3.0 com acesso ao chip por AT+CSIM
├── patches/
│   ├── 0001-intelbras-gx3000-tracked.patch # Alterações rastreadas no openwrt-nss-edma
│   ├── 00-gx3000-qmap                # hotplug.d/net: cria rmnet0 (QMAPv5, csum on, gro off) em mhi_hwip0
│   ├── 01-gx3000-mhi-pm              # hotplug.d/wwan: trava PCIe power/control=on e mhi0 em M0
│   ├── 01_leds-and-aw9523-config.patch
│   ├── 02_network-gx3000-wan.patch   # Configuração de lan1 como WAN cabeada
│   ├── 03_qmodem-gx3000.patch        # Ajustes do QModem para o GX3000
│   ├── 17-gx3000-mwan3-ecm           # hotplug.d/iface: ECM mwan3, sync IPv6 e auto-recuperação QMI
│   ├── 938-bus-mhi-host-pci_generic-disable-generic-SDX65-burst-doorbells.patch # Perfil Tier 2 QMAPv5
│   ├── 939-leds-add-aw9523-i2c-led-driver.patch # Driver I2C AW9523B
│   ├── 940-net-mhi_net-copy-tx-skb-for-dma-isolation.patch # Isola buffers TX DMA no mhi_net (fix crash Wi-Fi 5G)
│   ├── 99-gx3000-ecm-mwan3.conf      # sysctl: net.ecm.mwan3_enable=1
│   ├── 99_gx3000_defaults            # uci-defaults: WAN/5G, mwan3, IPv6, LEDs, temas e QModem
│   ├── gx3000-modem-pcie             # init.d (START=20): rescan PCIe do modem FM160-EAU
│   ├── gx3000-qmi-hold               # init.d (START=19): mantém /dev/wwan0qmi0 aberto (O_WRONLY)
│   ├── gx3000-slic                   # init.d (START=98): inicia o daemon DXS101 SLIC
│   ├── gx3000-slic-run               # Wrapper com retry automático contra erro de boot frio 0x4023
│   ├── gx3000-voiced                 # init.d (START=99): inicia a ponte ubus at_ril <-> qmodem at-daemon
│   ├── gx3000-voiced.uc              # Daemon ucode de voz (AT+GTPCMOUT, AT+CLCC mode 0, ril_execute/ril_call)
│   ├── qmi.sh                        # /lib/netifd/proto/qmi.sh adaptado para PCIe MHI + QMAPv5
│   └── qmi-pcie-mhi-gx3000.patch     # Diff mínimo contra o qmi.sh upstream do uqmi
├── slic-blobs/                       # Runtime ARM32 proprietário do SLIC DXS101 (/opt/slic-arm32, /etc/slic, /etc/config/slic)
├── notes/reference/                  # DTS de referência do openwrt-nss-edma
└── out/
    ├── config-full.buildinfo         # Configuração da variante Full
    ├── config-lean.buildinfo         # Configuração da variante Lean
    ├── openwrt-qualcommax-ipq50xx-intelbras_gx3000-full.manifest
    ├── openwrt-qualcommax-ipq50xx-intelbras_gx3000-lean.manifest
    └── SHA256SUMS.txt                # Hashes SHA-256 dos artefatos da release
```

*(Backups privados de MTD, blobs de calibração Wi-Fi, imagens binárias compiladas e módulos `.ko` ficam fora do git via `.gitignore`; as imagens são publicadas nas Releases.)*

---

## Próximos passos

- Habilitar o controlador USB do IPQ5018 (`dwc3` + `usbphy0`/`usbphy1` no DTS + `kmod-usb3`/`kmod-usb-dwc3-qcom`) caso seja necessário usar USB host pelo OpenWrt.
- Ajustar (opcionalmente) a taxa de blink hardware do LED de LAN (`qca8k-leds.c` `4 Hz` → `8 Hz`) para igualar visualmente a responsividade do LED de WAN (`50 ms`).
- Avaliar pinagem de IRQ `IP_HW0` DL para CPU1 + `rps_cpus=2` (como no stock) e recuperação de PCIe root port após reset via GPIO 43.
- Configurar WPA2/WPA3 padrão em `radio0` (2,4 GHz) e `radio1` (5 GHz `HE160`) conforme desejado.
