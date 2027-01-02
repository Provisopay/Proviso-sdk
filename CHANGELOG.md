# Changelog

Notable changes to this repository. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Generated bindings from the pinned contract spec (`pnpm generate`, checked by `pnpm check`) (S-02)
- The real client: ledger views and unsigned-transaction actions for every contract function (S-02)
- Event decoding for all 30 contract events (S-06)
- The in-memory mock with the contract's check order, clock, token balances and build-then-submit flow (S-04)
- Scenarios S01 to S15 replayed on the mock, and a step-by-step comparison with the contract's trace (S-04, S-12)
- The seller's combined reserve check with a reason per check (S-08)
- The full purchase in one command, on the mock or on testnet (S-13), and the demo screen (S-14)
- Quick-start guide (S-15)
- Plain text for error 5, NotInitialized
- Project scaffold: folders, data models, placeholders and CI checks. No feature works yet
- Code of conduct, security policy and this changelog
- Apache-2.0 license
