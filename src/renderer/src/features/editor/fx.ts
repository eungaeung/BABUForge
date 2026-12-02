import type { FilterId, FilterParams } from '@shared/image-filters'
import type { WarpSpec } from '@shared/image-warp'

/** A filter or warp being set up: shown on the layer as a preview until it is applied or cancelled. */
export type Fx = { kind: 'filter'; id: FilterId; params: FilterParams } | { kind: 'warp'; spec: WarpSpec }
