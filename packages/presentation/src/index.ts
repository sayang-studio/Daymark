// Everything @daymark/presentation offers the server, in one entry point.
export type { KioskOptions, RenderOptions } from './render';
export {
  countdownDigits,
  countdownLabel,
  deckFonts,
  esc,
  renderDeck,
  THEME_PROPERTIES,
  themeStyle,
} from './render';
export { DECK_CSS, TOKENS, TOKENS_CSS } from './styles';
export { agoWords, arrivedAgo, formatDate, formatDay, formatWhen } from './format';
export type { CalendarLinks, CalendarOptions } from './calendar';
export { CALENDAR_CSS } from './calendar';
export { DECK_HEADER, KEEP_HEADER, MOMENT_GONE, SAVE_HEADER, SW_PATH, SW_SCOPE } from './names';
export type { EmbedRenderOptions } from './embed';
export { EMBED_CSS, renderEmbed, renderEmbedMissing } from './embed';
export type { ReminderOptions } from './remind';
export { REMIND_CSS } from './remind';
export type { GuestBookOptions, GuestPhotoOptions } from './guestbook';
export { GUESTBOOK_CSS } from './guestbook';
