// These are publication limits, independent of available provider capacity.
export const mirrorLimits={bytes:1152*1048576,objects:8192,metadata:16*1048576,versions:512} as const

// Two writers can each fit a save before either sees the other. Enumerate
// their union for recovery. Each file and each individual version must
// still pass its original checks. Never use this budget to admit a write.
export const recoveryLimits={
  bytes:2*mirrorLimits.bytes, objects:2*mirrorLimits.objects,
  metadata:2*mirrorLimits.metadata, versions:2*mirrorLimits.versions,
} as const
