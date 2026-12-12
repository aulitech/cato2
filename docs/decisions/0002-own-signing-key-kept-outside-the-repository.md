# 2. Our own signing key, kept outside the repository

- **Status:** Accepted
- **Date:** 2026-11-24
- **Part:** firmware, CI
- **Source:** commits 4f288f9, 1eefa7f

## Context

MCUboot accepts only images signed with the key its build was given. Its
public development key would let anyone sign firmware a Cato accepts.

## Decision

- Released firmware is signed with the project's own ECDSA P-256 key.
- `Kconfig.sysbuild` uses the key named by `MCUBOOT_SIGNING_KEY`, else
  `~/.mcuboot/cato2.pem` when it exists, else MCUboot's development key.
- CI has the key as the GitHub Actions secret `MCUBOOT_SIGNING_KEY`, which is
  write-only. The key is never committed or printed.

## Consequences

- A Cato whose MCUboot has the project key refuses development-key images,
  and the other way round. Builds without the key are for development only.
- If the key were lost, Catos in the field could no longer be upgraded over
  Bluetooth. Keep a backup offline.
- See CONTRIBUTING.md for where the key lives and how to rotate it.
