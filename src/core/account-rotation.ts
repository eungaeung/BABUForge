/**
 * 교대 생성: with several accounts, each image is made on the next account (in list order). The
 * account is changed between images, never during a request. An account picked by hand is used
 * for the next image, and the turns go on from there.
 */
export class AccountRotation {
  /** The account that made the last image. */
  private last = ''

  /** Call after an image was made on `id`. */
  used(id: string): void {
    this.last = id
  }

  /**
   * Accounts to try for the next image, in turn order, without the one in use. Empty when the
   * account in use has not had its turn yet (first image, or changed by hand).
   * `ready` lists the accounts with a token, in order.
   */
  candidates(ready: string[], active: string): string[] {
    if (ready.length < 2 || active !== this.last) return []
    const at = ready.indexOf(active)
    return [...ready.slice(at + 1), ...ready.slice(0, Math.max(0, at))]
  }
}
