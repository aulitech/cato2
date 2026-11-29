/* SPDX-License-Identifier: MIT */
/* The wiper (wiper.c): one page of code at 0xE8000, its config at the end of
   that page (make_recovery.py), and the part that runs from RAM. */

MEMORY
{
	FLASH (rx) : ORIGIN = 0xE8000, LENGTH = 0x1000 - 8
	RAM (rwx) : ORIGIN = 0x20010000, LENGTH = 0x1000
}

ENTRY(wiper_main)

SECTIONS
{
	.text : {
		KEEP(*(.entry))
		*(.text*)
		*(.rodata*)
		. = ALIGN(4);
	} > FLASH

	.ramfunc : {
		__ramfunc_start = .;
		*(.ramfunc*)
		. = ALIGN(4);
		__ramfunc_end = .;
	} > RAM AT > FLASH
	__ramfunc_load = LOADADDR(.ramfunc);

	/* Nothing else: there is no start-up code to set these up. */
	.data : { *(.data*) } > RAM AT > FLASH
	.bss : { *(.bss*) *(COMMON) } > RAM
	ASSERT(SIZEOF(.data) == 0 && SIZEOF(.bss) == 0, "the wiper has no data or bss")

	/DISCARD/ : { *(.ARM.exidx*) *(.ARM.attributes) *(.comment) }
}
