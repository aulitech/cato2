// SPDX-License-Identifier: MIT
//
// The one-time wiper inside recovery.uf2 (see README.md in this folder).
//
// recovery.uf2 writes the SoftDevice and the legacy Cato firmware back, with
// the firmware's reset vector pointed here. So the first start after the
// copy runs this, not the firmware. It:
//
//   1. lights the red LED, for as long as it works;
//   2. erases the whole 2 MB QSPI flash chip: the files, whichever firmware
//      wrote them;
//   3. erases the internal flash from the end of the firmware up to the UF2
//      bootloader, but for its own two pages: the settings of either firmware,
//      and what this firmware's slot 1 left;
//   4. from RAM: puts the firmware's first page back as it was built, erases
//      its own two pages, and restarts.
//
// The bootloader then starts the legacy firmware, which finds blank storage
// and sets itself up as on its first start, as after its own factory reset.
//
// Until step 4 nothing is lost by a power cut: the next start runs this again.
// In step 4, a cut after the first page is erased and before it is written
// leaves the bootloader seeing no firmware: it stays in USB mode, and the file
// is copied again. A cut after it is written leaves only these two pages, of
// no use to anything.
//
// No interrupts, no globals: the bootloader has the SoftDevice forward
// interrupts to the firmware, which is not there yet.

#include <stdint.h>
#include <nrf.h>

#define PAGE 4096u
#define APP_START 0x27000u // after the SoftDevice
#define WIPER_START 0xE8000u // this code; its config at the end of the page
#define ORIGINAL_PAGE 0xE9000u // the firmware's first page, as built
#define BOOTLOADER_START 0xF4000u

// Written by make_recovery.py at the end of this page.
struct config {
	uint32_t magic;
	uint32_t wipe_from; // the first page after the firmware
};
#define WIPER_CONFIG ((const volatile struct config *)(WIPER_START + PAGE - sizeof(struct config)))
#define WIPER_MAGIC 0x52435652u // make_recovery.py writes the same

// XIAO nRF52840 (Sense): the P25Q16H's pins, and the red LED (active low).
#define QSPI_SCK 21
#define QSPI_CSN 25
#define QSPI_IO0 20
#define QSPI_IO1 24
#define QSPI_IO2 22
#define QSPI_IO3 23
#define LED_RED 26

#define FLASH_WREN 0x06
#define FLASH_RDSR 0x05
#define FLASH_CHIP_ERASE 0xC7
#define FLASH_RELEASE_DPD 0xAB
#define FLASH_WIP 0x01

// Busy loops: the core runs at 64 MHz, a loop pass is a few cycles.
#define LOOPS_PER_US 16u
// The chip erase takes up to 25 s on the P25Q16H (datasheet); the status is
// read about every millisecond, and given up on after a minute.
#define ERASE_POLLS 60000u

static inline __attribute__((always_inline)) void feed_watchdog(void)
{
	// A watchdog started by the firmware before the restart into the
	// bootloader is still running.
	if (NRF_WDT->RUNSTATUS) {
		for (int i = 0; i < 8; i++) {
			if (NRF_WDT->RREN & (1u << i)) {
				NRF_WDT->RR[i] = WDT_RR_RR_Reload;
			}
		}
	}
}

static void delay_us(uint32_t us)
{
	for (volatile uint32_t n = us * LOOPS_PER_US; n; n--) {
	}
	feed_watchdog();
}

// ------------------------------------------------------------- QSPI chip ---

static void qspi_wait_ready(void)
{
	for (uint32_t n = 0; !NRF_QSPI->EVENTS_READY && n < 1000000u; n++) {
		feed_watchdog();
	}
	NRF_QSPI->EVENTS_READY = 0;
}

/** A custom instruction: the opcode and length - 1 bytes from/to CINSTRDAT0. */
static uint32_t qspi_command(uint8_t opcode, uint32_t length)
{
	NRF_QSPI->EVENTS_READY = 0;
	NRF_QSPI->CINSTRCONF = (opcode << QSPI_CINSTRCONF_OPCODE_Pos) |
			       (length << QSPI_CINSTRCONF_LENGTH_Pos) |
			       QSPI_CINSTRCONF_LIO2_Msk | QSPI_CINSTRCONF_LIO3_Msk;
	qspi_wait_ready();
	return NRF_QSPI->CINSTRDAT0;
}

static int qspi_busy(void)
{
	return qspi_command(FLASH_RDSR, 2) & FLASH_WIP;
}

static void erase_qspi(void)
{
	NRF_QSPI->PSEL.SCK = QSPI_SCK;
	NRF_QSPI->PSEL.CSN = QSPI_CSN;
	NRF_QSPI->PSEL.IO0 = QSPI_IO0;
	NRF_QSPI->PSEL.IO1 = QSPI_IO1;
	NRF_QSPI->PSEL.IO2 = QSPI_IO2;
	NRF_QSPI->PSEL.IO3 = QSPI_IO3;
	// Single-line reads and writes, 24-bit addresses, no power-down mode.
	NRF_QSPI->IFCONFIG0 = 0;
	// 32 MHz / (3 + 1) = 8 MHz, mode 0.
	NRF_QSPI->IFCONFIG1 = (3u << QSPI_IFCONFIG1_SCKFREQ_Pos) | (1u << QSPI_IFCONFIG1_SCKDELAY_Pos);
	NRF_QSPI->ENABLE = QSPI_ENABLE_ENABLE_Enabled;
	NRF_QSPI->EVENTS_READY = 0;
	NRF_QSPI->TASKS_ACTIVATE = 1;
	qspi_wait_ready();

	// The firmware leaves the chip in deep power-down, which a restart of
	// the nRF52840 does not end: wake it (8 us).
	qspi_command(FLASH_RELEASE_DPD, 1);
	delay_us(30);

	// An erase cut short by a power cut is not still running, but a busy
	// chip takes no new command.
	for (uint32_t n = 0; qspi_busy() && n < ERASE_POLLS; n++) {
		delay_us(1000);
	}

	qspi_command(FLASH_WREN, 1);
	qspi_command(FLASH_CHIP_ERASE, 1);
	delay_us(1000);
	for (uint32_t n = 0; qspi_busy() && n < ERASE_POLLS; n++) {
		delay_us(1000);
	}

	NRF_QSPI->EVENTS_READY = 0;
	NRF_QSPI->TASKS_DEACTIVATE = 1;
	qspi_wait_ready();
	NRF_QSPI->ENABLE = QSPI_ENABLE_ENABLE_Disabled;
}

// -------------------------------------------------------- internal flash ---

static inline __attribute__((always_inline)) void nvmc_wait(void)
{
	while (!NRF_NVMC->READY) {
	}
}

static void erase_page(uint32_t address)
{
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Een;
	nvmc_wait();
	NRF_NVMC->ERASEPAGE = address;
	nvmc_wait();
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Ren;
	nvmc_wait();
	feed_watchdog();
}

/** Erases [from, to), pages that are not blank only. */
static void erase_range(uint32_t from, uint32_t to)
{
	for (uint32_t page = from; page < to; page += PAGE) {
		const volatile uint32_t *word = (const volatile uint32_t *)page;

		for (uint32_t i = 0; i < PAGE / 4; i++) {
			if (word[i] != 0xFFFFFFFFu) {
				erase_page(page);
				break;
			}
		}
	}
}

// ------------------------------------------------------------ from RAM ---
//
// Runs from RAM, since it erases the pages this code is in. Calls nothing in
// flash: everything it needs is inlined.

__attribute__((section(".ramfunc"), noinline, noreturn))
static void restore_and_restart(void)
{
	volatile uint32_t *app = (volatile uint32_t *)APP_START;
	const volatile uint32_t *original = (const volatile uint32_t *)ORIGINAL_PAGE;

	// The firmware's first page, as it was built.
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Een;
	nvmc_wait();
	NRF_NVMC->ERASEPAGE = APP_START;
	nvmc_wait();
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Wen;
	nvmc_wait();
	for (uint32_t i = 0; i < PAGE / 4; i++) {
		app[i] = original[i];
		nvmc_wait();
	}

	// This code and that copy.
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Een;
	nvmc_wait();
	NRF_NVMC->ERASEPAGE = WIPER_START;
	nvmc_wait();
	NRF_NVMC->ERASEPAGE = ORIGINAL_PAGE;
	nvmc_wait();
	NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Ren;
	nvmc_wait();

	NRF_P0->OUTSET = 1u << LED_RED;
	__DSB();
	SCB->AIRCR = (0x5FAu << SCB_AIRCR_VECTKEY_Pos) | SCB_AIRCR_SYSRESETREQ_Msk;
	__DSB();
	for (;;) {
	}
}

// ------------------------------------------------------------- the start ---

extern uint32_t __ramfunc_start[], __ramfunc_end[], __ramfunc_load[];

__attribute__((section(".entry"), noreturn, used))
void wiper_main(void)
{
	__disable_irq();

	NRF_P0->OUTCLR = 1u << LED_RED;
	NRF_P0->PIN_CNF[LED_RED] = GPIO_PIN_CNF_DIR_Output << GPIO_PIN_CNF_DIR_Pos;

	erase_qspi();

	uint32_t wipe_from = WIPER_START;

	if (WIPER_CONFIG->magic == WIPER_MAGIC && WIPER_CONFIG->wipe_from % PAGE == 0 &&
	    WIPER_CONFIG->wipe_from > APP_START && WIPER_CONFIG->wipe_from <= WIPER_START) {
		wipe_from = WIPER_CONFIG->wipe_from;
	}
	erase_range(wipe_from, WIPER_START);
	erase_range(ORIGINAL_PAGE + PAGE, BOOTLOADER_START);

	// Into RAM, by hand: there is no C runtime start-up here.
	for (uint32_t *to = __ramfunc_start, *from = __ramfunc_load; to < __ramfunc_end;) {
		*to++ = *from++;
	}
	__DSB();
	__ISB();

	void (*volatile in_ram)(void) = restore_and_restart;

	in_ram();
	for (;;) {
	}
}
