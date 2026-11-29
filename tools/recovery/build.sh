#!/bin/sh
# SPDX-License-Identifier: MIT
#
# Builds recovery.uf2 (see README.md here):
#
#   tools/recovery/build.sh <legacy firmware .uf2> <s140_nrf52_7.3.0_softdevice.hex> [output]
#
# Needs arm-none-eabi-gcc (or CC set to another), python3, and the nRF MDK
# and CMSIS headers of an nRF Connect SDK (NCS, default /opt/nordic/ncs/v3.4.2).

set -eu

here=$(cd "$(dirname "$0")" && pwd)
app=${1:?the legacy Cato firmware .uf2, e.g. auli_cato_v1.0.1_87300_OOTB.uf2}
softdevice=${2:?s140_nrf52_7.3.0_softdevice.hex}
output=${3:-recovery.uf2}

NCS=${NCS:-/opt/nordic/ncs/v3.4.2}
CC=${CC:-arm-none-eabi-gcc}
OBJCOPY=${OBJCOPY:-${CC%gcc}objcopy}
mdk=$NCS/modules/hal/nordic/nrfx/bsp/stable/mdk
cmsis=$NCS/modules/hal/cmsis/CMSIS/Core/Include

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

"$CC" -mcpu=cortex-m4 -mthumb -Os -ffreestanding -fno-builtin \
	-fno-tree-loop-distribute-patterns -ffunction-sections -nostdlib \
	-Wall -Wextra -Werror -DNRF52840_XXAA -I"$mdk" -I"$cmsis" \
	-T "$here/wiper.ld" -Wl,--gc-sections -o "$work/wiper.elf" "$here/wiper.c"
"$OBJCOPY" -O binary "$work/wiper.elf" "$work/wiper.bin"

python3 "$here/make_recovery.py" --app "$app" --softdevice "$softdevice" \
	--wiper "$work/wiper.bin" -o "$output"
