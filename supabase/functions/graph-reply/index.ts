import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createReplyHandler } from './handler.mjs';

Deno.serve(createReplyHandler({createClient, getEnv: (name: string) => Deno.env.get(name)}));
