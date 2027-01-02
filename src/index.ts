// Public exports only. Anything not exported here is internal.

// Amounts and hashing
export {
  AmountError,
  type AmountErrorReason,
  formatAmount,
  I128_MAX,
  I128_MIN,
  MAX_DECIMALS,
  parseAmount,
} from "./amounts.ts";
// The real client and the mock, behind one interface
export {
  ArchivedEntryError,
  bitsFromRoles,
  contractErrorSource,
  createOrgClient,
  ForeignContractError,
  type OrgClientOptions,
  type OrgRpc,
  rolesFromBits,
  type ViewReader,
} from "./client/index.ts";
export type { OrgClient, TxHandle } from "./client.ts";
export { ProvisoError } from "./errors/index.ts";
export { ERROR_TEXT, type ErrorText, errorFor } from "./errors/messages.ts";
// Events
export {
  type DecodedEvent,
  decodeEvent,
  EventDecodeError,
  eventName,
  isOrgEvent,
  type RawEvent,
  SUPPORTED_EVENT_VERSION,
} from "./events/index.ts";
export type { EvidenceAdapter, EvidenceRecord, EvidenceView } from "./evidence/index.ts";
// Generated from the contract spec
export {
  ERROR_CODES,
  ERROR_NAMES,
  type ErrorName,
  EVENTS,
  FUNCTIONS,
  type OrgEvent,
  type OrgEventName,
  type OrgFunctionName,
  SPEC_ID,
  SPEC_SHA256,
} from "./generated/org.ts";
export {
  canonicalize,
  canonicalMetadata,
  MetadataError,
  metadataHash,
  validateMetadata,
} from "./hash/index.ts";
export {
  MOCK_CONTRACT,
  MOCK_TOKEN,
  type MockClock,
  type MockOptions,
  MockOrgClient,
  type MockState,
  MockTransferError,
  type SeedInput,
} from "./mock/index.ts";
// Transactions: build, send once, look up, restore
export {
  AccountNotFoundError,
  type BuildInput,
  BuildInputError,
  type BuiltTx,
  buildAndSimulate,
  ContractSimulationError,
  contractErrorCode,
  type Prediction,
  RestoreNeededError,
  RpcError,
  type SimulationRpc,
} from "./tx/build.ts";
export type { TxState } from "./tx/index.ts";
export {
  buildRestoreTx,
  estimateRestore,
  needsRestore,
  type RestoreEstimate,
  type RestoreInput,
  type RestoreOutcome,
  type RestoreRpc,
  restoreIfNeeded,
} from "./tx/restore.ts";
export {
  type Clock,
  type Lookup,
  type LookupInput,
  lookup,
  type SubmitInput,
  type Submitted,
  submitOnce,
  systemClock,
  type TrackInput,
  type TrackRpc,
  track,
} from "./tx/track.ts";
export * from "./types.ts";

// The seller's checks
export {
  assetContractAddress,
  type CheckOutcome,
  type CodeHashInput,
  type CodeHashReader,
  type CodeHashResult,
  checkCodeHash,
  checkPayout,
  checkReserve,
  checkToken,
  findRelease,
  KNOWN_TOKENS,
  type KnownRelease,
  type KnownToken,
  NETWORK_PASSPHRASES,
  type NetworkName,
  type PayoutCheck,
  type PayoutCheckInput,
  type PayoutReader,
  type ReserveCheck,
  type ReserveCheckInput,
  type ReserveReader,
  type ReserveReport,
  type TokenCheck,
  type TokenId,
  UnknownNetworkError,
  USDC_ISSUERS,
} from "./verify/index.ts";
