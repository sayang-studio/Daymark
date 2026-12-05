import { z } from 'zod';

import {
  DeckAccessSchema,
  DeckOrderSchema,
  IdSchema,
  ImageSourceSchema,
  InstanceSettingsSchema,
  LocalDateTimeSchema,
  RepeatSchema,
  RouteSchema,
  SlugSchema,
  ThemeOverrideSchema,
  TimeZoneSchema,
} from './schema';

/**
 * What the API accepts, shared by the server and the management app. Patches name only the
 * fields that change; `null` clears an optional field. Ids are always made by the server.
 */

const text = (max: number) => z.string().trim().max(max);

/** Kept exactly as typed (no trimming): a deck password visitors must enter. */
export const DeckPasswordSchema = z
  .string()
  .min(6, 'Use at least 6 characters')
  .max(128, 'Use at most 128 characters');

export const DeckPatchSchema = z
  .object({
    name: text(80).min(1, 'Name the deck'),
    description: text(500).nullable(),
    slug: SlugSchema.nullable(),
    enabled: z.boolean(),
    showOnDashboard: z.boolean(),
    access: DeckAccessSchema,
    /** The visitors' password, sent only to set or change it; `null` removes it. */
    password: DeckPasswordSchema.nullable(),
    order: DeckOrderSchema,
    theme: ThemeOverrideSchema,
  })
  .partial()
  .strict();

export const ImageInputSchema = z.object({
  source: ImageSourceSchema,
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  alt: text(200).optional(),
});

const eventFields = {
  localDateTime: LocalDateTimeSchema,
  timeZone: TimeZoneSchema,
  repeat: RepeatSchema.nullable(),
  eyebrow: text(80).nullable(),
  headline: text(140).min(1, 'Write a headline'),
  arrivalText: text(140).nullable(),
  route: RouteSchema.nullable(),
  visible: z.boolean(),
  theme: ThemeOverrideSchema.nullable(),
  /** The event's whole image list, in order; images keep no ids across edits yet (M6). */
  images: z.array(ImageInputSchema).max(20),
};

export const EventCreateSchema = z
  .object(eventFields)
  .partial()
  .required({ localDateTime: true, timeZone: true, headline: true })
  .strict();

export const EventPatchSchema = z.object(eventFields).partial().strict();

/**
 * A new deck. A template or the first-deck guide (M18) sends its look and moments along, so the
 * deck is made whole in one request or not at all.
 */
export const DeckCreateSchema = z.object({
  name: text(80).min(1, 'Name the deck'),
  description: text(500).optional(),
  theme: ThemeOverrideSchema.optional(),
  events: z.array(EventCreateSchema).max(100).optional(),
});

/** A new order: every id of the collection exactly once. */
export const ReorderSchema = z.object({ ids: z.array(IdSchema).max(500) }).strict();

export const SettingsPatchSchema = InstanceSettingsSchema.partial().strict();

export type DeckCreate = z.infer<typeof DeckCreateSchema>;
export type DeckPatch = z.infer<typeof DeckPatchSchema>;
export type ImageInput = z.infer<typeof ImageInputSchema>;
export type EventCreate = z.infer<typeof EventCreateSchema>;
export type EventPatch = z.infer<typeof EventPatchSchema>;
export type Reorder = z.infer<typeof ReorderSchema>;
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** A collection in the image library, such as “Winter” or “Travel”. */
export const CollectionSchema = text(60).min(1, 'Name the collection');

export const LibraryPatchSchema = z
  .object({
    collection: CollectionSchema,
    alt: text(200).nullable(),
    focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable(),
  })
  .partial()
  .strict();

/** An image in the library, as the API returns it. */
export type LibraryImage = {
  id: string;
  key: string;
  collection: string;
  alt?: string;
  focus?: { x: number; y: number };
  width: number;
  height: number;
};

/** What an upload answers: the source to put in an event's image list. */
export type UploadedImage = {
  source: { kind: 'upload'; key: string };
  width: number;
  height: number;
};

export type LibraryPatch = z.infer<typeof LibraryPatchSchema>;
