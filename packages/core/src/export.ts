// The deck export format, every version of it, and reading it back.
import { z } from 'zod';

import {
  AfterDaySchema,
  DeckAccessSchema,
  DeckOrderSchema,
  ImageCreditSchema,
  ImageUrlSchema,
  KioskSecondsSchema,
  ProgrammeSchema,
  MAX_ALBUM,
  MAX_DECK_IMAGES,
  LocalDateTimeSchema,
  RepeatSchema,
  RevealSchema,
  RouteSchema,
  SlugSchema,
  ThemeOverrideSchema,
  TimeZoneSchema,
  VideoSchema,
  type Deck,
  type Image,
} from './schema';

/**
 * A deck as a file: `deck.json` holding this document, beside an `images/` folder with the files
 * it names. Ids are left out (the importing instance makes new ones) and so is any password.
 * Raise `EXPORT_VERSION` with every change to the shape, and keep reading every older version.
 * Version 2 added the countdown layout to themes, version 3 an event's repeat rule, version 4 a
 * theme's preset and tokens (fonts, ink, transition), version 5 memories, what a deck does after
 * a moment's day and a photograph's credit (M26), version 6 a photograph's video (M27), version 7
 * a moment's programme for its day (M34), version 8 the deck's own photographs (M44); older files
 * read as the current version unchanged, their moments happening once in the default theme.
 */
export const EXPORT_FORMAT = 'daymark.deck';
export const EXPORT_VERSION = 8;

/** A file in the export's `images/` folder; a plain name, so it can't point outside it. */
const ExportFileSchema = z
  .string()
  .regex(/^images\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, 'Not a file in images/')
  .refine((file) => !file.includes('..'), 'Not a file in images/');

const ExportImageSchema = z.object({
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('file'), file: ExportFileSchema }),
    z.object({ kind: z.literal('url'), url: ImageUrlSchema }),
  ]),
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  alt: z.string().trim().max(200).optional(),
});

const ExportEventSchema = z.object({
  localDateTime: LocalDateTimeSchema,
  timeZone: TimeZoneSchema,
  eyebrow: z.string().trim().max(80).optional(),
  headline: z.string().trim().min(1).max(140),
  arrivalText: z.string().trim().max(140).optional(),
  route: RouteSchema.optional(),
  visible: z.boolean(),
  images: z.array(ExportImageSchema).max(20),
  theme: ThemeOverrideSchema.optional(),
});

export const DeckExportV1Schema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  deck: z.object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    /** A wish only: the importing instance keeps it when it is free. */
    slug: SlugSchema.nullable(),
    enabled: z.boolean(),
    showOnDashboard: z.boolean(),
    /** `password` arrives without one; the importer decides what to ask for. */
    access: DeckAccessSchema,
    order: DeckOrderSchema,
    theme: ThemeOverrideSchema,
    events: z.array(ExportEventSchema).max(100),
  }),
});

/** Version 1 with `countdown` allowed in themes, which the shared theme schema now carries. */
export const DeckExportV2Schema = DeckExportV1Schema.extend({ version: z.literal(2) });

/** Version 2 with a repeat rule on events. */
export const DeckExportV3Schema = DeckExportV2Schema.extend({
  version: z.literal(3),
  deck: DeckExportV2Schema.shape.deck.extend({
    events: z.array(ExportEventSchema.extend({ repeat: RepeatSchema.optional() })).max(100),
  }),
});

/** Version 3 with a theme's preset and tokens, which the shared theme schema now carries. */
export const DeckExportV4Schema = DeckExportV3Schema.extend({ version: z.literal(4) });

const ExportImageV5Schema = ExportImageSchema.extend({ credit: ImageCreditSchema.optional() });

const ExportEventV5Schema = ExportEventSchema.extend({
  repeat: RepeatSchema.optional(),
  reveal: RevealSchema.optional(),
  images: z.array(ExportImageV5Schema).max(20),
  memory: z
    .object({
      note: z.string().trim().max(500).optional(),
      images: z.array(ExportImageV5Schema).max(MAX_ALBUM),
    })
    .optional(),
});

/**
 * Version 4 with memories (an album and a note on a moment), the deck's choice for moments whose
 * day is over, a moment's reveal and a photograph's credit (M26, M25 and M29). Archiving stays on the server it was done on.
 */
export const DeckExportV5Schema = DeckExportV4Schema.extend({
  version: z.literal(5),
  deck: DeckExportV4Schema.shape.deck.extend({
    afterDay: AfterDaySchema.optional(),
    events: z.array(ExportEventV5Schema).max(100),
  }),
});

/** A stored size of a video (M27), as a file in `images/`. */
const ExportVideoFileSchema = z
  .object({
    size: VideoSchema.shape.sizes.element,
    format: VideoSchema.shape.formats.element,
    file: ExportFileSchema,
  })
  .strict();

const ExportImageV6Schema = ExportImageV5Schema.extend({
  video: z
    .object({
      kind: VideoSchema.shape.kind,
      seconds: VideoSchema.shape.seconds,
      files: z.array(ExportVideoFileSchema).min(1).max(4),
    })
    .strict()
    .optional(),
});

const ExportEventV6Schema = ExportEventV5Schema.extend({
  images: z.array(ExportImageV6Schema).max(20),
  memory: z
    .object({
      note: z.string().trim().max(500).optional(),
      images: z.array(ExportImageV6Schema).max(MAX_ALBUM),
    })
    .optional(),
});

/**
 * Version 5 with a photograph's video (M27), its stored sizes beside the poster in `images/`,
 * and the deck's pace on a TV or kiosk (M36).
 */
export const DeckExportV6Schema = DeckExportV5Schema.extend({
  version: z.literal(6),
  deck: DeckExportV5Schema.shape.deck.extend({
    kioskSeconds: KioskSecondsSchema.optional(),
    events: z.array(ExportEventV6Schema).max(100),
  }),
});

/** Version 6 with a moment's programme for its day (M34). */
export const DeckExportV7Schema = DeckExportV6Schema.extend({
  version: z.literal(7),
  deck: DeckExportV6Schema.shape.deck.extend({
    events: z.array(ExportEventV6Schema.extend({ programme: ProgrammeSchema.optional() })).max(100),
  }),
});

/** Version 7 with the deck's own photographs (M44), shown behind moments without their own. */
export const DeckExportV8Schema = DeckExportV7Schema.extend({
  version: z.literal(8),
  deck: DeckExportV7Schema.shape.deck.extend({
    images: z.array(ExportImageV6Schema).max(MAX_DECK_IMAGES).optional(),
  }),
});

export type DeckExport = z.infer<typeof DeckExportV8Schema>;
export type ExportImage = z.infer<typeof ExportImageV6Schema>;
export type ExportVideoFile = z.infer<typeof ExportVideoFileSchema>;

/**
 * Writes a deck as an export document. `fileFor` names the file in `images/` that will hold an
 * uploaded or library image; external URLs stay URLs.
 */
export function exportDeck(
  deck: Deck,
  fileFor: (image: Image) => string,
  exportedAt: string,
  /** The files in `images/` holding an uploaded video's sizes (M27); none leaves the still. */
  videoFilesFor: (image: Image) => ExportVideoFile[] = () => [],
): DeckExport {
  const doc: DeckExport = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt,
    deck: {
      name: deck.name,
      ...(deck.description === undefined ? {} : { description: deck.description }),
      slug: deck.slug,
      enabled: deck.enabled,
      showOnDashboard: deck.showOnDashboard,
      access: deck.access,
      order: deck.order,
      ...(deck.afterDay === undefined ? {} : { afterDay: deck.afterDay }),
      ...(deck.kioskSeconds === undefined ? {} : { kioskSeconds: deck.kioskSeconds }),
      theme: deck.theme,
      ...(deck.images && deck.images.length > 0 ? { images: deck.images.map(toFile) } : {}),
      events: deck.events.map((event) => {
        // The version only guards saves on this server (M23); it means nothing in a file.
        const { id, images, version, memory, ...rest } = event;
        void id;
        void version;
        return {
          ...rest,
          images: images.map(toFile),
          ...(memory
            ? {
                memory: {
                  ...(memory.note === undefined ? {} : { note: memory.note }),
                  images: memory.images.map(toFile),
                },
              }
            : {}),
        };
      }),
    },
  };
  // Fails loudly on a bad file name from `fileFor` rather than writing an export nobody can read.
  return DeckExportV8Schema.parse(doc);

  function toFile(image: Image): ExportImage {
    const { id: imageId, source, video, ...details } = image;
    void imageId;
    const files = video && source.kind !== 'url' ? videoFilesFor(image) : [];
    return {
      ...details,
      source:
        source.kind === 'url'
          ? { kind: 'url', url: source.url }
          : { kind: 'file', file: fileFor(image) },
      ...(video && files.length > 0
        ? { video: { kind: video.kind, seconds: video.seconds, files } }
        : {}),
    };
  }
}

export type ParsedExport = { ok: true; value: DeckExport } | { ok: false; error: string };

/** Reads an export document of any version this Daymark knows, as the current version. */
export function parseDeckExport(input: unknown): ParsedExport {
  const head = z.object({ format: z.string(), version: z.number().int() }).safeParse(input);
  if (!head.success || head.data.format !== EXPORT_FORMAT) {
    return { ok: false, error: 'This is not a Daymark deck export.' };
  }
  if (head.data.version > EXPORT_VERSION) {
    return { ok: false, error: 'This deck was exported by a newer Daymark. Update to import it.' };
  }
  // Each older version only lacks fields that are optional now, so it reads as the current one.
  const older = [
    DeckExportV1Schema,
    DeckExportV2Schema,
    DeckExportV3Schema,
    DeckExportV4Schema,
    DeckExportV5Schema,
    DeckExportV6Schema,
    DeckExportV7Schema,
  ][head.data.version - 1];
  const parsed = older
    ? older.transform((doc): DeckExport => ({ ...doc, version: EXPORT_VERSION })).safeParse(input)
    : DeckExportV8Schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') ?? '';
    return {
      ok: false,
      error: `The export is damaged${where ? ` at ${where}` : ''}: ${issue?.message}`,
    };
  }
  return { ok: true, value: parsed.data };
}
