// zod v4 probes `Function("")` (when the first schema is built) to decide whether it may compile
// validators; under our CSP that probe is reported as an unsafe-eval violation. Our schemas are
// tiny, so skip the compiler. Imported FIRST in src/router.tsx, before any route module builds a schema.
// Listed in package.json "sideEffects": without that, the production build drops this import
// (it exports nothing) — dev mode would still look fine.
import { config } from "zod";

config({ jitless: true });
