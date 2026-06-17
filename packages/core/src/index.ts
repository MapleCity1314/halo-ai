export type {
  ChatMessage,
  ContentPart,
  ImageSource,
  ToolCall,
  ToolDefinition,
  ToolSpec,
  Role,
  Usage,
  ResponseFormat,
} from "./types.js";
export { textOf, partsOf, estimateTokens, setTokenCounter } from "./content.js";
export type { TokenCounter } from "./content.js";
export { stableStringify } from "./canonical.js";
export type {
  ModelAdapter,
  ModelCapabilities,
  CachingProfile,
  CacheAnchor,
  CacheAnchorEntry,
  PricingInfo,
  ModelCallOptions,
  ChatParams,
} from "./model-adapter.js";
export { allocateBreakpoints } from "./breakpoint-allocator.js";
export type { ContextStrategy, RepairStrategy, RepairResult } from "./strategies.js";
export type {
  TurnResult,
  TurnChunk,
  ToolResult,
  AgentEvent,
  CacheMissReason,
  SessionStats,
  SegmentTelemetry,
  PricingSnapshot,
  HaloAgentOptions,
  ModelConfig,
  SkillMetadata,
  StreamTextCallbacks,
  StreamTextOptions,
  StreamTextResult,
  GenerateObjectOptions,
  GenerateObjectResult,
  AgentSnapshot,
  ToolApproval,
} from "./session.js";

export { StablePrefix } from "./prefix.js";
export { StableContext } from "./cache-segment.js";
export type {
  CacheSegment,
  SegmentKind,
  SegmentPosition,
  StableContextOptions,
} from "./cache-segment.js";
export { PromptAssembler } from "./prompt-assembler.js";
export type { AssembleInput, AssembleResult, InvalidatedSegment } from "./prompt-assembler.js";
export { analyzePrefix, analyzeSkill } from "./cache-advisor.js";
export type { CacheAdvice } from "./cache-advisor.js";
export { CacheProfiler } from "./cache-profiler.js";
export type { CacheProfile } from "./cache-profiler.js";
export { SharedPrefixKeepAlive } from "./keep-alive.js";
export { EventBus, setEventClock, eventNow } from "./events.js";
export type { HaloEvent, Observer } from "./events.js";
export { MessageLog } from "./log.js";
export { atomicWriteFile, backupFile } from "./atomic.js";
export { InMemoryStateStore, JsonlFileStore } from "./state-store.js";
export type { StateStore } from "./state-store.js";
export { LoopGuard } from "./loop-guard.js";
export type { LoopPolicy, LoopGuardOptions, LoopVerdict } from "./loop-guard.js";
export { healMessages } from "./heal.js";
export type { HealResult, HealRepair } from "./heal.js";
export { HaloAgent } from "./halo-agent.js";
export { Halo } from "./halo.js";
export { tool } from "./tool.js";
export { discoverSkills } from "./skills.js";
export { calculator, datetime } from "./tools-builtin.js";
export type {
  Sandbox,
  ToolContext,
  ExecOptions,
  ExecShellOptions,
  ExecResult,
  ProcessHandle,
} from "./sandbox.js";
export { SandboxError } from "./sandbox.js";
export type { HaloAgentImpl } from "./session-impl.js";
