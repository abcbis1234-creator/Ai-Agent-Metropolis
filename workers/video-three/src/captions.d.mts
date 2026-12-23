export type CaptionWord = { word: string; start_time: number; end_time: number };
export type CaptionGroupWord = CaptionWord & { index: number };
export type CaptionGroup = {
  words: CaptionGroupWord[];
  from: number;
  to: number;
  chars: number;
};
export type CaptionState = {
  group: CaptionGroup;
  groupIndex: number;
  activeIndex: number;
  holding: boolean;
};
export type CaptionOptions = {
  maxWords?: number;
  maxChars?: number;
  maxGap?: number;
  holdSeconds?: number;
};
export function buildCaptionGroups(captions?: CaptionWord[], options?: CaptionOptions): CaptionGroup[];
export function captionStateAt(
  captions: CaptionWord[] | CaptionGroup[],
  t: number,
  options?: CaptionOptions,
): CaptionState | null;
