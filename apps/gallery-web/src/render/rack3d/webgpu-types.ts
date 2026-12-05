export const GpuBufferUsage = {
  copyDst: 8,
  indexCopyDst: 16 + 8,
  vertexCopyDst: 32 + 8,
  uniformCopyDst: 64 + 8,
} as const

export const GpuTextureUsage = {
  renderAttachment: 16,
  sampledRenderCopyDst: 4 + 2 + 16,
} as const
