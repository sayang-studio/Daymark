// Imported first by the management app (M42's content policy forbids eval). zod reads this when
// it builds each object schema, so it has to run before any schema module does; otherwise zod
// probes `new Function('')` and the page reports a content-policy violation.
import { z } from 'zod';

z.config({ jitless: true });
