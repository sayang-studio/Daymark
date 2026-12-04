import { z } from 'zod';

import {
  DeckAccessSchema,
  DeckOrderSchema,
  ImageUrlSchema,
  LocalDateTimeSchema,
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
 * Version 2 added the countdown layout to themes; a version 1 file reads as version 2 unchanged.
 */
export const EXPORT_FORMAT = 'daymark.deck';
export const EXPORT_VERSION = 2;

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

export type DeckExport = z.infer<typeof DeckExportV2Schema>;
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
        const { id, images, ...rest } = event;
        void id;
        return {
          ...rest,
          images: images.map((image): ExportImage => {
            const { id: imageId, source, ...details } = image;
            void imageId;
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
  return DeckExportV2Schema.parse(doc);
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
  // Each older version upgrades to the next; version 1 only lacks layouts, so it reads as is.
  const parsed =
    head.data.version === 1
      ? DeckExportV1Schema.transform((v1) => ({ ...v1, version: 2 as const })).safeParse(input)
      : DeckExportV2Schema.safeParse(input);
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
