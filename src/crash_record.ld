/*
 * Where a crash is recorded (src/crash.c): 16 KB below the end of the RAM. The UF2 bootloader's stack comes down
 * from there, and its variables end below 0x20010000, as MCUboot's do.
 */
crash_record_ram = 0x2003c000;
/* After the room kept for it (CRASH_RECORD_ROOM), how the firmware is doing, each second (struct last_run). */
last_run_ram = crash_record_ram + 0x100;

/*
 * The firmware's own memory must stay clear of it. So must the start of the heap, which comes straight after that
 * memory (_end): it is written at every start (about 100 bytes), before the record is read.
 */
ASSERT(_end + 256 <= crash_record_ram, "The firmware's RAM has reached the crash record: move it up (src/crash_record.ld)")
