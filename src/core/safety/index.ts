// Safety rules for the answer. Every rule can only make the answer more cautious.
export { NEW_ICE_DAYS, THAW_WINDOW_DAYS, WHITE_ICE_STRENGTH, VERDICT_RANK, clearEquivalentCm, moreCautious, verdictFor } from './rules';
export { reviewStory, verdictOnDay, lowEndClearCm, whiteForLowEnd } from './review';
export { coverStartIndex, daysSinceLowEndFroze, seasonReason, thawDays } from './season';
