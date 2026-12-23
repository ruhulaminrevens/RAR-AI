/* Supabase Edge Function rar-ai-ask: the Finance Suite's door to RAR-AI. All of it is in handler.js, which Node can test. */
import { handler } from "./handler.js";

Deno.serve(handler({ env: (name: string) => Deno.env.get(name) }));
