import { createHash } from 'node:crypto'
import type { NaiPayload } from '@shared/nai/payload'
import type { ImageSource } from '@shared/references'

/**
 * Identifies a request by what decides the picture: the final prompt with fragments filled in,
 * seed, parameters, references, vibes, source and mask. How the answer is delivered (streamed or
 * not, file format) does not count. 세부 인페인트 also counts where its result goes.
 */
export function requestHash(payload: NaiPayload, source?: ImageSource): string {
  const { stream: _stream, image_format: _format, ...parameters } = payload.parameters
  const place = source?.maskPath && source.region ? { path: source.path, region: source.region } : null
  return createHash('sha256').update(JSON.stringify([payload.action, payload.model, payload.input, parameters, place])).digest('hex')
}
