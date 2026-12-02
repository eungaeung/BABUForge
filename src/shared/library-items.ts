/** Items stored in the shared character and fragment libraries. */

export interface CharacterCard {
  id: number
  folderId: number | null
  name: string
  prompt: string
  negativePrompt: string
}

export interface Fragment {
  id: number
  folderId: number | null
  /** Used as `<name>` in prompts. */
  name: string
  /** One option per line. One line = fixed text, several lines = random pick. `#` lines are comments. */
  content: string
}

export type CharacterInput = Omit<CharacterCard, 'id'>
export type FragmentInput = Omit<Fragment, 'id'>
