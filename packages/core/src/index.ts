// Everything @daymark/core offers, in one entry point.
export type { Countdown, LocalDateTime } from './time';
export {
  countdown,
  isLocalDateTime,
  isTimeZone,
  offsetAt,
  openingIndex,
  zonedToInstant,
} from './time';

export type { Occurrence, Repeat } from './recurrence';
export { fillYears, nthTime, occurrence, startYearProblem, YEARS_TOKEN } from './recurrence';

export * from './schema';

export type { Font, FontId } from './fonts';
export {
  BASE_FONTS,
  FONT_IDS,
  FONTS,
  OTHER_SUBSETS,
  STAND_IN,
  fontStack,
  hasItalic,
  kindOf,
} from './fonts';
export type { FontSubset } from './fonts';
export type { ThemePreset, ThemeTokens } from './themes';
export { blend, contrastRatio, LOOK_KEYS, THEMES, themeFonts, themePreset } from './themes';

export type {
  PresentedBackdrop,
  PresentedDeck,
  PresentedEvent,
  PresentedImage,
  PresentedMemory,
  PresentedProgramme,
} from './deck';
export {
  afterDayShow,
  canArchive,
  dayOver,
  daysSince,
  hasArrived,
  isPast,
  MAX_EVENTS,
  memoriesOf,
  memoryYears,
  momentYear,
  opensToVisitors,
} from './after';
export { byTime, displayOrder, eventInstant, presentDeck, resolveTheme } from './deck';

export type { CalendarEvent, CalendarOptions } from './calendar';
export {
  calendarEvent,
  calendarIcs,
  googleCalendarUrl,
  outlookCalendarUrl,
  programmeCalendar,
  rrule,
  withoutYears,
} from './calendar';

export type { DeckExport, ExportImage, ExportVideoFile, ParsedExport } from './export';
export {
  DeckExportV1Schema,
  DeckExportV2Schema,
  DeckExportV3Schema,
  DeckExportV4Schema,
  DeckExportV5Schema,
  DeckExportV6Schema,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  exportDeck,
  parseDeckExport,
} from './export';

export * from './api';
export * from './unlock';

export type { DeckTemplate, TemplateId, TemplateMoment } from './templates';
export {
  libraryImage,
  momentStart,
  pickPicture,
  rankPictures,
  template,
  templateDeck,
  TEMPLATES,
} from './templates';

export type { UnzipLimits, UnzipPick, ZipEntry } from './zip';
export { crc32, unzip, zip, ZipError } from './zip';

export type { EmbedOptions, EmbedSize, EmbedStyle } from './share';
export {
  DEFAULT_EMBED,
  EMBED_SIZES,
  cardPath,
  daysUntil,
  deckPath,
  embedOptions,
  embedPath,
  KIOSK_DEFAULT,
  KIOSK_INTERVALS,
  kioskPath,
  kioskVersionPath,
  longDate,
  momentPath,
  momentTitle,
  nextDayStart,
  whenWords,
} from './share';
export type { PaperSize, PrintKind, PrintOptions } from './print';
export {
  DEFAULT_PRINT,
  PAPER_SIZES,
  PRINT_KINDS,
  doorDay,
  printDate,
  printDaysLeft,
  printOptions,
  printPath,
} from './print';
export { VIEW_DAYS, countsAsView, viewDay, viewDays } from './views';
export type { Happening, MomentTime } from './next';
export { arrivedBetween, happenedBetween, nextHappeningAt, nextMoment } from './next';
export type { Reveal } from './reveal';
export {
  COVERED_HEADLINE,
  coverDeck,
  deckForMember,
  isCovered,
  revealedOn,
  revealInstant,
} from './reveal';
export type { IndexedDeck, IndexedMoment } from './discover';
export { canBeDiscoverable, indexedDeck, isDiscoverable, zonedIso } from './discover';
export type { DueReminder, RemindedEvent, RemindedItem, ReminderOffset } from './reminders';
export {
  DEFAULT_REMINDER_OFFSETS,
  DEFAULT_REMINDER_TIME,
  REMINDER_LABELS,
  REMINDER_OFFSETS,
  nextReminder,
  reminderDate,
  reminderMessage,
  reminderTitle,
  reminderWhen,
  REMINDER_CATCH_UP_MS,
  remindersBetween,
} from './reminders';
export {
  RECOVERY_CODE_COUNT,
  makeRecoveryCodes,
  normalizeRecoveryCode,
  secondStepRequired,
} from './second-step';

export { domainAllowed, emailDomain, parseDomainList } from './sign-up';
export type {
  HeldDeck,
  QuotaStatus,
  ReportAction,
  ReportCreate,
  ReportGroup,
  ReportKind,
  Usage,
} from './moderation';
export {
  MAKE_ROOM,
  NO_QUOTAS,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  ReportActionSchema,
  ReportCreateSchema,
  ReportKindSchema,
  ReportSummarySchema,
  formatBytes,
  hasQuotas,
  quotaProblem,
  uploadUsage,
} from './moderation';
export type { DayItem, Programme, ProgrammeDay, ProgrammeItem, ProgrammeState } from './programme';
export {
  dateAfter,
  eventProgramme,
  isOnTheDay,
  ITEM_REMINDER_MINUTES,
  MAX_PROGRAMME,
  PROGRAMME_FROM,
  programmeDay,
  programmeState,
} from './programme';
export type {
  DeckGuestBook,
  GuestBook,
  GuestPhoto,
  GuestPhotoPage,
  GuestPhotos,
  GuestPost,
  GuestPostKind,
  GuestPostStatus,
  PublicGreeting,
  PublicGuestBook,
  PublicMomentBook,
  Reaction,
} from './guestbook';
export {
  GREETING_MAX,
  GUEST_PHOTO_CAPTION_MAX,
  GUEST_POST_KINDS,
  GUEST_POST_STATUSES,
  REACTIONS,
  REACTION_LABELS,
  guestBookOpen,
  guestPhotosFor,
  guestPhotosOpen,
  noReactions,
} from './guestbook';

export type { ImportCandidate, ImportKind, ImportOptions, ImportPreview } from './import';
export {
  ImportError,
  markDuplicates,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_TEXT,
  readImport,
} from './import';
