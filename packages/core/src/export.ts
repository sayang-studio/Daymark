import { z } from 'zod';

import {
  DeckAccessSchema,
  DeckOrderSchema,
  ImageUrlSchema,
  LocalDateTimeSchema,
  RepeatSchema,
  RouteSchema,
  SlugSchema,
  ThemeOverrideSchema,
  TimeZoneSchema,
  type Deck,
  type Image,
} from './schema';

/**
 * A deck as a file: `deck.json` holding this document, beside an `images/` folder with the files
 * it names. Ids are left out (the importing instance makes new ones) and so is any password.
 * Raise `EXPORT_VERSION` with every change to the shape, and keep reading every older version.
 * Version 2 added the countdown layout to themes, version 3 an event's repeat rule, version 4 a
 * theme's preset and tokens (fonts, ink, transition); older files read as the current version
 * unchanged, their moments happening once in the default theme.
 */
export const EXPORT_FORMAT = 'daymark.deck';
export const EXPORT_VERSION = 4;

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

export type DeckExport = z.infer<typeof DeckExportV4Schema>;
export type ExportImage = z.infer<typeof ExportImageSchema>;

/**
 * Writes a deck as an export document. `fileFor` names the file in `images/` that will hold an
 * uploaded or library image; external URLs stay URLs.
 */
export function exportDeck(
  deck: Deck,
  fileFor: (image: Image) => string,
  exportedAt: string,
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
      theme: deck.theme,
      events: deck.events.map((event) => {
        // The version only guards saves on this server (M23); it means nothing in a file. A
        // reveal (M25) waits for the next format version (M26), so it isn't written.
        const { id, images, version, reveal, ...rest } = event;
        void id;
        void version;
        void reveal;
        return {
          ...rest,
          images: images.map((image): ExportImage => {
            // A provider's credit (M29) waits for the next format version (M26), so it isn't written.
            const { id: imageId, source, credit, ...details } = image;
            void imageId;
            void credit;
            return {
              ...details,
              source:
                source.kind === 'url'
                  ? { kind: 'url', url: source.url }
                  : { kind: 'file', file: fileFor(image) },
            };
          }),
        };
      }),
    },
  };
  // Fails loudly on a bad file name from `fileFor` rather than writing an export nobody can read.
  return DeckExportV4Schema.parse(doc);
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
  const parsed =
    head.data.version === 1
      ? DeckExportV1Schema.transform((v1) => ({ ...v1, version: 4 as const })).safeParse(input)
      : head.data.version === 2
        ? DeckExportV2Schema.transform((v2) => ({ ...v2, version: 4 as const })).safeParse(input)
        : head.data.version === 3
          ? DeckExportV3Schema.transform((v3) => ({ ...v3, version: 4 as const })).safeParse(input)
          : DeckExportV4Schema.safeParse(input);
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
