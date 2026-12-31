# Intelbras GX3000 — OpenWrt com NSS

Port do **OpenWrt** para o roteador 5G **Intelbras GX3000**, baseado em **[`kuncy7/openwrt-nss-edma`](https://github.com/kuncy7/openwrt-nss-edma)** (branch `c3po-tag-8021q`, **Linux 6.18.68 AArch64**, aceleração por hardware **Qualcomm NSS 12.5-210** via `stmmac` + DSA + `ath11k` + PCIe MHI `rmnet_rx`).

> **Status: funcionando em produção** — boot frio até conexão 5G NR dual-stack (`mhi_hwip0` + NSS `rmnet_rx`) em **~35 segundos**, sem erros (`M0: 1, M2: 0, M3: 0`).
> O firmware original da Intelbras permanece intacto no outro slot A/B (`mtd16`), permitindo rollback seguro a qualquer momento.

> **Nota:** esta release entrega a base funcional com NSS e 5G. Em versões futuras serão adicionados mais pacotes por padrão e os patches pós-instalação serão embutidos diretamente no SquashFS.

---

## Status verificado

| Subsistema | Status |
|---|---|
| **Kernel / OS** | Linux `6.18.68` AArch64 + OpenWrt (`NSS.FW.12.5-210-MP.R`, offload ECM + Wi-Fi + `rmnet_rx`) |
| **LAN / Gerenciamento** | `br-lan` em **`192.168.1.1/24`** (padrão da imagem), `lan1` (`eth0` PHY GE interno) + `lan2@eth1` (`QCA8337N` `0x1302` porta 2) |
| **Wi-Fi 6** | `phy0` (IPQ5018 2,4 GHz, `if_num 203`) + `phy1` (`QCN6122` 5 GHz **`userpd3`/`wifi2@b00b040`**, `if_num 215`, `HE160`) |
| **Modem 5G** | **Fibocom FM160-EAU (`17cb:0308`, Snapdragon X62)** em `pcie1` (`0001:01:00.0`, `mhi-pci-generic` `qcom-sdx65m`) |
| **Dados 5G (`wan`)** | Dual-stack **IPv4 + IPv6 (`/64` delegado para `br-lan`)** via `uqmi` em `/dev/wwan0qmi0` → `mhi_hwip0` (**NSS `rmnet_rx`**), testado em Vivo 5G NR `n78` |
| **Desempenho** | LAN encaminhada (`ECM` + NSS `rmnet_rx`): **351,9 Mbps DL pico** (50 MB IPv4 single-stream, teste de 250 MB sem perdas) / **35,3 Mbps UL** (10 MB) |
| **Recursos** | `98%` CPU livre, `421 MB` RAM disponível, `205 MB` zram, **`30,1 MiB` `/overlay` (`28,5 MiB` livres)** |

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
| **LEDs** | `aw9523b_led` em `i2c@78b7000` addr `0x5b` (ainda não suportado nesta build) |
| **Botões** | `wps`: GPIO `38` (ativo baixo), `reset`: GPIO `40` (ativo baixo) |

---

## Arquivos da release

Build gerada a partir de `kuncy7/openwrt-nss-edma` (`c3po-tag-8021q`, commit `5c3d450`, **Linux 6.18.68**, AArch64):

| Arquivo | Tamanho | SHA-256 | Finalidade |
|---|---:|---|---|
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-factory.ubi` | `17.825.792 B` | `63f042c99686ebac0685790ebdf44b4145ecb46a04556fafa582040a1b1caffb` | **Primeira instalação via SSH (`ubiformat`)** — já inclui o kernel/DTB corrigido para os GPIOs do modem SDX62 |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-sysupgrade.bin` | `16.804.108 B` | `73932a3073f4bc213de453c8a31b54ac352c1236dbcd6957bb62e7f495542ddd` | Atualizações futuras via `sysupgrade` |
| `openwrt-qualcommax-ipq50xx-intelbras_gx3000-initramfs-uImage.itb` | `16.286.184 B` | `71d1c7d49fe407d1dff1048bf88386693b3b2bc3b8e6e7b35e25653d8b1dbe59` | Boot temporário em RAM via U-Boot (`tftpboot` + `bootm`) |
| `gx3000-kernel-fixed.itb` | `5.859.988 B` | `77dc9d210c76787fb86d5f002ff8899b01cfc671706f82517ada0ea641015e27` | Kernel FIT avulso com GPIOs `sdx62` corrigidos (mesmo kernel presente no `factory.ubi`) |
| `mhi_pci_generic.ko` | `42.288 B` | `026291cc74fd827933ecaaacf3131cebc5e961c43fa158d16bcdbeeb4412d84f` | Módulo pré-compilado para `/lib/modules/6.18.68/` (desativa burst doorbells e M3 no SDX62) |
| `SHA256SUMS.txt` | — | — | Lista de hashes SHA-256 para validação |

> **Nota sobre o `factory.ubi`:** os arquivos `patches/qmi.sh`, `patches/gx3000-qmi-hold`, `patches/01-gx3000-mhi-pm` e o módulo `mhi_pci_generic.ko` ainda não estão embutidos no SquashFS desta build — aplique-os após o primeiro boot conforme a seção **Pós-instalação: habilitar 5G e NSS `rmnet_rx`**.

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

Este guia pressupõe que você já possui **acesso SSH como `root`** ao Intelbras GX3000 com firmware original, conectado por cabo Ethernet. Substitua `192.168.40.1` pelo IP atual do seu roteador se for diferente.

### 1. Baixar os arquivos e enviar a imagem para `/tmp`

Baixe da [página de Releases](https://github.com/amorim/gx3000-openwrt/releases) os arquivos `openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-factory.ubi` e `SHA256SUMS.txt`.

Do seu computador, envie a imagem para o roteador via `scp`:

```bash
scp openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-factory.ubi root@192.168.40.1:/tmp/
```

*(Se o cliente SSH recusar algoritmos antigos no firmware stock, adicione `-o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa` ou `-O` para modo SCP legado.)*

### 2. Conectar via SSH e fazer backup das partições críticas

```bash
ssh root@192.168.40.1
```

No roteador, valide o hash da imagem e confira o layout das partições MTD:

```sh
sha256sum /tmp/openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-factory.ubi
# Esperado: 63f042c99686ebac0685790ebdf44b4145ecb46a04556fafa582040a1b1caffb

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
scp root@192.168.40.1:/tmp/mtd2_bootconfig.bin root@192.168.40.1:/tmp/mtd3_bootconfig1.bin root@192.168.40.1:/tmp/mtd13_art.bin ./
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
ubiformat /dev/mtd15 -y -s 2048 -O 2048 -f /tmp/openwrt-qualcommax-ipq50xx-intelbras_gx3000-squashfs-factory.ubi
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

---

## Pós-instalação: habilitar 5G (FM160-EAU) e NSS `rmnet_rx`

No Linux `6.18.68` com `mhi-pci-generic` + `uqmi`, três ajustes foram necessários para estabilizar o modem **Fibocom FM160-EAU (SDX62)** e evitar travamentos no RX com NSS:

1. **`patches/gx3000-qmi-hold`** — serviço `procd` (`START=19`) que mantém `/dev/wwan0qmi0` aberto em `O_WRONLY`, evitando ciclos repetidos de `START`/`RESET` no `mhi_wwan_ctrl` (que causavam `firmware crashed (6)`).
2. **`mhi_pci_generic.ko` (`patches/938-...patch`) + `patches/01-gx3000-mhi-pm`** — desativa *burst-mode doorbells* (`brstmode: 0x3` → `0x2`) em `IP_HW0(101)`, define `.no_m3 = true` e trava `power/control=on` / `M0` via `device_wake`.
3. **`patches/qmi.sh` (`patches/qmi-pcie-mhi-gx3000.patch`)** — adapta o protocolo QMI do `netifd` para dispositivos PCIe MHI (`/sys/class/wwan`), espera correta da inicialização do SIM, pula checagens USB `802.3`/`raw_ip`, evita sobrescrever o perfil 1 quando `apn` está vazio, usa `--ip-family ipv4`/`ipv6` explícitos e corrige a rota do gateway IPv4 de `/128` para `/32`.

Envie os arquivos para o OpenWrt via `scp`:

```bash
scp mhi_pci_generic.ko root@192.168.1.1:/lib/modules/6.18.68/mhi_pci_generic.ko
scp patches/qmi.sh root@192.168.1.1:/lib/netifd/proto/qmi.sh
scp patches/gx3000-qmi-hold root@192.168.1.1:/etc/init.d/gx3000-qmi-hold
scp patches/01-gx3000-mhi-pm root@192.168.1.1:/etc/hotplug.d/wwan/01-gx3000-mhi-pm
```

*(No Windows/OpenWrt, confirme as permissões de execução e que os arquivos estão em formato Unix LF.)*

No OpenWrt via SSH, ative os scripts e configure a interface `wan` e o firewall (desativando `nft_flow_offload` para não conflitar com `qca-nss-ecm` + `rmnet_rx`):

```sh
chmod +x /lib/netifd/proto/qmi.sh /etc/init.d/gx3000-qmi-hold /etc/hotplug.d/wwan/01-gx3000-mhi-pm
/etc/init.d/gx3000-qmi-hold enable

uci set network.wan=interface
uci set network.wan.proto='qmi'
uci set network.wan.device='/dev/wwan0qmi0'
uci set network.wan.pdptype='ipv4v6'
uci set network.wan.profile='1'
uci set network.wan.auth='none'
uci set network.wan.dhcp='0'
uci set network.wan.dhcpv6='0'
uci set network.wan.delay='8'
uci set network.wan.mtu='1500'
uci commit network

# Desabilita nft_flow_offload para não travar o RX com qca-nss-ecm + rmnet_rx
uci set firewall.@defaults[0].flow_offloading='0'
uci set firewall.@defaults[0].flow_offloading_hw='0'
uci commit firewall

reboot
```

> **Dica:** para a Vivo Brasil não é necessário definir APN (o perfil `1` do modem já conecta); se a sua operadora exigir, configure `uci set network.wan.apn='SUA_APN'`.
> Se preferir usar a porta `lan1` como WAN cabeada em vez de parte da `br-lan`, veja [`patches/02_network-gx3000-wan.patch`](patches/02_network-gx3000-wan.patch).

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

## Estrutura do repositório

```text
gx3000-openwrt/
├── dts/
│   ├── gx3000-stock.dts              # Device tree original decompilado (3.223 linhas)
│   └── ipq5018-gx3000.dts            # DTS OpenWrt funcional (GPIOs sdx62 + QCN6122 userpd3)
├── dump/
│   ├── gx3000-hw-inventory.txt       # Inventário não sensível (/proc/mtd, cmdline, dmesg, rede)
│   └── dtc-warnings.txt              # Avisos do dtc ao decompilar o DTB stock
├── patches/
│   ├── 0001-intelbras-gx3000-tracked.patch # Alterações rastreadas no openwrt-nss-edma
│   ├── 02_network-gx3000-wan.patch   # Patch opcional para usar lan1 como WAN cabeada
│   ├── 938-bus-mhi-host-pci_generic-disable-generic-SDX65-burst-doorbells.patch
│   ├── qmi.sh                        # /lib/netifd/proto/qmi.sh adaptado para PCIe MHI
│   ├── qmi-pcie-mhi-gx3000.patch     # Diff mínimo contra o qmi.sh upstream do uqmi
│   ├── gx3000-modem-pcie             # init.d (START=20): rescan PCIe do modem FM160-EAU
│   ├── gx3000-qmi-hold               # init.d (START=19): mantém /dev/wwan0qmi0 aberto (O_WRONLY)
│   └── 01-gx3000-mhi-pm              # hotplug.d/wwan: trava PCIe power/control=on e mhi0 em M0
├── notes/reference/                  # DTS de referência do openwrt-nss-edma
└── out/
    ├── config.buildinfo              # Configuração usada na build
    ├── openwrt-qualcommax-ipq50xx-intelbras_gx3000.manifest
    └── SHA256SUMS.txt                # Hashes SHA-256 dos artefatos da release
```

*(Backups privados de MTD, blobs de calibração Wi-Fi, imagens binárias compiladas e módulos `.ko` ficam fora do git via `.gitignore`; as imagens e o `mhi_pci_generic.ko` são publicados nas Releases.)*

---

## Próximos passos

- Embutir `qmi.sh`, `gx3000-qmi-hold`, `01-gx3000-mhi-pm` e o patch `938-...` diretamente na imagem SquashFS na próxima compilação.
- Adicionar pacotes padrão adicionais na imagem.
- Implementar driver/controle para os LEDs frontais `aw9523b` (I2C).
- Configurar WPA2/WPA3 padrão em `radio0` (2,4 GHz) e `radio1` (5 GHz `HE160`) conforme desejado.
