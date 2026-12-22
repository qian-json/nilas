// Safety rules for the answer. Every rule can only make the answer more cautious.
export { COLD_DROP_C, HEAVY_SNOW_CM, NEW_ICE_DAYS, RAIN_MM, RECENT_DAYS, THAW_WINDOW_DAYS, WHITE_ICE_STRENGTH, VERDICT_RANK, clearEquivalentCm, moreCautious, verdictFor } from './rules';
export { reviewForLake, reviewStory, verdictOnDay, lowEndClearCm, whiteForLowEnd } from './review';
export {
  CLASSES_TRIED,
  WATER_BODY_REASONS,
  asClass,
  isWaterBodyReason,
  lacksOutline,
  waterBodyReason,
  type WaterBodyFacts,
  type WaterBodyReason,
} from './water';
export { coverStartIndex, daysSinceLowEndFroze, seasonReason, thawDays } from './season';
export { coldDrop, recentDates, recentReason } from './recent';
export { gapNearToday, staleDays } from './stale';
