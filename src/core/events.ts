import type { CoreEvent } from '@shared/api'

type Listener = (event: CoreEvent) => void

/** In-process fan-out for server-sent events. */
export class EventBus {
  private readonly listeners = new Set<Listener>()

  emit(event: CoreEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // One broken subscriber must not stop the others.
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
