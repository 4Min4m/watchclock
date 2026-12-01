// zod v4 probes `Function("")` (when the first schema is built) to decide whether it may compile
// validators; under our CSP that probe is reported as an unsafe-eval violation. Our schemas are
// tiny, so skip the compiler. Imported FIRST in src/router.tsx, before any route module builds a schema.
import { config } from "zod";

config({ jitless: true });
